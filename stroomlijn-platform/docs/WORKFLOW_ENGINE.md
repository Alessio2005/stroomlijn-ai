# De workflow-motor: keuze, architectuur en migratie

*Taak 2 van het uitvoeringsplan — augustus 2026*

## 1. Het probleem in één alinea

Het platform draait op n8n. Dat mag, zolang Stroomlijn de workflows zélf
inricht: n8n is dan een intern gereedschap. Zodra klanten hun eigen workflows
gaan bouwen in een omgeving die wij aanbieden, mag het niet meer. De
[Sustainable Use License](https://docs.n8n.io/sustainable-use-license/) beperkt
gebruik tot "internal business purposes" en verbiedt expliciet het white-labelen
van n8n en het hosten ervan tegen betaling. Daarvoor is een aparte Embed-licentie
nodig. Het is dus geen grijs gebied en geen kwestie van hoe je het inricht — het
verdienmodel dat we willen, past niet onder deze licentie.

## 2. Wat er is afgewogen

| Kandidaat | Licentie | Waarom niet |
|---|---|---|
| **Node-RED** | Apache-2.0 ✓ | Twee blokkades. (1) Multi-tenancy bestaat niet: de aanbevolen aanpak is één instantie per gebruiker, omdat de Node.js-runtime single-threaded is en één slecht geschreven function-node de event loop van álle klanten blokkeert. Dat is precies hoe FlowFuse het commercieel doet. (2) De function-node draait klantcode in `node:vm`, en dat is volgens Node's eigen documentatie geen beveiligingsmechanisme; ontsnappingen zijn gepubliceerd. In een gedeelde SaaS is dat toegang tot andermans gegevens. |
| **Apache Airflow** | Apache-2.0 ✓ | Verkeerde vorm. DAG's zijn Python-bestanden die engineers schrijven en die in batch draaien. Onze triggers zijn webhooks met sub-seconde-verwachtingen en onze auteurs zijn boekhouders. Per klant dynamisch Python genereren is precies het probleem dat we willen vermijden. |
| **Temporal** | MIT ✓ | Uitstekend, maar het lost de andere helft op. Temporal is durable execution voor ontwikkelaars die code schrijven; het levert geen visuele bouwer, geen connectorcatalogus en geen tenant-model. Het is een kandidaat om later ónder onze node-semantiek te schuiven, niet een vervanging ervan. |
| **Activepieces** | MIT-kern, EE betaald | De sterkste "kopen"-kandidaat, en toch niet. De motor is MIT, maar juist wat wij nodig hebben — white-label embedding en projectrechten, oftewel multi-tenancy — zit in de betaalde Enterprise-editie. Dat verplaatst de factuur; het lost de licentie niet op. |
| **Windmill / Kestra** | AGPL-3.0 / EE-multi-tenancy | AGPL legt bronopenbaarmaking op aan gebruikers van een netwerkdienst. Kestra's multi-tenancy is een enterprise-functie. Beide vallen op hetzelfde af. |
| **Eigen motor** | Wij bepalen | Gekozen. Zie hieronder. |

## 3. De keuze: een eigen motor, achter een poort

`@stroomlijn/engine` is een eigen executiekern. Twee eigenschappen zijn bewust
anders dan bij alle bovenstaande alternatieven:

- **Een workflow is data, geen code.** Er is geen function-node, geen `eval`,
  geen `node:vm`. De expressietaal kan één ding: een waarde opzoeken via een pad
  (`{{ $json.factuur.bedrag }}`). Er is een test die aantoont dat `1 + 1` een
  fout geeft in plaats van `2`, en dat `$json.constructor` geweigerd wordt.
  Dit is niet alleen veiliger — het maakt ook dat een graaf te valideren en te
  redigeren is zonder hem uit te voeren.
- **De kern doet geen I/O.** Alles wat het netwerk raakt komt binnen als functie
  (`NodeServices`). Wat een workflow kan bereiken bepaalt het Control Plane, niet
  de graaf.

De editor wordt React Flow (`@xyflow/react`), MIT, vrij voor commercieel gebruik.
De Pro-tier is ondersteuning en voorbeelden, geen licentievereiste.

> **Wat dit terugdraait, en waarom dat klopt.** In augustus 2025 is de eigen
> prototype-engine juist wég­gehaald met de motivering "workflows worden door
> Stroomlijn ingericht, niet door de klant". Die redenering was toen goed. Het
> product verandert nu van bureau naar SaaS, en daarmee vervalt de premisse.
> Wat we terugbouwen is bovendien geen prototype met 7 nodes: het is een kern met
> validatie, takken, herpogingen, onderbreken/hervatten en stapregistratie.

### De poort

`WorkflowEngine` (`apps/server/src/engine/port.ts`) is het koppelvlak. Twee
implementaties draaien naast elkaar:

- `N8nEngine` — gedrag-behoudende adapter over de bestaande `N8nClient`. Alles
  wat Stroomlijn zelf heeft ingericht blijft hier draaien. Dat is legaal: n8n is
  dan een intern gereedschap.
- `StroomlijnEngine` — de eigen motor, in het Control Plane-proces.

De keuze staat per workflow in `workflows.engine`. Geen omgevingsvariabele, geen
vlag per tenant. Migreren is daardoor rijen omzetten in plaats van een moment
waarop alles tegelijk over moet.

## 4. Hoe de bestaande onderdelen aansluiten

**Webhook-ingress.** Ongewijzigd tot aan het doorzetten. Slug opzoeken →
handtekening over de ruwe bytes → idempotentie → executie wegschrijven → `202`
terug → dán pas de motor. Alleen de laatste stap is nu
`engines.for(workflow).deliverWebhook(...)`. Een endpoint zonder gekoppelde
workflow is de oude n8n-inrichting en blijft precies werken zoals het werkte.

**OAuth2-kluis.** Het principe blijft: de graaf bevat alleen het id van een
koppeling, nooit een token. Wat verdwijnt is een omweg. n8n is een apart proces
en moest daarom via `/internal/connectors/{id}/…` met een servicetoken bij ons
aankloppen. De eigen motor draait ín het Control Plane en vraagt de kluis
rechtstreeks. Beide paden lopen sinds deze taak door dezelfde module
(`oauth/outbound.ts`), zodat er één plek is die bepaalt welk token waarheen gaat.

Er is één controle bijgekomen die bij n8n niet nodig was: `connector.request`
weigert een koppeling die niet van de eigen tenant is. Zonder dat zou het raden
van een uuid genoeg zijn om met andermans boekhouding te praten. Er is een test
die dat aantoont.

**Goedkeuringen.** Bij n8n wachtte een node en werd hij hervat via een
resume-URL. De eigen motor onderbreekt en schrijft de volledige tussenstand weg
in `executions.resume_state`. Er wacht dus geen proces; een herstart van de
server midden in een wachtende workflow kost niets.

**Executiesynchronisatie.** `POST /api/executions/sync` slaat workflows over
waarvan de motor zijn stand zelf wegschrijft. Zonder die uitzondering zou de
verbruiksfacturatie van taak 5 dubbel tellen.

**Het dashboard.** Ongewijzigd. Er zijn velden bijgekomen (`engine`, `editable`,
`engineState`) en er zijn endpoints bijgekomen; er is niets weggehaald.

## 5. Wat er nieuw is voor de klant

`GET /api/executions/:id/steps` geeft per node terug wat er gebeurde, hoe lang
het duurde, hoeveel pogingen er nodig waren en — belangrijk — waaróm een stap is
overgeslagen. Dat is wat n8n ons nooit gaf. Bij een filter dat tegenhield staat
er nu letterlijk "Gestopt: Bedrag onder de drempel van 1000 euro" in plaats van
een executie die zonder uitleg op `success` staat.

## 6. Migratiestrategie

De volgorde is per klant en per workflow, en op elk punt terug te draaien.

**Fase 0 — nu klaar.** Schema, poort, motor en tests staan. Er is nog niets
gemigreerd: elke bestaande workflow staat op `engine = 'n8n'` en gedraagt zich
identiek.

**Fase 1 — nieuwe automatiseringen op de eigen motor.** Alles wat er vanaf nu bij
komt wordt een graaf. Dat levert draaitijd op in productie zonder dat er iets
bestaands verplaatst wordt. Meetpunt: een maand zonder motor-gerelateerde
storingen.

**Fase 2 — per workflow overzetten.** Voor elke bestaande n8n-workflow: bouw de
graaf, maak hem aan (staat op inactief), koppel een tweede webhook-endpoint,
laat beide een week meelopen en vergelijk de uitkomsten. Daarna het oude
endpoint intrekken. De klant merkt niets, want het adres dat de leverancier kent
is óns adres — de slug verandert niet als je hetzelfde endpoint omhangt naar de
nieuwe workflow.

**Fase 3 — de editor.** React Flow op `GET /api/engine/nodes` en
`PUT /api/workflows/:id/graph`. Pas dán is de belofte "klanten bouwen zelf" waar
te maken, en pas dán is de licentiekwestie ook praktisch relevant.

**Fase 4 — n8n uit.** Zodra er geen workflow meer op `engine = 'n8n'` staat,
kunnen de motor, Redis en de bijbehorende infrastructuur weg. `vendor/n8n` mag
dan uit de ontwikkelomgeving. Tot die tijd blijft alles staan.

## 7. Wat bewust nog niet af is

- **`http.request` staat standaard uit.** Zonder allowlist doet die node niets.
  Dat is de veilige stand: de klant stelt de URL in en de motor draait in ons
  netwerk. Een hostnaam-allowlist sluit DNS-rebinding niet uit; dat vraagt een
  uitgaande proxy en hoort bij taak 4.
- **Er is nog geen wachtrij.** Een run gebeurt in het proces dat de webhook
  aannam, na het `202`-antwoord. Dat is prima tot enkele tientallen executies per
  seconde en veel eenvoudiger dan een worker-architectuur die nog niemand nodig
  heeft. Het koppelvlak staat een wachtrij toe zonder de motor aan te raken.
- **Er is geen tijdgestuurde trigger.** Er is geen scheduler in de server (dat
  is ook bevinding 4 uit de Go-to-Market-audit); die komt bij taak 5, en
  `trigger.schedule` kan er dan bovenop.
- **De nodecatalogus is klein.** Negen typen: webhook, handmatig, velden zetten,
  filter, splitsen, koppeling aanroepen, HTTP, goedkeuring, logregel. Elke
  connector die erbij komt is een parameterset op `connector.request`, geen nieuw
  stuk motor.

## 8. Bewijs

- 285/285 tests groen, waarvan 40 op de motorkern en 10 integratietests die de
  hele keten afleggen: webhook binnen → filter → koppeling met tokeninjectie →
  goedkeuring → hervatten → stappen in de database.
- Aangetoond in tests: de expressietaal voert geen JavaScript uit; de
  prototypeketen is onbereikbaar; een graaf van tenant A kan de koppeling van
  tenant B niet gebruiken; `http.request` blijft dicht zonder allowlist.
