/**
 * De uitzonderingentaxonomie.
 *
 * DEC-008: we verkopen **het oplossen van uitzonderingen**, niet reconciliatie.
 * Reconciliatie is een gebruiksartikel — ZioSync, xCore en Combidesk doen het
 * voor €9,95–€65 per maand (SRC-026, SRC-027). Wat die pakketten níet doen is
 * uitleggen wat er misging en het veilig laten oplossen. Dit bestand is dus
 * geen bijproduct van de matching-engine; het is het product.
 *
 * Twee ontwerpregels:
 *
 *  1. **Elke uitzondering heeft een code, en die code is een afspraak.** Geen
 *     vrije tekst als primaire dragervorm. Een code is telbaar, filterbaar en
 *     vertaalbaar; een zin is dat geen van drieën. De vrije tekst komt erbij,
 *     niet ervoor in de plaats.
 *  2. **Elke uitzondering draagt haar eigen bewijs.** Wie hem opent moet zonder
 *     door te klikken kunnen zien wat het systeem zag. Een uitzondering die
 *     alleen zegt "kon niet matchen" verplaatst het werk in plaats van het te
 *     verminderen — en dan is de klant beter af met een export naar Excel.
 */

import type { Money } from './money.js';
import { formatMoneyHuman } from './money.js';

/**
 * De codes. Bewust een gesloten verzameling: een nieuwe soort uitzondering is
 * een productbeslissing en hoort hier zichtbaar bij te komen, niet als string
 * ergens in een handler te ontstaan.
 */
export type ExceptionCode =
  /* --- ontbrekende tegenhanger --- */
  | 'PAYMENT_WITHOUT_ORDER'
  | 'ORDER_WITHOUT_PAYMENT'
  | 'PAYOUT_LINE_WITHOUT_SOURCE'
  | 'PAYMENT_WITHOUT_OPEN_ITEM'
  /* --- bedrag klopt niet --- */
  | 'AMOUNT_MISMATCH'
  | 'PAYOUT_UNBALANCED'
  | 'PARTIAL_PAYMENT'
  | 'OVERPAYMENT'
  /* --- meerduidig --- */
  | 'MULTIPLE_CANDIDATES'
  | 'DUPLICATE_PAYMENT_SUSPECTED'
  /* --- valuta en btw --- */
  | 'CURRENCY_MISMATCH'
  | 'VAT_RATE_UNEXPECTED'
  | 'VAT_COUNTRY_UNEXPECTED'
  /* --- tijd --- */
  | 'CROSS_PERIOD_SETTLEMENT'
  | 'PAYMENT_BEFORE_ORDER'
  /* --- geld terug --- */
  | 'REFUND_WITHOUT_PAYMENT'
  | 'REFUND_EXCEEDS_PAYMENT'
  | 'CHARGEBACK_RECEIVED'
  /* --- systeem, niet boekhouding --- */
  | 'SOURCE_DATA_INVALID'
  | 'LEDGER_WRITE_REJECTED'
  | 'RATE_LIMIT_EXHAUSTED';

export type ExceptionSeverity =
  /** Geld staat op het spel of de boekhouding klopt aantoonbaar niet. Vandaag oplossen. */
  | 'critical'
  /** Moet opgelost worden voor de periodeafsluiting. */
  | 'high'
  /** Kan wachten, maar stapelt op. */
  | 'medium'
  /** Informatief; vaak automatisch op te lossen zodra er meer data is. */
  | 'low';

/** Wat een mens hierna kan doen. Bepaalt welke knoppen de wachtrij toont. */
export type ResolutionKind =
  | 'approve_proposed_booking'
  | 'link_to_existing_item'
  | 'create_manual_booking'
  | 'write_off_difference'
  | 'ignore'
  | 'retry_source_fetch'
  | 'awaiting_more_data';

export interface ExceptionDefinition {
  readonly code: ExceptionCode;
  readonly severity: ExceptionSeverity;
  /** Wat er aan de hand is, in de taal van een boekhouder en niet van een engineer. */
  readonly title: string;
  /** Waaróm dit gebeurt. Dit is het veld dat de uitzondering de moeite waard maakt. */
  readonly explanation: string;
  readonly allowedResolutions: readonly ResolutionKind[];
  /**
   * Of dit ooit automatisch opgelost mag worden zonder mens. Standaard `false`:
   * elke financiële mutatie gaat langs beleid en goedkeuring, en de
   * uitzonderingen waar dat níet voor geldt zijn precies de uitzonderingen die
   * geen geld raken.
   */
  readonly autoResolvable: boolean;
}

const DEFINITIONS: Readonly<Record<ExceptionCode, ExceptionDefinition>> = {
  PAYMENT_WITHOUT_ORDER: {
    code: 'PAYMENT_WITHOUT_ORDER',
    severity: 'high',
    title: 'Betaling zonder bijbehorende order',
    explanation:
      'Er is geld binnengekomen dat aan geen enkele order te koppelen is. Meestal komt dit doordat de ' +
      'betaalomschrijving geen ordernummer draagt, of doordat de order in een ander kanaal staat dan ' +
      'gekoppeld is. Zolang dit openstaat, staat de omzet wel op de bank maar niet in de boekhouding.',
    allowedResolutions: ['link_to_existing_item', 'create_manual_booking', 'ignore'],
    autoResolvable: false,
  },
  ORDER_WITHOUT_PAYMENT: {
    code: 'ORDER_WITHOUT_PAYMENT',
    severity: 'medium',
    title: 'Order zonder ontvangen betaling',
    explanation:
      'De order is geplaatst maar er is geen betaling gevonden. Bij achteraf betalen is dat normaal en ' +
      'lost het zichzelf op; blijft het staan, dan is het een debiteur of een mislukte betaling.',
    allowedResolutions: ['awaiting_more_data', 'create_manual_booking', 'ignore'],
    autoResolvable: false,
  },
  PAYOUT_LINE_WITHOUT_SOURCE: {
    code: 'PAYOUT_LINE_WITHOUT_SOURCE',
    severity: 'high',
    title: 'Regel op de uitbetaling zonder herkomst',
    explanation:
      'De uitbetaling bevat een regel die naar geen enkel bekend bronrecord verwijst. Dit is de reden ' +
      'dat een bankafschrift niet aansluit terwijl alle orders wél gekoppeld zijn.',
    allowedResolutions: ['link_to_existing_item', 'create_manual_booking', 'write_off_difference'],
    autoResolvable: false,
  },
  PAYMENT_WITHOUT_OPEN_ITEM: {
    code: 'PAYMENT_WITHOUT_OPEN_ITEM',
    severity: 'high',
    title: 'Betaling zonder openstaande post',
    explanation:
      'De betaling is herkend maar er staat in de boekhouding geen post open waar hij op afgeletterd ' +
      'kan worden. Vaak is de factuur nog niet aangemaakt of al handmatig afgeboekt.',
    allowedResolutions: ['link_to_existing_item', 'create_manual_booking', 'awaiting_more_data'],
    autoResolvable: false,
  },
  AMOUNT_MISMATCH: {
    code: 'AMOUNT_MISMATCH',
    severity: 'critical',
    title: 'Bedragen komen niet overeen',
    explanation:
      'De kandidaten horen op alle andere kenmerken bij elkaar, maar de bedragen verschillen meer dan ' +
      'de ingestelde tolerantie. Dit nooit automatisch afboeken: het verschil is óf een fout, óf een ' +
      'kostenpost die op een eigen grootboekrekening hoort.',
    allowedResolutions: ['write_off_difference', 'link_to_existing_item', 'create_manual_booking'],
    autoResolvable: false,
  },
  PAYOUT_UNBALANCED: {
    code: 'PAYOUT_UNBALANCED',
    severity: 'critical',
    title: 'Uitbetaling telt niet op',
    explanation:
      'De regels van de uitbetaling tellen niet op tot het uitbetaalde bedrag. Dit is vrijwel altijd ' +
      'onvolledig ingelezen data en geen boekhoudkundig probleem — opnieuw ophalen lost het meestal op.',
    allowedResolutions: ['retry_source_fetch', 'create_manual_booking'],
    autoResolvable: false,
  },
  PARTIAL_PAYMENT: {
    code: 'PARTIAL_PAYMENT',
    severity: 'medium',
    title: 'Deelbetaling',
    explanation: 'Er is minder betaald dan openstaat. De post blijft gedeeltelijk open staan.',
    allowedResolutions: ['approve_proposed_booking', 'awaiting_more_data', 'write_off_difference'],
    autoResolvable: false,
  },
  OVERPAYMENT: {
    code: 'OVERPAYMENT',
    severity: 'high',
    title: 'Te veel betaald',
    explanation:
      'Er is meer binnengekomen dan openstond. Het meerdere is een schuld aan de klant en hoort niet ' +
      'als omzet geboekt te worden.',
    allowedResolutions: ['create_manual_booking', 'link_to_existing_item', 'write_off_difference'],
    autoResolvable: false,
  },
  MULTIPLE_CANDIDATES: {
    code: 'MULTIPLE_CANDIDATES',
    severity: 'high',
    title: 'Meerdere even goede kandidaten',
    explanation:
      'Er zijn meerdere posten die even goed passen — vaak twee orders van dezelfde klant voor hetzelfde ' +
      'bedrag op dezelfde dag. Automatisch kiezen zou een muntworp zijn met echt geld.',
    allowedResolutions: ['link_to_existing_item', 'ignore'],
    autoResolvable: false,
  },
  DUPLICATE_PAYMENT_SUSPECTED: {
    code: 'DUPLICATE_PAYMENT_SUSPECTED',
    severity: 'critical',
    title: 'Mogelijk dubbele betaling',
    explanation:
      'Twee betalingen met hetzelfde bedrag, dezelfde klant en vrijwel dezelfde tijd. Dit dubbel boeken ' +
      'levert een onverklaarbaar verschil op; dit ten onrechte samenvoegen laat echte omzet verdwijnen.',
    allowedResolutions: ['link_to_existing_item', 'create_manual_booking', 'ignore'],
    autoResolvable: false,
  },
  CURRENCY_MISMATCH: {
    code: 'CURRENCY_MISMATCH',
    severity: 'critical',
    title: 'Verschillende valuta',
    explanation:
      'De posten staan in verschillende valuta. Omrekenen vraagt een koers, en welke koers op welk moment ' +
      'geldt is een boekhoudkundig besluit dat vastgelegd moet worden — niet iets om te schatten.',
    allowedResolutions: ['create_manual_booking', 'ignore'],
    autoResolvable: false,
  },
  VAT_RATE_UNEXPECTED: {
    code: 'VAT_RATE_UNEXPECTED',
    severity: 'high',
    title: 'Onverwacht btw-tarief',
    explanation:
      'Het btw-bedrag past niet bij een Nederlands tarief (21%, 9% of 0%). Meestal een afrondingsverschil ' +
      'op regelniveau, soms een verkeerd ingerichte productgroep — dat tweede kost geld bij een controle.',
    allowedResolutions: ['approve_proposed_booking', 'create_manual_booking', 'ignore'],
    autoResolvable: false,
  },
  VAT_COUNTRY_UNEXPECTED: {
    code: 'VAT_COUNTRY_UNEXPECTED',
    severity: 'high',
    title: 'Btw-land wijkt af',
    explanation:
      'De order gaat naar een ander land dan waar de btw op geboekt wordt. Boven de OSS-drempel hoort ' +
      'dit op een aparte rekening.',
    allowedResolutions: ['create_manual_booking', 'approve_proposed_booking', 'ignore'],
    autoResolvable: false,
  },
  CROSS_PERIOD_SETTLEMENT: {
    code: 'CROSS_PERIOD_SETTLEMENT',
    severity: 'medium',
    title: 'Uitbetaling loopt over een periodegrens',
    explanation:
      'De uitbetaling bevat transacties uit twee boekperiodes. Als hij in één periode geboekt wordt, ' +
      'klopt de omzet van beide maanden niet.',
    allowedResolutions: ['approve_proposed_booking', 'create_manual_booking'],
    autoResolvable: false,
  },
  PAYMENT_BEFORE_ORDER: {
    code: 'PAYMENT_BEFORE_ORDER',
    severity: 'low',
    title: 'Betaling dateert van vóór de order',
    explanation:
      'Bijna altijd een tijdzoneverschil tussen twee systemen en geen echt probleem. Wordt het verschil ' +
      'groter dan een dag, dan is de koppeling waarschijnlijk fout.',
    allowedResolutions: ['approve_proposed_booking', 'ignore'],
    autoResolvable: false,
  },
  REFUND_WITHOUT_PAYMENT: {
    code: 'REFUND_WITHOUT_PAYMENT',
    severity: 'high',
    title: 'Creditering zonder bijbehorende betaling',
    explanation: 'Er is geld terugbetaald op een betaling die wij niet kennen — vaak van vóór de koppeling.',
    allowedResolutions: ['link_to_existing_item', 'create_manual_booking', 'retry_source_fetch'],
    autoResolvable: false,
  },
  REFUND_EXCEEDS_PAYMENT: {
    code: 'REFUND_EXCEEDS_PAYMENT',
    severity: 'critical',
    title: 'Terugbetaald bedrag is hoger dan het ontvangen bedrag',
    explanation:
      'Er is meer terugbetaald dan er ooit binnenkwam. Dit is óf een dubbele creditering, óf een ' +
      'ontbrekende betaling. Beide kosten geld en geen van beide mag automatisch weg.',
    allowedResolutions: ['create_manual_booking', 'retry_source_fetch'],
    autoResolvable: false,
  },
  CHARGEBACK_RECEIVED: {
    code: 'CHARGEBACK_RECEIVED',
    severity: 'high',
    title: 'Terugboeking ontvangen',
    explanation:
      'De klant heeft de betaling teruggedraaid. De omzet moet terug en de kosten van de terugboeking ' +
      'horen op een eigen rekening.',
    allowedResolutions: ['approve_proposed_booking', 'create_manual_booking'],
    autoResolvable: false,
  },
  SOURCE_DATA_INVALID: {
    code: 'SOURCE_DATA_INVALID',
    severity: 'critical',
    title: 'Brongegevens zijn ongeldig',
    explanation:
      'Wat de leverancier leverde, voldoet niet aan het canonieke model. Hier iets van maken zou raden ' +
      'zijn, en dat is bij geld de duurste optie.',
    allowedResolutions: ['retry_source_fetch'],
    autoResolvable: false,
  },
  LEDGER_WRITE_REJECTED: {
    code: 'LEDGER_WRITE_REJECTED',
    severity: 'critical',
    title: 'Boekhoudpakket weigerde de boeking',
    explanation:
      'De boeking is aangeboden maar geweigerd — een gesloten periode, een ontbrekende grootboekrekening ' +
      'of een validatiefout aan hun kant. Er is niets geboekt.',
    allowedResolutions: ['retry_source_fetch', 'create_manual_booking'],
    autoResolvable: false,
  },
  RATE_LIMIT_EXHAUSTED: {
    code: 'RATE_LIMIT_EXHAUSTED',
    severity: 'medium',
    title: 'Daglimiet van het boekhoudpakket bereikt',
    explanation:
      'Exact Online staat 60 aanroepen per minuut en 5.000 per dag per administratie toe (SRC-007). ' +
      'De limiet is bereikt; de resterende boekingen gaan morgen verder. Dit is geen storing.',
    allowedResolutions: ['awaiting_more_data'],
    autoResolvable: true,
  },
};

export function defineException(code: ExceptionCode): ExceptionDefinition {
  const definition = DEFINITIONS[code];
  if (definition === undefined) {
    throw new Error(`Onbekende uitzonderingscode '${String(code)}'.`);
  }
  return definition;
}

export function allExceptionCodes(): readonly ExceptionCode[] {
  return Object.keys(DEFINITIONS) as ExceptionCode[];
}

/** Een stuk bewijs dat aan een uitzondering hangt. Wat het systeem zag, in leesbare vorm. */
export interface Evidence {
  readonly label: string;
  readonly value: string;
}

export interface FinancialException {
  readonly code: ExceptionCode;
  readonly severity: ExceptionSeverity;
  readonly subjectType: 'payment' | 'order' | 'payout' | 'payout_line' | 'refund' | 'open_item';
  readonly subjectId: string;
  /** Wat het openstaan van deze uitzondering in geld betekent. Null wanneer er geen bedrag aan hangt. */
  readonly financialImpact: Money | null;
  readonly evidence: readonly Evidence[];
  readonly detectedAt: Date;
  readonly allowedResolutions: readonly ResolutionKind[];
}

export function raiseException(input: {
  code: ExceptionCode;
  subjectType: FinancialException['subjectType'];
  subjectId: string;
  financialImpact?: Money | null;
  evidence?: readonly Evidence[];
  detectedAt?: Date;
}): FinancialException {
  const definition = defineException(input.code);
  return Object.freeze({
    code: definition.code,
    severity: definition.severity,
    subjectType: input.subjectType,
    subjectId: input.subjectId,
    financialImpact: input.financialImpact ?? null,
    evidence: Object.freeze([...(input.evidence ?? [])]),
    detectedAt: input.detectedAt ?? new Date(),
    allowedResolutions: definition.allowedResolutions,
  });
}

export function evidence(label: string, value: string): Evidence {
  return Object.freeze({ label, value });
}

/**
 * Een bedrag als bewijsstuk, in de notatie die een boekhouder leest.
 *
 * Bewust `formatMoneyHuman` en niet `formatMoney`. Die laatste geeft
 * `149.00 EUR` -- de machinevorm, met een punt als decimaalteken. Dat is precies
 * de vorm die een Nederlandse lezer verkeerd leest: `149.00` ziet eruit als
 * honderdnegenveertigduizend, en bij een uitzondering over geld is dat geen
 * cosmetisch probleem.
 *
 * Bewijsstukken belanden ongewijzigd in de wachtrij en in de uitleg bij een
 * uitzondering. Ze zijn dus tekst voor een mens, niet voor een parser; wie een
 * bedrag machinaal nodig heeft, leest `financialImpact`.
 */
export function moneyEvidence(label: string, value: Money): Evidence {
  return evidence(label, formatMoneyHuman(value));
}

const SEVERITY_ORDER: Readonly<Record<ExceptionSeverity, number>> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

/**
 * Sorteert de wachtrij. Ernst eerst, daarna geldbedrag aflopend, daarna oudste
 * eerst. Zo staat bovenaan altijd wat het meest kost om te laten liggen — en
 * niet wat toevallig het laatst binnenkwam.
 */
export function sortByUrgency(exceptions: readonly FinancialException[]): readonly FinancialException[] {
  return [...exceptions].sort((a, b) => {
    const bySeverity = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    if (bySeverity !== 0) return bySeverity;
    const impactA = a.financialImpact === null ? 0 : Math.abs(a.financialImpact.amount);
    const impactB = b.financialImpact === null ? 0 : Math.abs(b.financialImpact.amount);
    if (impactA !== impactB) return impactB - impactA;
    return a.detectedAt.getTime() - b.detectedAt.getTime();
  });
}
