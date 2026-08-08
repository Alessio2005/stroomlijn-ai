# Go-to-Market Readiness & Profitability Audit

**Stroomlijn AI — Control Plane, dashboard en marketingsite**
Datum: 6 augustus 2026 · Opgesteld op basis van de code zoals die nu op schijf staat, niet op basis van eerdere rapportage.

---

## Verificatiebasis

Wat ik daadwerkelijk heb gecontroleerd voordat ik iets beweer:

| Controle | Uitkomst |
|---|---|
| `npm test` | **235/235 geslaagd**, 15 bestanden, 23,7 s |
| Alle routes in `apps/server/src/routes/` | 41 endpoints geïnventariseerd |
| `infra/db/migrations/` | **één** migratiebestand, 13 tabellen, RLS op alle 13 |
| Afhankelijkheden `apps/server` + `apps/web` | 7 productieafhankelijkheden totaal |
| Aanwezigheid `.git` | **afwezig** in beide mappen |
| Aanwezigheid CI, Dockerfile, compose voor CP/web | **afwezig** (alleen `infra/n8n/` heeft er twee, ongebruikt) |
| Scheduler/cron in de server | **afwezig** (`grep` op `setInterval|cron|schedule` = 0 treffers) |
| Frontendtests | **0** |
| Prijzen op de marketingsite | €1.500 / €3.500 / €7.500 / €15.000 / €750–€2.500 p.m. |

Eén ding kon ik niet verifiëren: de DNS-stand. `nslookup` liep in deze omgeving af zonder antwoord. De laatst bekende stand (6 augustus) was: `stroomlijn.ai` staat bij Strato, `app.stroomlijn.ai` heeft geen record. Controleer dat zelf opnieuw voordat je op die aanname plant.

---

## Bevinding #0 — De codebase staat niet onder versiebeheer

Dit staat vóór sectie 1 omdat het geen feature-gat is maar een existentieel risico, en omdat het vandaag op te lossen is.

```
$ git status
fatal: not a git repository (or any of the parent directories): .git
```

Er is een `.gitignore` maar geen repository. Concreet betekent dat:

- **Geen herstel.** Eén verkeerde `rm -rf`, één schijffout, één misgelopen refactor en ~5.700 regels handgeschreven Control Plane zijn definitief weg. De enige kopie staat op een Windows-desktop waarvan C: bijna vol is.
- **Geen geschiedenis.** Je kunt niet zien wanneer een bug is geïntroduceerd, niet terugrollen naar de vorige werkende staat, en niet vaststellen wat er tussen twee demo's is veranderd.
- **Geen CI mogelijk.** Die 235 tests zijn uitstekend, maar niets dwingt af dat ze draaien voordat er iets naar productie gaat. Ze zijn nu een gewoonte, geen garantie.
- **Geen tweede persoon mogelijk.** Zodra er een developer bijkomt is er geen mechanisme om werk samen te voegen.
- **Geen deploy-pad.** Elke serieuze deploymethode (Docker build, GitHub Actions, Coolify, Render, Fly, systemd + `git pull`) begint bij een repository.

**Actie vandaag, niet volgende sprint:**

```bash
cd "C:/Users/algul/Desktop/Ai Automate" && git init && git add -A && git commit -m "Uitgangspunt: Control Plane, dashboard, site, connectoren"
```

Let op vóór de eerste `git add`: `vendor/n8n` moet in `.gitignore` (dat is een clone van n8n zelf, ~GB's, hoort niet in jouw historie — gebruik een submodule of pin het versienummer in een script). Controleer ook dat `apps/server/.env` genegeerd wordt; daar staat je master key in. Daarna een private remote bij GitHub of GitLab.

Alles hieronder is pas zinvol als dit staat.

---

# Sectie 1 — Is het platform "af"? (Gap Analysis)

## 1.1 Wat er staat, en dat is meer dan je waarschijnlijk denkt

Ik ben kritisch in de rest van dit rapport, dus eerst eerlijk over de kwaliteit van wat er ligt. Dit is geen prototype meer. De volgende dingen zijn correct gebouwd, met tests die het aantonen:

**Multi-tenancy is echt, niet cosmetisch.** De isolatie zit op databaseniveau via Row Level Security, en de applicatierol `stroomlijn_cp` bezit de tabellen niet — die kan RLS dus niet omzeilen. `assertRowLevelSecurity()` weigert te starten als de rol per ongeluk een superuser of eigenaar is. Dit is een architectuurbeslissing die de meeste SaaS-startups pas nemen na hun eerste datalek. Tien tests dekken dit af, plus isolatietests in `oauth.test.ts` en `connectors.test.ts` die expliciet controleren dat tenant A niets van tenant B ziet.

**Het sessiemodel is beter dan de industriestandaard.** Refresh-tokens roteren bij elk gebruik, en hergebruik van een ingeleverde token trekt álle sessies van die gebruiker in ([auth.ts:295](stroomlijn-platform/apps/server/src/routes/auth.ts:295)). Dat is het verschil tussen een gedetecteerde en een onopgemerkte inbraak.

**De token-kluis is het slimste onderdeel van het platform.** Klanttokens komen n8n nooit binnen. De motor roept `/internal/connectors/{id}/…` aan en het Control Plane injecteert het verse OAuth-token pas op de uitgaande call ([internal.ts:126](stroomlijn-platform/apps/server/src/routes/internal.ts:126)). Gevolg: intrekken werkt onmiddellijk, roteren raakt geen enkele workflow, en een compromittering van n8n levert geen klanttokens op. Bovendien is er een expliciete host-allowlist (`PROVIDER_HOSTS`), dus de proxy is geen open SSRF-gat.

**Webhook-ingress is volwassen.** Ruwe bytes bewaard (anders breekt elke HMAC), handtekeningverificatie per bron, idempotentie afgedwongen met een unieke index, executie weggeschreven vóór het 202-antwoord.

**Auditlogging wordt daadwerkelijk geschreven.** 24 aanroepplekken van `writeAudit`, inclusief `tenant.register`, `auth.login`, `auth.refresh_reuse_detected`, `workflow.link`, `workflow.update`, `api_key.create`, `connector.test_ok`. Dat is niet symbolisch.

Dat is de basis. Nu de gaten.

## 1.2 De blokkerende ontbrekende laag: er is geen e-mail

Er zit **geen enkele mailafhankelijkheid** in het platform. Geen nodemailer, geen SendGrid, geen Postmark, geen Resend. Geen SMTP-configuratie in `.env.example`. Geen sjablonen, geen wachtrij, geen bounce-afhandeling.

Dit is niet één ontbrekende feature. Dit is de ontbrekende *laag* waar minstens zeven andere features op wachten:

| Feature | Wacht op mail? |
|---|---|
| Wachtwoord vergeten | Ja — zonder mail onmogelijk |
| E-mailverificatie bij registratie | Ja |
| Collega uitnodigen | Ja (anders moet je wachtwoorden doorbellen) |
| Melding bij mislukte executie | Ja |
| Melding bij verlopen OAuth-koppeling | Ja |
| Factuur en betalingsherinnering | Ja |
| Waarschuwing bij naderende quota-overschrijding | Ja |

**Advies: Postmark, niet SendGrid.** Voor een platform dat vooral transactionele mail stuurt (reset, uitnodiging, alert, factuur) is Postmark's afleverbaarheid meetbaar beter en de API eenvoudiger. SendGrid is sterker als je ook marketingcampagnes wilt draaien — dat doe je hier niet, dat doe je vanaf de marketingsite. Reken op een halve dag voor de integratie plus een dag voor sjablonen en de `email_outbox`-tabel (mail moet transactioneel weggeschreven en asynchroon verzonden worden, anders faalt je registratie omdat Postmark even hikt).

## 1.3 Authenticatie — wat er ontbreekt

**Wachtwoord vergeten bestaat niet.** Geen route, geen tabel, geen token. Een klant die zijn wachtwoord kwijt is, kan alleen geholpen worden door jou, handmatig, met een `UPDATE users SET password_hash = …` in productie. Bij tien klanten is dat vervelend. Bij honderd klanten is dat wekelijks werk mét een productiedatabase-verbinding open, wat op zichzelf een risico is.

**Wachtwoord wijzigen bestaat evenmin.** Zelfs een ingelogde gebruiker kan zijn eigen wachtwoord niet veranderen. Dat is niet alleen onhandig — het maakt het onmogelijk om netjes te reageren als een klant meldt dat hij zijn wachtwoord gedeeld heeft.

**Geen 2FA.** Dit is als bekende beperking gedocumenteerd, maar de risico-inschatting verdient aanscherping. Denk na over de dreigingsketen:

> Het Stroomlijn-account van een klant geeft toegang tot de OAuth-koppelingen naar Moneybird en Exact Online. Wie dat account overneemt, kan via de connector-proxy facturen lezen, aanmaken en betalingen zien — zonder ooit het Moneybird-wachtwoord te kennen, en zonder Moneybird's eigen 2FA te passeren.

**Jouw inlog is daarmee een waardevoller doelwit dan het boekhoudpakket zelf**, want jij bent het aggregatiepunt. Zolang er geen 2FA is, is één phishing-mail naar één administratief medewerker genoeg. Voor een dienst die zich op financiële data richt is TOTP (RFC 6238) geen luxe maar een verkoopvoorwaarde — de eerste klant met een serieuze IT-afdeling vraagt ernaar in de eerste meeting.

Implementatie is beperkt: `users.totp_secret_box` (versleuteld met de bestaande kluis), `users.mfa_enabled`, een `mfa_recovery_codes`-tabel, twee endpoints en een stap in de loginflow. Twee tot drie dagen. De kluis en het rollenmodel zijn er al.

**Geen e-mailverificatie.** Gedocumenteerd. Zolang registratie besloten is, prima. Zodra `/register` publiek open staat is dit een spamdeur en een AVG-probleem (je verwerkt gegevens van iemand van wie je niet weet of hij het is).

**Geen sessieoverzicht.** Een gebruiker kan niet zien op welke apparaten hij ingelogd is en kan andere sessies niet intrekken. De `sessions`-tabel bevat alles wat daarvoor nodig is (`user_agent`, `ip_address`, `last_used_at`) — er is alleen geen endpoint en geen scherm.

## 1.4 Tenant-management — half gebouwd, en de helft die ontbreekt is de zichtbare helft

`POST /api/auth/users` bestaat en werkt ([auth.ts:405](stroomlijn-platform/apps/server/src/routes/auth.ts:405)). Maar kijk naar wat het doet: een beheerder typt het e-mailadres van de collega **én een wachtwoord** in, en moet dat wachtwoord vervolgens buiten het systeem om doorgeven. Dat is geen uitnodigingsflow, dat is een gebruikersaanmaakformulier uit 2009.

Wat er verder ontbreekt in het tenant-model:

- **Geen `invitations`-tabel.** Een uitnodiging hoort een token met vervaldatum te zijn, waar de ontvanger zelf zijn wachtwoord op zet.
- **Geen rolwijziging.** Een `member` kan niet naar `admin` worden getild. Er is geen `PATCH /api/auth/users/:id`.
- **Geen gebruiker uitschakelen of verwijderen.** `users.status` kent `disabled`, maar niets zet die waarde ooit. Een medewerker die uit dienst gaat, houdt toegang tot de boekhoudkoppeling van zijn oude werkgever. Dat is een concreet AVG- en aansprakelijkheidsprobleem, geen theoretisch.
- **Geen UI, voor niets van dit alles.** Het dashboard heeft zes schermen (`Overzicht, Workflows, Executies, Goedkeuringen, Koppelingen, Systeemstatus`). Er is geen Instellingen, geen Team, geen Profiel. De backend-endpoints voor gebruikersbeheer en API-sleutels bestaan, maar zijn voor de klant onbereikbaar — alleen via curl.

Dat laatste is een patroon dat door het hele platform loopt en het belangrijkste inzicht van deze sectie: **de backend loopt structureel voor op de frontend.** Dat is een gezond probleem (andersom is veel erger), maar het betekent dat "het platform is af" en "de klant kan het gebruiken" op dit moment twee verschillende dingen zijn.

## 1.5 Auditlogging — geschreven, maar onzichtbaar

`GET /api/audit` bestaat ([identity.ts:367](stroomlijn-platform/apps/server/src/repositories/identity.ts:367)). Er is geen scherm dat het toont.

Voor de vraag uit je opdracht — "wie heeft welke connector aangepast?" — is het antwoord dus: *dat wordt vastgelegd, en niemand kan het zien.* Een auditlog dat de klant niet kan raadplegen, voldoet niet aan het doel waarvoor je het bouwt. Bij een geschil ("wij hebben die koppeling nooit verbroken") kun je het wel opzoeken, maar dan ben jij de bottleneck en de scheidsrechter tegelijk.

Bouw een Activiteit-scherm. Het is een tabel met filters op actie, actor en periode — een halve dag frontendwerk op een endpoint dat er al is. Voeg wel een `actor_label` toe aan de respons; nu staat er een UUID in `actor_id` en dat leest niemand.

Twee verbeteringen aan het log zelf:
- De `metadata` bevat bij `workflow.update` alleen `{ active }` ([workflows.ts:183](stroomlijn-platform/apps/server/src/routes/workflows.ts:183)). De ROI-parameters, naam en beschrijving kunnen ook wijzigen, en die veranderen wat de klant gefactureerd krijgt zodra je op verbruik gaat rekenen. Log oude en nieuwe waarde.
- Er is geen retentiebeleid. `audit_log` groeit onbeperkt. Bepaal een bewaartermijn (24 maanden is verdedigbaar) en zet er een partitionering of een prune-job op.

## 1.6 Het gat dat de hele go-to-market bepaalt: er is geen self-service

Dit is de belangrijkste bevinding van sectie 1, en hij staat niet in je opdrachtlijst.

Kijk naar wat `POST /api/workflows` doet ([workflows.ts:110](stroomlijn-platform/apps/server/src/routes/workflows.ts:110)):

```ts
/** Koppelt een bestaande n8n-workflow aan deze tenant. */
```

Het **koppelt** een workflow die al in n8n bestaat. Het kán er geen maken. Er is nergens in het platform een mechanisme om een workflow te creëren, te importeren of uit te rollen.

De volledige klantreis van vandaag is dus:

1. Klant registreert zich op `/register` — geautomatiseerd, tien seconden.
2. Klant verbindt Moneybird via OAuth — geautomatiseerd, dertig seconden.
3. Klant ziet een leeg dashboard.
4. **Jij** logt in op n8n, bouwt handmatig een workflow, kopieert het workflow-id.
5. **Jij** roept `POST /api/workflows` aan met dat id.
6. **Jij** maakt handmatig een webhook-endpoint aan en registreert die bij Moneybird.
7. Klant ziet eindelijk iets.

Stappen 4 tot en met 6 zijn jouw handwerk, per klant, per workflow. Dat is de daadwerkelijke bovengrens van je bedrijf — niet de 75-88 executies per seconde die eerder gemeten zijn, maar het aantal workflows dat jij per week met de hand kunt bouwen.

Zolang dit zo is, is Stroomlijn een **automatiseringsbureau met een uitstekend klantportaal**, geen SaaS. Dat is een volstrekt legitiem en winstgevend bedrijf — maar het is een ander bedrijf dan waar sectie 2 en 3 van je opdracht van uitgaan ("honderden betalende klanten"). Ik kom hier in sectie 3 uitgebreid op terug, want het is de belangrijkste strategische keuze die je te maken hebt.

## 1.7 Overige functionele gaten

**Statussynchronisatie is client-getriggerd.** `POST /api/executions/sync` wordt aangeroepen door het Executies-scherm ([Executions.tsx:73](stroomlijn-platform/apps/web/src/views/Executions.tsx:73)). Er is **geen enkele scheduler in de server** — ik heb erop gegrepd, nul treffers. Gevolg: als niemand het Executies-scherm openhoudt, blijven executies eeuwig op `accepted` staan. Dat is nu een cosmetisch probleem. Zodra je op verbruik factureert is het een fundamenteel probleem: *je kunt niet factureren op data die alleen bijwerkt wanneer een klant toevallig een pagina opent.*

**Koppelingen degraderen stil.** De uitkomst van een verbindingstest wordt niet bewaard (gedocumenteerd). Er is geen periodieke controle. Een verlopen refresh-token van Exact Online — die roteert bij élke refresh en is dus fragiel — wordt ontdekt doordat een klant belt dat er drie dagen niets geboekt is.

**Niemand wordt ergens over gewaarschuwd.** Geen notificatie bij een mislukte executie, geen bij een verbroken koppeling, geen bij een goedkeuring die al vier dagen wacht. `approvals.expires_at` bestaat maar er is geen proces dat verlopen goedkeuringen op `expired` zet.

**Nul frontendtests.** Alle 235 tests zitten in `apps/server/test` en `packages/connectors/test`. Het dashboard — het enige dat de klant ziet — heeft geen enkele test. De routerlogica, de sessieherstelflow en de foutafhandeling in `api.ts` zijn precies het soort code waar stille regressies in ontstaan.

**Geen PKCE in de OAuth2-flow.** `buildAuthorizationUrl` ([oauth2.ts:130](stroomlijn-platform/packages/connectors/src/oauth2.ts:130)) ondersteunt `code_challenge` niet. Voor Moneybird en Exact is dat nu geen blokkade, maar meerdere providers die je in sectie 4 wilt toevoegen eisen het. Bouw het nu, in de declaratieve laag, zolang je maar twee providers hebt.

## 1.8 Oordeel sectie 1

| Domein | Staat | Blokkeert lancering? |
|---|---|---|
| Multi-tenancy en isolatie | Productiewaardig | Nee |
| Authenticatie (kern) | Productiewaardig | Nee |
| Wachtwoordherstel | **Ontbreekt** | **Ja** |
| E-mailinfrastructuur | **Ontbreekt** | **Ja** |
| 2FA | Ontbreekt | Ja, voor klanten met financiële data |
| Teambeheer | Half (backend), geen UI | Ja, bij >1 gebruiker per klant |
| Auditlog | Geschreven, geen UI | Nee, maar snel op te lossen |
| OAuth2-kluis | Productiewaardig, sterk punt | Nee |
| Webhooks | Productiewaardig | Nee |
| Self-service workflows | **Ontbreekt volledig** | **Ja, voor het SaaS-model** |
| Statussync | Alleen bij paginabezoek | Ja, voor facturatie |
| Notificaties | Ontbreekt | Ja, operationeel |

**Antwoord op de vraag "is het af?": de fundering is af en is goed. Het huis is voor ongeveer 60% bewoonbaar. Wat ontbreekt is niet moeilijk — het is veel.**

---

# Sectie 2 — Wat ontbreekt er voor "production-grade"?

De vraag is: wat moet er gebeuren voordat honderden betalende klanten hierop draaien zonder dat jij 's nachts wakker ligt. Ik behandel het in volgorde van hoe erg het misgaat als je het overslaat.

## 2.1 Versiebeheer en CI/CD — nu nul

Bevinding #0 hierboven is stap één. Daarna:

**Er is geen buildstap voor de server.** Kijk naar `apps/server/package.json`:

```json
"start": "tsx src/index.ts"
```

Dat is `tsx` — een dev-tool — die TypeScript bij elke start opnieuw transpileert, in productie. Consequenties: langzamere en zwaardere start, een devDependency in het kritieke pad, geen typecheck als deploy-poort, en geen artefact dat je kunt versioneren of terugrollen. Voeg `tsc` toe met een `dist/`-uitvoer en draai `node dist/index.js`.

**Geen containerisatie voor Control Plane of dashboard.** Er staat een `Dockerfile` en een `docker-compose.yml` in `infra/n8n/`, maar die zijn voor n8n en worden niet gebruikt (n8n draait native op Windows). Voor de rest van het platform is er niets.

**Geen CI.** 235 tests die niemand automatisch draait, zijn 235 tests die op een drukke dag overgeslagen worden.

**Concreet plan (drie tot vier dagen):**

```
.github/workflows/ci.yml     → op elke push: npm ci, typecheck, test (met PostgreSQL-service)
apps/server/Dockerfile        → multi-stage: build met tsc, runtime op node:22-alpine
apps/web/Dockerfile           → build met vite, serve via nginx of Caddy
docker-compose.prod.yml       → CP, web, Postgres, Redis, n8n main, n8n worker ×2, n8n webhook ×2, Caddy
```

Voor de deploy zelf: gezien de schaal is een enkele stevige VPS met **Coolify** of **Dokploy** de juiste keuze — dat geeft je git-push-deploys, TLS, health checks en rollbacks zonder een Kubernetes-cluster te moeten beheren. Kubernetes is hier ver over de top; dat kost je maanden en levert bij tien tot honderd tenants niets op.

## 2.2 Hosting — er is geen productieomgeving

Het volledige platform draait op een Windows 11-desktop, met Postgres en Redis op `D:\StroomlijnRuntime`, en C: die bijna vol is (~12 GB vrij). Er is geen server. `app.stroomlijn.ai` had bij laatste controle geen DNS-record. De marketingsite in `stroomlijn-website/` was nooit geüpload.

Dat betekent: **er is op dit moment niets live.** Niet gedeeltelijk — niets.

**Advies voor de eerste productieomgeving:** een Nederlandse of Duitse VPS-provider vanwege AVG-eenvoud en latency. Hetzner (Falkenstein/Nürnberg) geeft je voor €30–€60 per maand een machine met 8 vCPU en 32 GB die dit hele platform ruim aankan, inclusief n8n-workers. Alternatieven met NL-datacenter: TransIP, Leaseweb. Vermijd in deze fase de hyperscalers — je betaalt drie tot vijf keer zoveel voor features die je nog niet gebruikt.

Belangrijke nuance voor je verkoopgesprek: kies bewust een EU-datacenter en zet dat op je site. Voor MKB-klanten die boekhouddata delen is "onze data blijft in Nederland" een verkoopargument dat je gratis krijgt.

## 2.3 Datasafety — het grootste onderschatte risico

**Er zijn geen back-ups.** Geen `pg_dump`-cron, geen WAL-archivering, geen PITR, geen snapshots. Er is geen enkel herstelmechanisme voor de klantdatabase.

Maar er zit een tweede, ernstiger probleem onder, en dat is specifiek voor jullie architectuur:

> `STROOMLIJN_MASTER_KEY` versleutelt élke OAuth-token, élk webhook-secret en élke credential. `N8N_ENCRYPTION_KEY` doet hetzelfde voor n8n. **Een back-up van de database zonder die sleutels is waardeloos.** En een back-up mét die sleutels erin is een datalek in wachtstand.

Wat er moet komen, in deze volgorde:

1. **Sleutelbewaring buiten het systeem.** De master key hoort in een wachtwoordmanager met gedeelde noodtoegang (Bitwarden organisatie, 1Password) én op papier in een kluis. Nu staat hij in één `.env` op één machine. Ga ervan uit dat die machine morgen stukgaat — kun je dan nog bij de tokens van je klanten?
2. **Geautomatiseerde back-ups met versleuteling.** `pg_dump` per uur, versleuteld met een *andere* sleutel dan de master key, naar object storage bij een andere partij dan je hostingprovider (Backblaze B2 of Scaleway, ~€5/maand). Retentie: 7 dagen per uur, 30 dagen per dag, 12 maanden per maand.
3. **PITR.** Zet `archive_mode = on` met WAL-archivering, of gebruik **pgBackRest**. Dat geeft je herstel tot op de minuut in plaats van tot op het laatste uur. Voor financiële data is dat het verschil tussen "we zijn een uur werk kwijt" en "we weten precies waar we stonden".
4. **Herstel oefenen.** Een back-up die nooit is teruggezet is een aanname, geen back-up. Zet elk kwartaal een dump terug in een lege database en controleer of je één klant volledig kunt reconstrueren, inclusief het ontsleutelen van zijn OAuth-tokens. Noteer de tijd — dat is je echte RTO.
5. **Sleutelrotatie automatiseren.** `CredentialVault.rotate()` bestaat en is getest, maar er is geen commando dat alle dozen in één keer omzet. Dat is een script van een halve dag. Bouw het vóórdat je het nodig hebt, want je hebt het nodig op precies het moment dat je geen halve dag hebt: na een vermoedelijke compromittering.

**Definieer expliciet je RPO en RTO en zet ze in je contract.** Voor MKB is RPO 1 uur / RTO 4 uur verdedigbaar en haalbaar met bovenstaande. Zonder die getallen kun je geen SLA verkopen, en je site belooft nu al "support met reactie-SLA".

## 2.4 Monitoring en observability — er is een blinde vlek

Wat er is: `/api/health/deep` controleert database, RLS, motor en wachtrij. Dat is een goed begin en het opstartscript gebruikt het al.

Wat er ontbreekt:

**Geen error tracking.** Geen Sentry, geen GlitchTip. Als een klant een 500 krijgt, gebeurt er niets: geen melding, geen stacktrace, geen aggregatie. Je hoort het als hij belt — of, waarschijnlijker, je hoort het niet en hij vertrekt stilletjes. **Dit is de goedkoopste hoogste-impact-verbetering in dit hele rapport.** Sentry's gratis tier volstaat voor je eerste jaar; de Fastify-integratie is twintig regels. Doe dit voor de eerste betalende klant.

**Geen metrics, en dat terwijl n8n ze al exporteert.** In de n8n-config staat `N8N_METRICS=true` met queue-, cache- en workflow-metrics aan. Die worden door niets uitgelezen. Het Control Plane exporteert zelf helemaal niets.

Zet **Prometheus + Grafana** neer (of Grafana Cloud's gratis tier als je geen zin hebt in beheer). Voeg `fastify-metrics` toe aan het Control Plane. De dashboards die je echt nodig hebt zijn er vier:

- **Wachtrijdiepte per moment** — dit is je vroegste waarschuwing dat er iets scheef loopt. Loopt de BullMQ-wachtrij op, dan draaien er te weinig workers of hangt er een workflow.
- **Executies per tenant per uur** — hiermee zie je de "noisy neighbour" vóórdat je klanten het merken, en het is straks je facturatiecontrole.
- **p95-latency van webhook-ingress** — leveranciers als Mollie en Moneybird hebben timeouts en herhalingsbeleid; als jij traag wordt, krijg je dubbele events.
- **Foutratio per connector** — de vroegste indicator dat een OAuth-koppeling stukgaat of dat een leverancier zijn API heeft gewijzigd.

**Geen uptime-monitoring.** Een externe checker (Better Stack, UptimeRobot, of zelfgehost Uptime Kuma) die elke minuut `/api/health/deep` bevraagt en bij falen naar je telefoon belt. Vijf minuten werk. Zonder dit is jouw uptime-monitoring gelijk aan je klanten.

**Geen logaggregatie.** Pino schrijft naar stdout, n8n naar een bestand op D:. Bij een incident moet je op drie plekken zoeken zonder correlatie. Met Docker plus Loki (of gewoon Grafana Cloud Logs) heb je dit in een dag. Belangrijk: het Control Plane genereert al een `reqId` per verzoek — zorg dat die ook in de n8n-aanroep terechtkomt, zodat je een klantverzoek van webhook tot uitgaande API-call kunt volgen.

## 2.5 Schaalbaarheid — het echte knelpunt is niet wat je denkt

De eerder gemeten grens was ~75-88 executies per seconde op zes cores, met de bottleneck in n8n's eigen executie-aanmaakpad — niet in Postgres (7.633 tps) en niet in Redis (27.700 ops/s).

Reken dat om naar de praktijk: 75/s is ruim 6,4 miljoen executies per dag. Een gemiddelde MKB-klant met een webshopkoppeling doet er misschien 500 tot 5.000 per dag. **Doorvoer is je probleem niet en wordt het voorlopig niet.** Postgres tunen levert niets op — dat is al geprobeerd en teruggedraaid.

Je werkelijke schaalproblemen zijn drie andere:

**Beschikbaarheid.** Alles is enkelvoudig: één Postgres (gedeeld door Control Plane én n8n), één Redis, één n8n main, één Control Plane. Elk daarvan haalt het hele platform onderuit. In deze fase is dat een acceptabele afweging — maar leg de volgorde vast waarin je het opheft: eerst Postgres (managed of streaming replica), dan Redis, dan een tweede Control Plane achter een load balancer. n8n main kan enkelvoudig blijven zolang webhook- en worker-processen apart draaien; die zijn al horizontaal schaalbaar.

**Splits de databases.** Control Plane en n8n delen nu één PostgreSQL-instantie. Bij groei concurreren ze om verbindingen en I/O, en — belangrijker — je kunt ze niet los back-uppen, herstellen of migreren. Splitsen kost nu een uur en over een jaar een weekend.

**Noisy neighbours, en dit is het urgente.** Er is **geen enkele limiet per tenant op executies.** `N8N_CONCURRENCY_PRODUCTION_LIMIT=-1` staat op onbeperkt. Eén klant met een lus in zijn workflow, of één leverancier die een webhook duizend keer herhaalt, legt de gedeelde workerpool plat voor iedereen. De rate limiter in Fastify beschermt de API (300/min per tenant), maar zodra een verzoek de wachtrij in is, is er geen rem meer.

Wat er moet komen:
- Een concurrency-plafond per tenant, afgedwongen bij webhook-ingress.
- Een aparte, hoger geprioriteerde wachtrij voor betalende tiers (BullMQ ondersteunt prioriteiten).
- Een quotacontrole vóór het doorzetten naar n8n — die je later hergebruikt voor je facturatiemodel (sectie 3).

**Werk met aparte webhook- en workerprocessen.** Dat is eerder al bewezen effectief (CPU van main zakte van verzadigd naar ~2%). Zet dat vast in je productieopstelling: n8n main ×1, `n8n webhook` ×2, `n8n worker` ×2 om te beginnen. Vergeet niet dat elk proces een **unieke `N8N_RUNNERS_BROKER_PORT`** nodig heeft, anders sterft het tweede proces op een poortconflict.

## 2.6 Compliance — de categorie die je nu kunt negeren en over een jaar niet meer

Je verwerkt boekhoudgegevens, facturen en straks mogelijk salarisgegevens van andere bedrijven. Juridisch ben je **verwerker**, je klant is **verwerkingsverantwoordelijke**. Dat brengt harde verplichtingen mee die geen van beide in de code staan:

- **Verwerkersovereenkomst (DPA) per klant.** Verplicht onder AVG art. 28. Zonder deze is je klant in overtreding, niet alleen jij. De eerste klant met een accountant die meekijkt, vraagt hierom.
- **Subverwerkersregister.** Hetzner, Postmark, Stripe/Mollie, Sentry, je back-upprovider — allemaal subverwerkers die je moet benoemen en waarvoor je toestemming nodig hebt.
- **Bewaartermijnen.** `webhook_events` wordt nooit opgeschoond en bevat headers en payload-hashes. n8n's `EXECUTIONS_DATA_MAX_AGE=336` (14 dagen) is netjes, maar de Control Plane-kant kent geen enkel beleid. Bepaal termijnen en implementeer een prune-job.
- **Recht op verwijdering.** Een klant die opzegt heeft recht op verwijdering van zijn gegevens. `ON DELETE CASCADE` op `tenants` regelt de database, maar niet de n8n-kant, niet de back-ups en niet de logs. Schrijf een offboarding-procedure en test hem.
- **Datalekregister en meldprocedure.** 72 uur meldplicht. Dat haal je niet als je het pas na het incident bedenkt.

**En de n8n-licentie.** De architectuur respecteert de Sustainable Use License netjes: n8n is intern, klanten hebben geen account, alles loopt via het Control Plane. Dat is de juiste opzet. Maar zorg voor een **schriftelijk vastgelegde interpretatie** — een pagina waarin staat waarom jouw gebruik "internal business purposes" is en geen "hosted service" — voordat je op schaal factureert voor iets dat op n8n draait. Als je twijfelt, is een uur bij een IE-jurist verreweg de goedkoopste verzekering die je kunt kopen. Overweeg tegelijk of een n8n Enterprise-licentie op termijn commercieel gunstiger is dan het risico.

## 2.7 Prioriteitsvolgorde sectie 2

| # | Actie | Inspanning | Wat gaat er mis zonder |
|---|---|---|---|
| 1 | Git + private remote | 1 uur | Totaalverlies van de codebase |
| 2 | Sentry | 2 uur | Je hoort fouten van je klanten |
| 3 | Geautomatiseerde back-ups + sleutel in kluis | 1 dag | Onherstelbaar dataverlies |
| 4 | CI (test + typecheck op push) | 4 uur | Regressies in productie |
| 5 | Dockerisatie + productie-VPS + DNS | 3 dagen | Er is niets live |
| 6 | Uptime-monitoring | 30 min | Klanten zijn je monitoring |
| 7 | Serverside executie-sync (scheduler) | 1 dag | Geen facturatiedata, geen foutdetectie |
| 8 | Quota en concurrency per tenant | 2 dagen | Eén klant legt iedereen plat |
| 9 | PITR (pgBackRest) | 1 dag | Herstel tot een uur terug i.p.v. een minuut |
| 10 | Prometheus + Grafana | 2 dagen | Blind voor trends en capaciteit |
| 11 | Sleutelrotatiescript | 0,5 dag | Geen respons mogelijk op compromittering |
| 12 | DPA, register, bewaartermijnen | 2 dagen + jurist | Juridisch risico bij de eerste serieuze klant |

Totaal ongeveer **drie weken werk** voor een omgeving waarin je met een gerust hart klanten zet. Dat is weinig, en dat komt doordat de code eronder goed is.

---

# Sectie 3 — Het pad naar een winstgevend model

## 3.1 Eerst de olifant: je verkoopt een bureau, je bouwt een SaaS

Dit moet op tafel voordat we over Stripe praten, want het bepaalt alles daarna.

Op je marketingsite staat vandaag:

| Aanbod | Prijs |
|---|---|
| Automatiseringsscan | €1.500 vast |
| Bouwpakket Starter | €3.500 |
| Bouwpakket Groei | €7.500 |
| Bouwpakket Enterprise | €15.000 |
| Abonnement | €750–€2.500 per maand |
| Workshop | €1.200 per dagdeel |
| Doorlopend advies | vanaf €1.500 per maand |

Dat is een **bureau-prijsmodel**: projectprijzen, dagdelen, adviesretainers. Prima marges, bewezen model, past bij hoe het Nederlandse MKB koopt — die kopen een opgeloste factuurstroom, geen tool.

Maar het platform dat je gebouwd hebt is een **SaaS**: multi-tenant, RLS, self-registratie, API-sleutels, per-tenant OAuth-kluis. Dat is de architectuur van een product dat honderden klanten bedient zonder dat jij ertussen zit.

En sectie 1.6 laat zien dat het platform die SaaS-belofte nog niet kan waarmaken: er is geen manier om een workflow aan te maken zonder jouw handwerk in n8n.

**Je hebt dus drie opties, en je moet er één kiezen:**

**Optie A — Bureau met een uitstekend portaal.** Je verandert niets aan de prijzen. Het platform is je concurrentievoordeel: klanten krijgen transparantie, ROI-rapportage en goedkeuringen die je concurrenten niet bieden. Je schaalt door mensen aan te nemen. Marge per klant is hoog (€750–€2.500 p.m. is uitstekend), maar je omzet is lineair met je team.
*Wanneer dit de juiste keuze is: als je binnen twaalf maanden een gezond, winstgevend bedrijf wilt en het niet erg vindt dat het niet exponentieel groeit.*

**Optie B — SaaS.** Je bouwt templates, self-service onboarding en verbruiksfacturatie. Prijzen zakken naar €99–€999 per maand, je volume moet tien tot twintig keer omhoog om dezelfde omzet te halen. Je hebt marketing, contentproductie en een supportfunctie nodig. Time-to-value moet onder de tien minuten.
*Wanneer dit de juiste keuze is: als je bereid bent twaalf tot achttien maanden te investeren voordat de omzet die van optie A inhaalt, en als je toegang hebt tot kapitaal of een lange adem.*

**Optie C — De ladder (mijn advies).** Je doet A en bouwt onderweg naar B. Concreet:

> De bureau-inkomsten van vandaag financieren de productontwikkeling van morgen. Elke workflow die je met de hand bouwt voor een betalende klant, maak je meteen als **template** — zodat de tiende klant in dezelfde branche hem in één klik krijgt. Na tien tot vijftien klanten heb je een templatebibliotheek die self-service mogelijk maakt, betaald door klanten in plaats van door investeerders.

Dit is de enige route die de sterke kanten van beide modellen benut, en hij vraagt één technische investering: **het templatemechanisme** (zie 3.4). Dat is ook precies de investering die optie A al winstgevender maakt, want het versnelt jouw eigen handwerk.

De rest van deze sectie gaat uit van optie C.

## 3.2 Billing — Stripe of Mollie?

Kort en concreet, want dit is een keuze waar veel tijd in verloren gaat.

| | Mollie | Stripe |
|---|---|---|
| SEPA-incasso NL | Sterk, goedkoop, ingeburgerd bij MKB | Ondersteund, iets duurder |
| iDEAL | Sterk (thuismarkt) | Ondersteund |
| Abonnementenbeheer | Basaal — je bouwt het meeste zelf | **Stripe Billing: proraties, trials, upgrades, pauzes** |
| Verbruiksfacturatie (metered) | Niet aanwezig — volledig zelf bouwen | **Ingebouwd (meters + usage records)** |
| Dunning (mislukte incasso's) | Beperkt | **Volledig: retries, mails, opzegautomatisering** |
| Facturen met btw | Zelf bouwen | Stripe Invoicing + Tax |
| Kosten | Lager per transactie | Hoger, plus % over Billing |

**Advies: Stripe Billing.** De redenering is niet "Stripe is beter", maar: jij bent een klein team en verbruiksfacturatie met dunning zelf bouwen kost je twee tot drie maanden die je niet hebt. Stripe's hogere kosten (grofweg 0,4–0,7% extra) zijn bij een gemiddelde maandprijs van €500 ongeveer €2 tot €3,50 per klant per maand. Dat is minder dan één supportmailtje.

Twee nuances waar je rekening mee moet houden:
- Stripe SEPA-incasso in Nederland is minder ingeburgerd dan Mollie. Het MKB kent iDEAL en automatische incasso; sommige klanten willen op factuur betalen met een betaaltermijn. Ondersteun beide: **Stripe voor abonnement + verbruik** en **op factuur (14 dagen) voor de bureau-componenten** boven €2.500.
- Je hebt al een Mollie-connector in `packages/connectors`. Dat is Mollie *voor je klanten* — hun betalingen in hun workflows. Verwar dat niet met je eigen facturatie. Twee verschillende Mollie-accounts, twee verschillende doelen.

## 3.3 Technische implementatie: metering in `stroomlijn_control`

Dit is het deel van je vraag dat het meest concreet te beantwoorden is, want je meetpunten bestaan al.

### De drie meetpunten die je al hebt

| Wat | Waar het al langskomt | Bruikbaar als |
|---|---|---|
| Executies | `executions`-tabel | **Primaire meter** |
| Inkomende events | `webhook_events`-tabel | Secundaire meter / fair-use |
| Uitgaande API-calls | `/internal/connectors/:id/*` proxy | Kostenmeter (leverancierslimieten) |

Die connector-proxy is een cadeautje: **elke** uitgaande call van **elke** workflow naar **elke** leverancier passeert één functie ([internal.ts:130](stroomlijn-platform/apps/server/src/routes/internal.ts:130)). Eén regel daar en je meet je hele externe verbruik per tenant.

### Schema-uitbreiding (migratie 002)

```sql
CREATE TABLE plans (
  id                    text PRIMARY KEY,            -- 'basis', 'groei', 'schaal'
  name                  text NOT NULL,
  monthly_price_cents   integer NOT NULL,
  included_executions   integer NOT NULL,
  overage_per_1k_cents  integer NOT NULL,
  max_workflows         integer,                     -- NULL = onbeperkt
  max_users             integer,
  max_connections       integer,
  features              jsonb NOT NULL DEFAULT '{}'  -- {"sla":true,"2fa_enforced":true}
);

CREATE TABLE subscriptions (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  plan_id                  text NOT NULL REFERENCES plans(id),
  status                   text NOT NULL CHECK (status IN
                             ('trialing','active','past_due','canceled','paused')),
  stripe_customer_id       text,
  stripe_subscription_id   text UNIQUE,
  current_period_start     timestamptz NOT NULL,
  current_period_end       timestamptz NOT NULL,
  trial_ends_at            timestamptz,
  canceled_at              timestamptz,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX subscriptions_active_per_tenant
  ON subscriptions (tenant_id) WHERE status IN ('trialing','active','past_due');

-- Bevroren dagrollup. Dit is de bron voor facturen, NIET de executions-tabel.
CREATE TABLE usage_daily (
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  day         date NOT NULL,
  metric      text NOT NULL CHECK (metric IN
                ('executions','webhook_events','connector_calls')),
  quantity    bigint NOT NULL DEFAULT 0,
  sealed_at   timestamptz,     -- gezet zodra de dag definitief is
  PRIMARY KEY (tenant_id, day, metric)
);

-- Idempotentie voor Stripe-webhooks. Stripe levert gegarandeerd dubbel.
CREATE TABLE billing_events (
  stripe_event_id  text PRIMARY KEY,
  type             text NOT NULL,
  tenant_id        uuid REFERENCES tenants(id) ON DELETE SET NULL,
  payload          jsonb NOT NULL,
  processed_at     timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now()
);
```

Vergeet niet: `plans` is platformbreed en heeft **géén** RLS-policy nodig; `subscriptions`, `usage_daily` en `billing_events` (met tenant) wel — voeg ze toe aan de `FOREACH`-lus in migratie 001's RLS-blok, anders zijn ze onbeschermd.

### De drie regels die metering betrouwbaar maken

**1. Factureer nooit rechtstreeks op `executions`.** Die tabel verandert: statussen worden bijgewerkt, records worden gekoppeld door `claimExecution`, en een databug kan een oude maand wijzigen. Rollup naar `usage_daily`, verzegel de dag met `sealed_at` na 48 uur, en factureer alleen op verzegelde dagen. Anders krijg je ooit de vraag "waarom is mijn factuur van maart veranderd" en heb je geen antwoord.

**2. Serverside sync is een voorwaarde, geen nice-to-have.** Zoals in 1.7 vastgesteld: `/api/executions/sync` draait alleen wanneer een klant het Executies-scherm opent. **Dat maakt je verbruikscijfers op dit moment onbruikbaar voor facturatie.** Bouw eerst een scheduler in het Control Plane die elke minuut per tenant synchroniseert, vóórdat je één euro op basis van executies factureert.

**3. Handhaving hoort bij de ingress, niet bij de rollup.** Een quotacontrole in `webhooks.ts` vóór het doorzetten naar n8n, met een teller in Redis (`INCR usage:{tenant}:{yyyymm}`) die elk uur tegen Postgres wordt afgestemd. Bij overschrijding: bij zachte limieten doorlaten en waarschuwen, bij harde limieten een 429 met een duidelijke boodschap en een mail. Nooit stilzwijgend weigeren — dan denkt de klant dat je platform stuk is.

## 3.4 Prijsmodel — concreet advies

**Structuur: instap + abonnement + verbruik.**

| | Basis | Groei | Schaal |
|---|---|---|---|
| Per maand | **€249** | **€649** | **€1.499** |
| Inbegrepen executies | 5.000 | 30.000 | 150.000 |
| Extra per 1.000 | €4 | €3 | €2 |
| Workflows | 3 | 15 | onbeperkt |
| Gebruikers | 2 | 10 | onbeperkt |
| Koppelingen | 2 | alle | alle |
| Auditlog-retentie | 3 mnd | 12 mnd | 24 mnd |
| Support | e-mail, 2 werkdagen | e-mail, 1 werkdag | SLA 4 uur, telefoon |
| 2FA verplicht instelbaar | — | ✓ | ✓ |

**Plus een eenmalige implementatiebijdrage van €1.500 tot €3.500**, afhankelijk van complexiteit.

Waarom die instapfee blijft, ook in een SaaS-model: hij filtert klanten die alleen willen rondkijken, dekt jouw handwerk zolang templates nog niet alles afdekken, en — dit is het belangrijkste — hij verankert de waarde. MKB'ers die niets vooraf betalen, gebruiken het platform niet. Wie €2.500 heeft betaald, zorgt dat het gaat werken.

**Vier onderbouwingen bij deze getallen:**

*Waarom niet goedkoper.* Onder de €200 per maand komt een MKB-klant je meer kosten aan support dan hij oplevert. Eén supportmail van vijftien minuten per maand is bij €99 al 10% van je omzet weg. Zapier begint bij ~$30 maar heeft nul menselijke support in dat segment — jij verkoopt juist dat je bereikbaar bent.

*Waarom executies de juiste meter zijn.* Het is de eenheid die het dichtst bij de waarde van de klant staat (elke executie is bespaard handwerk), hij is voor de klant begrijpelijk, en je meet hem al. Vermijd facturatie per "taak" of "node" — dat is precies waarom mensen bij n8n Cloud wegklikken.

*Waarom overage en geen harde stop op Basis en Groei.* Een harde stop midden in de maand betekent dat de facturen van je klant niet meer verwerkt worden. Dat kost je de klant. Doorlaten en achteraf factureren met een waarschuwing bij 80% is commercieel én operationeel beter.

*Je marginale kosten zijn bijna nul, je marginale kosten in tijd niet.* Een extra tenant kost je in infrastructuur letterlijk centen. Wat een tenant kost is jouw uren: onboarding, aanpassingen, support. **Meet dat.** Zet een simpel urenveld per tenant bij en bereken maandelijks je effectieve uurtarief per klant. Dat getal, niet je servercapaciteit, vertelt je of je prijsmodel klopt. Mijn verwachting: je ontdekt dat twee of drie klanten 60% van je tijd opeten — en dan weet je precies welk gesprek je moet voeren.

**Houd de bureau-diensten er expliciet naast.** Scan (€1.500), bouwpakketten (€3.500–€15.000) en workshops (€1.200) blijven losse regels. Bundel doorontwikkeling **niet** in het abonnement, want dan eet de klant die het hardst roept je marge op. Verkoop het als een strippenkaart: "vier uur doorontwikkeling per maand, €600, ongebruikte uren vervallen na een kwartaal."

## 3.5 Onboarding en time-to-value

**De eerlijke stand vandaag: time-to-value is niet in minuten te meten, maar in dagen van jouw arbeid.** Dat is het enige echt onhoudbare aan het huidige model.

### Het templatemechanisme — de belangrijkste feature op deze hele roadmap

```sql
CREATE TABLE workflow_templates (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug                   text NOT NULL UNIQUE,
  name                   text NOT NULL,
  description            text NOT NULL DEFAULT '',
  category               text NOT NULL,       -- 'boekhouding','ecommerce','crm'
  -- De n8n-workflowdefinitie met placeholders voor connectie-id's.
  definition             jsonb NOT NULL,
  required_providers     text[] NOT NULL DEFAULT '{}',   -- ['moneybird']
  default_minutes_saved  numeric(8,2) NOT NULL DEFAULT 0,
  published              boolean NOT NULL DEFAULT false,
  version                integer NOT NULL DEFAULT 1
);
```

En één endpoint, `POST /api/templates/:slug/deploy`, dat:

1. controleert of de tenant de vereiste koppelingen heeft (zo niet: stuur hem eerst naar de OAuth-flow);
2. de `definition` kopieert en elke `{{connectionId}}`-placeholder vervangt door de echte connectie-id van deze tenant;
3. de workflow via n8n's API aanmaakt;
4. hem activeert via `POST /rest/workflows/:id/activate` **met `versionId`** — let op: een `PATCH` met `active:true` geeft 200 terug en doet niets;
5. een `webhook_endpoint` aanmaakt met een nieuwe slug;
6. de workflow in `workflows` koppelt, inclusief `minutes_saved_per_run` uit het template;
7. de webhook-URL teruggeeft die de klant bij zijn leverancier moet registreren.

Dat is ongeveer een week werk, en het is de scheidslijn tussen "bureau" en "product". Elke workflow die je vanaf nu handmatig bouwt, sla je op als template — dan bouwt je bibliotheek zichzelf op terwijl je betaald wordt.

### De onboarding die je wilt

```
Registratie (bestaat)
  → E-mailverificatie (bouwen — vereist Postmark)
  → "Wat voor bedrijf bent u?" (3 klikken: branche, boekhouding, ~facturen/mnd)
  → OAuth naar boekhoudpakket (bestaat, 30 seconden)
  → Aanbevolen template (nieuw — gefilterd op de 3 antwoorden)
  → Eén klik uitrollen (nieuw)
  → "Stuur een testwebhook" met een kopieerbare curl (nieuw)
  → Eerste groene executie zichtbaar + berekende ROI (bestaat al!)
```

Doel: **onder de tien minuten, zonder mens.** Het laatste scherm is het belangrijkste — de ROI-rapportage die je al gebouwd hebt ("deze workflow bespaarde u vandaag 40 minuten, €50") is precies het aha-moment waar de meeste automatiseringstools op falen. Je hebt de moeilijkste helft al af.

### Nog drie dingen die conversie bepalen

**Een proefperiode zonder creditcard.** Veertien dagen, harde limiet 500 executies, alle features. MKB'ers geven hun kaartgegevens niet af voordat ze het zien werken. `subscriptions.status = 'trialing'` staat al in het schema hierboven.

**Een demo-omgeving met nepdata.** Zodat een prospect het dashboard, de executies en de ROI-rapportage kan zien zonder iets te koppelen. Dit verkoopt beter dan elke screenshot op je site.

**Onboarding-mails.** Dag 1: "je eerste workflow draait." Dag 3: "dit heb je al bespaard." Dag 7: "drie templates die passen bij jouw branche." Dag 12: "je proef eindigt over twee dagen — dit is je ROI tot nu toe." Die laatste mail, met een concreet euro-bedrag uit `/api/roi`, is je sterkste verkoopargument en hij schrijft zichzelf.

---

# Sectie 4 — Roadmap voor nieuwe MKB-connectoren

## 4.1 Eerst: hoe duur is een connector eigenlijk?

Dat is verrassend goed nieuws, en het komt door een goede architectuurkeuze. De OAuth2-laag is **declaratief** ([oauth2.ts:11](stroomlijn-platform/packages/connectors/src/oauth2.ts:11)):

```ts
export interface OAuth2ProviderDefinition {
  readonly id: string;
  readonly authorizationUrl: string;
  readonly tokenUrl: string;
  readonly rotatesRefreshToken: boolean;   // Exact roteert, Moneybird niet
  readonly fallbackExpiresInSeconds: number | null;
  ...
}
```

Er staat geen enkele `if (provider === 'moneybird')` in de flow-code. Een nieuwe OAuth2-provider toevoegen is dus:

1. Eén `OAuth2ProviderDefinition`-object in `packages/connectors/src/oauth2.ts`
2. Client-id/secret in `config.ts` en `.env.example`
3. Eén regel in de hardgecodeerde lijst op [manager.ts:102](stroomlijn-platform/apps/server/src/oauth/manager.ts:102) — *maak hier meteen een afgeleide van `OAUTH2_PROVIDERS`, dan vergeet je het nooit meer*
4. Eén regel in `PROVIDER_HOSTS` op [internal.ts:26](stroomlijn-platform/apps/server/src/routes/internal.ts:26)
5. Een `discoverAccount`-implementatie (administratie-id, divisienummer, shop-id)

Plus de eigenlijke connectorklasse, die volgens het patroon van `moneybird.ts` (399 regels) of `exactonline.ts` (302 regels) ongeveer 200–400 regels is, inclusief tests.

**Realistische inschatting: 3 tot 6 dagen per connector**, afhankelijk van de API-kwaliteit. Dat is snel. Twee zaken die het langer maken: providers die **PKCE** eisen (nu niet ondersteund — bouw dat één keer, generiek) en providers met SOAP of XML in plaats van JSON.

## 4.2 Het selectiecriterium: verkoop flows, geen connectoren

Een connector alleen verkoopt niets. Niemand koopt "een Picqer-koppeling". Men koopt "orders uit Picqer worden automatisch gefactureerd in Exact en de pakbon gaat naar Sendcloud".

Ik rangschik daarom op **complete flows**, en per flow tel ik drie dingen: hoeveel NL-MKB'ers het raakt, hoe goed de API is, en hoeveel executies het genereert (want dat is je verbruiksomzet).

## 4.3 Tier 1 — Boekhouding: bouw hier eerst, dit is je fundament

**1. e-Boekhouden.nl** ⭐ hoogste bereik
Het meest gebruikte boekhoudpakket in het NL micro-MKB en bij ZZP'ers. Enorme installed base, en precies het segment dat nog niets geautomatiseerd heeft. REST API beschikbaar (de oude SOAP-koppeling wordt uitgefaseerd — bouw op REST).
*Flow:* `Bankmutatie → automatisch boekingsvoorstel met btw-categorie → goedkeuring in Stroomlijn → geboekt`.
*Waarom essentieel:* dit is het grootste aantal potentiële klanten per bestede ontwikkeldag. Het is ook de klantgroep met de laagste bereidheid om €649 te betalen — dus dit is je **Basis**-tier-motor, op volume.

**2. SnelStart** ⭐ beste verhouding markt/inspanning
Zeer grote NL-MKB-installatiebasis, met name in handel en bouw. Nette REST Web API met OAuth2.
*Flow:* `Verkooporder → factuur in SnelStart → betaling via Mollie → automatische afletterin`g.
*Waarom essentieel:* SnelStart-klanten zijn groter dan e-Boekhouden-klanten en hebben echte volumes. Dit is je **Groei**-tier.

**3. Twinfield (Wolters Kluwer)** ⭐⭐ hoogste strategische hefboom
Dit is niet het pakket van de ondernemer, maar van zijn **accountant**. Dat is precies waarom het bovenaan hoort.
*Flow:* `Inkoopfactuur uit e-mail → OCR → boekingsvoorstel → goedkeuring door klant → Twinfield`.
*Waarom essentieel:* Eén accountantskantoor met dertig MKB-klanten is dertig klanten in één verkoopgesprek. **Accountants zijn je goedkoopste distributiekanaal en Twinfield is de sleutel.** Als ik één connector zou mogen kiezen om je bedrijf te laten kantelen van "klanten werven" naar "klanten krijgen", is het deze. Reken op een langere bouwtijd (de API is XML/SOAP-achtig en de documentatie is taai) — het is de investering waard.

**4. AFAS Profit** — bouwen op aanvraag, niet speculatief
Groter MKB en midmarket, GetConnectors/UpdateConnectors, degelijke API. Hoge dealwaarde (deze klanten passen in **Schaal**), maar lange verkoopcycli en veel maatwerk per implementatie.
*Advies:* bouw dit pas wanneer je een concrete AFAS-lead hebt die de bouw mede financiert via een implementatiebijdrage. Niet vooruit bouwen.

## 4.4 Tier 2 — E-commerce en logistiek: hier zit je verbruiksomzet

Dit segment genereert per klant tien tot honderd keer meer executies dan een boekhoudkoppeling. Dat is direct relevant voor je verbruiksmodel uit sectie 3.

**5. Bol.com Retailer API** ⭐⭐ grootste volume per klant
Tienduizenden NL-verkopers, uitstekend gedocumenteerde REST API met OAuth2 client credentials, en verkopers die aantoonbaar bereid zijn te betalen voor tooling.
*Flow:* `Bol-order → factuur in Moneybird → pakbon → Sendcloud-label → track&trace naar klant`.
*Waarom essentieel:* dit is de flow die zichzelf verkoopt. Een bol-verkoper met 50 orders per dag doet 1.500 orders per maand × ~4 stappen = 6.000 executies. Die zit meteen in **Groei** met overage. Dit is de hoogste omzet per klant in je hele portfolio.

**6. Sendcloud** — bouw samen met #5
De feitelijke verzendlaag van Nederland. Goede API, webhooks voor statusupdates.
*Flow:* koppelt aan elke e-commerceflow. Los verkoopt hij niets; samen met bol.com of Shopify is hij onmisbaar.

**7. Picqer** ⭐ kleine markt, ideale klanten
NL-WMS met een uitstekende, goed gedocumenteerde API en echte webhooks. De markt is kleiner, maar Picqer-gebruikers zijn per definitie bedrijven met voorraad, volume en groeipijn — precies je **Schaal**-profiel.
*Flow:* `Picqer-order verzonden → factuur in Exact → voorraadmutatie → Slack-melding bij lage voorraad`.

**8. Shopify** — bouwen, maar wees eerlijk over je positie
Grote markt, prima API. Maar: iedereen integreert Shopify, en de Shopify App Store zit vol met concurrenten.
*Jouw differentiatie is specifiek:* Shopify → **Nederlandse** boekhouding met correcte btw-behandeling, inclusief OSS/ICP voor EU-verkopen. Dat doen de internationale apps slecht. Verkoop het zo, niet als "wij koppelen Shopify".

**9. Mollie (uitbreiden)** — bestaat al, maak hem af
De connector is er. Breid uit naar volledige afletterin: `Betaling → matchen op factuurnummer → afgeboekt in Moneybird/Exact → uitzondering naar goedkeuring als er geen match is`. Die laatste stap, de uitzonderingsafhandeling via je goedkeuringssysteem, is precies wat concurrenten niet hebben.

## 4.5 Tier 3 — CRM en projectmanagement: de urenadministratie-pijn

**10. Teamleader Focus** ⭐
Groot in NL en BE bij MKB-dienstverleners. OAuth2, moderne API.
*Flow:* `Deal gewonnen → project aangemaakt → factuurregels naar Exact → betaling teruggekoppeld naar de deal`.

**11. Simplicate** ⭐ jouw voorbeeld, en het is een goede
NL-professionalservices (bureaus, ingenieurs, adviseurs). De pijn is scherp en herkenbaar: uren registreren in Simplicate, dan handmatig overtypen in het boekhoudpakket.
*Flow:* `Simplicate → Exact Online facturatiesync`. Precies zoals je zelf noemde: uren en projectkosten worden aan het eind van de maand automatisch factuurregels, met een goedkeuringsstap voor de projectleider vóór verzending.
*Waarom essentieel:* dit is een maandelijks terugkerende, gehate handeling van vaak twee tot vier uur. De ROI is direct te berekenen en dat maakt je ROI-scherm meteen overtuigend.

**12. Gripp** — zelfde markt als Simplicate, NL-bureaus. Bouw als tweede in deze categorie, deelt veel structuur met #11.

**13. HubSpot** — bouwen op aanvraag
Uitstekende API, maar de NL-MKB-penetratie is lager dan het internationale beeld suggereert. Bouw wanneer een lead erom vraagt; de bouwtijd is kort omdat de API zo goed is.

## 4.6 Tier 4 — HR en salaris: hoogste plakkracht, hoogste risico

**14. Nmbrs** en **15. Loket.nl**
Beide breed gebruikt in NL, redelijke API's.
*Flow:* `Nieuwe medewerker in Nmbrs → account in Microsoft 365 → onboardingchecklist → toegang tot systemen`.
*Waarom aantrekkelijk:* salarisadministratie is de meest plakkerige koppeling die er is. Een klant die dit heeft ingericht, vertrekt niet.
*Waarom voorzichtig:* je verwerkt dan **bijzondere persoonsgegevens** (BSN, salaris, mogelijk verzuim). Dat vraagt aantoonbaar een DPIA, strengere bewaartermijnen, versleuteling op veldniveau, en waarschijnlijk verplichte 2FA voor die tenants. **Bouw deze categorie pas nadat sectie 2.6 (compliance) en 2FA staan.** Niet eerder — het risico is niet in verhouding tot de omzet als er iets misgaat.

## 4.7 De strategische wildcard: Peppol / e-facturatie

Dit staat niet in je lijst en het is mogelijk het waardevolste dat je in 2027 kunt bouwen.

Onder de EU-richtlijn **ViDA** (VAT in the Digital Age) wordt gestructureerde e-facturatie voor grensoverschrijdende B2B-transacties verplicht, met een ingroeipad richting eind jaren twintig. Nederland bereidt zich hierop voor via het Peppol-netwerk; overheidsopdrachten eisen het al.

Dat betekent: **elk MKB-bedrijf in Nederland moet binnen enkele jaren e-facturen kunnen versturen en ontvangen.** De meeste weten dat nog niet. Wie dan een werkende, betaalbare Peppol-koppeling aanbiedt die integreert met hun bestaande boekhouding, heeft een verplichte aankoop in handen in plaats van een optionele.

*Flow:* `Factuur in Moneybird/Exact → UBL-conversie → Peppol Access Point → afgeleverd, met statusterugkoppeling`.
*Advies:* verken dit in Q1 2027, bouw het in 2027. Je hoeft geen eigen Access Point te worden — koppelen aan een bestaande NL-provider volstaat en is veel sneller. Zet het nu al op je site als "voorbereid op e-facturatie" om leads te vangen.

## 4.8 Voorgestelde bouwvolgorde

Elke release is een **verkoopbare uitkomst**, geen technische mijlpaal:

| Kwartaal | Bouwen | Verkoopbare belofte |
|---|---|---|
| **Nu (blokkerend)** | Templatemechanisme + serverside sync | *"Live binnen een dag in plaats van een week"* |
| **Q4 2026** | Bol.com + Sendcloud | *"Van bol-order tot verstuurde factuur, zonder handwerk"* |
| **Q4 2026** | e-Boekhouden.nl | *"Uw bankmutaties boeken zichzelf"* |
| **Q1 2027** | Simplicate + Teamleader | *"Uren worden facturen, elke maand, vanzelf"* |
| **Q1 2027** | SnelStart | Breedte in de boekhoudmarkt |
| **Q2 2027** | Twinfield | **Accountantskanaal openen — hoogste hefboom** |
| **Q2 2027** | Picqer of Shopify | Volgt de eerste klant die erom vraagt |
| **Q3 2027** | Peppol-verkenning | Regelgeving als rugwind |
| **Op aanvraag** | AFAS, Nmbrs, Loket, HubSpot | Alleen met een betalende lead |

Bouw nooit speculatief een connector waar geen concrete prospect voor is. De uitzondering is Twinfield: dat is een kanaalinvestering, geen klantinvestering, en daar mag je wel vooruit op bouwen.

---

# Samenvatting: de drie dingen die er werkelijk toe doen

Als je van dit hele rapport maar drie dingen meeneemt:

**1. Zet de code vandaag onder versiebeheer.** Alles wat je hebt gebouwd staat op één schijf zonder geschiedenis en zonder kopie. Dat is een risico van een andere orde dan elk feature-gat in dit document. Eén uur werk.

**2. Bouw het templatemechanisme, want dat is je plafond.** Niet 2FA, niet Stripe, niet de volgende connector. Zolang elke klant jouw handwerk in n8n vereist, is de bovengrens van je bedrijf het aantal workflows dat jij per week kunt bouwen — ongeacht hoe goed de rest is. Eén week werk, en het maakt zelfs het bureau-model direct winstgevender.

**3. Kies bewust tussen bureau en SaaS, en zeg het hardop.** Je site verkoopt een bureau (€1.500–€15.000 projecten), je code is een SaaS. Beide zijn goede bedrijven; de tussenvorm zonder keuze is het slechtste van twee. Mijn advies is de ladder uit 3.1: bureau-inkomsten nu, elke handmatig gebouwde workflow wordt een template, en na tien tot vijftien klanten heb je een productbibliotheek die je klanten hebben betaald.

De onderliggende code is beter dan die van de meeste startups die al drie jaar draaien — de multi-tenancy, de tokenkluis en de webhookafhandeling zijn werk waar je op kunt bouwen. Wat ontbreekt is bijna nergens moeilijk. Het is alleen veel, en het moet in de juiste volgorde.
