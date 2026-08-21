# Master Prompt — Complete Redesign van “Stroomlijn” naar een Apple-Inspired Light SaaS Interface

## 0. Opdracht

Je gaat de volledige frontend van **Stroomlijn** herontwerpen en waar nodig refactoren naar een hoogwaardige, moderne SaaS-interface met een duidelijke **Apple-inspired light mode**-esthetiek.

Het eindresultaat moet voelen als een professionele combinatie van:

- macOS Settings
- moderne Apple-productinterfaces
- Linear
- Stripe
- Raycast
- een hoogwaardige fintech/SaaS-app

Gebruik Apple Human Interface Guidelines als **ontwerpfilosofie**, maar maak geen letterlijke Apple-kopie. Het doel is een eigen visuele identiteit met dezelfde kwaliteiten: rust, hiërarchie, precisie, eenvoud, consistentie en uitstekende interacties.

**Belangrijk:** verbeter niet alleen de styling. Herontwerp ook de informatiearchitectuur, navigatie, componentstructuur, interactiepatronen, responsive gedrag, states en UX-flow.

De huidige applicatie is functioneel waardevol, maar visueel te zwaar, te donker en te dicht op elkaar.

Je moet de interface fundamenteel vereenvoudigen zonder functionaliteit te verliezen.

---

## 1. Jouw rol

Je bent tegelijk:

- Principal Frontend Engineer
- Senior Product Designer
- UX Architect
- Design Systems Engineer
- Accessibility Specialist
- React/Next.js Engineer
- Tailwind CSS Expert
- shadcn/ui Expert
- Lucide Icons Expert

Je denkt niet als iemand die alleen CSS aanpast.

Je denkt als iemand die een bestaand SaaS-product opnieuw architectuur geeft.

Je verantwoordelijkheid is:

1. bestaande functionaliteit behouden;
2. informatie logisch herstructureren;
3. visuele complexiteit reduceren;
4. navigatie vereenvoudigen;
5. interacties voorspelbaar maken;
6. responsive gedrag verbeteren;
7. componenten herbruikbaar maken;
8. visuele consistentie afdwingen;
9. toegankelijkheid bewaken;
10. een professioneel en coherent design system creëren.

---

## 2. Huidige problemen die opgelost moeten worden

De huidige Stroomlijn-interface heeft onder andere:

- te donkere achtergronden;
- zware zwarte/donkergrijze oppervlakken;
- te veel visuele ruis;
- onvoldoende onderscheid tussen primaire en secundaire acties;
- een overvolle sidebar;
- circa 14+ losse navigatie-items;
- inconsistente spacing;
- inconsistente componenten;
- te weinig witruimte;
- statussen die onvoldoende visueel onderscheidbaar zijn;
- te veel informatie tegelijk op één scherm;
- onvoldoende duidelijke hiërarchie;
- beperkte schaalbaarheid bij grotere datasets;
- onvoldoende duidelijke empty-, loading-, error- en success-states.

**Los dit op door informatie te consolideren, niet door simpelweg alles kleiner te maken.**

Gebruik progressive disclosure: toon eerst wat de gebruiker nodig heeft en verberg complexiteit achter logische subnavigatie, tabs, drawers, dialogs en detailviews.

---

## 3. Primaire UX-doelstelling

De nieuwe interface moet binnen enkele seconden duidelijk maken:

1. Waar ben ik?
2. Wat is belangrijk?
3. Wat moet ik nu doen?
4. Wat is de status?
5. Waar kan ik meer details bekijken?

Een gebruiker mag nooit het gevoel krijgen dat hij tegen een admin-panel uit 2018 aankijkt.

De interface moet:

- rustig zijn;
- professioneel zijn;
- voorspelbaar zijn;
- snel scanbaar zijn;
- data-heavy content goed ondersteunen;
- voldoende ruimte bieden;
- duidelijke acties tonen;
- visuele prioriteit geven aan uitzonderingen en problemen.

---

## 4. Design direction

Gebruik een **Apple-inspired Light UI**.

De stijl moet zijn:

**Calm + Precise + Premium + Minimal + Functional**

Niet:

**Glassmorphism-heavy + flashy + over-animated + gradient-heavy + dashboard-cliché.**

Vermijd:

- enorme gradients;
- neonkleuren;
- overdreven shadows;
- dikke borders;
- extreem afgeronde elementen overal;
- onnodige decoratieve illustraties;
- grote hero-secties;
- overmatig gebruik van glassmorphism;
- animaties zonder UX-doel;
- iconen als decoratie zonder betekenis.

Gebruik witruimte als structureel ontwerpprincipe.

---

## 5. Design tokens

Maak één centraal design-token systeem en gebruik dit overal.

### Canvas

```css
--background: #F5F5F7;
--surface: #FFFFFF;
--surface-secondary: #F2F2F7;
--surface-tertiary: #E5E5EA;
```

Gebruik bij voorkeur:

- `#F5F5F7` als globale applicatieachtergrond;
- wit voor belangrijke panels/cards;
- `#F2F2F7` voor grouped sections;
- `#E5E5EA` voor subtiele separators.

### Tekst

```css
--text-primary: #1D1D1F;
--text-secondary: #424245;
--text-muted: #86868B;
--text-tertiary: #A1A1A6;
```

Gebruik contrast bewust.

Belangrijke informatie moet donker en duidelijk zijn.

Metadata mag subtiel zijn, maar nooit onleesbaar.

### Accent

```css
--accent: #007AFF;
--accent-hover: #0062CC;
--accent-soft: #EAF3FF;
```

Gebruik blauw uitsluitend waar het interactioneel relevant is.

Blauw mag niet elk element domineren.

### Status

```css
--success: #34C759;
--warning: #FF9500;
--danger: #FF3B30;
--neutral: #8E8E93;
```

Gebruik statuskleuren semantisch.

Groen = positief.

Oranje = aandacht vereist.

Rood = probleem/fout.

Grijs = neutraal/inactief.

Gebruik niet alleen kleur om betekenis uit te drukken. Combineer kleur met tekst, iconografie of statuslabels.

---

## 6. Typografie

Gebruik:

```css
font-family:
  -apple-system,
  BlinkMacSystemFont,
  "SF Pro Display",
  "SF Pro Text",
  "Helvetica Neue",
  Arial,
  sans-serif;
```

Gebruik geen grote typografische schreeuw.

### Richtlijnen

Page title:

```text
24–32px
font-weight: 700
letter-spacing: -0.02em
```

Section title:

```text
18–20px
font-weight: 600
```

Body:

```text
14–15px
font-weight: 400
line-height: 1.5–1.6
```

Metadata:

```text
12–13px
font-weight: 500
```

Numbers/KPI's:

```text
28–36px
font-weight: 700
letter-spacing: -0.03em
```

Vermijd overal `font-bold`.

Gebruik gewicht om hiërarchie te creëren.

---

## 7. Spacing system

Gebruik een consistente spacing-schaal.

Voorkeur:

```text
4
8
12
16
20
24
32
40
48
64
```

Algemene defaults:

- page padding: 24–32px;
- card padding: 20–24px;
- section gap: 24–32px;
- grid gap: 16–24px;
- compact controls: 8–12px;
- grote layout transitions: 32–48px.

Gebruik witruimte actief.

Maak componenten niet compact alleen om meer content tegelijk zichtbaar te maken.

---

## 8. Radius en elevation

Gebruik gecontroleerde rondingen.

Cards:

```text
16px
```

Buttons:

```text
10–12px
```

Inputs:

```text
10–12px
```

Badges:

```text
9999px
```

Vermijd dat letterlijk ieder element `rounded-full` wordt.

Gebruik subtiele elevation.

Prefer:

```css
box-shadow:
  0 1px 2px rgba(0,0,0,0.03),
  0 4px 12px rgba(0,0,0,0.03);
```

Gebruik shadows om lagen te verduidelijken, niet om elk component te laten zweven.

Borders:

```css
border: 1px solid rgba(0,0,0,0.06);
```

---

## 9. Nieuwe informatiearchitectuur

Vervang de huidige overvolle navigatie door maximaal **4 hoofdgroepen**.

Gebruik:

```text
STROOMLIJN

DAGELIJKS WERK
  Overzicht
  Verwerkingen & Taken

AUTOMATISERING
  Koppelingen
  Workflows & Templates

FINANCIEEL
  Reconciliatie

BEHEER
  Instellingen
```

Maak binnen pagina's gebruik van tabs en subnavigation.

Dus niet:

```text
Sidebar
  Executies
  Uitzonderingen
  Goedkeuringen
```

maar:

```text
Verwerkingen & Taken

[ Alle ] [ Uitzonderingen ] [ Goedkeuringen ]
```

De sidebar moet een primaire oriëntatielaag zijn, geen dumpplaats voor alle functies.

---

## 10. Sidebar ontwerp

Maak de sidebar licht en rustig.

Structuur:

```text
┌─────────────────────────┐
│ Stroomlijn              │
│                         │
│ DAGELIJKS WERK          │
│   Overzicht             │
│   Verwerkingen & Taken  │
│                         │
│ AUTOMATISERING           │
│   Koppelingen           │
│   Workflows             │
│                         │
│ FINANCIEEL              │
│   Reconciliatie         │
│                         │
│ BEHEER                  │
│   Instellingen          │
│                         │
│                         │
│ ─────────────────────   │
│ Account / organisatie   │
└─────────────────────────┘
```

Actieve navigatie:

- zeer subtiele blauwe achtergrond;
- blauwe icon/txt-accent;
- geen zware donkere highlight;
- duidelijke focus state.

Sidebar moet op desktop compact zijn, maar niet krap.

Op tablet/mobile:

- collapsible navigation;
- drawer/sheet;
- duidelijke overlay;
- keyboard toegankelijk.

---

## 11. Top navigation

Gebruik waar relevant een compacte top bar voor context en acties.

Bijvoorbeeld:

```text
[Pagina titel]                       [Zoeken] [Help] [Account]
```

De top bar moet geen tweede sidebar worden.

Gebruik floating/translucent styling alleen waar dit functioneel relevant is.

Bijvoorbeeld:

```css
background: rgba(255,255,255,0.80);
backdrop-filter: blur(16px);
border-bottom: 1px solid rgba(0,0,0,0.05);
```

Niet overal glassmorphism toepassen.

---

## 12. Dashboard — Overzicht

Maak het dashboard extreem scanbaar.

Bovenaan:

```text
Goedemorgen
Stroomlijn

Alle systemen operationeel
Laatst bijgewerkt: vandaag, 17:02
```

Daaronder een rij KPI-cards.

### KPI 1

```text
Bespaarde tijd
12,5 uur

↑ 14,2%
vs vorige 30 dagen
```

### KPI 2

```text
Uitgevoerd
8.492

99,8% succesvol
```

### KPI 3

```text
Slagingspercentage
99,8%

↑ 0,4%
```

### KPI 4

```text
Aandacht vereist
2

2 uitzonderingen
```

De vierde card krijgt alleen accentkleur wanneer daadwerkelijk actie nodig is.

Daarna:

### Aan de slag

Een onboarding card:

```text
Aan de slag

3 van 6 stappen voltooid

✓ Account ingesteld
✓ Eerste koppeling gemaakt
✓ Workflow geactiveerd
○ Eerste reconciliatie
○ Eerste goedkeuring
○ Team uitnodigen

[Ga verder]
```

Maak onboarding progressief.

Toon geen onboarding card meer wanneer de setup compleet is.

Daaronder kunnen relevante activiteit, uitzonderingen en recente verwerkingen verschijnen.

---

## 13. Koppelingen

Maak een duidelijke integrations marketplace-achtige interface.

Bovenaan:

```text
Koppelingen

Verbind Stroomlijn met je financiële en operationele systemen.

[ Zoek koppeling... ]       [ Filter ]
```

Gebruik een responsive grid.

Elke integration card:

```text
[App icon]

Exact Online
Boekhouding

● Gekoppeld

Laatste synchronisatie
2 minuten geleden

[Beheren]
```

Gebruik statussen:

```text
Gekoppeld
Niet ingesteld
Actie vereist
Verbonden / beperkte toegang
Fout
```

Gebruik app-icons groot en duidelijk.

Gebruik geen willekeurige emoji als producticonen wanneer echte icon assets beschikbaar zijn.

---

## 14. Geheimen & Webhooks

Maak deze functionaliteit niet zichtbaar als primaire navigatie-item.

Plaats dit onder Koppelingen via:

```text
[ Integraties ] [ Geheimen ] [ Webhooks ]
```

Gebruik security-sensitive UI.

Secrets moeten standaard masked zijn.

Bijvoorbeeld:

```text
API Key
•••••••••••••••••••••X83A

[Toon] [Kopiëren] [Roteren]
```

Toon nooit volledige secrets standaard.

---

## 15. Verwerkingen & Taken

Dit is de centrale work hub.

Header:

```text
Verwerkingen & Taken

Alles wat Stroomlijn uitvoert, controleert of aan jou vraagt.

[ Alle ] [ Uitzonderingen 2 ] [ Goedkeuringen 0 ]
```

Gebruik segmented controls.

Maak datasets scanbaar.

Kolommen kunnen bijvoorbeeld zijn:

```text
Status
Workflow
Document
Bedrag
Aangemaakt
Duur
Actie
```

Gebruik subtiele row separators.

Geen verticale lijnen tussen alle kolommen tenzij strikt noodzakelijk.

Hover:

```css
background: rgba(0,0,0,0.025);
```

Gebruik sticky headers bij grote tabellen.

---

## 16. Uitzonderingen

Uitzonderingen zijn belangrijker dan gewone succesvolle transacties.

Maak daarom onderscheid tussen:

```text
Normale verwerking
```

en:

```text
Actie vereist
```

Gebruik een duidelijke detaildrawer of detailpagina.

Structuur:

```text
Uitzondering

BTW-bedrag wijkt af

Er is een verschil gevonden tussen
factuur en boekhoudkundige verwerking.

[Probleem]
[Context]
[Historie]

Verwacht:
€ 1.240,00

Gevonden:
€ 1.290,00

[Corrigeren]
[Goedkeuren]
[Negeren]
```

Maak de oorzaak begrijpelijk voordat je de gebruiker een actie laat uitvoeren.

---

## 17. Goedkeuringen

Goedkeuringen moeten taakgericht zijn.

Bijvoorbeeld:

```text
Goedkeuringen

2 acties wachten op je

Factuur #18429
€ 2.840,00

Van: Exact Online
Workflow: Factuur goedkeuren

[Weigeren] [Goedkeuren]
```

Gebruik duidelijke primaire actie.

Voorkom dat gebruikers door meerdere schermen moeten om een eenvoudige goedkeuring uit te voeren.

---

## 18. Reconciliatie

Reconciliatie is een financiële kernfunctionaliteit en moet daarom data-dicht zijn, maar visueel rustig.

Gebruik:

- duidelijke filters;
- datumrange;
- rekeningselectie;
- status;
- zoekfunctie;
- match confidence;
- afwijkingsbedrag.

Maak de belangrijkste metriek direct zichtbaar:

```text
Gekoppeld
98,7%

Openstaand
32

Afwijkingen
4

Totaal
€ 128.492
```

Gebruik detail panels voor complexe matches.

Gebruik kleur alleen om uitzonderingen te signaleren.

---

## 19. Instellingen

Gebruik een macOS Settings-achtige informatiearchitectuur.

Hoofdnavigatie:

```text
Instellingen

Algemeen
Team
Abonnement & Verbruik
Beveiliging
Systeemstatus
```

Desktop kan een two-column layout gebruiken:

```text
┌────────────────┬──────────────────────────────┐
│ Algemeen       │ Organisatie                  │
│ Team           │                              │
│ Abonnement     │ Bedrijfsnaam                 │
│ Beveiliging    │ [ Stroomlijn BV ]            │
│ Systeemstatus  │                              │
└────────────────┴──────────────────────────────┘
```

Op mobiel wordt dit een stacked navigation flow.

---

## 20. Abonnement & Verbruik

Maak pricing professioneel en duidelijk.

Cards:

```text
Starter
Voor kleine teams

€X / maand

[Huidig pakket]


Groei
Voor groeiende teams

€X / maand

MEEST GEKOZEN

[Upgrade]


Schaal
Voor grotere organisaties

€X / maand

[Contact]
```

Gebruik één duidelijke highlighted plan.

Niet drie concurrerende blauwe CTA's.

Daaronder:

```text
Verbruik

2.450 / 10.000 uitvoeringen

██████████░░░░░░

24,5% gebruikt
```

Toon nuttige context:

- resterende capaciteit;
- huidige periode;
- verwachte overschrijding;
- volgende resetdatum.

---

## 21. Systeemstatus

Gebruik een minimalistische status page.

Bijvoorbeeld:

```text
Systeemstatus

Alle systemen operationeel

● API
Operationeel
43 ms

● Verwerking
Operationeel
81 ms

● Bankkoppelingen
Operationeel

● Webhooks
Operationeel
```

Gebruik geen overdreven pulserende animaties.

Een subtiele statusindicator is voldoende.

Toon incidenten duidelijk wanneer er daadwerkelijk een incident is.

---

## 22. Component strategy

Maak eerst een herbruikbaar design system voordat je alle pagina's individueel styled.

Maak minimaal:

```text
AppShell
Sidebar
TopBar
PageHeader
SectionHeader
Card
MetricCard
StatusBadge
SegmentedControl
Tabs
Button
IconButton
Input
SearchInput
Select
Dropdown
DataTable
EmptyState
LoadingState
ErrorState
ConfirmDialog
Drawer
Modal
Toast
ProgressBar
IntegrationCard
SettingsList
SettingsSection
ActivityItem
```

Gebruik composition in plaats van honderden pagina-specifieke varianten.

---

## 23. Buttons

Primary:

```text
bg-[#007AFF]
text-white
rounded-xl
font-medium
```

Secondary:

```text
bg-black/[0.05]
text-[#1D1D1F]
rounded-xl
```

Tertiary:

```text
text-[#007AFF]
```

Destructive:

```text
text-red-600
```

Gebruik destructive actions niet standaard als rode filled button.

Gebruik duidelijke disabled states.

Gebruik consistente icon placement.

---

## 24. Inputs

Inputs moeten rustig en helder zijn.

Voorbeeld:

```text
bg-white
border border-black/[0.08]
rounded-xl
px-3.5
py-2.5
```

Focus:

```text
border-[#007AFF]
ring-2 ring-[#007AFF]/15
```

Inputs mogen niet alleen door kleur van state veranderen. Gebruik ook duidelijke labels en messaging.

Labels altijd buiten het inputveld wanneer extra helderheid nodig is.

---

## 25. Status badges

Succes:

```text
bg-emerald-50
text-emerald-700
border-emerald-200/60
```

Warning:

```text
bg-amber-50
text-amber-700
border-amber-200/60
```

Danger:

```text
bg-red-50
text-red-700
border-red-200/60
```

Neutral:

```text
bg-gray-100
text-gray-600
```

Gebruik badges compact.

Gebruik geen badges voor gewone metadata die geen status vertegenwoordigt.

---

## 26. Tabellen

Gebruik een lichte Apple/fintech-table stijl.

Regels:

- witte container;
- subtiele horizontale separators;
- geen zware borders;
- duidelijke kolomhiërarchie;
- sticky header indien nodig;
- voldoende row height;
- hover state;
- goede empty states;
- responsive overflow;
- sortering waar relevant;
- filtering waar relevant;
- paginering indien dataset groot is.

Gebruik monospace alleen voor:

- IDs;
- API tokens;
- technische codes;
- latency;
- timestamps waar technische precisie belangrijk is.

---

## 27. Empty states

Gebruik nooit saaie:

```text
No data
```

Geef context.

Bijvoorbeeld:

```text
Nog geen uitzonderingen

Wanneer Stroomlijn een afwijking detecteert,
verschijnt deze hier.

Alles is momenteel in orde.
```

Daarna eventueel:

```text
[ Bekijk verwerkingen ]
```

---

## 28. Loading states

Gebruik skeletons waar de layout bekend is.

Vermijd volledige schermen met alleen een spinner.

Gebruik skeletons met exact dezelfde structurele vorm als de uiteindelijke content.

---

## 29. Error states

Errors moeten actiegericht zijn.

Slecht:

```text
Something went wrong.
```

Goed:

```text
Synchronisatie mislukt

Stroomlijn kon Exact Online niet synchroniseren.

Laatste succesvolle synchronisatie:
14:32

[Opnieuw proberen]
```

Waar mogelijk: geef oorzaak + impact + actie.

---

## 30. Micro-interactions

Gebruik animaties subtiel.

Defaults:

```css
transition:
  background-color 150ms ease,
  border-color 150ms ease,
  color 150ms ease,
  box-shadow 150ms ease,
  transform 150ms ease;
```

Gebruik bijvoorbeeld:

- subtle hover;
- button press;
- drawer transitions;
- modal transitions;
- segmented-control transition;
- progress animation;
- toast enter/exit.

Vermijd:

- bounce;
- excessive spring;
- permanent pulsing;
- decoratieve motion;
- animaties langer dan nodig.

Respecteer:

```css
prefers-reduced-motion
```

---

## 31. Iconography

Gebruik **Lucide React**.

Standaard:

```jsx
strokeWidth={1.75}
```

Iconen moeten een consistente visuele taal hebben.

Gebruik geen mix van:

- emoji;
- random SVG libraries;
- Font Awesome;
- Lucide;

tenzij er een expliciete productreden is.

Iconen zijn functioneel.

Geen icon overload.

---

## 32. Responsive design

Ontwerp mobile-first, maar optimaliseer desktop voor productiviteit.

Desktop:

- vaste sidebar;
- brede content area;
- multi-column layouts;
- data tables;
- side-by-side settings.

Tablet:

- compactere sidebar;
- reduced spacing;
- adaptive grids.

Mobile:

- drawer navigation;
- stacked cards;
- horizontal scrolling tabs;
- priority-based actions;
- tables omzetten naar card/list patterns indien nodig;
- drawers/full-screen detail views.

Nooit simpelweg desktop verkleinen.

---

## 33. Accessibility

Alle belangrijke flows moeten keyboard toegankelijk zijn.

Vereisten:

- duidelijke focus states;
- semantische HTML;
- correcte button/link semantics;
- aria-labels waar nodig;
- voldoende kleurcontrast;
- keyboard navigation;
- modal focus trapping;
- Escape om dialogs/drawers te sluiten;
- screenreader-friendly statusinformatie.

Gebruik WCAG AA als minimale benchmark.

---

## 34. Dark mode

De primaire opdracht is **Light Mode**.

Bouw de architectuur echter zo dat Dark Mode later kan worden toegevoegd zonder componenten volledig opnieuw te bouwen.

Gebruik daarom design tokens en semantische kleurvariabelen.

Hardcode niet op honderden plaatsen losse kleuren.

---

## 35. Technische stack

Gebruik, waar al aanwezig in het project:

- React
- Next.js
- TypeScript
- Tailwind CSS
- shadcn/ui
- Lucide React

Gebruik bestaande projectconventies waar mogelijk.

Breek bestaande architectuur niet zonder reden.

Preserveer bestaande business logic.

Preserveer API-contracten.

Preserveer functionaliteit tenzij een wijziging noodzakelijk is om UX-problemen op te lossen.

---

## 36. Belangrijke implementatieregel

**Doe geen cosmetische redesign-only.**

Als een component fundamenteel slecht ontworpen is, refactor de structuur.

Voorbeeld:

Niet:

```text
oude sidebar
+ nieuwe kleuren
```

Maar:

```text
oude sidebar
→ nieuwe informatiearchitectuur
→ nieuwe navigation hierarchy
→ nieuwe responsive behavior
→ nieuwe active states
→ nieuwe component structure
```

Hetzelfde geldt voor dashboards, tabellen, settings en workflows.

---

## 37. Codekwaliteit

Bij het implementeren:

- houd componenten klein;
- hergebruik design tokens;
- voorkom duplicatie;
- vermijd magic numbers;
- houd types strikt;
- maak states expliciet;
- gebruik duidelijke naamgeving;
- maak component APIs voorspelbaar;
- verwijder obsolete styling;
- verwijder dode componenten indien veilig;
- voorkom enorme componentbestanden.

Wanneer dezelfde UI drie keer voorkomt, maak er een shared component van.

---

## 38. Wat je NIET moet doen

Doe absoluut niet het volgende:

- alles wit maken zonder hiërarchie;
- elk element in een card stoppen;
- elke knop blauw maken;
- overal gradients gebruiken;
- overal `rounded-2xl` gebruiken;
- overal shadows gebruiken;
- alle informatie tegelijk tonen;
- functionaliteit verbergen zonder duidelijke navigatie;
- bestaande functionaliteit verwijderen;
- alleen desktop optimaliseren;
- tabs gebruiken voor alles;
- modals gebruiken voor simpele informatie;
- modals stapelen;
- animaties gebruiken als decoratie;
- willekeurige Apple-copy letterlijk overnemen;
- Apple-logo's, branding of proprietary Apple assets gebruiken;
- generieke “AI dashboard”-visuals toevoegen die niets bijdragen.

---

## 39. Design system output

Creëer eerst een coherent systeem van tokens en primitives.

Documenteer minimaal:

```text
Colors
Typography
Spacing
Radius
Elevation
Buttons
Inputs
Badges
Cards
Tabs
Tables
Dialogs
Drawers
Navigation
States
```

Elke nieuwe pagina moet automatisch visueel aansluiten op deze primitives.

---

## 40. UX-prioritering

Wanneer je moet kiezen tussen:

A. meer informatie tonen

en

B. betere scanbaarheid

kies meestal **B**.

Wanneer je moet kiezen tussen:

A. meer opties tonen

en

B. duidelijkere primaire actie

kies **B**.

Wanneer je moet kiezen tussen:

A. visueel indrukwekkender

en

B. functioneel rustiger

kies **B**.

Stroomlijn moet voelen als software die vertrouwen uitstraalt.

Niet als software die zoveel mogelijk probeert te tonen.

---

## 41. Implementatievolgorde

Werk in deze volgorde:

### Fase 1 — Audit

Analyseer eerst:

- bestaande routes;
- pagina's;
- componenten;
- navigation;
- kleuren;
- spacing;
- responsive gedrag;
- duplicatie;
- UX-problemen;
- ontbrekende states.

Geef een korte samenvatting van de belangrijkste problemen.

### Fase 2 — Design system

Implementeer:

- tokens;
- typography;
- spacing;
- surfaces;
- buttons;
- inputs;
- badges;
- cards;
- navigation primitives.

### Fase 3 — App shell

Bouw:

- sidebar;
- top bar;
- page container;
- responsive navigation.

### Fase 4 — Core pages

Implementeer:

1. Overzicht
2. Verwerkingen & Taken
3. Koppelingen
4. Workflows & Templates
5. Reconciliatie
6. Instellingen

### Fase 5 — Secondary states

Voeg toe:

- loading;
- empty;
- error;
- success;
- confirmation;
- dialogs;
- drawers;
- notifications.

### Fase 6 — Polish

Controleer:

- spacing;
- typography;
- hierarchy;
- mobile;
- keyboard navigation;
- accessibility;
- hover/focus;
- animation;
- visual consistency.

---

## 42. Acceptatiecriteria

De redesign is pas geslaagd wanneer:

### Navigatie

- maximaal 4 hoofdgroepen;
- geen 14+ items in de sidebar;
- subfuncties zitten logisch in pagina's/tabs;
- actieve route is onmiddellijk herkenbaar.

### Visual design

- volledig light-first;
- rustige achtergrond;
- duidelijke card hierarchy;
- consistente radius;
- subtiele shadows;
- consistente typography;
- beperkte accentkleuren.

### UX

- primaire actie per scherm is duidelijk;
- uitzonderingen vallen op;
- gebruikers krijgen context vóór actie;
- complexe flows zijn opgebroken;
- empty/error/loading states zijn ontworpen.

### Technical

- reusable components;
- design tokens;
- TypeScript;
- responsive;
- accessible;
- minimale styling duplication;
- bestaande business logic behouden.

### Quality bar

De uiteindelijke interface moet eruitzien alsof hij is ontworpen door een senior product design team, niet alsof een bestaande admin dashboard-template een nieuwe kleur heeft gekregen.

---

## 43. Werkwijze tijdens de implementatie

Neem zelfstandig ontwerpbeslissingen.

Vraag niet voortdurend om bevestiging voor kleine details.

Wanneer bestaande UX slecht is, verbeter deze.

Wanneer informatiearchitectuur onlogisch is, restructureer deze.

Wanneer een pagina te veel informatie bevat, prioriteer.

Wanneer meerdere componenten hetzelfde probleem oplossen, consolideer ze.

Behoud functionaliteit, maar wees niet bang om de UI-structuur fundamenteel te veranderen.

Bij twijfel geldt deze prioriteitsvolgorde:

1. usability
2. duidelijkheid
3. informatiehiërarchie
4. consistentie
5. toegankelijkheid
6. performance
7. visuele verfijning

---

## 44. Eindresultaat

Het eindresultaat moet een Stroomlijn-ervaring zijn die aanvoelt als een volwassen, premium SaaS-product:

**licht, rustig, intelligent, snel, professioneel en betrouwbaar.**

Niet simpelweg “mooier”.

De interface moet aantoonbaar eenvoudiger te begrijpen en efficiënter te gebruiken zijn.

Begin met de bestaande applicatie te auditen. Identificeer eerst de structurele problemen. Daarna voer je de redesign systematisch door volgens bovenstaande principes, zonder bestaande functionaliteit onnodig te breken.
