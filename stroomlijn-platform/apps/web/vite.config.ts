import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/**
 * Het dashboard draait op poort 3001 en praat via een proxy met het Control
 * Plane op 4000. Die proxy is er niet voor het gemak: hij zorgt dat de browser
 * alles als één origin ziet, waardoor er in ontwikkeling geen CORS-uitzondering
 * nodig is die in productie niet bestaat.
 *
 * **Waarom 3001 en niet 3000.** De marketingsite (`stroomlijn-website`) draait
 * op 3000 en heeft dat nummer overal staan: in zijn eigen vite.config, in de
 * statische server, en in de CI-stap die elke route op titel controleert. Het
 * dashboard stond op datzelfde nummer, mét `strictPort`. Dat is geen kleine
 * botsing: wie de site eerst startte, kreeg het dashboard niet meer aan de
 * praat, en `dev:start` brak af op "poort 3000 is bezet" nog vóór de API begon.
 * De twee zijn bewust aparte producten op aparte adressen — dan horen ze ook in
 * ontwikkeling niet om hetzelfde nummer te vechten.
 */

const controlPlane = process.env['STROOMLIJN_API_URL'] ?? 'http://127.0.0.1:4000';
const port = Number(process.env['STROOMLIJN_WEB_PORT'] ?? 3001);

/**
 * Zet de service worker in de uitvoer, met de buildhash in zijn cachenaam.
 *
 * De bron is `apps/web/sw.js` — naast `index.html`, en bewust **niet** in
 * `public/`. Twee redenen, en de tweede is duur geleerd:
 *
 *  1. Hij is een build-invoer en geen statisch bestand: er moet precies één
 *     ding in vervangen worden. `public/` betekent per definitie "onaangeraakt
 *     doorgeven".
 *  2. Vite kopieert `public/` **ná** `closeBundle`. Een plug-in die het
 *     gekopieerde bestand daar bewerkt, schrijft dus vóór de kopie en wordt
 *     overschreven — zonder foutmelding, met `__BUILD__` gewoon nog in de
 *     uitvoer. Precies wat er drie pogingen lang gebeurde, telkens in stilte.
 *     `emitFile` kent dat probleem niet: de worker is dan onderdeel van de
 *     bundel.
 *
 * De hash gaat over de namen van de gebouwde bestanden. Verandert er iets aan
 * het dashboard, dan verandert minstens één gehashte bestandsnaam en dus de
 * cachenaam; verandert er niets, dan blijft de naam gelijk en gooit een herbouw
 * geen caches weg die nog kloppen. Bewust niet de tijd of het commit-id: die
 * veranderen ook wanneer de uitvoer identiek is, en dan doet elke deploy alsof
 * alles nieuw is.
 */
function serviceWorkerVersie(): Plugin {
  let bronPad = '';
  return {
    name: 'stroomlijn-sw-versie',
    apply: 'build',
    configResolved(config) {
      bronPad = join(config.root, 'sw.js');
    },
    generateBundle(_opties, bundel) {
      const namen = Object.keys(bundel).sort().join('\n');
      const hash = createHash('sha256').update(namen).digest('hex').slice(0, 12);
      const bron = readFileSync(bronPad, 'utf8');

      // Precies de constante, niet elke voorkomen van de sjabloontekst.
      //
      // Dit ging fout en het ging *stil* fout: `String.replace` met een tekst in
      // plaats van een reguliere expressie vervangt alleen de **eerste** treffer,
      // en de eerste treffer stond in het commentaar erboven. De uitvoer had dus
      // een keurig ingevulde hash in een zin die uitlegt dat de hash ingevuld
      // wordt, en de cachenaam zelf bleef `stroomlijn-__BUILD__`. Vandaar een
      // patroon dat aan de regel vastzit, plus de telling eronder.
      const patroon = /^const CACHE = 'stroomlijn-__BUILD__';$/m;
      if (!patroon.test(bron)) {
        this.error(
          'sw.js heeft geen regel `const CACHE = \'stroomlijn-__BUILD__\';`. Zonder die regel ' +
            'draagt de cachenaam geen versie en blijft een oude build na een deploy staan.',
        );
      }
      const uitvoer = bron.replace(patroon, `const CACHE = 'stroomlijn-${hash}';`);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: uitvoer });
    },
  };
}

export default defineConfig({
  plugins: [react(), serviceWorkerVersie()],
  server: {
    port,
    /*
     * Geen stille uitwijk naar de volgende vrije poort.
     *
     * Vite pakt zonder dit vanzelf 3002 als 3001 bezet is. Dat lijkt behulpzaam,
     * maar dan wijst de "open website"-knop van de site nog naar 3001 en staat
     * daar iets anders — of niets. Een harde foutmelding is hier het vriendelijkere
     * antwoord: hij noemt het probleem in plaats van het te verplaatsen.
     */
    strictPort: true,
    proxy: {
      '/api': { target: controlPlane, changeOrigin: true },
      // De OAuth2-callback komt binnen op het Control Plane, maar de klant
      // belandt er via het dashboard; zonder deze regel loopt de terugkeer dood.
      '/internal': { target: controlPlane, changeOrigin: true },
    },
  },
  preview: {
    port,
    strictPort: true,
    /*
     * Dezelfde proxy als de ontwikkelserver.
     *
     * `vite preview` serveert de échte build, en dat is de enige manier om de
     * service worker en het manifest lokaal te zien werken — die staan bewust
     * uit in ontwikkeling. Zonder deze proxy antwoordt niets op het serverpad en
     * lijkt de build stuk terwijl alleen de opstelling incompleet is. In
     * productie doet Caddy dit; hier doet Vite het.
     */
    proxy: {
      '/api': { target: controlPlane, changeOrigin: true },
      '/internal': { target: controlPlane, changeOrigin: true },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
});
