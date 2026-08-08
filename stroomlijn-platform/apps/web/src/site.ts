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

const BASE = (import.meta.env['VITE_STROOMLIJN_SITE_URL'] ?? 'https://stroomlijn.ai').replace(/\/+$/, '');

/** Losse pagina's van de hoofdsite; de bestandsnamen komen uit de site zelf. */
export const SITE = {
  home: BASE,
  cases: `${BASE}/cases.html`,
  diensten: `${BASE}/diensten.html`,
  hoeHetWerkt: `${BASE}/hoe-het-werkt.html`,
  contact: `${BASE}/contact.html`,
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
