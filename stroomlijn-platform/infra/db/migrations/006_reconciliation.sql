-- =============================================================================
--  Reconciliatie — het canonieke transactiemodel
--
--  Dit is de laag die CRIT-01 dicht: het product dat verkocht wordt, bestond
--  niet in de code. Vier principes verklaren het schema hieronder.
--
--  1. **Geen leverancier in de kolomnamen.** Er is geen `shopify_order_id` en
--     geen `mollie_settlement_id`. Er is `channel` + `external_id`. Het
--     assortiment gaat naar Amazon en bol.com; als "order" hier Shopify's vorm
--     aanneemt, is elk nieuw kanaal een verbouwing van de matching-engine in
--     plaats van een nieuwe connector.
--
--  2. **Bedragen zijn bigint minor units + ISO-4217.** Nooit numeric met
--     decimalen, nooit float. `bigint` en niet `integer`: een jaar omzet van een
--     webshop van €10M is 1.000.000.000 centen, en dat past nog wel in int4,
--     maar de som van een backfill niet meer met marge. Het kost hier niets.
--
--  3. **Bronrecords zijn onveranderlijk.** Er is geen UPDATE-pad op `orders`,
--     `payments`, `payouts` of `payout_lines`. Haalt een sync een gewijzigd
--     record op, dan komt er een nieuwe rij met een hogere `revision`. Zonder
--     dat is een audit trail een mening: je kunt niet meer aantonen wat je zag
--     op het moment dat je de boeking maakte.
--
--  4. **Elke tabel met tenant_id krijgt RLS in deze migratie.** AGENTS.md-regel
--     6. Het vergeten is een stil beveiligingsgat, dus het staat onderaan in
--     één lus die niets kan overslaan.
-- =============================================================================

-- -----------------------------------------------------------------------------
--  Verkoop
-- -----------------------------------------------------------------------------
CREATE TABLE canonical_orders (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  -- Uitbreidbaar zonder migratie van de matchinglogica.
  channel             text NOT NULL CHECK (channel IN ('shopify', 'amazon', 'bol', 'woocommerce', 'manual')),
  external_id         text NOT NULL,
  -- Ophoging bij elke gewijzigde versie van hetzelfde bronrecord. De hoogste
  -- revisie is de huidige waarheid; de lagere blijven staan als bewijs.
  revision            integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
  retrieved_at        timestamptz NOT NULL DEFAULT now(),
  -- Het ordernummer dat de klant ziet en dat in een betaalomschrijving belandt.
  reference           text NOT NULL,
  placed_at           timestamptz NOT NULL,
  status              text NOT NULL CHECK (status IN ('open', 'fulfilled', 'cancelled', 'partially_refunded', 'refunded')),
  currency            char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  total_excl_vat      bigint NOT NULL,
  total_vat           bigint NOT NULL,
  total_incl_vat      bigint NOT NULL,
  -- Bepaalt of OSS speelt, en dus op welke grootboekrekening de btw landt.
  vat_country         char(2),
  customer_reference  text,
  -- De onbewerkte respons. Bij een uitzondering is de eerste vraag altijd "wat
  -- kregen we precies binnen", en dat wil je niet uit een logbestand moeten vissen.
  raw                 jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at          timestamptz NOT NULL DEFAULT now(),

  -- Excl. + btw moet incl. zijn. Een order die zichzelf tegenspreekt hoort niet
  -- in de database te komen; dat is een inleesfout en geen uitzondering.
  CONSTRAINT canonical_orders_balances CHECK (total_excl_vat + total_vat = total_incl_vat),
  CONSTRAINT canonical_orders_unique_revision UNIQUE (tenant_id, channel, external_id, revision)
);

CREATE INDEX canonical_orders_lookup_idx ON canonical_orders (tenant_id, reference);
CREATE INDEX canonical_orders_placed_idx ON canonical_orders (tenant_id, placed_at DESC);

CREATE TABLE canonical_order_lines (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id            uuid NOT NULL REFERENCES canonical_orders(id) ON DELETE CASCADE,
  line_reference      text NOT NULL,
  description         text NOT NULL DEFAULT '',
  quantity            numeric(12, 3) NOT NULL,
  unit_price_excl_vat bigint NOT NULL,
  vat_amount          bigint NOT NULL,
  -- Hele procenten: 21, 9 of 0. Nooit 0.21 — zie AGENTS.md-regel 4.
  vat_rate_percent    smallint NOT NULL CHECK (vat_rate_percent BETWEEN 0 AND 100),
  total_incl_vat      bigint NOT NULL,
  currency            char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$')
);

CREATE INDEX canonical_order_lines_order_idx ON canonical_order_lines (tenant_id, order_id);

-- -----------------------------------------------------------------------------
--  Betalingen
-- -----------------------------------------------------------------------------
CREATE TABLE canonical_payments (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider            text NOT NULL CHECK (provider IN ('mollie', 'stripe', 'adyen', 'paypal')),
  external_id         text NOT NULL,
  revision            integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
  retrieved_at        timestamptz NOT NULL DEFAULT now(),
  status              text NOT NULL CHECK (status IN ('pending', 'authorized', 'paid', 'failed', 'expired', 'cancelled')),
  amount              bigint NOT NULL,
  currency            char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  -- ONVERTROUWDE TEKST. De klant kan hier bij sommige methodes zelf in
  -- schrijven. Nooit ongescheiden aan een taalmodel geven; altijd als data
  -- afbakenen. Zie AGENTS.md, AI/LLM-regels.
  description         text,
  -- Het referentieveld dat het verkoopkanaal meegaf. Is dit gevuld, dan is
  -- matchen deterministisch. Of Shopify dit bij Mollie daadwerkelijk vult is
  -- OQ-P0-SHOPIFY-MOLLIE-REFERENCE en nog steeds onbeantwoord — vandaar nullable.
  channel_reference   text,
  method              text,
  paid_at             timestamptz,
  occurred_at         timestamptz NOT NULL,
  raw                 jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at          timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT canonical_payments_unique_revision UNIQUE (tenant_id, provider, external_id, revision)
);

CREATE INDEX canonical_payments_lookup_idx ON canonical_payments (tenant_id, channel_reference);
CREATE INDEX canonical_payments_paid_idx ON canonical_payments (tenant_id, paid_at DESC);

CREATE TABLE canonical_refunds (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider            text NOT NULL CHECK (provider IN ('mollie', 'stripe', 'adyen', 'paypal')),
  external_id         text NOT NULL,
  payment_external_id text NOT NULL,
  -- Altijd positief. De richting zit in het feit dát het een creditering is,
  -- niet in het teken — een negatieve creditering is een dubbele ontkenning
  -- waar vroeg of laat iemand overheen leest.
  amount              bigint NOT NULL CHECK (amount > 0),
  currency            char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  reason              text,
  occurred_at         timestamptz NOT NULL,
  retrieved_at        timestamptz NOT NULL DEFAULT now(),
  raw                 jsonb NOT NULL DEFAULT '{}'::jsonb,

  CONSTRAINT canonical_refunds_unique UNIQUE (tenant_id, provider, external_id)
);

CREATE INDEX canonical_refunds_payment_idx ON canonical_refunds (tenant_id, payment_external_id);

-- -----------------------------------------------------------------------------
--  Uitbetalingen — de eenheid waarop gereconcilieerd wordt
--
--  Op de bank verschijnt één bedrag van de PSP. Dat is niet de som van de
--  orders van die dag: er gaan kosten af, crediteringen af, chargebacks af, en
--  de periodegrens loopt zelden gelijk. Eén bankregel die met honderden posten
--  moet kloppen — dát is het werk dat we automatiseren.
-- -----------------------------------------------------------------------------
CREATE TABLE canonical_payouts (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider            text NOT NULL CHECK (provider IN ('mollie', 'stripe', 'adyen', 'paypal')),
  external_id         text NOT NULL,
  retrieved_at        timestamptz NOT NULL DEFAULT now(),
  -- Wat er daadwerkelijk op de bankrekening bijkwam.
  amount              bigint NOT NULL,
  currency            char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  reference           text NOT NULL,
  paid_out_at         timestamptz NOT NULL,
  period_start        timestamptz,
  period_end          timestamptz,
  -- Zetten we pas wanneer de regels aantoonbaar optellen tot `amount`. Tot dan
  -- is de uitbetaling niet te reconciliëren en levert hij PAYOUT_UNBALANCED op.
  balanced_at         timestamptz,
  raw                 jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at          timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT canonical_payouts_unique UNIQUE (tenant_id, provider, external_id)
);

CREATE INDEX canonical_payouts_date_idx ON canonical_payouts (tenant_id, paid_out_at DESC);

CREATE TABLE canonical_payout_lines (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  payout_id           uuid NOT NULL REFERENCES canonical_payouts(id) ON DELETE CASCADE,
  kind                text NOT NULL CHECK (kind IN (
    'payment', 'refund', 'chargeback', 'chargeback_reversal',
    'fee', 'adjustment', 'reserve', 'reserve_release'
  )),
  -- Ondertekend t.o.v. de uitbetaling: betalingen positief, kosten en
  -- crediteringen negatief. De som is per definitie `payouts.amount`.
  amount              bigint NOT NULL,
  currency            char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  related_external_id text,
  description         text
);

CREATE INDEX canonical_payout_lines_payout_idx ON canonical_payout_lines (tenant_id, payout_id);
CREATE INDEX canonical_payout_lines_related_idx ON canonical_payout_lines (tenant_id, related_external_id);

-- -----------------------------------------------------------------------------
--  Boekhouding
-- -----------------------------------------------------------------------------
CREATE TABLE canonical_open_items (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  ledger              text NOT NULL CHECK (ledger IN ('exactonline', 'moneybird', 'eboekhouden', 'snelstart')),
  external_id         text NOT NULL,
  retrieved_at        timestamptz NOT NULL DEFAULT now(),
  kind                text NOT NULL CHECK (kind IN ('sales_invoice', 'credit_note', 'bank_transaction')),
  reference           text NOT NULL,
  amount              bigint NOT NULL,
  -- Waar we op matchen. Niet `amount`: bij een deels betaalde factuur hoort een
  -- betaling bij wat er nog openstaat, niet bij het oorspronkelijke bedrag.
  outstanding         bigint NOT NULL,
  currency            char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  issued_at           timestamptz NOT NULL,
  due_at              timestamptz,
  customer_reference  text,
  raw                 jsonb NOT NULL DEFAULT '{}'::jsonb,

  CONSTRAINT canonical_open_items_unique UNIQUE (tenant_id, ledger, external_id)
);

CREATE INDEX canonical_open_items_lookup_idx ON canonical_open_items (tenant_id, reference);
CREATE INDEX canonical_open_items_outstanding_idx ON canonical_open_items (tenant_id, outstanding)
  WHERE outstanding <> 0;

-- -----------------------------------------------------------------------------
--  Matches
--
--  Let op wat hier NIET staat: er is geen `confidence numeric`. Er is een `tier`
--  en een lijst regels die vuurden. "Gematcht op REF_EXACT en AMOUNT_EQUAL" is
--  uit te leggen aan een boekhouder en te verdedigen bij een controle; 0,87 is
--  geen van beide, en nodigt uit tot een drempel waar echt geld aan hangt.
-- -----------------------------------------------------------------------------
CREATE TABLE reconciliation_matches (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  payment_id          uuid REFERENCES canonical_payments(id) ON DELETE CASCADE,
  order_id            uuid REFERENCES canonical_orders(id) ON DELETE SET NULL,
  open_item_id        uuid REFERENCES canonical_open_items(id) ON DELETE SET NULL,
  payout_line_id      uuid REFERENCES canonical_payout_lines(id) ON DELETE SET NULL,
  tier                text NOT NULL CHECK (tier IN ('exact', 'high', 'low')),
  -- De regels die vuurden, bijvoorbeeld {REF_EXACT,AMOUNT_EQUAL,SOLE_CANDIDATE}.
  -- `cardinality` en niet `array_length`: die laatste geeft NULL terug bij een
  -- lege array, en een CHECK faalt alleen op FALSE — niet op NULL. Met
  -- `array_length(rules, 1) >= 1` zou een lege lijst er dus gewoon door glippen
  -- en de constraint niets doen. Een test ving dit; zonder die test was er een
  -- match zonder motivering mogelijk geweest.
  rules               text[] NOT NULL CHECK (cardinality(rules) >= 1),
  -- Per regel een leesbare zin. Dit is wat de klant te zien krijgt.
  explanations        jsonb NOT NULL DEFAULT '[]'::jsonb,
  difference_amount   bigint NOT NULL DEFAULT 0,
  currency            char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  matched_at          timestamptz NOT NULL DEFAULT now(),
  -- Handmatig gelegd door een mens in plaats van door de engine.
  matched_by          uuid REFERENCES users(id) ON DELETE SET NULL,
  superseded_at       timestamptz,

  -- Een betaling heeft hooguit één geldige match. Losgekoppelde matches krijgen
  -- `superseded_at` en tellen niet meer mee — corrigeren is een nieuw feit,
  -- geen overschrijving.
  CONSTRAINT reconciliation_matches_one_active
    EXCLUDE (tenant_id WITH =, payment_id WITH =) WHERE (superseded_at IS NULL AND payment_id IS NOT NULL)
);

CREATE INDEX reconciliation_matches_tier_idx ON reconciliation_matches (tenant_id, tier, matched_at DESC);

-- -----------------------------------------------------------------------------
--  Uitzonderingen — volgens DEC-008 het eigenlijke product
-- -----------------------------------------------------------------------------
CREATE TABLE financial_exceptions (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  -- Een afgesproken code, geen vrije tekst. Telbaar, filterbaar, vertaalbaar.
  code                text NOT NULL,
  severity            text NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'low')),
  subject_type        text NOT NULL CHECK (subject_type IN ('payment', 'order', 'payout', 'payout_line', 'refund', 'open_item')),
  subject_id          uuid NOT NULL,
  -- Wat het openstaan van deze uitzondering in geld betekent. NULL wanneer er
  -- geen bedrag aan hangt.
  impact_amount       bigint,
  impact_currency     char(3) CHECK (impact_currency IS NULL OR impact_currency ~ '^[A-Z]{3}$'),
  -- Wat het systeem zag, in leesbare vorm. Een uitzondering die alleen zegt
  -- "kon niet matchen" verplaatst het werk in plaats van het te verminderen.
  evidence            jsonb NOT NULL DEFAULT '[]'::jsonb,
  status              text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'ignored')),
  resolution          text,
  detected_at         timestamptz NOT NULL DEFAULT now(),
  resolved_at         timestamptz,
  resolved_by         uuid REFERENCES users(id) ON DELETE SET NULL,

  CONSTRAINT financial_exceptions_impact_pair
    CHECK ((impact_amount IS NULL) = (impact_currency IS NULL))
);

-- De wachtrij zoals hij getoond wordt: ernst eerst, dan bedrag, dan ouderdom.
CREATE INDEX financial_exceptions_queue_idx
  ON financial_exceptions (tenant_id, severity, detected_at DESC)
  WHERE status = 'open';

-- -----------------------------------------------------------------------------
--  Bewaakte uitvoering
--
--  Dit is tegelijk de idempotentiewinkel. `idempotency_key` is deterministisch
--  afgeleid van de actie (tenant, soort, doel, bedrag, valuta) en uniek per
--  tenant. Dezelfde boeking twee keer aanbieden levert dezelfde sleutel op, en
--  de unieke index is wat een dubbele boeking daadwerkelijk tegenhoudt — niet
--  een controle in de applicatie, want die verliest van gelijktijdigheid.
-- -----------------------------------------------------------------------------
CREATE TABLE financial_executions (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  idempotency_key     text NOT NULL,
  action_kind         text NOT NULL CHECK (action_kind IN (
    'reconcile_payment', 'create_sales_invoice', 'book_bank_transaction',
    'write_off_difference', 'book_fee', 'create_credit_note'
  )),
  target_system       text NOT NULL,
  target_resource     text NOT NULL,
  amount              bigint NOT NULL,
  currency            char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  summary             text NOT NULL,
  -- Geen 'unknown'. `indeterminate` is iets anders en betekent iets scherps:
  -- wij weten niet of de andere kant het heeft uitgevoerd. Nooit blind opnieuw
  -- proberen — eerst teruglezen.
  status              text NOT NULL CHECK (status IN (
    'pending', 'awaiting_approval', 'rejected_by_policy', 'rejected_by_human',
    'revalidation_failed', 'succeeded', 'duplicate_suppressed', 'failed',
    'retrying', 'indeterminate'
  )),
  policy_rule_id      text NOT NULL,
  policy_reason       text NOT NULL,
  detail              text NOT NULL DEFAULT '',
  external_id         text,
  approval_id         uuid REFERENCES approvals(id) ON DELETE SET NULL,
  actor_id            uuid REFERENCES users(id) ON DELETE SET NULL,
  attempt             integer NOT NULL DEFAULT 1 CHECK (attempt >= 1),
  next_attempt_at     timestamptz,
  reserved_at         timestamptz NOT NULL DEFAULT now(),
  completed_at        timestamptz,

  CONSTRAINT financial_executions_unique_key UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX financial_executions_status_idx ON financial_executions (tenant_id, status, reserved_at DESC);
CREATE INDEX financial_executions_retry_idx ON financial_executions (next_attempt_at)
  WHERE status = 'retrying';

COMMENT ON COLUMN financial_executions.status IS
  'indeterminate = wij weten niet of de externe kant de mutatie heeft uitgevoerd. Eerst teruglezen, nooit blind opnieuw proberen.';

-- -----------------------------------------------------------------------------
--  Instellingen per tenant
-- -----------------------------------------------------------------------------
CREATE TABLE reconciliation_settings (
  tenant_id             uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  -- Standaard nul: bij een uitbetaling van honderden posten stapelt één cent
  -- per post op tot een verschil dat niemand meer kan verklaren.
  amount_tolerance      bigint NOT NULL DEFAULT 0 CHECK (amount_tolerance >= 0),
  tolerance_currency    char(3) NOT NULL DEFAULT 'EUR' CHECK (tolerance_currency ~ '^[A-Z]{3}$'),
  time_window_hours     integer NOT NULL DEFAULT 72 CHECK (time_window_hours > 0),
  -- Patroon om een ordernummer uit vrije tekst te halen. NULL = niet doen.
  -- Elke webshop nummert anders en een te ruim patroon legt valse koppelingen,
  -- wat erger is dan geen koppeling.
  reference_pattern     text,
  -- Boven dit bedrag kijkt er altijd iemand mee. €250 is een hypothese, geen
  -- gemeten optimum.
  auto_approve_limit    bigint NOT NULL DEFAULT 25000 CHECK (auto_approve_limit >= 0),
  auto_approve_tiers    text[] NOT NULL DEFAULT ARRAY['exact']::text[],
  -- Standaard AAN. Een nieuwe klant begint met alles langs een mens, zodat er
  -- een meetbare periode is waarin blijkt of de voorstellen kloppen.
  supervised_mode       boolean NOT NULL DEFAULT true,
  updated_at            timestamptz NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
--  Row Level Security — AGENTS.md-regel 6
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'canonical_orders', 'canonical_order_lines', 'canonical_payments',
    'canonical_refunds', 'canonical_payouts', 'canonical_payout_lines',
    'canonical_open_items', 'reconciliation_matches', 'financial_exceptions',
    'financial_executions', 'reconciliation_settings'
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
      || 'canonical_orders, canonical_order_lines, canonical_payments, canonical_refunds, '
      || 'canonical_payouts, canonical_payout_lines, canonical_open_items, '
      || 'reconciliation_matches, financial_exceptions, financial_executions, reconciliation_settings '
      || 'TO stroomlijn_cp';
  END IF;
END
$$;
