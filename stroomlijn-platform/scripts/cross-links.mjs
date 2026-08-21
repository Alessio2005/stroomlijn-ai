#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Wijzen de links tussen de site en het dashboard naar iets dat bestaat?
 *
 * ============================================================================
 * WAAROM DIT EEN BEWAKER IS EN GEEN AFSPRAAK
 * ============================================================================
 *
 * De twee projecten delen bewust geen code — dat staat in de beschrijving van
 * beide `package.json`'s en het is een goede keuze. De prijs is dat het
 * dashboard een handvol site-adressen kent (`apps/web/src/site.ts`) en de site
 * een handvol dashboard-adressen (`client/src/portal.ts`), en dat geen compiler
 * merkt wanneer er aan de andere kant iets hernoemd wordt.
 *
 * Dat is niet theoretisch. Het commentaar in `site.ts` beschrijft precies zo'n
 * geval: het dashboard wees naar routes van de vórige site. Ze werkten nog,
 * want er ligt een 301 op — maar dan stuur je een klant via een omleiding naar
 * een pagina die intussen anders heet, en één label klopte ook niet meer.
 *
 * Een 301 is de reden dat dit zo lang onopgemerkt kan blijven. Daarom kijkt
 * deze controle naar de **routetabel**, niet naar wat de server antwoordt.
 *
 * ============================================================================
 * WAT HIJ NIET DOET
 * ============================================================================
 *
 * Geen netwerkverzoeken. De site hoeft er niet voor te draaien, en dat is het
 * punt: dit hoort te falen bij het hernoemen, niet pas bij het uitrollen.
 *
 * Gebruik:
 *   node scripts/cross-links.mjs
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = resolve(ROOT, '..', 'stroomlijn-website');

const fouten = [];
const gezien = [];

/* -------------------------------------------------------------------------- */
/*  1. Dashboard -> site                                                       */
/* -------------------------------------------------------------------------- */

const siteTs = join(ROOT, 'apps', 'web', 'src', 'site.ts');
const routesTs = join(SITE, 'client', 'src', 'routes.ts');

if (!existsSync(siteTs) || !existsSync(routesTs)) {
  process.stderr.write(
    '\nEén van de twee projecten ontbreekt; er valt niets te vergelijken.\n' +
      'Dat is geen groene uitslag — draai dit vanuit een volledige checkout.\n\n',
  );
  process.exit(1);
}

/**
 * De routes van de site, uit de tabel die de router, de prerender, de sitemap
 * en robots.txt óók lezen. Er is dus één waarheid en geen tweede lijst.
 */
const routeBron = readFileSync(routesTs, 'utf8');
const siteRoutes = new Set([...routeBron.matchAll(/path:\s*"([^"]+)"/g)].map((m) => m[1]));

if (siteRoutes.size === 0) {
  fouten.push('geen enkele route gevonden in routes.ts — deze controle toetst dan niets');
}

// De 301's uit de router: een dashboardlink mag daar niet op uitkomen. Hij
// wérkt dan wel, en dat is precies waarom het onopgemerkt blijft.
const omleidingen = new Set([...routeBron.matchAll(/"(\/[a-z0-9-]+)":\s*"\/[a-z0-9-]+"/g)].map((m) => m[1]));

const siteBron = readFileSync(siteTs, 'utf8');
for (const [, pad] of siteBron.matchAll(/\$\{BASE\}(\/[a-z0-9-/]*)/g)) {
  gezien.push(`dashboard -> ${pad}`);
  if (omleidingen.has(pad)) {
    fouten.push(`het dashboard linkt naar ${pad}, en dat is een 301 op de site. Wijs naar de opvolger.`);
  } else if (!siteRoutes.has(pad)) {
    fouten.push(`het dashboard linkt naar ${pad}, maar die route bestaat niet in routes.ts`);
  }
}

/* -------------------------------------------------------------------------- */
/*  2. Site -> dashboard                                                       */
/* -------------------------------------------------------------------------- */

const portalTs = join(SITE, 'client', 'src', 'portal.ts');
const appTsx = join(ROOT, 'apps', 'web', 'src', 'App.tsx');

if (existsSync(portalTs) && existsSync(appTsx)) {
  /**
   * De routes van het dashboard uit zijn eigen bron halen.
   *
   * Het dashboard heeft geen enkele routetabel zoals de site: `DESTINATIONS`
   * dekt de ingelogde schermen, `PUBLIC_PATHS` de schermen die zonder sessie
   * bereikbaar zijn, en `/login` en `/register` staan als losse vergelijkingen
   * in de anonieme tak. Alle drie de vormen tellen dus mee.
   *
   * Ruim genomen — élk padachtig stringliteraal in het bestand. Dat levert
   * hooguit een route op die niet bestaat, en dus een gemiste fout; te smal
   * nemen levert een fout op een route die wél bestaat, en dat is een controle
   * die mensen gaan negeren.
   */
  const appBron = readFileSync(appTsx, 'utf8');
  const dashboardRoutes = new Set([...appBron.matchAll(/'(\/[a-z0-9-/]*)'/g)].map((m) => m[1]));

  /**
   * Alleen het `PORTAL`-object lezen, niet het hele bestand.
   *
   * `portal.ts` legt in zijn commentaar uit waarom er geen afsluitende slash
   * staat, met `${APP_URL}/pad` als voorbeeld. Het hele bestand scannen levert
   * dus `/pad` op als "route die het dashboard niet kent" — een controle die
   * over een voorbeeld in een uitleg valt, is een controle die iemand
   * uitschakelt.
   */
  const portalHeel = readFileSync(portalTs, 'utf8');
  const vanaf = portalHeel.indexOf('export const PORTAL');
  const portalBron = vanaf === -1 ? '' : portalHeel.slice(vanaf);
  if (vanaf === -1) {
    fouten.push('geen `export const PORTAL` gevonden in portal.ts — er is niets gecontroleerd');
  }

  for (const [, pad] of portalBron.matchAll(/\$\{APP_URL\}(\/[a-z0-9-/]*)/g)) {
    gezien.push(`site -> ${pad}`);
    if (dashboardRoutes.size === 0) {
      // De router niet kunnen lezen is geen bewijs dat het klopt.
      fouten.push(
        `kon geen routes uit apps/web/src/App.tsx halen, dus ${pad} is niet gecontroleerd. ` +
          'Pas het patroon in dit script aan zodra de router anders is opgeschreven.',
      );
      break;
    }
    if (!dashboardRoutes.has(pad)) {
      fouten.push(`de site linkt naar ${pad}, maar het dashboard kent die route niet`);
    }
  }
}

/* -------------------------------------------------------------------------- */

process.stdout.write(`\nKruislinks — ${gezien.length} link(s) tussen site en dashboard\n\n`);
for (const link of gezien) process.stdout.write(`  · ${link}\n`);

if (fouten.length > 0) {
  process.stderr.write(`\n  ${fouten.length} probleem(en):\n\n`);
  for (const fout of fouten) process.stderr.write(`  x ${fout}\n`);
  process.stderr.write(
    '\nEen link naar een verplaatste pagina is hetzelfde defect als een ontbrekende\n' +
      'download: hij werkt tot iemand hem volgt.\n\n',
  );
  process.exit(1);
}

process.stdout.write('\n  Elke link wijst naar een route die bestaat.\n\n');
