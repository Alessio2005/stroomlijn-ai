-- =============================================================================
--  Motor-agnostisch schema
--
--  Waarom
--  ------
--  Het schema van 001 gaat ervan uit dat er één motor is en dat die n8n heet:
--  `n8n_workflow_id`, `n8n_execution_id`, `n8n_webhook_path`. Zolang Stroomlijn
--  de workflows zelf bouwde, klopte dat. Zodra klanten hun eigen workflows gaan
--  bouwen, kan dat niet meer: n8n's Sustainable Use License staat white-label
--  aanbieden niet toe. Er komt dus een tweede motor bij — de onze — en het
--  schema moet beide kunnen dragen zonder dat de bestaande klanten iets merken.
--
--  De aanpak is bewust "erbij" en niet "in plaats van":
--
--    * kolommen worden hernoemd naar `engine_*`, met behoud van hun inhoud;
--    * `workflows.engine` wijst per wérkstroom aan wie hem uitvoert, met `n8n`
--      als standaard, zodat alles wat er nu staat blijft draaien;
--    * `workflows.graph` bevat de eigen graaf; voor n8n-workflows blijft die
--      leeg, want daar leeft de definitie in de motor zelf.
--
--  Migreren gebeurt daarmee per workflow en niet per platform: er is geen
--  moment waarop alles tegelijk over moet.
-- =============================================================================

-- -----------------------------------------------------------------------------
--  Workflows
-- -----------------------------------------------------------------------------
ALTER TABLE workflows RENAME COLUMN n8n_workflow_id TO engine_workflow_id;

-- Het externe id is nu optioneel: een workflow op onze eigen motor heeft er
-- geen — de graaf in deze tabel *is* de workflow.
ALTER TABLE workflows ALTER COLUMN engine_workflow_id DROP NOT NULL;

-- De UNIQUE uit 001 dekt NULL niet af zoals we willen; vervangen door een
-- partiële index, zodat meerdere eigen workflows naast elkaar kunnen bestaan.
DO $$
DECLARE
  constraint_name text;
BEGIN
  SELECT conname INTO constraint_name
    FROM pg_constraint
   WHERE conrelid = 'workflows'::regclass
     AND contype = 'u'
     AND pg_get_constraintdef(oid) LIKE '%engine_workflow_id%';
  IF constraint_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE workflows DROP CONSTRAINT %I', constraint_name);
  END IF;
END
$$;

CREATE UNIQUE INDEX workflows_engine_workflow_id_key
  ON workflows (engine_workflow_id)
  WHERE engine_workflow_id IS NOT NULL;

ALTER TABLE workflows
  ADD COLUMN engine text NOT NULL DEFAULT 'n8n' CHECK (engine IN ('n8n', 'stroomlijn')),
  -- De graaf zoals de editor hem opslaat: { version, nodes, edges }. De motor
  -- leest hem, valideert hem en voert hem uit; er zit geen code in.
  ADD COLUMN graph jsonb,
  ADD COLUMN graph_updated_at timestamptz;

-- Beide motoren hebben iets nodig, en het is per motor iets anders. Deze
-- controle voorkomt de halfslachtige rij waar geen van beide motoren mee kan
-- werken: een n8n-workflow zonder id, of een eigen workflow zonder graaf.
ALTER TABLE workflows
  ADD CONSTRAINT workflows_engine_reference_present CHECK (
    (engine = 'n8n' AND engine_workflow_id IS NOT NULL)
    OR (engine = 'stroomlijn' AND graph IS NOT NULL)
  );

COMMENT ON COLUMN workflows.engine IS
  'Wie deze workflow uitvoert: n8n (afgeschermde motor, door Stroomlijn ingericht) of stroomlijn (eigen motor, door de klant samengesteld).';
COMMENT ON COLUMN workflows.graph IS
  'Nodegraaf voor de eigen motor. NULL bij engine = n8n, waar de definitie in de motor zelf staat.';

-- -----------------------------------------------------------------------------
--  Executies
-- -----------------------------------------------------------------------------
ALTER TABLE executions RENAME COLUMN n8n_execution_id TO engine_execution_id;
ALTER INDEX IF EXISTS executions_n8n_id_key RENAME TO executions_engine_id_key;

-- De volledige tussenstand van een onderbroken run: uitvoer per node, welke
-- verbindingen actief waren en waar hij stilstaat. Hiermee overleeft een
-- wachtende workflow een herstart van de server — er wacht geen proces, er
-- staat een rij in de database.
ALTER TABLE executions ADD COLUMN resume_state jsonb;

COMMENT ON COLUMN executions.resume_state IS
  'Tussenstand van een onderbroken run (RunState uit @stroomlijn/engine). NULL zodra de executie klaar is.';

-- -----------------------------------------------------------------------------
--  Webhook-endpoints
-- -----------------------------------------------------------------------------
ALTER TABLE webhook_endpoints RENAME COLUMN n8n_webhook_path TO engine_webhook_path;

-- Bij de eigen motor is er geen pad om naartoe door te zetten: het endpoint
-- wijst rechtstreeks naar `workflow_id` en de run start in dit proces.
ALTER TABLE webhook_endpoints ALTER COLUMN engine_webhook_path DROP NOT NULL;

ALTER TABLE webhook_endpoints
  ADD CONSTRAINT webhook_endpoints_target_present CHECK (
    engine_webhook_path IS NOT NULL OR workflow_id IS NOT NULL
  );

COMMENT ON COLUMN webhook_endpoints.engine_webhook_path IS
  'Doelpad in de externe motor. NULL wanneer het endpoint een workflow op de eigen motor start.';

-- -----------------------------------------------------------------------------
--  Stappen per executie
-- -----------------------------------------------------------------------------
--  Dit is wat n8n ons nooit gaf: per node zichtbaar wat er gebeurde, hoe lang
--  het duurde en waarom een stap is overgeslagen. Het is de basis voor het
--  executiescherm én voor de verbruiksfacturatie later — daar wordt geteld op
--  executies, maar een klant die een factuur betwist wil de stap zien.
--
--  Let op de bewaartermijn: `output` bevat klantgegevens (factuurregels,
--  bedragen, e-mailadressen). De applicatie kapt elke uitvoer af op 8 KB, en
--  het opschoonbeleid hoort bij de back-upinrichting van taak 4.
-- -----------------------------------------------------------------------------
CREATE TABLE execution_steps (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  execution_id   uuid NOT NULL REFERENCES executions(id) ON DELETE CASCADE,
  -- Volgorde binnen de executie; bij hervatten telt hij door.
  sequence       integer NOT NULL,
  node_id        text NOT NULL,
  node_name      text NOT NULL,
  node_type      text NOT NULL,
  status         text NOT NULL CHECK (status IN ('done', 'skipped', 'stopped', 'error', 'suspended')),
  attempts       integer NOT NULL DEFAULT 1 CHECK (attempts >= 0),
  started_at     timestamptz NOT NULL,
  finished_at    timestamptz NOT NULL,
  duration_ms    integer NOT NULL CHECK (duration_ms >= 0),
  output         jsonb NOT NULL DEFAULT 'null'::jsonb,
  error          text,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX execution_steps_order_key ON execution_steps (execution_id, sequence);
CREATE INDEX execution_steps_tenant_idx ON execution_steps (tenant_id, created_at DESC);

-- -----------------------------------------------------------------------------
--  Row Level Security voor de nieuwe tabel
-- -----------------------------------------------------------------------------
--  Zonder deze twee regels zou execution_steps de enige tabel zijn die de
--  isolatie niet meedraagt — en juist daar staat de inhoud van de facturen.
-- -----------------------------------------------------------------------------
ALTER TABLE execution_steps ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON execution_steps
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stroomlijn_cp') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON execution_steps TO stroomlijn_cp';
  END IF;
END
$$;
