-- =============================================================================
--  Integratielaag — synchronisatie, wachtrij, webhooks en verificatie
--
--  Migratie 006 gaf het canonieke model een plek om te staan. Deze migratie
--  geeft het een manier om er te kómen, en een manier om er weer uit te
--  vertrekken richting een boekhoudpakket.
--
--  Vier principes, elk met een concrete faalwijze erachter.
--
--  1. **Een cursor beweegt pas als de records vastliggen.** Andersom — cursor
--     eerst, dan de records — betekent dat een crash ertussenin een gat in de
--     financiële data slaat dat nooit meer opvalt. Dubbel werk vangt een unieke
--     index op; een gat vangt niemand op. Zie ADR-P4-005.
--
--  2. **De wachtrij staat in dezelfde database als de boeking.** Inplannen dát
--     we gaan boeken en vastleggen dát we het ingepland hebben is één feit. In
--     twee systemen is dat twee feiten met een gat ertussen, en in dat gat
--     ontstaat een boeking zonder spoor. Zie ADR-P4-004.
--
--  3. **Een webhook is een gebeurtenis, geen opdracht.** Hij wordt vastgelegd,
--     ontdubbeld en bevestigd; het echte werk gebeurt daarna in een job. Een
--     reconciliatie binnen een webhook-request is een time-out die de
--     leverancier als mislukking leest en opnieuw stuurt.
--
--  4. **RLS staat onderaan in één lus.** Hem per tabel handmatig zetten is hem
--     vroeg of laat ergens vergeten, en dat is een stil datalek.
-- =============================================================================

-- -----------------------------------------------------------------------------
--  Synchronisatie
--
--  Een sync is een expliciet object en geen achtergrondbijverschijnsel. De
--  reden is diagnostisch: bij "waarom mist deze betaling" is de eerste vraag
--  altijd "heeft de sync die periode wel gehaald, en zo nee, waarop klapte hij".
-- -----------------------------------------------------------------------------
CREATE TABLE sync_runs (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  connection_id       uuid REFERENCES oauth_connections(id) ON DELETE SET NULL,
  -- Welk systeem, en welke soort records daarbinnen. Beide vrij tekstueel:
  -- een nieuwe connector hoort geen migratie te vragen.
  system              text NOT NULL,
  resource            text NOT NULL,
  -- PARTIAL is geen sier: een sync die 900 van 1000 records haalde en dan op
  -- een rate limit stukloopt is iets anders dan een mislukte sync, en de
  -- vervolgactie verschilt (hervatten versus onderzoeken).
  state               text NOT NULL DEFAULT 'not_started' CHECK (state IN (
    'not_started', 'running', 'paused', 'succeeded', 'failed', 'partial'
  )),
  trigger             text NOT NULL DEFAULT 'manual' CHECK (trigger IN ('manual', 'schedule', 'webhook', 'backfill')),
  -- Waar hij begon. Leeg bij een eerste sync.
  cursor_before       text,
  cursor_after        text,
  pages_fetched       integer NOT NULL DEFAULT 0 CHECK (pages_fetched >= 0),
  records_seen        integer NOT NULL DEFAULT 0 CHECK (records_seen >= 0),
  records_ingested    integer NOT NULL DEFAULT 0 CHECK (records_ingested >= 0),
  -- Records die we al hadden. Bij een hervatting hoort dit getal hoog te zijn;
  -- is het dat bij een gewone incrementele sync ook, dan staat de cursor stil.
  records_duplicate   integer NOT NULL DEFAULT 0 CHECK (records_duplicate >= 0),
  records_rejected    integer NOT NULL DEFAULT 0 CHECK (records_rejected >= 0),
  error_kind          text,
  error_detail        text,
  -- Voor het samenvoegen van logregels over de hele keten heen.
  trace_id            text,
  started_at          timestamptz NOT NULL DEFAULT now(),
  finished_at         timestamptz,
  -- Een lopende sync die zijn hartslag niet meer bijwerkt is een dood proces.
  -- Zonder dit veld blijft zo'n sync eeuwig 'running' en pakt niemand hem op.
  heartbeat_at        timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT sync_runs_finished_state CHECK (
    (state IN ('succeeded', 'failed', 'partial')) = (finished_at IS NOT NULL)
  )
);

CREATE INDEX sync_runs_tenant_idx ON sync_runs (tenant_id, system, resource, started_at DESC);
CREATE INDEX sync_runs_stale_idx ON sync_runs (heartbeat_at) WHERE state = 'running';

-- -----------------------------------------------------------------------------
--  Cursors
--
--  Eén rij per (tenant, systeem, resource). De cursor is bewust `text` en niet
--  een timestamp: Mollie pagineert op record-id, Exact op skiptoken, en een
--  toekomstige connector op iets anders. Betekenis geven aan dit veld hoort bij
--  de connector, niet bij het schema.
-- -----------------------------------------------------------------------------
CREATE TABLE sync_cursors (
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  system              text NOT NULL,
  resource            text NOT NULL,
  cursor              text,
  -- Tot wanneer we zeker weten dat we alles hebben. Niet hetzelfde als de
  -- cursor: die is leveranciersspecifiek, dit is uit te leggen aan een mens.
  complete_through    timestamptz,
  last_run_id         uuid REFERENCES sync_runs(id) ON DELETE SET NULL,
  last_success_at     timestamptz,
  -- Opeenvolgende mislukkingen. Boven een drempel gaat de koppeling op
  -- 'error' en stopt het opnieuw proberen; eindeloos hameren met een
  -- ingetrokken token levert alleen een geblokkeerd account op.
  consecutive_failures integer NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
  updated_at          timestamptz NOT NULL DEFAULT now(),

  PRIMARY KEY (tenant_id, system, resource)
);

-- -----------------------------------------------------------------------------
--  Duurzame wachtrij
--
--  `FOR UPDATE SKIP LOCKED` is het hele mechanisme: meerdere workers kunnen
--  tegelijk claimen zonder elkaar te blokkeren en zonder dezelfde job twee keer
--  te pakken. Zie ADR-P4-004 voor waarom dit in PostgreSQL staat en niet in
--  Redis.
-- -----------------------------------------------------------------------------
CREATE TABLE job_queue (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind                text NOT NULL,
  payload             jsonb NOT NULL DEFAULT '{}'::jsonb,
  state               text NOT NULL DEFAULT 'queued' CHECK (state IN (
    'queued', 'running', 'succeeded', 'retrying', 'failed', 'dead_letter'
  )),
  priority            smallint NOT NULL DEFAULT 100,
  attempt             integer NOT NULL DEFAULT 0 CHECK (attempt >= 0),
  max_attempts        integer NOT NULL DEFAULT 5 CHECK (max_attempts >= 1),
  -- Niet vóór dit moment oppakken. Draagt zowel het inplannen als de backoff.
  run_after           timestamptz NOT NULL DEFAULT now(),
  -- Wie hem nu vasthoudt, en tot wanneer die claim geldt. Verloopt de lease
  -- zonder afronding, dan is de worker gestorven en mag een ander hem pakken.
  locked_by           text,
  locked_until        timestamptz,
  last_error          text,
  trace_id            text,
  -- Twee keer dezelfde job inplannen hoort één job op te leveren. De unieke
  -- index hieronder doet dat werk; een controle in de applicatie verliest van
  -- gelijktijdigheid.
  dedupe_key          text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  started_at          timestamptz,
  finished_at         timestamptz
);

-- Alleen openstaand werk telt voor ontdubbeling: dezelfde job over een week
-- opnieuw inplannen moet gewoon kunnen.
CREATE UNIQUE INDEX job_queue_dedupe_idx ON job_queue (tenant_id, dedupe_key)
  WHERE dedupe_key IS NOT NULL AND state IN ('queued', 'running', 'retrying');

-- De claim-query leest precies deze index.
CREATE INDEX job_queue_claim_idx ON job_queue (state, run_after, priority)
  WHERE state IN ('queued', 'retrying');

CREATE INDEX job_queue_tenant_idx ON job_queue (tenant_id, created_at DESC);
CREATE INDEX job_queue_lease_idx ON job_queue (locked_until) WHERE state = 'running';

COMMENT ON COLUMN job_queue.locked_until IS
  'Verloopt deze lease terwijl de job nog "running" is, dan is de worker gestorven. Een andere worker mag hem dan opnieuw claimen — daarom moet elke job idempotent zijn.';

-- -----------------------------------------------------------------------------
--  Connector-gebeurtenissen (webhooks)
--
--  `webhook_events` in 001 legt het HTTP-verkeer van de workflow-motor vast.
--  Dit is iets anders: een financiële gebeurtenis bij een leverancier, met
--  ontdubbeling op de gebeurtenis-identiteit en een eigen verwerkingsstatus.
-- -----------------------------------------------------------------------------
CREATE TABLE connector_events (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  system              text NOT NULL,
  -- Het id van de gebeurtenis zoals de leverancier hem kent. Mollie stuurt
  -- alleen een resource-id mee; dan is dat de identiteit.
  external_event_id   text NOT NULL,
  event_type          text NOT NULL DEFAULT '',
  -- Waar de gebeurtenis over gaat. Hierop wordt straks opgehaald.
  resource_kind       text NOT NULL DEFAULT '',
  resource_id         text NOT NULL DEFAULT '',
  signature_status    text NOT NULL CHECK (signature_status IN ('valid', 'invalid', 'absent', 'not_required')),
  body_sha256         text NOT NULL,
  payload             jsonb NOT NULL DEFAULT '{}'::jsonb,
  state               text NOT NULL DEFAULT 'received' CHECK (state IN (
    'received', 'queued', 'processed', 'ignored', 'failed'
  )),
  detail              text,
  job_id              uuid REFERENCES job_queue(id) ON DELETE SET NULL,
  received_at         timestamptz NOT NULL DEFAULT now(),
  processed_at        timestamptz,

  -- Dit is de ontdubbeling. Een leverancier die dezelfde gebeurtenis drie keer
  -- stuurt — en dat doen ze, dat is hun manier om levering te garanderen —
  -- levert één rij op en dus één verwerking.
  CONSTRAINT connector_events_unique UNIQUE (tenant_id, system, external_event_id, body_sha256)
);

CREATE INDEX connector_events_pending_idx ON connector_events (tenant_id, received_at)
  WHERE state IN ('received', 'queued');
CREATE INDEX connector_events_resource_idx ON connector_events (tenant_id, system, resource_kind, resource_id);

-- -----------------------------------------------------------------------------
--  Verificatie van uitgevoerde schrijfacties
--
--  Uitvoeren en weten dát het gelukt is zijn twee dingen. Bij `indeterminate`
--  weten we het juist níét, en dan is teruglezen de enige eerlijke uitweg —
--  nooit blind opnieuw proberen. Deze tabel legt die terugleespoging vast,
--  inclusief het geval waarin ook het teruglezen geen uitsluitsel geeft.
-- -----------------------------------------------------------------------------
CREATE TABLE execution_verifications (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  execution_id        uuid NOT NULL REFERENCES financial_executions(id) ON DELETE CASCADE,
  attempt             integer NOT NULL DEFAULT 1 CHECK (attempt >= 1),
  outcome             text NOT NULL CHECK (outcome IN (
    -- De boeking staat er, met het verwachte bedrag.
    'confirmed',
    -- De boeking staat er aantoonbaar niet; opnieuw proberen mag.
    'absent',
    -- Hij staat er wél, maar anders dan wij bedoelden. Nooit automatisch
    -- corrigeren: dit is per definitie iets voor een mens.
    'divergent',
    -- Ook het teruglezen gaf geen uitsluitsel.
    'inconclusive'
  )),
  external_id         text,
  observed_amount     bigint,
  observed_currency   char(3) CHECK (observed_currency IS NULL OR observed_currency ~ '^[A-Z]{3}$'),
  detail              text NOT NULL DEFAULT '',
  verified_at         timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT execution_verifications_amount_pair
    CHECK ((observed_amount IS NULL) = (observed_currency IS NULL))
);

CREATE INDEX execution_verifications_execution_idx
  ON execution_verifications (tenant_id, execution_id, attempt DESC);

-- -----------------------------------------------------------------------------
--  Uitbreidingen op bestaande tabellen
-- -----------------------------------------------------------------------------

-- Uitzonderingen ontstaan uit een sync, en bij het onderzoeken wil je terug
-- kunnen naar precies die run.
ALTER TABLE financial_exceptions
  ADD COLUMN sync_run_id uuid REFERENCES sync_runs(id) ON DELETE SET NULL,
  ADD COLUMN trace_id    text;

-- Een uitzondering die op een goedkeuring wacht moet die goedkeuring kunnen
-- aanwijzen; anders is de wachtrij in de UI een join op niets.
ALTER TABLE financial_exceptions
  ADD COLUMN approval_id uuid REFERENCES approvals(id) ON DELETE SET NULL;

CREATE INDEX financial_exceptions_approval_idx ON financial_exceptions (tenant_id, approval_id)
  WHERE approval_id IS NOT NULL;

-- Uitvoeringen hangen aan een job en aan een trace, zodat "waarom is dit
-- misgegaan" uit één spoor te beantwoorden is.
ALTER TABLE financial_executions
  ADD COLUMN job_id       uuid REFERENCES job_queue(id) ON DELETE SET NULL,
  ADD COLUMN exception_id uuid REFERENCES financial_exceptions(id) ON DELETE SET NULL,
  ADD COLUMN trace_id     text,
  -- Wat we verwachtten aan te treffen bij hervalidatie. Zonder dit vastgelegd
  -- te hebben is "het bedrag is veranderd" niet aan te tonen.
  ADD COLUMN expected_outstanding bigint;

CREATE INDEX financial_executions_job_idx ON financial_executions (tenant_id, job_id)
  WHERE job_id IS NOT NULL;

-- Goedkeuringen krijgen een verwijzing naar de uitzondering waar ze uit
-- voortkomen. `approvals` bestaat sinds 001 voor de workflow-motor; dit maakt
-- hem ook bruikbaar voor de financiële keten zonder een tweede tabel.
ALTER TABLE approvals
  ADD COLUMN exception_id uuid REFERENCES financial_exceptions(id) ON DELETE CASCADE,
  ADD COLUMN kind text NOT NULL DEFAULT 'workflow' CHECK (kind IN ('workflow', 'financial')),
  -- Uitstellen is een echte uitkomst en geen afwijzing: "niet nu, vraag het me
  -- morgen weer". Zonder dat kiest een goedkeurder tussen fout goedkeuren en
  -- fout afwijzen.
  ADD COLUMN deferred_until timestamptz;

CREATE INDEX approvals_financial_idx ON approvals (tenant_id, kind, status, requested_at DESC)
  WHERE kind = 'financial';

-- -----------------------------------------------------------------------------
--  Row Level Security — AGENTS.md-regel 6
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'sync_runs', 'sync_cursors', 'job_queue', 'connector_events', 'execution_verifications'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant())',
      t
    );
  END LOOP;
END
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stroomlijn_cp') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON '
      || 'sync_runs, sync_cursors, job_queue, connector_events, execution_verifications '
      || 'TO stroomlijn_cp';
  END IF;
END
$$;
