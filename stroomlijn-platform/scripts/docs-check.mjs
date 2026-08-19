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

/**
 * De toegestane statussen. Bewust een gesloten verzameling.
 *
 * Een status hoort in één oogopslag te zeggen of een document nog geldt. Zodra
 * er vrije tekst in mag, wordt het een samenvatting — en dan reist die
 * samenvatting mee naar `document_inventory.md`, waar hij zonder context staat.
 */
const STATUSSEN = new Set(['active', 'draft', 'research', 'superseded', 'archived', 'generated']);

const VANDAAG = new Date().toISOString().slice(0, 10);

/* -------------------------------------------------------------------------- */

/**
 * Bestanden die geen documentatie zijn.
 *
 * Het opdrachtdocument van een fase is *invoer*: het beschrijft wat er gedaan
 * moest worden, niet hoe het platform in elkaar zit. Het langs deze controles
 * halen levert meldingen op over de opdracht in plaats van over het product.
 */
const GEEN_DOCUMENTATIE = new Set(
  [
    'docs/00_meta/MASTER_PROMPT_PHASE_6.md',
    'docs/00_meta/MASTER_PROMPT_PHASE_7.md',
    'docs/00_meta/MASTER_PROMPT_WEBSITE.md',
  ],
);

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
    const { tests, files, full } = JSON.parse(readFileSync(rapport, 'utf8'));
    // Alleen een volledige run telt. Een gefilterde run schrijft een deelaantal
    // weg, en daarop afgaan zou elk document als onwaar bestempelen omdat
    // iemand toevallig één testbestand draaide.
    if (full !== true) return null;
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

  // Status per document, vooraf ingelezen: de linkcontrole hieronder moet weten
  // of het doel zichzelf superseded noemt, en dat staat in het andere bestand.
  const statusVan = new Map();
  for (const pad of documenten) {
    statusVan.set(relatief(pad), frontMatter(readFileSync(pad, 'utf8'))?.['status'] ?? '');
  }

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
        continue;
      }

      // Een link naar een document dat zichzelf superseded noemt.
      //
      // Mechanisch klopt zo'n link: het bestand bestaat. Voor de lezer is hij
      // een doodlopend spoor -- hij komt aan bij een document dat begint met
      // "gebruik mij niet". AGENTS.md-regel 3 wees tot 2026-08-18 naar
      // pricing.md, dat sinds DEC-013 superseded is; elke "link naar
      // pricing.md" stuurde iemand dus naar de teruggetrokken tarieven.
      //
      // Het historische register mag er wel naar wijzen: dat is precies waar
      // een superseded document thuishoort.
      if (bekend.has(opgelost) && !HISTORISCH.has(naam) && !MOTOR_TOEGESTAAN.has(naam)) {
        const status = (statusVan.get(opgelost) ?? '').toLowerCase();
        if (status === 'superseded') {
          fouten.push(
            `${naam}: verwijst naar ${doel}, dat superseded is. Wijs naar de opvolger, ` +
              'of zeg er in de zin bij dat dit historie is.',
          );
        }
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

        // Een deelaantal is geen bewering over het totaal. "344 tests in
        // packages/finance" is waar naast "985 tests" — en iemand dwingen die
        // zin te vermijden maakt de documentatie armer, niet juister.
        //
        // Bewust een venster en niet de regel: markdown breekt een zin af waar
        // de kolombreedte op is, dus "344 tests in" en `packages/finance`
        // belanden geregeld op twee regels. Een regelgebaseerde controle mist
        // die en meldt dan een deelaantal als onwaarheid.
        const positie = match.index ?? 0;
        const venster = inhoud.slice(Math.max(0, positie - 120), positie + 120);
        if (/packages\/|apps\/|\.test\.|`[a-z@][\w/@-]+`/.test(venster)) continue;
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
    //
    // Aanwezig zijn is niet genoeg; de velden moeten ook iets betekenen.
    //
    // De aanleiding is concreet. `first_end_to_end_run.md` had als status
    // "BLOCKED on credentials only -- the chain is complete and tested end to
    // end". Dat is geen status maar een zin, en `document_inventory.md` zette
    // hem woordelijk in een tabel. Wie de index las, zag "complete and tested
    // end to end" zonder één van de voorbehouden die in het document zelf
    // staan -- terwijl de eerste regel daarvan luidt dat de live run níet heeft
    // plaatsgevonden. Een vrij tekstveld in een kop is een claim die reist.
    const velden = frontMatter(inhoud);
    if (velden === null) {
      fouten.push(`${naam}: geen front-matter`);
    } else {
      const ontbreekt = VERPLICHTE_FRONTMATTER.filter((veld) => (velden[veld] ?? '') === '');
      if (ontbreekt.length > 0) {
        fouten.push(`${naam}: front-matter mist ${ontbreekt.join(', ')}`);
      }

      const status = (velden['status'] ?? '').toLowerCase();
      if (status !== '' && !STATUSSEN.has(status)) {
        fouten.push(
          `${naam}: status "${velden['status']}" hoort niet bij een gesloten verzameling ` +
            `(${[...STATUSSEN].join(', ')}). Een vrije tekst is geen status, en hij belandt ` +
            'woordelijk in document_inventory.md.',
        );
      }

      // `superseded` zonder wijzer is een doodlopend spoor: de lezer weet dat
      // dit niet meer geldt en niet wat er wél geldt.
      if (status === 'superseded') {
        const wijzer = velden['superseded_by'] ?? '';
        if (wijzer === '') {
          fouten.push(`${naam}: status is superseded maar er is geen superseded_by`);
        } else if (!existsSync(resolve(dirname(pad), wijzer)) && !bekend.has(`docs/00_meta/${wijzer}`)) {
          fouten.push(`${naam}: superseded_by wijst naar ${wijzer}, dat niet bestaat`);
        }
      }

      const datum = velden['last_updated'] ?? '';
      if (datum !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(datum)) {
        fouten.push(`${naam}: last_updated "${datum}" is geen ISO-datum (jjjj-mm-dd)`);
      } else if (datum > VANDAAG) {
        // Een datum in de toekomst betekent een typefout of een document dat
        // beweert bijgewerkt te zijn op een dag die nog moet komen.
        fouten.push(`${naam}: last_updated ${datum} ligt in de toekomst`);
      }
    }
  }

  /* --- 6. Bronnen: geciteerd maar niet bestaand, of andersom -------------- */
  //
  // AGENTS.md-regel 4: een claim over een externe API, een wet of een
  // marktcijfer heeft een `SRC-` nodig. Twee manieren waarop dat stukgaat en
  // allebei zijn ze stil:
  //
  //  - Een document citeert SRC-042 en die staat niet in sources.md. Dan ziet
  //    de claim er onderbouwd uit en is hij dat niet -- erger dan geen bron,
  //    want het vinkje is er wel.
  //  - Een bron staat in sources.md en niemand citeert hem. Meestal dood
  //    gewicht; soms een claim die stilletjes zijn onderbouwing kwijtraakte
  //    toen de zin eromheen werd herschreven.
  {
    const bronnenPad = join(DOCS, '00_meta', 'sources.md');
    if (existsSync(bronnenPad)) {
      const bronnen = readFileSync(bronnenPad, 'utf8');
      const gedefinieerd = new Set(
        [...bronnen.matchAll(/^###\s+(SRC-\d+)/gm)].map((m) => m[1] ?? ''),
      );

      const geciteerd = new Map();
      for (const pad of documenten) {
        const naam = relatief(pad);
        if (naam === 'docs/00_meta/sources.md') continue;
        // Alleen inline code weghalen, niet de blokken.
        //
        // Een `SRC-` tussen backticks midden in een zin is een vóórbeeld: een
        // document dat deze controle beschrijft, noemt een niet-bestaand id om
        // te laten zien wat er dan gebeurt. Dat als ontbrekende bron melden is
        // de controle die over zichzelf valt.
        //
        // Codeblokken juist wél meenemen: `pricing_research.md` zet zijn
        // bronvermeldingen in een uitgelijnde tabel binnen een blok, en die
        // overslaan maakte twee echte citaten onzichtbaar — waarna de bronnen
        // ten onrechte als ongebruikt werden gemeld.
        const zonderInlineCode = readFileSync(pad, 'utf8').replace(/`[^`\n]*`/g, '');
        for (const match of zonderInlineCode.matchAll(/\bSRC-\d+/g)) {
          if (!geciteerd.has(match[0])) geciteerd.set(match[0], []);
          const waar = geciteerd.get(match[0]);
          if (!waar.includes(naam)) waar.push(naam);
        }
      }

      for (const [id, waar] of [...geciteerd.entries()].sort()) {
        if (!gedefinieerd.has(id)) {
          fouten.push(
            `${id} wordt geciteerd in ${waar.join(', ')} maar staat niet in sources.md. ` +
              'Een claim met een bronverwijzing die nergens heen wijst, ziet er onderbouwd uit zonder het te zijn.',
          );
        }
      }
      for (const id of [...gedefinieerd].sort()) {
        if (!geciteerd.has(id)) {
          waarschuwingen.push(`${id} staat in sources.md maar wordt nergens geciteerd`);
        }
      }
    }
  }

  /* --- 7. Besluiten: open in het ene document, gesloten in het andere ------ */
  //
  // `decisions.md` is volgens AGENTS.md de waarheid over intentie. Staat een
  // DEC daar als DECIDED en noemt een ander document hem open, dan handelt
  // iemand naar een vraag die al beantwoord is -- of erger, andersom.
  {
    const besluitenPad = join(DOCS, '00_meta', 'decisions.md');
    if (existsSync(besluitenPad)) {
      const besluiten = readFileSync(besluitenPad, 'utf8');
      const openLijst = besluiten.slice(besluiten.indexOf('## Decisions still OPEN'));
      const nogOpen = new Set([...openLijst.matchAll(/\bDEC-\d+/g)].map((m) => m[0]));
      const beslist = new Set([...besluiten.matchAll(/^##\s+(DEC-\d+)\s+—/gm)].map((m) => m[1] ?? ''));

      for (const id of beslist) {
        if (nogOpen.has(id)) {
          fouten.push(
            `${id} staat in decisions.md zowel als eigen besluit áls in de lijst "still OPEN". ` +
              'Een van de twee is fout.',
          );
        }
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
