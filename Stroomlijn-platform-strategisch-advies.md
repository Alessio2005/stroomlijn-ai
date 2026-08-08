# Stroomlijn-platform — kritische review & strategisch advies

**Datum:** 5 augustus 2026
**Scope:** `stroomlijn-platform/` (eigen engine, control plane, editor), `infra/n8n` + `vendor/n8n`, `Bedrijfsplan_Stroomlijn_AI.pdf`, `stroomlijn-ai-enterprise-architecture.pdf` (TDD)
**Rol:** Senior Product Manager / automatiseringsexpert NL-MKB

---

## 0. De kernvraag die eerst beantwoord moet worden

In deze map liggen twee documenten die twee verschillende bedrijven beschrijven:

| | Bedrijfsplan | TDD / Enterprise Architecture |
|---|---|---|
| Bedrijf | Implementatiebureau (diensten) | Multi-tenant SaaS-product |
| Omzet jaar 1 | €165.000 | n.v.t. |
| Team | ~1,5 fte (0,5 fte freelance engineer) | K8s, KEDA, 3 microservices, 85% coverage |
| Kapitaal | €25.000 | Realistisch een veelvoud daarvan |
| Verkoopt | Quickscans, projecten, Managed Automation | Platformabonnementen |

Het bedrijfsplan noemt het platform zelf nergens als product. In hoofdstuk 11 staat de technologiestack expliciet als **"n8n (self-hosted, dataveilig), Make, Zapier"** — dus als gereedschap, niet als propositie.

**Advies: behandel het Stroomlijn-platform tot minimaal medio jaar 2 als interne leveringsfabriek, niet als product.** De waarde zit niet in "wij hebben een eigen n8n", die zit in "wij zetten in 30 dagen een werkende, bewaakte automatisering neer voor een bakker in Zwolle". Elke euro engineering die naar een eigen executie-engine gaat in plaats van naar templates, monitoring en NL-koppelingen, verlengt de weg naar break-even (nu geplanned op ~maand 9).

Dat betekent níet: weggooien. Het betekent: de eigen engine is een strategische optie voor jaar 2–3, met één harde trigger die hem activeert (zie §1.4).

---

## 1. Huidige status & review

### 1.1 Wat er echt goed is

**De n8n-stack in `infra/n8n` is productiewaardig werk.** Dit is het sterkste onderdeel van de hele map en het wordt onderschat:

- Queue mode (Postgres 16 + Redis + BullMQ), versie-gepind op `n8n@2.33.4` met de bijbehorende source in `vendor/n8n` als bron van waarheid — elke env-variabele is geverifieerd tegen het config-schema van díe tag, niet uit blogs overgenomen.
- **Gemeten** in plaats van gegokt: 12.579 executies, 0 mislukt, 15/15 functionele tests. De bottleneck-analyse (Postgres 7.633 tps, Redis 27.700 ops/s, n8n webhook ~75 rps → conclusie: het aanmaken van de executie is de kostenpost, niet de database) is precies hoe je dit hoort te doen. `synchronous_commit=off` geprobeerd en teruggedraaid omdat het niets opleverde — dat is discipline.
- De architecturale fix (aparte webhook-processen, main-CPU van 12–17% naar 1,7–2,2%) is een echte, onderbouwde ontdekking.
- `maxmemory-policy noeviction` op Redis met de expliciete redenering "anders verliest BullMQ stil jobs" — dat is het soort detail waar de meeste self-hosted n8n-setups op stukloopt.
- Privacy-defaults staan goed: `N8N_DIAGNOSTICS_ENABLED=false`, `GENERIC_TIMEZONE=Europe/Amsterdam`, geen telemetrie.

**De eigen engine (`packages/engine`) is netjes en klein.** Nul dependencies, draait in Node én browser, en de expressie-parser (eigen Pratt-parser) valideert in de editor met dezelfde code die in de runner resolvet — dat is precies wat TDD §2.2 vraagt en het is goed uitgevoerd. Kahn's topological sort met cycle-detectie die de betrokken node-namen benoemt is echte gebruikersvriendelijkheid. De `CodeExecutor`- en `CredentialResolver`-poorten zijn correct als interface gemodelleerd, zodat de dev-implementaties vervangbaar zijn.

**De README is eerlijk.** "er is nu géén login!", "Zet géén onvertrouwde multi-tenant code op de dev-sandbox", de statustabel met ✅/⚠️/🔜 — dit is documentatie die je vertrouwt. Dat is zeldzaam.

**Nederlandstalige node-labels in de engine zelf** ("Handmatige start", "Als / anders", "Velden instellen") — dit is geen cosmetica maar het enige echte productdifferentiatiepunt tegenover n8n/Make/Zapier voor deze doelgroep. Bewaar dit.

### 1.2 Knelpunten in de eigen engine — functioneel

Dit zijn de gaten die maken dat de eigen engine vandaag geen klantwerk aankan:

**a) Geen item-/lijstmodel.** `NodeResult.data` is één waarde. n8n draait op arrays van items met automatische fan-out per item. Zonder dat kun je "haal 40 openstaande facturen op en stuur er per stuk een herinnering over" niet bouwen zonder alles in één Code-node te proppen. Dit is de grootste functionele afstand tot bruikbaarheid.

**b) Geen merge.** In `ExecutionContext.inputFor()` wordt alleen `activeIncoming(node)[0]` gebruikt — de eerste actieve inkomende edge. Twee takken samenvoegen is dus niet alleen onmogelijk, het faalt stil: de tweede tak verdwijnt zonder waarschuwing.

**c) 7 nodes.** `manualTrigger`, `webhookTrigger`, `httpRequest`, `set`, `if`, `code`, `delay`. Geen cron/schedule-trigger, geen e-mail, geen loop, geen switch, geen merge, geen database. De README-backlog erkent dit. Ter vergelijking: n8n heeft er meer dan 1.000.

**d) Expressietaal zonder functies.** De AST kent `lit`, `id`, `member`, `unary`, `bin` — geen call-expressies. Dus geen `.toUpperCase()`, geen datumformattering, geen `Math.round()`. Voor MKB-werk (factuurnummers, "21% btw over", "elke laatste vrijdag van de maand", Nederlandse datumnotatie) is dat te weinig. `$now` is bovendien UTC-ISO, terwijl alle andere infra al op `Europe/Amsterdam` staat.

**e) `$node["Naam"]` sleutelt op nodenaam.** Hernoemt een gebruiker een node in de editor, dan breken alle expressies die ernaar verwijzen — stil, pas bij de volgende run. Sleutel intern op `id` en toon de naam.

**f) Als/anders is te ruim.** `handle: params.condition ? 'true' : 'false'` doet een JS-truthiness-check op de geëvalueerde waarde. `$json.aantal` met waarde `0` gaat naar de nee-tak; een lege conditie gaat zonder foutmelding naar de nee-tak; de string `"false"` gaat naar de ja-tak. Voor een node die geld- en klantbeslissingen stuurt, moet dit strikt boolean zijn met een expliciete fout bij alles anders.

### 1.3 Knelpunten — beveiliging, betrouwbaarheid, techniek

Op volgorde van ernst:

**1. Geen authenticatie + open CORS.** `apps/server/src/index.ts` registreert `cors({ origin: true })` en er is nergens auth (bevestigd: geen enkele referentie aan login/JWT/sessie in de codebase). `origin: true` weerkaatst elke origin. Concreet gevolg: zolang de dev-server draait, kan **elke website die de ondernemer bezoekt** vanuit de browser workflows aanmaken, wijzigen en uitvoeren op `127.0.0.1:4000` — inclusief een HTTP-node die de credentialkluis leegtrekt naar een externe URL. De README zegt "niet exposen", maar dit lekt zonder dat je iets exposet. Dit moet dicht vóór er ook maar één klantcredential in gaat.

**2. Webhook-headers worden weggegooid.** In `routes.ts` bevat de payload alleen `content-type` en `user-agent`. Daarmee is **HMAC-signatuurverificatie principieel onmogelijk** — precies wat Mollie, Stripe, Moneybird, Shopify en GitHub vereisen om te bewijzen dat een webhook echt van hen komt. Bovendien is de raw body al door de JSON-parser heen, terwijl HMAC over de rúwe bytes gaat. Zonder dit kan iedereen die het webhookpad kent, betalingen als "betaald" laten binnenkomen.

**3. Credentials zijn platte strings.** `CredentialRepository.set(name, value: string)`. Alle serieuze NL-koppelingen (Exact Online, Moneybird, Microsoft 365, Google Workspace) draaien op OAuth2 met refresh-tokens, expiry en scopes. Het huidige model kan geen token verversen, geen scope opslaan en geen credentialtype onderscheiden. **Dit is de harde blokkade voor de hele integratieroadmap** — niet de nodes zelf.

**4. Executie wordt pas ná afloop opgeslagen.** De webhook antwoordt `202` met een `executionId`, maar `runtime.execute()` schrijft het record pas weg als de run klaar is. Een client die direct daarna `GET /api/executions/:id` doet, krijgt 404. Crasht het proces tijdens de run, dan is de executie spoorloos — geen "running", geen "failed", niets. Voor een platform dat facturen verwerkt is verlies-zonder-spoor het ergste faalgedrag dat er is.

**5. Geen retries, geen idempotency, geen dead-letter.** De runner kent alleen `continueOnFail`. Een API die even 503 geeft (Exact Online onder load, Moneybird bij onderhoud) betekent nu: klant niet aangemaakt, factuur niet verstuurd, en niemand die het merkt. Dubbele webhookleveringen — die alle genoemde partijen doen — worden dubbel verwerkt.

**6. SSRF in de HTTP-node.** De URL is volledig gebruikergestuurd zonder allowlist of blocklist. In een gehoste opzet betekent dat toegang tot `169.254.169.254` (cloud metadata), interne services en localhost-poorten. Nu beperkt relevant, blokkerend zodra dit ergens anders draait dan op de laptop van de bouwer.

**7. De dev-sandbox stopt async code niet.** `codeExecutor.ts` gebruikt `node:vm`. De vm-timeout geldt alleen voor synchrone code; `while(true){ await null; }` overleeft de `Promise.race` — die rejecteert wel, maar de lus blijft in het hoofdproces CPU verbranden tot herstart. De comment is eerlijk over `node:vm` als niet-security-boundary, maar dit is óók een beschikbaarheidsprobleem in single-tenant dev.

**8. Opslag schaalt niet en bewaart te veel.** `JsonDb.write()` serialiseert de hele array bij elke schrijfactie; `MAX_EXECUTIONS = 200` met volledige payloads erin. Dat is O(n) I/O per executie én — belangrijker — het zijn **persoonsgegevens in een logbestand zonder retentiebeleid, zonder redactie en zonder zoekmogelijkheid per betrokkene**. Zie §3.

**9. Geen versiebeheer op workflows.** `PUT /api/workflows/:id` overschrijft de graph. Geen historie, geen rollback, geen audit wie wat wanneer wijzigde. Voor Managed Automation met SLA is dat onhoudbaar.

**10. Kwaliteitspoort niet reproduceerbaar buiten Windows.** De workspace-symlinks in `node_modules/@stroomlijn/*` zijn Windows-junctions; `npm test` en `npm run typecheck` konden hierdoor niet vanuit een Linux-omgeving worden gedraaid. Dat is geen bewijs dat de tests falen, maar het betekent wel dat er **geen CI is** die de "29 tests groen"-claim onafhankelijk bevestigt. Bouw dat vóór er iemand anders aan meewerkt.

### 1.4 Technische schuld: het dubbele spoor

De grootste schuldpost staat in geen enkel bestand: **er lopen twee automatiseringsplatformen naast elkaar.** Een bewezen n8n-stack (12.579 executies, 0 fouten) en een eigen engine met 7 nodes. Elke maand dat beide sporen open blijven, kost dubbel onderhoud en verdeelt de aandacht van ~1,5 fte.

**Advies — kies expliciet en schrijf het op:**

- **Nu tot ~jaar 2:** n8n is de motor voor klantwerk. De stack staat, is gemeten, en heeft 1.000+ koppelingen die je anders zelf moet bouwen.
- **Eigen engine:** blijft leven als beperkt project met één doel — de Nederlandstalige, versimpelde *klantschil* (zie §4), niet als n8n-vervanger. De architectuur is daar prima voor: de engine is dependency-vrij en de repository-poorten zijn schoon.
- **De trigger die het eigen spoor activeert:** ≥25 Managed Automation-klanten óf een concrete n8n-licentieblokkade. Niet eerder.

**Licentie-aandachtspunt (staat correct in `infra/n8n/README.md` §7, maar verdient een besluit):** n8n valt onder de Sustainable Use License. Intern gebruik en eigen aanpassingen mogen. **n8n white-labelen of als dienst aan klanten aanbieden mag niet zonder commerciële embed-licentie.** Dat geeft drie legitieme routes:

1. **Per-klant self-hosted n8n dat de klant zelf bezit**, Stroomlijn als beheerder — past binnen "internal business purposes" van de klant en is bovendien een sterk AVG-verhaal ("uw data staat op uw server"). Nadeel: N instanties beheren.
2. **Embed-licentie kopen** bij n8n zodra je één multi-tenant instantie voor klanten draait. Vraag de offerte nú op, niet als de eerste tien klanten er al op staan.
3. **Eigen engine** — de reden dat dit spoor bestaat. Maar pas rendabel bij volume.

Route 1 is voor de fase in het bedrijfsplan (jaar 1, 10–20 klanten) verreweg de goedkoopste en juridisch schoonste. Leg de keuze schriftelijk vast en toets hem bij n8n; dit is geen detail dat je in jaar 2 wilt ontdekken.

---

## 2. MKB-specifieke functionaliteiten & integraties

### 2.1 Ontbrekende koppelingen, op volgorde van commerciële urgentie

**Laag 0 — zonder dit kun je geen enkele koppeling bouwen**

| Voorziening | Waarom |
|---|---|
| OAuth2-credentialtype met refresh, scopes, expiry | Exact Online, Moneybird, Microsoft 365, Google Workspace draaien er allemaal op |
| Inkomende webhook-verificatie (raw body + volledige headers + HMAC) | Mollie, Shopify, Moneybird, Stripe vereisen het |
| Retry met backoff + idempotency-key | Elke externe API heeft downtime en dubbele leveringen |

**Laag 1 — boekhouding (dit is waar het NL-MKB zit)**

| Pakket | Positie | Aandachtspunt |
|---|---|---|
| **Moneybird** | Dominant bij ZZP/klein MKB en agencies | Nette REST-API, OAuth2 (`moneybird.com/oauth/authorize`), webhooks met `Idempotency-Key`-header en 10 retries. Beste eerste integratie: laagste bouwkosten, hoogste dekking |
| **Exact Online** | Dominant bij 10–100 fte en bij accountantskantoren | Zwaarder: OAuth2, strakke rate limits (bouw je throttling meteen goed), divisie-scoping per administratie |
| **e-Boekhouden.nl** | Groot bij micro-MKB en verenigingen | REST-API is de standaard; de oude koppelmethode wordt uitgefaseerd — bouw alleen op REST |
| **SnelStart, Twinfield, Yuki, AFAS Profit, King** | Per branche/segment | AFAS (Get/UpdateConnectors) is de sleutel tot grotere MKB-klanten; Twinfield tot accountantskantoren |

Begin met **Moneybird + Exact Online**. Die twee dekken het leeuwendeel van de ICP uit hoofdstuk 7 (5–100 fte, dienstverlening/handel/administratie).

**Laag 2 — betalen & e-facturatie**

- **Mollie** — de facto standaard voor iDEAL in NL. Betaallinks, webhooks bij statuswijziging. Onmisbaar voor de "offerte → factuur → betaald" flow.
- **Adyen, Buckaroo, Pay.nl, Stripe** — later, per klantsituatie.
- **Peppol / e-facturatie — zet dit nú op de roadmap.** Onder ViDA gaat Nederland naar verplichte B2B e-facturatie: de gecommuniceerde koers is **bedrijven met >€800.000 omzet vanaf 1 januari 2027, alle Nederlandse bedrijven vanaf 1 januari 2028**, met de EU-brede verplichting in 2030. De definitieve NL-keuze (ViDA-A of ViDA-B) werd in de zomer van 2026 verwacht — verifieer de actuele stand vóór je klanten iets belooft.
  **Dit is een commerciële gelegenheid, geen kostenpost.** Duizenden MKB'ers moeten binnen 12–18 maanden iets regelen. Een kant-en-klare "Peppol-ready in een week"-dienst via een access point (Storecove, Ecosio, Tickstar) met UBL/NLCIUS-validatie is een concreet, urgent, verkoopbaar product met een deadline die de klant niet zelf kiest. Dat is de beste leadmagneet die je kunt hebben.

**Laag 3 — communicatie & identiteit**

- **Microsoft 365 / Graph API** — mail, agenda, Teams, SharePoint. Dominant in NL-MKB; belangrijker dan Slack.
- **Google Workspace** — Gmail, Drive, Sheets, Agenda.
- **WhatsApp Business Platform (Meta Cloud API)** — hét kanaal voor NL-MKB richting klanten. Sterk onderschat.
- **KVK API** (Handelsregister zoeken + basisprofiel) en **VIES** btw-nummervalidatie — verrijking bij lead-intake en klant-onboarding, en verplichte controle bij verlegde btw.
- **Signhost / DocuSign** voor ondertekenen; **Bird (voorheen MessageBird)** of Twilio voor SMS.

**Laag 4 — branchespecifiek (kies per vertical uit hoofdstuk 16)**

- CRM: **Teamleader Focus** (sterk in NL/BE-MKB), Pipedrive, HubSpot
- Uren/projecten: **Simplicate**, **Gripp**, Shiftbase
- HR/salaris: **Nmbrs**, **Loket.nl**, Employes
- E-commerce/POS: **Shopify** (al aanwezig in de tooling), WooCommerce, **Lightspeed**, CCV Shop
- Verzending: **Sendcloud**, **MyParcel**, PostNL, DHL eCommerce
- Bonnen/factuur-OCR: **Klippa** (NL, EU-hosting), Basecone, Whitevision — dit is de motor onder de "factuur- & boekhoudflow" uit hoofdstuk 4
- AI: OpenAI, Anthropic, Mistral (EU), Azure OpenAI in EU-regio

### 2.2 Kant-en-klare templates die standaard mee moeten

Behandel deze als **product**, niet als voorbeeld: elke template is een vaste-prijspakket uit hoofdstuk 4 met een bekende bouwtijd en een bekende ROI. Dat is exact wat "geproductiseerde levering" betekent. Doel: de tiende offerte-robot kost een kwart van de eerste.

**De eerste vijf (bouw deze compleet, met documentatie en demo):**

| # | Template | Keten | Ondernemersclaim |
|---|---|---|---|
| 1 | **Offerte → factuur → betaald** | CRM/formulier → offerte → akkoord → Moneybird/Exact factuur → Mollie-betaallink → betaling geboekt | "Nooit meer een factuur vergeten" |
| 2 | **Inkoopfactuurverwerking** | Mailbox/scan → Klippa OCR → boekingsvoorstel → akkoord via Teams/WhatsApp → geboekt | "Bonnetjes verwerken van 4 uur naar 20 minuten per week" |
| 3 | **Debiteurenbewaking** | Openstaande posten → herinnering dag 7/14/30 → belafspraak → escalatie | "€X eerder binnen, zonder gedoe" — direct in euro's uit te drukken |
| 4 | **Klant-onboarding** | Getekende offerte → KVK-check + VIES-btw-validatie → klant in boekhouding + CRM + projectmap → welkomstmail | "Nieuwe klant volledig ingericht in 2 minuten" |
| 5 | **Lead-intake < 5 minuten** | Webformulier → KVK-verrijking → CRM-deal → taak + bevestigingsmail | "Reactietijd van uren naar minuten" — de belofte uit hoofdstuk 3 |

**Direct daarna:**

6. Urenregistratie → maandelijkse verzamelfactuur (Simplicate/Gripp → Moneybird)
7. Webshoporder → Sendcloud-label → Track&Trace → boeking
8. E-mailtriage met AI-conceptantwoord **plus verplichte menselijke goedkeuring**
9. Periodieke rapportage (weekcijfers → PDF → mail/Teams)
10. Contract- en abonnementsverlengingen bewaken
11. Verzuim/verlof en onboarding nieuwe medewerker (Nmbrs/Loket)
12. **Peppol e-factuur in- en uitgaand** — de 2027/2028-voorbereiding

**Bouw bij elke template standaard mee:** een testmodus met voorbeelddata, een foutmelding in mensentaal naar de ondernemer, en een teller "dit bespaarde deze maand N uur". Dat laatste is geen gimmick — het is het verlengingsargument voor het Managed Automation-abonnement (§4.3).

---

## 3. Compliance, privacy & wetgeving

Het bedrijfsplan noemt compliance terecht een verkoopargument (hoofdstuk 12). Het platform maakt die belofte vandaag niet waar. Wat er moet komen:

### 3.1 Hosting & dataresidentie

- **EU-hosting, aantoonbaar.** Hetzner (DE), Leaseweb of TransIP (NL), Scaleway/OVH (FR). Voor een MKB'er die zijn debiteurenadministratie in jouw systeem zet is "onze servers staan in Nederland" een concreter argument dan elke certificering.
- **Subverwerkersregister** als levend document op de website: welke partij, welk land, welk doel, welke waarborg. Dat is een AVG-vereiste én een verkoopinstrument.
- **AI-verkeer apart geregeld:** welke velden gaan naar welk model, in welke regio. Azure OpenAI EU-regio of Mistral als EU-optie; per klant vastleggen of klantdata überhaupt een model in mag. Dit is de vraag die iedere serieuze MKB-klant stelt.
- De route "self-hosted n8n bij de klant" (§1.4, optie 1) maakt dit verhaal het sterkst: de data verlaat de klant niet.

### 3.2 Wat er in de code moet gebeuren

| Onderwerp | Nu | Nodig |
|---|---|---|
| Tenant-isolatie | `tenantId` bestaat als veld, wordt nergens afgedwongen | Postgres + RLS zoals TDD §5, of per-klant instantie |
| Executie-logs | 200 records met volledige payloads, onbeperkt bewaard | Retentiebeleid per workflow (bijv. 30 dagen), automatische pruning |
| Persoonsgegevens in logs | Alles wordt integraal opgeslagen | Veldmaskering: markeer velden als gevoelig, sla ze geredigeerd op |
| Recht op inzage/verwijdering | Onmogelijk — geen zoekfunctie per betrokkene | Zoeken en verwijderen op identifier binnen alle executies |
| Audit-log | Ontbreekt | Wie wijzigde welke workflow, wie draaide wat, wie las welke credential |
| Encryptie at rest | Alleen credentials (AES-256-GCM, correct geïmplementeerd) | Ook workflow- en executiedata; disk-encryptie als minimum |
| Sleutelbeheer | Master key als bestand op schijf (dev-fallback) | Vault/KMS met gedocumenteerde rotatie — TDD §6 vraagt het al |
| Toegang | Geen auth, open CORS | SSO/2FA, rollen, sessiebeheer |

De credential-kluis zelf is technisch in orde: AES-256-GCM, 12-byte IV per geheim, 16-byte auth-tag meegeslagen, formaat `iv.tag.ciphertext`. Dat is precies wat TDD §6 voorschrijft en het is correct gebouwd. Het probleem zit in het beheer eromheen, niet in de cryptografie.

### 3.3 Contractueel & organisatorisch

- **Verwerkersovereenkomst-template** klaar hebben vóór klant één, met subverwerkerslijst als bijlage.
- **NIS2 / Cyberbeveiligingswet:** de Nederlandse implementatie is voorzien voor 2026 en legt nadruk op **ketenverantwoordelijkheid**. Ook als Stroomlijn zelf niet onder de wet valt, gaan klanten die er wel onder vallen leveranciersvragenlijsten sturen. Wie daar een ingevuld antwoord klaar heeft liggen, wint aanbestedingen van partijen die dat niet hebben. Maak er een standaarddocument van.
- **EU AI Act:** de meeste MKB-automatiseringen zijn minimaal/beperkt risico, maar transparantieverplichtingen gelden breed. Bouw het in het platform: log per AI-node welk model, welke prompt-versie en welke data. Bij AI-gegenereerde klantcommunicatie: markeer het als zodanig en bouw menselijke goedkeuring in als standaard, niet als optie.
- **Data Act / switching:** exporteerbaarheid van workflows en data is inmiddels een contractueel thema. Een "exporteer alles"-knop is goedkoop te bouwen en verkoopt vertrouwen.
- **Back-up van de encryptiesleutel buiten de repo.** `infra/n8n/README.md` waarschuwt hier terecht voor: verlies van `N8N_ENCRYPTION_KEY` maakt alle klantcredentials onbruikbaar. Regel dit procedureel, niet met een goede voornemen.

---

## 4. Gebruiksvriendelijkheid & adoptie

De doelgroep is "Groei-Gerard, DGA, 30 fte" en "Operations-Olga". Zij openen geen leeg canvas. Ontwerp daarom voor twee heel verschillende gebruikers:

### 4.1 De bouwer (Stroomlijn zelf, 1–3 personen)

Die mag n8n's volledige complexiteit hebben. Optimaliseer hier voor bouwsnelheid: een eigen bibliotheek van herbruikbare sub-workflows, een `custom/`-map met Stroomlijn-nodes (de Dockerfile is er al op ingericht via `N8N_CUSTOM_EXTENSIONS`), en een generator die een template met klantparameters uitrolt.

### 4.2 De klant — dit is het echte product

De klant hoort **nooit** een canvas te zien. Wat de klant nodig heeft:

1. **Eén overzichtsscherm in gewone taal.** "Offerte-robot — draait — laatste 24 uur: 12 offertes verstuurd, 0 fouten." Geen nodes, geen JSON, geen technische termen.
2. **Goedkeuren vanaf de telefoon.** Human-in-the-loop als eerste-klas functie: "AI heeft dit antwoord opgesteld — versturen / aanpassen / afwijzen." Dit is wat AI-automatisering acceptabel maakt voor een ondernemer die bang is voor fouten, en het is precies waar de "uitlegbaar & transparant"-kernwaarde uit hoofdstuk 2 concreet wordt.
3. **Foutmeldingen die een mens begrijpt.** Niet `HTTP 401 van api.moneybird.nl`, maar: "De koppeling met Moneybird is verlopen. Klik hier om opnieuw te koppelen." Met een knop die het oplost. De engine doet dit al deels goed (`Node 'Verrijk order' faalde: ...`, `Credential 'X' niet gevonden in de kluis`) — trek die lijn door naar alle foutpaden.
4. **Een pauzeknop.** Vertrouwen komt van omkeerbaarheid. Als de ondernemer een workflow met één klik stil kan zetten, durft hij hem aan te zetten.
5. **Rollen.** Eigenaar ziet en wijzigt; medewerker ziet alleen status en goedkeurstaken.
6. **Testen met echte data zonder gevolgen.** Een dry-run die laat zien wát er zou gebeuren voordat het gebeurt. Voor een flow die facturen verstuurt is dit geen luxe.

### 4.3 Het ROI-dashboard — de belangrijkste schermweergave die er is

Toon per workflow: aantal keer uitgevoerd, geschatte bespaarde tijd, en de vertaling naar euro's. Twee redenen:

- Het bedrijfsplan belooft "5–20 uur/week bespaard per proces" (hoofdstuk 3). Dat is nu een verkooppraatje. Met een dashboard wordt het een bewezen feit.
- Het is het verlengingsgesprek voor Managed Automation. "Dit abonnement kost €1.200 en bespaarde afgelopen kwartaal 94 uur" wint elke opzeggingsdiscussie. Het plan mikt op >90% retentie — dit dashboard is het instrument dat dat haalbaar maakt.

### 4.4 Taal

De Nederlandstalige node-labels in de engine zijn een echt voordeel. n8n, Make en Zapier zijn Engelstalig en dat is een reële drempel voor het segment onder de 50 fte. Trek dit consequent door: NL-templatenamen, NL-foutmeldingen, NL-documentatie, NL-support.

---

## 5. Actiegericht prioriteitenplan — Top 5

Gerangschikt op impact × haalbaarheid, uitgaande van ~1,5 fte.

### #1 — Beslis en documenteer de platformstrategie
**Impact: zeer hoog · Inspanning: 1 dag · Kosten: €0**

Schrijf één A4 vast: n8n is de motor voor klantwerk tot de gedefinieerde trigger (§1.4); de eigen engine wordt de klantschil, geen n8n-vervanger. Vraag tegelijk de n8n embed-licentieofferte op en leg de licentieroute vast (per-klant self-hosted vs. embed). Dit besluit bepaalt alle andere prioriteiten, kost bijna niets, en niet nemen kost maanden verspilde engineering.

### #2 — Beveiligings- en betrouwbaarheidsbasis op de control plane
**Impact: zeer hoog · Inspanning: 1–2 weken · Blokkeert alles wat erna komt**

In volgorde:

1. Auth op de API (minimaal API-key + sessie) en `cors({ origin: true })` vervangen door een expliciete allowlist. *Vandaag te doen, en zonder dit mag er geen klantcredential in.*
2. Volledige headers + raw body doorgeven aan de webhook-payload, plus HMAC-verificatie per bron.
3. Executierecord aanmaken bij `202`, niet pas na afloop; status bijwerken tijdens de run.
4. Retry met exponentiële backoff + idempotency-key in de runner.
5. Retentiebeleid en veldmaskering op executie-logs (AVG, §3.2).
6. `tenantId` daadwerkelijk afdwingen op elk repository-pad.
7. CI die tests en typecheck platformonafhankelijk draait.

### #3 — Credentialmodel naar OAuth2 met gestructureerde typen
**Impact: zeer hoog · Inspanning: 1–2 weken**

Dit is de enige echte blokkade voor de integratieroadmap. Nodig: credentialtypen (API-key / basic / OAuth2), refresh-tokenafhandeling met automatische verversing, scopes, expiry, per-tenant scoping, en een herkoppel-knop in de UI voor als een token vervalt. Zonder dit is Moneybird, Exact, Microsoft 365 en Google Workspace allemaal onbereikbaar — en dat is de hele markt.

### #4 — De eerste vijf NL-templates als productiepakketten
**Impact: hoog · Inspanning: 3–5 weken · Dit is de omzetmotor**

Bouw templates 1 t/m 5 uit §2.2 compleet af: op n8n, met documentatie, demo-data, foutmeldingen in gewone taal en een vaste prijs per pakket. Dat verlaagt de bouwtijd per klant structureel (marge-effect direct zichtbaar op de ~60–70% projectmarge uit hoofdstuk 8) en maakt de verkoop concreet: je laat een werkende demo zien in plaats van een concept te beschrijven.

Begin met **Moneybird + Mollie** — laagste bouwkosten, hoogste dekking in de ICP.

### #5 — Klantportaal met ROI-dashboard en goedkeurstap
**Impact: hoog · Inspanning: 3–4 weken · Dit is wat MRR vasthoudt**

Eén scherm per klant: welke automatiseringen draaien, wat leverden ze op, wat wacht op goedkeuring, en een aan/uit-knop. Mobiel bruikbaar. Dit is het enige stuk eigen software dat de klant ooit ziet — en daarmee het enige stuk waar eigen bouw evident meer waard is dan n8n's editor. Het draagt direct bij aan de >90% retentiedoelstelling en aan de NPS >50 uit hoofdstuk 17.

---

### Direct daarna (net buiten de top 5)

6. **Peppol/e-facturatie als afgebakende dienst** — vanwege de 2027/2028-deadline is de timing hier commercieel gunstiger dan de technische inspanning suggereert. Kan naar #3 opschuiven zodra de NL-implementatiekeuze definitief is.
7. **Compliancepakket** — verwerkersovereenkomst, subverwerkersregister, NIS2-leveranciersantwoord, AI Act-documentatie. Eén week werk, wint aanbestedingen.
8. **Engine-hardening** als het eigen spoor doorgaat: itemmodel, merge-node, cron-trigger, functies in de expressietaal, strikt-boolean Als/anders, node-id's in plaats van namen in expressies.

---

## Samenvattend

De techniek is beter dan het bedrijfsplan nodig heeft, en de commercie is verder dan de techniek ondersteunt. De n8n-stack is productiewaardig en gemeten; de eigen engine is netjes maar functioneel nog ver van klantwerk; en de control plane heeft een gat (geen auth, open CORS) dat gedicht moet zijn vóór er één klantcredential in gaat.

De grootste winst zit niet in meer engine, maar in het sluiten van de beveiligingsbasis, het credentialmodel dat integraties überhaupt mogelijk maakt, en vijf afgemaakte Nederlandse templates die je als vaste-prijspakket kunt verkopen.
