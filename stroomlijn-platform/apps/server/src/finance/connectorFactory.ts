import {
  ExactOnlineConnector,
  MollieSettlementsConnector,
  createExactOnlineThrottle,
} from '@stroomlijn/connectors';
import type { Money } from '@stroomlijn/finance';
import type { Database, Tx } from '../db/pool.js';
import type { OAuthManager } from '../oauth/manager.js';
import { CredentialVault, vaultAad } from '../security/vault.js';
import { findOAuthConnection, getCredential, getOAuthConnection } from '../repositories/secrets.js';
import { MollieAdapter } from './adapters/mollie.js';
import { ExactAdapter, readOutstandingAmount } from './adapters/exact.js';
import type { ConnectorFactory } from './jobs.js';
import type { FinancialConnector, WritingConnector } from './ports.js';

/**
 * De echte ConnectorFactory: van databaserij naar werkende adapter.
 *
 * In fase 4 was dit een interface met alleen testimplementaties. Dit bestand is
 * de laatste meter tussen "getest pakket" en "draaiend systeem", en het is
 * bewust de enige plek waar een geheim uit de kluis komt en in een connector
 * belandt.
 *
 * Drie eigenschappen die het veilig maken.
 *
 * **1. Ontsleutelen gebeurt met tenant en doel als meegetekende context.**
 * `vaultAad(tenantId, purpose, reference)` gaat als AAD mee in AES-256-GCM. Een
 * doos die uit de rij van een andere tenant komt, opent hier dus niet — ook niet
 * als iemand hem erin zou weten te schuiven.
 *
 * **2. Ontbrekende configuratie is een eigen fout, geen aanname.** Het dagboek
 * en de tegenrekening van Exact hebben geen zinnige standaard: ze volgen uit het
 * rekeningschema van de klant. Er wordt hier niets geraden. Boeken op een
 * rekening die wij verzonnen hebben is erger dan niet boeken.
 *
 * **3. "Opnieuw koppelen" en "even stuk" zijn verschillende fouten.** Een
 * ingetrokken token verandert niet vanzelf; blijven proberen levert alleen een
 * geblokkeerd account op. De worker gebruikt dat onderscheid om te besluiten of
 * een job herhaald mag worden.
 */

/* -------------------------------------------------------------------------- */
/*  Fouten                                                                     */
/* -------------------------------------------------------------------------- */

export type ConnectorSetupReason =
  /** Er is helemaal geen koppeling met dit systeem. */
  | 'notConnected'
  /** De koppeling bestaat maar de klant moet opnieuw autoriseren. */
  | 'needsReconnect'
  /** De koppeling werkt, maar er ontbreken instellingen om iets te kunnen doen. */
  | 'missingConfiguration';

export class ConnectorSetupError extends Error {
  readonly reason: ConnectorSetupReason;
  readonly system: string;
  /** Welke velden ontbreken. Dit is wat het onboardingscherm laat zien. */
  readonly missing: readonly string[];

  constructor(system: string, reason: ConnectorSetupReason, message: string, missing: readonly string[] = []) {
    super(message);
    this.name = 'ConnectorSetupError';
    this.system = system;
    this.reason = reason;
    this.missing = missing;
  }

  /** Kan opnieuw proberen dit oplossen? Nee — alle drie vragen om een mens. */
  get retryable(): boolean {
    return false;
  }
}

/* -------------------------------------------------------------------------- */
/*  Instellingen                                                               */
/* -------------------------------------------------------------------------- */

export interface TenantConnectorSettings {
  readonly exactDivision: number | null;
  readonly exactBankJournalCode: string | null;
  readonly exactSuspenseGlAccount: string | null;
  readonly exactConnectionId: string | null;
  readonly mollieCredentialName: string;
  readonly syncEnabled: boolean;
  readonly syncIntervalMinutes: number;
}

export async function readConnectorSettings(tx: Tx, tenantId: string): Promise<TenantConnectorSettings> {
  const row = await tx.queryOne<{
    exact_division: number | null;
    exact_bank_journal_code: string | null;
    exact_suspense_gl_account: string | null;
    exact_connection_id: string | null;
    mollie_credential_name: string;
    sync_enabled: boolean;
    sync_interval_minutes: number;
  }>(
    `SELECT exact_division, exact_bank_journal_code, exact_suspense_gl_account,
            exact_connection_id, mollie_credential_name, sync_enabled, sync_interval_minutes
       FROM reconciliation_settings WHERE tenant_id = $1`,
    [tenantId],
  );

  // Geen rij betekent: nog niets ingesteld. Dat is een geldige toestand voor een
  // nieuwe tenant en hoort geen fout te zijn — het hoort alleen te betekenen dat
  // er nog niet gesynchroniseerd of geboekt kan worden.
  return {
    exactDivision: row?.exact_division ?? null,
    exactBankJournalCode: row?.exact_bank_journal_code ?? null,
    exactSuspenseGlAccount: row?.exact_suspense_gl_account ?? null,
    exactConnectionId: row?.exact_connection_id ?? null,
    mollieCredentialName: row?.mollie_credential_name ?? 'mollie_api_key',
    syncEnabled: row?.sync_enabled ?? false,
    syncIntervalMinutes: row?.sync_interval_minutes ?? 60,
  };
}

/* -------------------------------------------------------------------------- */
/*  De fabriek                                                                 */
/* -------------------------------------------------------------------------- */

export interface ConnectorFactoryOptions {
  readonly database: Database;
  readonly vault: CredentialVault;
  readonly oauth: OAuthManager;
  /** Injecteerbaar zodat tests geen netwerk nodig hebben. */
  readonly fetch?: (input: string, init: RequestInit) => Promise<Response>;
  /** Basis-URL van Mollie; alleen anders in tests. */
  readonly mollieBaseUrl?: string;
  readonly exactBaseUrl?: string;
}

export class DatabaseConnectorFactory implements ConnectorFactory {
  private readonly database: Database;
  private readonly vault: CredentialVault;
  private readonly oauth: OAuthManager;
  private readonly fetchImpl: ((input: string, init: RequestInit) => Promise<Response>) | undefined;
  private readonly mollieBaseUrl: string | undefined;
  private readonly exactBaseUrl: string | undefined;

  constructor(options: ConnectorFactoryOptions) {
    this.database = options.database;
    this.vault = options.vault;
    this.oauth = options.oauth;
    this.fetchImpl = options.fetch;
    this.mollieBaseUrl = options.mollieBaseUrl;
    this.exactBaseUrl = options.exactBaseUrl;
  }

  /* ---------------------------------------------------------------------- */
  /*  Lezen                                                                  */
  /* ---------------------------------------------------------------------- */

  async reader(tenantId: string, system: string): Promise<FinancialConnector | undefined> {
    if (system === 'mollie') return this.mollie(tenantId);
    if (system === 'exactonline') return this.exact(tenantId);
    return undefined;
  }

  async writer(tenantId: string, system: string): Promise<WritingConnector | undefined> {
    // Alleen Exact schrijft. Mollie is in dit product uitsluitend een bron —
    // wij verplaatsen geen geld bij een PSP, we lezen wat er gebeurd is.
    if (system !== 'exactonline') return undefined;
    return this.exact(tenantId);
  }

  /* ---------------------------------------------------------------------- */
  /*  Mollie                                                                 */
  /* ---------------------------------------------------------------------- */

  /**
   * Bouwt de Mollie-adapter uit een versleutelde API-sleutel.
   *
   * Mollie loopt niet via OAuth maar via een sleutel in `credentials`. De
   * sleutel wordt **per aanroep** ontsleuteld en nooit in een veld bewaard: de
   * connector krijgt een functie, geen string. Daardoor staat er geen
   * leesbare sleutel in het geheugen te wachten op een heap dump, en verandert
   * een gedraaide sleutel vanzelf mee.
   */
  async mollie(tenantId: string): Promise<MollieAdapter> {
    const settings = await this.database.withTenant(tenantId, (tx) => readConnectorSettings(tx, tenantId));
    const name = settings.mollieCredentialName;

    const stored = await this.database.withTenant(tenantId, (tx) => getCredential(tx, name));
    if (stored === undefined) {
      throw new ConnectorSetupError(
        'mollie',
        'notConnected',
        `Er is geen Mollie-sleutel opgeslagen onder '${name}'. Voeg hem toe bij Koppelingen.`,
        ['mollieApiKey'],
      );
    }

    const connector = new MollieSettlementsConnector({
      accessToken: async () => {
        // Opnieuw ophalen én opnieuw ontsleutelen. Zie de kop: geen leesbare
        // sleutel die blijft rondhangen.
        const fresh = await this.database.withTenant(tenantId, (tx) => getCredential(tx, name));
        if (fresh === undefined) {
          throw new ConnectorSetupError('mollie', 'notConnected', 'De Mollie-sleutel is verwijderd.', ['mollieApiKey']);
        }
        return this.vault.decrypt(fresh.secret_box, vaultAad(tenantId, 'credential', name));
      },
      ...(this.mollieBaseUrl === undefined ? {} : { baseUrl: this.mollieBaseUrl }),
      ...(this.fetchImpl === undefined ? {} : { http: { fetch: this.fetchImpl } }),
    });

    return new MollieAdapter({ connector });
  }

  /* ---------------------------------------------------------------------- */
  /*  Exact Online                                                           */
  /* ---------------------------------------------------------------------- */

  /**
   * Bouwt de Exact-adapter uit een OAuth-koppeling plus drie instellingen.
   *
   * De drie instellingen zijn verplicht en worden hier gecontroleerd, niet
   * geraden. Dat is de reden dat onboarding vandaag niet zelfbedienend is, en
   * het is de goede kant om op te falen: een `missingConfiguration`-fout is
   * hinderlijk, een boeking op een verzonnen grootboekrekening is duur.
   */
  async exact(tenantId: string): Promise<ExactAdapter> {
    const settings = await this.database.withTenant(tenantId, (tx) => readConnectorSettings(tx, tenantId));

    const connection = await this.database.withTenant(tenantId, async (tx) =>
      settings.exactConnectionId === null
        ? findOAuthConnection(tx, 'exactonline', 'default')
        : getOAuthConnection(tx, settings.exactConnectionId),
    );

    if (connection === undefined) {
      throw new ConnectorSetupError(
        'exactonline',
        'notConnected',
        'Er is geen koppeling met Exact Online. Autoriseer eerst bij Koppelingen.',
        ['exactConnection'],
      );
    }
    if (connection.status !== 'connected') {
      throw new ConnectorSetupError(
        'exactonline',
        'needsReconnect',
        `De koppeling met Exact Online staat op '${connection.status}'` +
          `${connection.last_error === null ? '' : `: ${connection.last_error}`}. Opnieuw autoriseren is nodig.`,
        ['exactConnection'],
      );
    }

    const missing: string[] = [];
    if (settings.exactDivision === null) missing.push('exactDivision');
    if (settings.exactBankJournalCode === null) missing.push('exactBankJournalCode');
    if (settings.exactSuspenseGlAccount === null) missing.push('exactSuspenseGlAccount');
    if (missing.length > 0) {
      throw new ConnectorSetupError(
        'exactonline',
        'missingConfiguration',
        'De administratie, het dagboek of de tegenrekening is nog niet ingesteld. ' +
          'Deze waarden volgen uit het rekeningschema van de klant en worden bewust niet geraden.',
        missing,
      );
    }

    return new ExactAdapter({
      connector: this.rawExact(tenantId, connection.id, settings.exactDivision as number),
      bankJournalCode: settings.exactBankJournalCode as string,
      suspenseGLAccount: settings.exactSuspenseGlAccount as string,
    });
  }

  /**
   * De kale Exact-connector, zonder dat de boekingsinstellingen bekend hoeven
   * te zijn.
   *
   * Dit is wat het onboardingscherm nodig heeft: je moet de administraties,
   * dagboeken en grootboekrekeningen kúnnen ophalen vóórdat je ze hebt
   * ingesteld. De adapter zelf weigert zonder die instellingen, en terecht —
   * maar lezen mag wel.
   */
  rawExact(tenantId: string, connectionId: string, division: number): ExactOnlineConnector {
    return new ExactOnlineConnector({
      division,
      // Het token komt per aanroep uit de OAuth-manager, die zelf ververst
      // wanneer het bijna verlopen is. Hier wordt dus nooit een token bewaard.
      accessToken: async () => (await this.oauth.getAccessToken(tenantId, connectionId)).accessToken,
      refreshAccessToken: async () => {
        // Eén poging. Lukt het verversen niet, dan is de koppeling stuk en helpt
        // herhalen niet.
        await this.oauth.refresh(tenantId, connectionId);
        return true;
      },
      throttle: createExactOnlineThrottle(),
      ...(this.exactBaseUrl === undefined ? {} : { baseUrl: this.exactBaseUrl }),
      ...(this.fetchImpl === undefined ? {} : { http: { fetch: this.fetchImpl } }),
    });
  }

  /** Levert de kale connector op basis van de opgeslagen instellingen. */
  async rawExactForTenant(tenantId: string, divisionOverride?: number): Promise<ExactOnlineConnector> {
    const settings = await this.database.withTenant(tenantId, (tx) => readConnectorSettings(tx, tenantId));
    const connection = await this.database.withTenant(tenantId, async (tx) =>
      settings.exactConnectionId === null
        ? findOAuthConnection(tx, 'exactonline', 'default')
        : getOAuthConnection(tx, settings.exactConnectionId),
    );
    if (connection === undefined) {
      throw new ConnectorSetupError('exactonline', 'notConnected', 'Er is geen koppeling met Exact Online.', [
        'exactConnection',
      ]);
    }
    // Divisie 1 als tijdelijke waarde tijdens onboarding: `listDivisions` en
    // `/current/Me` hebben er een nodig in het pad, maar het antwoord hangt er
    // niet van af.
    const division = divisionOverride ?? settings.exactDivision ?? 1;
    return this.rawExact(tenantId, connection.id, division);
  }

  /* ---------------------------------------------------------------------- */
  /*  Hervalidatie                                                           */
  /* ---------------------------------------------------------------------- */

  /**
   * Leest het openstaande bedrag opnieuw, vlak vóór het boeken.
   *
   * Dit is de laatste controle in de keten. Faalt hij, dan wordt er **niet**
   * geboekt — niet kunnen lezen is niet hetzelfde als ongewijzigd.
   */
  async readOutstanding(tenantId: string, system: string, resource: string): Promise<Money | null> {
    if (system !== 'exactonline') return null;
    const adapter = await this.exact(tenantId);
    void adapter;
    const connector = await this.rawExactForTenant(tenantId);
    return readOutstandingAmount(connector, resource);
  }

  /* ---------------------------------------------------------------------- */
  /*  Status voor het scherm                                                 */
  /* ---------------------------------------------------------------------- */

  /**
   * Wat is de stand van de koppelingen van deze tenant?
   *
   * Bewust géén netwerkaanroepen: dit vult een overzichtsscherm en mag niet
   * traag zijn of stukgaan omdat een leverancier eruit ligt. De echte
   * gezondheidscontrole is een aparte, expliciete actie.
   */
  async describe(tenantId: string): Promise<{
    readonly mollie: { ready: boolean; detail: string };
    readonly exact: { ready: boolean; detail: string; missing: readonly string[] };
    readonly settings: TenantConnectorSettings;
  }> {
    const settings = await this.database.withTenant(tenantId, (tx) => readConnectorSettings(tx, tenantId));

    const mollieCredential = await this.database.withTenant(tenantId, (tx) =>
      getCredential(tx, settings.mollieCredentialName),
    );

    const connection = await this.database.withTenant(tenantId, async (tx) =>
      settings.exactConnectionId === null
        ? findOAuthConnection(tx, 'exactonline', 'default')
        : getOAuthConnection(tx, settings.exactConnectionId),
    );

    const missing: string[] = [];
    if (connection === undefined) missing.push('exactConnection');
    if (settings.exactDivision === null) missing.push('exactDivision');
    if (settings.exactBankJournalCode === null) missing.push('exactBankJournalCode');
    if (settings.exactSuspenseGlAccount === null) missing.push('exactSuspenseGlAccount');

    return {
      mollie: {
        ready: mollieCredential !== undefined,
        detail:
          mollieCredential === undefined
            ? `Nog geen sleutel opgeslagen onder '${settings.mollieCredentialName}'.`
            : 'Sleutel aanwezig. Let op: uitbetalingen zijn alleen zichtbaar met een live-sleutel.',
      },
      exact: {
        ready: missing.length === 0 && connection?.status === 'connected',
        detail:
          connection === undefined
            ? 'Nog niet gekoppeld.'
            : connection.status !== 'connected'
              ? `Koppeling staat op '${connection.status}'; opnieuw autoriseren is nodig.`
              : missing.length === 0
                ? 'Gekoppeld en volledig ingesteld.'
                : 'Gekoppeld, maar de boekingsinstellingen ontbreken nog.',
        missing,
      },
      settings,
    };
  }
}
