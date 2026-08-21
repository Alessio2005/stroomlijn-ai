#!/usr/bin/env node
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Eén ontwerpsysteem, en het blijft er ook één.
 *
 * Fase 9 bracht vijftien lettergroottes, zeventien witwaarden, negenendertig
 * paddings en zesennegentig inline stijlen terug tot één tokenlaag. Zonder
 * bewaker groeit dat binnen een maand weer terug: niemand doet het met opzet,
 * het sluipt erin bij het ene schermpje dat "even" een eigen randje nodig had.
 *
 * Vandaar vijf regels, met per regel de plek waar de waarde wél hoort:
 *
 *  1. Geen inline `style={{ }}` in de schermen. Uitzondering: een waarde die
 *     écht uitgerekend wordt (een voortgangsbalk). Die staan hieronder met naam
 *     en reden.
 *  2. Geen kleur buiten tokens.css.
 *  3. Geen lettergrootte of padding als los getal buiten de opmaakbestanden.
 *  4. Geen enkele `border-radius` met een getal erin — die drie staan in
 *     tokens.css en nergens anders.
 *  5. Geen klassenaam die gebruikt wordt en nergens gedefinieerd is.
 *
 * Regel 5 is de jongste en heeft de langste geschiedenis. Fase 9 vond zes
 * ongedefinieerde klassen op `Exceptions.tsx` — het scherm dát het product is —
 * met als zichtbaar gevolg dat de geldkolom niet rechts uitgelijnd stond. Fase
 * 10 liet er drie achter op `Login.tsx`, het scherm dat elke klant als eerste
 * ziet: `app-orbs`, `orb` en `orb-1`/`orb-2`, restanten van het donkere thema
 * waarvan de CSS wél was opgeruimd en de opmaak niet.
 *
 * Dat is twee keer dezelfde fout in twee opeenvolgende fasen, en hij is per
 * definitie onzichtbaar: een klassenaam die niet bestaat, doet niets. Geen
 * foutmelding, geen rode rand — alleen een uitlijning die het niet doet, of
 * niets waar iets had moeten staan.
 *
 * Gebruik: node scripts/style-guard.mjs
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BRON = join(ROOT, 'apps', 'web', 'src');

/**
 * Inline stijl die mag blijven, met de reden erbij.
 *
 * Groeit deze lijst, dan is dat het signaal dat er een klasse ontbreekt — niet
 * dat de regel te streng is.
 */
const INLINE_TOEGESTAAN = new Map([
  [
    'components/gettingStarted.tsx',
    'De breedte van de voortgangsbalk is een uitgerekend percentage; dat kan per definitie niet in een stylesheet staan.',
  ],
  [
    'views/Billing.tsx',
    'Dezelfde uitzondering: de verbruiksbalk toont welk deel van het pakket op is. Dat percentage komt uit de gegevens en niet uit het ontwerp.',
  ],
]);

/** Bestanden waarin een kleur, maat of straal thuishoort. */
const TOKENS = 'apps/web/src/tokens.css';
const OPMAAK = new Set(['base.css', 'shell.css', 'components.css', 'editor.css', 'tokens.css']);

function alleBestanden(map) {
  const gevonden = [];
  for (const naam of readdirSync(map)) {
    const pad = join(map, naam);
    if (statSync(pad).isDirectory()) gevonden.push(...alleBestanden(pad));
    else if (/\.(tsx?|css)$/.test(naam)) gevonden.push(pad);
  }
  return gevonden;
}

const fouten = [];
const relatief = (pad) => relative(ROOT, pad).split('\\').join('/');

for (const pad of alleBestanden(BRON)) {
  const naam = relatief(pad);
  const kort = naam.replace('apps/web/src/', '');
  const bestandsnaam = naam.split('/').pop() ?? '';
  const inhoud = readFileSync(pad, 'utf8');
  const regels = inhoud.split('\n');
  const isOpmaak = OPMAAK.has(bestandsnaam);
  const isTokens = naam === TOKENS;

  regels.forEach((regel, index) => {
    const nummer = index + 1;
    const plek = `${naam}:${nummer}`;

    /* --- 1. inline stijl ------------------------------------------------- */
    if (regel.includes('style={{') && !INLINE_TOEGESTAAN.has(kort)) {
      fouten.push(`${plek} — inline stijl; zet dit in components.css als klasse`);
    }

    /* --- 2. kleuren ------------------------------------------------------ */
    if (!isTokens) {
      const hex = regel.match(/#[0-9a-fA-F]{3,8}\b/);
      // `#fff` in een hover-state van een knop is óók een kleur. Geen
      // uitzonderingen: wie een tint nodig heeft, geeft hem een naam.
      if (hex !== null && !regel.trimStart().startsWith('*') && !regel.trimStart().startsWith('//')) {
        fouten.push(`${plek} — kleur ${hex[0]} buiten tokens.css`);
      }
      if (/\brgba?\(/.test(regel) && !regel.trimStart().startsWith('*')) {
        fouten.push(`${plek} — losse rgb/rgba buiten tokens.css`);
      }
    }

    /* --- 3. maten --------------------------------------------------------
       Alleen in CSS-bestanden buiten de opmaaklaag: in een .tsx vangt regel 1
       de inline stijl al, en `padding` komt daar ook voor als optie van een
       bibliotheek (fitView({ padding: 0.25 })) — dat is geen opmaak. */
    if (!isOpmaak && bestandsnaam.endsWith('.css')) {
      if (/font-size\s*:/.test(regel) || /fontSize\s*:/.test(regel)) {
        fouten.push(`${plek} — lettergrootte buiten de opmaakbestanden`);
      }
      if (/padding\s*:\s*\d/.test(regel) || /padding\s*:\s*'/.test(regel)) {
        fouten.push(`${plek} — padding buiten de opmaakbestanden`);
      }
    }

    /* --- 4. hoeken ------------------------------------------------------- */
    if (!isTokens && /border-radius\s*:\s*[0-9]/.test(regel) && !/50%|999px/.test(regel)) {
      fouten.push(`${plek} — border-radius met een getal; gebruik --radius-*`);
    }
    if (/borderRadius\s*:/.test(regel)) {
      fouten.push(`${plek} — borderRadius in JavaScript`);
    }
  });
}

/* --- 5. Klassenamen die nergens gedefinieerd zijn ------------------------- */

/**
 * Klassen die van buiten komen en dus niet in onze stylesheets staan.
 *
 * Kort houden. Elke regel hier is een uitzondering op de bewaker, en een lijst
 * met uitzonderingen die groeit is een bewaker die verdwijnt.
 */
const KLASSEN_VAN_BUITEN = [
  // De workflow-editor draait op @xyflow/react; die bibliotheek levert zijn
  // eigen klassen mee en verwacht ze op onze elementen.
  /^react-flow/,
  /^xy-/,
];

/**
 * Elke klassenaam die in een `.tsx` als klasse wordt gebruikt.
 *
 * De vorm is bewust ruim, want de gevallen zijn dat ook:
 *
 *     className="btn primary block large"           vier klassen in één tekst
 *     className={`toast ${toast.tone}`}             sjabloon met een gat erin
 *     className={open ? 'menu open' : 'menu'}       twee takken
 *     className={`badge${x ? ' ok' : ''}`}          een tak in een sjabloon
 *
 * Alles binnen een `className=` wordt daarom uit elkaar getrokken op wat er
 * tussen aanhalingstekens en backticks staat, en de interpolaties worden
 * weggelaten: wat een expressie oplevert, kan dit script niet weten. Dat is de
 * bewuste grens van deze regel — hij vangt de vaste namen, en die zijn het
 * probleem geweest. Een regel die alleen het simpele geval `className="x"`
 * vangt, zou op de volgende `Exceptions.tsx` gewoon geslaagd zijn.
 */
function gebruikteKlassen(inhoud) {
  const gevonden = new Map();
  const regels = inhoud.split('\n');
  regels.forEach((regel, index) => {
    for (const match of regel.matchAll(/className=(?:"([^"]*)"|\{([^}]*(?:\{[^}]*\}[^}]*)*)\})/g)) {
      const letterlijk = match[1];
      const expressie = match[2];
      const stukken = [];
      if (letterlijk !== undefined) stukken.push(letterlijk);
      if (expressie !== undefined) {
        // Alles tussen aanhalingstekens of backticks binnen de expressie. In een
        // sjabloon worden de `${…}`-gaten er eerst uitgehaald, anders zou de
        // naam van een variabele als klassenaam gelden.
        for (const tekst of expressie.matchAll(/`([^`]*)`|'([^']*)'|"([^"]*)"/g)) {
          stukken.push((tekst[1] ?? tekst[2] ?? tekst[3] ?? '').replace(/\$\{[^}]*\}/g, ' '));
        }
      }
      for (const stuk of stukken) {
        for (const naam of stuk.split(/\s+/)) {
          if (naam === '' || !/^[a-zA-Z][\w-]*$/.test(naam)) continue;
          if (!gevonden.has(naam)) gevonden.set(naam, index + 1);
        }
      }
    }
  });
  return gevonden;
}

/** Elke klasseselector die ergens in de vijf stylesheets gedefinieerd is. */
function gedefinieerdeKlassen() {
  const namen = new Set();
  for (const bestand of OPMAAK) {
    const pad = join(BRON, bestand);
    let inhoud;
    try {
      inhoud = readFileSync(pad, 'utf8');
    } catch {
      continue;
    }
    // Commentaar eruit: `/* .orb stond hier */` telt niet als definitie.
    for (const match of inhoud.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/\.(-?[a-zA-Z][\w-]*)/g)) {
      namen.add(match[1]);
    }
  }
  return namen;
}

{
  const gedefinieerd = gedefinieerdeKlassen();
  for (const pad of alleBestanden(BRON)) {
    if (!pad.endsWith('.tsx')) continue;
    const naam = relatief(pad);
    for (const [klasse, regel] of gebruikteKlassen(readFileSync(pad, 'utf8'))) {
      if (gedefinieerd.has(klasse)) continue;
      if (KLASSEN_VAN_BUITEN.some((patroon) => patroon.test(klasse))) continue;
      fouten.push(
        `${naam}:${regel} — klassenaam "${klasse}" wordt gebruikt maar staat in geen enkele stylesheet`,
      );
    }
  }
}

if (fouten.length > 0) {
  process.stdout.write(`Stijlbewaker — ${fouten.length} ${fouten.length === 1 ? 'afwijking' : 'afwijkingen'}\n\n`);
  for (const fout of fouten) process.stdout.write(`  ${fout}\n`);
  process.stdout.write('\nDe waarden horen in apps/web/src/tokens.css.\n');
  process.exit(1);
}

process.stdout.write('Stijlbewaker — één ontwerpsysteem, geen losse waarden, geen loze klassenamen.\n');
