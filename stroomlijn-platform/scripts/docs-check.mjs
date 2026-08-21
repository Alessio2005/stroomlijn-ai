#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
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
 *  6. **Een `last_updated` die niet waar is.** Zeventien documenten beweerden op
 *     2026-08-20 bijgewerkt te zijn op 11 augustus, terwijl er inhoud in stond
 *     van de negentiende. `decisions.md` droeg DEC-020 (2026-08-19) onder een
 *     kop die 2026-08-11 zei. Controle 5 keek of het veld *bestond*; niet of
 *     het *klopte*. Een met de hand bijgehouden waarheidsclaim vergaat precies
 *     zoals het testaantal verging — en dat probleem is hier al één keer
 *     opgelost door het te meten. Zie DEC-025.
 *  7. **Getallen buiten `/docs`.** F-05: de platform-README noemde een
 *     testaantal dat 269 tests achterliep, en deze controle keek er niet naar
 *     omdat zijn bereik `/docs/**` was. De leugen stond netjes buiten de
 *     schijnwerper. Nu worden de README's van platform en site meegenomen in
 *     controle 2 en 3.
 *
 * Gebruik:
 *   node scripts/docs-check.mjs             controleren
 *   node scripts/docs-check.mjs --counts    ook de gemeten testaantallen tonen
 *   node scripts/docs-check.mjs --fix-dates elke verouderde last_updated bijwerken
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
  'docs/00_meta/phase11_final_report.md',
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
  // Een faserapport legt een moment vast. Het aantal dat erin staat was waar op
  // de dag van het rapport; bijwerken naar vandaag zou het rapport onwaar maken.
  'docs/00_meta/phase8_final_report.md',
  'docs/00_meta/phase9_final_report.md',
  'docs/00_meta/phase11_final_report.md',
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
    'docs/00_meta/MASTER_PROMPT_PHASE_8.md',
    'docs/00_meta/MASTER_PROMPT_PHASE_9.md',
    'docs/00_meta/MASTER_PROMPT_PHASE_11.md',
    'docs/00_meta/MASTER_PROMPT_WEBSITE.md',
    // Het herontwerp-opdrachtdocument van fase 10. Zelfde soort bestand als de
    // andere master prompts: invoer, geen beschrijving van het product.
    'docs/00_meta/stroomlijn_master_prompt.md',
  ],
);

/**
 * Bestanden buiten `/docs` die wél meegecontroleerd worden op getallen.
 *
 * F-05: `stroomlijn-platform/README.md` noemde "711 server- + 17 webtests"
 * terwijl er 997 waren. De controle miste dat, want zijn bereik was `/docs/**`.
 * Dat is de vijfde plek waar dat getal verouderd stond, en telkens net buiten
 * het licht. Een bewaker met een blinde vlek is een uitnodiging om de leugen
 * daarheen te verplaatsen.
 *
 * Alleen de getallencontroles (2) en de prijzencontrole (3) draaien hierop.
 * Front-matter en `last_updated` horen bij documentatie, en een README is dat
 * niet — die eisen zouden hier alleen ruis opleveren.
 */
const BUITEN_DOCS = ['stroomlijn-platform/README.md', 'stroomlijn-website/README.md', 'AGENTS.md'];

/**
 * De laatste wijzigingsdatum van een bestand, gemeten in plaats van geloofd.
 *
 * Twee bronnen, in deze volgorde:
 *
 *  1. **De werkboom.** Staat het bestand als gewijzigd in `git status`, dan is
 *     de commitdatum verouderd per definitie: er ligt nieuwere inhoud. Dan telt
 *     de mtime van het bestand zelf. Zonder deze stap zou de controle in een
 *     vuile werkboom stilzwijgend slagen op precies het moment dat iemand een
 *     document aan het herschrijven is — het moment waarop hij het meest nodig
 *     is.
 *  2. **De commitdatum.** In een schone kloon is dat de enige betrouwbare
 *     bron: `git checkout` schrijft alle mtimes op het moment van uitchecken,
 *     dus daar zegt de mtime niets.
 *
 * Zonder git-historie geeft dit `null` en wordt de controle overgeslagen — mét
 * melding. Stil overslaan is hoe het testaantal vier keer verkeerd bleef staan.
 */
function laatsteWijziging(git, pad) {
  if (git === null) return null;
  const relatiefPad = relative(REPO, pad).split('\\').join('/');
  if (git.gewijzigd.has(relatiefPad)) {
    // Alleen de mtime laten tellen wanneer de *inhoud* is veranderd.
    //
    // Zonder deze voorwaarde eet de controle zijn eigen staart op: `--fix-dates`
    // schrijft het bestand, de mtime springt naar vandaag, en de volgende ronde
    // eist dus vandaag als datum — voor honderd documenten waarvan alleen die
    // ene regel front-matter veranderde. Dat is precies het omgekeerde van wat
    // DEC-025 wil: het veld moet zeggen wanneer de *tekst* voor het laatst
    // veranderde, niet wanneer een script erlangs liep.
    if (lichaamIsGewijzigd(pad, relatiefPad)) {
      return new Date(statSync(pad).mtime).toISOString().slice(0, 10);
    }
  }
  return git.commitDatum.get(relatiefPad) ?? null;
}

/** Alles ná de front-matter. Dat is wat een lezer als "het document" ziet. */
function lichaam(inhoud) {
  if (!inhoud.startsWith('---')) return inhoud;
  const einde = inhoud.indexOf('\n---', 3);
  return einde === -1 ? inhoud : inhoud.slice(einde + 4);
}

/**
 * Verschilt de tekst onder de front-matter van wat er in HEAD staat?
 *
 * Een nieuw bestand (geen versie in HEAD) telt als gewijzigd: het is vandaag
 * ontstaan en hoort de datum van vandaag te dragen.
 */
function lichaamIsGewijzigd(pad, relatiefPad) {
  let opgeslagen;
  try {
    opgeslagen = execFileSync('git', ['show', `HEAD:${relatiefPad}`], {
      cwd: REPO,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return true;
  }
  return lichaam(readFileSync(pad, 'utf8')) !== lichaam(opgeslagen);
}

/**
 * Leest in één keer uit wat git over de werkboom weet.
 *
 * Bewust twee aanroepen in plaats van één per bestand: `git log` per document
 * over 119 documenten is 119 processen, en dat is op Windows seconden werk voor
 * niets. `--name-only` over de hele historie levert hetzelfde in één keer.
 */
function gitStand() {
  const draai = (args) =>
    execFileSync('git', args, { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  try {
    draai(['rev-parse', '--git-dir']);
  } catch {
    return null;
  }

  const gewijzigd = new Set();
  for (const regel of draai(['status', '--porcelain', '-z']).split('\0')) {
    if (regel === '') continue;
    // "XY pad" — en bij een hernoeming "R  nieuw" met het oude pad in het
    // volgende veld. Het nieuwe pad is wat op schijf ligt, en dat is wat telt.
    const pad = regel.slice(3).trim();
    if (pad !== '') gewijzigd.add(pad);
  }

  const commitDatum = new Map();
  const uitvoer = draai(['log', '--format=%x00%ad', '--date=short', '--name-only']);
  let datum = '';
  for (const regel of uitvoer.split('\n')) {
    if (regel.startsWith('\0')) {
      datum = regel.slice(1).trim();
      continue;
    }
    const pad = regel.trim();
    // De historie loopt van nieuw naar oud, dus de eerste keer dat een pad
    // langskomt is de laatste keer dat het gewijzigd is.
    if (pad !== '' && !commitDatum.has(pad)) commitDatum.set(pad, datum);
  }
  return { gewijzigd, commitDatum };
}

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
 *
 * **Drie uitkomsten, en het onderscheid is het hele punt.** Tot 2026-08-21
 * waren het er twee: bruikbaar, of niet gemeten. Een volledige run die rood was
 * of die een kwart stil oversloeg viel onder "bruikbaar", want `full` zei
 * alleen dat beide projecten meegedaan hadden. Deze controle bevestigde
 * daardoor elk document dat 1063 tests claimde, op een run waarin er 26 rood
 * stonden en 248 nooit gedraaid hebben.
 *
 *   { staat: 'gemeten' }      volledige, groene run -- getallen zijn bruikbaar
 *   { staat: 'ongemeten' }    geen bestand, of een gefilterde run -- waarschuwen
 *   { staat: 'onbetrouwbaar' } volledige run die niet groen was -- **falen**
 *
 * Die laatste is geen waarschuwing. Documentatie valideren tegen een gevallen
 * run is precies de fout die dit script bestaat om te voorkomen.
 */
function gemetenTestaantal() {
  const rapport = join(ROOT, '.vitest-count.json');
  if (!existsSync(rapport)) return { staat: 'ongemeten' };
  try {
    const meting = JSON.parse(readFileSync(rapport, 'utf8'));
    const { tests, files, full, green, failed, skipped } = meting;
    // Een gefilterde run schrijft een deelaantal weg, en daarop afgaan zou elk
    // document als onwaar bestempelen omdat iemand toevallig één testbestand
    // draaide. Dat is een waarschuwing, geen fout.
    if (full !== true) return { staat: 'ongemeten' };
    // Oudere bestanden kennen `green` nog niet. Die worden behandeld als
    // ongemeten in plaats van als groen: afwezig bewijs is geen bewijs.
    if (typeof green !== 'boolean') return { staat: 'ongemeten' };
    if (!green) return { staat: 'onbetrouwbaar', failed: failed ?? '?', skipped: skipped ?? '?' };
    return typeof tests === 'number' ? { staat: 'gemeten', tests, files } : { staat: 'ongemeten' };
  } catch {
    return { staat: 'ongemeten' };
  }
}

function main() {
  const documenten = alleDocumenten().filter((pad) => !GEEN_DOCUMENTATIE.has(relatief(pad)));
  const bekend = new Set(documenten.map((pad) => relatief(pad)));
  const fouten = [];
  const waarschuwingen = [];
  const verouderdeDatums = [];

  const meting = gemetenTestaantal();
  /**
   * `null` betekent hier "geen bruikbaar getal", en dat is bewust dezelfde
   * waarde voor "niet gemeten" als voor "gevallen run": in beide gevallen mag
   * geen enkel document ertegen gevalideerd worden. Het verschil zit in wat er
   * daarna gebeurt -- het eerste waarschuwt, het tweede faalt.
   */
  const gemeten = meting.staat === 'gemeten' ? { tests: meting.tests, files: meting.files } : null;
  const git = gitStand();
  const herstelDatums = process.argv.includes('--fix-dates');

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
      } else if (datum !== '') {
        /* --- 6. Is die datum wáár? (DEC-025) ---------------------------- */
        //
        // Alleen klagen wanneer het document *later* is gewijzigd dan het
        // beweert. Andersom — een datum die vooruitloopt op de laatste
        // wijziging — is geen leugen over de inhoud: iemand heeft het document
        // nagelezen en niets hoeven veranderen, en dat mag hij opschrijven.
        const echt = laatsteWijziging(git, pad);
        if (echt !== null && echt > datum) {
          verouderdeDatums.push({ naam, pad, datum, echt });
        }
      }
    }
  }

  /* --- 7. Getallen buiten /docs ------------------------------------------ */
  //
  // Zelfde twee controles als 2 en 3, op de bestanden die geen documentatie
  // zijn maar wel gelezen worden alsof ze het zijn.
  for (const naam of BUITEN_DOCS) {
    const pad = join(REPO, naam);
    if (!existsSync(pad)) continue;
    const inhoud = readFileSync(pad, 'utf8');

    if (gemeten !== null) {
      for (const match of inhoud.matchAll(/\b(\d{3,4})[ \t]+(?:server[ \t-]+)?tests?\b/gi)) {
        const genoemd = Number(match[1]);
        if (genoemd < 100 || genoemd > 5000) continue;
        const positie = match.index ?? 0;
        const venster = inhoud.slice(Math.max(0, positie - 120), positie + 120);
        if (/packages\/|apps\/|\.test\.|`[a-z@][\w/@-]+`/.test(venster)) continue;
        if (genoemd !== gemeten.tests) {
          fouten.push(
            `${naam}: noemt ${genoemd} tests, gemeten zijn er ${gemeten.tests}. ` +
              'Draai `npm test` of laat het getal weg — dit stond er al vijf keer verkeerd.',
          );
        }
      }
      // De Nederlandse samenstelling: "711 server- + 17 webtests". Die glipt
      // langs de regel hierboven omdat er een streepje en een plus tussen
      // staan, en dat is precies de vorm waarin F-05 in de README stond.
      for (const match of inhoud.matchAll(/\b(\d{3,4})[ \t]+server-[ \t]*\+/gi)) {
        const genoemd = Number(match[1]);
        if (genoemd !== gemeten.tests) {
          fouten.push(
            `${naam}: noemt ${genoemd} server-tests, gemeten zijn er ${gemeten.tests} in totaal. ` +
              'Splits het niet op — verwijs naar `npm test`.',
          );
        }
      }
    }

    if (!/pricing(_strategy)?\.md/.test(inhoud)) {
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

  if (meting.staat === 'onbetrouwbaar') {
    /**
     * Geen waarschuwing maar een fout, en het verschil is de reden dat deze
     * tak bestaat.
     *
     * De laatste volledige run was niet groen. Elk getal dat eruit komt is het
     * aantal verzamelde tests, niet het aantal geslaagde -- en documentatie die
     * "1063 tests, alles groen" zegt tegen zo'n meting bevestigen is exact de
     * onwaarheid die dit script moet vinden. Wie hier komt heeft geen
     * documentatieprobleem maar een testprobleem, en die volgorde hoort de
     * melding ook te hebben.
     */
    fouten.push(
      `de laatste volledige testrun was niet groen: ${meting.failed} gefaald, ${meting.skipped} overgeslagen. ` +
        'Testaantallen zijn daarom niet gecontroleerd -- valideren tegen een gevallen run bevestigt ' +
        'precies de onwaarheid die deze controle moet vinden. Repareer de suite en draai `npm test` opnieuw.',
    );
  }

  // Bij 'onbetrouwbaar' staat de harde fout er al; de zachte waarschuwing
  // eronder zou hetzelfde nog eens zeggen met een mildere toon, en dat is
  // precies de verkeerde indruk.
  if (gemeten === null && meting.staat !== 'onbetrouwbaar') {
    process.stdout.write(
      // Bewust twee oorzaken genoemd. De vorige tekst zei alleen "ontbreekt",
      // en de gewone aanleiding is de andere: `npm run test:corpus` draait
      // gefilterd en schrijft dan `full: false`. Wie dan naar het bestand keek,
      // zag het gewoon liggen en snapte de melding niet.
      '  ! testaantallen niet gecontroleerd: er is geen volledige meting.\n' +
        '    Of .vitest-count.json ontbreekt, of de laatste run was gefilterd\n' +
        '    (bijvoorbeeld `npm run test:corpus`) en telt dus maar een deel.\n' +
        '    Draai `npm test` voordat u hierop vertrouwt.\n\n',
    );
  } else if (process.argv.includes('--counts')) {
    process.stdout.write(`  gemeten: ${gemeten.tests} tests in ${gemeten.files} bestanden\n\n`);
  }

  if (git === null) {
    process.stdout.write(
      '  ! last_updated niet gecontroleerd: geen git-historie in deze map.\n' +
        '    De datums zijn dus onbewezen. Zie DEC-025.\n\n',
    );
  }

  /* --- last_updated: melden, of bijwerken op verzoek --------------------- */
  if (verouderdeDatums.length > 0) {
    if (herstelDatums) {
      for (const { pad, datum, echt } of verouderdeDatums) {
        const inhoud = readFileSync(pad, 'utf8');
        // Alleen in de front-matter vervangen, niet in de tekst eronder: een
        // document dat het veld beschrijft, noemt de naam ook in een zin.
        const einde = inhoud.indexOf('\n---', 3);
        const kop = inhoud.slice(0, einde).replace(`last_updated: ${datum}`, `last_updated: ${echt}`);
        writeFileSync(pad, kop + inhoud.slice(einde));
      }
      process.stdout.write(`  ${verouderdeDatums.length} datum(s) bijgewerkt naar de gemeten waarde.\n\n`);
    } else {
      for (const { naam, datum, echt } of verouderdeDatums) {
        fouten.push(
          `${naam}: last_updated zegt ${datum}, maar het document is op ${echt} nog gewijzigd. ` +
            'Werk het veld bij (of draai `npm run docs:check -- --fix-dates`). Zie DEC-025.',
        );
      }
    }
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
