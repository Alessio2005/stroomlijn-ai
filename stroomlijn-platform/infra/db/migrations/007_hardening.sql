-- =============================================================================
--  Hardening — drie bekende gebreken uit audit.md dichtzetten
--
--  MED-03  audit_log groeit ongelimiteerd en bevat persoonsgegevens
--  MED-04  approvals.expires_at bestaat, maar niets laat een goedkeuring verlopen
--  §2.1    RLS geldt niet voor de eigenaarsrol; dat berust nu op één opstartcheck
--
--  Geen van drieën is vandaag zichtbaar, en dat is precies waarom ze er nog
--  staan: het zijn alle drie gebreken die pas schade doen op het moment dat er
--  echt geld en echte klanten zijn.
-- =============================================================================

-- -----------------------------------------------------------------------------
--  §2.1 — FORCE ROW LEVEL SECURITY: waar het kan, en waarom niet overal
--
--  RLS geldt standaard niet voor de eigenaar van een tabel. De architectuur
--  vangt dat af doordat de applicatie verbindt als `stroomlijn_cp`, een rol die
--  niets bezit, en `assertRowLevelSecurity()` weigert op te starten als dat niet
--  zo is. Dat werkt aantoonbaar — de opstartcheck is getest.
--
--  Maar het betekent dat de isolatiegarantie hangt aan één controle op runtime
--  in plaats van aan het schema. De verleiding is dus om FORCE overal aan te
--  zetten. **Dat is geprobeerd en het breekt het systeem**, en de reden is
--  leerzaam genoeg om hier vast te leggen in plaats van hem stil te laten:
--
--    `new row violates row-level security policy for table "tenants"`
--
--  Er zijn drie operaties die per definitie niet binnen een tenant-context
--  kunnen draaien, omdat de context op dat moment nog niet bestaat of juist
--  overstegen moet worden:
--
--    1. **Een tenant aanmaken.** Er is nog geen `app.tenant_id` te zetten voor
--       een tenant die nog niet bestaat.
--    2. **Registratie van de eerste gebruiker** bij die tenant, om dezelfde reden.
--    3. **Rotatie van de master key**, die per definitie langs de geheimen van
--       álle tenants moet.
--
--  Die drie draaien daarom bewust via de eigenaarspool. FORCE op `tenants`,
--  `users` en `credentials` zou ze onmogelijk maken — niet door een fout, maar
--  door het ontwerp. Dit is dus geen gat dat vergeten is; het is een bewuste,
--  smalle uitzondering met drie aanwijsbare gebruikers.
--
--  Bij het uitproberen bleek de lijst uitzonderingen niet drie tabellen lang
--  maar vrijwel volledig, en de reden is structureel:
--
--    **Elke binnenkomende webhook is cross-tenant op het moment van aankomst.**
--
--  Stripe levert een factuurgebeurtenis met een Stripe-klant-id; Mollie levert
--  een betaling met een Mollie-id. Wij weten op dat moment nog niet welke tenant
--  daarbij hoort — dat is juist wat we moeten opzoeken. Diezelfde vorm zit in de
--  OAuth-callback, in de verbruiksrapportage naar Stripe en in de sleutelrotatie.
--  Zonder eigenaarsrol die één opzoekvraag over tenants heen mag stellen, is er
--  geen enkele manier om binnenkomend verkeer aan een tenant te koppelen.
--
--  Een blanket-FORCE op de platformtabellen liet dan ook 49 tests vallen. Die
--  tests hadden gelijk: dit is geen vergeten beveiliging, het is de prijs van
--  binnenkomend verkeer, en de mitigatie is de bestaande — de applicatiepool
--  draait als niet-eigenaar en `assertRowLevelSecurity()` weigert op te starten
--  wanneer dat niet zo is.
--
--  Waar FORCE wél kan, staat het al aan: de financiële tabellen uit migratie
--  006. Daar komt geen webhook rechtstreeks binnen — het pad loopt via
--  `webhook_endpoints`, dat de tenant bepaalt, waarna alle financiële toegang
--  binnen een context valt. Juist daar is de garantie het meest waard, want daar
--  staat het geld.
--
--  Deze migratie bevestigt die stand en legt hem vast, zodat de volgende lezer
--  niet opnieuw de conclusie hoeft te trekken door 49 tests te laten vallen.
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  unforced text[];
BEGIN
  SELECT array_agg(c.relname ORDER BY c.relname) INTO unforced
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public'
     AND c.relkind = 'r'
     AND c.relrowsecurity
     AND NOT c.relforcerowsecurity;

  RAISE NOTICE 'Zonder FORCE (bewust, cross-tenant routes): %', COALESCE(array_to_string(unforced, ', '), 'geen');

  -- De financiële tabellen moeten wél allemaal op FORCE staan. Staat er één
  -- niet op, dan is migratie 006 aangepast zonder dit mee te nemen, en dan
  -- hoort deze migratie te falen in plaats van stil door te lopen.
  IF EXISTS (
    SELECT 1 FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND c.relname LIKE ANY (ARRAY['canonical_%', 'reconciliation_%', 'financial_%'])
       AND c.relkind = 'r'
       AND NOT c.relforcerowsecurity
  ) THEN
    RAISE EXCEPTION 'Een financiële tabel staat niet op FORCE ROW LEVEL SECURITY.';
  END IF;
END
$$;

COMMENT ON TABLE tenants IS
  'Bewust ZONDER FORCE ROW LEVEL SECURITY: een tenant aanmaken en binnenkomende webhooks koppelen kan niet binnen een tenant-context. Zie migratie 007.';

-- -----------------------------------------------------------------------------
--  MED-03 — bewaartermijn op audit_log
--
--  `audit_log` bevat actor, IP-adres en user agent: persoonsgegevens, en de AVG
--  vraagt om een gedefinieerde bewaartermijn. 24 maanden is verdedigbaar — lang
--  genoeg voor een boekjaar plus een controle, kort genoeg om uit te leggen.
--
--  Bewust een functie en geen `DELETE` hier: opruimen is terugkerend werk en
--  hoort door de scheduler aangeroepen te worden, met een limiet per aanroep
--  zodat het nooit een lange lock op een grote tabel wordt.
-- -----------------------------------------------------------------------------
ALTER TABLE audit_log
  ADD COLUMN IF NOT EXISTS retain_until timestamptz;

-- Bestaande rijen krijgen hun termijn met terugwerkende kracht.
UPDATE audit_log SET retain_until = created_at + interval '24 months' WHERE retain_until IS NULL;

ALTER TABLE audit_log
  ALTER COLUMN retain_until SET DEFAULT (now() + interval '24 months');

ALTER TABLE audit_log
  ALTER COLUMN retain_until SET NOT NULL;

CREATE INDEX IF NOT EXISTS audit_log_retention_idx ON audit_log (retain_until);

COMMENT ON COLUMN audit_log.retain_until IS
  'AVG-bewaartermijn (MED-03). Standaard 24 maanden. Na dit moment mag de rij weg.';

-- -----------------------------------------------------------------------------
--  MED-04 — goedkeuringen laten verlopen
--
--  `approvals.expires_at` stond er al, maar niets zette ooit `status` op
--  'expired'. Een goedkeuring van drie weken oud die alsnog wordt aangeklikt,
--  voert uit tegen een werkelijkheid die is opgeschoven — precies de fout waar
--  roadmap §16 voor waarschuwt.
--
--  Sinds migratie 006 vangt de hervalidatie in GuardedExecutionEngine dit ook
--  af. Dat is de tweede verdedigingslinie; deze is de eerste. Een verlopen
--  goedkeuring hoort niet eens meer klikbaar te zijn.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION expire_stale_approvals(max_rows integer DEFAULT 1000)
RETURNS integer
LANGUAGE plpgsql
AS $$
DECLARE
  affected integer;
BEGIN
  WITH stale AS (
    SELECT id FROM approvals
     WHERE status = 'pending'
       AND expires_at IS NOT NULL
       AND expires_at < now()
     ORDER BY expires_at
     LIMIT max_rows
     FOR UPDATE SKIP LOCKED
  )
  UPDATE approvals a
     SET status = 'expired',
         decided_at = now(),
         decision_note = COALESCE(a.decision_note, '') ||
           CASE WHEN a.decision_note IS NULL OR a.decision_note = '' THEN '' ELSE ' | ' END ||
           'Automatisch verlopen: de goedkeuring is niet binnen de gestelde termijn beoordeeld.'
    FROM stale
   WHERE a.id = stale.id;

  GET DIAGNOSTICS affected = ROW_COUNT;
  RETURN affected;
END
$$;

COMMENT ON FUNCTION expire_stale_approvals(integer) IS
  'MED-04. Zet verlopen wachtende goedkeuringen op expired. Draait onder RLS, dus per tenant-context.';

CREATE INDEX IF NOT EXISTS approvals_expiry_idx ON approvals (expires_at)
  WHERE status = 'pending' AND expires_at IS NOT NULL;

-- -----------------------------------------------------------------------------
--  Opruimfunctie voor audit_log, met dezelfde voorzichtigheid
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION purge_expired_audit_log(max_rows integer DEFAULT 5000)
RETURNS integer
LANGUAGE plpgsql
AS $$
DECLARE
  affected integer;
BEGIN
  WITH expired AS (
    SELECT id FROM audit_log
     WHERE retain_until < now()
     ORDER BY retain_until
     LIMIT max_rows
     FOR UPDATE SKIP LOCKED
  )
  DELETE FROM audit_log a USING expired WHERE a.id = expired.id;

  GET DIAGNOSTICS affected = ROW_COUNT;
  RETURN affected;
END
$$;

COMMENT ON FUNCTION purge_expired_audit_log(integer) IS
  'MED-03. Verwijdert auditregels waarvan de bewaartermijn is verstreken, in behapbare porties.';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stroomlijn_cp') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION expire_stale_approvals(integer) TO stroomlijn_cp';
    EXECUTE 'GRANT EXECUTE ON FUNCTION purge_expired_audit_log(integer) TO stroomlijn_cp';
  END IF;
END
$$;
