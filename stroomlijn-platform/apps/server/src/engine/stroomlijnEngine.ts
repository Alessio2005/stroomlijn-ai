import {
  GraphError,
  assertValidGraph,
  createDefaultRegistry,
  parseGraph,
  runWorkflow,
  validateGraph,
  type GraphIssue,
  type JsonObject,
  type JsonValue,
  type NodeField,
  type NodeRegistry,
  type NodeServices,
  type RunResult,
  type RunState,
  type StepRecord,
  type WorkflowGraph,
} from '@stroomlijn/engine';
import type { Config } from '../config.js';
import type { Database } from '../db/pool.js';
import { redactHeaders } from '../http/rawBody.js';
import { executionSteps, executions } from '../observability/metrics.js';
import type { OAuthManager } from '../oauth/manager.js';
import type { CredentialVault } from '../security/vault.js';
import { resolveRequestTarget } from '../oauth/outbound.js';
import { keurUitgaandDoel, pinnedFetch } from './outbound.js';
import {
  appendExecutionSteps,
  countExecutionSteps,
  createApproval,
  setExecutionResumeState,
  type WorkflowRow,
} from '../repositories/operations.js';
import type {
  DeliverWebhookInput,
  EngineExecutionSummary,
  EngineWorkflowState,
  TriggerOutcome,
  WorkflowEngine,
} from './port.js';

/**
 * De eigen motor, ingeplugd in het Control Plane.
 *
 * Het verschil met de externe motor die hier tot Fase 6 naast stond is niet
 * alleen "andere motor". Deze draait *in dit proces*, en dat haalt drie
 * omwegen weg die er alleen waren omdat die motor
 * een apart programma is:
 *
 *  - geen HTTP-hop voor de webhook: de run begint hier;
 *  - geen servicetoken en geen `/internal/connectors/...`-proxy: de kluis zit
 *    één functieaanroep verderop;
 *  - geen executiesynchronisatie achteraf: we wéten wat er gebeurde, want we
 *    hebben het zelf gedaan.
 *
 * Wat er níét verandert is het isolatiemodel. Elke schrijfactie loopt via
 * `withTenant`, dus row level security geldt onverkort, ook voor de stappen die
 * de motor zelf wegschrijft.
 */

/** Per stap bewaren we hoogstens dit aantal tekens aan uitvoer. */
const MAX_STEP_OUTPUT_CHARS = 8_192;
const MAX_TRIGGER_BODY_BYTES = 512 * 1024;

export type EngineLogger = (level: 'debug' | 'info' | 'warn' | 'error', message: string, detail?: JsonObject) => void;

export interface StroomlijnEngineDependencies {
  readonly config: Config;
  readonly database: Database;
  readonly oauth: OAuthManager;
  /** Voor koppelingen zonder OAuth2 — e-Boekhouden en SnelStart. */
  readonly vault: CredentialVault;
  readonly fetch: (input: string, init: RequestInit) => Promise<Response>;
  /**
   * De uitgaande weg voor `http.request`, apart van `fetch`.
   *
   * Alleen bij deze node bepaalt de **klant** de URL; alle andere uitgaande
   * verkeer gaat naar een leverancier die wij kennen. Daarom loopt deze ene weg
   * via een client die op het gekeurde IP pint (zie `outbound.ts`) in plaats van
   * via `fetch`, dat de naam zelf opnieuw zou opzoeken.
   *
   * Injecteerbaar zodat een test hem kan onderscheppen zonder het net op te gaan.
   */
  readonly pinnedFetch?: typeof pinnedFetch;
  readonly registry?: NodeRegistry;
  readonly logger?: EngineLogger;
}

/** Kapt uitvoer af zodat één grote respons niet de hele tabel opblaast. */
export function truncateOutput(value: JsonValue): JsonValue {
  const encoded = JSON.stringify(value ?? null);
  if (encoded === undefined || encoded.length <= MAX_STEP_OUTPUT_CHARS) return value ?? null;
  return {
    truncated: true,
    bytes: encoded.length,
    preview: encoded.slice(0, MAX_STEP_OUTPUT_CHARS),
  };
}

/**
 * Mag de motor dit adres bellen?
 *
 * Standaard staat `http.request` uit. Dat is geen voorzichtigheid maar
 * noodzaak: een klant stelt zelf de URL in, en zonder allowlist is dat een
 * kant-en-klare server-side request forgery — de motor draait immers ín ons
 * netwerk en kan bij `127.0.0.1:4000` en bij de metadata-endpoints van de
 * cloudleverancier. Een lege lijst betekent daarom: deze node doet niets.
 *
 * Deze functie keurt alleen de **naam**. Waar die naam heen wijst is een tweede
 * vraag, en het antwoord daarop staat in `outbound.ts`: `keurUitgaandDoel` zoekt
 * hem op, weigert élk intern adres, en `pinnedFetch` verbindt daarna met precies
 * dat gekeurde adres. Zonder die tweede helft is een naam op de lijst die zijn
 * A-record naar `169.254.169.254` verzet nog steeds een geldige aanval.
 */
export function isAllowedHttpTarget(rawUrl: string, allowlist: readonly string[]): { ok: boolean; reason: string } {
  if (allowlist.length === 0) {
    return { ok: false, reason: 'HTTP-aanroepen staan uit (STROOMLIJN_ENGINE_HTTP_ALLOWLIST is leeg)' };
  }
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, reason: `"${rawUrl}" is geen geldige URL` };
  }
  if (url.protocol !== 'https:') {
    return { ok: false, reason: 'Alleen https is toegestaan' };
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  const allowed = allowlist.some((entry) => {
    const candidate = entry.toLowerCase();
    return host === candidate || host.endsWith(`.${candidate}`);
  });
  if (!allowed) {
    return { ok: false, reason: `"${host}" staat niet op de uitgaande allowlist` };
  }
  return { ok: true, reason: '' };
}

function parseJsonBody(rawBody: Buffer, contentType: string | undefined): JsonValue {
  if (rawBody.length === 0) return null;
  if (rawBody.length > MAX_TRIGGER_BODY_BYTES) {
    return { truncated: true, bytes: rawBody.length };
  }
  const text = rawBody.toString('utf8');
  const type = (contentType ?? '').toLowerCase();

  if (type.includes('json')) {
    try {
      return JSON.parse(text) as JsonValue;
    } catch {
      return { raw: text };
    }
  }
  if (type.includes('x-www-form-urlencoded')) {
    const parsed: Record<string, string> = {};
    for (const [key, value] of new URLSearchParams(text)) parsed[key] = value;
    return parsed;
  }
  return { raw: text };
}

/** Bouwt de payload waar de expressies van de klant op leunen. */
export function buildTriggerPayload(delivery: DeliverWebhookInput['delivery']): JsonObject {
  const headers = redactHeaders(delivery.headers);
  const contentTypeRaw = delivery.headers['content-type'];
  const contentType = Array.isArray(contentTypeRaw) ? contentTypeRaw[0] : contentTypeRaw;

  const query: Record<string, string> = {};
  for (const [key, value] of new URLSearchParams(delivery.query)) query[key] = value;

  return {
    method: delivery.method,
    headers,
    query,
    body: parseJsonBody(delivery.rawBody, contentType),
  };
}

export class StroomlijnEngine implements WorkflowEngine {
  readonly id = 'stroomlijn' as const;
  readonly label = 'Stroomlijn-motor';
  readonly reportsExecutionsItself = true;

  private readonly dependencies: StroomlijnEngineDependencies;
  private readonly registry: NodeRegistry;
  private readonly logger: EngineLogger;

  constructor(dependencies: StroomlijnEngineDependencies) {
    this.dependencies = dependencies;
    this.registry = dependencies.registry ?? createDefaultRegistry();
    this.logger = dependencies.logger ?? ((): void => undefined);
  }

  /** De eigen motor is er zodra dit proces er is. */
  async health(): Promise<{ ok: boolean; detail: string }> {
    return { ok: true, detail: `${this.registry.list().length} nodetypes geladen` };
  }

  async describe(workflow: WorkflowRow): Promise<EngineWorkflowState | null> {
    return {
      active: workflow.active,
      updatedAt: (workflow.graph_updated_at ?? workflow.updated_at)?.toISOString(),
    };
  }

  /**
   * Aanzetten valideert eerst de graaf.
   *
   * Een kapotte workflow moet stuklopen op het moment dat iemand op "activeren"
   * drukt en ernaar kijkt — niet drie dagen later bij de eerste webhook van een
   * leverancier, wanneer er niemand meekijkt.
   */
  async setActive(workflow: WorkflowRow, active: boolean): Promise<void> {
    if (!active) return;
    const graph = parseGraph(workflow.graph);
    assertValidGraph(graph, this.registry);
  }

  /** Er valt niets op te halen: deze motor schrijft zijn stand zelf weg. */
  async listExecutions(): Promise<readonly EngineExecutionSummary[]> {
    return [];
  }

  /**
   * Controleert een graaf zoals de editor hem aanlevert.
   *
   * Levert de bevindingen in plaats van een uitzondering, zodat de editor ze
   * naast de betreffende node kan tonen. Alleen structurele onzin — geen
   * object, verkeerde versie — komt er als `GraphError` uit.
   */
  inspectGraph(value: unknown): { graph: WorkflowGraph; issues: readonly GraphIssue[] } {
    const graph = parseGraph(value);
    return { graph, issues: validateGraph(graph, this.registry) };
  }

  /**
   * De catalogus voor de editor: wat mag een klant op het canvas zetten.
   *
   * De veldbeschrijving komt uit dezelfde `NodeType` als `validate`. Zou de
   * editor zijn eigen lijst velden bijhouden, dan vraagt hij vroeg of laat om
   * iets wat de motor niet kent — of laat hij een verplicht veld weg.
   */
  nodeCatalogue(): readonly {
    type: string;
    label: string;
    kind: string;
    description: string;
    branches: readonly string[];
    fields: readonly NodeField[];
  }[] {
    return this.registry.list().map((type) => ({
      type: type.type,
      label: type.label,
      kind: type.kind,
      description: type.description,
      branches: type.branches,
      fields: type.fields,
    }));
  }

  async deliverWebhook(input: DeliverWebhookInput): Promise<TriggerOutcome> {
    const { workflow, tenantId, executionId } = input;
    if (workflow === null) {
      return {
        status: 'error',
        engineExecutionId: executionId,
        finished: true,
        errorMessage: 'Dit webhook-endpoint verwijst niet naar een workflow',
        forwardStatus: null,
      };
    }

    let graph;
    try {
      graph = parseGraph(workflow.graph);
      assertValidGraph(graph, this.registry);
    } catch (cause) {
      const message = cause instanceof GraphError ? cause.message : String(cause);
      return {
        status: 'error',
        engineExecutionId: executionId,
        finished: true,
        errorMessage: `De workflow is niet uitvoerbaar: ${message}`.slice(0, 500),
        forwardStatus: null,
      };
    }

    const result = await runWorkflow({
      graph,
      registry: this.registry,
      services: this.servicesFor(tenantId, workflow, executionId),
      meta: { executionId, workflowId: workflow.id, tenantId, now: new Date() },
      trigger: buildTriggerPayload(input.delivery),
    });

    return this.persist(tenantId, executionId, result);
  }

  /**
   * Hervat een onderbroken run.
   *
   * Wordt aangeroepen zodra iemand een goedkeuring afhandelt. De tussenstand
   * komt uit `executions.resume_state`; er heeft niets in het geheugen staan
   * wachten, dus een herstart tussendoor maakt geen verschil.
   */
  async resume(input: {
    readonly tenantId: string;
    readonly workflow: WorkflowRow;
    readonly executionId: string;
    readonly state: RunState;
    readonly payload: JsonValue;
  }): Promise<TriggerOutcome> {
    const graph = parseGraph(input.workflow.graph);
    const result = await runWorkflow({
      graph,
      registry: this.registry,
      services: this.servicesFor(input.tenantId, input.workflow, input.executionId),
      meta: {
        executionId: input.executionId,
        workflowId: input.workflow.id,
        tenantId: input.tenantId,
        now: new Date(),
      },
      trigger: null,
      resume: { state: input.state, payload: input.payload },
    });

    return this.persist(input.tenantId, input.executionId, result);
  }

  /* ------------------------------------------------------------------------ */

  /** De buitenwereld zoals één specifieke run hem mag zien. */
  private servicesFor(tenantId: string, workflow: WorkflowRow, executionId: string): NodeServices {
    const { config, database, oauth, vault, fetch: httpFetch } = this.dependencies;
    const logger = this.logger;

    return {
      connectorRequest: async ({ connectionId, method, path, query, body }) => {
        // Twee paden, één beslisser. Een uuid is een OAuth2-koppeling en gaat
        // door de token-injectie (inclusief de controle dat hij van déze tenant
        // is); `credential:<provider>` gaat door de kluis, waar RLS die controle
        // al doet. Zie `resolveRequestTarget`.
        const target = await resolveRequestTarget(
          { config, database, oauth, vault, fetch: httpFetch },
          tenantId,
          connectionId,
        );

        const url = new URL(`${target.baseUrl}/${path.replace(/^\/+/, '')}`);
        for (const [key, value] of Object.entries(query ?? {})) {
          if (value === null || value === undefined) continue;
          url.searchParams.set(key, typeof value === 'string' ? value : JSON.stringify(value));
        }

        const hasBody = method !== 'GET' && method !== 'HEAD' && body !== undefined;
        const response = await httpFetch(url.toString(), {
          method,
          headers: {
            authorization: target.authorization,
            accept: 'application/json',
            ...(target.headers ?? {}),
            ...(hasBody ? { 'content-type': 'application/json' } : {}),
          },
          ...(hasBody ? { body: JSON.stringify(body) } : {}),
          signal: AbortSignal.timeout(config.outboundRequestTimeoutMs),
        });
        return { status: response.status, body: await readJson(response) };
      },

      httpRequest: async ({ method, url, headers, body }) => {
        const verdict = isAllowedHttpTarget(url, config.engineHttpAllowlist);
        if (!verdict.ok) throw new Error(verdict.reason);

        /**
         * De tweede helft van MED-02: de naam staat op de allowlist, maar waar
         * wijst hij heen?
         *
         * `isAllowedHttpTarget` keurt een **naam**. Wie een naam op de lijst
         * krijgt en daarna zijn A-record naar `169.254.169.254` zet, belt via
         * onze motor het metadata-endpoint van de cloudleverancier. `keurUitgaand-
         * Doel` zoekt de naam op, weigert élk intern adres, en geeft een `lookup`
         * terug die het gekeurde adres vastpint — zodat de HTTP-client niet
         * opnieuw kan opzoeken en iets anders kan krijgen.
         */
        const doel = await keurUitgaandDoel(new URL(url).hostname);
        if (!doel.ok) throw new Error(doel.reason);

        const outgoing: Record<string, string> = { accept: 'application/json' };
        for (const [key, value] of Object.entries(headers ?? {})) {
          // Autorisatie hoort via een koppeling te lopen, niet als los veld in
          // een graaf die in de database staat.
          if (key.toLowerCase() === 'authorization') continue;
          if (typeof value === 'string') outgoing[key] = value;
        }

        const hasBody = method !== 'GET' && method !== 'HEAD' && body !== undefined;
        /**
         * Niet via `httpFetch`, maar via de gepinde weg.
         *
         * `fetch` zoekt de naam zelf nog een keer op; dan is de keuring
         * hierboven een TOCTOU met precies het venster dat rebinding nodig
         * heeft. `pinnedFetch` verbindt met het adres dat wij hebben gekeurd,
         * volgt geen omleidingen — het gekeurde adres geldt voor dít verzoek —
         * en houdt de naam aan voor SNI en certificaatcontrole.
         */
        const uitgaand = this.dependencies.pinnedFetch ?? pinnedFetch;
        const response = await uitgaand(url, doel, {
          method,
          headers: { ...outgoing, ...(hasBody ? { 'content-type': 'application/json' } : {}) },
          ...(hasBody ? { body: JSON.stringify(body) } : {}),
          timeoutMs: config.outboundRequestTimeoutMs,
        });
        return { status: response.status, body: await readJson(response) };
      },

      requestApproval: async ({ title, description, payload }) => {
        const approval = await database.withTenant(tenantId, (tx) =>
          createApproval(tx, {
            tenantId,
            workflowId: workflow.id,
            executionId,
            title,
            description,
            payload,
            // Onze eigen motor heeft geen resume-URL: hervatten gebeurt in dit
            // proces via `resume()`, op basis van de opgeslagen tussenstand.
            resumeUrl: null,
            expiresAt: null,
          }),
        );
        return { approvalId: approval.id };
      },

      log: (level, message, detail) => {
        logger(level, message, { ...detail, tenantId, executionId, workflowId: workflow.id });
      },
    };
  }

  /** Schrijft stappen en eindstand weg en vertaalt naar het model van de poort. */
  private async persist(tenantId: string, executionId: string, result: RunResult): Promise<TriggerOutcome> {
    const { database } = this.dependencies;

    await database.withTenant(tenantId, async (tx) => {
      const offset = await countExecutionSteps(tx, executionId);
      await appendExecutionSteps(tx, {
        tenantId,
        executionId,
        startSequence: offset,
        steps: result.steps.map((step: StepRecord) => ({ ...step, output: truncateOutput(step.output) })),
      });
      await setExecutionResumeState(tx, executionId, result.status === 'suspended' ? result.state : null);
    });

    executions.inc({ engine: this.id, status: result.status });
    for (const step of result.steps) executionSteps.inc({ status: step.status });

    if (result.status === 'suspended') {
      return {
        status: 'waiting',
        engineExecutionId: executionId,
        finished: false,
        errorMessage: null,
        forwardStatus: null,
      };
    }
    if (result.status === 'error') {
      return {
        status: 'error',
        engineExecutionId: executionId,
        finished: true,
        errorMessage: (result.error ?? 'Onbekende fout').slice(0, 500),
        forwardStatus: null,
      };
    }
    return {
      status: 'success',
      engineExecutionId: executionId,
      finished: true,
      // Een filter dat tegenhield is geen fout, maar de klant moet wél kunnen
      // zien waarom er verder niets gebeurde.
      errorMessage: result.stoppedReason === null ? null : `Gestopt: ${result.stoppedReason}`.slice(0, 500),
      forwardStatus: null,
    };
  }
}

async function readJson(response: Response): Promise<JsonValue> {
  const text = await response.text();
  if (text.trim() === '') return null;
  try {
    return JSON.parse(text) as JsonValue;
  } catch {
    return { raw: text.slice(0, MAX_STEP_OUTPUT_CHARS) };
  }
}
