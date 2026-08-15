# Stroomlijn Platform

Automatiseringsplatform voor het Nederlandse MKB. Klanten zien uitsluitend het
**Stroomlijn Control Plane** en het bijbehorende dashboard.

Het product dat als eerste verkocht wordt is **financiële reconciliatie**:
Mollie-uitbetalingen tegen openstaande posten in Exact Online, waarbij alles wat
niet schoon matcht in één goedkeuringswachtrij belandt met een uitleg erbij.

> **Status:** 711 server- + 17 webtests groen, 0 overgeslagen, tegen een echte
> PostgreSQL 18.4 met de applicatie op een niet-superuser rol. Typecheck schoon,
> dashboard bouwt. **Er is nog geen enkele echte transactie verwerkt** — daar zijn
> alleen nog credentials voor nodig. Zie
> [`../docs/04_testing/first_end_to_end_run.md`](../docs/04_testing/first_end_to_end_run.md).

Architectuur, beslissingen en de volledige documentatie staan in
[`../docs/`](../docs/). Begin bij
[`current_state.md`](../docs/00_meta/current_state.md). Werkafspraken voor
code staan in [`../AGENTS.md`](../AGENTS.md).

## Indeling

| Map | Wat |
|---|---|
| `apps/server` | Control Plane — Fastify-API met auth, RLS, webhook-ingress, OAuth2-beheer en de financiële runtime (`src/finance/`) |
| `apps/web` | Dashboard — React; het enige klantgezicht |
| `packages/finance` | De financiële domeinkern: geldrekenen, canoniek model, matching, uitzonderingen, policy en bewaakte uitvoering. Hangt van niets af |
| `packages/connectors` | Moneybird, Exact Online, e-Boekhouden, SnelStart, Mollie (incl. settlements), KVK en VIES — met retry, throttling en idempotentie |
| `packages/engine` | De eigen workflow-motor: een graaf is data, geen code |
| `infra/db` | SQL-migraties 001–010, inclusief de Row Level Security-policies |
| `infra/deploy` | Caddy en nginx voor de productieopstelling |
| `infra/backup` | Versleutelde back-ups met PITR |
| `infra/observability` | Prometheus-regels en het Grafana-dashboard |
| `infra/n8n` | Configuratie van de afgeschermde executiemotor (zie *Over n8n*) |
| `vendor/n8n` | Versie-gepinde n8n-broncode, **niet in git** — reproduceerbaar via het commando in `../.gitignore` |

## Snel starten

Vereist: Node 20+ (zie `.nvmrc`). Verder regelt het opstartscript alles:
configuratie controleren, PostgreSQL starten, migraties draaien, RLS verifiëren,
API (`:4000`) en dashboard (`:3000`) starten en wachten tot `/api/health/deep`
groen is.

```bash
npm install
npm run dev:start      # of: ./start-platform.sh — dat is een snelkoppeling hiernaartoe
```

Stoppen: `Ctrl+C` stopt API en dashboard, `npm run dev:stop` stopt ook de motor.

## Alle scripts

Elk script hieronder bestaat, is bereikbaar en heeft één duidelijke taak.

### Ontwikkelen

| Script | Doet |
|---|---|
| `npm run dev:start` | Het hele platform starten (zie boven) |
| `npm run dev:stop` | Alles stoppen, inclusief de motor |
| `npm run dev:server` | Alleen de API, met watch |
| `npm run dev:web` | Alleen het dashboard, met watch |
| `npm run start:server` | De API zonder watch — zo draait hij ook in de container |

### Database

| Script | Doet |
|---|---|
| `npm run db:prepare` | Bootstrap + migreren + verifiëren dat RLS écht geldt. Idempotent; dit is wat het opstartscript draait |
| `npm run migrate` | Alleen de migraties |
| `npm run db:seed-tenant` | Een tenant met eigenaar aanmaken |

> `db:prepare` gaat ervan uit dat de **eigenaarsrol** (`stroomlijn`) al bestaat;
> hij maakt zelf alleen de applicatierol aan. Dat onderscheid *is* de
> tenant-isolatie: de applicatie draait onder een rol die de tabellen niet bezit
> en RLS dus niet kan omzeilen.

### Financiële runtime

| Script | Doet |
|---|---|
| `npm run finance:preflight` | Controleert of een echte run kan: connectorgezondheid, live-sleutels, instellingen, en of `supervised_mode` standhoudt. **Draai dit vóór de eerste live run** |

### Sleutels en back-ups

| Script | Doet |
|---|---|
| `npm run key:generate` / `key:rotate` / `key:check` / `key:coverage` | Beheer van de hoofdsleutel voor de credential-kluis |
| `npm run backup` / `backup:restore` / `backup:keygen` | Versleutelde back-ups |

### Bouwen en testen

| Script | Doet |
|---|---|
| `npm test` | De hele monorepo — server- en webproject |
| `npm run test:watch` | Idem, met watch |
| `npm run typecheck` | Alle vijf workspaces |
| `npm run build:web` | Productiebundel van het dashboard |

> De integratietests hebben een **echte** PostgreSQL nodig en slaan zichzelf over
> zonder `STROOMLIJN_DATABASE_URL`. Dat is opzettelijk: het gedrag dat bewezen
> moet worden — row level security — bestaat alleen in een echte database, en de
> applicatie moet daarbij op een niet-superuser rol verbinden. Een groene suite op
> de verkeerde engine is erger dan een rode.

### Overig

| Script | Doet |
|---|---|
| `npm run n8n:apikey` | Een API-sleutel voor de afgeschermde motor aanmaken |
| `node scripts/clean-test-tenants.mjs` | Testtenants opruimen. Handmatig gereedschap, bewust niet in `package.json` — het verwijdert gegevens |

## Over n8n

n8n is een **afgeschermde, interne** executiemotor achter de `WorkflowEngine`-poort.
Het is géén npm-afhankelijkheid, staat **niet** in `docker-compose.yml`, en de
financiële reconciliatie raakt het nergens aan — nul referenties in
`packages/finance/` en `apps/server/src/finance/`.

Het is wél nog dragend: `workflows.engine` heeft `'n8n'` als default onder een
CHECK-constraint in migratie 002. Verwijderen is dus een geplande migratie, geen
opruimactie.

`STROOMLIJN_N8N_API_KEY` is sinds Phase 5.3 **optioneel**. Ontbreekt de sleutel,
dan start de server gewoon en meldt de diepe gezondheidscontrole de motor als
`status: "not_configured"` — niet als storing, en niet meetellend in het
eindoordeel. Dat is dezelfde behandeling als een niet-ingerichte Redis-wachtrij.
De sleutel wordt ín n8n aangemaakt (`npm run n8n:apikey`), dus hem verplicht
stellen bij het opstarten maakte van de eerste deploy een kip-en-ei-vraag.
De licentievraag (DEC-008) staat nog **open**. Volledige analyse:
[`adr_n8n_retention.md`](../docs/00_meta/adr_n8n_retention.md).

**Nieuwe workflows draaien op `StroomlijnEngine`, nooit op n8n.**
