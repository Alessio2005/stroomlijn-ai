-- =============================================================================
--  Eén motor — n8n verdwijnt uit het schema
--
--  WAAROM DEZE MIGRATIE BESTAAT
--
--  Migratie 002 zette twee motoren naast elkaar en koos n8n als standaard. De
--  redenering daar was juist zolang n8n een intern gereedschap was: de
--  Sustainable Use License van n8n staat gebruik toe "for your own internal
--  business purposes or for non-commercial or personal use", en distributie
--  alleen "free of charge for non-commercial purposes".
--
--  Zodra er een betalende klant is, is dat geen intern gebruik meer. Dan wordt
--  n8n-functionaliteit tegen betaling aangeboden, en dat mag niet zonder
--  commerciële licentie. De trigger die ADR-N8N-001 zelf benoemde — "de eerste
--  betalende klant is getekend" — is precies wat is afgegaan. Zie DEC-008 in
--  docs/00_meta/decisions.md en het bijbehorende besluitrecord.
--
--  Het gevolg voor het schema: `workflows.engine` mag nog maar één waarde
--  aannemen, en de standaard moet mee.
--
--  WAT HIER DE VALKUIL IS
--
--  Er zitten twee controles op `engine`, niet één, en ze moeten in de juiste
--  volgorde weg:
--
--   1. `CHECK (engine IN ('n8n', 'stroomlijn'))` — inline en naamloos
--      geschreven in 002, dus PostgreSQL heeft er zelf een naam voor bedacht.
--      Die naam wordt hieronder opgezocht en niet geraden.
--   2. `workflows_engine_reference_present` — benoemd, en hij eist voor een
--      n8n-rij een `engine_workflow_id` en voor een eigen rij een `graph`.
--
--  Een bestaande n8n-rij heeft wél een `engine_workflow_id` maar meestal géén
--  `graph`. Wie die rij op 'stroomlijn' zet terwijl controle 2 nog actief is,
--  krijgt een migratie die faalt op precies de klanten die legacy-data hebben —
--  de klanten waar het het meeste toe doet. Daarom gaat controle 2 er als
--  eerste af.
--
--  WAT ER MET ZO'N RIJ GEBEURT
--
--  Niet weggooien. Een n8n-rij zonder graaf krijgt een lege maar geldige graaf
--  (`{"version":1,"nodes":[],"edges":[]}`) én wordt op inactief en gearchiveerd
--  gezet. Die combinatie is bewust:
--
--   - de lege graaf voldoet aan de nieuwe controle, dus de migratie loopt door;
--   - een graaf zonder trigger-node kán niet draaien — de eigen motor weigert
--     hem — dus er ontstaat geen workflow die stilletjes niets doet terwijl de
--     klant denkt dat hij loopt;
--   - `active = false` en `archived = true` maken die stand zichtbaar in plaats
--     van impliciet.
--
--  `engine_workflow_id` blijft staan. Dat is na deze migratie het enige spoor
--  van wat waar draaide, en dus het enige waarmee een klantvraag achteraf te
--  beantwoorden is. Die kolom verdwijnt pas in een latere migratie, na een
--  bewuste deprecatieperiode.
--
--  Deze migratie raakt geen nieuwe tenant-tabellen en voegt geen kolommen met
--  tenantgegevens toe; `workflows` draagt zijn RLS-policy al sinds 001, en die
--  blijft ongewijzigd van kracht (AGENTS.md regel 6).
-- =============================================================================

-- -----------------------------------------------------------------------------
--  1. De referentiecontrole eerst weg
--
--  Zonder deze stap breekt de backfill hieronder op legacy-rijen. `IF EXISTS`
--  omdat deze migratie twee keer draaien een no-op moet zijn.
-- -----------------------------------------------------------------------------
ALTER TABLE workflows DROP CONSTRAINT IF EXISTS workflows_engine_reference_present;

-- -----------------------------------------------------------------------------
--  2. De naamloze waardecontrole opzoeken en weghalen
--
--  002 schreef `CHECK (engine IN ('n8n', 'stroomlijn'))` inline, dus de naam is
--  door PostgreSQL gegenereerd. Vrijwel zeker `workflows_engine_check`, maar
--  "vrijwel zeker" is geen basis voor een migratie die op andermans database
--  draait. Zelfde patroon als 002 zelf gebruikt om de UNIQUE van 001 op te
--  ruimen.
--
--  Zoek op de *waarde* en niet op de schrijfwijze. PostgreSQL bewaart geen
--  brontekst: `IN ('n8n', 'stroomlijn')` komt er als
--  `= ANY (ARRAY['n8n'::text, 'stroomlijn'::text])` weer uit. Een patroon dat
--  op `%engine%IN%` zoekt matcht daardoor niets, laat de oude controle staan,
--  en levert een migratie op die schoon doorloopt zonder iets te doen — de
--  gevaarlijkste soort. `'n8n'` staat er wél letterlijk in, in elke
--  schrijfwijze, en is bovendien precies wat weg moet.
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  doomed text;
BEGIN
  FOR doomed IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'workflows'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%n8n%'
  LOOP
    EXECUTE format('ALTER TABLE workflows DROP CONSTRAINT %I', doomed);
    RAISE NOTICE 'migratie 011: controle % verwijderd (noemde n8n)', doomed;
  END LOOP;
END
$$;

-- -----------------------------------------------------------------------------
--  3. Backfill
--
--  Eerst de rijen zonder graaf redden, dan pas omzetten. De aantallen gaan naar
--  het log: een stille `UPDATE 0` en een stille `UPDATE 4000` horen er niet
--  hetzelfde uit te zien, want alleen bij de tweede is er iets gebeurd waar een
--  mens naar moet kijken.
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  zonder_graaf integer;
  omgezet      integer;
BEGIN
  UPDATE workflows
     SET graph            = '{"version":1,"nodes":[],"edges":[]}'::jsonb,
         graph_updated_at = now(),
         active           = false,
         archived         = true,
         updated_at       = now()
   WHERE engine <> 'stroomlijn'
     AND graph IS NULL;
  GET DIAGNOSTICS zonder_graaf = ROW_COUNT;

  UPDATE workflows
     SET engine     = 'stroomlijn',
         updated_at = now()
   WHERE engine <> 'stroomlijn';
  GET DIAGNOSTICS omgezet = ROW_COUNT;

  IF omgezet = 0 THEN
    RAISE NOTICE 'migratie 011: geen workflows om over te zetten';
  ELSE
    RAISE NOTICE 'migratie 011: % workflow(s) overgezet naar de eigen motor, waarvan % zonder graaf (nu gearchiveerd en inactief)',
      omgezet, zonder_graaf;
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
--  4. Nieuwe standaard en één toegestane waarde
--
--  De kolom blijft bestaan in plaats van te verdwijnen. Niet uit
--  besluiteloosheid: `engine` is de plek waar een tweede motor ooit weer aan
--  toegevoegd kan worden zonder een tabel te herschrijven, en hij maakt in elke
--  query zichtbaar dat de keuze bewust één waarde is. Een kolom weghalen is
--  bovendien de enige stap in deze migratie die niet terug te draaien is.
-- -----------------------------------------------------------------------------
ALTER TABLE workflows ALTER COLUMN engine SET DEFAULT 'stroomlijn';

-- Weghalen-dan-toevoegen in plaats van overslaan-als-hij-bestaat. Een controle
-- met de juiste naam en de verkeerde inhoud is het scenario dat je hier moet
-- overleven: de gegenereerde naam uit 002 ís `workflows_engine_check`, dus
-- "bestaat al" betekent niet "klopt al".
ALTER TABLE workflows DROP CONSTRAINT IF EXISTS workflows_engine_check;
ALTER TABLE workflows ADD  CONSTRAINT workflows_engine_check CHECK (engine = 'stroomlijn');

-- -----------------------------------------------------------------------------
--  5. De referentiecontrole terug, zonder n8n-tak
--
--  Wat overblijft is de helft die er altijd al toe deed: een workflow op de
--  eigen motor zónder graaf is een workflow die niets kan doen.
-- -----------------------------------------------------------------------------
ALTER TABLE workflows DROP CONSTRAINT IF EXISTS workflows_engine_reference_present;
ALTER TABLE workflows
  ADD  CONSTRAINT workflows_engine_reference_present CHECK (graph IS NOT NULL);

-- -----------------------------------------------------------------------------
--  6. Controleren dat er ook echt iets veranderd is
--
--  Deze migratie is één keer geschreven, schoon doorgelopen en had niets
--  gedaan: het zoekpatroon in stap 2 matchte niet, dus de oude waardecontrole
--  bleef staan en `engine = 'n8n'` bleef toegestaan. Er was geen fout, geen
--  waarschuwing en geen verschil te zien — alleen een migratie die zich
--  toegepast noemde.
--
--  Vandaar dit blok. Het kost niets en het maakt van een stille no-op een
--  luide, teruggedraaide fout. Een migratie hoort zijn eigen uitkomst te
--  controleren, juist wanneer hij op een database van een klant draait waar
--  niemand achteraf komt kijken.
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  resterend text;
BEGIN
  SELECT string_agg(conname, ', ') INTO resterend
    FROM pg_constraint
   WHERE conrelid = 'workflows'::regclass
     AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%n8n%';

  IF resterend IS NOT NULL THEN
    RAISE EXCEPTION 'migratie 011 heeft zijn werk niet gedaan: deze controles noemen n8n nog steeds (%)', resterend;
  END IF;

  IF EXISTS (SELECT 1 FROM workflows WHERE engine <> 'stroomlijn') THEN
    RAISE EXCEPTION 'migratie 011 heeft zijn werk niet gedaan: er staan nog workflows op een andere motor';
  END IF;
END
$$;

COMMENT ON COLUMN workflows.engine IS
  'Wie deze workflow uitvoert. Sinds migratie 011 is dat altijd de eigen motor: de externe motor is verwijderd omdat zijn licentie geen betalende klanten toestaat. Zie DEC-008 in docs/00_meta/decisions.md.';
COMMENT ON COLUMN workflows.graph IS
  'Nodegraaf voor de eigen motor: { version, nodes, edges }. Verplicht — zonder graaf is er geen workflow.';
COMMENT ON COLUMN workflows.engine_workflow_id IS
  'Historisch: het id dat deze workflow in de oude, afgeschermde motor had. Blijft staan als audit-spoor tot een latere migratie hem opruimt; niets leest hem nog.';
