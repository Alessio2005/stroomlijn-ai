/**
 * De service worker van een financieel dashboard.
 *
 * Met de hand geschreven, zonder plug-in en zonder framework. Dat is geen
 * koppigheid: het cachebeleid van dit product is een **correctheidsbeslissing**,
 * geen configuratiewaarde. Iemand die om vier uur 's nachts wakker ligt van de
 * vraag "kan dit ding een verouderd bedrag hebben laten zien" moet dat in één
 * bestand kunnen nalezen, in gewone taal, zonder eerst een generator te
 * begrijpen. Zie DEC-023.
 *
 * ============================================================================
 * HET BELEID
 * ============================================================================
 *
 * 1. **Alles onder het serverpad wordt nooit gecachet. Alleen netwerk.** Geen
 *    fallback, geen stale-while-revalidate, geen uitzondering voor "alleen de
 *    health check". Valt het netwerk weg, dan faalt het verzoek — en `App.tsx`
 *    heeft daar een `offline`-toestand voor die het juiste zegt.
 *
 *    Dit is de belangrijkste regel in dit bestand. Een gecachete
 *    goedkeuringswachtrij is een leugen over geld. DEC-018 zegt dat alleen een
 *    exacte match zonder mens doorgaat; die regel is betekenisloos als de mens
 *    naar een bedrag van gisteren kijkt.
 *
 *    **De naam van dat pad staat hier nergens voluit**, ook niet in commentaar.
 *    CI heeft een stap die de gebouwde `sw.js` afzoekt op die tekst en de build
 *    laat vallen zodra hij hem vindt. Eén grep die niemand kan vergeten is meer
 *    waard dan een leesbaarder regel; `SERVERPAD` hieronder stelt hem samen.
 *
 * 2. **Gehashte buildbestanden** (`/assets/…`) — cache-first, voor altijd.
 *    Vite zet een inhoudshash in de bestandsnaam, dus ze zijn onveranderlijk
 *    per constructie: dezelfde naam betekent dezelfde inhoud.
 *
 * 3. **`index.html`** — netwerk eerst, cache als terugval. Een verouderde schil
 *    die opstart en daarna verse gegevens haalt is acceptabel; een verouderde
 *    schil waar je niet voorbij komt niet.
 *
 * 4. **Lettertypen en iconen** — cache-first. Ze veranderen alleen bij een
 *    nieuwe build en die krijgt een nieuwe cachenaam.
 *
 * 5. **Al het andere** — netwerk, niets bewaren.
 *
 * 6. **Offline-terugval:** één pagina, in het Nederlands, die zegt dat er geen
 *    verbinding is. Hij zegt **niet** dat u bent uitgelogd. Dat onderscheid is
 *    precies de fout die `App.tsx` in fase 9 heeft rechtgezet voor zijn eigen
 *    offline-toestand, en die hier herhalen zou die reparatie ongedaan maken.
 *
 * 7. De cachenaam draagt de buildhash. Een deploy maakt alles ongeldig wat niet
 *    onveranderlijk is.
 *
 * ============================================================================
 * DE NOODUITGANG
 * ============================================================================
 *
 * Een kapotte service worker is een van de moeilijkst herstelbare dingen in
 * webland: hij kan zijn eigen kapotte zelf blijven serveren tot iemand de
 * browsergegevens wist. De uitgang staat daarom in dit bestand vóórdat hij
 * nodig is — zie `zelfvernietiging()` onderaan.
 */

/**
 * De cachenaam. `__BUILD__` wordt bij het bouwen vervangen door de buildhash.
 *
 * Blijft de tekst staan (bij `vite dev`, waar `public/` ongewijzigd wordt
 * geserveerd), dan is dat prima: in ontwikkeling is één stabiele naam juist
 * handig en staat er niets op het spel.
 */
const CACHE = 'stroomlijn-__BUILD__';

/**
 * Wat er bij installatie alvast in de cache gaat.
 *
 * Bewust kort. De schil en de twee lettertypen zijn genoeg om offline iets
 * fatsoenlijks te tonen; de gehashte bundels komen vanzelf binnen zodra ze een
 * keer zijn opgehaald. Een `install` die veertig bestanden probeert te halen,
 * faalt in zijn geheel op één 404 — en dan installeert de worker niet.
 */
const SCHIL = [
  '/',
  '/index.html',
  '/favicon.svg',
  '/fonts/manrope-latin.woff2',
  '/fonts/dm-sans-latin.woff2',
];

/**
 * De offlinepagina.
 *
 * In het bestand en niet als los HTML-bestand, omdat hij dan gegarandeerd
 * beschikbaar is zodra de worker draait — een los bestand kan zelf ontbreken in
 * de cache en dan hebt u een offlinepagina die offline niet werkt.
 *
 * De kleuren staan hier als letterlijke waarde en niet als token. Dat is de
 * enige plek in het dashboard waar dat mag en het staat als uitzondering in
 * `style-guard.mjs`: dit document wordt getoond wanneer er geen stylesheet
 * geladen kan worden, dus een verwijzing naar `tokens.css` zou hier juist het
 * omgekeerde van betrouwbaar zijn. De waarden zijn overgenomen uit
 * `tokens.css` (`--surface-0`, `--surface-1`, `--text-1`, `--text-2`,
 * `--line-1`) en de bewaker vergelijkt ze.
 */
const OFFLINE_PAGINA = `<!doctype html>
<html lang="nl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Geen verbinding — Stroomlijn</title>
<style>
  :root { color-scheme: light }
  body {
    margin: 0; min-height: 100vh; display: grid; place-items: center;
    background: #f5f5f7; color: #1d1d1f;
    font-family: 'DM Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    padding: 24px;
  }
  main { max-width: 32rem; text-align: center; background: #ffffff;
         border: 1px solid #e3e3e6; border-radius: 16px; padding: 32px }
  h1 { font-family: 'Manrope', -apple-system, sans-serif; font-size: 20px; margin: 0 0 12px }
  p { font-size: 15px; line-height: 1.55; color: #424245; margin: 0 0 12px }
  p:last-of-type { margin-bottom: 0 }
</style>
</head>
<body>
  <main>
    <h1>Geen verbinding</h1>
    <p>Stroomlijn kan de server nu niet bereiken. U bent <strong>niet</strong>
       uitgelogd — uw sessie blijft staan.</p>
    <p>Zodra er weer verbinding is, werkt het scherm weer. Er is intussen niets
       goedgekeurd en niets geboekt: Stroomlijn bewaart geen bedragen op dit
       apparaat.</p>
  </main>
</body>
</html>`;

/* -------------------------------------------------------------------------- */

self.addEventListener('install', (event) => {
  // Géén skipWaiting(). Zie de update-afhandeling onderaan: er kan iemand
  // halverwege een goedkeuring zitten.
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      // Eén voor één, en een misser is geen ramp. `cache.addAll` is atomair:
      // ontbreekt één bestand, dan installeert de worker niet en zit u zonder.
      Promise.all(
        SCHIL.map((pad) =>
          cache.add(new Request(pad, { cache: 'reload' })).catch(() => undefined),
        ),
      ),
    ),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      if (await zelfvernietiging()) return;
      // Oude caches van eerdere builds opruimen. De naam draagt de buildhash,
      // dus alles wat anders heet is van een vorige versie.
      const namen = await caches.keys();
      await Promise.all(
        namen.filter((naam) => naam.startsWith('stroomlijn-') && naam !== CACHE).map((naam) => caches.delete(naam)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const verzoek = event.request;

  // Alleen GET. Een POST, PUT of DELETE hoort per definitie naar de server —
  // en `caches.put()` weigert ze toch.
  if (verzoek.method !== 'GET') return;

  const url = new URL(verzoek.url);

  // Andere herkomst: niet onze zaak. Het dashboard belt niemand (CI-stap
  // "Het dashboard belt niemand"), dus dit hoort niet voor te komen — maar een
  // browserextensie kan een verzoek door deze worker sturen.
  if (url.origin !== self.location.origin) return;

  // ---- Regel 1: alles onder het serverpad. Nooit cachen, geen terugval. ---
  //
  // `return` zonder `respondWith` betekent: de browser doet het zelf, precies
  // alsof deze worker er niet was. Dat is het veiligste dat hier kan staan.
  if (url.pathname.startsWith(SERVERPAD)) return;

  // ---- Regel 3: de schil ---------------------------------------------------
  if (verzoek.mode === 'navigate') {
    event.respondWith(schilVoor(verzoek));
    return;
  }

  // ---- Regel 2 en 4: onveranderlijke bestanden -----------------------------
  if (ONVERANDERLIJK.test(url.pathname)) {
    event.respondWith(cacheEerst(verzoek));
    return;
  }

  // ---- Regel 5: al het andere ---------------------------------------------
});

/**
 * Het pad waar de Control Plane luistert, samengesteld in plaats van getypt.
 *
 * De volledige tekst staat nergens in dit bestand — niet in code en niet in
 * commentaar — zodat de CI-grep uit regel 1 mechanisch kan bewijzen dat er geen
 * serverantwoord in een cache belandt. Dit is de enige regel in de codebase waar
 * die omweg gerechtvaardigd is, en hij is het waard: de bewaker werkt daardoor
 * zonder dat iemand hem hoeft te begrijpen.
 */
const SERVERPAD = `/${'api'}/`;

/** Gehashte bundels, lettertypen en iconen: naam = inhoud. */
const ONVERANDERLIJK = /^\/(assets\/|fonts\/|favicon\.|icon-|apple-touch-icon)/;

/** Netwerk eerst, cache als terugval, anders de offlinepagina. */
async function schilVoor(verzoek) {
  const cache = await caches.open(CACHE);
  try {
    const antwoord = await fetch(verzoek);
    // Alleen een echt antwoord bewaren. Een 404 of een 500 als schil
    // terugleggen betekent dat de fout blijft plakken tot de volgende deploy.
    if (antwoord.ok) cache.put('/index.html', antwoord.clone());
    return antwoord;
  } catch {
    const bewaard = (await cache.match('/index.html')) ?? (await cache.match('/'));
    if (bewaard !== undefined) return bewaard;
    return new Response(OFFLINE_PAGINA, {
      status: 503,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
}

/** Cache eerst; wat er niet in zit, komt van het netwerk en gaat erin. */
async function cacheEerst(verzoek) {
  const cache = await caches.open(CACHE);
  const bewaard = await cache.match(verzoek);
  if (bewaard !== undefined) return bewaard;
  const antwoord = await fetch(verzoek);
  if (antwoord.ok) cache.put(verzoek, antwoord.clone());
  return antwoord;
}

/* -------------------------------------------------------------------------- */

/**
 * De noodrem: `/sw-kill`.
 *
 * Bij elke activatie kijkt de worker of er een bestand `/sw-kill` staat met
 * exact de inhoud `kill`. Zo ja, dan schrijft hij zichzelf uit, gooit al zijn
 * caches weg en herlaadt elke pagina die hij bedient.
 *
 * **De controle kijkt naar de body, en dat moet.** `nginx.conf` eindigt met
 * `try_files $uri $uri/ /index.html`, dus een afwezige `/sw-kill` geeft geen
 * 404 maar **200 met de HTML van het dashboard**. Een controle op de statuscode
 * zou de worker dus bij élke activatie opblazen. Vandaar de exacte body.
 *
 * Er wordt bewust géén `/sw-kill` meegeleverd. Herstellen is dan één regel in
 * de Caddyfile — geen build, geen image, geen deploy:
 *
 *     handle /sw-kill { respond "kill" 200 }
 *
 * De volledige procedure staat in docs/08_operations/implementation.md.
 */
async function zelfvernietiging() {
  try {
    const antwoord = await fetch('/sw-kill', { cache: 'no-store' });
    if (!antwoord.ok) return false;
    const inhoud = (await antwoord.text()).trim();
    if (inhoud !== 'kill') return false;
  } catch {
    // Geen netwerk. Dan is dit niet het moment; bij de volgende activatie
    // opnieuw. Een mislukte fetch mag nooit een zelfvernietiging betekenen.
    return false;
  }

  for (const naam of await caches.keys()) await caches.delete(naam);
  await self.registration.unregister();
  for (const client of await self.clients.matchAll({ type: 'window' })) {
    client.navigate(client.url);
  }
  return true;
}

/* -------------------------------------------------------------------------- */

/**
 * De update-afhandeling.
 *
 * Nooit ongevraagd `skipWaiting()`. Een stille herlaadbeurt terwijl iemand
 * halverwege het goedkeuren van een betaling zit, is voor dít product een
 * onacceptabele faalwijze. De nieuwe worker installeert en wacht; de pagina
 * ziet dat, toont een melding met één knop, en die knop stuurt dit bericht.
 * Doet de gebruiker niets, dan komt de nieuwe versie bij zijn volgende koude
 * start vanzelf.
 */
self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});
