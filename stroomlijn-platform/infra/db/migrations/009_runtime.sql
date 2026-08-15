-- =============================================================================
--  Runtime — de wachtrijgrendel en de instellingen per koppeling
--
--  Deze migratie repareert één concrete fout en voegt één ontbrekend stuk toe.
--
--  DE FOUT
--
--  Migratie 008 zette `FORCE ROW LEVEL SECURITY` op `job_queue`. Voor elke
--  tabel met tenantgegevens is dat precies goed, en het is AGENTS.md-regel 6.
--  Voor de wachtrij is het fataal: FORCE betekent dat óók de eigenaar van de
--  tabel aan de policies gebonden is, en de worker draait noodzakelijkerwijs
--  zónder tenant-context — hij weet vooraf niet welke tenant werk heeft.
--
--  Gevolg: `app_current_tenant()` is NULL in de systeempool, de policy geeft
--  nul rijen terug, en `claimJob` kon dus **nooit** een job oppakken. Niet
--  zelden, niet soms: nooit. Een integratietest tegen een echte PostgreSQL
--  vond dit; met nagebootste opslag was het onzichtbaar gebleven en pas in
--  productie opgevallen als "er gebeurt niets".
--
--  DE OPLOSSING, EN WAAROM DEZE
--
--  Drie routes waren mogelijk:
--
--   1. FORCE eraf halen op `job_queue`. Werkt, maar geeft de eigenaarsrol stil
--      toegang tot álle rijen van álle tenants zonder dat er ergens staat dat
--      dat de bedoeling is. Dat is precies het soort onzichtbare uitzondering
--      dat later niemand meer kan verantwoorden.
--   2. De worker per tenant laten rondlopen. Dan is de vraag "welke tenant
--      heeft werk" zélf weer tenant-overstijgend, dus het probleem verschuift
--      alleen. Bovendien wordt eerlijke verdeling tussen tenants dan iets wat
--      wij moeten uitvinden in plaats van iets wat de wachtrij al doet.
--   3. Een expliciete, benoemde bevoegdheid die per transactie aangezet moet
--      worden.
--
--  Het is 3 geworden. De policy hieronder geeft toegang wanneer — en alleen
--  wanneer — de sessie zichzelf expliciet als wachtrijworker heeft aangemeld
--  met `app.queue_worker = 'on'`. Die vlag is transaction-local (`set_config`
--  met `true`), dus hij verdwijnt bij commit of rollback en lekt nooit naar een
--  volgend verzoek op dezelfde poolverbinding.
--
--  Wat dit wél en niet is: het is geen zandbak tegen onze eigen code — dat is
--  `app.tenant_id` evenmin. Het is een bevoegdheid die in het schema staat, die
--  je aan moet zetten om hem te hebben, en waarvan in code te zien is waar dat
--  gebeurt (uitsluitend `Database.withQueueWorker`). Een gewoon verzoek zet
--  `app.tenant_id` en komt hier dus niet langs.
-- =============================================================================

-- -----------------------------------------------------------------------------
--  De wachtrijgrendel
-- -----------------------------------------------------------------------------

/**
 * Staat deze transactie als wachtrijworker aangemeld?
 *
 * `current_setting(..., true)` met `true` betekent: geef NULL terug in plaats
 * van een fout wanneer de instelling niet bestaat. Zonder dat zou elke gewone
 * query op `job_queue` klappen op een ontbrekende parameter.
 */
CREATE OR REPLACE FUNCTION app_is_queue_worker() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('app.queue_worker', true), 'off') = 'on'
$$;

COMMENT ON FUNCTION app_is_queue_worker() IS
  'Expliciete, transaction-local bevoegdheid om de wachtrij tenant-overstijgend te claimen. Wordt uitsluitend gezet door Database.withQueueWorker.';

-- De bestaande tenant-policy blijft ongewijzigd bestaan. Deze komt ernáást:
-- PostgreSQL combineert meerdere permissive policies met OR, dus een gewoon
-- verzoek houdt precies de toegang die het had.
CREATE POLICY queue_worker ON job_queue
  USING (app_is_queue_worker())
  WITH CHECK (app_is_queue_worker());

-- -----------------------------------------------------------------------------
--  Instellingen per koppeling
--
--  Deze drie waarden zijn de reden dat onboarding vandaag niet zelfbedienend
--  is. Ze hebben geen zinnige standaard: het dagboek en de tegenrekening
--  verschillen per klant en volgen uit zijn rekeningschema. Boeken op een
--  rekening die wij verzonnen hebben is erger dan niet boeken, dus ze zijn
--  verplicht vóórdat er een schrijfkoppeling gebouwd wordt — zie
--  ConnectorFactory, die zonder deze waarden een `missingConfiguration`-fout
--  gooit in plaats van iets aan te nemen.
-- -----------------------------------------------------------------------------
ALTER TABLE reconciliation_settings
  -- De administratie in Exact. Staat óók op `oauth_connections.external_account_id`;
  -- hier vastgelegd omdat één koppeling meerdere administraties kan ontsluiten
  -- en de klant er één moet kiezen.
  ADD COLUMN exact_division integer CHECK (exact_division IS NULL OR exact_division > 0),
  -- Het dagboek waarin de bankboeking landt.
  ADD COLUMN exact_bank_journal_code text,
  -- De tegenrekening waarop de uitbetaling geboekt wordt.
  ADD COLUMN exact_suspense_gl_account text,
  -- Naam van het credential-record met de Mollie-sleutel. Niet de sleutel zelf:
  -- die staat versleuteld in `credentials.secret_box` en komt hier nooit langs.
  ADD COLUMN mollie_credential_name text NOT NULL DEFAULT 'mollie_api_key',
  -- Welke Exact-koppeling gebruikt wordt wanneer er meerdere zijn.
  ADD COLUMN exact_connection_id uuid REFERENCES oauth_connections(id) ON DELETE SET NULL,
  -- Staat de automatische synchronisatie aan? Standaard uit: een nieuwe tenant
  -- hoort niet vanzelf tegen de API van een klant aan te gaan praten voordat
  -- iemand de instellingen heeft nagelopen.
  ADD COLUMN sync_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN sync_interval_minutes integer NOT NULL DEFAULT 60
    CHECK (sync_interval_minutes >= 5),

  -- Schrijven mag pas als álle drie de Exact-waarden er zijn. Half ingevulde
  -- configuratie is de toestand waarin een boeking op de verkeerde rekening
  -- belandt, en dat hoort de database te weigeren en niet de applicatie.
  ADD CONSTRAINT reconciliation_settings_exact_complete CHECK (
    (exact_division IS NULL AND exact_bank_journal_code IS NULL AND exact_suspense_gl_account IS NULL)
    OR
    (exact_division IS NOT NULL AND exact_bank_journal_code IS NOT NULL AND exact_suspense_gl_account IS NOT NULL)
  ),

  -- Synchroniseren zonder complete configuratie heeft geen zin: er valt wel op
  -- te halen maar niets mee te doen.
  ADD CONSTRAINT reconciliation_settings_sync_needs_config CHECK (
    sync_enabled = false OR exact_division IS NOT NULL
  );

COMMENT ON COLUMN reconciliation_settings.exact_suspense_gl_account IS
  'Tegenrekening voor de bankboeking. Geen standaard: dit volgt uit het rekeningschema van de klant.';

-- Zoekindex voor de scheduler: welke tenants moeten er nu gesynchroniseerd
-- worden? Partieel, want dat zijn er in het begin weinig.
CREATE INDEX reconciliation_settings_sync_idx ON reconciliation_settings (tenant_id)
  WHERE sync_enabled = true;

-- -----------------------------------------------------------------------------
--  Laatste synchronisatiemoment per tenant
--
--  De scheduler moet weten wanneer hij een tenant voor het laatst heeft
--  ingepland. Dat staat niet in `sync_cursors` — die gaat over de positie in de
--  gegevens, niet over de klok — en niet in `sync_runs`, want een tenant zonder
--  runs moet ook ingepland kunnen worden.
-- -----------------------------------------------------------------------------
CREATE TABLE sync_schedule (
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  system              text NOT NULL,
  resource            text NOT NULL,
  last_enqueued_at    timestamptz,
  next_due_at         timestamptz NOT NULL DEFAULT now(),
  -- Opeenvolgende keren dat inplannen niet lukte. Boven een drempel stopt de
  -- scheduler met deze combinatie tot iemand kijkt.
  consecutive_errors  integer NOT NULL DEFAULT 0 CHECK (consecutive_errors >= 0),
  last_error          text,
  PRIMARY KEY (tenant_id, system, resource)
);

CREATE INDEX sync_schedule_due_idx ON sync_schedule (next_due_at);

ALTER TABLE sync_schedule ENABLE ROW LEVEL SECURITY;
ALTER TABLE sync_schedule FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sync_schedule
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());
-- De scheduler is, net als de worker, per definitie tenant-overstijgend.
CREATE POLICY queue_worker ON sync_schedule
  USING (app_is_queue_worker())
  WITH CHECK (app_is_queue_worker());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stroomlijn_cp') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON sync_schedule TO stroomlijn_cp';
  END IF;
END
$$;
