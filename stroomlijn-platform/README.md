# Stroomlijn Platform

Automatiseringsplatform voor het Nederlandse MKB. Klanten zien uitsluitend het
**Stroomlijn Control Plane** en het bijbehorende dashboard; de executiemotor
(n8n) draait afgeschermd op het interne netwerk en is van buitenaf onbereikbaar.

Zie [`MIGRATION_REPORT.md`](MIGRATION_REPORT.md) voor de volledige architectuur,
alle omgevingsvariabelen en testresultaten, en
[`NAAR_PRODUCTIE.md`](NAAR_PRODUCTIE.md) voor de weg naar een echte server:
DNS, geheimen, migraties, TLS en de Stripe-webhook, in de volgorde waarin ze
moeten.

## Indeling

| Map | Wat |
|---|---|
| `apps/server` | Stroomlijn Control Plane — Fastify-API met auth, RLS, webhook-ingress en OAuth2-beheer |
| `apps/web` | Stroomlijn Dashboard — React-dashboard; het enige klantgezicht |
| `packages/connectors` | Moneybird, Exact Online, e-Boekhouden, SnelStart, Mollie, KVK en VIES, met retry, throttling en idempotentie |
| `packages/engine` | De eigen workflow-motor: een graaf is data, geen code |
| `infra/db` | SQL-migraties, inclusief de Row Level Security-policies |
| `infra/deploy` | Caddy en nginx voor de productieopstelling (`docker-compose.yml`) |
| `infra/n8n` | Configuratie en beheerscripts van de afgeschermde executiemotor |
| `vendor/n8n` | Versie-gepinde n8n-broncode (tag `n8n@2.33.4`) |

## Snel starten

Vereist: Node 20+. Verder niets — het opstartscript regelt de rest.

```bash
npm run dev:start
```

Dat ene commando doet achtereenvolgens:

1. `apps/server/.env` controleren en ontbrekende sleutels aanvullen met veilige
   willekeurige waarden (alleen buiten productie).
2. PostgreSQL, Redis en de n8n-motor starten, inclusief workers en aparte
   webhook-processen op 5688/5689.
3. De database bootstrappen, migraties draaien en verifiëren dat Row Level
   Security écht geldt op de applicatierol.
4. Het Control Plane starten op `127.0.0.1:4000`.
5. Het dashboard starten op `localhost:3000`.
6. Wachten tot `/api/health/deep` een 200 geeft en dan de browser openen.

Op Windows kan `start-platform.cmd` gedubbelklikt worden; op macOS en Linux doet
`./start-platform.sh` hetzelfde. Ctrl+C stopt API en dashboard; `npm run dev:stop`
haalt ook de motor neer.

Nog geen account? Klik op het inlogscherm op **Maak er een aan** (of ga naar
`/register`): daar maakt u in één handeling een bedrijfsomgeving én een
beheerder aan, en bent u meteen ingelogd.

Bezoekers zonder account vinden onder beide formulieren de weg naar de
hoofdwebsite — praktijkvoorbeelden, diensten en contact. Die staat standaard op
`https://stroomlijn.ai`; wijs `VITE_STROOMLIJN_SITE_URL` naar iets anders om dat
te veranderen. Let op de `VITE_`-prefix: die naamruimte belandt bewust wél in de
browserbundel, de `STROOMLIJN_`-configuratie van het Control Plane niet.

## Commando's

| Commando | Wat het doet |
|---|---|
| `npm run dev:start` | Start de hele stack, wacht op health en opent de browser |
| `npm run dev:stop` | Stopt dashboard, Control Plane en de motorstack |
| `npm test` | Volledige testsuite (connectoren + Control Plane) |
| `npm run typecheck` | TypeScript-controle over alle workspaces |
| `npm run dev:server` | Alleen het Control Plane, met hot reload |
| `npm run dev:web` | Alleen het dashboard, met hot reload |
| `npm run db:prepare` | Bootstrap + migraties + RLS-controle (idempotent) |
| `npm run db:seed-tenant` | Handmatig een tenant aanmaken vanaf de commandline |
| `npm run n8n:apikey` | Nieuwe Public-API-sleutel bij de motor aanmaken en wegschrijven |
| `npm run build:web` | Productiebundel van het dashboard |
| `docker compose up -d --build` | De productieopstelling: database, API, dashboard en TLS-proxy |

De integratietests draaien tegen een echte PostgreSQL; zonder
`STROOMLIJN_DATABASE_URL` slaan ze zichzelf over en blijven alleen de
connector-tests draaien.

## Waarom deze opzet

n8n staat onder de Sustainable Use License. Die staat intern gebruik toe, maar
niet het doorverkopen of embedden van n8n als product. Door de motor volledig af
te schermen en klanten uitsluitend via ons eigen Control Plane te bedienen,
blijft n8n een interne uitvoerder — vergelijkbaar met de database of de
message queue — en blijft het klantproduct van Stroomlijn zelf.

Praktisch betekent dat:

- n8n luistert alleen op `127.0.0.1`; niets ervan is publiek gerouteerd.
- Klanten hebben geen n8n-account en zien de editor nooit.
- Webhooks komen binnen op het Control Plane, dat de handtekening controleert
  en het verzoek daarna byte-voor-byte doorzet.
- OAuth2-tokens van klanten komen n8n niet binnen; het Control Plane voegt ze
  pas toe op het moment dat een call het platform verlaat.
