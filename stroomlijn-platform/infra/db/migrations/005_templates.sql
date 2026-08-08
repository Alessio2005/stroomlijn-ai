-- =============================================================================
--  Workflow-templates
--
--  Waarom
--  ------
--  Bevinding 3 uit de Go-to-Market-audit: `POST /api/workflows` kón geen
--  workflow máken, alleen een bestaande koppelen. Elke klant betekende dus
--  handwerk in de motor, en daarmee was het aantal workflows dat er per week
--  met de hand gebouwd werd de échte bovengrens van het bedrijf — niet de
--  gemeten 75-88 executies per seconde.
--
--  Een template is een kant-en-klare graaf met gaten erin. Bij het uitrollen
--  worden die gaten gevuld met de koppeling-id's en instellingen van deze klant,
--  en het resultaat is een gewone workflow op de eigen motor.
--
--  Net als `plans` is dit een platformcatalogus: geen tenant_id, geen RLS. Wat
--  eruit komt — de uitgerolde workflow — valt wél gewoon onder de isolatie.
-- =============================================================================

CREATE TABLE workflow_templates (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug                    text NOT NULL UNIQUE CHECK (slug ~ '^[a-z][a-z0-9-]{1,60}$'),
  name                    text NOT NULL,
  description             text NOT NULL DEFAULT '',
  category                text NOT NULL DEFAULT 'algemeen',
  -- Voor welke motor deze graaf geschreven is. Alleen de eigen motor kan een
  -- graaf uitvoeren; n8n-templates zouden een heel ander mechanisme vragen.
  engine                  text NOT NULL DEFAULT 'stroomlijn' CHECK (engine IN ('stroomlijn')),
  -- De graaf met plaatshouders. Zie de comment op `variables`.
  graph                   jsonb NOT NULL,
  -- Welke koppelingen de klant moet hebben voordat dit werkt, bijvoorbeeld
  -- ["moneybird"]. Het uitrollen weigert zonder.
  required_connectors     text[] NOT NULL DEFAULT ARRAY[]::text[],
  -- Declaratie van de invulvelden: [{ "key": "drempel", "label": "...",
  -- "type": "number", "default": 1000 }]. De wizard bouwt hier zijn formulier
  -- van, en het uitrollen valideert ertegen.
  variables               jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- Vult de ROI-velden van de uitgerolde workflow.
  minutes_saved_per_run   numeric(8, 2) NOT NULL DEFAULT 0 CHECK (minutes_saved_per_run >= 0),
  hourly_rate_eur         numeric(8, 2) NOT NULL DEFAULT 0 CHECK (hourly_rate_eur >= 0),
  -- Welke webhook-bron dit template verwacht; NULL wanneer het niet met een
  -- webhook begint.
  webhook_source          text CHECK (webhook_source IN ('mollie', 'moneybird', 'stripe', 'exactonline', 'generic')),
  version                 integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  active                  boolean NOT NULL DEFAULT true,
  sort_order              integer NOT NULL DEFAULT 0,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX workflow_templates_actief_idx ON workflow_templates (sort_order) WHERE active;

COMMENT ON TABLE workflow_templates IS
  'Platformcatalogus van kant-en-klare workflows. Geen tenant_id en geen RLS; de uitgerolde workflow valt wél onder de isolatie.';
COMMENT ON COLUMN workflow_templates.graph IS
  'Graaf met plaatshouders: {{@connection:<provider>}} en {{@var:<sleutel>}}. Die worden bij het uitrollen vervangen, dus de opgeslagen workflow bevat alleen concrete waarden.';

-- Bijhouden wat er waar is uitgerold. Dit is de basis voor "template X is
-- gewijzigd, welke klanten draaien nog op versie 1".
ALTER TABLE workflows
  ADD COLUMN template_slug     text,
  ADD COLUMN template_version  integer;

CREATE INDEX workflows_template_idx ON workflows (template_slug) WHERE template_slug IS NOT NULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stroomlijn_cp') THEN
    -- Alleen lezen: een klant hoort de catalogus niet te kunnen wijzigen.
    EXECUTE 'GRANT SELECT ON workflow_templates TO stroomlijn_cp';
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
--  De eerste drie templates
-- -----------------------------------------------------------------------------
--  Dit zijn de automatiseringen die Stroomlijn vandaag met de hand inricht.
--  Alle drie gebruiken uitsluitend nodetypes die in @stroomlijn/engine bestaan;
--  een template dat naar een onbekend type verwijst wordt bij het uitrollen
--  geweigerd door de graafvalidatie.
-- -----------------------------------------------------------------------------

INSERT INTO workflow_templates
  (slug, name, description, category, graph, required_connectors, variables,
   minutes_saved_per_run, hourly_rate_eur, webhook_source, sort_order)
VALUES
(
  'mollie-betaling-naar-moneybird',
  'Mollie-betaling naar Moneybird',
  'Zodra een klant via Mollie betaalt, wordt de betaling in Moneybird vastgelegd. Scheelt het handmatig afletteren van bankmutaties.',
  'boekhouding',
  $graph${
    "version": 1,
    "nodes": [
      { "id": "start", "type": "trigger.webhook", "name": "Mollie-betaling",
        "parameters": {}, "position": { "x": 80, "y": 160 } },
      { "id": "alleen-betaald", "type": "flow.filter", "name": "Alleen betaald",
        "parameters": {
          "conditions": [{ "left": "{{ $json.body.status }}", "operator": "equals", "right": "paid" }],
          "stopReason": "De betaling had een andere status dan betaald"
        },
        "position": { "x": 320, "y": 160 } },
      { "id": "vastleggen", "type": "connector.request", "name": "Vastleggen in Moneybird",
        "parameters": {
          "connectionId": "{{@connection:moneybird}}",
          "method": "POST",
          "path": "external_sales_invoices.json",
          "body": {
            "external_sales_invoice": {
              "reference": "{{ $json.body.id }}",
              "date": "{{ $now }}",
              "currency": "EUR"
            }
          }
        },
        "position": { "x": 580, "y": 160 } }
    ],
    "edges": [
      { "from": "start", "to": "alleen-betaald" },
      { "from": "alleen-betaald", "to": "vastleggen" }
    ]
  }$graph$::jsonb,
  ARRAY['moneybird'],
  '[]'::jsonb,
  6, 60, 'mollie', 1
),
(
  'grote-factuur-laten-goedkeuren',
  'Grote factuur laten goedkeuren',
  'Facturen boven een bedrag dat u zelf instelt gaan eerst langs een collega. Pas na akkoord worden ze geboekt.',
  'controle',
  $graph${
    "version": 1,
    "nodes": [
      { "id": "start", "type": "trigger.webhook", "name": "Inkomende factuur",
        "parameters": {}, "position": { "x": 80, "y": 160 } },
      { "id": "drempel", "type": "flow.if", "name": "Boven de drempel?",
        "parameters": {
          "conditions": [{ "left": "{{ $json.body.bedrag }}", "operator": "gt", "right": "{{@var:drempel}}" }]
        },
        "position": { "x": 320, "y": 160 } },
      { "id": "akkoord", "type": "approval.request", "name": "Akkoord vragen",
        "parameters": {
          "title": "Factuur {{ $json.body.nummer }} van {{ $json.body.bedrag }} euro boeken?",
          "description": "Deze factuur ligt boven de ingestelde drempel en wacht op uw akkoord."
        },
        "position": { "x": 580, "y": 80 } },
      { "id": "boeken", "type": "connector.request", "name": "Boeken in Moneybird",
        "parameters": {
          "connectionId": "{{@connection:moneybird}}",
          "method": "POST",
          "path": "documents/purchase_invoices.json",
          "body": { "purchase_invoice": { "reference": "{{ $json.body.nummer }}" } }
        },
        "position": { "x": 840, "y": 160 } },
      { "id": "klein-loggen", "type": "flow.log", "name": "Onder de drempel",
        "parameters": { "message": "Factuur {{ $json.body.nummer }} viel onder de drempel en is direct doorgezet." },
        "position": { "x": 580, "y": 260 } }
    ],
    "edges": [
      { "from": "start", "to": "drempel" },
      { "from": "drempel", "to": "akkoord", "branch": "true" },
      { "from": "drempel", "to": "klein-loggen", "branch": "false" },
      { "from": "akkoord", "to": "boeken" },
      { "from": "klein-loggen", "to": "boeken" }
    ]
  }$graph$::jsonb,
  ARRAY['moneybird'],
  '[{"key":"drempel","label":"Bedrag vanaf wanneer goedkeuring nodig is","type":"number","default":1000,"suffix":"euro"}]'::jsonb,
  14, 60, 'generic', 2
),
(
  'nieuwe-klant-vastleggen',
  'Nieuwe klant vastleggen',
  'Een nieuwe klant uit uw formulier of CRM wordt automatisch als relatie in de boekhouding aangemaakt.',
  'administratie',
  $graph${
    "version": 1,
    "nodes": [
      { "id": "start", "type": "trigger.webhook", "name": "Nieuwe klant",
        "parameters": {}, "position": { "x": 80, "y": 160 } },
      { "id": "compleet", "type": "flow.filter", "name": "Naam ingevuld",
        "parameters": {
          "conditions": [{ "left": "{{ $json.body.bedrijfsnaam }}", "operator": "isNotEmpty" }],
          "stopReason": "Er was geen bedrijfsnaam meegestuurd"
        },
        "position": { "x": 320, "y": 160 } },
      { "id": "velden", "type": "transform.set", "name": "Velden klaarzetten",
        "parameters": {
          "fields": {
            "company_name": "{{ $json.body.bedrijfsnaam }}",
            "email": "{{ $json.body.email }}",
            "country": "NL"
          }
        },
        "position": { "x": 580, "y": 160 } },
      { "id": "aanmaken", "type": "connector.request", "name": "Relatie aanmaken",
        "parameters": {
          "connectionId": "{{@connection:moneybird}}",
          "method": "POST",
          "path": "contacts.json",
          "body": { "contact": { "company_name": "{{ $json.company_name }}", "email": "{{ $json.email }}" } }
        },
        "position": { "x": 840, "y": 160 } }
    ],
    "edges": [
      { "from": "start", "to": "compleet" },
      { "from": "compleet", "to": "velden" },
      { "from": "velden", "to": "aanmaken" }
    ]
  }$graph$::jsonb,
  ARRAY['moneybird'],
  '[]'::jsonb,
  8, 60, 'generic', 3
);
