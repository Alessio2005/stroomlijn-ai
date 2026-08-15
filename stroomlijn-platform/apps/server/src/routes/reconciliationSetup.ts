import type { FastifyInstance } from 'fastify';
import { ApiError } from '../http/errors.js';
import { asObject, optionalBoolean, optionalNumber, optionalString, requireString } from '../http/validate.js';
import { authOf, requireAuth } from '../auth/context.js';
import { upsertCredential } from '../repositories/secrets.js';
import { recordAudit } from '../repositories/integration.js';
import { ConnectorSetupError } from '../finance/connectorFactory.js';
import { vaultAad } from '../security/vault.js';
import type { Services } from '../services.js';

/**
 * Onboarding: de koppelingen instelbaar maken.
 *
 * Dit scherm bestaat om één reden. Het Fase 4-rapport noemde als grootste
 * onboardinggat dat de administratie, het dagboek en de tegenrekening van Exact
 * constructor-argumenten waren — er wás geen manier om ze in te stellen zonder
 * code te wijzigen. Dat maakte elke klant een deploy.
 *
 * Twee regels bepalen de vorm.
 *
 * **1. Er wordt niets geraden.** Het dagboek en de tegenrekening volgen uit het
 * rekeningschema van de klant. De keuzes worden daarom bij Exact zélf opgehaald
 * en als lijst getoond; er is geen standaardwaarde en er is geen vrij tekstveld
 * waarin iemand iets kan typen dat niet bestaat.
 *
 * **2. Een geheim gaat er alleen in, nooit uit.** De Mollie-sleutel wordt
 * versleuteld opgeslagen en daarna nooit meer teruggegeven — ook niet
 * gemaskeerd. Het scherm toont of er een sleutel ís, niet welke.
 */

/** Vertaalt een opzetfout naar een net HTTP-antwoord met bruikbare velden. */
function toApiError(error: unknown): never {
  if (error instanceof ConnectorSetupError) {
    // 409 en niet 400: het verzoek klopt, de wereld is nog niet klaar.
    throw ApiError.conflict(error.message, { reason: error.reason, missing: error.missing });
  }
  throw error;
}

export function registerReconciliationSetupRoutes(app: FastifyInstance, services: Services): void {
  const { database, authenticator, connectors, vault, syncScheduler } = services;

  /* ------------------------------------------------------------------------ */
  /*  Status                                                                   */
  /* ------------------------------------------------------------------------ */

  app.get('/api/reconciliation/setup', {
    preHandler: requireAuth(authenticator, 'credentials:read'),
    handler: async (request) => {
      const auth = authOf(request);
      const status = await connectors.describe(auth.tenantId);

      return {
        mollie: status.mollie,
        exact: status.exact,
        settings: {
          exactDivision: status.settings.exactDivision,
          exactBankJournalCode: status.settings.exactBankJournalCode,
          exactSuspenseGlAccount: status.settings.exactSuspenseGlAccount,
          syncEnabled: status.settings.syncEnabled,
          syncIntervalMinutes: status.settings.syncIntervalMinutes,
        },
        // Wat er nog moet gebeuren, in volgorde. Dit stuurt het scherm.
        nextSteps: buildNextSteps(status),
      };
    },
  });

  /* ------------------------------------------------------------------------ */
  /*  Keuzelijsten uit Exact                                                   */
  /* ------------------------------------------------------------------------ */

  /**
   * De administraties waar deze koppeling bij mag.
   *
   * Dit is de enige lijst die opgehaald kan worden vóórdat er een divisie
   * gekozen is — vandaar `rawExactForTenant`, dat een voorlopige divisie
   * gebruikt om het pad te vullen zonder dat het antwoord ervan afhangt.
   */
  app.get('/api/reconciliation/setup/divisions', {
    preHandler: requireAuth(authenticator, 'credentials:read'),
    handler: async (request) => {
      const auth = authOf(request);
      try {
        const connector = await connectors.rawExactForTenant(auth.tenantId);
        const divisions = await connector.listDivisions();
        return divisions
          .filter((division) => !division.hidden)
          .map((division) => ({
            code: division.code,
            name: division.description ?? division.customerName ?? `Administratie ${division.code}`,
            country: division.country ?? null,
            currency: division.currency ?? null,
          }));
      } catch (error) {
        toApiError(error);
      }
    },
  });

  /**
   * De dagboeken van het type 'bank' (`Type eq 12` in Exact).
   *
   * Alleen bankdagboeken: een bankboeking in een verkoopdagboek is een fout die
   * de boekhouder later met de hand moet rechtzetten, dus die keuze bieden we
   * niet aan.
   */
  app.get('/api/reconciliation/setup/journals', {
    preHandler: requireAuth(authenticator, 'credentials:read'),
    handler: async (request) => {
      const auth = authOf(request);
      const division = optionalNumber(asObject(request.query ?? {}), 'division', { min: 1 });
      try {
        const connector = await connectors.rawExactForTenant(auth.tenantId, division);
        const rows = await connector.query('financial/Journals', {
          select: ['Code', 'Description', 'Type', 'Currency', 'Bank'],
          filter: 'Type eq 12',
          orderby: 'Code',
          maxPages: 2,
        });
        return rows.map((row) => {
          const journal = row as Record<string, unknown>;
          return {
            code: String(journal['Code'] ?? '').trim(),
            description: typeof journal['Description'] === 'string' ? journal['Description'] : '',
            currency: typeof journal['Currency'] === 'string' ? journal['Currency'].trim() : null,
          };
        });
      } catch (error) {
        toApiError(error);
      }
    },
  });

  /**
   * Grootboekrekeningen om als tegenrekening te kiezen.
   *
   * Er wordt bewust niet gefilterd op een 'juist' rekeningtype. Welke rekening
   * hier hoort is een boekhoudkundig oordeel van de klant of zijn accountant —
   * vaak een tussenrekening, soms de bankrekening zelf. Voorselecteren zou
   * suggereren dat wij het weten.
   */
  app.get('/api/reconciliation/setup/gl-accounts', {
    preHandler: requireAuth(authenticator, 'credentials:read'),
    handler: async (request) => {
      const auth = authOf(request);
      const query = asObject(request.query ?? {});
      const division = optionalNumber(query, 'division', { min: 1 });
      const search = optionalString(query, 'search', { maxLength: 60 });

      try {
        const connector = await connectors.rawExactForTenant(auth.tenantId, division);
        const escaped = search?.replace(/'/g, "''");
        const rows = await connector.query('financial/GLAccounts', {
          select: ['Code', 'Description', 'Type', 'BalanceSide'],
          ...(escaped === undefined || escaped === ''
            ? {}
            : { filter: `substringof('${escaped}', Description) or startswith(Code, '${escaped}')` }),
          orderby: 'Code',
          top: 100,
          maxPages: 2,
        });
        return rows.map((row) => {
          const account = row as Record<string, unknown>;
          return {
            code: String(account['Code'] ?? '').trim(),
            description: typeof account['Description'] === 'string' ? account['Description'] : '',
          };
        });
      } catch (error) {
        toApiError(error);
      }
    },
  });

  /* ------------------------------------------------------------------------ */
  /*  Opslaan                                                                  */
  /* ------------------------------------------------------------------------ */

  app.put('/api/reconciliation/setup', {
    preHandler: requireAuth(authenticator, 'credentials:write'),
    handler: async (request) => {
      const auth = authOf(request);
      const body = asObject(request.body);

      const division = optionalNumber(body, 'exactDivision', { min: 1 });
      const journal = optionalString(body, 'exactBankJournalCode', { maxLength: 10 });
      const glAccount = optionalString(body, 'exactSuspenseGlAccount', { maxLength: 30 });
      const referencePattern = optionalString(body, 'referencePattern', { maxLength: 200 });
      const syncEnabled = optionalBoolean(body, 'syncEnabled');
      const interval = optionalNumber(body, 'syncIntervalMinutes', { min: 5, max: 1440 });

      // Het patroon wordt hier gecompileerd en niet pas bij het matchen. Een
      // ongeldig patroon is een instelfout die de klant nú moet zien, niet
      // vannacht in een sync die stilvalt.
      if (referencePattern !== undefined && referencePattern !== '') {
        try {
          new RegExp(referencePattern, 'u');
        } catch (error) {
          throw ApiError.badRequest(
            `Het referentiepatroon is geen geldige reguliere expressie: ` +
              `${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }

      // Alle drie of geen van drieën. De database bewaakt dit ook, maar een
      // nette melding is beter dan een constraint-fout.
      const provided = [division, journal, glAccount].filter((value) => value !== undefined && value !== '');
      if (provided.length > 0 && provided.length < 3) {
        throw ApiError.badRequest(
          'Administratie, dagboek en tegenrekening horen bij elkaar. Vul ze alle drie in, of laat ze alle drie leeg.',
        );
      }

      const saved = await database.withTenant(auth.tenantId, async (tx) => {
        const row = await tx.queryOne<{ exact_division: number | null; sync_enabled: boolean }>(
          `INSERT INTO reconciliation_settings
             (tenant_id, exact_division, exact_bank_journal_code, exact_suspense_gl_account,
              reference_pattern, sync_enabled, sync_interval_minutes)
           VALUES ($1, $2, $3, $4, $5, coalesce($6, false), coalesce($7, 60))
           ON CONFLICT (tenant_id) DO UPDATE
             SET exact_division            = coalesce($2, reconciliation_settings.exact_division),
                 exact_bank_journal_code   = coalesce($3, reconciliation_settings.exact_bank_journal_code),
                 exact_suspense_gl_account = coalesce($4, reconciliation_settings.exact_suspense_gl_account),
                 reference_pattern         = coalesce($5, reconciliation_settings.reference_pattern),
                 sync_enabled              = coalesce($6, reconciliation_settings.sync_enabled),
                 sync_interval_minutes     = coalesce($7, reconciliation_settings.sync_interval_minutes),
                 updated_at                = now()
           RETURNING exact_division, sync_enabled`,
          [
            auth.tenantId,
            division ?? null,
            journal ?? null,
            glAccount ?? null,
            referencePattern ?? null,
            syncEnabled ?? null,
            interval ?? null,
          ],
        );

        await recordAudit(tx, auth.tenantId, {
          actorType: 'user',
          actorId: auth.actorId,
          action: 'finance.setup.updated',
          subject: `tenant:${auth.tenantId}`,
          // De waarden zelf zijn geen geheim en horen in het spoor: "op welke
          // rekening boekten we in maart" is een vraag die later gesteld wordt.
          metadata: {
            exactDivision: division ?? null,
            exactBankJournalCode: journal ?? null,
            exactSuspenseGlAccount: glAccount ?? null,
            syncEnabled: syncEnabled ?? null,
          },
        });

        return row;
      });

      // Instellingen gewijzigd betekent: een tenant die stilstond mag weer mee.
      await syncScheduler.resume(auth.tenantId);

      return { saved: true, exactDivision: saved?.exact_division ?? null, syncEnabled: saved?.sync_enabled ?? false };
    },
  });

  /* ------------------------------------------------------------------------ */
  /*  Mollie-sleutel                                                           */
  /* ------------------------------------------------------------------------ */

  app.put('/api/reconciliation/setup/mollie-key', {
    preHandler: requireAuth(authenticator, 'credentials:write'),
    handler: async (request) => {
      const auth = authOf(request);
      const body = asObject(request.body);
      const key = requireString(body, 'apiKey', { maxLength: 200 });

      // Vorm controleren vóór opslaan. Een sleutel met een typefout levert
      // anders pas bij de eerste sync een 401 op, en dan is de oorzaak drie
      // schermen verderop.
      if (!/^(live|test)_[A-Za-z0-9]{20,}$/.test(key)) {
        throw ApiError.badRequest(
          'Dit lijkt geen Mollie API-sleutel. Die begint met live_ of test_ gevolgd door minstens 20 tekens.',
        );
      }

      const isTestKey = key.startsWith('test_');

      await database.withTenant(auth.tenantId, async (tx) => {
        await upsertCredential(tx, {
          tenantId: auth.tenantId,
          name: 'mollie_api_key',
          kind: 'api_key',
          secretBox: vault.encrypt(key, vaultAad(auth.tenantId, 'credential', 'mollie_api_key')),
          description: 'Mollie API-sleutel voor het lezen van uitbetalingen',
        });
        await recordAudit(tx, auth.tenantId, {
          actorType: 'user',
          actorId: auth.actorId,
          action: 'finance.setup.mollie_key_stored',
          subject: `tenant:${auth.tenantId}`,
          // Nooit de sleutel, wel of het een test- of live-sleutel is: dat
          // verschil bepaalt of uitbetalingen überhaupt zichtbaar zijn.
          metadata: { mode: isTestKey ? 'test' : 'live' },
        });
      });

      return {
        saved: true,
        mode: isTestKey ? 'test' : 'live',
        // Dit is de belangrijkste waarschuwing van het hele scherm. Mollie's
        // Settlements API kent geen testmodus; met een test-sleutel komt er
        // nooit een uitbetaling binnen en lijkt het systeem stuk.
        warning: isTestKey
          ? 'Let op: dit is een testsleutel. Mollie levert uitbetalingen (settlements) alleen op een live-sleutel — ' +
            'in testmodus bestaan ze niet. Er zal dus niets te reconciliëren zijn.'
          : null,
      };
    },
  });

  /* ------------------------------------------------------------------------ */
  /*  Verbinding testen                                                        */
  /* ------------------------------------------------------------------------ */

  /**
   * Echte aanroepen naar beide leveranciers.
   *
   * Apart van het statusoverzicht omdat dit wél het netwerk op gaat en dus
   * traag kan zijn of kan mislukken. Een expliciete knop, geen automatische
   * controle bij het laden van het scherm.
   */
  app.post('/api/reconciliation/setup/test', {
    preHandler: requireAuth(authenticator, 'credentials:write'),
    handler: async (request) => {
      const auth = authOf(request);

      const check = async (build: () => Promise<{ health: () => Promise<{ ok: boolean; detail: string }> }>) => {
        try {
          const adapter = await build();
          const result = await adapter.health();
          return { ok: result.ok, detail: result.detail };
        } catch (error) {
          if (error instanceof ConnectorSetupError) {
            return { ok: false, detail: error.message, reason: error.reason, missing: error.missing };
          }
          return { ok: false, detail: error instanceof Error ? error.message : String(error) };
        }
      };

      const [mollie, exact] = await Promise.all([
        check(() => connectors.mollie(auth.tenantId)),
        check(() => connectors.exact(auth.tenantId)),
      ]);

      return { mollie, exact };
    },
  });
}

/** Wat er nog moet, in de volgorde waarin het gedaan moet worden. */
function buildNextSteps(status: {
  mollie: { ready: boolean };
  exact: { ready: boolean; missing: readonly string[] };
}): readonly { step: string; done: boolean; detail: string }[] {
  const missing = new Set(status.exact.missing);
  return [
    {
      step: 'Mollie koppelen',
      done: status.mollie.ready,
      detail: 'Een live API-sleutel met leesrechten op uitbetalingen.',
    },
    {
      step: 'Exact Online koppelen',
      done: !missing.has('exactConnection'),
      detail: 'Autoriseer Stroomlijn voor uw administratie.',
    },
    {
      step: 'Administratie kiezen',
      done: !missing.has('exactDivision'),
      detail: 'Welke administratie wordt bijgewerkt.',
    },
    {
      step: 'Bankdagboek kiezen',
      done: !missing.has('exactBankJournalCode'),
      detail: 'Waar de uitbetaling van Mollie als bankregel landt.',
    },
    {
      step: 'Tegenrekening kiezen',
      done: !missing.has('exactSuspenseGlAccount'),
      detail: 'Op welke grootboekrekening de tegenboeking komt. Vraag dit na bij uw accountant.',
    },
  ];
}
