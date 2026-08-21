import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Gedeelde bodem onder de drie leverancierscontrolescripts.
 *
 * ============================================================================
 * WAAROM DEZE SCRIPTS BESTAAN
 * ============================================================================
 *
 * Het corpus in `packages/finance/test/corpus/` bewijst dat de matchingregels
 * kloppen op invoer met de **gedocumenteerde** vorm van Mollie. Dat is precies
 * wat het zegt, en het is minder dan het lijkt: het bewijst niets over de vorm
 * die Mollie werkelijk stuurt. Elke fixture in deze repository is uiteindelijk
 * geschreven door iemand die documentatie las.
 *
 * Deze scripts halen die leesronde weg. Ze toetsen onze aannames tegen het
 * artefact van de leverancier zelf — Mollie's eigen OpenAPI-specificatie,
 * Shopify's eigen schema, Exact's eigen resource-overzicht. Geen van drieën
 * kost een account, en dat is niet toevallig: het is de reden dat dit kán
 * terwijl [G-4](../../../docs/00_meta/MASTER_PROMPT_PHASE_12_TO_END.md) zegt dat
 * het afletterpad door niemand te sandboxen is.
 *
 * Wat ze **niet** bewijzen: dat de leverancier zich aan zijn eigen specificatie
 * houdt. Dat gat sluit alleen de eerste begeleide echte run.
 *
 * ============================================================================
 * WAAROM VASTGEPIND, EN WAAROM NIET GEVENDORD
 * ============================================================================
 *
 * `github.com/mollie/openapi` heeft **geen LICENSE-bestand** (gecontroleerd
 * 2026-08-21: zowel `LICENSE` als `LICENSE.md` geven 404). Onder de licentieregel
 * in `AGENTS.md` is een ontbrekende licentie geen permissieve licentie, dus het
 * bestand komt deze repository niet in. Het wordt opgehaald.
 *
 * En het wordt op een commit vastgepind, want het beweegt: de specificatie kreeg
 * op 2026-08-21 nog een commit. Een contract dat onder je handen verandert is
 * geen contract. `main` volgen zou betekenen dat de build van vandaag iets
 * anders toetst dan die van gisteren, zonder dat iemand iets veranderde.
 *
 * De cache in `.contract-cache/` is een snelheidsmaatregel, geen terugval. Hij
 * is gesleuteld op de vastgepinde versie, dus hij kan nooit iets ouds serveren
 * voor een nieuwe pin — en hij meldt zich, zodat een groene run nooit stilzwijgend
 * over het netwerk heen gelogen heeft.
 */

const HIER = dirname(fileURLToPath(import.meta.url));
export const WORTEL = resolve(HIER, '..', '..');
const CACHE = join(WORTEL, '.contract-cache');

/* -------------------------------------------------------------------------- */
/*  Rapportage                                                                 */
/* -------------------------------------------------------------------------- */

const fouten: string[] = [];
const waarschuwingen: string[] = [];

export function ok(regel: string): void {
  process.stdout.write(`  OK ${regel}\n`);
}

export function info(regel: string): void {
  process.stdout.write(`  · ${regel}\n`);
}

export function waarschuw(regel: string): void {
  waarschuwingen.push(regel);
  process.stdout.write(`  ! ${regel}\n`);
}

export function faal(regel: string): void {
  fouten.push(regel);
  process.stdout.write(`  x ${regel}\n`);
}

export function kop(regel: string): void {
  process.stdout.write(`\n${regel}\n\n`);
}

/**
 * Sluit af met de uitslag.
 *
 * Bewust geen `process.exit` verspreid door de scripts: één plek die beslist,
 * zodat een script niet halverwege kan stoppen met een groene indruk.
 */
export function afsluiten(naam: string): never {
  process.stdout.write('\n');
  if (fouten.length === 0) {
    const staart = waarschuwingen.length === 0 ? '' : ` (${waarschuwingen.length} waarschuwing(en))`;
    process.stdout.write(`${naam}: geen contractbreuk gevonden${staart}.\n\n`);
    process.exit(0);
  }
  process.stderr.write(`${naam}: ${fouten.length} contractbreuk(en).\n\n`);
  for (const fout of fouten) process.stderr.write(`  x ${fout}\n`);
  process.stderr.write('\n');
  process.exit(1);
}

/* -------------------------------------------------------------------------- */
/*  Ophalen                                                                    */
/* -------------------------------------------------------------------------- */

export interface OphaalOpties {
  /**
   * Wat deze inhoud vastpint — een commit-SHA, een API-versie, een datum.
   * Gaat mee in de cachesleutel, zodat een nieuwe pin nooit een oude cache leest.
   */
  readonly pin: string;
  readonly methode?: 'GET' | 'POST';
  readonly body?: string;
  readonly headers?: Readonly<Record<string, string>>;
  /** Niet cachen. Voor verzoeken waarvan het antwoord per keer hoort te verschillen. */
  readonly vers?: boolean;
  /**
   * Behandel een foutstatus als een geldig antwoord in plaats van als een storing.
   *
   * Nodig voor GraphQL: Shopify beantwoordt een ingetrokken API-versie met
   * **HTTP 400** en `{"error":"Invalid API version"}` in de body. Dat is precies
   * de informatie waar de versiecontrole om vraagt, en hem als onbereikbaarheid
   * behandelen zou de belangrijkste controle in dat script onmogelijk maken.
   * Alleen aanzetten waar de body het antwoord ís.
   */
  readonly statusIsAntwoord?: boolean;
}

/**
 * De cachesleutel, en waarom de body erin zit.
 *
 * Alle GraphQL-documenten gaan als POST naar hetzelfde adres. Zou de sleutel
 * alleen pin en URL bevatten, dan zouden ze elkaars antwoord lezen: het eerste
 * document schrijft de cache, de vier daarna krijgen dat antwoord terug en
 * worden groen zonder ooit verstuurd te zijn. Een contractcontrole die vier van
 * de vijf documenten niet toetst maar wel groen meldt, is erger dan geen.
 */
function cachePad(url: string, pin: string, body: string): string {
  const sleutel = createHash('sha256').update([pin, url, body].join('|')).digest('hex').slice(0, 32);
  return join(CACHE, `${sleutel}.txt`);
}

/**
 * Haalt een leveranciersartefact op.
 *
 * **Faalt hard.** Geen netwerk en geen cache betekent dat er niets getoetst is,
 * en dat is geen groene build. Een controle die stilzwijgend degradeert naar
 * "gevalideerd tegen niets" is gevaarlijker dan geen controle, omdat hij
 * geruststelt.
 */
export async function ophalen(url: string, opties: OphaalOpties): Promise<string> {
  const pad = cachePad(url, opties.pin, opties.body ?? "");
  if (opties.vers !== true && existsSync(pad)) {
    info(`uit cache (pin ${opties.pin}): ${url}`);
    return readFileSync(pad, 'utf8');
  }

  let antwoord: Response;
  try {
    antwoord = await fetch(url, {
      method: opties.methode ?? 'GET',
      ...(opties.body === undefined ? {} : { body: opties.body }),
      headers: { 'user-agent': 'stroomlijn-contractcontrole', ...(opties.headers ?? {}) },
    });
  } catch (oorzaak) {
    throw new Error(
      `${url} is niet bereikbaar (${String(oorzaak)}). ` +
        'Deze controle degradeert niet naar "overgeslagen": zonder het artefact van de leverancier ' +
        'is er niets getoetst.',
    );
  }

  if (!antwoord.ok && opties.statusIsAntwoord !== true) {
    throw new Error(`${url} gaf HTTP ${antwoord.status}. Zonder dit artefact is er niets getoetst.`);
  }

  const tekst = await antwoord.text();
  // Alleen een 200 wordt bewaard. Een 400 kan een geldig antwoord zijn (zie
  // `statusIsAntwoord`) maar een 5xx is een storing, en een gecachete storing
  // zou de volgende run laten slagen op iets dat nooit gelukt is.
  if (opties.vers !== true && antwoord.status === 200) {
    mkdirSync(CACHE, { recursive: true });
    writeFileSync(pad, tekst, 'utf8');
  }
  info(`opgehaald (pin ${opties.pin}): ${url} — ${tekst.length.toLocaleString('nl-NL')} tekens`);
  return tekst;
}

/**
 * Loopt door een geneste structuur en levert elk pad dat bestaat.
 *
 * Gebruikt om te toetsen dat een veld dat een connector léést, in de
 * specificatie van de leverancier voorkomt. Bewust op naam en niet op volledig
 * JSON-pad: OpenAPI-schema's zitten vol `allOf`, `oneOf` en `$ref`, en een
 * padvergelijking zou daar op stuklopen zonder dat er iets mis is.
 */
export function verzamelEigenschapsnamen(knoop: unknown, gevonden = new Set<string>()): Set<string> {
  if (Array.isArray(knoop)) {
    for (const kind of knoop) verzamelEigenschapsnamen(kind, gevonden);
    return gevonden;
  }
  if (typeof knoop !== 'object' || knoop === null) return gevonden;
  const object = knoop as Record<string, unknown>;
  const eigenschappen = object['properties'];
  if (typeof eigenschappen === 'object' && eigenschappen !== null) {
    for (const naam of Object.keys(eigenschappen)) gevonden.add(naam);
  }
  for (const waarde of Object.values(object)) verzamelEigenschapsnamen(waarde, gevonden);
  return gevonden;
}
