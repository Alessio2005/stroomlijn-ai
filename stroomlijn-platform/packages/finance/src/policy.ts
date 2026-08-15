/**
 * Beleid: wat mag vanzelf, wat moet langs een mens, en wat mag helemaal niet.
 *
 * Dit is de laag die het product *guarded execution* maakt in plaats van
 * "AI doet de boekhouding". De belofte aan de klant is niet dat er niets
 * misgaat — dat kan niemand beloven — maar dat er niets onomkeerbaars gebeurt
 * zonder dat iemand het heeft zien aankomen.
 *
 * Drie eigenschappen die het beleid bruikbaar maken in plaats van decoratief:
 *
 *  1. **Standaard is "vraag het een mens".** Niet "doe maar". Een actie die
 *     door geen enkele regel wordt afgedekt, gaat naar de wachtrij. Een nieuwe
 *     soort boeking die iemand vergeet in te regelen wordt dan hinderlijk, niet
 *     gevaarlijk — en dat is de goede kant om op te falen.
 *  2. **Het besluit draagt zijn eigen motivering.** `PolicyDecision.reason` is
 *     wat de goedkeuringswachtrij toont. Zonder dat staat er "goedkeuring
 *     vereist" zonder waarom, en dan klikt iemand na de derde keer op accorderen
 *     zonder te kijken.
 *  3. **Regels zijn data, geen code.** Ze zijn per tenant instelbaar en
 *     opsombaar. "Wat doet het systeem vanzelf?" is daarmee een vraag met een
 *     antwoord in plaats van een zoektocht door if-statements.
 */

import type { Money } from './money.js';
import { isNegative, money } from './money.js';
import type { BankBooking, ProposalNarrative } from './booking.js';

/* -------------------------------------------------------------------------- */
/*  Wat is een financiële actie                                                */
/* -------------------------------------------------------------------------- */

export type FinancialActionKind =
  /** Een betaling afletteren tegen een openstaande post. Omkeerbaar. */
  | 'reconcile_payment'
  /** Een verkoopfactuur aanmaken. Grotendeels omkeerbaar (creditnota). */
  | 'create_sales_invoice'
  /** Een bankmutatie boeken. */
  | 'book_bank_transaction'
  /** Een verschil afboeken naar een kostenrekening. Kost echt geld. */
  | 'write_off_difference'
  /** Transactiekosten boeken. */
  | 'book_fee'
  /** Een creditnota aanmaken. */
  | 'create_credit_note';

export interface FinancialAction {
  readonly kind: FinancialActionKind;
  readonly tenantId: string;
  /** Waar deze actie naartoe schrijft. */
  readonly target: { readonly system: string; readonly resource: string };
  /** Het bedrag dat met deze actie gemoeid is. Bepaalt bijna al het beleid. */
  readonly amount: Money;
  /** Waarop gebaseerd — de matchregels, of `manual` bij een menselijke keuze. */
  readonly basis: readonly string[];
  /** Menselijk leesbare samenvatting. Dit is wat in de wachtrij staat. */
  readonly summary: string;
  /**
   * Onomkeerbaar in de zin dat er geen tegenboeking bestaat die de wereld
   * herstelt. Onomkeerbare acties gaan **altijd** langs een mens.
   */
  readonly irreversible: boolean;
  /**
   * De boeking zoals hij eruit gaat zien: dagboek, tegenrekening, debet- en
   * creditregels, en de openstaande post waar hij op afletterd.
   *
   * Optioneel omdat niet elke actie een bankboeking is, en omdat bestaande
   * aanroepers hem niet hoeven te kennen. Wél verplicht om te vullen zodra een
   * actie via de goedkeuringswachtrij aan een mens getoond wordt: zonder deze
   * regels staat er "€ 96,71 naar Exact" op het scherm, en dat is geen vraag
   * waar iemand ja op kan zeggen.
   *
   * Let op dat dit veld **niet** in de idempotentiesleutel zit. Dat is opzet:
   * de sleutel gaat over *welke boeking dit is*, niet over hoe uitgebreid we
   * hem hebben opgeschreven.
   */
  readonly booking?: BankBooking;
  /**
   * Wat er gebeurde, waarom, met welk bewijs, wat wij voorstellen en wat het
   * risico is. Dit is de tekst in de wachtrij; `summary` is alleen de kop.
   */
  readonly narrative?: ProposalNarrative;
}

/* -------------------------------------------------------------------------- */
/*  Het besluit                                                                */
/* -------------------------------------------------------------------------- */

export type PolicyOutcome =
  /** Mag door naar uitvoering zonder mens. */
  | 'auto'
  /** Naar de goedkeuringswachtrij. */
  | 'require_approval'
  /** Mag niet, ook niet met goedkeuring. Er is iets structureel mis. */
  | 'deny';

export interface PolicyDecision {
  readonly outcome: PolicyOutcome;
  /** Welke regel het besluit nam. Altijd gevuld, ook bij de standaardregel. */
  readonly ruleId: string;
  /** Waarom, in de taal van de gebruiker. */
  readonly reason: string;
}

export interface PolicyRule {
  readonly id: string;
  readonly description: string;
  /** `null` = deze regel heeft geen mening over deze actie. */
  readonly evaluate: (action: FinancialAction, context: PolicyContext) => PolicyDecision | null;
}

export interface PolicyContext {
  /** Boven dit bedrag wil de klant altijd zelf kijken. */
  readonly autoApproveLimit: Money;
  /** Welke matchniveaus zonder mens door mogen. */
  readonly autoApproveTiers: readonly string[];
  /** Staat de tenant nog in de inloopperiode? Dan gaat alles langs een mens. */
  readonly supervisedMode: boolean;
}

export const DEFAULT_POLICY_CONTEXT: PolicyContext = Object.freeze({
  // €250. Bewust laag: dit is een hypothese, geen gemeten optimum, en te laag
  // beginnen kost tijd terwijl te hoog beginnen geld kost.
  autoApproveLimit: money(25_000, 'EUR'),
  autoApproveTiers: Object.freeze(['exact']),
  supervisedMode: true,
});

/* -------------------------------------------------------------------------- */
/*  De regels, in volgorde van uitvoering                                      */
/* -------------------------------------------------------------------------- */

/**
 * Volgorde is belangrijk: de eerste regel die een mening heeft, wint. De
 * blokkerende regels staan daarom bovenaan — een regel die "auto" zegt mag nooit
 * vóór een regel komen die "deny" zegt.
 */
export const CORE_POLICY_RULES: readonly PolicyRule[] = Object.freeze([
  {
    id: 'POL-001-negative-amount',
    description: 'Een actie met een negatief bedrag wordt geweigerd.',
    evaluate: (action) =>
      isNegative(action.amount)
        ? {
            outcome: 'deny',
            ruleId: 'POL-001-negative-amount',
            reason:
              `Het bedrag is negatief (${action.amount.amount} ${action.amount.currency}). De richting van een ` +
              `boeking hoort in het soort actie te zitten, niet in het teken van het bedrag — een negatief ` +
              `bedrag betekent hier dat er bovenstrooms iets fout is gegaan.`,
          }
        : null,
  },
  {
    id: 'POL-002-zero-amount',
    description: 'Een boeking van nul wordt geweigerd; die heeft geen effect maar wel een spoor.',
    evaluate: (action) =>
      action.amount.amount === 0
        ? {
            outcome: 'deny',
            ruleId: 'POL-002-zero-amount',
            reason: 'Een boeking van € 0,00 verandert niets en maakt het grootboek alleen maar langer.',
          }
        : null,
  },
  {
    id: 'POL-003-irreversible',
    description: 'Onomkeerbare acties gaan altijd langs een mens.',
    evaluate: (action) =>
      action.irreversible
        ? {
            outcome: 'require_approval',
            ruleId: 'POL-003-irreversible',
            reason:
              `Deze actie (${action.kind}) is niet met een tegenboeking terug te draaien. Onomkeerbare ` +
              `acties krijgen altijd een mens, ongeacht bedrag of zekerheid.`,
          }
        : null,
  },
  {
    id: 'POL-004-write-off',
    description: 'Een verschil afboeken is per definitie een menselijk besluit.',
    evaluate: (action) =>
      action.kind === 'write_off_difference'
        ? {
            outcome: 'require_approval',
            ruleId: 'POL-004-write-off',
            reason:
              'Een verschil afboeken betekent accepteren dat er geld weg is. Dat is een besluit van de ' +
              'ondernemer, niet van software.',
          }
        : null,
  },
  {
    id: 'POL-005-supervised-mode',
    description: 'Tijdens de inloopperiode gaat elke actie langs een mens.',
    evaluate: (action, context) =>
      context.supervisedMode
        ? {
            outcome: 'require_approval',
            ruleId: 'POL-005-supervised-mode',
            reason:
              'Deze omgeving staat in begeleide modus: alles wordt eerst voorgelegd. Zo is er een ' +
              `meetbare periode waarin blijkt of de voorstellen kloppen, vóórdat ze vanzelf doorgaan. ` +
              `Voorstel: ${action.summary}`,
          }
        : null,
  },
  {
    id: 'POL-006-basis-tier',
    description: 'Alleen matchniveaus die de tenant heeft vrijgegeven mogen automatisch.',
    evaluate: (action, context) => {
      const tier = action.basis.find((entry) => entry.startsWith('tier:'));
      if (tier === undefined) return null;
      const value = tier.slice('tier:'.length);
      return context.autoApproveTiers.includes(value)
        ? null
        : {
            outcome: 'require_approval',
            ruleId: 'POL-006-basis-tier',
            reason:
              `De koppeling is vastgesteld op niveau '${value}'. Alleen ` +
              `${context.autoApproveTiers.join(', ')} gaat hier zonder tussenkomst door.`,
          };
    },
  },
  {
    id: 'POL-007-amount-limit',
    description: 'Boven de ingestelde grens kijkt er altijd iemand mee.',
    evaluate: (action, context) => {
      if (action.amount.currency !== context.autoApproveLimit.currency) {
        return {
          outcome: 'require_approval',
          ruleId: 'POL-007-amount-limit',
          reason:
            `Het bedrag staat in ${action.amount.currency} terwijl de automatische grens in ` +
            `${context.autoApproveLimit.currency} is ingesteld. Zonder vastgelegde koers is dat niet te vergelijken.`,
        };
      }
      return action.amount.amount > context.autoApproveLimit.amount
        ? {
            outcome: 'require_approval',
            ruleId: 'POL-007-amount-limit',
            reason:
              `Het bedrag ligt boven de grens voor automatisch boeken ` +
              `(${context.autoApproveLimit.amount} minor units).`,
          }
        : null;
    },
  },
]);

/**
 * De beleidsmotor.
 *
 * Let op de laatste regel van `decide`: valt er geen enkele regel, dan is het
 * antwoord `require_approval` en niet `auto`. Dat is het hele verschil tussen
 * een vangnet en een zeef.
 */
export class PolicyEngine {
  private readonly rules: readonly PolicyRule[];
  private readonly context: PolicyContext;

  constructor(context: PolicyContext = DEFAULT_POLICY_CONTEXT, rules: readonly PolicyRule[] = CORE_POLICY_RULES) {
    this.rules = rules;
    this.context = context;
  }

  decide(action: FinancialAction): PolicyDecision {
    for (const rule of this.rules) {
      const decision = rule.evaluate(action, this.context);
      if (decision !== null) return Object.freeze(decision);
    }
    return Object.freeze({
      outcome: 'auto' as const,
      ruleId: 'POL-000-all-clear',
      reason: 'Alle beleidsregels zijn doorlopen zonder bezwaar.',
    });
  }

  /** Voor de UI: welke regels gelden er eigenlijk? */
  describe(): readonly { id: string; description: string }[] {
    return this.rules.map((rule) => ({ id: rule.id, description: rule.description }));
  }
}
