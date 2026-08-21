/**
 * De weg naar het portaal.
 *
 * De site en het portaal zijn twee producten op twee adressen: `stroomlijn.ai`
 * vertelt wat Stroomlijn doet, `app.stroomlijn.ai` is de applicatie. Ze delen
 * geen code, geen build en geen sessie. Wat ze wél moeten delen is een werkende
 * link naar elkaar, en die staat hier — één keer, niet verspreid over de
 * schermen. De spiegelversie hiervan staat in het platform:
 * `stroomlijn-platform/apps/web/src/site.ts`.
 *
 * **Waarom dit leeg mág zijn.** W-05: versie B van de site had een "Inloggen"
 * in de navigatie staan terwijl er geen portaal bestond. Daarom sturen
 * `/inloggen` en `/aanmelden` in `routes.ts` nog altijd een 301 naar
 * `/contact`. Dat probleem is niet opgelost door een knop terug te zetten — het
 * is opgelost door de knop te laten afhangen van of het portaal er ook echt is.
 * Zolang `app.stroomlijn.ai` geen A/AAAA-record heeft (zie
 * `stroomlijn-platform/apps/server/.env.example`) blijft `VITE_STROOMLIJN_APP_URL`
 * in de productiebuild leeg en verschijnt er dus niets. Er staat hier bewust
 * geen productie-URL als standaardwaarde: dat zou de belofte terugzetten en de
 * controle omzeilen.
 *
 * In ontwikkeling ligt dat anders. Daar draait het portaal aantoonbaar op
 * localhost:3001, dus is de link daar wél waar en staat hij er standaard.
 *
 * De `VITE_`-prefix is geen stijlkeuze: Vite bakt élke variabele met die prefix
 * in de bundle die de browser downloadt. Alles zonder prefix blijft buiten de
 * client.
 */

/** Zonder afsluitende slash, zodat `${APP_URL}/pad` nooit een dubbele slash geeft. */
const configured = (import.meta.env.VITE_STROOMLIJN_APP_URL ?? "").trim().replace(/\/+$/, "");

export const APP_URL: string = configured || (import.meta.env.DEV ? "http://localhost:3001" : "");

/**
 * Is er een portaal om naar te linken?
 *
 * Elke plek die naar buiten wijst hoort dit te vragen in plaats van `APP_URL`
 * leeg door te geven: een `<a href="">` linkt naar de huidige pagina, en dat is
 * precies het soort dode knop dat W-05 opleverde.
 */
export const HAS_PORTAL: boolean = APP_URL !== "";

/**
 * De paden komen uit de router van het dashboard (`apps/web/src/App.tsx`) en
 * niet uit het geheugen: die heten `/login` en `/register`, ook al is de rest
 * van beide projecten Nederlands. Een verzonnen `/inloggen` zou hier op een
 * SPA-fallback belanden en de bezoeker op het overzicht dumpen in plaats van
 * op het inlogscherm.
 */
export const PORTAL = {
  home: APP_URL,
  inloggen: `${APP_URL}/login`,
  aanmelden: `${APP_URL}/register`,
  /** Zonder protocol: leest prettiger in een zin dan een volledige URL. */
  label: APP_URL.replace(/^https?:\/\//, ""),
} as const;
