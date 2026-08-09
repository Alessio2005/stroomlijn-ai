import {
  EBoekhoudenConnector,
  ExactOnlineConnector,
  KvkConnector,
  MollieConnector,
  MoneybirdConnector,
  SnelStartConnector,
  ViesConnector,
  isConnectorError,
} from '@stroomlijn/connectors';
import type { FastifyInstance } from 'fastify';
import { ApiError } from '../http/errors.js';
import { requireOneOf } from '../http/validate.js';
import { authOf, requireAuth } from '../auth/context.js';
import { writeAudit } from '../repositories/identity.js';
import { getCredential, listCredentials, listOAuthConnections } from '../repositories/secrets.js';
import { vaultAad } from '../security/vault.js';
import type { Services } from '../services.js';

/**
 * Het koppelingenoverzicht van de klant.
 *
 * De vijf connectoren zitten technisch heel verschillend in elkaar — twee met
 * OAuth2, één met een sleutel van de klant, twee met een abonnement van
 * Stroomlijn zelf — maar voor de klant is het één vraag: *werkt deze koppeling,
 * en zo niet, wat moet ik doen?* Deze routes vertalen die verschillen naar één
 * antwoordvorm, zodat het dashboard vijf gelijkvormige tegels kan tonen.
 *
 * De verbindingstest doet met opzet een échte call naar de leverancier. Een
 * test die alleen kijkt of er een sleutel is opgeslagen, zegt niets: een
 * ingetrokken sleutel ziet er in de database precies zo uit als een geldige.
 */

export type ConnectorId = 'moneybird' | 'exactonline' | 'eboekhouden' | 'snelstart' | 'mollie' | 'kvk' | 'vies';

export const CONNECTOR_IDS = [
  'moneybird',
  'exactonline',
  'eboekhouden',
  'snelstart',
  'mollie',
  'kvk',
  'vies',
] as const;

/**
 * `oauth2` — de klant autoriseert Stroomlijn bij de leverancier.
 * `api_key` — de klant plakt een eigen sleutel in het dashboard.
 * `platform` — Stroomlijn levert de toegang; de klant hoeft niets te doen.
 */
type ConnectorKind = 'oauth2' | 'api_key' | 'platform';

interface CatalogEntry {
  readonly id: ConnectorId;
  readonly label: string;
  readonly category: string;
  readonly kind: ConnectorKind;
  readonly description: string;
  /** Alleen bij `api_key`: onder welke naam de sleutel wordt bewaard. */
  readonly credentialName?: string;
}

const CATALOG: readonly CatalogEntry[] = [
  {
    id: 'moneybird',
    label: 'Moneybird',
    category: 'Boekhouding',
    kind: 'oauth2',
    description: 'Facturen aanmaken en versturen, contacten bijhouden en betalingen terugkoppelen.',
  },
  {
    id: 'exactonline',
    label: 'Exact Online',
    category: 'Boekhouding',
    kind: 'oauth2',
    description: 'Verkoopfacturen en relaties, met OData-paginering over grote administraties.',
  },
  {
    id: 'eboekhouden',
    label: 'e-Boekhouden.nl',
    category: 'Boekhouding',
    kind: 'api_key',
    credentialName: 'eboekhouden-api-token',
    description:
      'Relaties, grootboek en mutaties. U maakt zelf een API-token aan in uw e-Boekhouden-account; wij wisselen dat per run in voor een sessie.',
  },
  {
    id: 'snelstart',
    label: 'SnelStart',
    category: 'Boekhouding',
    kind: 'api_key',
    credentialName: 'snelstart-client-key',
    description:
      'Relaties, grootboek en verkoopboekingen. U levert de koppelsleutel uit uw SnelStart-abonnement; het abonnement op de API zelf regelt Stroomlijn.',
  },
  {
    id: 'mollie',
    label: 'Mollie',
    category: 'Betalingen',
    kind: 'api_key',
    credentialName: 'mollie-api-key',
    description: 'Betaallinks en betalingen, met HMAC-gecontroleerde webhooks bij elke statuswijziging.',
  },
  {
    id: 'kvk',
    label: 'KVK',
    category: 'Verrijking',
    kind: 'platform',
    description: 'Bedrijfsgegevens ophalen bij intake: handelsnaam, adres en vestigingen op KVK-nummer.',
  },
  {
    id: 'vies',
    label: 'VIES',
    category: 'Verrijking',
    kind: 'platform',
    description: 'Btw-nummers controleren bij de Europese Commissie, inclusief bewijsnummer.',
  },
];

/** De statussen die het dashboard als badge toont. */
type ConnectorStatus = 'connected' | 'not_connected' | 'unavailable' | 'expired' | 'error';

export function registerConnectorRoutes(app: FastifyInstance, services: Services): void {
  const { config, database, vault, oauth, authenticator, fetch: httpFetch } = services;

  /** Is de platformkant van deze connector ingericht? */
  function platformReady(entry: CatalogEntry): boolean {
    switch (entry.kind) {
      case 'oauth2':
        return config.oauthClients[entry.id] !== undefined;
      case 'platform':
        return entry.id === 'vies' || config.kvkApiKey !== undefined;
      default:
        // SnelStart heeft naast de sleutel van de klant ook ónze subscription
        // key nodig. Zonder die key geeft de gateway een 401 die niet van een
        // afgewezen koppelsleutel te onderscheiden is — de klant zou dan zijn
        // eigen, correcte sleutel gaan zitten controleren.
        return entry.id !== 'snelstart' || config.snelstartSubscriptionKey !== undefined;
    }
  }

  app.get('/api/connectors', {
    preHandler: requireAuth(authenticator, 'credentials:read'),
    handler: async (request) => {
      const auth = authOf(request);
      const { connections, credentials } = await database.withTenant(auth.tenantId, async (tx) => ({
        connections: await listOAuthConnections(tx),
        credentials: await listCredentials(tx),
      }));

      return CATALOG.map((entry) => {
        const ready = platformReady(entry);
        const linked = connections.filter((row) => row.provider === entry.id);
        const credential =
          entry.credentialName === undefined
            ? undefined
            : credentials.find((row) => row.name === entry.credentialName);

        let status: ConnectorStatus;
        if (!ready) status = 'unavailable';
        else if (entry.kind === 'oauth2') {
          if (linked.length === 0) status = 'not_connected';
          else if (linked.some((row) => row.status === 'connected')) status = 'connected';
          else status = (linked[0]?.status as ConnectorStatus) ?? 'error';
        } else if (entry.kind === 'api_key') {
          status = credential === undefined ? 'not_connected' : 'connected';
        } else {
          status = 'connected';
        }

        return {
          id: entry.id,
          label: entry.label,
          category: entry.category,
          kind: entry.kind,
          description: entry.description,
          status,
          /** Kan de klant hier zelf iets doen, of moet Stroomlijn eerst inrichten? */
          available: ready,
          credentialName: entry.credentialName ?? null,
          hasCredential: credential !== undefined,
          credentialUpdatedAt: credential?.updated_at ?? null,
          /** Een test is pas zinvol als er iets te testen valt. */
          testable:
            ready &&
            (entry.kind === 'platform' ||
              (entry.kind === 'oauth2' && linked.length > 0) ||
              (entry.kind === 'api_key' && credential !== undefined)),
          connections: linked.map((row) => ({
            id: row.id,
            label: row.label,
            externalAccountId: row.external_account_id,
            status: row.status,
            expiresAt: row.expires_at,
            lastRefreshedAt: row.last_refreshed_at,
            lastError: row.last_error,
          })),
        };
      });
    },
  });

  /**
   * Verbindingstest: één echte, onschuldige leescall per connector.
   *
   * Bewust een leesactie — nooit iets dat bij de klant een factuur, betaling of
   * contact achterlaat. Wat terugkomt is één zin die de klant begrijpt plus,
   * waar dat kan, een detail dat bewijst dat de juiste administratie is gekozen.
   */
  app.post('/api/connectors/:id/test', {
    preHandler: requireAuth(authenticator, 'credentials:write'),
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    handler: async (request) => {
      const auth = authOf(request);
      const id = requireOneOf({ id: (request.params as { id?: unknown }).id }, 'id', CONNECTOR_IDS);
      const entry = CATALOG.find((candidate) => candidate.id === id) as CatalogEntry;

      if (!platformReady(entry)) {
        throw new ApiError(
          503,
          'not_configured',
          `${entry.label} is nog niet ingericht door Stroomlijn. Neem contact op om deze koppeling aan te zetten.`,
        );
      }

      const started = Date.now();
      let outcome: { ok: true; message: string; detail: string | null };
      try {
        outcome = { ok: true, ...(await runTest(id, auth.tenantId)) };
      } catch (error) {
        // Een ApiError betekent dat de test niet eens kón draaien — er is nog
        // geen sleutel of koppeling. Dat is geen testuitslag maar een
        // voorwaarde waar de klant iets aan moet doen, dus die gaat als
        // foutstatus terug in plaats van als "ok: false".
        if (error instanceof ApiError) throw error;

        const message = describeFailure(entry.label, error);
        await database.withTenant(auth.tenantId, (tx) =>
          writeAudit(tx, {
            tenantId: auth.tenantId,
            actorType: auth.actorType,
            actorId: auth.actorId,
            action: 'connector.test_failed',
            subject: id,
            metadata: { message },
          }),
        );
        request.log.warn({ err: error, connector: id }, 'verbindingstest mislukte');
        return { id, ok: false, message, detail: null, durationMs: Date.now() - started };
      }

      await database.withTenant(auth.tenantId, (tx) =>
        writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: auth.actorType,
          actorId: auth.actorId,
          action: 'connector.test_ok',
          subject: id,
        }),
      );
      return { id, ...outcome, durationMs: Date.now() - started };
    },
  });

  /* ------------------------------ de tests zelf ----------------------------- */

  async function runTest(id: ConnectorId, tenantId: string): Promise<{ message: string; detail: string | null }> {
    switch (id) {
      case 'moneybird':
        return testMoneybird(tenantId);
      case 'exactonline':
        return testExactOnline(tenantId);
      case 'eboekhouden':
        return testEBoekhouden(tenantId);
      case 'snelstart':
        return testSnelStart(tenantId);
      case 'mollie':
        return testMollie(tenantId);
      case 'kvk':
        return testKvk();
      case 'vies':
        return testVies();
    }
  }

  /** De eerste bruikbare koppeling van een provider, of een nette 409. */
  async function firstConnection(tenantId: string, provider: ConnectorId) {
    const rows = await database.withTenant(tenantId, (tx) => listOAuthConnections(tx));
    const linked = rows.filter((row) => row.provider === provider);
    const usable = linked.find((row) => row.status === 'connected') ?? linked[0];
    if (usable === undefined) {
      throw ApiError.conflict('Er is nog geen koppeling om te testen. Koppel eerst via OAuth2.');
    }
    return usable;
  }

  async function testMoneybird(tenantId: string): Promise<{ message: string; detail: string | null }> {
    const connection = await firstConnection(tenantId, 'moneybird');
    const connector = new MoneybirdConnector({
      administrationId: connection.external_account_id ?? '0',
      accessToken: async () => (await oauth.getAccessToken(tenantId, connection.id)).accessToken,
      http: { fetch: httpFetch },
    });
    const administrations = await connector.listAdministrations();
    const current = administrations.find((row) => row.id === connection.external_account_id);
    return {
      message: `Moneybird antwoordt. ${administrations.length} administratie(s) beschikbaar.`,
      detail: current === undefined ? null : `Actieve administratie: ${current.name}`,
    };
  }

  async function testExactOnline(tenantId: string): Promise<{ message: string; detail: string | null }> {
    const connection = await firstConnection(tenantId, 'exactonline');
    const division = Number(connection.external_account_id);
    if (!Number.isInteger(division) || division <= 0) {
      throw ApiError.conflict('Deze Exact Online-koppeling heeft nog geen divisie; koppel opnieuw.');
    }
    const connector = new ExactOnlineConnector({
      division,
      accessToken: async () => (await oauth.getAccessToken(tenantId, connection.id)).accessToken,
      ...(config.oauthClients['exactonline']?.apiBaseUrlOverride === undefined
        ? {}
        : { baseUrl: config.oauthClients['exactonline'].apiBaseUrlOverride }),
      http: { fetch: httpFetch },
    });
    const me = await connector.me();
    return {
      message: 'Exact Online antwoordt en herkent de koppeling.',
      detail: `Aangemeld als ${me.fullName ?? me.email ?? me.userId} · divisie ${me.currentDivision}`,
    };
  }

  /** Leest het opgeslagen geheim van deze tenant, of legt uit wat er ontbreekt. */
  async function readSecret(tenantId: string, name: string, missing: string): Promise<string> {
    const stored = await database.withTenant(tenantId, (tx) => getCredential(tx, name));
    if (stored === undefined) throw ApiError.conflict(missing);
    return vault.decrypt(stored.secret_box, vaultAad(tenantId, 'credential', name));
  }

  /**
   * e-Boekhouden: één lichte leescall.
   *
   * `listLedgers` is de goedkoopste bevestiging dat het token echt bij een
   * administratie hoort — een sessie openen lukt namelijk ook met een token dat
   * verder nergens rechten op heeft.
   */
  async function testEBoekhouden(tenantId: string): Promise<{ message: string; detail: string | null }> {
    const token = await readSecret(
      tenantId,
      'eboekhouden-api-token',
      'Er is nog geen e-Boekhouden-token opgeslagen.',
    );
    const connector = new EBoekhoudenConnector({
      accessToken: token,
      ...(config.eboekhoudenBaseUrl === undefined ? {} : { baseUrl: config.eboekhoudenBaseUrl }),
      fetch: httpFetch,
    });
    const ledgers = await connector.listLedgers({ limit: 5 });
    return {
      message: 'e-Boekhouden accepteert het token.',
      detail:
        ledgers.count === 0
          ? 'De administratie heeft nog geen grootboekrekeningen.'
          : `${ledgers.count} grootboekrekening(en) gevonden, bijvoorbeeld "${ledgers.items[0]?.description}".`,
    };
  }

  async function testSnelStart(tenantId: string): Promise<{ message: string; detail: string | null }> {
    const clientKey = await readSecret(
      tenantId,
      'snelstart-client-key',
      'Er is nog geen SnelStart-koppelsleutel opgeslagen.',
    );
    const connector = new SnelStartConnector({
      clientKey,
      subscriptionKey: config.snelstartSubscriptionKey as string,
      ...(config.snelstartBaseUrl === undefined ? {} : { baseUrl: config.snelstartBaseUrl }),
      ...(config.snelstartTokenUrl === undefined ? {} : { tokenUrl: config.snelstartTokenUrl }),
      fetch: httpFetch,
    });
    const ledgers = await connector.listLedgers();
    return {
      message: 'SnelStart accepteert de koppelsleutel.',
      detail:
        ledgers.length === 0
          ? 'De administratie heeft nog geen grootboekrekeningen.'
          : `${ledgers.length} grootboekrekening(en) gevonden, bijvoorbeeld "${ledgers[0]?.omschrijving}".`,
    };
  }

  async function testMollie(tenantId: string): Promise<{ message: string; detail: string | null }> {
    const name = 'mollie-api-key';
    const stored = await database.withTenant(tenantId, (tx) => getCredential(tx, name));
    if (stored === undefined) {
      throw ApiError.conflict('Er is nog geen Mollie-sleutel opgeslagen.');
    }
    const key = vault.decrypt(stored.secret_box, vaultAad(tenantId, 'credential', name));
    const connector = new MollieConnector({
      accessToken: async () => key,
      http: { fetch: httpFetch },
    });
    const payments = await connector.listPayments(1);
    return {
      message: 'Mollie accepteert de opgeslagen sleutel.',
      detail: payments.length === 0 ? 'Nog geen betalingen in deze account.' : `Laatste betaling: ${payments[0]?.id}`,
    };
  }

  async function testKvk(): Promise<{ message: string; detail: string | null }> {
    const connector = new KvkConnector({
      apiKey: config.kvkApiKey as string,
      ...(config.kvkBaseUrl === undefined ? {} : { baseUrl: config.kvkBaseUrl }),
      http: { fetch: httpFetch },
    });
    const result = await connector.zoeken({ naam: 'Stroomlijn' });
    return {
      message: 'De KVK-zoekdienst antwoordt.',
      detail: `${result.totaal} resultaten op een proefzoekopdracht.`,
    };
  }

  async function testVies(): Promise<{ message: string; detail: string | null }> {
    const states = await new ViesConnector({ http: { fetch: httpFetch } }).status();
    const available = states.filter((state) => state.availability.toLowerCase() === 'available').length;
    return {
      message: 'VIES antwoordt.',
      detail: `${available} van ${states.length} lidstaten is nu bereikbaar.`,
    };
  }
}

/**
 * Vertaalt een mislukte test naar iets dat de klant verder helpt. Alles wat
 * naar de techniek erachter verwijst — URL's, sleutels, responsbodies — blijft
 * in het log; hier staat uitsluitend wat er te doen valt.
 */
function describeFailure(label: string, error: unknown): string {
  if (isConnectorError(error)) {
    switch (error.kind) {
      case 'auth':
        return `${label} weigerde de gegevens. De sleutel of koppeling is verlopen of ingetrokken — koppel opnieuw.`;
      case 'rate_limit':
        return `${label} heeft de aanvraaglimiet bereikt. Probeer het over een minuut opnieuw.`;
      case 'network':
      case 'timeout':
        return `${label} was niet bereikbaar. Dat ligt aan de kant van de leverancier; probeer het zo nog eens.`;
      case 'configuration':
        return `De ${label}-koppeling is onvolledig ingericht.`;
      case 'http':
        return error.status === 403
          ? `${label} staat deze actie niet toe. Controleer of de koppeling de juiste rechten heeft.`
          : `${label} gaf een onverwacht antwoord (HTTP ${error.status ?? '?'}).`;
      default:
        return `${label} gaf een antwoord dat wij niet konden lezen.`;
    }
  }
  return `De test op ${label} is niet gelukt.`;
}
