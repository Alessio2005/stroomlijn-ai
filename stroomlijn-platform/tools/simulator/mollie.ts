import { start, type Antwoord, type DraaiendeServer, type Verzoek } from './http.js';

/**
 * Een nagebootste Mollie Settlements API.
 *
 * ============================================================================
 * WAAROM DIT GEEN LUXE IS MAAR HET ENIGE WAT ER IS
 * ============================================================================
 *
 * `GET /v2/settlements` is het endpoint waar dit hele product op staat, en
 * Mollie zegt zelf: *"all API endpoints which are related to business
 * operations, do not support test mode."* Settlements horen daarbij. **Niemand**
 * kan dit pad sandboxen — een volledig goedgekeurd account met een KvK-nummer
 * evenmin. Het ontbreken van een bedrijf is dus niet wat het testen blokkeert;
 * er ís geen sandbox.
 *
 * Wat overblijft: een echte uitbetaling op een echt account, of dit. Zie
 * [DEC-027](../../../docs/00_meta/decisions.md) en G-4 in het masterprompt.
 *
 * ============================================================================
 * WAT HIER BEWUST NAGEBOOTST WORDT, EN WAAROM ELK DING
 * ============================================================================
 *
 * **HAL-paginering met `_links.next`.** De connector leest de cursor uit de
 * `from`-parameter van die URL. Een fake die alles in één pagina teruggeeft,
 * toetst de pagineerlus niet — en dat is de lus waarin een backfill stilvalt.
 *
 * **`RateLimit`-headers.** `AGENTS.md`: lees de headers, hardcodeer niets. Een
 * fake zonder headers laat de throttle ongetest.
 *
 * **Vier decimalen binnen `periods`, twee daarbuiten.** Dit is het detail dat op
 * 2026-08-21 een productiebrekend defect bleek: `parseMoney` weigert vier
 * decimalen, de adapter ving dat op en sloeg de kostenregel over, en élke
 * transactiekostenregel zou bij een echte afrekening verdwenen zijn. Een
 * simulator die hier twee decimalen levert, reproduceert precies de blinde vlek
 * die het corpus had.
 *
 * **Foutvormen.** 401 zonder sleutel, 404 op een onbekende id, 429 met
 * `Retry-After`, en een 500 die bij de tweede poging slaagt. Dat laatste toetst
 * de retry; de eerste toetst dat een permanente fout niet eeuwig herhaald wordt
 * (`AGENTS.md`: nooit een permanente fout blijven proberen).
 *
 * ============================================================================
 * WAT DIT NIET BEWIJST
 * ============================================================================
 *
 * Dat Mollie zich aan zijn eigen specificatie houdt. Deze server is gebouwd naar
 * dezelfde specificatie die `scripts/contract-mollie.ts` toetst, dus hij kan die
 * specificatie niet tegenspreken. Wat hij wél kan: bewijzen dat ónze kant klopt
 * op de vorm die Mollie documenteert, inclusief de lelijke gevallen, in één
 * doorlopende keten en niet per functie.
 */

/* -------------------------------------------------------------------------- */
/*  De vorm van een bedrag                                                     */
/* -------------------------------------------------------------------------- */

export interface Bedrag {
  readonly currency: string;
  readonly value: string;
}

/** Twee decimalen: de vorm buiten `periods`. */
export function euro(centen: number): Bedrag {
  const negatief = centen < 0;
  const absoluut = Math.abs(centen);
  return {
    currency: 'EUR',
    value: `${negatief ? '-' : ''}${Math.floor(absoluut / 100)}.${String(absoluut % 100).padStart(2, '0')}`,
  };
}

/**
 * Vier decimalen: de vorm binnen `periods`.
 *
 * Mollie's eigen voorbeelden: `"86.1000"`, `"0.3500"`, `"2.5410"`. Zes
 * transacties à €0,35 met 21 % btw is nu eenmaal €0,4410 aan btw, en dat past
 * niet in twee decimalen. Dit is de vorm die deze repository tot 2026-08-21
 * nooit heeft getest.
 *
 * @param tienduizendsten Het bedrag in 1/10.000 euro. €2,5410 is 25410.
 */
export function euroVier(tienduizendsten: number): Bedrag {
  const negatief = tienduizendsten < 0;
  const absoluut = Math.abs(tienduizendsten);
  return {
    currency: 'EUR',
    value: `${negatief ? '-' : ''}${Math.floor(absoluut / 10_000)}.${String(absoluut % 10_000).padStart(4, '0')}`,
  };
}

/* -------------------------------------------------------------------------- */
/*  De inhoud die de simulator serveert                                        */
/* -------------------------------------------------------------------------- */

export interface SimBetaling {
  readonly id: string;
  readonly amount: Bedrag;
  /** Wat er werkelijk uitbetaald wordt. Wijkt af bij valutaomrekening. */
  readonly settlementAmount?: Bedrag;
  readonly description: string;
  readonly method: string;
  readonly createdAt: string;
  readonly paidAt: string;
  readonly metadata?: unknown;
}

export interface SimCreditering {
  readonly id: string;
  readonly paymentId: string;
  readonly amount: Bedrag;
  readonly settlementAmount?: Bedrag;
  readonly description: string;
  readonly createdAt: string;
}

export interface SimTerugboeking {
  readonly id: string;
  readonly paymentId: string;
  readonly amount: Bedrag;
  readonly settlementAmount?: Bedrag;
  readonly reason?: unknown;
  readonly createdAt: string;
}

export interface SimKostenpost {
  readonly description: string;
  readonly method: string;
  readonly count: number;
  /** In 1/10.000 euro — vier decimalen, net als bij Mollie. */
  readonly netto: number;
  readonly btw: number;
  readonly bruto: number;
}

export interface SimAfrekening {
  readonly id: string;
  readonly reference: string;
  readonly status: 'open' | 'pending' | 'processing-at-bank' | 'paidout' | 'failed';
  readonly amount: Bedrag;
  readonly createdAt: string;
  readonly settledAt: string | null;
  readonly jaar: string;
  readonly maand: string;
  readonly kosten: readonly SimKostenpost[];
  readonly omzetBruto: number;
  readonly betalingen: readonly SimBetaling[];
  readonly crediteringen: readonly SimCreditering[];
  readonly terugboekingen: readonly SimTerugboeking[];
}

export interface MollieSimulatorOpties {
  readonly afrekeningen: readonly SimAfrekening[];
  /** Records per pagina. Klein houden dwingt de pagineerlus af. */
  readonly paginaGrootte?: number;
  /**
   * Laat het eerste verzoek naar dit pad één keer omvallen met een 500.
   * Toetst de retry zonder een permanente fout na te bootsen.
   */
  readonly eenmaligeStoring?: string;
  /** Antwoord met 429 en `Retry-After` op het n-de verzoek. 0 = nooit. */
  readonly throttleBijVerzoek?: number;
}

/* -------------------------------------------------------------------------- */
/*  De server                                                                  */
/* -------------------------------------------------------------------------- */

const RATE_LIMIT_HEADERS = {
  // Mollie's headers zijn dynamisch en per endpoint verschillend; deze waarden
  // zijn representatief en bewust niet rond, zodat een connector die ze zou
  // hardcoderen meteen opvalt.
  'x-ratelimit-limit': '297',
  'x-ratelimit-remaining': '283',
  'x-ratelimit-reset': '41',
};

/**
 * Bouwt een HAL-antwoord met **absolute** URL's.
 *
 * Absoluut, en dat is geen detail. De connector leest de cursor uit
 * `_links.next.href` met `new URL(href)` — en dat gooit op een relatief pad.
 * Een simulator die relatieve links teruggeeft, laat de pagineerlus dus na één
 * pagina stoppen, en levert dan stilzwijgend een deel van de gegevens aan: bij
 * de eerste run hier kwamen twee van de drie betalingen binnen en sloot de
 * uitbetaling niet.
 *
 * Mollie levert absolute URL's (`https://api.mollie.com/v2/...`), dus de
 * connector had gelijk en de fake had ongelijk. Precies het soort verschil dat
 * een geïnjecteerde `fetch` niet vindt en een echte socket wel.
 */
function hal(
  sleutel: string,
  rijen: readonly unknown[],
  zelf: string,
  volgendeCursor: string | null,
  basis: string,
): Antwoord {
  return {
    status: 200,
    headers: RATE_LIMIT_HEADERS,
    json: {
      count: rijen.length,
      _embedded: { [sleutel]: rijen },
      _links: {
        self: { href: `${basis}${zelf}`, type: 'application/hal+json' },
        ...(volgendeCursor === null
          ? { next: null }
          : {
              next: {
                href: `${basis}${zelf}?from=${encodeURIComponent(volgendeCursor)}`,
                type: 'application/hal+json',
              },
            }),
        documentation: { href: 'https://docs.mollie.com/reference/settlements-api', type: 'text/html' },
      },
    },
  };
}

/**
 * Snijdt een lijst in een pagina, en levert de cursor voor de volgende.
 *
 * Mollie's cursor is de id van het **eerste record van de volgende pagina**, niet
 * een offset. Dat verschil doet ertoe: op een offset pagineren mist records
 * zodra er tijdens de walk iets bijkomt, en dat is precies wat er bij een
 * dagelijkse sync gebeurt.
 */
function pagineer<T extends { readonly id: string }>(
  rijen: readonly T[],
  cursor: string | null,
  grootte: number,
): { readonly pagina: readonly T[]; readonly volgende: string | null } {
  const start = cursor === null ? 0 : Math.max(0, rijen.findIndex((r) => r.id === cursor));
  const pagina = rijen.slice(start, start + grootte);
  const volgendeIndex = start + grootte;
  return { pagina, volgende: volgendeIndex < rijen.length ? (rijen[volgendeIndex]?.id ?? null) : null };
}

function settlementJson(a: SimAfrekening): Record<string, unknown> {
  return {
    resource: 'settlement',
    id: a.id,
    reference: a.reference,
    createdAt: a.createdAt,
    settledAt: a.settledAt,
    status: a.status,
    amount: a.amount,
    balanceId: 'bal_gVMhHKqSSRYJyPsuoPNFH',
    invoiceId: `inv_${a.id.slice(4)}`,
    periods: {
      [a.jaar]: {
        [a.maand]: {
          revenue: [
            {
              description: 'iDEAL',
              method: 'ideal',
              count: a.betalingen.length,
              // Vier decimalen — de vorm die dit product bijna de kop kostte.
              amountNet: euroVier(a.omzetBruto),
              amountVat: null,
              amountGross: euroVier(a.omzetBruto),
            },
          ],
          costs: a.kosten.map((k) => ({
            description: k.description,
            method: k.method,
            count: k.count,
            rate: { fixed: euroVier(3500), percentage: null },
            amountNet: euroVier(k.netto),
            amountVat: euroVier(k.btw),
            amountGross: euroVier(k.bruto),
          })),
          invoiceId: `inv_${a.id.slice(4)}`,
        },
      },
    },
    _links: {
      self: { href: `/v2/settlements/${a.id}`, type: 'application/hal+json' },
      payments: { href: `/v2/settlements/${a.id}/payments`, type: 'application/hal+json' },
      refunds: { href: `/v2/settlements/${a.id}/refunds`, type: 'application/hal+json' },
      chargebacks: { href: `/v2/settlements/${a.id}/chargebacks`, type: 'application/hal+json' },
      captures: { href: `/v2/settlements/${a.id}/captures`, type: 'application/hal+json' },
      documentation: { href: 'https://docs.mollie.com/reference/get-settlement', type: 'text/html' },
    },
  };
}

export async function startMollie(opties: MollieSimulatorOpties): Promise<DraaiendeServer> {
  const grootte = opties.paginaGrootte ?? 2;
  const gestoord = new Set<string>();
  let teller = 0;

  return start('mollie', (verzoek: Verzoek): Antwoord => {
    teller += 1;
    // De basis uit de Host-header, zodat de links kloppen ongeacht welke vrije
    // poort de kernel toewees.
    const basis = `http://${String(verzoek.headers['host'] ?? '127.0.0.1')}`;

    // 1. Authenticatie. Zonder Bearer-token een 401 in Mollie's foutvorm — een
    //    permanente fout, die de connector niet hoort te herhalen.
    const autorisatie = String(verzoek.headers['authorization'] ?? '');
    if (!autorisatie.startsWith('Bearer ')) {
      return {
        status: 401,
        json: { status: 401, title: 'Unauthorized Request', detail: 'Missing authentication, or failed to authenticate' },
      };
    }

    // 2. Eén keer omvallen, om de retry te toetsen.
    if (opties.eenmaligeStoring !== undefined && verzoek.pad === opties.eenmaligeStoring && !gestoord.has(verzoek.pad)) {
      gestoord.add(verzoek.pad);
      return { status: 500, json: { status: 500, title: 'Internal Server Error', detail: 'Simulator: eenmalige storing' } };
    }

    // 3. Throttlen op het n-de verzoek.
    if (opties.throttleBijVerzoek !== undefined && teller === opties.throttleBijVerzoek) {
      return {
        status: 429,
        headers: { ...RATE_LIMIT_HEADERS, 'retry-after': '1', 'x-ratelimit-remaining': '0' },
        json: { status: 429, title: 'Too Many Requests', detail: 'Simulator: throttle' },
      };
    }

    const cursor = verzoek.query.get('from');

    // 4. De lijst met afrekeningen.
    if (verzoek.pad === '/v2/settlements') {
      const { pagina, volgende } = pagineer(opties.afrekeningen, cursor, grootte);
      return hal('settlements', pagina.map(settlementJson), '/v2/settlements', volgende, basis);
    }

    // 5. Eén afrekening, en zijn vier deelverzamelingen.
    const deel = /^\/v2\/settlements\/([^/]+)(?:\/(payments|refunds|chargebacks|captures))?$/.exec(verzoek.pad);
    if (deel !== null) {
      const id = decodeURIComponent(deel[1] ?? '');
      const afrekening = opties.afrekeningen.find((a) => a.id === id);
      if (afrekening === undefined) {
        return { status: 404, json: { status: 404, title: 'Not Found', detail: `No settlement exists with token ${id}.` } };
      }

      const soort = deel[2];
      if (soort === undefined) return { status: 200, headers: RATE_LIMIT_HEADERS, json: settlementJson(afrekening) };

      if (soort === 'payments') {
        const { pagina, volgende } = pagineer(afrekening.betalingen, cursor, grootte);
        return hal(
          'payments',
          pagina.map((b) => ({
            resource: 'payment',
            id: b.id,
            mode: 'live',
            status: 'paid',
            amount: b.amount,
            ...(b.settlementAmount === undefined ? {} : { settlementAmount: b.settlementAmount }),
            description: b.description,
            method: b.method,
            createdAt: b.createdAt,
            paidAt: b.paidAt,
            metadata: b.metadata ?? null,
            settlementId: afrekening.id,
          })),
          verzoek.pad,
          volgende,
          basis,
        );
      }

      if (soort === 'refunds') {
        const { pagina, volgende } = pagineer(afrekening.crediteringen, cursor, grootte);
        return hal(
          'refunds',
          pagina.map((c) => ({
            resource: 'refund',
            id: c.id,
            status: 'refunded',
            amount: c.amount,
            ...(c.settlementAmount === undefined ? {} : { settlementAmount: c.settlementAmount }),
            description: c.description,
            paymentId: c.paymentId,
            settlementId: afrekening.id,
            createdAt: c.createdAt,
          })),
          verzoek.pad,
          volgende,
          basis,
        );
      }

      if (soort === 'chargebacks') {
        const { pagina, volgende } = pagineer(afrekening.terugboekingen, cursor, grootte);
        return hal(
          'chargebacks',
          pagina.map((t) => ({
            resource: 'chargeback',
            id: t.id,
            amount: t.amount,
            ...(t.settlementAmount === undefined ? {} : { settlementAmount: t.settlementAmount }),
            paymentId: t.paymentId,
            settlementId: afrekening.id,
            reason: t.reason ?? null,
            createdAt: t.createdAt,
          })),
          verzoek.pad,
          volgende,
          basis,
        );
      }

      // Captures: leeg, maar met de juiste vorm. Een winkel zonder
      // autoriseer-en-vang-later heeft er nul, en dat is geen fout.
      return hal('captures', [], verzoek.pad, null, basis);
    }

    return { status: 404, json: { status: 404, title: 'Not Found', detail: `Simulator kent ${verzoek.pad} niet` } };
  });
}
