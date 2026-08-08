-- =============================================================================
--  Abonnementen, verbruik en facturatie
--
--  Drie principes die het schema hieronder verklaren:
--
--  1. **Bedragen zijn gehele centen.** Nooit `numeric` met decimalen en al
--     helemaal geen float. Een factuur die op een halve cent afrondt, is een
--     gesprek met een boekhouder dat je niet wilt voeren.
--
--  2. **Een afgesloten dag verandert nooit meer.** `usage_daily` is een
--     bevroren rollup: zodra `frozen_at` staat, is dat het aantal waarop
--     gefactureerd is. Zou een herberekening dat later bijstellen, dan klopt de
--     verstuurde factuur niet meer met wat het systeem zegt — en dan is er geen
--     enkele manier meer om een geschil te beslechten.
--
--  3. **Stripe is de bron voor de betaling, wij voor het verbruik.** Wat er
--     gedraaid is, weten wij; of het betaald is, weet Stripe. `billing_events`
--     legt elk binnengekomen event vast met Stripe's eigen id als sleutel,
--     zodat een herhaalde levering — en Stripe herhaalt — niets dubbel doet.
-- =============================================================================

-- -----------------------------------------------------------------------------
--  Pakketten
-- -----------------------------------------------------------------------------
--  Bewust ZONDER tenant_id en zonder RLS: dit is de catalogus van het platform,
--  gelijk voor iedereen, en er staat niets klantgebonden in. Elke tenant mag hem
--  lezen — dat is precies de bedoeling bij een prijslijst.
-- -----------------------------------------------------------------------------
CREATE TABLE plans (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code                      text NOT NULL UNIQUE CHECK (code ~ '^[a-z][a-z0-9-]{1,30}$'),
  name                      text NOT NULL,
  description               text NOT NULL DEFAULT '',
  -- Vaste maandprijs in centen, exclusief btw.
  monthly_price_cents       integer NOT NULL CHECK (monthly_price_cents >= 0),
  -- Hoeveel executies er in het abonnement zitten voordat er bijgeteld wordt.
  included_executions       integer NOT NULL DEFAULT 0 CHECK (included_executions >= 0),
  -- Prijs per executie boven het inbegrepen aantal.
  overage_price_cents       integer NOT NULL DEFAULT 0 CHECK (overage_price_cents >= 0),
  max_workflows             integer CHECK (max_workflows IS NULL OR max_workflows > 0),
  max_users                 integer CHECK (max_users IS NULL OR max_users > 0),
  -- Prijs-id's bij Stripe. Twee stuks: het vaste deel en het verbruiksdeel.
  stripe_price_id           text UNIQUE,
  stripe_metered_price_id   text UNIQUE,
  features                  jsonb NOT NULL DEFAULT '[]'::jsonb,
  active                    boolean NOT NULL DEFAULT true,
  sort_order                integer NOT NULL DEFAULT 0,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE plans IS
  'Platformcatalogus van abonnementen. Geen tenant_id en geen RLS: dit is een prijslijst, gelijk voor iedereen.';

-- -----------------------------------------------------------------------------
--  Abonnementen
-- -----------------------------------------------------------------------------
CREATE TABLE subscriptions (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                 uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  plan_id                   uuid NOT NULL REFERENCES plans(id) ON DELETE RESTRICT,
  status                    text NOT NULL DEFAULT 'trialing'
                              CHECK (status IN ('trialing', 'active', 'past_due', 'canceled', 'unpaid', 'paused')),
  stripe_customer_id        text UNIQUE,
  stripe_subscription_id    text UNIQUE,
  -- Het item waarop verbruik gemeld wordt; Stripe wil het per subscription-item.
  stripe_metered_item_id    text,
  current_period_start      timestamptz,
  current_period_end        timestamptz,
  trial_ends_at             timestamptz,
  cancel_at_period_end      boolean NOT NULL DEFAULT false,
  canceled_at               timestamptz,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now()
);

-- Eén lopend abonnement per tenant. Een opgezegde mag blijven staan voor de
-- historie, dus de uniciteit geldt alleen voor de levende.
CREATE UNIQUE INDEX subscriptions_active_tenant_key
  ON subscriptions (tenant_id)
  WHERE status <> 'canceled';

CREATE INDEX subscriptions_tenant_idx ON subscriptions (tenant_id);

-- -----------------------------------------------------------------------------
--  Dagelijkse verbruiksrollup
-- -----------------------------------------------------------------------------
--  De scheduler sluit elke nacht de dag ervoor af. Zolang `frozen_at` NULL is,
--  mag een telling nog bijgewerkt worden — daarna niet meer, want dan is er
--  mogelijk al op gefactureerd.
--
--  `reported_at` en `stripe_usage_record_id` scheiden "geteld" van "gemeld".
--  Zonder dat onderscheid weet je na een storing bij Stripe niet meer welke
--  dagen nog moeten, en meld je er twee keer of geen.
-- -----------------------------------------------------------------------------
CREATE TABLE usage_daily (
  tenant_id                 uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  day                       date NOT NULL,
  executions                integer NOT NULL DEFAULT 0 CHECK (executions >= 0),
  successes                 integer NOT NULL DEFAULT 0 CHECK (successes >= 0),
  failures                  integer NOT NULL DEFAULT 0 CHECK (failures >= 0),
  -- Wat de klant bespaarde; dit is de ROI-onderbouwing bij de factuur.
  minutes_saved             numeric(12, 2) NOT NULL DEFAULT 0 CHECK (minutes_saved >= 0),
  frozen_at                 timestamptz,
  reported_at               timestamptz,
  stripe_usage_record_id    text,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, day)
);

-- De scheduler zoekt precies dit: bevroren dagen die nog gemeld moeten worden.
CREATE INDEX usage_daily_te_melden_idx
  ON usage_daily (day)
  WHERE frozen_at IS NOT NULL AND reported_at IS NULL;

COMMENT ON COLUMN usage_daily.frozen_at IS
  'Zodra dit staat, is de dag definitief. Nooit herberekenen: er kan al op gefactureerd zijn.';

-- -----------------------------------------------------------------------------
--  Facturatiegebeurtenissen van Stripe
-- -----------------------------------------------------------------------------
--  `stripe_event_id` is uniek. Dat is de hele idempotentie: Stripe levert bij
--  twijfel opnieuw, en zonder deze index zou een betaling twee keer verwerkt
--  worden. De insert komt daarom vóór de verwerking.
--
--  `tenant_id` is nullable — een event over een onbekende klant hoort ook
--  vastgelegd te worden, juist omdat je dat wilt kunnen uitzoeken.
-- -----------------------------------------------------------------------------
CREATE TABLE billing_events (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid REFERENCES tenants(id) ON DELETE SET NULL,
  stripe_event_id     text NOT NULL UNIQUE,
  type                text NOT NULL,
  payload             jsonb NOT NULL,
  received_at         timestamptz NOT NULL DEFAULT now(),
  processed_at        timestamptz,
  error               text
);

CREATE INDEX billing_events_type_idx ON billing_events (type, received_at DESC);
CREATE INDEX billing_events_open_idx ON billing_events (received_at) WHERE processed_at IS NULL;

-- -----------------------------------------------------------------------------
--  Row Level Security
-- -----------------------------------------------------------------------------
--  `plans` blijft er bewust buiten (zie de tabelcommentaar). `billing_events`
--  krijgt hem wél: rijen zonder tenant zijn daardoor onzichtbaar voor de
--  applicatierol en alleen bereikbaar via de systeemverbinding, wat past bij
--  hoe Stripe-webhooks binnenkomen — zonder tenant-context.
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['subscriptions', 'usage_daily', 'billing_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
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
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON subscriptions, usage_daily, billing_events TO stroomlijn_cp';
    -- Alleen lezen op de prijslijst: een tenant hoort zijn eigen pakket niet te
    -- kunnen verzinnen.
    EXECUTE 'GRANT SELECT ON plans TO stroomlijn_cp';
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
--  Startcatalogus
-- -----------------------------------------------------------------------------
--  De bedragen sluiten aan op het abonnement van €750–€2.500 per maand uit het
--  bedrijfsplan. De Stripe-prijs-id's blijven leeg: die worden gevuld zodra de
--  producten in Stripe zijn aangemaakt, en tot die tijd kan er niet per ongeluk
--  op een verkeerd product gefactureerd worden.
-- -----------------------------------------------------------------------------
INSERT INTO plans (code, name, description, monthly_price_cents, included_executions, overage_price_cents,
                   max_workflows, max_users, features, sort_order)
VALUES
  ('starter', 'Starter',
   'Voor wie begint met automatiseren: één proces, volledig ingericht.',
   75000, 2000, 5, 5, 3,
   '["1 koppeling","E-mailondersteuning","Maandelijkse ROI-rapportage"]'::jsonb, 1),
  ('groei', 'Groei',
   'Meerdere processen, eigen workflows en tweefactorauthenticatie.',
   150000, 10000, 4, 25, 10,
   '["Onbeperkt koppelingen","Zelf workflows bouwen","Goedkeuringen","Telefonische ondersteuning"]'::jsonb, 2),
  ('schaal', 'Schaal',
   'Voor organisaties die op automatisering draaien.',
   250000, 40000, 3, NULL, NULL,
   '["Alles uit Groei","Onbeperkt workflows en gebruikers","Prioriteitsondersteuning","Kwartaalreview"]'::jsonb, 3);
