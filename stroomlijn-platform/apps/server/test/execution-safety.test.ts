import { describe, expect, it } from 'vitest';
import { ConnectorError, ExactOnlineConnector } from '@stroomlijn/connectors';
import { idempotencyKeyFor, money, type FinancialAction } from '@stroomlijn/finance';
import { ExactAdapter } from '../src/finance/adapters/exact.js';
import { revalidate } from '../src/finance/services/execute.js';

/**
 * De veiligheidseigenschappen van de schrijfkant.
 *
 * Dit bestand test bijna uitsluitend wat er gebeurt als het misgaat, want dat is
 * wat een financieel product definieert. Drie eigenschappen staan centraal:
 *
 *  1. **Een time-out levert `indeterminate` op, nooit een nieuwe poging.** Dit
 *     is het scenario waarin één betaling twee keer geboekt wordt, en het is de
 *     reden dat `certain` bestaat.
 *  2. **Hervalidatie faalt veilig.** Niet kunnen lezen is niet hetzelfde als
 *     "ongewijzigd". Wie bij twijfel doorboekt heeft geen hervalidatie maar een
 *     formaliteit.
 *  3. **Teruglezen is de enige reactie op onzekerheid.** En het onderscheidt
 *     "er staat niets" van "er staat iets anders" — die twee hebben een
 *     tegengesteld vervolg.
 */

const noSleep = async (): Promise<void> => undefined;

function exactWith(fetchImpl: (url: string, init: RequestInit) => Promise<Response>): ExactAdapter {
  const connector = new ExactOnlineConnector({
    division: 1234,
    accessToken: async () => 'token',
    baseUrl: 'https://start.exactonline.test',
    throttle: { acquire: async () => undefined, observe: () => undefined },
    http: { fetch: fetchImpl, sleep: noSleep, retry: { maxAttempts: 1, jitter: false, baseDelayMs: 1 } },
  });
  return new ExactAdapter({ connector, bankJournalCode: '90', suspenseGLAccount: '1000' });
}

function odata(body: unknown, status = 200): Response {
  return new Response(JSON.stringify({ d: body }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const ACTION: FinancialAction = {
  kind: 'book_bank_transaction',
  tenantId: '11111111-1111-1111-1111-111111111111',
  target: { system: 'exactonline', resource: '20260042' },
  amount: money(12_100, 'EUR'),
  basis: ['tier:exact'],
  summary: 'Mollie-uitbetaling 1234567.2604.01 boeken',
  irreversible: false,
};

const KEY = idempotencyKeyFor(ACTION);

describe('Idempotentiesleutel', () => {
  it('is deterministisch afgeleid van de actie', () => {
    expect(idempotencyKeyFor(ACTION)).toBe(KEY);
  });

  it('verandert wanneer het bedrag verandert', () => {
    // Opzet: een gecorrigeerd bedrag is een ándere boeking en moet dus wél door,
    // ook al gaat het over dezelfde factuur.
    const other = { ...ACTION, amount: money(12_101, 'EUR') };
    expect(idempotencyKeyFor(other)).not.toBe(KEY);
  });

  it('verandert niet door een andere samenvatting', () => {
    // De samenvatting is presentatie. Zou hij in de sleutel zitten, dan zou een
    // herformulering van de tekst een dubbele boeking mogelijk maken.
    const other = { ...ACTION, summary: 'Anders geformuleerd' };
    expect(idempotencyKeyFor(other)).toBe(KEY);
  });
});

describe('Schrijven naar Exact', () => {
  it('boekt en geeft het entry-id terug', async () => {
    const adapter = exactWith(async () => odata({ EntryID: 'guid-1', EntryNumber: 5, JournalCode: '90' }, 201));
    const result = await adapter.execute(ACTION, KEY);

    expect(result.ok).toBe(true);
    expect(result.externalId).toBe('guid-1');
    expect(result.certain).toBe(true);
  });

  it('zet de idempotentiesleutel in de omschrijving', async () => {
    // Exact belooft niets over de Idempotency-Key-header. De omschrijving is het
    // enige kenmerk dat wij bepalen en dat Exact ongewijzigd bewaart — en dus
    // het enige waarop we kunnen teruglezen.
    let body = '';
    const adapter = exactWith(async (_url, init) => {
      body = String(init.body);
      return odata({ EntryID: 'guid-1' }, 201);
    });
    await adapter.execute(ACTION, KEY);
    expect(body).toContain(`SL-${KEY.slice(0, 16)}`);
  });

  it('geeft INDETERMINATE bij een time-out, niet "mislukt"', async () => {
    // Het gevaarlijkste geval. Een time-out ná verzending ziet er aan onze kant
    // identiek uit als een mislukte verzending, maar de boeking kán aangekomen
    // zijn.
    const adapter = exactWith(async () => {
      throw new ConnectorError('exactonline', 'timeout', 'overschreed de time-out');
    });
    const result = await adapter.execute(ACTION, KEY);

    expect(result.ok).toBe(false);
    expect(result.certain).toBe(false);
    expect(result.retryable).toBe(false);
    expect(result.detail).toContain('teruglezen');
  });

  it('geeft INDETERMINATE bij een 5xx', async () => {
    // Exact kan de boeking hebben aangemaakt en daarna zijn omgevallen.
    const adapter = exactWith(async () => odata({ error: 'boem' }, 503));
    const result = await adapter.execute(ACTION, KEY);
    expect(result.certain).toBe(false);
    expect(result.retryable).toBe(false);
  });

  it('markeert een ingetrokken koppeling als definitief en zeker', async () => {
    const adapter = exactWith(async () => odata({ error: 'unauthorized' }, 401));
    const result = await adapter.execute(ACTION, KEY);

    expect(result.certain).toBe(true);
    expect(result.retryable).toBe(false);
    expect(result.detail).toContain('autoriseren');
  });

  it('markeert een rate limit als herhaalbaar én zeker', async () => {
    const adapter = exactWith(async () => odata({ error: 'too many' }, 429));
    const result = await adapter.execute(ACTION, KEY);

    expect(result.retryable).toBe(true);
    // Zeker: Exact heeft het verzoek geweigerd, dus er is niets geboekt.
    expect(result.certain).toBe(true);
  });

  it('weigert een actiesoort die de REST-API niet kan', async () => {
    // Afletteren kan alleen via de XML-API; zie ADR-P4-002. Het weigeren gebeurt
    // vóór enige aanroep, dus 'certain'.
    const adapter = exactWith(async () => odata({}, 200));
    const result = await adapter.execute({ ...ACTION, kind: 'reconcile_payment' }, KEY);

    expect(result.ok).toBe(false);
    expect(result.certain).toBe(true);
    expect(result.detail).toContain('XML');
  });
});

describe('Teruglezen na onzekerheid', () => {
  it('meldt ABSENT wanneer er niets staat', async () => {
    const adapter = exactWith(async () => odata({ results: [] }));
    const result = await adapter.readBack(ACTION, KEY);

    expect(result.outcome).toBe('absent');
  });

  it('meldt CONFIRMED wanneer de boeking er staat met het juiste bedrag', async () => {
    const adapter = exactWith(async () =>
      odata({ results: [{ ID: 'line-1', EntryID: 'guid-1', AmountDC: 121.0, Currency: 'EUR' }] }),
    );
    const result = await adapter.readBack(ACTION, KEY);

    expect(result.outcome).toBe('confirmed');
    expect(result.externalId).toBe('guid-1');
    expect(result.observedAmount?.amount).toBe(12_100);
  });

  it('meldt DIVERGENT bij een ander bedrag en corrigeert niets', async () => {
    const adapter = exactWith(async () =>
      odata({ results: [{ ID: 'line-1', EntryID: 'guid-1', AmountDC: 99.0, Currency: 'EUR' }] }),
    );
    const result = await adapter.readBack(ACTION, KEY);

    expect(result.outcome).toBe('divergent');
    expect(result.detail).toContain('Niet automatisch corrigeren');
  });

  it('meldt DIVERGENT bij meerdere boekingen met dezelfde sleutel', async () => {
    // Dit is het beeld van een dubbele boeking, en het hoort nooit stil te
    // blijven.
    const adapter = exactWith(async () =>
      odata({
        results: [
          { ID: 'a', EntryID: 'guid-1', AmountDC: 121.0, Currency: 'EUR' },
          { ID: 'b', EntryID: 'guid-2', AmountDC: 121.0, Currency: 'EUR' },
        ],
      }),
    );
    const result = await adapter.readBack(ACTION, KEY);

    expect(result.outcome).toBe('divergent');
    expect(result.detail).toContain('dubbele');
  });

  it('meldt INCONCLUSIVE wanneer ook het teruglezen faalt', async () => {
    // Nooit aannemen dat er niets gebeurd is — die aanname is precies hoe een
    // dubbele boeking ontstaat.
    const adapter = exactWith(async () => {
      throw new ConnectorError('exactonline', 'network', 'verbinding weg');
    });
    const result = await adapter.readBack(ACTION, KEY);

    expect(result.outcome).toBe('inconclusive');
  });
});

describe('Hervalidatie vóór uitvoering', () => {
  const stub = { execute: async () => ({ ok: true }) } as never;

  it('laat door wanneer het bedrag ongewijzigd is', async () => {
    const result = await revalidate(stub, ACTION, money(12_100, 'EUR'), async () => money(12_100, 'EUR'));
    expect(result.stillValid).toBe(true);
    expect(result.code).toBe('OK');
  });

  it('blokkeert wanneer het openstaande bedrag veranderde', async () => {
    // Het scenario uit de opdracht: € 500 bij het voorstel, € 450 bij de
    // goedkeuring.
    const result = await revalidate(stub, ACTION, money(50_000, 'EUR'), async () => money(45_000, 'EUR'));

    expect(result.stillValid).toBe(false);
    expect(result.code).toBe('STATE_CHANGED_REQUIRES_REVIEW');
    expect(result.reason).toContain('veranderd');
  });

  it('blokkeert wanneer de post verdwenen is', async () => {
    const result = await revalidate(stub, ACTION, money(12_100, 'EUR'), async () => null);

    expect(result.stillValid).toBe(false);
    expect(result.code).toBe('SUBJECT_GONE');
  });

  it('blokkeert wanneer de koppeling weg is', async () => {
    // Niet kunnen lezen is niet hetzelfde als ongewijzigd.
    const result = await revalidate(stub, ACTION, money(12_100, 'EUR'), async () => {
      throw new ConnectorError('exactonline', 'auth', 'token ingetrokken');
    });

    expect(result.stillValid).toBe(false);
    expect(result.code).toBe('CONNECTION_UNAVAILABLE');
  });

  it('blokkeert bij een valutawissel, ook bij hetzelfde getal', async () => {
    const result = await revalidate(stub, ACTION, money(12_100, 'EUR'), async () => money(12_100, 'USD'));
    expect(result.stillValid).toBe(false);
  });

  it('laat door wanneer er geen externe voorwaarde is', async () => {
    let called = false;
    const result = await revalidate(stub, ACTION, null, async () => {
      called = true;
      return null;
    });
    expect(result.stillValid).toBe(true);
    expect(called).toBe(false);
  });
});

describe('Openstaande posten opvragen', () => {
  it('weigert te kiezen bij twee posten met hetzelfde factuurnummer', async () => {
    const connector = new ExactOnlineConnector({
      division: 1,
      accessToken: async () => 't',
      baseUrl: 'https://start.exactonline.test',
      throttle: { acquire: async () => undefined, observe: () => undefined },
      http: {
        fetch: async () =>
          odata({
            results: [
              { Id: 'a', InvoiceNumber: 42, Amount: 100, CurrencyCode: 'EUR', InvoiceDate: '2026-01-01' },
              { Id: 'b', InvoiceNumber: 42, Amount: 100, CurrencyCode: 'EUR', InvoiceDate: '2026-01-01' },
            ],
          }),
        sleep: noSleep,
        retry: { maxAttempts: 1 },
      },
    });

    await expect(connector.findReceivableByInvoiceNumber('42')).rejects.toThrow(/raden/i);
  });

  it('onderscheidt "niet gevonden" van een fout', async () => {
    // Dat onderscheid is belangrijk: "niet gevonden" betekent dat hervalidatie
    // faalt, een fout betekent opnieuw proberen. Ze door elkaar halen boekt op
    // een verkeerd moment.
    const connector = new ExactOnlineConnector({
      division: 1,
      accessToken: async () => 't',
      baseUrl: 'https://start.exactonline.test',
      throttle: { acquire: async () => undefined, observe: () => undefined },
      http: { fetch: async () => odata({ results: [] }), sleep: noSleep, retry: { maxAttempts: 1 } },
    });

    await expect(connector.findReceivableByInvoiceNumber('42')).resolves.toBeUndefined();
    await expect(connector.findReceivableByInvoiceNumber('niet-numeriek')).rejects.toThrow(/numeriek/i);
  });
});
