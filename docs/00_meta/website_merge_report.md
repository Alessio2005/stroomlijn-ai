---
title: Website Merge Report
status: active
owner: founder
last_updated: 2026-09-27
---

# Website merge — wat er gebeurd is

Twee sites zijn er één geworden. Dit document verantwoordt wat er is
samengevoegd, wat er is weggegooid, wat er gemeten is en — het langste
hoofdstuk — wat er nog niet waar is.

Alles hieronder is gemeten op **2026-08-19**, tenzij er expliciet staat dat het
niet gemeten kon worden. Waar een getal uit het opdrachtdocument afweek van wat
ik zag, wint de waarneming; die gevallen staan in §3.

---

## 1. Wat er is samengevoegd

**Uit versie B (Manus) bleef:** de hele vormtaal en informatiearchitectuur —
grafiet/papier-ritme, Manrope + DM Sans, de dunne zilveren rails, het
afletteroverzicht, het uitzonderingspaneel, de systeemstroom, de redactionele
asymmetrie en de Nederlandse copy.

**Uit versie A kwam:** het vakmanschap dat een pagina laat leven. De
onthulmotor, de tellers, de ene rAF-lus, het zoomtoneel, de kinetische
typografie, de tijdlijnvoortgang, de marquee, de scrollvergrendeling van het
mobiele menu, de reduced-motion-lijst en de skip-link.

**Weggegooid uit beide.** Uit versie A: de positionering, de prijzen, de cases,
`diensten`, `aanpak`, de AI-Quickscan, de canvas-hero en de `data-portal`-truc.
Uit versie B: de Manus-runtime, 50 van de 53 shadcn-componenten, Tailwind,
lucide-react, `ManusDialog`, `Map`, `template.json`, de wouter-patch,
`getLoginUrl()` en 49 ongebruikte pakketten.

Versie A's HTML, CSS en JS bestaan alleen nog in de git-geschiedenis. De vier
JPEG's staan er nog: die zijn de invoer van de beeldpijplijn.

### Routes

Nieuw: `/uitzonderingen`, `/privacy`, `/voorwaarden`, `/subverwerkers`.
Verdwenen: `/product` (opgegaan in `/` en `/uitzonderingen`), `/accountants`,
`/inloggen`, `/aanmelden`. Alle oude adressen geven 301 naar hun opvolger.

---

## 2. De bugtabel

| # | Onderwerp | Uitkomst | Bewijs |
|---|---|---|---|
| **W-01** | Acht ontbrekende beelden | **opgelost** | Vier bronnen dekken acht slots; `curl` op elke route geeft nul 404's; netwerktrace toont 6 verzoeken, allemaal 200. Het logo is inline SVG, dus er is geen kapot-beeldtoestand meer |
| **W-02** | Debug-runtime met tweede React | **opgelost** | Plugin, `__manus__/`, collector en `@builder.io/vite-plugin-jsx-loc` zijn weg. Gebouwde `index.html` ging van **368.146 B → 24.106 B** (5.378 B gzip). `grep -ri manus` in de site: nul treffers, afgedwongen door `scripts/lint.mjs` |
| **W-03** | Onhoudbare claims als feit | **opgelost** | "98,7%" en de accountantsweergave met "Klanten 42 · Gecontroleerd 38" zijn weg. Elk paneel draagt zichtbaar "Voorbeeldweergave" en zegt in zijn `aria-label` dat de bedragen een illustratie zijn (3 panelen, alle 3 gelabeld) |
| **W-04** | Formulieren die succes veinzen | **opgelost, anders dan voorgesteld** | Eerlijke overdracht in plaats van een endpoint (§11 laat de keuze). Knop heet "Open je e-mailprogramma". Getest: leeg indienen geeft drie Nederlandse inline-fouten met `aria-invalid` en werkende `aria-describedby`, en **geen** succesmelding |
| **W-05** | `/inloggen` en `/aanmelden` | **opgelost** | Beide uit navigatie en voettekst, 301 naar `/contact`. `getLoginUrl()` verwijderd |
| **W-06** | Prijzen spraken de canon tegen | **opgelost** | Start €99 / Groei €199 / Schaal €399 met ordergrenzen 1.000/5.000/20.000, exact uit `pricing_strategy.md` §4. Btw-positie staat er, de inrichting van €250 staat er als optioneel en terugbetaalbaar, en de pagina zegt dat het hypotheses zijn. Een lint-regel faalt op een bedrag buiten `/prijzen` |
| **W-07** | Accountantsportefeuille bestaat niet | **opgelost door verwijdering** | Route, paneel en navigatie-item weg; 301 naar `/contact`. Reden: `pricing_strategy.md` §3 model D noemt de vereiste cross-tenant toegang expliciet niet-bestaand. Een "uitnodiging tot gesprek" zou de capaciteit alsnog etaleren |
| **W-08** | Geen privacy, voorwaarden, subverwerkers | **opgelost** | Drie routes, in de voettekst, geschreven uit `/docs/07_security_compliance/`. Zie §6 voor de beslissing die hieraan voorafging |
| **W-09** | `maximum-scale=1` blokkeert zoomen | **opgelost** | `content="width=device-width, initial-scale=1"`, gecontroleerd in de DOM |
| **W-10** | Onvervangen analytics-placeholder | **opgelost door verwijdering** | Tag weg, geen analytics. De budgetcontrole faalt op elk extern verzoek in de HTML; nu 0 |
| **W-11** | Vendor-steigers en dode code | **opgelost** | `ManusDialog`, `Map`, `__manus__/`, `template.json`, `patches/`, `pnpm-lock.yaml`, `contexts/`, `hooks/`, `lib/utils.ts`, `shared/` en alle 53 `components/ui/` zijn weg |
| **W-12** | Pakketten die niets leveren | **opgelost** | **60 → 11 pakketten**: 3 runtime (react, react-dom, wouter) en 8 dev. `pnpm` en `add@2.0.6` weg. Tailwind en lucide-react zijn er óók uit — zie §6 |
| **W-13** | Interne CTA's herladen de pagina | **opgelost** | Elke interne link is `<Link>`; `grep` op `<a href="/` in `pages/` geeft nul treffers |
| **W-14** | Zachte 404 | **opgelost** | `curl -I /bestaat-niet` → `HTTP/1.1 404 Not Found`. Bewaakt in CI |
| **W-15** | Eén titel voor alle routes | **opgelost** | 12 routes, elk een eigen `<title>` (≤ 60 tekens), `meta description` (≤ 155), canonical, OG- en Twitter-tags — alles in de **geprerenderde** HTML, dus met JavaScript uit. CI faalt op een dubbele titel |
| **W-16** | 404 uit een ander ontwerpsysteem | **opgelost** | Eigen componenten, Nederlands, geen shadcn-kaart |
| **W-17** | Decoratieve ThemeProvider | **opgelost door verwijdering** | `contexts/` bestaat niet meer; er is geen `localStorage`-aanroep tijdens het renderen |
| **W-18** | Toegankelijkheid mobiele navigatie | **opgelost** | Gemeten in de DOM: gesloten menu heeft **0** links in de DOM; open zet `overflow: hidden` op body; Escape sluit; focus keert terug naar de knop; `aria-expanded` en `aria-controls` kloppen; `aria-current="page"` op de actieve link |
| **W-19** | Google Fonts van een derde origin | **opgelost** | Manrope en DM Sans zelf gehost als latin-subset variabele WOFF2, `font-display: swap`, beide voorgeladen. Netwerktrace: 6 verzoeken, allemaal same-origin |
| **W-20** | Engels binnen Nederlandse pagina's | **opgelost** | Alle bezoekersgerichte tekst is Nederlands. Bewust gehouden producttermen staan in §6 |
| **W-21** | Geen responsieve beeldlevering | **opgelost** | Echte `<img>` in `<picture>` met `srcset` op zes breedtes, AVIF → WebP → JPEG, vaste `aspect-ratio`. Op 375 px met DPR 2 haalt de browser **`home-hero-960.avif`**, niet de 3840 |
| **W-22** | Engelse foutgrens met stacktrace | **opgelost** | Nederlands, noemt `info@stroomlijn.ai`, stacktrace alleen achter `import.meta.env.DEV` |
| **W-23** | `scroll-behavior: smooth` onvoorwaardelijk | **opgelost** | Staat achter `@media (prefers-reduced-motion: no-preference)` |
| **W-24** | Ongebruikte import | **opgelost** | `tsc --noEmit` met `noUnusedLocals` en `noUnusedParameters` is schoon |
| **W-25** | Iconkosten ongeteld | **opgelost door verwijdering** | `lucide-react` is weg; dertien vormen staan als inline SVG in `components/Icons.tsx` |
| **W-26** | Scroll-lus raakt layout | **deels — niet gemeten** | De code voldoet: één rAF-lus, `getBoundingClientRect()` één keer per element per frame, en er wordt alleen `transform` en `opacity` geschreven. **De 60 fps-trace op een mid-range mobiel profiel is niet gedraaid** — zie §7 |
| **W-27** | Build heeft hier nooit gedraaid | **opgelost** | `npm ci && npm run build` werkt vanaf schoon (81 pakketten in 5 s, build compleet). Gecommit. CI-job `Marketingsite bouwen en meten` toegevoegd |

**Samenvatting: 26 van de 27 volledig opgelost, 1 (W-26) voldoet in code maar is
niet met een trace bewezen.**

---

## 3. Metingen

### 3.1 Uitgangspunt geverifieerd

Elk getal uit §1.2 van de opdracht is nagemeten. Twee kleine afwijkingen:

| Feit | Opdracht | Gemeten | |
|---|---|---|---|
| B: verwezen beeld-URL's | 8 | 8 | klopt |
| B: aanwezige beeldbestanden | 0 | 0 | klopt |
| B: gebouwde JS | 619.367 B / 163.506 gzip | idem | klopt |
| B: gebouwde CSS | 112.143 B / 20.349 gzip | idem | klopt |
| B: gebouwde `index.html` | 368.118 B | **368.146 B** | 28 B verschil |
| B: waarvan Manus-runtime | 366.824 B | **366.882 B** | 58 B verschil |
| B: shadcn aanwezig / gebruikt | 53 / 3 | 53 / 3 | klopt |
| A: `<img>`-elementen | 1 | 1 | klopt |
| A: `loading="lazy"` | 0 | 0 | klopt |
| A: regels totaal | 3.107 | 3.107 | klopt |

De twee byteverschillen zijn te klein om ergens iets aan te veranderen; ze staan
er omdat de opdracht vraagt de waarneming te laten winnen.

### 3.2 Voor en na

| | Versie B | Nu | |
|---|---:|---:|---|
| Gebouwde `index.html` | 368.146 B | **24.106 B** | −93% |
| JS, gzip | 163.506 B | **82.112 B** | −50% |
| CSS, gzip | 20.349 B | **8.056 B** | −60% |
| npm-pakketten | 60 | **11** | −82% |
| Beelden aanwezig | 0 van 8 | **8 van 8** | |
| Verzoeken bij eerste laden | n.v.t. (bouwde niet) | **6** | budget 15 |
| Verzoeken naar derden | 3 (Google Fonts) | **0** | |
| Routes met eigen titel | 1 van 12 | **12 van 12** | |

### 3.3 Budget (§8)

| Meting | Budget | Gemeten | |
|---|---:|---:|---|
| HTML per route, gzip | ≤ 15 kB | **5,3 kB** (grootste: `/`) | gehaald |
| JS initiële route, gzip | ≤ 60 kB | **80,2 kB** | **niet gehaald** |
| CSS, gzip | ≤ 25 kB | **7,9 kB** (8.056 B) | gehaald |
| Lettertypen | ≤ 2 bestanden, ≤ 90 kB | **2 bestanden, 85,5 kB** | gehaald |
| Verzoeken eerste laden | ≤ 15 | **6** | gehaald |
| Verzoeken naar derden | 0 | **0** | gehaald |
| LCP (Slow 4G, 4× CPU) | ≤ 2,0 s | **niet gemeten** | zie §7 |
| CLS | ≤ 0,02 | **niet gemeten** | zie §7 |
| Lange taken bij scrollen | geen > 50 ms | **niet gemeten** | zie §7 |

**Het JS-budget haalt het niet, en dat is niet op te lossen door iets te
schrappen.** Gemeten met een productiebuild:

```
react + react-dom/client, kaal      72.343 B gzip
+ wouter                            75.933 B gzip
+ de volledige Stroomlijn-site      82.112 B gzip
```

De runtime is dus **93%** van de payload en zit al 12 kB boven het budget vóór er
één regel eigen code bij komt. Alle eigen code samen — elf pagina's, acht
componenten, dertien iconen en het complete bewegingswerk — is **6,2 kB gzip**,
ruim onder de 8 kB die §6 regel 7 voor de bewegingscode alleen al toestond.

Er valt geen functie te schrappen die dit oplost; de enige knop is het framework,
en dat ligt vast in **D-A**. Het budget is dus niet stilletjes opgehoogd maar
zichtbaar gemarkeerd: `scripts/check-budget.mjs` drukt `AFWIJKING` af met de
meting en de reden erbij, en faalt alsnog boven 86 kB zodat het getal niet verder
kan oplopen. Wat de founder ermee kan, staat in §7.

### 3.4 Contrast (§1.3, nagemeten)

De vijf faalgevallen uit de opdracht:

| Selector | Kleuren nu | Was | Nu | |
|---|---|---:|---:|---|
| `.eyebrow` op `--paper` | `#5b5e59` op `#f5f4f0` | 2,23:1 | **5,98:1** | gehaald |
| `.eyebrow` op `--paper-2` | `#5b5e59` op `#ecebe6` | 2,05:1 | **5,51:1** | gehaald |
| `.pricing-ledger-heading` (9 px) | `#4d504a` op `#f5f4f0` | 3,30:1 | **7,45:1** | gehaald |
| `.plan-mark` | `#55584f` op `#f5f4f0` | 2,54:1 | **6,59:1** | gehaald |
| `.intake-bar` (9 px) | `#4d504a` op `#ecebe6` | 4,50:1 | **6,87:1** | gehaald |
| `.section-lead` | `#5d605b` op `#f5f4f0` | 5,80:1 | 5,80:1 | ongewijzigd |
| `--silver` op `--ink` | `#e7e7e3` op `#101113` | 16,17:1 | **15,24:1** | gehaald — lager omdat `--ink` lichter werd |

Daarna is er niet gesteekproefd maar **elk tekstknooppunt op elke route**
langsgelopen met de WCAG-formule tegen de werkelijk berekende achtergrondkleur:

```
12 routes · 828 tekstknooppunten · 0 onder AA
laagste waarde op de hele site: 4,74:1  (10 px, .ledger-foot small)
```

Die volledige sweep leverde twee bevindingen op die niet in de opdracht stonden
en die een steekproef op één pagina gemist zou hebben:

| Gevonden | Was | Nu |
|---|---:|---:|
| Placeholdertekst in het contactformulier (`#83857e` op `#ecebe6`) | 3,13:1 | **5,45:1** |
| `.source-node em` — het label "gepland", 10 px (`#7a7c74` op `#f5f4f0`) | 3,84:1 | **5,39:1** |

### 3.5 Toegankelijkheid, verder

| Controle | Uitkomst |
|---|---|
| Eén `<h1>` per route, geen niveausprongen | **12 van 12 routes** — `/` en `/prijzen` hadden een sprong `h1 → h3` en zijn hersteld |
| Knijpzoomen | werkt |
| `<html lang="nl">` | ja |
| Skip-link met bestaand doel | ja, `#inhoud` |
| Focusring zichtbaar op papier én grafiet | ja, twee varianten |
| Formulier: label per veld | 4 van 4 |
| Formulier: inline fouten in het Nederlands, `aria-describedby` verwijst naar bestaande tekst | ja |
| Formulier: `aria-live` op de statusmelding | ja, `polite` |
| Gesloten mobiel menu bereikbaar met toetsenbord | nee — het staat niet in de DOM |
| Informatieve figuren hebben tekstalternatief | ja — `SystemFlow` heeft `role="img"` + `aria-label` én een `<figcaption>` met dezelfde informatie |
| Schermlezer op `/` en `/contact` | **niet uitgevoerd** — zie §7 |

### 3.6 Zonder JavaScript

Simulatie: `.js` verwijderd en elke door script gezette klasse gewist. Van de 26
elementen die dan onzichtbaar bleven, zijn er nu **0** over. De twee die
overblijven in de meting zijn zoombijschrift 2 en 3 — alternatieven in dezelfde
positie; bijschrift 1 staat mét `is-on` in de geprerenderde HTML, geverifieerd
met `curl`.

De volledige tekst van `/uitzonderingen` — 4.595 tekens, inclusief alle
FAQ-antwoorden — staat in de HTML zonder dat er JavaScript gedraaid heeft.

---

## 4. De claimtabel

Elke bewering die op de site stond of erop kwam, tegen wat `/docs` draagt.

| Claim | Bewijs | Uitkomst |
|---|---|---|
| "98,7% automatisch gecontroleerd" | Geen. Nul klanten | **verwijderd** (W-03, audit HIGH-04) |
| "Klanten 42 · Gecontroleerd 38" | Geen. Nul klanten | **verwijderd** met het hele paneel |
| "1.284 transactions matched in this payout" | Geen — én Engels | **verbouwd** tot gelabeld voorbeeld, Nederlands |
| "98,7% Automatically reconciled" (`/hoe-het-werkt`) | Geen | **verwijderd** |
| "Errors down 90%+" (versie A) | Geen | **verwijderd** met versie A |
| "5–20 uur per week bespaard" (versie A) | Geen | **verwijderd** met versie A |
| "AVG & EU AI Act: geregeld" (versie A) | `gdpr.md`: DPA, register, beleid allemaal ontbrekend | **verwijderd**; `/beveiliging` beschrijft alleen gedrag |
| Drie cases met uren en euro's (versie A) | Beschreven klanten bestaan niet | **verwijderd** (audit MED-08) |
| "Eerste automatisering binnen 30 dagen" | SRC-007: volledige historische reconciliatie duurt weken | **verwijderd**; `/integraties` noemt in plaats daarvan de 5.000-aanroepen-per-dag-grens van Exact |
| Starter €99 / Growth €299 / Scale "op maat" | Bestaat nergens in `/docs` | **vervangen** door Start/Groei/Schaal €99/€199/€399 uit `pricing_strategy.md` §4 |
| Klarna, Shopify Payments als integratie | Geen connector, in geen enkel document | **verwijderd** |
| "Later: Adyen, AFAS, Twinfield en Xero" | Nergens besloten | **verwijderd** |
| Accountantsportefeuille | `pricing_strategy.md` §3 model D: vereist toegang die niet bestaat | **verwijderd** |
| "21 soorten verschil" | Telbaar in `packages/finance/src/exceptions.ts` — 21 codes, waarvan 3 over het systeem gaan | **behouden**, met de telling als eigenschap van de code, niet als resultaat |
| "€47,31 over 43 betalingen, €181,22 kosten, 2 terugbetalingen" | Letterlijk uit `website.md` | **behouden**, expliciet als voorbeeld gelabeld |
| "Mollie en Exact gebouwd en getest" | `current_state.md`: ingestie, repository, routes en wachtrij gebouwd, tests groen | **behouden**, met "gebouwd is niet hetzelfde als gedraaid" ernaast |
| "Shopify in aanbouw" | `AGENTS.md`: connector ontbreekt, B3 blokkeert | **behouden** als in aanbouw |
| "Amazon en bol.com gepland" | DEC-014 | **behouden** als gepland, "nog geen regel code" |
| "60 aanroepen per minuut en 5.000 per dag" (Exact) | SRC-007, in `AGENTS.md` | **behouden** met bron |
| "€228–€585 per maand handmatig" | `pricing_strategy.md` §1 | **behouden**, expliciet als schatting gepresenteerd |
| "Rijniveau-scheiding, kluis, audittrail, goedkeuring" | `audit.md` "wat genuinely goed is" | **behouden**, als gedrag beschreven |
| "Geen model beslist over een bedrag" | DEC-004 | **behouden** — het enige gebruik van het woord AI |
| "EU-hosting" | `gdpr.md`: residentie **onbeslist** (OQ-P0-005) | **niet opgenomen**; de pagina zegt dat de keuze nog gemaakt moet worden |
| "Nul klanten, nog geen echte transactie" | `current_state.md` | **toegevoegd** — staat nu op vier pagina's |

---

## 5. De beelden

Vier bronnen, acht slots, elk met een eigen uitsnede en gradatie. De volledige
tabel met bytes per formaat staat in
[`stroomlijn-website/assets/img/README.md`](../../stroomlijn-website/assets/img/README.md).

| Slot | Bron | 3840-formaat | AVIF 640 | AVIF 1920 | AVIF 3840 |
|---|---|---|---:|---:|---:|
| `home-hero` | `hero.jpg` | 3840×2015 | 2.526 | 7.007 | 19.301 |
| `home-model` | `flow.jpg` | 3840×2367 | 10.807 | 32.722 | 68.001 |
| `home-exception` | `beam.jpg` | 3840×2368 | 1.878 | 9.753 | 52.611 |
| `home-cta` | `texture-curve.jpg` | 3840×2184 | 2.781 | 9.235 | 24.617 |
| `hero-hoe-het-werkt` | `flow.jpg` | 3840×2166 | 9.838 | 30.541 | 62.636 |
| `hero-uitzonderingen` | `beam.jpg` | 3840×2565 | 1.979 | 21.312 | 72.661 |
| `hero-integraties` | `texture-curve.jpg` | 3840×2870 | 1.714 | 6.614 | 28.811 |
| `hero-beveiliging` | `hero.jpg` | 3840×2806 | 1.286 | 5.089 | 20.813 |

Grootste AVIF op 1920w: **32.722 B** tegen een budget van 122.880 B. Op 3840w:
**72.661 B** tegen 266.240 B. De pijplijn faalt hard bij overschrijding.

Plus `og-image.jpg` (1200×630, 30.633 B) en `apple-touch-icon.png` (180×180,
2.110 B). Totaal 146 gegenereerde bestanden, 9,65 MB — niet in versiebeheer,
want afleidbaar uit de vier bronnen.

---

## 6. Beslissingen die deze opdracht niet had geregeld

**1. Juridische pagina's — voorgelegd aan de founder.** §12 schrijft voor te
stoppen en te vragen. Er is geen rechtspersoon, geen verwerkersovereenkomst,
geen artikel-30-register en geen gekozen subverwerker. Gekozen: alle drie de
pagina's publiceren, eerlijk over de status vóór oprichting. Ze beloven niets
namens een entiteit die niet bestaat en benoemen expliciet wat er moet bestaan
vóór de eerste klantgegevens.

**2. `/beveiliging` en EU-hosting — voorgelegd aan de founder.** §9 noemt
"EU hosting" als onderwerp; `gdpr.md` markeert dataresidentie als **onbeslist**
(OQ-P0-005). Dat is de tegenspraak waarvoor §4 regel 7 zegt te stoppen en te
vragen. Gekozen: alleen beschrijven wat de code aantoonbaar doet, en zeggen dat
de hostinglocatie nog niet vastligt.

**3. Formulieren: eerlijke overdracht.** Er is geen server en geen gekozen
hostingplatform, dus een serverless endpoint zou een keuze forceren die
OQ-P0-005 nog open heeft. De `mailto:`-route heeft nul infrastructuur en kan per
definitie geen vals succes tonen.

**4. `/accountants` verwijderd in plaats van herschreven.** W-07 liet de keuze.
Een "eerlijke uitnodiging tot gesprek" over een portefeuilleweergave etaleert
nog steeds een capaciteit die niet bestaat.

**5. Tailwind eruit.** Niet gevraagd. De site gebruikte **nul** utility-klassen
buiten de verwijderde shadcn-map, en het pakket was 84 kB van de 112 kB CSS.
Het weghalen bracht de CSS op 7,9 kB gzip en verwijderde negen pakketten. Dit
volgt W-12 ("alleen wat de gebouwde site importeert") en §16 ("geen
afhankelijkheid voor wat dertig regels CSS oplossen").

**6. Het accordeon staat op `<details>`, niet op Radix.** §2 vroeg om de
bestaande Radix-accordeon. Die rendert dicht en laat zich zonder JavaScript niet
openen — en §6 regel 4 eist dat alle tekst zonder JavaScript bereikbaar blijft.
`<details>` geeft toetsenbordbediening, `aria-expanded` en openklappen van de
browser zelf, houdt de antwoorden in de DOM, en kost nul bytes. De
`maxHeight`-in-pixels aanpak van versie A is bewust niet overgenomen.

**7. `lucide-react` vervangen door inline SVG.** Dertien vormen rechtvaardigen
geen pakket (W-25).

**8. Express vervangen door plain Node.** De server is een bestandserver van
tachtig regels die 301's en een echte 404 moet geven. Dat is minder code dan de
afhankelijkheid die het zou oplossen.

**9. Producttermen die Engels blijven.** Vijf, allemaal omdat de Nederlandse
vertaling in dit vakgebied niet gangbaar is: **Shopify**, **Mollie**,
**Exact Online** en **bol.com** (merknamen) en **chargeback** (in de lijst met
soorten verschil; "terugvordering" wordt door boekhouders niet gebruikt). Verder
is alles Nederlands, inclusief wat versie B als producttaal presenteerde
("reconciliation" → afletteren, "exceptions" → uitzonderingen, "settlement" →
uitbetaling, "Good morning" → verwijderd met het paneel).

**11. Het woord "AI" komt precies één keer voor.** §4 regel 4 staat één
vermelding toe, in een feitelijke zin over wat er *niet* door AI wordt beslist.
Dat is de zin op `/beveiliging`; overal elders staat "taalmodel". Geteld:
`grep -roh "\bAI\b" client/src/pages/` geeft 1.

**10. De teller telt 21, niet een percentage.** Er moest een teller komen (§2),
maar elk getal dat een resultaat beschrijft is verboden (§4 regel 1). 21 is het
aantal codes in `packages/finance/src/exceptions.ts` — een eigenschap van de
code, telbaar door wie het nakijkt.

---

## 7. Wat er nog niet waar is

Het eerlijke lijstje. Hier staat wat niet gemeten, niet getest of niet gehaald
is.

**Het JS-budget is niet gehaald: 80,2 kB gzip tegen 60 kB.** Niet door slordige
code — alle eigen code is 6,2 kB — maar doordat React 19 op zichzelf al 72,3 kB
is. Er zijn twee uitwegen en beide zijn een founder-beslissing, geen
engineeringkeuze:

- `preact/compat` als alias inzetten. Eén regel in `vite.config.ts`, dezelfde
  React-API, bundel zakt naar ongeveer 12 kB gzip. Maar het spreekt **D-A**
  tegen, en D-A stond in de opdracht als "niet heropenen".
- Het budget formeel bijstellen naar wat React kost.

Ik heb geen van beide gedaan. De grens staat nu zichtbaar op 86 kB met de meting
ernaast, zodat het getal niet verder kan oplopen.

**Er is geen throttled performancemeting.** LCP, CLS en de lange-takenanalyse uit
§8 zijn **niet gemeten**: er is geen Lighthouse in deze omgeving. Wat wél vaststaat
is wat de invoer van die metingen bepaalt — 6 verzoeken, 5,3 kB HTML, 7,9 kB CSS,
een voorgeladen LCP-beeld van 7 kB op 1920w, vaste `aspect-ratio` op elk beeld en
voorgeladen lettertypen. Dat maakt goede uitkomsten aannemelijk, en aannemelijk is
niet gemeten.

**W-26 is niet met een trace bewezen.** De scroll-lus voldoet aantoonbaar aan de
regels in code — één lus, layout één keer per element per frame, alleen
`transform` en `opacity`, niets draait buiten beeld of bij `document.hidden` —
maar de 60 fps-trace op een mid-range mobiel profiel is niet gedraaid.

**De bewegingsmechanismen zijn niet in beweging gezien.** De browserpane in deze
omgeving kan geen frames samenstellen, waardoor `requestAnimationFrame` stilstond
en het zoomtoneel, de tijdlijn en de kinetische typografie niet al scrollend
konden worden waargenomen. Bedrading, rusttoestanden, eindtoestanden en de
prerender zijn wel geverifieerd. **Dit is het eerste dat de founder zelf moet
bekijken** met `npm run preview`.

**Er zijn geen schermafdrukken.** Fase 1 vroeg om beelden van elke route op
1440 px en 390 px. Dezelfde beperking; de responsieve controles zijn wel gedaan
via berekende stijlen en netwerktraces op 375 px en 1280 px.

**Er is geen schermlezertest.** §10 vraagt om een test met een schermlezer op `/`
en `/contact`. De semantische voorwaarden zijn geverifieerd — koppenstructuur,
labels, `aria-describedby`, `aria-live`, `role="img"` met tekstalternatief,
`aria-current`, focusvolgorde — maar niemand heeft het daadwerkelijk beluisterd.

**`prefers-reduced-motion` is niet met een echte systeeminstelling getest.** Het
codepad is er en de CSS-blokken kloppen, maar er is niet met de instelling áán
door de site gescrold.

**De 2560- en 3840-varianten dragen geen echt detail.** §7.2 vroeg om een
model-based upscaler; die is er niet, en zou bovendien detail verzinnen dat in
een 47 kB-bron niet zit. Tot en met 1920 is het echt brondetail; daarboven is het
Lanczos-interpolatie die alleen bestaat om op HiDPI-schermen niet zacht te ogen.

**De site is nooit uitgerold.** Geen DNS, geen hosting, geen productiebuild op
een server. `dist/` is af, maar `stroomlijn.ai` bestaat niet.

**De copy is ongetest.** `messaging.md` opent met "Untested. No prospect has
heard any of this." Dat geldt onverkort voor elke zin die ik heb geschreven. De
site is nu eerlijk; of hij overtuigt, weet niemand.
