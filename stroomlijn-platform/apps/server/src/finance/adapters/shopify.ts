import {
  ShopifyConnector,
  isConnectorError,
  orderReferenceCandidates,
  type ReferenceCandidate,
  type ShopifyMoney,
  type ShopifyOrder,
} from '@stroomlijn/connectors';
import { MoneyError, parseMoney, subtract, type Money } from '@stroomlijn/finance';
import type { OrderInput, OrderLineInput, RefundInput } from '../../repositories/finance.js';
import {
  type CanonicalBatch,
  type FinancialConnector,
  type HealthResult,
  type RejectedRecord,
  type SyncPage,
  type SyncRequest,
} from '../ports.js';

/**
 * Shopify → canoniek.
 *
 * Hier houdt Shopify's vorm op te bestaan. Wat hierboven uitkomt heet `Order`
 * en `Refund` en draagt nergens het woord "shopify" behalve in het `channel`-
 * veld, dat een dimensie is en geen afhankelijkheid.
 *
 * **De toets die deze laag moet doorstaan** staat in `AGENTS.md`: als een
 * connector toevoegen betekent dat de matching-engine moet veranderen, is het
 * canonieke model fout. Er is voor deze connector geen regel in
 * `packages/finance` veranderd — geen type, geen matchingregel, geen
 * uitzonderingscode. Dat is de opbrengst van DEC-014, twee maanden na dato.
 *
 * ============================================================================
 * DRIE OMZETTINGEN DIE NIET TRIVIAAL ZIJN
 * ============================================================================
 *
 * **1. Bedragen.** Shopify levert `"19.95"` als string plus een valutacode. Die
 * gaat rechtstreeks door `parseMoney` naar minor units — nooit via `Number`.
 * Een `parseFloat("19.95") * 100` is `1994.9999999999998`, en dat is precies de
 * fout die `packages/finance/src/money.ts` bestaat om onmogelijk te maken.
 *
 * **2. Excl. btw wordt afgeleid, niet overgenomen.** Shopify geeft
 * `totalPriceSet` (inclusief) en `totalTaxSet`; het canonieke model wil alle
 * drie, en de database eist met een CHECK dat excl. + btw = incl. Aftrekken in
 * minor units is exact, en dat is de enige manier waarop die CHECK altijd
 * haalbaar is. Een order waar dat niet uitkomt, is geen uitzondering maar een
 * inleesfout, en die komt hieronder als `RejectedRecord` terug.
 *
 * **3. De status.** Shopify heeft twee statussen (`displayFinancialStatus` en
 * `displayFulfillmentStatus`) plus een `cancelledAt`, en het canonieke model
 * heeft er één. `orderStatus()` legt de samenvoeging vast met de reden erbij.
 *
 * ============================================================================
 * WAT DEZE ADAPTER BEWUST NIET DOET
 * ============================================================================
 *
 * **Geen betalingen.** Een `Payment` in het canonieke model is een betaling bij
 * een PSP, en dat is Mollie. Shopify's `transactions` zijn de *weerslag* van
 * die betaling in de webshop, niet de betaling zelf. Ze hier als `Payment`
 * wegschrijven zou elke betaling twee keer in de reconciliatie zetten — één
 * keer van Mollie en één keer van Shopify — en de uitbetaling zou dan
 * stelselmatig het dubbele bedrag "verklaard" hebben. Wat er wél mee gebeurt:
 * ze leveren de referentiekandidaten. Zie `referenceHint`.
 *
 * **Niet kiezen welke referentie de juiste is.** Zie CON-03; dat is een vraag
 * voor echte data en niet voor een adapter.
 */

const SYSTEM = 'shopify' as const;

export const SHOPIFY_RESOURCES = ['orders'] as const;

/* -------------------------------------------------------------------------- */
/*  Omzettingen                                                                */
/* -------------------------------------------------------------------------- */

function toMoney(bedrag: ShopifyMoney): Money {
  return parseMoney(bedrag.amount, bedrag.currencyCode);
}

/**
 * Shopify's twee statussen plus een annuleringsdatum, samengevoegd tot één.
 *
 * De volgorde is die van hardheid, en niet van hoe Shopify ze presenteert:
 *
 *  1. **Geannuleerd wint van alles.** Een geannuleerde order die ook betaald
 *     was, is geannuleerd — er hoort geen omzet tegenover te staan.
 *  2. **Daarna de geldkant**, want dit is een financieel model. Een volledig
 *     gecrediteerde order is `refunded`, ook als hij netjes verzonden is.
 *  3. **Pas daarna de logistieke kant.** `fulfilled` zegt iets over een pakket
 *     en niets over geld, dus het is de zwakste aanwijzing van de drie.
 *
 * Onbekende waarden vallen terug op `open`. Shopify voegt statussen toe zonder
 * major versie, en een onbekende status mag geen order laten verdwijnen — dan
 * mist er omzet in de reconciliatie en zegt niets waarom.
 */
export function orderStatus(order: ShopifyOrder): OrderInput['status'] {
  if (order.cancelledAt !== null) return 'cancelled';

  const financieel = (order.displayFinancialStatus ?? '').toUpperCase();
  if (financieel === 'REFUNDED') return 'refunded';
  if (financieel === 'PARTIALLY_REFUNDED') return 'partially_refunded';

  const logistiek = (order.displayFulfillmentStatus ?? '').toUpperCase();
  if (logistiek === 'FULFILLED') return 'fulfilled';

  return 'open';
}

/**
 * De sterkste referentiekandidaat, als tekst voor de matchinglaag.
 *
 * **Dit is de swappable strategie uit CON-03.** De volgorde staat hier en
 * nergens anders: eerst wat de gateway zelf terugmeldde
 * (`transaction.paymentId`), daarna het ordernummer dat de klant ziet
 * (`order.name`). Blijkt op echte data dat de eerste bij Mollie altijd leeg is,
 * dan verandert er één functie — niet de matcher, niet het model, niet de
 * database.
 *
 * De kandidaten worden ook ongewijzigd in `raw` bewaard, zodat een latere
 * herweging geen nieuwe sync nodig heeft.
 */
export function referenceHint(kandidaten: readonly ReferenceCandidate[]): string | null {
  const hard = kandidaten.find((kandidaat) => kandidaat.strength === 'deterministic');
  if (hard !== undefined) return hard.value;
  const zacht = kandidaten.find((kandidaat) => kandidaat.source === 'order.name');
  return zacht?.value ?? null;
}

/**
 * Eén order → één `OrderInput`, of een reden waarom niet.
 *
 * Geeft `{ rejected }` terug in plaats van te gooien. Eén onleesbare order
 * tussen duizend goede mag de andere 999 niet tegenhouden — maar hij mag ook
 * niet stilletjes verdwijnen, want dan mist er omzet en weet niemand waarom.
 * Dat is de afspraak uit `ports.ts` en die geldt hier onverkort.
 */
export function toOrderInput(
  order: ShopifyOrder,
): { readonly order: OrderInput; readonly refunds: readonly RefundInput[] } | { readonly rejected: RejectedRecord } {
  try {
    const totalInclVat = toMoney(order.totalPriceSet);
    const totalVat = toMoney(order.totalTaxSet);
    // Aftrekken en niet overnemen: Shopify levert geen bedrag exclusief btw, en
    // de database eist dat de drie op elkaar aansluiten.
    const totalExclVat = subtract(totalInclVat, totalVat);

    const lines: OrderLineInput[] = order.lines.map((regel) => {
      const regelInclVat = toMoney(regel.originalTotalSet);
      const regelVat = toMoney(regel.totalTaxSet);
      const regelExclVat = subtract(regelInclVat, regelVat);
      return {
        lineReference: regel.id,
        description: regel.title,
        quantity: regel.quantity,
        // Prijs per stuk. Bij `quantity: 0` — Shopify laat dat toe op een
        // volledig gecrediteerde regel — zou delen een `Infinity` opleveren, en
        // dat is een getal dat niemand ooit als bedrag wil zien.
        unitPriceExclVat:
          regel.quantity > 0
            ? { amount: Math.round(regelExclVat.amount / regel.quantity), currency: regelExclVat.currency }
            : regelExclVat,
        vatAmount: regelVat,
        vatRatePercent: regel.vatRatePercent,
        totalInclVat: regelInclVat,
      };
    });

    const kandidaten = orderReferenceCandidates(order);

    /**
     * De betaling waar een creditering bij hoort.
     *
     * `RefundInput.paymentExternalId` verwijst naar het **id van de betaling bij
     * de PSP** — bij Mollie een `tr_…`. Alleen de deterministische kandidaat
     * levert dat; `order.name` is een ordernummer en zou hier een verwijzing
     * zetten die naar niets wijst.
     *
     * Daarom valt dit veld terug op de order-id met een `order:`-voorvoegsel in
     * plaats van op een ordernummer dat op een betaling lijkt. Een verwijzing
     * die zichtbaar geen betaling ís, levert een `REFUND_WITHOUT_PAYMENT` op —
     * een benoemde uitzondering waar een mens iets mee kan. Een ordernummer dat
     * dóórgaat voor een betaal-id levert een stille misser op, en dat is bij
     * geld het duurdere van de twee. Zie CON-03.
     */
    const betalingVoorCreditering = kandidaten.find((k) => k.strength === 'deterministic')?.value ?? `order:${order.id}`;

    const refunds: RefundInput[] = order.refunds.map((refund) => ({
      // Het kanaal is hier de bron van het *feit*, niet de betaalprovider. Een
      // creditering die Shopify meldt, wordt bij het matchen tegen de Mollie-
      // creditering gelegd; ze zijn hetzelfde geld gezien vanaf twee kanten.
      provider: 'mollie',
      externalId: refund.id,
      paymentExternalId: betalingVoorCreditering,
      // Positief. De richting zit in het type, niet in het teken — zowel bij
      // Shopify als in het canonieke model, dus hier wordt niets omgedraaid.
      amount: toMoney(refund.totalRefundedSet),
      reason: refund.note,
      occurredAt: new Date(refund.createdAt),
      raw: { source: 'shopify', refundId: refund.id },
    }));

    return {
      order: {
        channel: SYSTEM,
        externalId: order.id,
        reference: order.name,
        placedAt: new Date(order.createdAt),
        status: orderStatus(order),
        totalExclVat,
        totalVat,
        totalInclVat,
        // Het land van het factuuradres bepaalt of OSS speelt en dus op welke
        // grootboekrekening de btw landt. `null` wanneer er geen adres is —
        // dat komt voor bij digitale producten en is geen fout.
        vatCountry: order.billingCountryCode,
        customerReference: order.customerEmail,
        lines,
        // De kandidaten gaan mee de database in. Een latere herweging (CON-03)
        // hoeft dan geen nieuwe sync te draaien; het antwoord staat al in `raw`.
        raw: { shopify: order.raw, referenceCandidates: kandidaten },
      },
      refunds,
    };
  } catch (fout) {
    const reden =
      fout instanceof MoneyError
        ? `bedrag onleesbaar: ${fout.message}`
        : fout instanceof Error
          ? fout.message
          : 'onbekende fout';
    return { rejected: { externalId: order.id, reason: reden } };
  }
}

/* -------------------------------------------------------------------------- */
/*  De adapter                                                                 */
/* -------------------------------------------------------------------------- */

export interface ShopifyAdapterOptions {
  readonly connector: ShopifyConnector;
  /** Hoeveel pagina's per aanroep, ongeacht wat de sync-engine vraagt. */
  readonly pagesPerBatch?: number;
  /**
   * Vanaf wanneer we bij een eerste sync ophalen.
   *
   * Bewust een expliciete waarde en geen "alles": onder `read_orders` levert
   * Shopify standaard alleen de laatste **60 dagen**, en een sync die stilzwijgend
   * bij die grens ophoudt zou eruitzien als een complete backfill. Zie
   * `shopify.md` §"Scopes" en founder-checklistpunt 10.
   */
  readonly initialSince?: Date;
}

export class ShopifyAdapter implements FinancialConnector {
  readonly system = SYSTEM;
  readonly resources = SHOPIFY_RESOURCES;

  private readonly connector: ShopifyConnector;
  private readonly pagesPerBatch: number;
  private readonly initialSince: Date | undefined;

  constructor(options: ShopifyAdapterOptions) {
    this.connector = options.connector;
    this.pagesPerBatch = Math.max(1, options.pagesPerBatch ?? 3);
    this.initialSince = options.initialSince;
  }

  async health(): Promise<HealthResult> {
    try {
      const naam = await this.connector.ping();
      return { ok: true, detail: `Verbonden met ${naam}`, needsReconnect: false };
    } catch (fout) {
      if (isConnectorError(fout)) {
        // Een auth-fout vraagt om opnieuw koppelen; een budgetfout gaat vanzelf
        // over. Dat verschil bepaalt of we blijven proberen of de klant lastigvallen.
        return {
          ok: false,
          detail: fout.message,
          needsReconnect: fout.kind === 'auth' || fout.kind === 'configuration',
        };
      }
      return { ok: false, detail: 'Shopify is niet bereikbaar', needsReconnect: false };
    }
  }

  async sync(resource: string, request: SyncRequest): Promise<SyncPage> {
    if (resource !== 'orders') {
      throw new Error(`ShopifyAdapter kent resource '${resource}' niet. Beschikbaar: ${this.resources.join(', ')}.`);
    }

    const rejected: RejectedRecord[] = [];
    const orders: OrderInput[] = [];
    const refunds: RefundInput[] = [];

    let cursor = request.cursor;
    let pagesFetched = 0;
    let recordsSeen = 0;
    let completeThrough: Date | null = null;

    const maxPages = Math.max(1, Math.min(request.maxPages, this.pagesPerBatch));

    for (let page = 0; page < maxPages; page += 1) {
      const resultaat = await this.connector.listOrders({
        cursor,
        // Alleen bij de allereerste sync: daarna is de cursor de waarheid, en
        // een datumfilter erbij zou records overslaan die ná die datum zijn
        // bijgewerkt maar ervóór zijn aangemaakt.
        ...(cursor === null && this.initialSince !== undefined ? { updatedAtMin: this.initialSince } : {}),
      });
      pagesFetched += 1;
      recordsSeen += resultaat.items.length;

      for (const shopifyOrder of resultaat.items) {
        const uitkomst = toOrderInput(shopifyOrder);
        if ('rejected' in uitkomst) {
          rejected.push(uitkomst.rejected);
          continue;
        }
        orders.push(uitkomst.order);
        refunds.push(...uitkomst.refunds);

        const geplaatst = uitkomst.order.placedAt;
        if (completeThrough === null || geplaatst > completeThrough) completeThrough = geplaatst;
      }

      cursor = resultaat.nextCursor;
      if (cursor === null) break;
    }

    const batch: CanonicalBatch = { orders, payouts: [], payments: [], refunds, openItems: [] };

    return {
      batch,
      rejected,
      // De cursor gaat pas terug naar de aanroeper; de sync-engine schuift hem
      // pas op nádat deze batch duurzaam is weggeschreven. Dat is `AGENTS.md`
      // §API INTEGRATION RULES, en de reden is dat een cursor die op een HTTP
      // 200 opschuift data verliest zodra het proces sterft.
      nextCursor: cursor,
      pagesFetched,
      recordsSeen,
      completeThrough,
    };
  }
}
