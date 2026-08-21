---
title: Website
status: active
owner: founder
last_updated: 2026-08-19
source_of_truth: true
---

# Website

**Gebouwd, niet uitgerold.** Eén React + Vite-project in `stroomlijn-website/`,
geprerenderd naar statische HTML. Er is nog geen DNS en geen hosting: `dist/`
draait op elke statische host, en `server/index.js` serveert hem lokaal met de
juiste statuscodes.

De volledige verantwoording van de samenvoeging — bugtabel, metingen vooraf en
achteraf, claimtabel en de openstaande punten — staat in
[website_merge_report.md](../00_meta/website_merge_report.md).

```bash
cd stroomlijn-website
npm ci && npm run build     # beeldpijplijn, bundel, prerender
npm run preview             # http://localhost:3000  (de statische build)
npm run dev                 # http://localhost:3000  (met hot reload)
```

Site en portaal draaien naast elkaar: de site op 3000, het dashboard van het
platform op 3001. `npm run dev` in de wortel van de repository start ze samen.

### De link naar het portaal

De site toont een **Inloggen** in de header, in het menu en in de voettekst —
maar alleen als `VITE_STROOMLIJN_APP_URL` gezet is. Dat is geen omslachtigheid,
het is [W-05](../00_meta/website_merge_report.md): versie B had die knop staan
terwijl er geen portaal was. In ontwikkeling wijst hij naar `localhost:3001` en
werkt hij dus aantoonbaar; in de productiebuild is de variabele leeg en
verschijnt er niets, zolang `app.stroomlijn.ai` nog geen DNS-record heeft.
Daarom sturen `/inloggen` en `/aanmelden` ook nog altijd een 301 naar
`/contact`. Alles staat op één plek: `client/src/portal.ts`.

Zodra het portaal er echt staat is de volgorde: DNS, dan
`VITE_STROOMLIJN_APP_URL=https://app.stroomlijn.ai` bij het bouwen, dan de twee
301's in `client/src/routes.ts` vervangen door de echte adressen.

## Wat de site verkoopt

De reconciliatiewig, niet generieke SME-automatisering ([DEC-001](../00_meta/decisions.md)).
De as van de site is de **uitzondering**: een uitbetaling die niet sluit,
uitgesplitst tot op de cent, met de waarschijnlijke oorzaak erbij. Dat voorbeeld
staat op `/uitzonderingen` en gebruikt de cijfers die eerder in dit document
stonden — uitbetaling #12842, €47,31 onverklaard over 43 betalingen, €181,22
transactiekosten, 2 terugbetalingen.

De merknaam is **Stroomlijn**, zonder "AI": [messaging.md](messaging.md) is er
duidelijk over dat deze koper geen AI naast zijn grootboek wil. Domein
`stroomlijn.ai`, adres `info@stroomlijn.ai`.

## Routes

| Route | Doel |
|---|---|
| `/` | Het probleem, het model, het bewijs, de uitzondering |
| `/hoe-het-werkt` | Koppelen → normaliseren → afletteren → goedkeuren |
| `/uitzonderingen` | De differentiator, één uitgewerkt voorbeeld |
| `/integraties` | Per koppeling: gebouwd, in aanbouw of gepland |
| `/prijzen` | De plannen uit [pricing_strategy.md](../02_strategy/pricing_strategy.md) §4 |
| `/beveiliging` | Wat de code doet — geen certificeringen |
| `/over-ons` | Wie erachter zit, en wat er nog niet is |
| `/contact` | Eén gesprek, via een `mailto:`-overdracht |
| `/privacy`, `/voorwaarden`, `/subverwerkers` | Juridisch, eerlijk over de status |
| 404 | Nederlands, in de eigen vormtaal, échte HTTP 404 |

Elke route heeft een eigen `<title>`, `meta description` en canonical in de
**geprerenderde** HTML — dus ook met JavaScript uit. `sitemap.xml`, `robots.txt`
en de 301's komen uit dezelfde routetabel als de router, zodat ze niet uit elkaar
kunnen lopen.

Oude adressen (`diensten.html`, `aanpak.html`, `cases.html`, `/product`,
`/accountants`, `/inloggen`, `/aanmelden`) geven 301 naar hun opvolger.

## De regels waar de copy aan vastzit

Deze golden voor de herschrijving en gelden voor elke wijziging erna.

1. **Geen ongekwalificeerd percentage, urenaantal of eurobesparing.** Verschijnt
   er een getal, dan onderbouwt `sources.md` of de code het, óf de pagina zegt
   van wie het is en wat het meet.
2. **Een productafbeelding heet een voorbeeld.** Elk paneel draagt zichtbaar
   "Voorbeeldweergave" en zegt in zijn `aria-label` dat de bedragen een
   illustratie zijn. Er zijn nul klanten; een cijfer beschrijft dus nooit een
   behaald resultaat.
3. **"Volledig automatisch" is bewust fout.** Het argument van het product is dat
   een mens de uitzonderingen goedkeurt. Dat staat er ook zo.
4. **Niet openen met AI.** Het woord komt één keer voor, in een feitelijke zin
   over wat er níet door AI wordt beslist ([DEC-004](../00_meta/decisions.md)).
5. **Compliance blijft gedrag.** Beschrijf wat het product doet — rolgebaseerde
   toegang, audittrail, goedkeuring vooraf — nooit een status die niet verdiend
   is. Geen ISO, geen "AVG-proof", geen SOC 2.
6. **Prijzen staan alleen op `/prijzen`**, komen uit `pricing_strategy.md` §4, en
   de pagina zegt erbij dat het hypotheses zijn. Een lint-regel faalt op een
   bedrag elders in de broncode.

## Wat er is nagelaten, en waarom

- **Geen cases.** Er zijn geen klanten. De "cases" van de vorige site
  beschreven bedrijven die niet bestaan ([MED-08](../00_meta/audit.md)).
- **Geen accountantsportefeuille.** `pricing_strategy.md` §3 model D stelt vast
  dat die gedelegeerde cross-tenant toegang vraagt die **niet in het product
  bestaat**. De route is verwijderd in plaats van herschreven.
- **Geen klantportaal.** `/inloggen` en `/aanmelden` toonden een inlogkaart die
  nergens heen ging. Verwijderd tot er een portaal is.
- **Geen analytics en geen cookiebanner.** Er worden geen cookies gezet en er is
  geen bezoekersstatistiek, dus er valt niets te melden. Nul verzoeken naar een
  derde partij op elke route; de lettertypen staan op de eigen server.
- **Geen contactformulier dat verstuurt.** Er is geen server. De knop opent het
  e-mailprogramma van de bezoeker en heet ook zo. Een succesmelding verschijnt
  alleen na iets dat werkelijk gelukt is.

## Prioriteit

**Laag, tot er iets te verkopen is.** De site is een landingsplek voor gesprekken
die de oprichter zelf begint, geen leadmachine: de markt is een paar honderd
bedrijven ([go_to_market.md](../02_strategy/go_to_market.md)). De valse claims
zijn weg en er staat iets eerlijks — de volgende stap is praten met mensen, niet
de site verder polijsten.
