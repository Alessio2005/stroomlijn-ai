#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Haalt uit elk document de beweringen die te controleren zijn.
 *
 * `docs-check.mjs` beantwoordt "is dit document consistent". Dit script
 * beantwoordt de vraag ervóór: **wélke uitspraken doet het eigenlijk, en welke
 * daarvan kan iemand nakijken.** Dat is handwerk zolang je het niet uitschrijft,
 * en met 110 documenten wordt handwerk zoekwerk.
 *
 * Vier soorten uitspraken worden eruit gelicht, elk met een reden:
 *
 *  - **Getallen.** Elk getal is óf gemeten, óf een bron, óf een aanname. Een
 *    getal zonder een van die drie is een bewering die niemand kan weerleggen.
 *  - **Bronverwijzingen (`SRC-`).** AGENTS.md-regel 4: een claim over een
 *    externe API, een wet of een marktcijfer heeft een bron nodig.
 *  - **Besluitverwijzingen (`DEC-`).** Een besluit dat in het ene document open
 *    heet en in het andere gesloten, is een tegenspraak die niemand ziet.
 *  - **Toestandswerkwoorden.** "ondersteunt", "verwerkt", "draait" -- de vorm
 *    waarin een plán zich vermomt als een stand van zaken. Dit product heeft
 *    nog nooit een echte transactie verwerkt; elk document dat anders suggereert
 *    is onwaar, hoe bemoedigend het ook leest.
 *
 * Gebruik:
 *   node scripts/docs-claims.mjs                 samenvatting per document
 *   node scripts/docs-claims.mjs --json          machineleesbaar
 *   node scripts/docs-claims.mjs <pad>           één document uitgebreid
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = resolve(ROOT, '..');
const DOCS = join(REPO, 'docs');

/**
 * Werkwoorden die een stand van zaken beweren.
 *
 * Bewust in beide talen: de documentatie is Engels, maar de UI-teksten en een
 * deel van de productdocumenten zijn Nederlands.
 */
const TOESTAND = [
  'supports',
  'processes',
  'handles',
  'reconciles',
  'is built',
  'is live',
  'is deployed',
  'runs in production',
  'ondersteunt',
  'verwerkt',
  'draait in productie',
];

function alle(map) {
  const uit = [];
  for (const naam of readdirSync(map)) {
    const pad = join(map, naam);
    if (statSync(pad).isDirectory()) uit.push(...alle(pad));
    else if (naam.endsWith('.md')) uit.push(pad);
  }
  return uit;
}

function relatief(pad) {
  return relative(REPO, pad).split('\\').join('/');
}

function frontMatter(inhoud) {
  if (!inhoud.startsWith('---')) return {};
  const einde = inhoud.indexOf('\n---', 3);
  if (einde === -1) return {};
  const velden = {};
  for (const regel of inhoud.slice(3, einde).split('\n')) {
    const i = regel.indexOf(':');
    if (i > 0) velden[regel.slice(0, i).trim()] = regel.slice(i + 1).trim();
  }
  return velden;
}

/** Wanneer is dit bestand voor het laatst gewijzigd volgens git? */
function laatsteCommit(pad) {
  try {
    return execFileSync('git', ['log', '-1', '--format=%cI', '--', pad], {
      cwd: REPO,
      encoding: 'utf8',
    }).trim();
  } catch {
    return '';
  }
}

/**
 * Getallen die een bewering dragen.
 *
 * Jaartallen, versienummers en lijstnummering vallen af: die zijn geen claim
 * maar opmaak. Wat overblijft zijn hoeveelheden, percentages en bedragen.
 */
function getallen(inhoud) {
  const uit = [];
  for (const match of inhoud.matchAll(/(?<![\w.-])(\d[\d.,]*)\s*(%|k|kB|MB|GB|ms|s\b|minutes?|hours?|days?|months?)?/g)) {
    const ruw = match[1] ?? '';
    const waarde = Number(ruw.replace(/[.,]/g, ''));
    if (!Number.isFinite(waarde)) continue;
    if (waarde >= 1990 && waarde <= 2100 && (match[2] ?? '') === '') continue; // jaartal
    if (waarde < 10 && (match[2] ?? '') === '') continue; // opsomming of klein detail
    const start = inhoud.lastIndexOf('\n', match.index ?? 0) + 1;
    const eind = inhoud.indexOf('\n', match.index ?? 0);
    uit.push({
      waarde: ruw + (match[2] ?? ''),
      regel: inhoud.slice(start, eind === -1 ? undefined : eind).trim().slice(0, 160),
    });
  }
  return uit;
}

function ids(inhoud, prefix) {
  return [...new Set([...inhoud.matchAll(new RegExp(`\\b${prefix}-[A-Z0-9-]+`, 'g'))].map((m) => m[0]))].sort();
}

function toestandsclaims(inhoud) {
  const uit = [];
  for (const regel of inhoud.split('\n')) {
    const laag = regel.toLowerCase();
    if (TOESTAND.some((w) => laag.includes(w))) uit.push(regel.trim().slice(0, 180));
  }
  return uit;
}

const documenten = alle(DOCS).map((pad) => {
  const inhoud = readFileSync(pad, 'utf8');
  const velden = frontMatter(inhoud);
  return {
    pad: relatief(pad),
    titel: velden['title'] ?? '(geen)',
    status: velden['status'] ?? '(geen)',
    bijgewerkt: velden['last_updated'] ?? '(geen)',
    laatsteCommit: laatsteCommit(pad).slice(0, 10),
    woorden: inhoud.split(/\s+/).length,
    getallen: getallen(inhoud),
    src: ids(inhoud, 'SRC'),
    dec: ids(inhoud, 'DEC'),
    toestand: toestandsclaims(inhoud),
  };
});

const doel = process.argv.find((a) => a.endsWith('.md'));
if (doel !== undefined) {
  const doc = documenten.find((d) => d.pad.endsWith(doel.replace(/^.*docs\//, 'docs/')));
  if (doc === undefined) {
    process.stderr.write(`Onbekend document: ${doel}\n`);
    process.exit(1);
  }
  process.stdout.write(`${JSON.stringify(doc, null, 2)}\n`);
} else if (process.argv.includes('--json')) {
  process.stdout.write(`${JSON.stringify(documenten, null, 2)}\n`);
} else {
  process.stdout.write(`\n${documenten.length} documenten\n\n`);
  process.stdout.write(
    `  ${'document'.padEnd(58)}${'status'.padEnd(12)}${'header'.padEnd(12)}${'commit'.padEnd(12)}  woorden  getal  SRC  DEC  stand\n`,
  );
  process.stdout.write(`  ${'-'.repeat(125)}\n`);
  for (const d of documenten.sort((a, b) => a.pad.localeCompare(b.pad, 'en'))) {
    // Een header die ouder is dan de laatste wijziging: het bestand veranderde
    // en niemand werkte de kop bij.
    const scheef = d.bijgewerkt !== '(geen)' && d.laatsteCommit !== '' && d.bijgewerkt < d.laatsteCommit;
    process.stdout.write(
      `  ${d.pad.replace('docs/', '').padEnd(58)}${d.status.padEnd(12)}${d.bijgewerkt.padEnd(12)}` +
        `${(scheef ? `${d.laatsteCommit} !` : d.laatsteCommit).padEnd(12)}` +
        `${String(d.woorden).padStart(9)}${String(d.getallen.length).padStart(7)}` +
        `${String(d.src.length).padStart(5)}${String(d.dec.length).padStart(5)}${String(d.toestand.length).padStart(7)}\n`,
    );
  }
  const scheef = documenten.filter(
    (d) => d.bijgewerkt !== '(geen)' && d.laatsteCommit !== '' && d.bijgewerkt < d.laatsteCommit,
  );
  process.stdout.write(`\n  ! ${scheef.length} document(en) met een kop die ouder is dan de laatste wijziging\n\n`);
}
