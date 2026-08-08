# Migratierapport — Stroomlijn Platform

**Datum:** 5 augustus 2026, bijgewerkt 6 augustus 2026 (oplevering)
**Uitgangspunt:** monorepo met een eigen prototype-engine (7 nodes) *en* een
volledige n8n-installatie, zonder authenticatie, zonder tenant-scheiding en met
`cors({ origin: true })`.
**Resultaat:** één executiemotor (n8n, afgeschermd), één klantgezicht (het
Stroomlijn Control Plane), tenant-isolatie afgedwongen door PostgreSQL, en
productieklare connectoren voor het Nederlandse MKB.

**Status:** 235 tests groen, typecheck schoon over alle workspaces, end-to-end
geverifieerd tegen de draaiende motor. Het platform start met één commando
(`npm run dev:start`), klanten kunnen zichzelf registreren, en het dashboard is
volledig interactief.

## Beginnen

```bash
npm run dev:start
```

Dat is alles. Het script controleert de configuratie, start PostgreSQL, Redis en
de motor, draait de migraties, verifieert Row Level Security, start het Control
Plane en het dashboard, wacht tot `/api/health/deep` groen is en opent de
browser op `http://localhost:3000`. Nog geen account? Klik op **Maak er een aan**
— zie §3.6.

---

## 1. Waarom deze architectuur

n8n staat onder de **Sustainable Use License**. Die staat intern gebruik toe,
maar niet het doorverkopen of embedden van n8n als (deel van) een product. Er
zijn dan twee routes: een commerciële embed-licentie kopen, of n8n behandelen
als een interne uitvoerder.

Gekozen is de tweede route, en dan wel *volledig*:

- n8n luistert uitsluitend op `127.0.0.1` en is nergens publiek gerouteerd.
- Klanten hebben geen n8n-account en zien de editor nooit.
- Alles wat een klant ziet — status, logs, goedkeuringen, ROI, koppelingen —
  komt uit onze eigen database en API.
- Ook technisch verkeer loopt niet langs n8n heen: webhooks komen binnen op het
  Control Plane, en uitgaande calls van workflows lopen via onze proxy.

Daarmee is n8n functioneel gelijk aan PostgreSQL of Redis: infrastructuur die
wij intern gebruiken om ons eigen product te leveren. De 1.000+ nodes en de
volledige workflow-mogelijkheden blijven beschikbaar voor het Stroomlijn-team.

---

## 2. Architectuur

```
                        internet
                            │
                   ┌────────┴────────┐
                   │  reverse proxy  │  TLS, alleen :443
                   └────────┬────────┘
                            │
        ┌───────────────────┴───────────────────┐
        │      Stroomlijn Control Plane         │   Fastify, :4000
        │                                       │
        │  /api/auth/*        JWT + API-keys    │
        │  /api/workflows     projectie van n8n │
        │  /api/executions    status + ROI      │
        │  /api/approvals     human-in-the-loop │
        │  /api/oauth/*       OAuth2-beheer     │
        │  /api/webhooks/:slug  HMAC + 202      │
        │  /internal/*        alleen voor n8n   │
        └───────┬───────────────────────┬───────┘
                │                       │
     ┌──────────┴─────────┐   ┌─────────┴──────────────────────┐
     │ PostgreSQL         │   │  n8n — Managed Execution Motor │
     │ stroomlijn_control │   │  main :5678  (REST API)        │
     │ Row Level Security │   │  webhook :5688-5689            │
     └────────────────────┘   │  workers × N (queue mode)      │
                              └───────┬───────────────┬────────┘
                                      │               │
                              ┌───────┴──────┐  ┌─────┴─────┐
                              │ PostgreSQL   │  │  Redis    │
                              │ stroomlijn_n8n│  │  BullMQ   │
                              └──────────────┘  └───────────┘
```

Twee gescheiden databases op hetzelfde cluster: `stroomlijn_n8n` is van de
motor, `stroomlijn_control` is van ons. Het Control Plane leest nooit in n8n's
tabellen — alleen via diens REST API.

### Mapindeling

| Pad | Inhoud |
|---|---|
| `apps/server` | Control Plane: config, database, security, n8n-cliënt, OAuth2, routes |
| `apps/web` | Dashboard (React): overzicht, workflows, executies, goedkeuringen, koppelingen, systeemstatus |
| `packages/connectors` | Moneybird, Exact Online, Mollie, KVK, VIES + gedeelde HTTP-kern |
| `infra/db/migrations` | SQL-migraties inclusief RLS-policies |
| `infra/n8n` | Configuratie en beheerscripts van de motor |
| `scripts` | Platformorkestratie: starten, stoppen, `.env`-controle, n8n-sleutel |
| `vendor/n8n` | Versie-gepinde broncode (tag `n8n@2.33.4`) |

### Belangrijkste bestanden

| Bestand | Verantwoordelijkheid |
|---|---|
| `apps/server/src/db/pool.ts` | Twee pools; `withTenant()` zet `app.tenant_id` transaction-local |
| `apps/server/src/security/vault.ts` | AES-256-GCM met tenant-gebonden context |
| `apps/server/src/oauth/manager.ts` | Autorisatie, verversen, rotatie, foutregistratie |
| `apps/server/src/routes/webhooks.ts` | Handtekening, idempotentie, 202, doorzetten |
| `apps/server/src/routes/internal.ts` | Token-injectie op uitgaande calls |
| `apps/server/src/routes/connectors.ts` | Koppelingenoverzicht en echte verbindingstest per connector |
| `apps/server/src/health.ts` | Database, RLS, motor en Redis als vier losse oordelen |
| `scripts/start-platform.mjs` | Orkestratie van de hele stack, met health-gate |
| `scripts/lib/env-doctor.mjs` | `.env` controleren en dev-fallbacks genereren |
| `infra/db/migrations/001_control_plane.sql` | Schema + RLS-policies |

---

## 3. Wat er per fase is gedaan

### Fase 1 — Opschonen

- `packages/engine` volledig verwijderd (Pratt-parser, topologische sortering,
  ExecutionContext, runner, registry met 7 nodes, 29 tests).
- `apps/server/src/{codeExecutor,runtime,seed,store}.ts` verwijderd; de
  JSON-bestandsopslag in `apps/server/data/` is vervangen door PostgreSQL.
- `apps/web` is van workflow-editor omgebouwd tot klantdashboard. De editor was
  volledig op de eigen engine gebouwd en past bovendien niet in de gekozen
  architectuur: workflows worden door Stroomlijn ingericht, niet door de klant.
- Root-scripts herschreven: één `vitest`-configuratie over de hele monorepo.

**Gevolg voor de scope:** het verwijderen van de engine hield automatisch in dat
de editor-UI verdween. Dat stond niet met zoveel woorden in de opdracht, maar
volgt onvermijdelijk uit "verwijder alle references" plus het uitgangspunt dat
de klant alleen het Control Plane ziet.

### Fase 2 — Control Plane en multi-tenancy

Het schema kent 14 tabellen; alles met klantgegevens draagt een `tenant_id`.

**Het isolatiemodel bestaat uit drie sloten:**

1. **Row Level Security op elke tabel.** De policy vergelijkt `tenant_id` met
   `current_setting('app.tenant_id')`. Staat die niet, dan is de expressie NULL —
   dus niet waar — en levert een query nul rijen op in plaats van alles.
2. **Een aparte applicatierol.** De applicatie verbindt als `stroomlijn_cp`.
   Die rol bezit de tabellen niet en kan RLS dus niet omzeilen. De eigenaar
   `stroomlijn` draait alleen migraties en twee bewust tenant-overstijgende
   queries: e-mailadres → tenant bij inloggen, en het aanmaken van een tenant.
3. **Een startcontrole.** `assertRowLevelSecurity()` weigert te starten wanneer
   de applicatierol superuser is, `BYPASSRLS` heeft, eigenaar van de tabellen is,
   of wanneer RLS ergens uitstaat. Een verkeerd geconfigureerde deploy valt
   daarmee om bij het opstarten in plaats van bij het eerste datalek.

De tenant-context wordt gezet met `set_config('app.tenant_id', $1, true)` in
dezelfde transactie. Het `true` betekent transaction-local: bij commit of
rollback verdwijnt de context, zodat een hergebruikte poolverbinding nooit met
de context van een vorige klant verdergaat. `SET LOCAL` accepteert geen
parameters; `set_config()` wel — dat is hier het verschil tussen een veilige en
een injecteerbare query.

### Fase 3 — Security, authenticatie en webhooks

**Authenticatie.** Twee soorten afzenders, allebei hard aan een tenant gebonden:

- Gebruikers met een kortlevend JWT (HS256, standaard 15 minuten). De tenant zit
  in de claim `tid` en wordt door de handtekening beschermd; hij komt nooit uit
  een header of query. Bij elke aanvraag wordt ook de sessie gecontroleerd, dus
  uitloggen werkt onmiddellijk.
- API-sleutels `slk_<prefix>_<geheim>` voor machine-tot-machine. Het
  niet-geheime voorvoegsel is de opzoeksleutel; de rest wordt constant-time
  vergeleken. Rechten worden per sleutel toegekend.

Refresh-tokens zijn ondoorzichtig, liggen gehasht in de database en **roteren
bij elk gebruik**. Wordt een al ingeleverde refresh-token opnieuw aangeboden,
dan is hij gestolen — op dat moment gaan álle sessies van die gebruiker eruit
(OAuth 2.1-aanbeveling voor refresh-token-hergebruik).

Wachtwoorden: scrypt met N=2^17, parameters ín de hash zodat ze later verhoogd
kunnen worden zonder bestaande wachtwoorden ongeldig te maken. Na 8 mislukte
pogingen gaat het account 15 minuten op slot; `/api/auth/login` is bovendien
per IP gelimiteerd.

**CORS.** `cors({ origin: true })` is vervangen door een expliciete allowlist uit
`STROOMLIJN_CORS_ORIGINS`. `loadConfig` weigert een `*` en weigert origins met
een pad, query of fragment. Verzoeken zonder `Origin`-header (server-naar-server,
webhooks) worden doorgelaten — dat zijn geen browserverzoeken en vallen buiten
het CORS-model.

**Webhooks.** De ingress werkt in deze volgorde:

1. Endpoint opzoeken op een ondoorzichtige slug; die slug bepaalt de tenant.
2. Handtekening controleren over de **ruwe bytes**.
3. Dubbele levering afvangen op de idempotency-key.
4. Executie én gebeurtenis **direct wegschrijven**.
5. `202 Accepted` terugsturen.
6. Pas dáárna doorzetten naar n8n, met alle headers en de originele bytes.

Stap 4 vóór stap 5 is het punt waar het om draait: mislukt het doorzetten, dan
is de ontvangst nog steeds vastgelegd en zichtbaar in het dashboard. Een
verloren webhook wordt daarmee een zichtbaar probleem in plaats van stilte.

De ruwe bytes zijn essentieel. `JSON.parse` gevolgd door `JSON.stringify` levert
semantisch dezelfde data op maar andere bytes — andere spaties, andere
sleutelvolgorde, andere unicode-escaping — en dus een andere HMAC. De
content-type-parsers bewaren daarom altijd het originele buffer op de request,
náást de geparste vorm die de gewone API-routes gebruiken.

Ondersteunde handtekeningschema's:

| Bron | Schema | Header |
|---|---|---|
| Mollie | HMAC-SHA256 over de body, hex met voorvoegsel | `X-Mollie-Signature: sha256=…` |
| Stripe | HMAC-SHA256 over `"<t>.<body>"`, met replay-venster | `Stripe-Signature: t=…,v1=…` |
| Moneybird | Gedeeld token in de payload | `webhook_token` in de body |

### Fase 4 — OAuth2 en de kluis

**Opslag.** AES-256-GCM met een verse 12-byte IV per geheim en de 16-byte
auth-tag meegeslagen. Formaat: `base64(iv).base64(tag).base64(ciphertext)`.

Daarbovenop wordt *additional authenticated data* meegetekend: tenant-id, doel
en referentie. Die data zit niet in de doos, maar de tag hangt er wel van af.
Een gekopieerde doos uit de rij van een andere tenant is daardoor niet te
ontsleutelen — de tag klopt dan niet. Dit is getest.

**Verversen.** De koppeling wordt met `SELECT … FOR UPDATE` vergrendeld, zodat
tien gelijktijdige calls één refresh doen en niet tien. Bij Exact Online zou dat
laatste fataal zijn: daar maakt elke refresh de vorige refresh-token ongeldig.
Providers die roteren worden expliciet als zodanig gemarkeerd, en levert zo'n
provider géén nieuwe refresh-token, dan is dat een harde fout.

Een mislukte refresh wordt in een **aparte transactie** vastgelegd. De eerste
transactie wordt immers teruggedraaid door de fout die we gooien; zonder die
scheiding zou de status "verlopen" mee teruggerold worden en zou de klant nooit
te horen krijgen dat hij opnieuw moet autoriseren.

**Token-injectie.** Klanttokens komen n8n niet binnen. De motor krijgt één
statische servicesleutel (`httpHeaderAuth` met `X-Stroomlijn-Internal-Token`)
en roept daarmee `/internal/connectors/{koppeling}/…` aan. Het Control Plane
haalt daar een vers access token bij, ververst zo nodig, en zet het pas op het
laatste moment op de uitgaande call.

Dat levert drie dingen op die de gebruikelijke aanpak (credentials in n8n
zetten) niet geeft:

- intrekken of roteren werkt onmiddellijk, zonder één workflow aan te raken;
- n8n's Public API kent geen `PATCH` op credentials, dus verversen zou daar
  neerkomen op verwijderen-en-opnieuw-aanmaken — met verbroken verwijzingen tot
  gevolg;
- bij een inbraak op de motor liggen er geen klanttokens.

### Fase 5 — Connectoren

Gedeelde HTTP-kern (`packages/connectors/src/http.ts`) met:

- exponentiële backoff met full jitter, en respect voor `Retry-After`
  (zowel het aantal seconden als de HTTP-datum-variant);
- retry op 408, 425, 429 en 5xx, plus herstelbare netwerkfouten; nooit op 4xx;
- `Idempotency-Key` op muterende requests;
- één plek waar een 401 precies één keer een token-refresh en herhaling uitlokt;
- een throttle-poort voor API's met een harde rate-limit.

| Connector | Wat er is gebouwd |
|---|---|
| **Moneybird** | OAuth2, administratie-scoping, contacten, verkoopfacturen (incl. versturen), webhookbeheer, payload-parser en `Idempotency-Key`-extractie |
| **Exact Online** | OAuth2 met roterende refresh-token, divisie-scoping in elk pad, `forDivision()`, generieke OData-query met `__next`-paginering en begrenzing, minuut-throttle die de rate-limit-headers leest |
| **Mollie** | Betaallinks, betalingen, bedragvalidatie (exact twee decimalen), beide webhook-vormen, HMAC-verificatie |
| **KVK / VIES** | Zoeken-API v2, basisprofielen, vestigingen; VIES REST met bewijsnummer en het onderscheid tussen "ongeldig" en "onbekend" |

**Idempotentie.** Een `Idempotency-Key`-header helpt alleen als de leverancier
hem honoreert. Mollie doet dat; Moneybird en Exact Online documenteren het niet.
Daarom onthoudt het platform zélf welk resultaat bij welke sleutel hoorde, in
`connector_idempotency` — per tenant afgeschermd. Een retry van dezelfde
logische opdracht levert dan het eerdere resultaat terug in plaats van een
tweede factuur. Dat is getest: de tweede aanroep doet nul HTTP-requests.

**"Onbekend" is geen "ongeldig".** VIES is een federatie van nationale systemen.
Ligt een lidstaat plat, dan komt er `MS_UNAVAILABLE` terug, geen negatief
antwoord. Dat wordt een herhaalbare fout, geen "btw-nummer ongeldig" — het
verschil tussen een klant terecht en ten onrechte afwijzen.

### Fase 6 — Oplevering: opstarten, registreren, bedienen

Tot hier was het platform compleet maar niet *bruikbaar* zonder handleiding: de
stack moest in vier terminals met de hand aan, en er was geen enkele manier om
als nieuwe klant binnen te komen. Deze fase sluit dat gat.

**Eén commando (`npm run dev:start`).** `scripts/start-platform.mjs` orkestreert
de hele keten en wacht bij elke stap op een controleerbaar signaal — een poort
die luistert, een exitcode, een health-check die 200 geeft — nooit op een vaste
`sleep`. De volgorde is dwingend: n8n draait bij de eerste start ~124 migraties
en zijn workers mogen daar niet doorheen; het Control Plane weigert te luisteren
zolang RLS niet aantoonbaar geldt; en het dashboard heeft weinig te tonen zonder
API. Op Windows delegeert het script naar het bestaande `start-stack.ps1` — dat
script kent de valkuilen (unieke broker-poort per n8n-proces, `pg_ctl` zonder
geërfde handles, de cygwin-Redis) en die kennis hoort niet gedupliceerd te
worden. Op andere platforms valt het terug op `docker compose`.

**`.env`-controle met dev-fallbacks.** `scripts/lib/env-doctor.mjs` draait vóór
er iets start. Ontbreekt de master key, het JWT-geheim of het interne token, dan
genereert hij een échte willekeurige waarde van 32 bytes — geen `changeme` — en
zegt precies wat hij deed. Databank-URL's leidt hij af uit `infra/n8n/.env`, en
de origin van het dashboard voegt hij toe aan de CORS-allowlist. In productie
(`NODE_ENV=production`) genereert hij niets: daar hoort een ontbrekend geheim een
harde fout te zijn, niet iets dat een script stilletjes oplost met een waarde die
niemand kent.

**Registratie (`POST /api/auth/register`, `/register`).** Bedrijfsnaam, e-mail en
wachtwoord maken in één handeling een tenant én de eigenaar aan, waarna de
gebruiker meteen is ingelogd. Dit is — naast de e-mail→tenant-vertaling bij
inloggen — de enige plek die bewust buiten de tenant-context werkt; die context
bestaat op dat moment nog niet. De slug komt uit de bedrijfsnaam
(`Café 't Hoekje & Zn.` → `cafe-t-hoekje-zn`) en telt door bij een botsing, want
twee bedrijven mogen best dezelfde naam hebben.

**Sessie die een herlaadbeurt overleeft.** Het verversen van tokens onderscheidt
nu drie uitkomsten: *vernieuwd*, *afgewezen* en *offline*. Dat verschil is het
hele punt — bij een afwijzing hoort de gebruiker terug naar het inlogscherm, bij
een server die even weg is absoluut niet. `restoreSession()` probeert het bij een
offline server zes keer over ruim tien seconden, zodat een dashboard dat eerder
opkomt dan de API niemand uitlogt.

Lukt het dan nóg niet, dan verschijnt er geen inlogscherm maar een expliciet
"even niet bereikbaar" met een knop *Opnieuw proberen* — en een doorstapje naar
de systeemstatus, die ongeauthenticeerd draait en dus juist dán antwoord geeft.
De refresh-token blijft staan. Dit is tijdens de oplevering echt voorgekomen (de
API lag om een andere reden plat, zie §4 punt 10) en de sessie kwam er zonder
opnieuw inloggen doorheen.

**Adresbalk-navigatie zonder routerbibliotheek.** Zeven schermen, geen geneste
routes; een volwaardige router zou hier meer wegen dan hij oplevert. Wat wél
nodig was: `/register` als deelbaar adres, een werkende terugknop, en een
herlaadbeurt op "Executies" die op Executies uitkomt.

**Interactief dashboard.** Workflows hebben een echte schakelaar die de motor
aanstuurt (optimistisch, met terugval zodra n8n nee zegt); executies hebben een
live monitor met auto-sync die vanzelf stopt zodra er niets meer loopt — blijven
pollen naar onveranderlijke gegevens belast de motor voor niets. Goedkeuringen
maken onderscheid tussen "de beslissing staat vast" en "de workflow loopt door",
want dat tweede kan los mislukken. Toast-meldingen verschijnen bij de handeling
in plaats van bovenaan de pagina, waar een knop onderin een tabel ze niet zou
bereiken.

**Connectorentegels met een échte test.** `GET /api/connectors` vertaalt drie
verschillende koppelmechanismen (OAuth2, klantsleutel, platformabonnement) naar
één antwoordvorm. `POST /api/connectors/:id/test` doet per connector één
onschuldige leescall naar de leverancier — nooit iets dat een factuur of betaling
achterlaat. Een test die alleen kijkt of er een sleutel is opgeslagen zegt niets:
een ingetrokken sleutel ziet er in de database precies zo uit als een geldige.
Het onderscheid tussen "de test is gedaan en de uitkomst is negatief" (200 met
`ok: false`) en "er valt nog niets te testen" (409) is bewust.

**Systeemstatus (`/systeem`).** Vier losse oordelen — PostgreSQL, tenant-isolatie,
motor, Redis — elk met reactietijd en, bij een storing, de melding van het
onderdeel zelf plus wat eraan te doen valt. De check draait ongeauthenticeerd,
zodat hij ook antwoord geeft als de database eruit ligt en niemand meer kan
inloggen. Redis wordt met een rauwe RESP-ping gecontroleerd; het Control Plane
praat verder nergens met Redis en daar een clientbibliotheek voor binnenhalen is
niet in verhouding tot vier bytes verkeer.

---

## 4. Fouten die tijdens het bouwen zijn gevonden

Vijf bugs zijn door de tests en de end-to-end-controle aan het licht gekomen. Ze
staan hier omdat ze illustreren waar dit soort systemen stukgaan:

1. **API-sleutels braken willekeurig.** `parseApiKey` splitste op `_`, maar het
   geheime deel is base64url — en dat alfabet bevat zelf underscores. Ongeveer
   de helft van alle sleutels werd daardoor verminkt. Nu een regex.
2. **De throttle kon oneindig doorlopen.** De "wacht en kijk opnieuw"-lus ging
   ervan uit dat de klok meebeweegt met de sleep. Nu wordt het slot in één stap
   op een toekomstig tijdstip gereserveerd.
3. **Een mislukte OAuth-refresh werd nooit onthouden.** De statusupdate stond in
   dezelfde transactie als de fout die hem terugdraaide. Nu een eigen transactie.
4. **De connector-proxy en de verrijkingsroutes gebruikten de globale `fetch`.**
   Daardoor gingen ze buiten de geconfigureerde uitgang om — en ging een test
   werkelijk het internet op. Alle uitgaand verkeer loopt nu via één
   injecteerbare `fetch` in `Services`.
5. **Het dashboard kon zichzelf uitloggen bij het openen.** Het netwerklog liet
   twee gelijktijdige `POST /api/auth/refresh` zien met dezelfde token. Precies
   dát herkent de server als tokendiefstal, waarna álle sessies eruit gaan. Het
   verversen is nu single-flight: wie tijdens een lopende refresh aanklopt,
   wacht op dezelfde belofte. Dit was met alleen de servertests niet zichtbaar.

Daarnaast bleek bij de end-to-end-controle dat executies nooit van `queued` naar
`success` gingen: bij een webhook antwoordt n8n met `202` en meldt daarbij geen
executie-id. De koppeling wordt nu achteraf gelegd — per workflow krijgt de
oudste ongekoppelde executie de oudste ongeclaimde executie uit de motor, met
de looptijd uit n8n's eigen tijdstempels.

### Gevonden bij de oplevering (6 augustus)

Acht bugs kwamen pas boven water door het platform daadwerkelijk vanaf nul te
starten en elke knop in te drukken. Zes ervan waren met unittests alleen niet
te vinden:

6. **VIES gaf nooit beschikbaarheid terug.** `status()` las
   `body['vow'] ?? body['countries']`. Maar `vow` bestáát — het is een los
   vlaggetje `{"available": true}` over de webdienst, geen lijst. De `??`-fallback
   sloeg dus nooit aan en elke aanroep eindigde in een parseerfout. Nu leest hij
   `countries`; twee tests dekken beide vormen af.
7. **KVK liet elke onbekende bedrijfsnaam struikelen.** De Zoeken-API antwoordt
   met **404** en code `IPD5200` wanneer niets aan de criteria voldoet. Dat is
   geen fout maar een uitkomst — juist bij een intake wil je weten dát een naam
   niet in het register staat. `zoeken()` accepteert 404 nu expliciet en geeft
   een lege lijst; een 401 blijft gewoon een fout.
8. **De motorstack claimde rol en database aan te maken terwijl dat mislukte.**
   PostgreSQL opent zijn poort vóórdat de crash-recovery klaar is; `psql` kreeg
   dan `FATAL: the database system is starting up`. Omdat een mislukte `SELECT`
   een lege string oplevert, concludeerde het script dat rol en database niet
   bestonden — en de daaropvolgende `CREATE` verdween in `Out-Null`. Op een verse
   machine zou n8n daarna zonder database opstarten. `start-stack.ps1` wacht nu
   op `pg_isready` en laat een mislukte query hard falen.
9. **Het opstartscript hing eeuwig na het starten van de motor.** Het wachtte op
   het `close`-event van het PowerShell-proces, en `close` komt pas als álle
   stdio-pipes dicht zijn. Redis en de postmaster erven die pipes en houden ze
   open zolang ze draaien — het script was allang klaar, het event kwam nooit.
   Nu wordt op `exit` gewacht.
10. **Het Control Plane kwam na een hot reload niet meer terug.** Het verse
    proces stierf op `EADDRINUSE` en kwam niet terug, want het bestand was niet
    nóg een keer gewijzigd. De achterliggende oorzaak zat dieper dan een race:
    Fastify's `close()` wacht standaard tot élke socket vanzelf sluit, en de
    dev-proxy houdt zijn keep-alive-verbindingen juist bewust open. Het oude
    proces bleef daardoor sekondenlang op de poort zitten. Nu staat
    `forceCloseConnections: true` aan — lopende verzoeken worden nog afgemaakt,
    stille verbindingen gaan meteen dicht — en probeert `listen` het bovendien
    acht seconden lang. Dit is niet alleen een dev-ongemak: dezelfde vertraging
    treft elke rolling restart achter een reverse proxy.
11. **Het dashboard leek niet te draaien terwijl het luisterde.** Vite bindt op
    `localhost`, wat op Windows uitkomt op `::1` alléén. De poortcontrole
    probeerde enkel `127.0.0.1` en concludeerde dat er niets luisterde. Alle
    poortcontroles proberen nu beide adresfamilies.
12. **`dev:start` weigerde te starten terwijl het platform gewoon draaide.**
    Stap 2 herkende "de motor draait al" wél, maar stap 4 en 5 zagen een bezette
    poort altijd als probleem — ook als het ons eigen Control Plane was. Wie het
    script twee keer aanriep kreeg "Poort 4000 is al bezet" in plaats van een
    verwijzing naar het dashboard. Nu wordt eerst `GET /api/health` (en de
    `<title>` van het dashboard) gecontroleerd: is het onze eigen dienst, dan
    wordt die overgenomen en loopt het script gewoon door naar de health-check.
    Iets ánders op die poort faalt nog steeds, maar mét de mededeling dát het
    iets anders is.
13. **Afsluiten viel om met een libuv-assertie.** `process.exit()` werd
    aangeroepen vlak na het peilen van een poort, terwijl die sockets nog aan het
    sluiten waren — op Windows geeft dat
    `Assertion failed: !(handle->flags & UV_HANDLE_CLOSING)`, en daarmee een
    exitcode die niets zegt. Elke stopbeslissing gooit nu één `StopSignal` die
    op één plek wordt opgevangen; daar worden de kindprocessen beëindigd, de
    exitcode gezet en loopt de event-loop zelf leeg. `start-platform.cmd`
    herkent daardoor weer of het goed ging.

---

## 5. Omgevingsvariabelen

Volledige sjabloon: `apps/server/.env.example`. Het proces start niet zonder de
verplichte waarden — dat is opzet.

### Verplicht

| Variabele | Betekenis |
|---|---|
| `STROOMLIJN_DATABASE_URL` | Eigenaarsrol: migraties + de twee tenant-overstijgende queries |
| `STROOMLIJN_APP_DATABASE_URL` | Applicatierol; moet onder RLS vallen, anders weigert het proces te starten |
| `STROOMLIJN_MASTER_KEY` | 64 hex-tekens (32 bytes) voor AES-256-GCM. **Verlies = alle geheimen onbruikbaar** |
| `STROOMLIJN_JWT_SECRET` | Minstens 32 tekens; tekent de access-tokens |
| `STROOMLIJN_INTERNAL_TOKEN` | Minstens 32 tekens; waarmee de motor bij het Control Plane aanklopt |
| `STROOMLIJN_CORS_ORIGINS` | Komma-gescheiden allowlist. `*` wordt geweigerd |
| `STROOMLIJN_N8N_API_KEY` | Sleutel voor n8n's Public API |

### Optioneel, met standaardwaarde

| Variabele | Standaard | Betekenis |
|---|---|---|
| `NODE_ENV` | `development` | `production` zet ook HSTS aan |
| `STROOMLIJN_HOST` / `PORT` | `127.0.0.1` / `4000` | Luisteradres |
| `STROOMLIJN_TRUST_PROXY` | `false` | Aanzetten achter een reverse proxy |
| `STROOMLIJN_PUBLIC_BASE_URL` | `http://127.0.0.1:4000` | Basis voor webhook-adressen en OAuth-redirects |
| `STROOMLIJN_N8N_BASE_URL` | `http://127.0.0.1:5678` | REST API van de motor |
| `STROOMLIJN_N8N_WEBHOOK_BASE_URL` | `http://127.0.0.1:5678` | Zet dit op de webhook-processen (5688/5689) |
| `STROOMLIJN_ACCESS_TOKEN_TTL` | `900` | Levensduur access-token (s) |
| `STROOMLIJN_REFRESH_TOKEN_TTL` | `2592000` | Levensduur refresh-token (s) |
| `STROOMLIJN_MAX_FAILED_LOGINS` | `8` | Pogingen vóór accountslot |
| `STROOMLIJN_LOGIN_LOCK_MINUTES` | `15` | Duur van het slot |
| `STROOMLIJN_AUTH_RATE_LIMIT` | `10` | Inlogpogingen per minuut per IP |
| `STROOMLIJN_DB_POOL_SIZE` | `10` | Verbindingen in de applicatiepool |
| `STROOMLIJN_N8N_TIMEOUT_MS` | `20000` | Time-out richting de motor |
| `STROOMLIJN_REDIS_URL` | *leeg* | Alleen voor de gezondheidscontrole. Leeg = "wachtrij niet ingericht"; telt dan niet mee in het oordeel van `/api/health/deep` |
| `STROOMLIJN_WEB_PORT` | `3000` | Poort van het dashboard (dev-server en `dev:start`) |

`npm run dev:start` vult ontbrekende waarden buiten productie zelf aan en meldt
per sleutel wat het deed. De enige die het níét kan verzinnen is
`STROOMLIJN_N8N_API_KEY`; daarvoor is `npm run n8n:apikey`.

### Per koppeling

| Variabele | Betekenis |
|---|---|
| `STROOMLIJN_OAUTH_MONEYBIRD_CLIENT_ID` / `_SECRET` | Zonder deze staat Moneybird uit |
| `STROOMLIJN_OAUTH_EXACTONLINE_CLIENT_ID` / `_SECRET` | Zonder deze staat Exact Online uit |
| `STROOMLIJN_OAUTH_EXACTONLINE_AUTH_URL` / `_TOKEN_URL` / `_API_BASE_URL` | Alleen voor een andere Exact-regio (bijv. België) |
| `STROOMLIJN_KVK_API_KEY` / `STROOMLIJN_KVK_BASE_URL` | KVK-verrijking; de basis-URL wijst naar test of productie |

**Alleen voor de bootstrap:** `STROOMLIJN_ADMIN_DATABASE_URL` (superuser),
`STROOMLIJN_DB_NAME`, `STROOMLIJN_DB_OWNER`, `STROOMLIJN_DB_APP_ROLE`,
`STROOMLIJN_DB_APP_PASSWORD`. Verwijder ze daarna uit de omgeving.

---

## 6. Testresultaten

`npm test` — 6 augustus 2026, Node 24.18, PostgreSQL 16.10.

```
✓ apps/server/test/auth.test.ts                      (26 tests) 12361 ms
✓ apps/server/test/connectors.test.ts                (14 tests)  3785 ms
✓ apps/server/test/webhooks.test.ts                  (17 tests)  2822 ms
✓ apps/server/test/platform.test.ts                  (23 tests)  2695 ms
✓ apps/server/test/oauth.test.ts                     (17 tests)  2408 ms
✓ apps/server/test/rls.test.ts                       (10 tests)   843 ms
✓ apps/server/test/crypto.test.ts                    (24 tests)   445 ms
✓ apps/server/test/health.test.ts                    (10 tests)   292 ms
✓ packages/connectors/test/enrichment.test.ts        (20 tests)    11 ms
✓ packages/connectors/test/http.test.ts              (15 tests)     9 ms
✓ packages/connectors/test/exactonline.test.ts       (11 tests)    14 ms
✓ packages/connectors/test/webhookSignature.test.ts  (17 tests)     3 ms
✓ packages/connectors/test/mollie.test.ts            (12 tests)     6 ms
✓ packages/connectors/test/moneybird.test.ts          (9 tests)     6 ms
✓ packages/connectors/test/oauth2.test.ts            (10 tests)     2 ms

Test Files  15 passed (15)
     Tests  235 passed (235)
  Duration  24,81 s
```

Ten opzichte van de 199 van 5 augustus zijn er 36 tests bij gekomen: 8 voor
registratie, 14 voor het koppelingenoverzicht en de verbindingstest, 10 voor de
gezondheidscontrole (inclusief een echte RESP-server voor de Redis-ping), en 4
voor de VIES- en KVK-bugs uit §4.

`npm run typecheck` — schoon over alle vier de workspaces. Strikte TypeScript
met `noUncheckedIndexedAccess` en `verbatimModuleSyntax`; geen `any` in de
productiecode.

`npm run build:web` — 86 modules, 237,3 kB (73,1 kB gzip).

### Wat de tests aantonen

De integratietests draaien tegen een **echte** PostgreSQL, want juist het gedrag
dat bewezen moet worden — row level security — bestaat alleen daar. Alleen de
buitenwereld (n8n, de OAuth-providers, KVK, VIES) is vervangen door een
gestuurde `fetch`.

| Onderwerp | Wat er is aangetoond |
|---|---|
| **Isolatie** (10) | Een tenant ziet alleen eigen rijen; schrijven op naam van een ander wordt door de database geweigerd; `UPDATE`/`DELETE` op andermans rijen raakt 0 rijen; zonder context nul rijen in plaats van alles; de context lekt niet naar een hergebruikte poolverbinding |
| **Authenticatie** (18) | Geknoeide handtekening geweigerd; tenant komt uit het token en niet uit een header; refresh-rotatie; hergebruik trekt alle sessies in; uitloggen werkt direct; API-sleutel-rechten; accountslot; rate limit; CORS-allowlist; beveiligingsheaders |
| **Webhooks** (17) | Geldige handtekening → 202 met vastgelegde executie; ongeldige → 401 en niets doorgezet; body gewijzigd na ondertekening → geweigerd; **bytes byte-voor-byte doorgezet**; alle headers mee, hop-by-hop eruit; query-string mee; dubbele levering één keer verwerkt; motor onbereikbaar → executie als fout gemarkeerd; `Authorization` weggelaten uit het log |
| **OAuth2** (17) | Autorisatie-URL; code-uitwisseling; **tokens versleuteld opgeslagen en niet leesbaar**; AAD bindt aan de tenant; state één keer bruikbaar; automatisch verversen; Exact-rotatie opgeslagen; mislukte refresh markeert de koppeling; motor krijgt de servicesleutel en niet het klanttoken; proxy injecteert pas op de uitgaande call; andere tenant krijgt 404 |
| **Cryptografie** (24) | Formaat `iv.tag.ciphertext` met 12- en 16-byte delen; verse nonce per geheim; manipulatie gedetecteerd; andere sleutel opent niet; AAD-binding; scrypt-parameters in de hash; JWT weigert `alg: none`, verlopen tokens en gewijzigde payloads; API-sleutel-parsing over 100 willekeurige sleutels |
| **Werking** (23) | Workflow koppelen en schakelen; viewer mag niet wijzigen; executie-koppeling met echte looptijden; ROI-berekening; goedkeuringen incl. dubbel beslissen en een onbereikbare motor; KVK- en VIES-verrijking |
| **Registratie** (8) | Tenant + eigenaar in één handeling, direct bruikbaar access-token; slug uit de bedrijfsnaam inclusief accenten en leestekens; doortellen bij een botsing; bezet e-mailadres → 409; te kort wachtwoord maakt niets aan en laat het adres vrij; refresh-token meteen inwisselbaar; de verse omgeving ziet niets van een andere tenant |
| **Koppelingen** (14) | Vijf connectoren met hun aard en status; "nog niet beschikbaar" zonder platformconfiguratie; echte leescall bij VIES en KVK; leverancier weigert de sleutel → leesbare reden zonder techniek in de melding; testen zonder sleutel of koppeling → 409; opgeslagen Mollie-sleutel wordt gebruikt maar komt nooit terug; viewer mag niet testen; de sleutel van de ene klant lekt niet naar de andere |
| **Gezondheid** (10) | Vier losse oordelen met reactietijd; motor plat → 503 zonder de database mee te sleuren; niet-ingerichte wachtrij telt niet mee; platte velden blijven werken voor bestaande monitors; RESP-ping tegen een echte socket, inclusief `-NOAUTH`, dode poort en onleesbare URL |
| **Connectoren** (94) | Retry en backoff; `Retry-After`; geen retry op 4xx; idempotency-header en -geheugen; 401-refresh; Exact-divisiescoping, OData-paginering en throttling; Mollie-bedragvalidatie; KVK-parsing en 404-als-leeg-resultaat; VIES-landcodes, `MS_UNAVAILABLE` en de beschikbaarheidslijst |

### End-to-end verificatie

Naast de testsuite is de hele keten gedraaid tegen de werkelijke motor:

| Stap | Resultaat |
|---|---|
| Control Plane starten | `tenant-isolatie geverifieerd: row level security is actief` |
| n8n-workflow aanmaken en activeren | `u5QTKVV1aXMSJoje`, actief |
| Workflow koppelen aan de tenant | `523c0c1a-…`, ROI op 12 min / € 75 per uur |
| Webhook-endpoint aanmaken | slug uitgegeven, handtekening verplicht |
| 5 geldig ondertekende webhooks | `202 Accepted`, executies vastgelegd |
| 1 vervalste handtekening | `401 invalid_signature`, niets doorgezet |
| 1 herhaalde levering | `200 duplicate`, geen tweede executie |
| Status ophalen | 5 executies gekoppeld, looptijden 74–329 ms |
| Dashboard | € 75,00 bespaard, 5 executies, 100 % geslaagd |

**Oplevering, 6 augustus — vanaf een koude machine, in de browser:**

| Stap | Resultaat |
|---|---|
| `npm run dev:start` | Motor, workers en webhook-processen (5688/5689) op; migraties toegepast; RLS geverifieerd; API op 4000, dashboard op 3000; `/api/health/deep` groen; browser geopend |
| Registreren op `/register` | Tenant "Bakkerij Jansen BV" aangemaakt, direct ingelogd als `owner`, doorgestuurd naar het overzicht |
| Volledige herlaadbeurt op `/executies` | Sessie hervat, juiste scherm getoond, geen uitlog |
| Uitloggen en opnieuw inloggen | Terug op het dashboard met dezelfde omgeving |
| Workflow-schakelaar aan/uit | Toast bevestigt; `GET /api/v1/workflows/…` op de motor meldt `active: true` |
| Webhook afvuren | `202 Accepted` in **26 ms**; gebeurtenis vastgelegd, doorgezet met HTTP 200, executie op `queued` |
| Auto-sync | Executie geclaimd → `success`, looptijd **86 ms** |
| ROI-dashboard | 1 run, 100 % geslaagd, 12 min bespaard, € 13,00 |
| Verbinding testen — VIES | "VIES antwoordt. 28 van 28 lidstaten is nu bereikbaar." (167 ms) |
| Verbinding testen — KVK | "De KVK-zoekdienst antwoordt. 0 resultaten op een proefzoekopdracht." (283 ms) |
| Systeemstatus | PostgreSQL 34 ms, tenant-isolatie 10 ms, motor 2 ms, Redis 1 ms — alles groen |
| Webhook via het aparte webhook-proces (5688) | `202 Accepted` in 71 ms, doorgezet HTTP 200, executie geslaagd in 62 ms |
| API onbereikbaar tijdens een herlaadbeurt | "Even niet bereikbaar" in plaats van een inlogscherm; systeemstatus bleef opvraagbaar; **Opnieuw verbinden** bracht de sessie terug zonder opnieuw inloggen |
| Koude start: `dev:stop` gevolgd door `dev:start` | Volledige stack opnieuw op, health groen, browser geopend |

---

## 7. Deployment

### 7.0 Lokaal: alles in één commando

```bash
npm run dev:start
```

Dit is de aanbevolen route voor ontwikkeling en demo's; §7.1 t/m §7.6 beschrijven
dezelfde stappen los, voor een echte server. Het script is idempotent: draait een
onderdeel al — motor, Control Plane of dashboard — dan neemt hij dat over in
plaats van te klagen, en loopt gewoon door naar de health-check. Een tweede
`dev:start` opent dus simpelweg de browser. Zit er iets ánders op poort 4000 of
3000, dan stopt hij wél, met de mededeling dát het iets anders is.

Nuttige vlaggen:

| Vlag | Effect |
|---|---|
| `--skip-engine` | Motor niet starten (draait al elders) |
| `--no-open` | Browser niet openen |
| `--api-port` / `--web-port` | Andere poorten dan 4000 / 3000 |
| `--workers` / `--webhook-processors` | Aantal n8n-workers en webhook-processen (standaard 2 en 2) |
| `--health-timeout` | Seconden wachten op `/api/health/deep` (standaard 180) |

`npm run dev:stop` haalt dashboard, Control Plane en de motorstack neer;
`npm run dev:stop -- --keep-engine` laat de motor draaien.

### 7.1 Executiemotor

```bash
pwsh -File infra/n8n/scripts/start-stack.ps1 -Workers 4 -WebhookProcessors 2
```

Alles bindt op `127.0.0.1`. Zet `STROOMLIJN_N8N_WEBHOOK_BASE_URL` op een van de
webhook-processen (5688/5689) zodra die draaien: die verwerken de ingress
zonder het main-proces te belasten.

### 7.2 Database

```bash
npx tsx apps/server/src/db/cli.ts bootstrap
```

Maakt de database `stroomlijn_control` (eigenaar `stroomlijn`), de
applicatierol `stroomlijn_cp` met `NOSUPERUSER NOBYPASSRLS`, en zet `CREATE` op
schema `public` af voor `PUBLIC`. Idempotent. Het gegenereerde wachtwoord wordt
één keer getoond.

```bash
npm run migrate
```

Migraties draaien elk in een eigen transactie, met een checksum zodat een
achteraf gewijzigde migratie opvalt in plaats van omgevingen stil uiteen te
laten lopen.

### 7.3 Eerste tenant

Klanten maken zichzelf aan via `/register` op het dashboard: bedrijfsnaam,
e-mailadres en wachtwoord leveren in één handeling een tenant én een eigenaar op,
waarna ze meteen zijn ingelogd. Vanaf de commandline kan het ook:

```bash
npm run db:seed-tenant -- --slug demo --name "Demo BV" --email owner@demo.nl
```

> Overweeg vóór livegang of open registratie past bij het verkoopmodel. De route
> zit achter dezelfde ratelimiet als inloggen (standaard 10 per minuut per IP);
> wil je hem dicht, dan is `registerAuthRoutes` de enige plek die aangepast hoeft
> te worden.

### 7.4 n8n-API-sleutel

```bash
npm run n8n:apikey
```

Vraagt om het e-mailadres en wachtwoord van de n8n-eigenaar, maakt een sleutel
met de juiste scopes (`workflow:read,list,activate,deactivate`,
`execution:read,list`, `credential:create,delete`) en schrijft die weg in
`apps/server/.env`. De sleutel is daarna niet meer op te vragen — n8n toont hem
exact één keer.

### 7.5 Control Plane

```bash
npm run start:server
```

Bij het opstarten: configuratie valideren → controleren dat de verbinding écht
onder RLS draait → pas dan de poort openen. Een instantie die luistert zonder
tenant-isolatie mag niet bestaan.

### 7.6 Dashboard

```bash
npm run build:web
```

Serveer `apps/web/dist` statisch. Het dashboard praat alleen met `/api`; zet de
reverse proxy zo neer dat beide onder hetzelfde domein hangen, of neem het
dashboard-domein op in `STROOMLIJN_CORS_ORIGINS`.

### 7.7 DNS en publicatie van `app.stroomlijn.ai`

**Stand op 2026-08-06:** `stroomlijn.ai` staat live (A `81.169.145.94`, AAAA
`2a01:238:20a:202:1094::`, nameservers `docks10.rzone.de` en `shades15.rzone.de`
— dat is **Strato**). Het subdomein `app.stroomlijn.ai` heeft **geen enkel
record**. Vandaar dat de browser `DNS_PROBE_FINISHED_NXDOMAIN` geeft: hij vraagt
het adres op, krijgt "bestaat niet" terug en komt niet eens tot een verbinding.

Dat is geen fout in deze codebase en er is geen instelling in dit project die
het oplost. NXDOMAIN is het antwoord van het DNS-systeem; het verdwijnt pas als
er bij Strato een record wordt aangemaakt. Wat de code wél doet: lokaal wijzen
de portaal-knoppen op de website naar `http://localhost:3000` (zie
`stroomlijn-website/assets/js/site.js`), zodat je tijdens ontwikkeling niet
tegen deze fout aanloopt.

**Volgorde klopt maar één kant op.** Eerst een server die het verkeer aanneemt,
dan pas DNS. Een record dat naar niets wijst ruilt `NXDOMAIN` alleen maar in
voor een time-out of een certificaatfout — en een verkeerd record blijft door
caching uren rondzingen. Op dit moment draait het Control Plane uitsluitend op
`127.0.0.1:4000` op de ontwikkelmachine; er is dus nog geen server om naar te
wijzen.

Stappen, in deze volgorde:

1. **Zet het platform op een server met een vast, publiek IP.** Volg §7.1 t/m
   §7.6. Noteer het IPv4-adres (en IPv6 als je dat hebt).
2. **Maak het DNS-record aan** in het Strato-klantpaneel, onder *Domeinen →
   stroomlijn.ai → DNS beheren → Subdomein toevoegen*:

   | Type | Naam | Waarde | TTL |
   |---|---|---|---|
   | `A` | `app` | het IPv4-adres van de server | 3600 |
   | `AAAA` | `app` | het IPv6-adres (alleen als de server dat heeft) | 3600 |

   Draait het platform bij een aanbieder die zelf een hostnaam levert (Azure,
   Vercel, een load balancer), gebruik dan **één** `CNAME` in plaats van `A`:

   | Type | Naam | Waarde | TTL |
   |---|---|---|---|
   | `CNAME` | `app` | `<naam-van-de-aanbieder>` | 3600 |

   Combineer nooit een `CNAME` met een `A` op dezelfde naam — dat is ongeldig en
   sommige resolvers weigeren dan het hele record.

3. **Wacht op verspreiding en controleer:**

   ```bash
   nslookup app.stroomlijn.ai 1.1.1.1
   ```

   Vraag een publieke resolver (`1.1.1.1`), niet je eigen router: die heeft de
   NXDOMAIN mogelijk nog in cache staan. Reken op 5–60 minuten; de TTL van het
   *negatieve* antwoord bepaalt hoe lang "bestaat niet" blijft plakken.

4. **Zet TLS aan** voor de nieuwe hostnaam (Let's Encrypt of het certificaat van
   je aanbieder). Zonder certificaat op precies deze naam krijgt de bezoeker een
   waarschuwing in plaats van het inlogscherm.

5. **Controleer de keten:**

   ```bash
   curl -s https://app.stroomlijn.ai/api/health/deep
   ```

6. **Pas daarna de configuratie aan.** In `apps/server/.env`:
   `STROOMLIJN_PUBLIC_BASE_URL=https://app.stroomlijn.ai` en
   `STROOMLIJN_CORS_ORIGINS=https://app.stroomlijn.ai`. Beide staan al zo in
   `.env.example`. Herstart het Control Plane daarna — de configuratie wordt
   alleen bij het opstarten gelezen.

**`stroomlijn.ai` hoort niet op de CORS-lijst.** De marketingsite linkt alleen
naar het portaal; hij doet geen enkele `fetch` naar deze API. Elke origin op die
lijst mag met credentials meesturen namens een ingelogde klant, dus een origin
toevoegen "voor de zekerheid" vergroot alleen het aanvalsoppervlak. Komt er ooit
een formulier op de marketingsite dat rechtstreeks met het Control Plane praat,
dán hoort hij erbij — niet eerder.

Vergeet ten slotte niet dat de **OAuth2-redirect-URI's** bij Moneybird en Exact
Online op hun eigen portalen moeten worden bijgewerkt naar
`https://app.stroomlijn.ai/api/oauth/callback/<provider>` (§5). Die controleren
op een exacte match; zolang daar nog een oud adres staat, breekt het koppelen
ná het inloggen bij de leverancier — een fout die makkelijk voor een DNS-probleem
wordt aangezien.

### 7.7b De marketingsite staat nog niet online

Gemeten op 2026-08-06, en dit verklaart waarom de knoppen in het portaal naar
een dode pagina wijzen:

| Adres | Uitkomst |
|---|---|
| `http://stroomlijn.ai` | `200` — maar het is **Strato's parkeerpagina** ("This domain is now reserved. As of now, no content has been uploaded.") |
| `https://stroomlijn.ai` | **TLS-handshake mislukt** (`SEC_E_ILLEGAL_MESSAGE`) — er is geen werkend certificaat |
| `http://stroomlijn.ai/cases.html` e.a. | `404` — geen van de pagina's bestaat online |

De map `stroomlijn-website/` is dus nog nooit geüpload. De links in `apps/web`
zijn wél correct opgebouwd (expliciet protocol, `target`, `rel`); ze wijzen naar
een site die nog niet bestaat. Geen enkele wijziging in de frontend verandert
daar iets aan.

**Niet verleid worden om naar `http://` te wijzen.** Dat zou de links "werkend"
maken in de zin dat er een pagina verschijnt, maar het is een parkeerpagina, én
een portaal dat straks op `https://app.stroomlijn.ai` draait mag niet naar
`http://` linken: browsers markeren dat als onveilig en blokkeren delen ervan.
De juiste route is de site publiceren mét TLS.

Stappen:

1. **Upload de inhoud van `stroomlijn-website/`** naar de webruimte van het
   Strato-pakket (SFTP of de bestandsbeheerder in het klantpaneel). Alles in de
   documentroot, met `index.html` in de hoofdmap. De site is puur statisch —
   geen build, geen Node op de server.
2. **Zet TLS aan.** Strato levert bij de meeste pakketten een gratis Let's
   Encrypt-certificaat, aan te zetten onder *Domeinen → SSL-instellingen*.
   Zonder deze stap blijft `https://stroomlijn.ai` onbereikbaar, en dat is
   precies het adres waar alle knoppen in het portaal naar wijzen.
3. **Forceer HTTP → HTTPS** met een `.htaccess` in de documentroot (Apache
   draait er al, zie de `Server`-header):

   ```apache
   RewriteEngine On
   RewriteCond %{HTTPS} off
   RewriteRule ^(.*)$ https://%{HTTP_HOST}/$1 [R=301,L]
   ```

4. **Controleer de paden die het portaal gebruikt.** `apps/web/src/site.ts`
   verwijst naar `/cases.html`, `/diensten.html`, `/hoe-het-werkt.html` en
   `/contact.html`. Dat komt overeen met de bestandsnamen in
   `stroomlijn-website/`, dus na een platte upload kloppen ze. Zet je de site
   ooit op een host die de `.html` weglaat, pas dan `site.ts` aan — dat is de
   enige plek waar die paden staan.

   ```bash
   for p in / /cases.html /diensten.html /hoe-het-werkt.html /contact.html; do
     curl -s -o /dev/null -w "$p %{http_code}\n" "https://stroomlijn.ai$p"
   done
   ```

   Vijf keer `200` betekent dat alle uitgaande links in het portaal werken.

### 7.8 Reverse proxy

Publiek mag alleen `:443` naar het Control Plane. Blokkeer expliciet:

- alles op `:5678` en `:5688-5689` (de motor);
- `/internal/*` op het Control Plane — dat is uitsluitend voor de motor.

### 7.9 Controle na deploy

```bash
curl -s https://app.stroomlijn.ai/api/health/deep
```

Geeft `200` zolang database, tenant-isolatie, motor en — indien ingericht —
Redis in orde zijn; anders `503`. Geschikt als readiness-probe. Het antwoord
bevat `components[]` met per onderdeel een oordeel, een reden en een
reactietijd, plus de platte velden `database`, `engine` en `queue` voor bestaande
monitors. Dezelfde gegevens staan voor de klant op `/systeem` in het dashboard.

Er staan bewust geen hostnamen, versies of interne adressen in het antwoord: de
route is ongeauthenticeerd omdat hij ook moet werken wanneer niemand kan
inloggen.

---

## 8. Wat bewust niet is gedaan

Eerlijk over de grenzen van deze migratie:

- **Sleutelrotatie is voorbereid, niet geautomatiseerd.** `CredentialVault.rotate()`
  bestaat en is getest, maar er is geen commando dat alle dozen in één keer
  omzet naar een nieuwe master key. Dat is een migratiescript van een halve dag
  zodra de eerste rotatie aan de orde is.
- **De refresh-token staat in `localStorage`.** Een httpOnly-cookie is
  veiliger tegen XSS, maar vraagt CSRF-bescherming en een gedeeld domein. Met de
  strikte CORS-allowlist en de korte levensduur van het access-token is dit een
  bewuste afweging — geen vergetelheid.
- **Statussen worden opgehaald, niet gepusht.** n8n meldt niets terug; het
  dashboard haalt op via `/api/executions/sync`. Een n8n-errorworkflow die naar
  `/internal/*` post zou dit realtime maken.
- **Er is nog geen tweefactorauthenticatie.** Het sessiemodel (rollen, sessies,
  auditlog) is erop voorbereid; de implementatie zelf staat er niet.
- **De KVK-sleutel is platformbreed, niet per tenant.** Dat past bij hoe KVK
  licenties uitgeeft, maar betekent dat verbruik niet per klant is toe te
  rekenen zonder extra telling.
- **Registratie kent geen e-mailverificatie.** Wie zich aanmeldt is meteen
  binnen. Voor een besloten uitrol is dat prima; zodra de registratie publiek
  open staat hoort daar een bevestigingsmail bij, plus een `pending`-status op de
  tenant. Het schema kan dat aan — `tenants.status` bestaat al — maar er is geen
  mailverzending in het platform.
- **De uitkomst van een verbindingstest wordt niet bewaard.** Hij staat in het
  auditlog (`connector.test_ok` / `connector.test_failed`) en in het scherm van
  wie hem indrukte, maar er is geen kolom "laatst getest" en dus ook geen
  signaal wanneer een koppeling ongemerkt stukgaat. Een periodieke test met een
  waarschuwing is de logische volgende stap.
- **Het opstartscript is voor ontwikkeling en demo's.** Het start processen op de
  voorgrond en houdt ze aan de sessie; op een server hoort dat systemd of Docker
  te zijn (§7.1–§7.6). Het script vervangt die stappen niet, het bundelt ze.
