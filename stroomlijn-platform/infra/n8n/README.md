# Stroomlijn AI — n8n-integratie

Eigen, versie-gepinde n8n-instantie binnen het Stroomlijn-platform.

## 1. Wat staat waar

| Onderdeel | Pad | Toelichting |
|---|---|---|
| n8n-broncode | `stroomlijn-platform/vendor/n8n` | Git-clone, uitgecheckt op tag `n8n@2.33.4` (commit `14c9aef055`) |
| Configuratie & scripts | `stroomlijn-platform/infra/n8n` | Dit document, `.env`, start/stop-scripts, tests |
| Runtime & data | `D:\StroomlijnRuntime` | Binaries, database, logs — bewust op D: (C: heeft te weinig ruimte) |

```
D:\StroomlijnRuntime\
  pgsql\        PostgreSQL 16.10 (portable binaries)
  pgdata\       database-cluster
  redis\        Redis 8.10.0 (native Windows-build) + stroomlijn-redis.conf
  redis-data\   RDB-snapshots
  n8n\          npm-install van n8n 2.33.4
  n8n-data\     N8N_USER_FOLDER (settings, binary storage)
  logs\         postgres.log, redis.log, n8n-main/worker logs, testrapporten
  run\           pid-bestanden voor de beheerscripts
```

### Waarom de source én een npm-install?

`vendor/n8n` is de **bron van waarheid voor de versie**: de gepinde tag bepaalt welk
npm-pakket geïnstalleerd wordt, en levert het config-schema waartegen elke
environment-variabele in `.env` geverifieerd is. De runtime draait op het gepubliceerde
artefact van diezelfde tag — dat is dezelfde code, maar zonder de ~15 GB en de
Windows-specifieke risico's van een volledige `pnpm build` van de monorepo.

Eigen nodes en aanpassingen horen in `custom/` (zie `Dockerfile`, `N8N_CUSTOM_EXTENSIONS`).

## 2. Architectuur

```mermaid
flowchart LR
  C[HTTP-client] -->|POST /webhook/*| WH1[webhook-proces 1<br/>:5688]
  C -->|POST /webhook/*| WH2[webhook-proces 2<br/>:5689]
  U[Editor / REST API] --> M[n8n main<br/>:5678]
  WH1 -->|enqueue| R[(Redis 8.10<br/>:6380<br/>BullMQ)]
  WH2 -->|enqueue| R
  R -->|dequeue| W1[worker 1..4<br/>concurrency 10]
  M --- P[(PostgreSQL 16.10<br/>:5433)]
  WH1 --- P
  WH2 --- P
  W1 --- P
  M -.->|/metrics| O[Prometheus]
```

Queue mode (`EXECUTIONS_MODE=queue`) scheidt **ingress** van **executie**: een
webhook-proces accepteert het verzoek, maakt de executie aan en zet hem in Redis;
workers draaien de workflows. Schalen doe je door workers bij te zetten.

**Waarom aparte webhook-processen?** Een n8n-proces is single-threaded. Met alle
webhookverkeer op main zat diens event loop volledig vast op één core (gemeten:
16,7% van 6 cores = 100% van één core) en zakte de editor/API mee weg. Met twee
webhook-processen ervoor daalde main's CPU naar **1,7-2,2%** — main doet nu alleen
nog editor, REST API en scheduling. Zie sectie 9 voor de metingen.

De Code-node draait in een **task runner** (`N8N_RUNNERS_MODE=internal`) — een apart
kindproces, zodat gebruikerscode het worker-proces niet kan blokkeren of laten crashen.
Belangrijk: **elk** n8n-proces start zijn eigen broker, dus main, elke worker en elk
webhook-proces hebben een eigen `N8N_RUNNERS_BROKER_PORT` nodig. `start-stack.ps1`
deelt die automatisch uit; zonder dat sterft het tweede proces met
`Task Broker's port 5679 is already in use`.

## 3. Poorten

| Poort | Dienst | Binding |
|---|---|---|
| 5678 | n8n main: editor + REST API + `/metrics` | 127.0.0.1 |
| 5679 | task-runner broker van main | 127.0.0.1 |
| 5680-5683 | worker health-checks (één per worker) | 127.0.0.1 |
| 5688-5689 | webhook-processen (`/webhook/*`) | 127.0.0.1 |
| 5690+ | task-runner brokers van de workers | 127.0.0.1 |
| 5700+ / 5710+ | broker en health van de webhook-processen | 127.0.0.1 |
| 5433 | PostgreSQL | 127.0.0.1 |
| 6380 | Redis | 127.0.0.1 |

Alles is **uitsluitend aan localhost gebonden**. Postgres draait op 5433 en Redis op
6380 om niet te botsen met eventuele standaardinstallaties. Het bestaande
Stroomlijn-platform (API 4000, web 5173) blijft onaangeroerd.

## 4. Runbook

```bash
pwsh -File scripts/bootstrap.ps1
```
Eenmalig: genereert `.env` met verse secrets, draait `initdb`, schrijft `redis.conf`.
Idempotent — bestaande data blijft staan tenzij je `-Force` meegeeft.

```bash
pwsh -File scripts/start-stack.ps1 -Workers 4 -WebhookProcessors 2
```
De aanbevolen opstelling: PostgreSQL → rol/database → Redis → main → 4 workers →
2 webhook-processen. Het script is idempotent; wat al draait laat het met rust.

```bash
pwsh -File scripts/start-stack.ps1 -Workers 8 -WorkerConcurrency 20 -MainHeapMB 1536
```
Verder opschalen. **De allereerste start duurt ~4 minuten**: n8n laadt ~1,6 GB aan
modules met een koude bestandscache en draait 124 migraties. Daarna is een volledige
koude start ~50 s (gemeten, hele stack van niets tot alle health-checks groen).

```bash
pwsh -File scripts/stop-stack.ps1
```
Stopt alles in omgekeerde volgorde (workers → main → Redis → PostgreSQL).

```bash
pwsh -File tests/functional-test.ps1
```
Functionele validatie: health, auth, workflow-deploy, webhook, executie in de database,
credential-encryptie, metrics.

```bash
pwsh -File tests/stress-test.ps1
```
Stresstest met oplopende concurrency; meet doorvoer, latency, CPU/RSS, event-loop lag
en controleert dat geen enkele executie verloren gaat.

## 5. Belangrijkste omgevingsvariabelen

Volledige lijst in `.env.example`. De waarden zijn geverifieerd tegen het config-schema
in `vendor/n8n/packages/@n8n/config` van de gepinde versie — niet uit documentatie
overgenomen.

| Variabele | Waarde | Waarom |
|---|---|---|
| `EXECUTIONS_MODE` | `queue` | Scheidt ingress van executie; nodig om te kunnen schalen |
| `N8N_ENCRYPTION_KEY` | gegenereerd | Versleutelt credentials. **Verlies = alle credentials onbruikbaar** |
| `DB_POSTGRESDB_POOL_SIZE` | `16` | Per proces; main + 2 workers = max 48 van 200 `max_connections` |
| `N8N_CONCURRENCY_PRODUCTION_LIMIT` | `-1` | Ongelimiteerd; de rem zit in de worker-concurrency |
| `OFFLOAD_MANUAL_EXECUTIONS_TO_WORKERS` | `true` | Anders draaien handmatige runs in main — die moet vrij blijven |
| `N8N_DEFAULT_BINARY_DATA_MODE` | `filesystem` | `default` (in-memory) verdwijnt in een toekomstige versie |
| `N8N_METRICS` | `true` | Prometheus-endpoint; basis voor de stresstest-metingen |
| `N8N_DIAGNOSTICS_ENABLED` | `false` | Geen telemetrie naar buiten |
| `N8N_SECURE_COOKIE` | `false` | Nodig omdat we lokaal op http draaien |
| `N8N_WEBHOOK_URL` | `http://localhost:5678/` | Vervangt het **deprecated** `WEBHOOK_URL` |

**Redis staat op `maxmemory-policy noeviction`.** Dat is geen detail: met een
eviction-policy gooit Redis onder geheugendruk keys weg, en BullMQ verliest dan stilletjes
jobs — executies die nooit draaien en nergens als fout verschijnen.

## 6. Containerspoor (Docker)

`docker-compose.yml` en `Dockerfile` beschrijven dezelfde stack in containers, met
onze eigen image (`stroomlijn/n8n`) bovenop het officiële image van dezelfde versie.

```bash
docker compose --env-file .env up -d
```

Op deze machine draait dit **niet**: Docker Desktop's `com.docker.service` staat
gestopt en starten vereist administratorrechten. Zie sectie 8.

## 7. Licentie

n8n valt onder de **Sustainable Use License** (fair-code, geen OSI-open-source).
Intern gebruik en eigen aanpassingen zijn toegestaan. n8n **rebranden, white-labelen of
als dienst aan klanten aanbieden** vereist een commerciële embed-licentie van n8n.
De `Dockerfile` vermeldt de licentie expliciet in de image-labels.

## 8. Testresultaten

### Functionele validatie — 15/15 geslaagd

`tests/functional-test.ps1`, gedraaid tegen de definitieve opstelling.
Rapport: `D:\StroomlijnRuntime\logs\functional-test-report.json`.

| Test | Bewijs |
|---|---|
| Instance health + DB-readiness | `/healthz` en `/healthz/readiness` → `ok` |
| Owner-setup en login | rol `global:owner`, sessiecookie geldig |
| Workflow deployen via REST API | workflow-id teruggegeven |
| Workflow activeren | `active=true` via `POST /workflows/:id/activate` |
| Workflow in PostgreSQL | 1 actieve rij in `workflow_entity` |
| Productie-webhook triggert executie | Code-node berekende checksum |
| Payload komt integraal aan | teruggegeven `echo` == verstuurde marker |
| Executie opgeslagen als `success` | rij in `execution_entity` |
| Resultaatdata in de database | 1709 bytes in `execution_data`, marker aanwezig |
| **Executie door een worker gedraaid** | `Worker started`/`finished execution N` met `success:true` |
| Credentials versleuteld | secret komt niet als plaintext voor in `credentials_entity.data` |
| Prometheus-metrics | 426 `n8n_`-metricregels |

### Stresstest — 12.579 executies, 0 mislukt

`tests/stress-test.ps1`, 4 workers × concurrency 10, 2 webhook-processen,
45 s per niveau. Rapport: `D:\StroomlijnRuntime\logs\stress-test-report.json`.

| Concurrency | rps | p50 | p95 | p99 | HTTP-fouten | Executies | Mislukt | Drain |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 25 | 67,3 | 285 ms | 834 ms | 1246 ms | 0 | 3371 | 0 | 0,1 s |
| 100 | 74,3 | 1052 ms | 2714 ms | 7523 ms | 10 | 3908 | 0 | 0,1 s |
| 200 | 88,2 | 1927 ms | 3753 ms | 6377 ms | 2 | 5298 | 0 | 0,1 s |

- **Alle HTTP-antwoorden waren 200.** De 12 "fouten" zijn client-side `ECONNRESET`
  op ~11.000 requests (0,1%) bij concurrency 100-200 — geen serverfouten.
- **Geen enkele executie is verloren of mislukt** (12.579 aangemaakt, 12.579 succes).
- **Geheugen bleef vlak**: main 374→453 MB, workers 220-250 MB, webhook-processen
  ~250 MB. Geen groei over de hele run — geen geheugenlek.
- **Drain 0,1 s** op elk niveau: de workers liepen nooit achter op de ingress.
- Latency schaalt lineair met concurrency terwijl rps vlak blijft — verzadiging,
  maar gecontroleerd: geen timeouts, geen fouten, geen backlog.

### Waar de doorvoergrens zit (en waar níet)

Bij een plafond van ~75 rps lag de verleiding om de database te tunen. Dat bleek
de verkeerde diagnose. Isolatiemetingen:

| Laag | Doorvoer | Conclusie |
|---|---:|---|
| PostgreSQL (`pgbench`, 8 clients) | 7.633 tps | 100× over — geen bottleneck |
| Redis (`redis-benchmark`) | 27.700 ops/s | geen bottleneck |
| n8n `GET /healthz` | 8.016 rps | HTTP-laag geen bottleneck |
| n8n `POST /webhook/<onbekend>` (404) | 342 rps | webhook-routing kost ~3 ms |
| n8n `POST /webhook/<echt>` | ~75 rps | **hier zit de kosten: executie aanmaken** |

`synchronous_commit=off` is geprobeerd en **weer teruggedraaid**: pgbench gaf
5.034 tps (`on`) tegen 7.769 tps (`off`), beide ruim honderd keer meer dan nodig.
Het crash-verliesvenster van `off` levert bij deze workload dus niets op.

Ook uitgesloten: rijvergrendeling op `workflow_statistics` (load over 4
verschillende workflows gaf hetzelfde plafond) en de schijf (`pgdata` staat op een
7200rpm HDD, maar de database is niet de rem).

Wat wél hielp was de architecturale fix: webhook-processen halen de ingress van
main af. Main's CPU zakte van 12-17% (verzadigd op één core) naar 1,7-2,2%.
De doorvoer steeg van 73 naar 88 rps; de grotere winst is dat editor en REST API
nu responsief blijven onder volle webhookload.

**Schaal verder door workers en webhook-processen bij te zetten**, niet door aan
Postgres te draaien. De volgende echte grens is het aantal cores: 7 n8n-processen
op 6 cores is al dicht bij de limiet van deze machine.

## 9. Bekende beperkingen

- **Docker is geblokkeerd op deze machine.** `com.docker.service` is gestopt en kan
  niet zonder admin gestart worden; daarnaast hing Docker Desktop op een
  "Update Failed"-dialoog (schijfruimte op C:). Docker's data-locatie is al naar
  `D:\DockerData` gezet; een herstart als administrator zou het containerspoor moeten
  deblokkeren.
- **n8n waarschuwt bij het starten dat draaien buiten een container deprecated is.**
  Functioneel verandert er niets in 2.33.4, maar op termijn is de containerroute de
  ondersteunde weg.
- **De `.env` staat in `.gitignore`.** Verlies van `N8N_ENCRYPTION_KEY` maakt alle
  opgeslagen credentials onleesbaar — maak er een back-up van buiten de repo.
- **De metrics van `/metrics` komen van het main-proces.** Nu de ingress bij de
  webhook-processen ligt, zegt main's `eventloop_lag` niets meer over de
  webhookgezondheid. Voor echte monitoring moet je de metrics van de
  webhook-processen scrapen (elk op zijn eigen poort).
- **Geen reverse proxy.** De twee webhook-processen luisteren op aparte poorten;
  de stresstest verdeelt zelf round-robin. In productie hoort daar een load
  balancer (nginx/Caddy/Traefik) voor die één publiek `/webhook/*`-adres biedt.
- **Geen TLS en geen auth op de webhook-poorten.** Alles is aan `127.0.0.1`
  gebonden, dus lokaal veilig, maar dit is niet extern ontsluitbaar zoals het staat.
- **`pgdata` staat op de HDD (D:), niet op de NVMe (C:).** Dat was een bewuste keuze
  vanwege ruimte op C:, en meetbaar geen bottleneck — maar bij zwaardere
  databaseworkloads is verplaatsen naar de SSD het eerste wat je moet doen.
