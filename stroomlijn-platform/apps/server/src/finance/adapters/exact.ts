import { ConnectorError, type ExactOnlineConnector, type ExactOnlineReceivable } from '@stroomlijn/connectors';
import { MoneyError, money, type FinancialAction, type Money } from '@stroomlijn/finance';
import type { OpenItemInput } from '../../repositories/finance.js';
import {
  type FinancialConnector,
  type HealthResult,
  type ReadBackResult,
  type RejectedRecord,
  type SyncPage,
  type SyncRequest,
  type WriteAttempt,
  type WritingConnector,
} from '../ports.js';

/**
 * Exact Online → canoniek, en terug.
 *
 * Dit is de enige connector in Fase 4 die schrijft, en dat maakt hem het
 * gevaarlijkste bestand in de keten. Drie beslissingen dragen dat gewicht.
 *
 * **1. De schrijfactie is een bankboeking, geen aflettering.**
 * De REST-API van Exact kent geen endpoint om een betaling tegen een openstaande
 * post af te letteren; dat kan alleen via de oudere XML-API met `MatchSets`. Zie
 * ADR-P4-002. Wat hier gebeurt is dus de boeking die de boekhouder anders
 * intikt, en niet de aflettering zelf. Dat onderscheid moet in de productteksten
 * overeind blijven — anders beloven we iets dat we niet doen.
 *
 * **2. De idempotentiesleutel staat in de omschrijving.**
 * Exact belooft niets over de `Idempotency-Key`-header. De enige betrouwbare
 * bescherming tegen een dubbele boeking is daarom teruglezen op iets dat wíj
 * bepalen en dat Exact ongewijzigd bewaart. Dat is de omschrijving. Zie
 * `stampKey` en `readBack`.
 *
 * **3. Een bedrag wordt hier pas een `number`.**
 * Exact's JSON verlangt een decimaal getal. Dat is het enige punt in de hele
 * keten waar een bedrag zijn `Money`-vorm verliest, en het gebeurt zo laat
 * mogelijk — vlak vóór verzending, met een expliciete omrekening via de
 * valuta-exponent. Nooit in domeinlogica, nooit in een berekening.
 */

const SYSTEM = 'exactonline' as const;

export const EXACT_RESOURCES = ['open_items'] as const;

/* -------------------------------------------------------------------------- */
/*  Bedragen                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Minor units → het decimale getal dat Exact wil.
 *
 * Alleen voor EUR-achtige valuta met twee decimalen; andere exponenten worden
 * geweigerd in plaats van geraden. Een uitbetaling in JPY (nul decimalen) die we
 * door honderd delen is een fout van factor honderd, en die valt pas bij de
 * jaarrekening op.
 */
export function toExactAmount(value: Money): number {
  if (value.currency !== 'EUR') {
    throw new MoneyError(
      `Boeken in ${value.currency} is nog niet ondersteund. De omrekening naar Exact's decimale vorm ` +
        `is per valuta anders en wordt hier bewust niet geraden.`,
    );
  }
  return value.amount / 100;
}

/** Exact's decimale getal → minor units, met expliciete afronding. */
function fromExactAmount(value: number, currency: string): Money {
  if (currency !== 'EUR') {
    throw new MoneyError(`Terugrekenen vanuit ${currency} is niet ondersteund.`);
  }
  // `Math.round` en niet `Math.trunc`: 12.34 wordt in binaire drijvende komma
  // soms 1233.9999999999998, en afkappen maakt daar € 12,33 van.
  return money(Math.round(value * 100), currency);
}

function toDate(value: string | undefined): Date | null {
  if (value === undefined) return null;
  // Exact levert soms het OData-formaat `/Date(1234567890000)/`.
  const odata = /^\/Date\((-?\d+)\)\/$/.exec(value);
  if (odata?.[1] !== undefined) {
    const parsed = new Date(Number(odata[1]));
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/* -------------------------------------------------------------------------- */
/*  Openstaande posten → canoniek                                              */
/* -------------------------------------------------------------------------- */

export function normalizeReceivable(
  row: ExactOnlineReceivable,
): { item: OpenItemInput } | { rejected: RejectedRecord } {
  const externalId = row.id !== '' ? row.id : (row.entryNumber ?? '');
  if (externalId === '') {
    return { rejected: { externalId: row.invoiceNumber ?? '(onbekend)', reason: 'Post zonder bruikbaar id.' } };
  }
  if (row.amount === undefined) {
    return { rejected: { externalId, reason: 'Post zonder openstaand bedrag.' } };
  }

  const currency = row.currency ?? 'EUR';
  const issuedAt = toDate(row.invoiceDate);
  if (issuedAt === null) {
    return { rejected: { externalId, reason: 'Post zonder leesbare factuurdatum.' } };
  }

  try {
    const outstanding = fromExactAmount(row.amount, currency);
    return {
      item: {
        ledger: SYSTEM,
        externalId,
        kind: 'sales_invoice',
        // Het factuurnummer is waarop gematcht wordt; zonder dat valt er niets
        // deterministisch te koppelen en is de post alleen nog op bedrag te
        // herkennen.
        reference: row.invoiceNumber ?? row.entryNumber ?? externalId,
        amount: outstanding,
        // ReceivablesList geeft alleen wat er nog openstaat. Het oorspronkelijke
        // factuurbedrag staat er niet in, en verzinnen zou een verschil
        // opleveren dat er niet is.
        outstanding,
        issuedAt,
        dueAt: toDate(row.dueDate),
        customerReference: row.yourRef ?? row.accountCode ?? null,
        raw: row,
      },
    };
  } catch (error) {
    return {
      rejected: { externalId, reason: `Bedrag onbruikbaar: ${error instanceof Error ? error.message : String(error)}` },
    };
  }
}

/* -------------------------------------------------------------------------- */
/*  De adapter                                                                 */
/* -------------------------------------------------------------------------- */

export interface ExactAdapterOptions {
  readonly connector: ExactOnlineConnector;
  /** Het dagboek waarin de bankboekingen landen. */
  readonly bankJournalCode: string;
  /**
   * Grootboekrekening voor het tegenboeken.
   *
   * Dit is per klant anders en er is geen zinnige standaard. Zonder deze waarde
   * kan er niet geboekt worden, en dat is beter dan boeken op een rekening die
   * wij verzonnen hebben.
   */
  readonly suspenseGLAccount: string;
  /**
   * Hoeveel pagina's per sync-aanroep.
   *
   * Exact staat 60 calls per minuut toe. Dat is krap, dus een sync neemt kleine
   * happen en hervat later — nooit een backfill die het hele minuutbudget van
   * een klant opeet en zijn andere koppelingen laat falen.
   */
  readonly pagesPerSync?: number;
}

export class ExactAdapter implements WritingConnector {
  readonly system = SYSTEM;
  readonly resources = EXACT_RESOURCES;

  private readonly connector: ExactOnlineConnector;
  private readonly bankJournalCode: string;
  private readonly suspenseGLAccount: string;
  private readonly pagesPerSync: number;

  constructor(options: ExactAdapterOptions) {
    this.connector = options.connector;
    this.bankJournalCode = options.bankJournalCode;
    this.suspenseGLAccount = options.suspenseGLAccount;
    this.pagesPerSync = Math.max(1, options.pagesPerSync ?? 5);
  }

  async health(): Promise<HealthResult> {
    try {
      const me = await this.connector.me();
      return {
        ok: true,
        detail: `Verbonden met administratie ${me.currentDivision}.`,
        needsReconnect: false,
      };
    } catch (error) {
      const connectorError = error instanceof ConnectorError ? error : undefined;
      const needsReconnect = connectorError?.kind === 'auth';
      return {
        ok: false,
        detail: needsReconnect
          ? 'De koppeling met Exact Online is verlopen of ingetrokken. Opnieuw autoriseren is nodig.'
          : (connectorError?.message ?? String(error)),
        needsReconnect,
      };
    }
  }

  /**
   * Haalt openstaande posten op.
   *
   * Let op wat hier ontbreekt: een cursor. `ReceivablesList` is een
   * momentopname van wat er nú openstaat, niet een gebeurtenislogboek. Een
   * cursor zou suggereren dat we incrementeel kunnen ophalen, terwijl een post
   * die betaald is juist *verdwijnt* uit deze lijst — en dat verdwijnen is
   * precies wat we moeten zien. Daarom wordt de hele lijst opgehaald, maar in
   * begrensde happen zodat het minuutbudget van Exact heel blijft.
   *
   * De teruggegeven cursor is daarom altijd `null`: dit is per definitie een
   * volledige lezing.
   */
  async sync(resource: string, request: SyncRequest): Promise<SyncPage> {
    if (resource !== 'open_items') {
      throw new Error(`ExactAdapter kent resource '${resource}' niet. Beschikbaar: ${this.resources.join(', ')}.`);
    }

    const maxPages = Math.max(1, Math.min(request.maxPages, this.pagesPerSync));
    const rows = await this.connector.listReceivables({ maxPages });

    const openItems: OpenItemInput[] = [];
    const rejected: RejectedRecord[] = [];

    for (const row of rows) {
      const normalized = normalizeReceivable(row);
      if ('item' in normalized) openItems.push(normalized.item);
      else rejected.push(normalized.rejected);
    }

    return {
      batch: { orders: [], payouts: [], payments: [], refunds: [], openItems },
      rejected,
      nextCursor: null,
      pagesFetched: maxPages,
      recordsSeen: rows.length,
      completeThrough: new Date(),
    };
  }

  /**
   * Zet de idempotentiesleutel in de omschrijving.
   *
   * Kort afgekapt omdat Exact's omschrijvingsveld begrensd is, maar lang genoeg
   * om botsingen uit te sluiten: 16 hex-tekens is 64 bit. De sleutel zelf is al
   * deterministisch afgeleid van de actie, dus dit is geen willekeur maar een
   * herleidbaar kenmerk.
   */
  private stampKey(summary: string, key: string): string {
    return `${summary} [SL-${key.slice(0, 16)}]`.slice(0, 250);
  }

  async execute(action: FinancialAction, idempotencyKey: string): Promise<WriteAttempt> {
    if (action.kind !== 'book_bank_transaction') {
      return {
        ok: false,
        externalId: null,
        detail:
          `Actie '${action.kind}' wordt door deze connector niet ondersteund. Alleen 'book_bank_transaction' ` +
          `is via de REST-API van Exact mogelijk; afletteren vraagt de XML-API (zie ADR-P4-002).`,
        retryable: false,
        // We weten zeker dat er niets gebeurd is: er is geen aanroep gedaan.
        certain: true,
      };
    }

    const description = this.stampKey(action.summary, idempotencyKey);
    const today = new Date().toISOString().slice(0, 10);

    try {
      const amount = toExactAmount(action.amount);
      const entry = await this.connector.createBankEntry(
        {
          journalCode: this.bankJournalCode,
          bankEntryLines: [
            {
              glAccount: this.suspenseGLAccount,
              amountDC: amount,
              description,
              date: today,
              ...(action.target.resource === '' ? {} : { document: action.target.resource }),
            },
          ],
        },
        idempotencyKey,
      );

      return {
        ok: true,
        externalId: entry.entryId,
        detail: `Bankboeking ${entry.entryNumber ?? entry.entryId} aangemaakt in dagboek ${this.bankJournalCode}.`,
        retryable: false,
        certain: true,
      };
    } catch (error) {
      return this.classifyWrite(error);
    }
  }

  /**
   * Vertaalt een schrijffout naar een besluit.
   *
   * Het scherpste onderscheid zit in `certain`. Een time-out ná verzending ziet
   * er aan onze kant identiek uit als een mislukte verzending, maar de boeking
   * kán aangekomen zijn. Dat is `certain: false`, en dat leidt tot
   * `indeterminate` — nooit tot een nieuwe poging.
   */
  private classifyWrite(error: unknown): WriteAttempt {
    if (!(error instanceof ConnectorError)) {
      return {
        ok: false,
        externalId: null,
        detail: error instanceof Error ? error.message : String(error),
        retryable: false,
        certain: false,
      };
    }

    // Time-out of verbroken verbinding: het verzoek kán aangekomen zijn.
    if (error.kind === 'timeout' || error.kind === 'network') {
      return {
        ok: false,
        externalId: null,
        detail:
          `${error.message}. Of de boeking is aangekomen is onbekend — eerst teruglezen, ` +
          `niet opnieuw proberen.`,
        retryable: false,
        certain: false,
      };
    }

    // Een HTTP-status betekent dat Exact het verzoek verwerkt hééft. Bij 4xx
    // weten we dus zeker dat er niets geboekt is.
    const status = error.status;
    if (status === 401 || status === 403) {
      return {
        ok: false,
        externalId: null,
        detail: 'De koppeling met Exact is verlopen of ingetrokken. Opnieuw autoriseren is nodig.',
        retryable: false,
        certain: true,
      };
    }
    if (status === 429) {
      return {
        ok: false,
        externalId: null,
        detail: 'Het API-budget van Exact is op. Later opnieuw proberen.',
        retryable: true,
        certain: true,
      };
    }
    if (status !== undefined && status >= 500) {
      return {
        ok: false,
        externalId: null,
        // Een 5xx ná ontvangst is dubbelzinnig: Exact kan de boeking hebben
        // aangemaakt en daarna zijn omgevallen. Dit is bewust niet 'certain'.
        detail: `Exact gaf HTTP ${status}. Of de boeking is aangemaakt is onbekend.`,
        retryable: false,
        certain: false,
      };
    }
    return {
      ok: false,
      externalId: null,
      detail: `Exact weigerde de boeking: ${error.message}`,
      retryable: false,
      certain: true,
    };
  }

  /**
   * Kijkt of onze boeking bestaat.
   *
   * Het zoeken gebeurt op de omschrijving met de gestempelde sleutel erin. Dat
   * is het enige kenmerk dat wij bepalen én dat Exact bewaart; het entry-id
   * kennen we juist níét, want dat is precies wat we misliepen toen de
   * verbinding wegviel.
   */
  async readBack(action: FinancialAction, idempotencyKey: string): Promise<ReadBackResult> {
    const description = this.stampKey(action.summary, idempotencyKey);

    try {
      const lines = await this.connector.findBankEntryLinesByDescription(description);

      if (lines.length === 0) {
        return {
          outcome: 'absent',
          externalId: null,
          observedAmount: null,
          detail: 'Er staat geen boeking met deze sleutel in Exact. De schrijfactie is niet aangekomen.',
        };
      }

      if (lines.length > 1) {
        return {
          outcome: 'divergent',
          externalId: lines[0]?.entryId ?? null,
          observedAmount: null,
          detail:
            `Er staan ${lines.length} boekingen met dezelfde sleutel in Exact. Dat wijst op een dubbele ` +
            `boeking en moet met de hand bekeken worden.`,
        };
      }

      const line = lines[0];
      if (line === undefined || line.amountDC === undefined) {
        return {
          outcome: 'inconclusive',
          externalId: line?.entryId ?? null,
          observedAmount: null,
          detail: 'De boeking is gevonden maar zonder leesbaar bedrag; niet te vergelijken.',
        };
      }

      const observed = fromExactAmount(line.amountDC, line.currency ?? action.amount.currency);
      if (observed.amount !== action.amount.amount || observed.currency !== action.amount.currency) {
        return {
          outcome: 'divergent',
          externalId: line.entryId ?? null,
          observedAmount: observed,
          detail:
            `De boeking staat in Exact met ${observed.amount} ${observed.currency}, maar wij bedoelden ` +
            `${action.amount.amount} ${action.amount.currency}. Niet automatisch corrigeren.`,
        };
      }

      return {
        outcome: 'confirmed',
        externalId: line.entryId ?? null,
        observedAmount: observed,
        detail: 'De boeking staat in Exact met het verwachte bedrag.',
      };
    } catch (error) {
      // Kunnen we niet teruglezen, dan weten we nóg niets. Dat eerlijk melden is
      // beter dan aannemen dat er niets gebeurd is — die aanname is precies hoe
      // een dubbele boeking ontstaat.
      return {
        outcome: 'inconclusive',
        externalId: null,
        observedAmount: null,
        detail: `Teruglezen mislukte: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }
}

/**
 * Leest de openstaande post opnieuw, voor hervalidatie vlak vóór uitvoering.
 *
 * Dit staat los van de adapter omdat het geen ingestie is en geen schrijfactie:
 * het is de controle die tussen goedkeuren en boeken hoort. Het gat daartussen
 * is in de praktijk uren tot dagen — de goedkeurder is een boekhouder die 's
 * avonds zijn wachtrij doorloopt — en in die tijd wordt er in Exact gewoon
 * doorgewerkt.
 */
export async function readOutstandingAmount(
  connector: ExactOnlineConnector,
  invoiceNumber: string,
): Promise<Money | null> {
  const receivable = await connector.findReceivableByInvoiceNumber(invoiceNumber);
  if (receivable === undefined || receivable.amount === undefined) return null;
  return fromExactAmount(receivable.amount, receivable.currency ?? 'EUR');
}

export type { FinancialConnector };
