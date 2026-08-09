# e-Boekhouden.nl en SnelStart — API-onderzoek

*Input voor taak 7. Onderzocht op 2026-08-08. Bronnen: de OpenAPI-spec van
e-Boekhouden (live opgehaald), gearchiveerde SnelStart-docs (2020–2021,
de live docs zitten achter een login) en live probes tegen beide API's.*

## e-Boekhouden.nl (REST)

| | |
|---|---|
| Basis | `https://api.e-boekhouden.nl/v1` — **België is een apart domein**: `api.e-boekhouden.be` (`SECURITY_011` als je het verkeerde pakt) |
| Spec | `https://api.e-boekhouden.nl/openapi/v1.json` (OpenAPI 3.1.1, normatief) |
| Auth | Twee stappen: `POST /v1/session` met `{accessToken, source}` → `{token, expiresIn}`. Daarna `Authorization: <sessietoken>` |
| Sessie sluiten | `DELETE /v1/session` → 204 |

**Valkuilen die de implementatie raken:**

- `source` heeft `maxLength: 10` en pattern `^[\w_ ]{1,10}$`. `"Stroomlijn"` past precies; `"Stroomlijn AI"` niet.
- **De docs spreken zichzelf tegen over de header:** de Quick Start zegt `Authorization: SESSION_TOKEN` (kaal), het `securitySchemes`-blok zegt `Bearer {token}`. Live probing onderscheidt niet (beide geven `SECURITY_010`). Volg de Quick Start en verifieer met het eerste echte token.
- `expiresIn` staat niet gedocumenteerd — **uitlezen, niet hardcoden**.
- Er is een lockout op mislukte sessie-aanmaak (`lockoutMinutes` in de foutbody). Geen retry-loop op `/v1/session`.
- **Geen administratie-selector.** Geen header, geen queryparameter. Het token hoort bij één administratie → per klant één token opslaan.
- **Rate limits zijn niet gepubliceerd**; geen quota-headers, geen 429 in de spec. Dit is een reëel risico voor een doorvoergevoelig platform — schriftelijk opvragen vóór volume.
- **Geen `modifiedOn`-filter.** Delta-sync kan alleen op boekdatum, niet op "gewijzigd sinds". Betrouwbare tweewegsync betekent periodiek volledig ophalen en zelf diffen.

**Endpoints die we nodig hebben:** `/relation` (POST vereist alleen `name`),
`/mutation` (POST vereist `type`, `date`, `ledgerId`; `type` is `"1"`–`"7"`, waarbij
`2` = verkoopfactuur verstuurd), `/invoice` (aparte facturatiemodule, vereist
`relationId`, `termOfPayment`, `templateId`, `items`), `/ledger` + `/ledger/balances`.

**Paginering:** `limit` (default 100, max **2000**) + `offset`, envelope
`{items, count}`. Let op: de `example`-blokken in de spec tonen PascalCase, de
schema's camelCase — de live API geeft **camelCase**.

**Filters:** eigen syntax, geen OData — `?name[like]=%25x%25`,
`?date[range]=2025-01-01,2025-12-31`. Eén filter per parameter.

**Fouten:** consistent `{type, code, title, status, traceId}` met ~250
gedocumenteerde codes en betekenisvolle HTTP-statussen. Herstelpad:
`SECURITY_010` → nieuwe sessie → retry.

## SnelStart B2B API

| | |
|---|---|
| Basis | `https://b2bapi.snelstart.nl/v2` |
| Token | `POST https://auth.snelstart.nl/b2b/token` |
| Levensduur | `expires_in: 3599` (gedocumenteerd) |

**De OAuth2 is niet standaard.** Er is **geen authorization URL**, geen
`authorization_code` en geen `client_credentials`. Twee grant types:
`grant_type=clientkey&clientkey={koppelsleutel}` (aanbevolen), of
`grant_type=password` met het gedecodeerde base64-paar uit diezelfde sleutel.
Geen scopes.

**Twee onafhankelijke sleutels** — dit raakt ons secrets-model:

| Sleutel | Herkomst | Reikwijdte |
|---|---|---|
| Koppelsleutel | de klant | één administratie |
| `Ocp-Apim-Subscription-Key` | ons partneraccount | de API als geheel |

Beide headers zijn verplicht: `Authorization: Bearer {token}` **plus**
`Ocp-Apim-Subscription-Key`. Vergeet je de tweede, dan geeft de Azure-gateway een
401 die eruitziet als een auth-fout.

**Wat SnelStart "oAuth" noemt** is iets anders: een activatielink
(`https://web.snelstart.nl/couplings/activate/{appShortName}?referenceKey=…`) plus
een **webhook** waarop de koppelsleutel binnenkomt. Verplicht voor productie.
**Bij een mislukte webhook volgt géén retry** — mis je hem, dan moet de klant
opnieuw activeren. Let ook op `ActionType: "Regenerate"`: sleutels roteren.

**Paginering:** OData `$top` (max **500**) + `$skip`. De respons is een **kale
array zonder metadata** — doorpagineren tot een pagina niet vol is, wat
race-gevoelig is bij data die tijdens het pagineren verandert. Propertynamen zijn
UpperCamelCase en case-sensitive; OData-keywords lowerCamelCase.

**Delta-sync werkt hier wél:** `$filter=ModifiedOn gt datetime'…'`.

**Rate limits (per administratie, gedocumenteerd):** productie 500/min,
5.000/uur, 50 gelijktijdig. Hierop kun je ontwerpen — anders dan bij
e-Boekhouden.

**Fouten:** vrijwel alles is HTTP 400 met codes `{RES}-{0000}` (`REL-0001`,
`ALG-0103`, …). Je kunt niet op statuscode routeren; de body moet geparsed.

**Toegangsvoorwaarden die de planning raken:** certificering verplicht voor
productie, €250 eenmalig voor het omzetten van een testsleutel, minimaal een week
testperiode met een echte gebruiker, en de klant heeft SnelStart InZicht of
InControle nodig. Reken op weken, niet dagen.

## Wat vóór de bouw geverifieerd moet worden

1. **e-Boekhouden:** kaal token of `Bearer`-prefix in de `Authorization`-header.
2. **e-Boekhouden:** de sessie-levensduur en de rate limits — schriftelijk opvragen.
3. **SnelStart:** het exacte foutbody-formaat. De community-library verwacht drie
   verschillende vormen en noemt dat zelf inconsistent.
4. **SnelStart:** welke resource "verkoopfactuur aanmaken" is —
   `verkoopboekingen` (boekhoudkundig) of `verkooporders` (facturatiemodule).
   Hangt af van wat de klant afneemt.
5. **SnelStart:** de HTTP-verbs per resource en het CompanyInfo-pad; de officiële
   docs zitten achter een login.

Een gratis Test & Ontwikkelingsaccount (90 dagen) geeft toegang tot die docs.

## Gevolg voor het ontwerp

De twee API's zijn te verschillend voor één gedeelde query-abstractie: OData
tegenover een eigen filtersyntax, GUID's tegenover integers, envelope tegenover
kale array, bekende tegenover onbekende rate limits. De bestaande declaratieve
OAuth2-structuur dekt wél beide token-flows, mits die twee niet-standaard grant
types van SnelStart erin passen. Bouw per pakket een eigen connector op de
gedeelde `HttpClient` (retry, backoff, throttling) en deel niets op queryniveau.

## Stand na het inbouwen (augustus 2026)

Beide koppelingen zitten nu in het platform. Wat daarbij is vastgesteld — en
wat er nog steeds open staat:

### Wat de bouw heeft beslist

- **Ze passen niet in `OAuth2ProviderDefinition`, en dat is definitief.** De
  vorige alinea hield nog de mogelijkheid open dat de OAuth2-structuur beide
  token-flows dekt. Dat doet hij niet: die structuur beschrijft de
  authorization-code-flow met een browser-redirect, en die bestaat bij geen van
  beide. e-Boekhouden heeft een los token, SnelStart een koppelsleutel met een
  eigen grant type. Beide zitten daarom in de **credential-kluis**
  (`PUT /api/credentials/:name`), net als Mollie — niet in `oauth_connections`.
- **Namen van de geheimen:** `eboekhouden-api-token` en `snelstart-client-key`.
- **Verwijzing vanuit een workflow:** `connectionId: "credential:eboekhouden"`
  of `"credential:snelstart"`. Een uuid betekent OAuth2, het voorvoegsel
  `credential:` betekent kluis. Die splitsing zit op één plek
  (`resolveRequestTarget` in `apps/server/src/oauth/outbound.ts`); een tweede
  plek die dit afleidt is een plek waar een klant bij de verkeerde API uitkomt.
- **Isolatie loopt bij credentials via RLS, niet via het id.** Het id
  `credential:eboekhouden` is voor elke klant hetzelfde. De opzoekactie draait
  binnen `withTenant`, dus een graaf van klant A ziet de rij van klant B
  domweg niet. Er is een test die dat aantoont (`engine.test.ts`).
- **Sessietokens worden per proces gecachet** op `tenant:provider` tot even
  voor hun vervaldatum. Niet uit zuinigheid: e-Boekhouden kent een lockout op
  herhaalde loginpogingen, en een workflow die per stap een sessie opent, loopt
  daar vanzelf tegenaan.
- **SnelStart is "nog niet beschikbaar" zonder onze subscription key**
  (`STROOMLIJN_SNELSTART_SUBSCRIPTION_KEY`). Zonder die key antwoordt de
  Azure-gateway met een 401 die niet te onderscheiden is van een afgewezen
  koppelsleutel — de klant zou dan zijn eigen, juiste sleutel gaan zitten
  controleren.
- **België:** `STROOMLIJN_EBOEKHOUDEN_BASE_URL=https://api.e-boekhouden.be`.
  Dit staat per omgeving, niet per klant. Bedien je beide landen, dan is dit het
  eerste dat verbouwd moet worden.

### Wat nog steeds open staat

Punt 1 en 2 uit de lijst hierboven zijn **niet** opgelost, en dat kon ook niet:
daarvoor is een echt sandbox-account nodig.

1. **e-Boekhouden, kaal token of `Bearer`.** De implementatie stuurt het
   sessietoken **kaal** mee (de Quick Start), met `authScheme: 'bearer'` als
   omschakelaar in `EBoekhoudenConnector` en in
   `eboekhoudenAuthorization()`. **Wat u moet doen:** zet één echt API-token in
   het dashboard onder Koppelingen en druk op "Verbinding testen". Slaagt hij,
   dan klopt de kale vorm. Faalt hij met een 401 terwijl het token vers is,
   verander dan de standaard in `eboekhoudenAuthorization()` naar `'bearer'` —
   dat is één regel, en beide aanroepers volgen mee.
2. **e-Boekhouden, rate limits.** Nog steeds niet gepubliceerd. Vraag ze
   schriftelijk op vóór u volume gaat draaien; de motor heeft nu geen throttle
   op dit pad.
3. **SnelStart, verkoopfactuur.** De connector schrijft naar
   `verkoopboekingen`. Neemt een klant de facturatiemodule af en wil hij een
   verstuurbare factuur, dan is `verkooporders` de juiste resource. Dat is een
   uitbreiding, geen correctie.
