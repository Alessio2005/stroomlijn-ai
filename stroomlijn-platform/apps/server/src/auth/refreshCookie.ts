import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../config.js';

/**
 * De refresh-token, in een cookie die JavaScript niet kan lezen.
 *
 * ============================================================================
 * WAT G-3 WAS
 * ============================================================================
 *
 * De refresh-token stond in `localStorage`. Dat is een sleutel met een
 * levensduur van dagen, in een opslag die elk stukje JavaScript op de pagina kan
 * uitlezen — inclusief een script dat er via een afhankelijkheid in komt. Eén
 * XSS en de aanvaller heeft niet een sessie van vijftien minuten maar een sleutel
 * waarmee hij die eindeloos kan verlengen, ook nadat de gebruiker zijn browser
 * heeft afgesloten.
 *
 * De rotatie en de diefstaldetectie die er al waren, zijn goed en blijven staan.
 * Ze detecteren hergebruik ná de diefstal; dit voorkomt de diefstal.
 *
 * ============================================================================
 * DE VIER EIGENSCHAPPEN, EN WAAROM ELK ERVAN
 * ============================================================================
 *
 * - **`HttpOnly`** — dit is het hele punt. Zonder dit vlaggetje is een cookie
 *   precies zo leesbaar als `localStorage` en hebben we niets opgelost.
 * - **`Secure`** — een refresh-token over onversleutelde HTTP is een
 *   refresh-token die iemand op het netwerk meeleest. Staat áltijd aan zodra de
 *   API op https draait, en in productie kan dat niet anders (`config.ts`
 *   weigert daar loopback-adressen).
 * - **`SameSite=Strict`** — een andere site mag dit cookie niet meesturen. Zie
 *   de CSRF-paragraaf hieronder; dit is de eerste van twee sloten.
 * - **`Path=/api/auth`** — het cookie gaat niet mee met elk API-verzoek, alleen
 *   met de handvol auth-endpoints. Niet `/api/auth/refresh`, hoe verleidelijk
 *   ook: dan kan `/api/auth/logout` het cookie niet wissen, want een `Set-Cookie`
 *   met een ander pad verwijdert niets. Dit is het kleinste pad waar beide
 *   routes onder vallen.
 *
 * Bewust **geen `Domain`**. Zonder dat attribuut is het cookie gebonden aan
 * precies de host die het zette. Met `Domain=stroomlijn.ai` zou elke subdomein —
 * ook een marketingpagina of iets tijdelijks — het cookie krijgen.
 *
 * ============================================================================
 * CSRF: WAAROM EEN ORIGIN-CONTROLE EN GEEN DOUBLE-SUBMIT-TOKEN
 * ============================================================================
 *
 * Een cookie wordt automatisch meegestuurd, en dat maakt `/api/auth/refresh`
 * aanvalbaar vanaf een andere site. Niet om de nieuwe access-token te stelen —
 * die staat in het antwoord, en CORS laat een vreemde pagina dat niet lezen —
 * maar om iets vervelenders: elke verversing **roteert** de token. Slaagt een
 * aanvaller erin er één af te dwingen, dan biedt het echte tabblad daarna een
 * ingeleverde token aan, en dan slaat de diefstaldetectie toe en gaan **alle**
 * sessies van die gebruiker eruit. Iedere willekeurige website zou de gebruiker
 * daarmee kunnen uitloggen.
 *
 * Twee kandidaten, en de keuze is opgeschreven omdat ze allebei verdedigbaar zijn:
 *
 * 1. **Double-submit token.** Vraagt om een tweede cookie dat JavaScript wél kan
 *    lezen, plus een header. Dat is precies het soort door JS leesbare waarde dat
 *    we hier aan het weghalen zijn, en het is extra machinerie die door de
 *    desktopschil heen moet.
 * 2. **Origin-controle.** De API heeft al een allowlist van origins voor CORS —
 *    `STROOMLIJN_CORS_ORIGINS`, in productie afgedwongen als niet-loopback. Die
 *    waarde bestaat, wordt al beheerd en klopt al. Hem hier hergebruiken voegt
 *    geen nieuw geheim toe dat kan verlopen of verkeerd staan.
 *
 * **Gekozen: de origin-controle** ([DEC-029](../../../../docs/00_meta/decisions.md)).
 * Browsers sturen `Origin` bij elk niet-GET-verzoek mee, ook binnen dezelfde
 * oorsprong; een ontbrekende `Origin` op een POST hoort dus niet bij een browser
 * en wordt geweigerd. Dat is streng, en dat mag: het enige wat dit endpoint
 * bedient, is een pagina in een browser.
 *
 * `SameSite=Strict` doet in de praktijk hetzelfde werk. Dat is geen reden om er
 * één te kiezen: het is een cookie-attribuut dat de browser moet respecteren, en
 * de origin-controle is een regel die de server zelf afdwingt. Twee sloten van
 * verschillende makelij.
 */

/**
 * De naam. Kort, en met een prefix die iets afdwingt.
 *
 * `__Host-` is geen sierletter: browsers weigeren een cookie met deze prefix als
 * hij niet `Secure` is, geen `Path=/` heeft of een `Domain` draagt. Dat is
 * precies één eigenschap te veel — wij willen `Path=/api/auth`, niet `/`.
 * `__Secure-` doet wat we wél willen: hij dwingt `Secure` af en laat het pad met
 * rust. Zonder https (lokaal) mag die prefix niet gebruikt worden, dus daar valt
 * de naam terug op de kale vorm.
 */
export const REFRESH_COOKIE = 'stroomlijn_refresh';
export const REFRESH_COOKIE_SECURE = `__Secure-${REFRESH_COOKIE}`;
export const REFRESH_COOKIE_PATH = '/api/auth';

/** Draait deze installatie over https? Dan gaat `Secure` aan en de prefix erop. */
export function gebruiktHttps(config: Config): boolean {
  return config.publicBaseUrl.startsWith('https://') || config.env === 'production';
}

export function refreshCookieNaam(config: Config): string {
  return gebruiktHttps(config) ? REFRESH_COOKIE_SECURE : REFRESH_COOKIE;
}

/**
 * Leest het cookie uit de `Cookie`-header.
 *
 * Met de hand, en niet met `@fastify/cookie`. Dat pakket kan ondertekenen,
 * ontleden en decoderen; wij hebben één naam nodig met een waarde uit
 * `base64url` — `A-Za-z0-9-_`, geen enkel teken dat gecodeerd hoeft te worden.
 * Een afhankelijkheid erbij is een afhankelijkheid die door de licentiecontrole
 * moet, bij een CVE bijgewerkt moet worden en in de installer meegaat.
 *
 * Beide namen worden gelezen. Anders zou een omgeving die van http naar https
 * gaat iedereen in één klap uitloggen, en dat is een migratie die je niet wilt
 * ontdekken op het moment dat TLS aangaat.
 */
export function leesRefreshCookie(request: FastifyRequest): string | undefined {
  const kop = request.headers.cookie;
  if (typeof kop !== 'string' || kop === '') return undefined;

  for (const deel of kop.split(';')) {
    const scheiding = deel.indexOf('=');
    if (scheiding === -1) continue;
    const naam = deel.slice(0, scheiding).trim();
    if (naam !== REFRESH_COOKIE && naam !== REFRESH_COOKIE_SECURE) continue;
    const waarde = deel.slice(scheiding + 1).trim();
    if (waarde === '') continue;
    // De token is base64url. Alles wat daar niet in past, komt niet van ons.
    if (!/^[A-Za-z0-9_-]+$/.test(waarde)) return undefined;
    return waarde;
  }
  return undefined;
}

function bouwCookie(naam: string, waarde: string, maxAgeSeconds: number, secure: boolean): string {
  const delen = [
    `${naam}=${waarde}`,
    `Path=${REFRESH_COOKIE_PATH}`,
    `Max-Age=${maxAgeSeconds}`,
    'HttpOnly',
    'SameSite=Strict',
  ];
  if (secure) delen.push('Secure');
  return delen.join('; ');
}

export function zetRefreshCookie(reply: FastifyReply, config: Config, token: string): void {
  const secure = gebruiktHttps(config);
  void reply.header(
    'set-cookie',
    bouwCookie(refreshCookieNaam(config), token, config.refreshTokenTtlSeconds, secure),
  );
}

/**
 * Wist het cookie — allebei de namen.
 *
 * `Max-Age=0` met hetzelfde pad; een ander pad verwijdert niets. En allebei,
 * omdat een browser die de vorige naam nog heeft anders met een dood cookie
 * blijft zitten dat bij elke verversing als "onbekende refresh-token" terugkomt.
 */
export function wisRefreshCookie(reply: FastifyReply, config: Config): void {
  const secure = gebruiktHttps(config);
  void reply.header('set-cookie', [
    bouwCookie(REFRESH_COOKIE, '', 0, false),
    bouwCookie(REFRESH_COOKIE_SECURE, '', 0, secure),
  ]);
}

/**
 * Komt dit verzoek van een pagina die wij kennen?
 *
 * Zie de CSRF-paragraaf bovenaan. Streng met opzet: geen `Origin` betekent geen
 * browser, en dit endpoint bedient niets anders dan een browser.
 */
export function origineIsToegestaan(request: FastifyRequest, config: Config): boolean {
  const origin = request.headers.origin;
  if (typeof origin !== 'string' || origin === '') return false;
  return config.corsOrigins.includes(origin);
}
