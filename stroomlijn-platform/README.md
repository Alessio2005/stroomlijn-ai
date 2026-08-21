# Stroomlijn Platform

Automatiseringsplatform voor het Nederlandse MKB. Klanten zien uitsluitend het
**Stroomlijn Control Plane** en het bijbehorende dashboard.

Het product dat als eerste verkocht wordt is **financiële reconciliatie**:
Mollie-uitbetalingen tegen openstaande posten in Exact Online, waarbij alles wat
niet schoon matcht in één goedkeuringswachtrij belandt met een uitleg erbij.

> **Status:** de suite draait groen met 0 overgeslagen tests, tegen een echte
> PostgreSQL 18.4 met de applicatie op een niet-superuser rol. Typecheck schoon,
> dashboard bouwt. *(Voor het aantal: `npm test`. Het staat hier bewust niet —
> het heeft er vijf keer verkeerd gestaan, en deze regel was de vijfde.
> `npm run docs:check` leest dit bestand nu mee.)* **Er is nog geen enkele echte
> transactie verwerkt** — daar zijn alleen nog credentials voor nodig. Zie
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
| `infra/db` | SQL-migraties 001–012, inclusief de Row Level Security-policies |
| `infra/deploy` | Caddy en nginx voor de productieopstelling |
| `infra/backup` | Versleutelde back-ups met PITR |
| `infra/observability` | Prometheus-regels en het Grafana-dashboard |
| `infra/dev` | Docker-compose met alleen PostgreSQL, voor lokaal werk |

## Snel starten

Vereist: **Node 22** (`.nvmrc`, en de `engines` van alle drie de package.json's).
Verder niets — **ook geen Docker**. Het
opstartscript regelt de rest: configuratie controleren, PostgreSQL starten,
migraties draaien, RLS verifiëren, API (`:4000`) en dashboard (`:3001`) starten
en wachten tot `/api/health/deep` groen is.

```bash
npm install
npm run dev:start      # of: ./start-platform.sh — dat is een snelkoppeling hiernaartoe
```

Stoppen: `Ctrl+C` stopt API en dashboard, `npm run dev:stop` stopt ook de database.

### Poortverdeling

| Wat | Poort | Te sturen met |
|---|---|---|
| Marketingsite (`../stroomlijn-website`) | 3000 | `PORT` |
| Dashboard (dit project) | 3001 | `STROOMLIJN_WEB_PORT` of `--web-port` |
| Control Plane | 4000 | `PORT` of `--api-port` |
| PostgreSQL | 5433 | vast; zie `infra/dev/docker-compose.yml` |

Het dashboard stond tot voor kort ook op 3000 en botste daar met de
marketingsite: beide bonden `strictPort`, dus wie de site had draaien kreeg
`dev:start` niet verder dan stap 5. Wilt u beide tegelijk starten, dan doet
`npm run dev` in de wortel van de repository dat in één commando.

### Welke database u krijgt

Het opstartscript kiest in deze volgorde, en zegt welke weg hij nam:

1. **Draait er al iets op poort 5433?** Dan gebruikt hij dat.
2. **Is er een werkende containerruntime?** Dan `infra/dev/docker-compose.yml`.
3. **Anders het meegeleverde cluster** — PostgreSQL 18.4 uit `embedded-postgres`,
   dezelfde binaries die de testopstelling gebruikt, met de data in
   `.dev-database/`. Geen installatie, geen container.

Het wachtwoord komt uit `apps/server/.env` en niet andersom: een verse database
wordt aangemaakt met het wachtwoord dat daar al staat. Zou het omgekeerd zijn,
dan geeft een verse database "password authentication failed" naast een
werkende `.env` — een fout die uren kost en zich voordoet als iets anders.

Wilt u de containerweg overslaan (of toetsen dat de andere werkt):
`npm run dev:start -- --no-container`.

### Eerst kijken, niets veranderen

```bash
npm run doctor
```

Controleert Node-versie, afhankelijkheden, `.env`, de drie poorten, de database,
de migraties en de schijfruimte. Hij repareert niets: bij elk antwoord dat "nee"
is staat de oorzaak en het commando dat het oplost. Exitcode 1 zodra er iets
blokkeert.

## Alle scripts

Elk script hieronder bestaat, is bereikbaar en heeft één duidelijke taak.

### Ontwikkelen

| Script | Doet |
|---|---|
| `npm run doctor` | Alles controleren zonder iets te veranderen |
| `npm run dev:start` | Het hele platform starten (zie boven) |
| `npm run dev:stop` | Alles stoppen, inclusief de motor |
| `npm run dev:server` | Alleen de API, met watch |
| `npm run dev:web` | Alleen het dashboard, met watch (poort 3001) |
| `npm run start:server` | De API zonder watch — zo draait hij ook in de container |

### Database

| Script | Doet |
|---|---|
| `npm run db:prepare` | Bootstrap + migreren + verifiëren dat RLS écht geldt. Idempotent; dit is wat het opstartscript draait |
| `npm run migrate` | Alleen de migraties |
| `npm run db:seed-tenant` | Een tenant met eigenaar aanmaken |

> `db:prepare` maakt beide rollen aan: de **eigenaar** (`stroomlijn`) en de
> **applicatierol** (`stroomlijn_cp`). Dat onderscheid *is* de tenant-isolatie:
> de applicatie draait onder een rol die de tabellen niet bezit en RLS dus niet
> kan omzeilen. Beide krijgen `NOSUPERUSER NOBYPASSRLS`.
>
> Tot fase 8 maakte hij alleen de applicatierol en veronderstelde hij de
> eigenaar. Een verse database strandde daardoor op `role "stroomlijn" does not
> exist`, met als enige uitweg een psql-commando dat alleen in de
> CI-configuratie stond.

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
| `npm run test:corpus` | Het validatiecorpus draaien en het rapport afdrukken |
| `npm run licence:audit` | Controleren dat geen enkele afhankelijkheid een restrictieve licentie heeft |
| `node scripts/clean-test-tenants.mjs` | Testtenants opruimen. Handmatig gereedschap, bewust niet in `package.json` — het verwijdert gegevens |

## Eén motor

De workflow-motor is `@stroomlijn/engine` en die draait binnen het Control Plane
zelf. Er is er precies één.

Tot Fase 6 stond er een tweede, externe motor naast onder de Sustainable Use
License. Die staat gebruik toe "for your own internal business purposes or for
non-commercial or personal use" en distributie alleen "free of charge for
non-commercial purposes" — wat ophoudt te kloppen zodra er een klant betaalt.
Hij is verwijderd; zie DEC-008 in `docs/00_meta/decisions.md`.

Twee CI-stappen houden het zo: één faalt wanneer de naam van die motor terugkeert
in de broncode, één faalt op elke afhankelijkheid met een licentie buiten een
permissieve allowlist (`npm run licence:audit`).
