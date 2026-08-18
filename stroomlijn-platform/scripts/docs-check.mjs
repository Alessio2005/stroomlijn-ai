#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Documentatie mag achterlopen op de code. Liegen mag hij nooit.
 *
 * Dat onderscheid is het hele punt van dit script. "Nog niet bijgewerkt" is een
 * gegeven bij een project dat beweegt; "beweert iets dat aantoonbaar niet klopt"
 * is iets anders, want dan neemt iemand er een beslissing op.
 *
 * Vijf controles, elk met een aanleiding:
 *
 *  1. **Kapotte interne links.** Een verwijzing naar een verwijderd document is
 *     een doodlopend spoor midden in een uitleg. Fase 5.3 vond er twee.
 *  2. **Verouderde testaantallen.** Dit getal heeft er al vier keer verkeerd
 *     gestaan (235, 436, 452, 711). Elke keer omdat iemand het overtypte en
 *     later niemand het meer nakeek. Nu wordt het gemeten in plaats van
 *     geloofd.
 *  3. **Herhaalde prijzen.** AGENTS.md-regel 3: prijzen staan alleen in
 *     pricing.md. Een prijs die op twee plekken staat, is een prijs die op één
 *     plek verouderd raakt -- en dan staat er ergens een bedrag dat een klant
 *     kan aanhalen.
 *  4. **De verwijderde motor.** Buiten een lijst met historische documenten
 *     hoort hij nergens meer genoemd te worden alsof hij bestaat.
 *  5. **Ontbrekende front-matter.** Zonder `status` en `last_updated` is niet te
 *     zien of een document nog geldt.
 *
 * Gebruik:
 *   node scripts/docs-check.mjs            controleren
 *   node scripts/docs-check.mjs --counts   ook de gemeten testaantallen tonen
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = resolve(ROOT, '..');
const DOCS = join(REPO, 'docs');

/**
 * Documenten die de verwijderde motor wél mogen noemen.
 *
 * Bewust een korte lijst met een reden per regel. Groeit hij, dan is dat een
 * signaal dat de geschiedenis in de lopende documentatie kruipt.
 */
const MOTOR_TOEGESTAAN = new Set([
  'docs/00_meta/adr_n8n_retention.md', // het historische besluit zelf
  'docs/00_meta/adr_n8n_removal.md', // het besluit dat het opheft
  'docs/00_meta/decisions.md', // DEC-008
  'docs/00_meta/changelog.md', // de geschiedenis
  'docs/00_meta/open_questions.md', // OQ-P0-001, gesloten
  'docs/00_meta/risk_register.md', // LEG-01, opgelost
  'docs/00_meta/sources.md', // SRC-011 en verwanten
  'docs/00_meta/audit.md',
  'docs/00_meta/audit_2026_08_13_readiness.md',
  'docs/00_meta/contradictions.md',
  'docs/00_meta/adr_phase4.md',
  'docs/00_meta/phase3_final_report.md',
  'docs/00_meta/phase3_gap_analysis.md',
  'docs/00_meta/phase4_final_report.md',
  'docs/00_meta/phase5_final_report.md',
  'docs/00_meta/phase6_final_report.md',
  'docs/00_meta/document_inventory.md',
  'docs/00_meta/MASTER_PROMPT_PHASE_6.md',
  'docs/00_meta/glossary.md',
  'docs/00_meta/assumptions.md',
  'docs/00_meta/documentation_audit_report.md',
  'docs/00_meta/pricing_decisions.md',
  'docs/09_finance/cashflow.md',
  // Verwijzen naar het besluitrecord bij naam; dat is de bedoelde vorm.
  'docs/04_technical/tech_stack.md',
  'docs/04_technical/architecture.md',
  'docs/00_meta/current_state.md',
  // Marktanalyse. Hier is n8n een *concurrent* -- een bestaand product in
  // dezelfde markt -- en niet iets van ons. Dat is een volstrekt legitieme
  // vermelding, en die mag niet verdwijnen omdat wij het pakket niet meer
  // gebruiken. De controle gaat over onze afhankelijkheden, niet over wie er
  // in de markt rondloopt.
  'docs/02_strategy/competitive_analysis.md',
  'docs/02_strategy/differentiation.md',
  'docs/02_strategy/pricing_research.md',
  'docs/00_meta/research_plan.md', // RF-04: het onderzoek naar díe licentie
]);

/**
 * Onze eigen planprijzen.
 *
 * De controle kijkt bewust hiernaar en niet naar elk euroteken. `/docs` staat
 * vol met bedragen die géén prijs zijn: marktcijfers van concurrenten,
 * loonkosten, omzetmodellen, voorbeeldfacturen in een uitleg over
 * uitzonderingen. Die allemaal markeren levert honderd waarschuwingen op waar
 * niemand doorheen leest, en dan doet de controle niets meer.
 *
 * Wat AGENTS.md-regel 3 beschermt is één ding: dat *onze* prijs op één plek
 * staat, zodat hij niet op de tweede plek verouderd achterblijft. Dit is die
 * lijst -- de huidige hypothese (DEC-013) en de teruggetrokken variant
 * (DEC-002), want een verouderde prijs die ergens blijft staan is precies het
 * gevaar.
 */
const PRIJSLIJSTEN = [
  [99, 199, 399], // de huidige hypothese (DEC-013)
  [750, 1500, 2500], // de teruggetrokken lijst (DEC-002) -- juist die mag nergens blijven staan
];

/** Documenten waarin een prijs mag staan. Precies één, plus de onderbouwing. */
const PRIJS_TOEGESTAAN = new Set([
  'docs/02_strategy/pricing.md',
  'docs/02_strategy/pricing_strategy.md',
  'docs/00_meta/pricing_decisions.md',
  'docs/00_meta/sources.md', // marktprijzen van anderen, met SRC-verwijzing
  'docs/00_meta/decisions.md',
  'docs/00_meta/changelog.md',
  'docs/00_meta/MASTER_PROMPT_PHASE_6.md',
]);

/**
 * Documenten die een moment vastleggen in plaats van de huidige stand.
 *
 * Een faserapport dat zegt "422 tests" beschrijft hoe het er tóén voor stond, en
 * dat is waar. Die bijwerken naar het aantal van vandaag zou het rapport
 * onwaar maken -- precies het omgekeerde van wat deze controle wil.
 */
const HISTORISCH = new Set([
  'docs/00_meta/phase3_final_report.md',
  'docs/00_meta/phase3_gap_analysis.md',
  'docs/00_meta/phase4_final_report.md',
  'docs/00_meta/phase5_final_report.md',
  'docs/00_meta/phase6_final_report.md',
  'docs/00_meta/audit.md',
  'docs/00_meta/audit_2026_08_13_readiness.md',
  'docs/00_meta/changelog.md',
  'docs/00_meta/documentation_audit_report.md',
  'docs/00_meta/MASTER_PROMPT_PHASE_6.md',
]);

const VERPLICHTE_FRONTMATTER = ['title', 'status', 'owner', 'last_updated'];

/* -------------------------------------------------------------------------- */

/**
 * Bestanden die geen documentatie zijn.
 *
 * Het opdrachtdocument van een fase is *invoer*: het beschrijft wat er gedaan
 * moest worden, niet hoe het platform in elkaar zit. Het langs deze controles
 * halen levert meldingen op over de opdracht in plaats van over het product.
 */
const GEEN_DOCUMENTATIE = new Set(['docs/00_meta/MASTER_PROMPT_PHASE_6.md']);

function alleDocumenten(map = DOCS) {
  const gevonden = [];
  for (const naam of readdirSync(map)) {
    const pad = join(map, naam);
    if (statSync(pad).isDirectory()) gevonden.push(...alleDocumenten(pad));
    else if (naam.endsWith('.md')) gevonden.push(pad);
  }
  return gevonden;
}

function relatief(pad) {
  return relative(REPO, pad).split('\\').join('/');
}

/** De front-matter van een document, of `null` wanneer die ontbreekt. */
function frontMatter(inhoud) {
  if (!inhoud.startsWith('---')) return null;
  const einde = inhoud.indexOf('\n---', 3);
  if (einde === -1) return null;
  const velden = {};
  for (const regel of inhoud.slice(3, einde).split('\n')) {
    const dubbelePunt = regel.indexOf(':');
    if (dubbelePunt <= 0) continue;
    velden[regel.slice(0, dubbelePunt).trim()] = regel.slice(dubbelePunt + 1).trim();
  }
  return velden;
}

/**
 * Het werkelijke aantal tests, gemeten en niet geloofd.
 *
 * Leest de laatste uitvoer van vitest wanneer die er is. Ontbreekt hij, dan
 * wordt de controle overgeslagen met een melding -- niet stilzwijgend
 * geslaagd, want dan is dit de vijfde keer dat het getal verkeerd staat.
 */
function gemetenTestaantal() {
  const rapport = join(ROOT, '.vitest-count.json');
  if (!existsSync(rapport)) return null;
  try {
    const { tests, files } = JSON.parse(readFileSync(rapport, 'utf8'));
    return typeof tests === 'number' ? { tests, files } : null;
  } catch {
    return null;
  }
}

function main() {
  const documenten = alleDocumenten().filter((pad) => !GEEN_DOCUMENTATIE.has(relatief(pad)));
  const bekend = new Set(documenten.map((pad) => relatief(pad)));
  const fouten = [];
  const waarschuwingen = [];

  const gemeten = gemetenTestaantal();

  for (const pad of documenten) {
    const naam = relatief(pad);
    const inhoud = readFileSync(pad, 'utf8');

    /* --- 1. Kapotte interne links --------------------------------------- */
    for (const match of inhoud.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
      const doel = (match[1] ?? '').split('#')[0]?.trim() ?? '';
      if (doel === '' || /^(https?:|mailto:)/.test(doel)) continue;
      const absoluut = resolve(dirname(pad), doel);
      const opgelost = relatief(absoluut);
      // Ook `existsSync` bij een .md: `bekend` bevat alleen wat ónder /docs
      // staat, en een verwijzing naar AGENTS.md in de repo-wortel is volstrekt
      // geldig. Alleen de documentenlijst raadplegen markeerde die ten onrechte.
      if (!bekend.has(opgelost) && !existsSync(absoluut)) {
        fouten.push(`${naam}: link naar een bestand dat niet bestaat -> ${doel}`);
      }
    }

    /* --- 2. Verouderde testaantallen ------------------------------------ */
    // `[ \t]` en niet `\s`: die laatste loopt over regeleinden heen en koppelt
    // dan een getal uit de ene regel aan het woord "tests" uit de volgende.
    // Dat leverde een melding op over "399 caps" in een prijzentabel.
    if (gemeten !== null && !HISTORISCH.has(naam)) {
      for (const match of inhoud.matchAll(/\b(\d{3,4})[ \t]+(?:server[ \t]+)?tests?\b/gi)) {
        const genoemd = Number(match[1]);
        // Alleen klagen over getallen in de buurt van een testaantal; een
        // jaartal of een bedrag is iets anders.
        if (genoemd < 100 || genoemd > 5000) continue;
        if (genoemd !== gemeten.tests) {
          fouten.push(
            `${naam}: noemt ${genoemd} tests, gemeten zijn er ${gemeten.tests}. ` +
              'Dit getal stond er al vier keer verkeerd; werk het bij of laat het weg.',
          );
        }
      }
    }

    /* --- 3. Herhaalde prijzen ------------------------------------------- */
    //
    // Alleen een volledige prijslijst telt, niet elk los bedrag.
    //
    // De eerste versie markeerde elk voorkomen van een planprijs. Dat gaf ruim
    // honderd waarschuwingen: `/docs` bespreekt prijzen voortdurend in
    // analyses ("bij EUR 99 komt de unit economics uit op..."), en dat is geen
    // herhaling van de prijslijst maar een redenering erover. Een controle die
    // honderd regels produceert waar niemand doorheen leest, bewaakt niets.
    //
    // Wat regel 3 beschermt is smaller: dat de *lijst* op een plek staat, zodat
    // hij niet elders verouderd blijft hangen. Een document dat alle drie de
    // tarieven noemt zonder naar pricing.md te verwijzen, is een tweede
    // prijslijst -- en dat is precies wat er niet mag.
    if (!PRIJS_TOEGESTAAN.has(naam) && !/pricing(_strategy)?\.md/.test(inhoud)) {
      const genoemd = new Set();
      for (const match of inhoud.matchAll(/€\s?([\d.,]+)/g)) {
        genoemd.add(Number((match[1] ?? '').replace(/[.,]/g, '')));
      }
      for (const lijst of PRIJSLIJSTEN) {
        if (lijst.every((prijs) => genoemd.has(prijs))) {
          waarschuwingen.push(
            `${naam}: herhaalt de volledige prijslijst (${lijst.join(' / ')}) zonder naar ` +
              'pricing.md te verwijzen (AGENTS.md regel 3)',
          );
        }
      }
    }

    /* --- 4. De verwijderde motor ---------------------------------------- */
    if (!MOTOR_TOEGESTAAN.has(naam) && /\bn8n\b/i.test(inhoud)) {
      fouten.push(
        `${naam}: noemt de verwijderde executiemotor. Zie DEC-008; ` +
          'staat er geschiedenis in, zet het document dan op de allowlist in dit script.',
      );
    }

    /* --- 5. Front-matter ------------------------------------------------- */
    const velden = frontMatter(inhoud);
    if (velden === null) {
      fouten.push(`${naam}: geen front-matter`);
    } else {
      const ontbreekt = VERPLICHTE_FRONTMATTER.filter((veld) => (velden[veld] ?? '') === '');
      if (ontbreekt.length > 0) {
        fouten.push(`${naam}: front-matter mist ${ontbreekt.join(', ')}`);
      }
    }
  }

  /* --- Rapport ---------------------------------------------------------- */

  process.stdout.write(`\nDocumentatiecontrole - ${documenten.length} documenten\n\n`);

  if (gemeten === null) {
    process.stdout.write(
      '  ! testaantallen niet gecontroleerd: stroomlijn-platform/.vitest-count.json ontbreekt.\n' +
        '    Draai `npm test` (die schrijft het bestand) voordat u hierop vertrouwt.\n\n',
    );
  } else if (process.argv.includes('--counts')) {
    process.stdout.write(`  gemeten: ${gemeten.tests} tests in ${gemeten.files} bestanden\n\n`);
  }

  for (const waarschuwing of waarschuwingen) process.stdout.write(`  ! ${waarschuwing}\n`);
  if (waarschuwingen.length > 0) process.stdout.write('\n');

  if (fouten.length === 0) {
    process.stdout.write(`  Geen onwaarheden gevonden.\n\n`);
    return;
  }

  process.stderr.write(`  ${fouten.length} probleem(en):\n\n`);
  for (const fout of fouten) process.stderr.write(`  x ${fout}\n`);
  process.stderr.write('\n');
  process.exit(1);
}

main();
