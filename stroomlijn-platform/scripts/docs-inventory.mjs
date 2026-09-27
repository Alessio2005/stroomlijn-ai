#!/usr/bin/env node
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Genereert de documentindex.
 *
 * Met de hand bijgehouden was hij per definitie verouderd: een index die je moet
 * onthouden bij te werken, is de eerste die achterloopt, en dan wijst hij naar
 * documenten die niet meer bestaan terwijl nieuwe ontbreken. Nu wordt hij
 * afgeleid uit wat er staat.
 *
 * Gebruik: node scripts/docs-inventory.mjs
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = resolve(ROOT, '..');
const DOCS = join(REPO, 'docs');
const DOEL = join(DOCS, '00_meta', 'document_inventory.md');

function alle(map) {
  const uit = [];
  for (const naam of readdirSync(map)) {
    const pad = join(map, naam);
    if (statSync(pad).isDirectory()) uit.push(...alle(pad));
    else if (naam.endsWith('.md')) uit.push(pad);
  }
  return uit;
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

const documenten = alle(DOCS)
  .map((pad) => {
    const relatief = relative(DOCS, pad).split('\\').join('/');
    const velden = frontMatter(readFileSync(pad, 'utf8'));
    return {
      pad: relatief,
      map: relatief.includes('/') ? relatief.slice(0, relatief.indexOf('/')) : '(root)',
      titel: velden['title'] ?? relatief,
      status: velden['status'] ?? '—',
      bijgewerkt: velden['last_updated'] ?? '—',
      eigenaar: velden['owner'] ?? '—',
    };
  })
  .sort((a, b) => a.pad.localeCompare(b.pad, 'en'));

/**
 * De datum van deze index is die van het nieuwste document dat hij beschrijft,
 * niet die van de klok.
 *
 * CI draait dit script en eist daarna nul diff. Met de datum van vandaag faalde
 * dat op elke dag na de dag waarop de index het laatst gegenereerd was, ook als
 * er geen document veranderd was. En de index noemt zichzelf: met de klok las
 * hij zijn eigen oude datum in en schreef hij een nieuwe, zodat één keer draaien
 * een index gaf die bij de volgende keer draaien weer veranderde. Beide vielen
 * pas op toen CI op GitHub draaide (2026-09-27).
 *
 * Nu is de uitvoer een zuivere functie van de andere documenten. docs-check
 * blijft tevreden, want een document dat vandaag verandert, draagt de datum van
 * vandaag, en daarmee deze index ook.
 */
const ZELF = relative(DOCS, DOEL).split('\\').join('/');
const bijgewerkt =
  documenten
    .filter((doc) => doc.pad !== ZELF && /^\d{4}-\d{2}-\d{2}$/.test(doc.bijgewerkt))
    .map((doc) => doc.bijgewerkt)
    .sort()
    .at(-1) ?? '—';
for (const doc of documenten) if (doc.pad === ZELF) doc.bijgewerkt = bijgewerkt;

const perMap = new Map();
for (const doc of documenten) {
  if (!perMap.has(doc.map)) perMap.set(doc.map, []);
  perMap.get(doc.map).push(doc);
}

const regels = [
  '---',
  'title: Document Inventory',
  'status: generated',
  'owner: documentation',
  `last_updated: ${bijgewerkt}`,
  '---',
  '',
  '# Document Inventory',
  '',
  '> **Generated file — do not edit by hand.**',
  '> Regenerate with `node scripts/docs-inventory.mjs`.',
  '>',
  '> A hand-maintained index is the first thing to fall behind: it is the file you',
  '> have to remember to update, so it ends up pointing at documents that no longer',
  '> exist while new ones are missing. This one is derived from what is actually there.',
  '',
  `**${documenten.length} documents**; the newest is dated ${bijgewerkt}.`,
  '',
];

for (const [map, docs] of [...perMap.entries()].sort((a, b) => a[0].localeCompare(b[0], 'en'))) {
  regels.push(`## ${map}`, '', '| Document | Title | Status | Owner | Last updated |', '|---|---|---|---|---|');
  for (const doc of docs) {
    const naam = doc.pad.includes('/') ? doc.pad.slice(doc.pad.indexOf('/') + 1) : doc.pad;
    regels.push(`| [\`${naam}\`](../${doc.pad}) | ${doc.titel} | ${doc.status} | ${doc.eigenaar} | ${doc.bijgewerkt} |`);
  }
  regels.push('');
}

writeFileSync(DOEL, `${regels.join('\n')}\n`, 'utf8');
process.stdout.write(`document_inventory.md geschreven: ${documenten.length} documenten\n`);
