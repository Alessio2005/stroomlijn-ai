/**
 * De weg terug naar de hoofdwebsite.
 *
 * Het portaal en de marketingsite zijn twee verschillende dingen op twee
 * verschillende adressen: `app.stroomlijn.ai` is deze applicatie,
 * `stroomlijn.ai` vertelt wat Stroomlijn doet. Wie hier per ongeluk belandt
 * zonder account moet niet op een dood inlogscherm stranden, dus staan de
 * links naar buiten op één plek in plaats van verspreid door de schermen.
 *
 * Configureerbaar via Vite-omgevingsvariabelen, met de productiewaarden als
 * standaard. Let op de `VITE_`-prefix: die is er niet voor de sier. Vite bakt
 * élke variabele met de ingestelde prefix in de bundle die de browser
 * downloadt. Zou de prefix `STROOMLIJN_` zijn — verleidelijk, want zo heet de
 * rest van de configuratie — dan belanden `STROOMLIJN_JWT_SECRET` en de
 * database-URL's rechtstreeks in de client. Vandaar deze aparte naamruimte.
 */

/**
 * In ontwikkeling wijst dit naar de site op localhost, niet naar productie.
 *
 * Zonder dat onderscheid stuurde elke "terug naar de site"-link de ontwikkelaar
 * vanaf zijn draaiende dashboard naar de gepubliceerde stroomlijn.ai. Dat is
 * geen defect dat opvalt — de link werkt, hij komt alleen op de verkeerde site
 * uit — en het maakt de wisselwerking tussen de twee projecten lokaal
 * ontoetsbaar. `import.meta.env.DEV` is waar bij `vite` en `vite build --mode
 * development`, en onwaar in de productiebuild; de standaardwaarde daar blijft
 * dus precies wat hij was.
 */
const DEV_SITE_URL = 'http://localhost:3000';

const BASE = (
  import.meta.env['VITE_STROOMLIJN_SITE_URL'] ??
  (import.meta.env.DEV ? DEV_SITE_URL : 'https://stroomlijn.ai')
).replace(/\/+$/, '');

/**
 * Losse pagina's van de hoofdsite.
 *
 * De paden komen uit `stroomlijn-website/client/src/routes.ts` en niet uit het
 * geheugen. Hier stonden nog `cases.html` en `diensten.html`: adressen van de
 * vórige site. Ze werkten nog — de samengevoegde site zet er een 301 op — maar
 * dan verwijst het dashboard bezoekers via een omleiding naar een pagina die
 * intussen anders heet. Eén van de twee labels ("Cases") klopte ook niet meer.
 */
export const SITE = {
  home: BASE,
  hoeHetWerkt: `${BASE}/hoe-het-werkt`,
  uitzonderingen: `${BASE}/uitzonderingen`,
  prijzen: `${BASE}/prijzen`,
  contact: `${BASE}/contact`,
  /** Zonder protocol: leest prettiger in een zin dan een volledige URL. */
  label: BASE.replace(/^https?:\/\//, ''),
} as const;

/**
 * Attributen voor élke link die het portaal verlaat.
 *
 * `target="_blank"` houdt de app open: wie halverwege een inlogpoging iets wil
 * opzoeken, komt terug in een scherm dat nog staat zoals hij het achterliet.
 *
 * `rel` bevat beide waarden, ook al impliceert `noreferrer` in moderne browsers
 * al `noopener`. Ze doen verschillende dingen — `noopener` ontneemt de nieuwe
 * pagina toegang tot `window.opener`, `noreferrer` houdt het portaaladres uit
 * de logs van de ontvanger — en de expliciete combinatie is het enige dat ook
 * op oudere browsers allebei die dingen garandeert.
 */
export const EXTERNAL_LINK = {
  target: '_blank',
  rel: 'noopener noreferrer',
} as const;
