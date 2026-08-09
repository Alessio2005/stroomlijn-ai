/**
 * Het typemodel van de Stroomlijn-motor.
 *
 * Twee regels bepalen alles hieronder:
 *
 *  1. **Een workflow is data, geen code.** Een graaf is JSON die een klant via
 *     de editor samenstelt. Er zit geen enkele plek in waar tekst van een klant
 *     als JavaScript wordt uitgevoerd — geen `eval`, geen `new Function`, geen
 *     `node:vm`. Dat is precies het verschil met de motoren die een
 *     "function node" aanbieden: die geven elke klant in feite code-uitvoering
 *     binnen ons proces.
 *
 *  2. **De kern doet geen I/O.** Alles wat het netwerk of de database raakt,
 *     komt binnen als een functie in `NodeServices`. Daardoor is de hele motor
 *     te testen zonder server, en kan het Control Plane precies bepalen wat een
 *     workflow mag bereiken.
 */

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | readonly JsonValue[] | { readonly [key: string]: JsonValue };
export type JsonObject = { readonly [key: string]: JsonValue };

/**
 * Is dit een JSON-object (dus geen lijst en geen null)?
 *
 * Staat hier als functie omdat `Array.isArray` een `readonly`-lijst in een unie
 * niet wegneemt: zonder deze wachtpost eist TypeScript overal een cast, en juist
 * casts wil je niet strooien in code die onbetrouwbare invoer verwerkt.
 */
export function isJsonObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/* -------------------------------------------------------------------------- */
/*  De graaf                                                                   */
/* -------------------------------------------------------------------------- */

export interface WorkflowNode {
  /** Stabiel binnen de graaf; hij komt terug in elke stapregistratie. */
  readonly id: string;
  /** Sleutel in de node-registry, bijvoorbeeld `connector.request`. */
  readonly type: string;
  /** Wat de klant ziet. Ook de sleutel voor `$node["..."]` in expressies. */
  readonly name: string;
  readonly parameters: JsonObject;
  /** Alleen voor de editor; de motor doet er niets mee. */
  readonly position?: { readonly x: number; readonly y: number };
  /**
   * Wat er gebeurt als deze node een fout geeft. `continue` laat de run
   * doorgaan met `{ error: "..." }` als uitvoer — bedoeld voor stappen die mógen
   * mislukken, zoals een verrijking die niets oplevert.
   */
  readonly onError?: 'stop' | 'continue';
  readonly retry?: { readonly maxAttempts: number; readonly backoffMs: number };
}

export interface WorkflowEdge {
  readonly from: string;
  readonly to: string;
  /** Uitgaande tak van de bronnode. Leeg betekent `main`. */
  readonly branch?: string;
}

export interface WorkflowGraph {
  readonly version: 1;
  readonly nodes: readonly WorkflowNode[];
  readonly edges: readonly WorkflowEdge[];
}

/* -------------------------------------------------------------------------- */
/*  Nodes                                                                      */
/* -------------------------------------------------------------------------- */

export const MAIN_BRANCH = 'main';

/** Het antwoord van één node-uitvoering. */
export type NodeOutcome =
  /** Gelukt; `output` gaat naar de volgende node over de tak `branch`. */
  | { readonly kind: 'ok'; readonly output: JsonValue; readonly branch?: string }
  /**
   * Bewust gestopt — de filterconditie hield de run tegen. Dit is geen fout:
   * de executie eindigt als `success` met de reden erbij, want "niets doen" is
   * bij een filter het juiste antwoord.
   */
  | { readonly kind: 'stop'; readonly reason: string }
  /**
   * Onderbroken tot er iets van buiten komt — vandaag alleen een menselijke
   * goedkeuring. De runner bewaart de volledige tussenstand; hervatten pakt de
   * draad op bij deze node zonder iets opnieuw uit te voeren.
   */
  | { readonly kind: 'suspend'; readonly reason: string; readonly correlationId: string };

export interface NodeInput {
  /** Uitvoer van de eerste actieve voorganger; voor de trigger de payload. */
  readonly json: JsonValue;
  /** De parameters van deze node, met alle expressies al ingevuld. */
  readonly parameters: JsonObject;
}

/**
 * De buitenwereld, zoals de motor hem mag zien.
 *
 * Het Control Plane vult dit in. Een node kan dus niets anders dan wat hier
 * staat — geen `fetch`, geen bestandssysteem, geen database.
 */
export interface NodeServices {
  /**
   * Uitgaande call via een OAuth2-koppeling van deze tenant. Het Control Plane
   * zoekt het verse access token op in de kluis en zet het pas op de uitgaande
   * call; de graaf bevat alleen het koppeling-id.
   */
  connectorRequest(input: {
    readonly connectionId: string;
    readonly method: string;
    readonly path: string;
    readonly query?: JsonObject;
    readonly body?: JsonValue;
  }): Promise<{ readonly status: number; readonly body: JsonValue }>;

  /** Gewone HTTP-call. Het Control Plane bewaakt de doel-allowlist. */
  httpRequest(input: {
    readonly method: string;
    readonly url: string;
    readonly headers?: JsonObject;
    readonly body?: JsonValue;
  }): Promise<{ readonly status: number; readonly body: JsonValue }>;

  /** Zet een goedkeuring klaar en levert het id waarop hervat wordt. */
  requestApproval(input: {
    readonly title: string;
    readonly description: string;
    readonly payload: JsonObject;
  }): Promise<{ readonly approvalId: string }>;

  /** Regel in het uitvoerlogboek van deze executie. */
  log(level: 'debug' | 'info' | 'warn' | 'error', message: string, detail?: JsonObject): void;
}

export interface RunMetadata {
  readonly executionId: string;
  readonly workflowId: string;
  readonly tenantId: string;
  /** Vast tijdstip voor de hele run, zodat `$now` niet per node verspringt. */
  readonly now: Date;
}

export interface NodeContext {
  readonly node: WorkflowNode;
  readonly services: NodeServices;
  readonly meta: RunMetadata;
}

/**
 * Hoe één parameter in de editor ingevuld wordt.
 *
 * `text` en `textarea` staan `{{ … }}`-expressies toe; `keyValue` en `json`
 * doen dat per waarde. De overige vormen zijn keuzes waar een expressie niets
 * toevoegt en alleen maar tot een onbegrijpelijke fout tijdens de run leidt.
 */
export type NodeFieldKind =
  | 'text'
  | 'textarea'
  | 'select'
  | 'boolean'
  | 'keyValue'
  | 'json'
  | 'conditions'
  | 'connection';

export interface NodeField {
  /** Sleutel in `WorkflowNode.parameters`. */
  readonly key: string;
  readonly label: string;
  readonly kind: NodeFieldKind;
  /** Alleen ter informatie in de editor; `validate` blijft de scheidsrechter. */
  readonly required?: boolean;
  readonly hint?: string;
  readonly placeholder?: string;
  readonly options?: readonly { readonly value: string; readonly label: string }[];
}

export interface NodeType {
  readonly type: string;
  readonly label: string;
  readonly kind: 'trigger' | 'action' | 'control';
  /** Uitgaande takken. Eén tak betekent `[MAIN_BRANCH]`. */
  readonly branches: readonly string[];
  /** Eén zin voor in de nodelijst van de editor. */
  readonly description: string;
  /**
   * De parameters, beschreven zodat de editor er een formulier van maakt.
   *
   * Dit staat hier en niet in het dashboard omdat `validate` hier ook staat:
   * twee lijsten die uit elkaar lopen, leveren een formulier dat velden vraagt
   * die de motor niet kent — of erger, velden verzwijgt die verplicht zijn.
   */
  readonly fields: readonly NodeField[];
  /** Meldingen over de configuratie; een lege lijst betekent goedgekeurd. */
  validate(parameters: JsonObject): readonly string[];
  execute(input: NodeInput, context: NodeContext): Promise<NodeOutcome>;
}

/* -------------------------------------------------------------------------- */
/*  Uitvoering                                                                 */
/* -------------------------------------------------------------------------- */

export type NodeStatus = 'done' | 'skipped' | 'stopped' | 'error';

export interface StepRecord {
  readonly nodeId: string;
  readonly nodeName: string;
  readonly nodeType: string;
  readonly status: NodeStatus | 'suspended';
  readonly attempts: number;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly durationMs: number;
  readonly output: JsonValue;
  readonly error: string | null;
}

/**
 * De volledige tussenstand van een run — genoeg om na een onderbreking exact
 * verder te gaan. Bewust puur JSON: dit gaat als `jsonb` de database in.
 */
export interface RunState {
  readonly outputs: { readonly [nodeId: string]: JsonValue };
  readonly statuses: { readonly [nodeId: string]: NodeStatus };
  /** Actieve verbindingen, als `van>tak>naar`. */
  readonly activeEdges: readonly string[];
  readonly suspendedNodeId?: string;
  readonly correlationId?: string;
}

export type RunStatus = 'success' | 'error' | 'suspended';

export interface RunResult {
  readonly status: RunStatus;
  readonly steps: readonly StepRecord[];
  readonly state: RunState;
  /** Uitvoer van de laatste node die iets opleverde. */
  readonly output: JsonValue;
  readonly error: string | null;
  /** Gevuld wanneer een filter de run bewust heeft afgebroken. */
  readonly stoppedReason: string | null;
  readonly suspension: { readonly nodeId: string; readonly reason: string; readonly correlationId: string } | null;
}
