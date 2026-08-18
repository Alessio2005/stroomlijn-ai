/**
 * De matching-engine.
 *
 * **Er is hier geen confidence score.** Dat is de belangrijkste ontwerpkeuze in
 * dit bestand en hij verdient uitleg, want een getal tussen 0 en 1 voelt
 * geavanceerder.
 *
 * Een score van 0,87 is niet uit te leggen aan een boekhouder, niet te
 * verdedigen bij een controle, en niet te debuggen als hij een keer fout zit:
 * je kunt hem alleen bijstellen tot de uitkomst bevalt, en dan heb je op je
 * eigen testset gefit. Erger nog, hij nodigt uit tot een drempel — "boek
 * automatisch boven 0,9" — en dan hangt er echt geld aan een getal waarvan
 * niemand kan zeggen wat het betekent.
 *
 * In plaats daarvan: **benoemde regels die vuren of niet vuren.** Een match
 * draagt de lijst regels die vuurden. Het niveau volgt daaruit, deterministisch.
 * "Gematcht op REF_EXACT en AMOUNT_EQUAL" is een zin die je aan een klant kunt
 * laten zien en waar een accountant iets mee kan.
 *
 * De regels staan hieronder in volgorde van bewijskracht, en dat is ook de
 * volgorde waarin ze geprobeerd worden.
 */

import type { Money } from './money.js';
import { equals as moneyEquals, subtract, withinTolerance, zero } from './money.js';
import type { OpenItem, Order, Payment } from './canonical.js';

/* -------------------------------------------------------------------------- */
/*  Regels                                                                     */
/* -------------------------------------------------------------------------- */

export type MatchRule =
  /** De betaling draagt het ordernummer letterlijk in een gestructureerd veld. */
  | 'REF_EXACT'
  /** Het ordernummer staat in de vrije omschrijving, herkend met een strak patroon. */
  | 'REF_IN_DESCRIPTION'
  /** Bedrag en valuta zijn exact gelijk. */
  | 'AMOUNT_EQUAL'
  /** Bedrag valt binnen de ingestelde tolerantie. */
  | 'AMOUNT_WITHIN_TOLERANCE'
  /** Klantkenmerk komt overeen. */
  | 'CUSTOMER_EQUAL'
  /** De betaling valt binnen het tijdvenster na de order. */
  | 'TIME_WINDOW'
  /** Precies één kandidaat kwam door alle filters heen. */
  | 'SOLE_CANDIDATE';

export type MatchTier =
  /** Deterministisch. Mag zonder mens door naar de beleidslaag. */
  | 'exact'
  /** Sterk bewijs, maar niet sluitend. Beleid bepaalt of er een mens bij moet. */
  | 'high'
  /** Aannemelijk. Altijd een mens. */
  | 'low'
  /** Geen bruikbare kandidaat. Levert een uitzondering op. */
  | 'none';

export interface MatchExplanation {
  readonly rule: MatchRule;
  /** Wat er vergeleken is, zodat de uitleg zelfdragend is. */
  readonly detail: string;
}

export interface MatchResult<T> {
  readonly tier: MatchTier;
  readonly candidate: T | null;
  readonly rules: readonly MatchRule[];
  readonly explanations: readonly MatchExplanation[];
  /** Alle kandidaten die op het eind overbleven. Meer dan één = meerduidig. */
  readonly ambiguousWith: readonly T[];
  /** Verschil tussen de twee bedragen; null wanneer er geen kandidaat is. */
  readonly difference: Money | null;
}

export interface MatchSettings {
  /**
   * Hoeveel bedragverschil nog "gelijk" heet. Standaard nul: bij een
   * uitbetaling van honderden posten stapelt één cent per post op tot een
   * verschil dat niemand meer kan verklaren.
   */
  readonly amountTolerance: Money;
  /** Hoe lang na de order een betaling nog bij die order kan horen. */
  readonly timeWindowHours: number;
  /**
   * Patroon waarmee een ordernummer uit vrije tekst gehaald wordt. Bewust per
   * tenant instelbaar: elke webshop nummert anders, en een te ruim patroon
   * levert valse koppelingen op die erger zijn dan geen koppeling.
   */
  readonly referencePattern: RegExp | null;
}

export const DEFAULT_MATCH_SETTINGS: MatchSettings = Object.freeze({
  amountTolerance: zero('EUR'),
  timeWindowHours: 72,
  referencePattern: null,
});

/* -------------------------------------------------------------------------- */
/*  Normalisatie van referenties                                               */
/* -------------------------------------------------------------------------- */

/**
 * `#1023`, `1023 ` en `nr. 1023` zijn hetzelfde ordernummer. `1023A` niet.
 *
 * De normalisatie is bewust beperkt tot hoofdletters, spaties en een klein
 * aantal leestekens. Alles agressiever — cijfers eruit trekken, nullen strippen
 * — koppelt vroeg of laat order 1023 aan order 01023, en die fout is stil.
 */
export function normalizeReference(value: string): string {
  return value.trim().toUpperCase().replace(/^[#NR.\s-]+/u, '').replace(/\s+/gu, ' ').trim();
}

export function referencesMatch(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return false;
  const left = normalizeReference(a);
  const right = normalizeReference(b);
  return left !== '' && left === right;
}

/**
 * Haalt een ordernummer uit vrije tekst met een door de tenant ingesteld
 * patroon. Zonder patroon gebeurt er niets — raden op vrije tekst is precies
 * hoe je een betaling aan de verkeerde order hangt.
 */
export function extractReference(text: string | null, pattern: RegExp | null): string | null {
  if (text === null || pattern === null) return null;
  const source = pattern.source;
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
  const matches = [...text.matchAll(new RegExp(source, flags))];
  // Twee verschillende ordernummers in één omschrijving is geen match maar een
  // uitzondering: kiezen zou raden zijn.
  const found = new Set(matches.map((m) => normalizeReference(m[1] ?? m[0])).filter((v) => v !== ''));
  if (found.size !== 1) return null;
  return [...found][0] as string;
}

/* -------------------------------------------------------------------------- */
/*  Betaling ↔ order                                                           */
/* -------------------------------------------------------------------------- */

/**
 * De drempel waarboven het platform zonder mens handelt.
 *
 * Vastgelegd als DEC-018 (docs/00_meta/decisions.md). Alleen `exact` wordt
 * uitgevoerd; al het andere gaat langs een mens. Dit stond tot 2026-08-18
 * nergens opgeschreven, terwijl het de meest ingrijpende regel van het systeem
 * is -- hij bepaalt wanneer er geld beweegt zonder dat iemand het heeft gezien.
 */
function tierFromRules(rules: readonly MatchRule[]): MatchTier {
  const has = (rule: MatchRule): boolean => rules.includes(rule);

  // Exact: een harde referentie én een exact bedrag. Niets anders haalt dit
  // niveau, ook niet vier zwakkere regels bij elkaar — bewijskracht stapelt niet.
  if ((has('REF_EXACT') || has('REF_IN_DESCRIPTION')) && has('AMOUNT_EQUAL')) return 'exact';

  // Hoog: referentie zonder exact bedrag, of exact bedrag met klant én tijd.
  if (has('REF_EXACT') || has('REF_IN_DESCRIPTION')) return 'high';
  if (has('AMOUNT_EQUAL') && has('CUSTOMER_EQUAL') && has('TIME_WINDOW')) return 'high';

  // Laag: er is iets, maar niet genoeg om zonder mens te boeken.
  if (has('AMOUNT_EQUAL') || has('AMOUNT_WITHIN_TOLERANCE')) return 'low';

  return 'none';
}

function withinWindow(payment: Payment, order: Order, hours: number): boolean {
  const paidAt = payment.paidAt ?? payment.createdAt;
  const delta = paidAt.getTime() - order.placedAt.getTime();
  // Een klein negatief verschil is een tijdzone- of klokverschil, geen bewijs
  // van het tegendeel. Meer dan een uur terug in de tijd telt niet meer mee.
  return delta >= -3_600_000 && delta <= hours * 3_600_000;
}

/**
 * Zoekt de order die bij een betaling hoort.
 *
 * De volgorde is: filter op valuta (hard), verzamel bewijs per kandidaat,
 * bepaal het niveau, en houd over wat op het hoogste niveau overbleef. Bleven
 * er meerdere over, dan is de uitkomst meerduidig en géén match — dat is de
 * enige veilige uitkomst bij gelijkspel.
 */
export function matchPaymentToOrder(
  payment: Payment,
  orders: readonly Order[],
  settings: MatchSettings = DEFAULT_MATCH_SETTINGS,
): MatchResult<Order> {
  const scored = orders
    // Verschillende valuta is geen zwak bewijs maar een blokkade: omrekenen
    // vraagt een koers, en die verzinnen we niet.
    .filter((order) => order.totalInclVat.currency === payment.amount.currency)
    .map((order) => {
      const rules: MatchRule[] = [];
      const explanations: MatchExplanation[] = [];

      if (referencesMatch(payment.channelReference, order.reference)) {
        rules.push('REF_EXACT');
        explanations.push({
          rule: 'REF_EXACT',
          detail: `Betaling draagt kanaalreferentie '${payment.channelReference ?? ''}' = order '${order.reference}'.`,
        });
      } else {
        const extracted = extractReference(payment.description, settings.referencePattern);
        if (extracted !== null && referencesMatch(extracted, order.reference)) {
          rules.push('REF_IN_DESCRIPTION');
          explanations.push({
            rule: 'REF_IN_DESCRIPTION',
            detail: `Ordernummer '${extracted}' herkend in de omschrijving '${payment.description ?? ''}'.`,
          });
        }
      }

      if (moneyEquals(payment.amount, order.totalInclVat)) {
        rules.push('AMOUNT_EQUAL');
        explanations.push({ rule: 'AMOUNT_EQUAL', detail: `Bedragen exact gelijk.` });
      } else if (withinTolerance(payment.amount, order.totalInclVat, settings.amountTolerance)) {
        rules.push('AMOUNT_WITHIN_TOLERANCE');
        explanations.push({
          rule: 'AMOUNT_WITHIN_TOLERANCE',
          detail: `Verschil valt binnen de tolerantie van ${settings.amountTolerance.amount} minor units.`,
        });
      }

      if (
        payment.channelReference !== null &&
        order.customerReference !== null &&
        referencesMatch(payment.channelReference, order.customerReference)
      ) {
        rules.push('CUSTOMER_EQUAL');
        explanations.push({ rule: 'CUSTOMER_EQUAL', detail: `Klantkenmerk komt overeen.` });
      }

      if (withinWindow(payment, order, settings.timeWindowHours)) {
        rules.push('TIME_WINDOW');
        explanations.push({
          rule: 'TIME_WINDOW',
          detail: `Betaling valt binnen ${settings.timeWindowHours} uur na de order.`,
        });
      }

      return { order, rules, explanations, tier: tierFromRules(rules) };
    })
    .filter((entry) => entry.tier !== 'none');

  if (scored.length === 0) {
    return Object.freeze({
      tier: 'none' as const,
      candidate: null,
      rules: Object.freeze([]),
      explanations: Object.freeze([]),
      ambiguousWith: Object.freeze([]),
      difference: null,
    });
  }

  const rank: Readonly<Record<Exclude<MatchTier, 'none'>, number>> = { exact: 0, high: 1, low: 2 };
  const best = Math.min(...scored.map((entry) => rank[entry.tier as Exclude<MatchTier, 'none'>]));
  const leaders = scored.filter((entry) => rank[entry.tier as Exclude<MatchTier, 'none'>] === best);

  // Meerdere even sterke kandidaten: bewust géén keuze. Zie MULTIPLE_CANDIDATES.
  if (leaders.length > 1) {
    return Object.freeze({
      tier: 'none' as const,
      candidate: null,
      rules: Object.freeze([]),
      explanations: Object.freeze([
        {
          rule: 'SOLE_CANDIDATE' as const,
          detail:
            `${leaders.length} kandidaten passen even goed (${leaders.map((l) => l.order.reference).join(', ')}). ` +
            `Kiezen zou raden zijn met echt geld.`,
        },
      ]),
      ambiguousWith: Object.freeze(leaders.map((entry) => entry.order)),
      difference: null,
    });
  }

  const winner = leaders[0] as (typeof scored)[number];
  const rules = [...winner.rules, 'SOLE_CANDIDATE' as const];
  return Object.freeze({
    tier: winner.tier,
    candidate: winner.order,
    rules: Object.freeze(rules),
    explanations: Object.freeze([
      ...winner.explanations,
      { rule: 'SOLE_CANDIDATE' as const, detail: 'Precies één kandidaat bleef over.' },
    ]),
    ambiguousWith: Object.freeze([]),
    difference: subtract(winner.order.totalInclVat, payment.amount),
  });
}

/* -------------------------------------------------------------------------- */
/*  Betaling ↔ openstaande post                                                */
/* -------------------------------------------------------------------------- */

/**
 * Dezelfde regels, maar tegen de boekhouding in plaats van tegen het
 * verkoopkanaal. Dit is het pad dat werkt **zonder** webshopkoppeling, en dus
 * het pad dat overeind blijft onder beide uitkomsten van DEC-007.
 */
export function matchPaymentToOpenItem(
  payment: Payment,
  items: readonly OpenItem[],
  settings: MatchSettings = DEFAULT_MATCH_SETTINGS,
): MatchResult<OpenItem> {
  const scored = items
    .filter((item) => item.outstanding.currency === payment.amount.currency)
    .map((item) => {
      const rules: MatchRule[] = [];
      const explanations: MatchExplanation[] = [];

      if (referencesMatch(payment.channelReference, item.reference)) {
        rules.push('REF_EXACT');
        explanations.push({ rule: 'REF_EXACT', detail: `Referentie = factuurnummer '${item.reference}'.` });
      } else {
        const extracted = extractReference(payment.description, settings.referencePattern);
        if (extracted !== null && referencesMatch(extracted, item.reference)) {
          rules.push('REF_IN_DESCRIPTION');
          explanations.push({
            rule: 'REF_IN_DESCRIPTION',
            detail: `Factuurnummer '${extracted}' herkend in de omschrijving.`,
          });
        }
      }

      if (moneyEquals(payment.amount, item.outstanding)) {
        rules.push('AMOUNT_EQUAL');
        explanations.push({ rule: 'AMOUNT_EQUAL', detail: 'Bedrag is exact het openstaande bedrag.' });
      } else if (withinTolerance(payment.amount, item.outstanding, settings.amountTolerance)) {
        rules.push('AMOUNT_WITHIN_TOLERANCE');
        explanations.push({ rule: 'AMOUNT_WITHIN_TOLERANCE', detail: 'Bedrag valt binnen de tolerantie.' });
      }

      if (
        payment.channelReference !== null &&
        item.customerReference !== null &&
        referencesMatch(payment.channelReference, item.customerReference)
      ) {
        rules.push('CUSTOMER_EQUAL');
        explanations.push({ rule: 'CUSTOMER_EQUAL', detail: 'Klantkenmerk komt overeen.' });
      }

      const paidAt = payment.paidAt ?? payment.createdAt;
      if (paidAt.getTime() >= item.issuedAt.getTime() - 3_600_000) {
        rules.push('TIME_WINDOW');
        explanations.push({ rule: 'TIME_WINDOW', detail: 'Betaling dateert van na de factuurdatum.' });
      }

      return { item, rules, explanations, tier: tierFromRules(rules) };
    })
    .filter((entry) => entry.tier !== 'none');

  if (scored.length === 0) {
    return Object.freeze({
      tier: 'none' as const,
      candidate: null,
      rules: Object.freeze([]),
      explanations: Object.freeze([]),
      ambiguousWith: Object.freeze([]),
      difference: null,
    });
  }

  const rank: Readonly<Record<Exclude<MatchTier, 'none'>, number>> = { exact: 0, high: 1, low: 2 };
  const best = Math.min(...scored.map((entry) => rank[entry.tier as Exclude<MatchTier, 'none'>]));
  const leaders = scored.filter((entry) => rank[entry.tier as Exclude<MatchTier, 'none'>] === best);

  if (leaders.length > 1) {
    return Object.freeze({
      tier: 'none' as const,
      candidate: null,
      rules: Object.freeze([]),
      explanations: Object.freeze([
        {
          rule: 'SOLE_CANDIDATE' as const,
          detail: `${leaders.length} openstaande posten passen even goed.`,
        },
      ]),
      ambiguousWith: Object.freeze(leaders.map((entry) => entry.item)),
      difference: null,
    });
  }

  const winner = leaders[0] as (typeof scored)[number];
  return Object.freeze({
    tier: winner.tier,
    candidate: winner.item,
    rules: Object.freeze([...winner.rules, 'SOLE_CANDIDATE' as const]),
    explanations: Object.freeze([
      ...winner.explanations,
      { rule: 'SOLE_CANDIDATE' as const, detail: 'Precies één kandidaat bleef over.' },
    ]),
    ambiguousWith: Object.freeze([]),
    difference: subtract(winner.item.outstanding, payment.amount),
  });
}
