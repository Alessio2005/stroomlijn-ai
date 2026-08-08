import { describe, expect, it } from 'vitest';
import { KvkConnector, normalizeKvkNumber } from '../src/kvk.js';
import { ViesConnector, isPlausibleDutchVatNumber, parseVatNumber } from '../src/vies.js';
import { fetchSequence, recordingSleep } from './helpers.js';

describe('normalizeKvkNumber', () => {
  it('vult oudere nummers links aan tot acht cijfers', () => {
    expect(normalizeKvkNumber('123456')).toBe('00123456');
  });

  it('haalt opmaak weg', () => {
    expect(normalizeKvkNumber('6837 1091')).toBe('68371091');
  });

  it('weigert te lange of lege invoer', () => {
    expect(normalizeKvkNumber('123456789')).toBeUndefined();
    expect(normalizeKvkNumber('abc')).toBeUndefined();
  });
});

describe('KvkConnector', () => {
  function connector(specs: Parameters<typeof fetchSequence>[0]) {
    const recorder = fetchSequence(specs);
    const { sleep } = recordingSleep();
    const client = new KvkConnector({ apiKey: 'test-key', http: { fetch: recorder.fetch, sleep } });
    return { client, recorder };
  }

  it('stuurt de apikey-header mee en bouwt de zoek-query', async () => {
    const { client, recorder } = connector([{ status: 200, json: { totaal: 0, pagina: 1, resultaten: [] } }]);

    await client.zoeken({ naam: 'Bakkerij De Vries', type: 'hoofdvestiging' });

    expect(recorder.requests[0]?.headers['apikey']).toBe('test-key');
    const url = new URL(recorder.requests[0]?.url ?? '');
    expect(url.pathname).toBe('/api/v2/zoeken');
    expect(url.searchParams.get('naam')).toBe('Bakkerij De Vries');
    expect(url.searchParams.get('type')).toBe('hoofdvestiging');
  });

  /**
   * KVK meldt "niets gevonden" met een 404 en een `fout`-body. Zonder deze
   * afhandeling struikelt elke intake-workflow over een bedrijfsnaam die
   * toevallig niet in het register staat.
   */
  it('behandelt 404 bij zoeken als "geen resultaten", niet als fout', async () => {
    const { client } = connector([
      {
        status: 404,
        json: {
          fout: [
            { code: 'IPD5200', omschrijving: 'Er zijn geen gegevens gevonden die voldoen aan de opgegeven zoekparameters.' },
          ],
        },
      },
    ]);

    await expect(client.zoeken({ naam: 'Bestaat Niet BV' })).resolves.toEqual({
      totaal: 0,
      pagina: 1,
      resultaten: [],
    });
  });

  it('laat een echte fout van KVK wél doorkomen', async () => {
    const { client } = connector([{ status: 401, json: { fout: [{ code: 'IPD0001' }] } }]);
    await expect(client.zoeken({ naam: 'Bakkerij' })).rejects.toMatchObject({ name: 'ConnectorError', kind: 'auth' });
  });

  it('leest zoekresultaten', async () => {
    const { client } = connector([
      {
        status: 200,
        json: {
          pagina: 1,
          totaal: 1,
          resultaten: [
            {
              kvkNummer: '68371091',
              vestigingsnummer: '000037019996',
              naam: 'Bakkerij De Vries B.V.',
              type: 'hoofdvestiging',
              straatnaam: 'Dorpsstraat',
              plaats: 'Utrecht',
            },
          ],
        },
      },
    ]);

    const result = await client.zoeken({ kvkNummer: '68371091' });

    expect(result.totaal).toBe(1);
    expect(result.resultaten[0]?.naam).toBe('Bakkerij De Vries B.V.');
    expect(result.resultaten[0]?.plaats).toBe('Utrecht');
  });

  it('leest een basisprofiel inclusief handelsnamen en SBI-codes', async () => {
    const { client } = connector([
      {
        status: 200,
        json: {
          kvkNummer: '68371091',
          naam: 'Bakkerij De Vries B.V.',
          statutaireNaam: 'De Vries Holding B.V.',
          indNonMailing: true,
          totaalWerkzamePersonen: 12,
          handelsnamen: [{ naam: 'Bakkerij De Vries', volgorde: 0 }, { naam: 'De Vries Brood', volgorde: 1 }],
          materieleRegistratie: { datumAanvang: '20140101' },
          sbiActiviteiten: [
            { sbiCode: '1071', sbiOmschrijving: 'Broodfabrieken', indHoofdactiviteit: true },
            { sbiCode: '4724', sbiOmschrijving: 'Winkels in brood', indHoofdactiviteit: false },
          ],
        },
      },
    ]);

    const profiel = await client.basisprofiel('68371091');

    expect(profiel.handelsnamen).toEqual(['Bakkerij De Vries', 'De Vries Brood']);
    expect(profiel.formeleRegistratiedatum).toBe('20140101');
    expect(profiel.sbiActiviteiten[0]?.hoofdactiviteit).toBe(true);
    expect(profiel.totaalWerkzamePersonen).toBe(12);
  });

  it('meldt duidelijk wanneer een verplicht veld ontbreekt', async () => {
    const { client } = connector([{ status: 200, json: { naam: 'Zonder nummer' } }]);
    await expect(client.basisprofiel('68371091')).rejects.toThrowError(/kvkNummer.*string/);
  });
});

describe('parseVatNumber', () => {
  it('splitst een Nederlands btw-nummer', () => {
    expect(parseVatNumber('NL123456789B01')).toEqual({ countryCode: 'NL', number: '123456789B01' });
  });

  it('negeert spaties en punten', () => {
    expect(parseVatNumber('nl 1234.56789.b01')).toEqual({ countryCode: 'NL', number: '123456789B01' });
  });

  it('vertaalt GR naar EL zoals VIES dat kent', () => {
    expect(parseVatNumber('GR123456789')?.countryCode).toBe('EL');
  });

  it('weigert een niet-EU landcode', () => {
    expect(parseVatNumber('US123456789')).toBeUndefined();
  });

  it('herkent het Nederlandse formaat', () => {
    expect(isPlausibleDutchVatNumber('NL123456789B01')).toBe(true);
    expect(isPlausibleDutchVatNumber('NL123456789')).toBe(false);
    expect(isPlausibleDutchVatNumber('BE0123456789')).toBe(false);
  });
});

describe('ViesConnector', () => {
  function connector(specs: Parameters<typeof fetchSequence>[0]) {
    const recorder = fetchSequence(specs);
    const { sleep } = recordingSleep();
    const client = new ViesConnector({ http: { fetch: recorder.fetch, sleep } });
    return { client, recorder };
  }

  it('controleert een geldig nummer en bewaart het bewijsnummer', async () => {
    const { client, recorder } = connector([
      {
        status: 200,
        json: {
          countryCode: 'NL',
          vatNumber: '123456789B01',
          requestDate: '2026-08-05+02:00',
          valid: true,
          name: 'BAKKERIJ DE VRIES B.V.',
          address: 'DORPSSTRAAT 1\n3511AA UTRECHT',
          requestIdentifier: 'WAPIAAAAX123456',
        },
      },
    ]);

    const result = await client.check('NL 1234.56789.B01');

    expect(recorder.requests[0]?.url).toContain('/ms/NL/vat/123456789B01');
    expect(result.valid).toBe(true);
    expect(result.name).toBe('BAKKERIJ DE VRIES B.V.');
    expect(result.address).toBe('DORPSSTRAAT 1, 3511AA UTRECHT');
    expect(result.requestIdentifier).toBe('WAPIAAAAX123456');
  });

  it('meldt een ongeldig nummer zonder te falen', async () => {
    const { client } = connector([
      { status: 200, json: { countryCode: 'NL', vatNumber: '000000000B01', valid: false, name: '---', address: '---' } },
    ]);

    const result = await client.check('NL000000000B01');

    expect(result.valid).toBe(false);
    expect(result.name).toBeUndefined();
    expect(result.address).toBeUndefined();
  });

  it('behandelt MS_UNAVAILABLE als "onbekend", niet als "ongeldig"', async () => {
    const { client } = connector([{ status: 200, json: { userError: 'MS_UNAVAILABLE', valid: false } }]);

    await expect(client.check('NL123456789B01')).rejects.toMatchObject({
      name: 'ConnectorError',
      retryable: true,
    });
  });

  it('weigert invoer die geen EU-btw-nummer kan zijn vóór het request', async () => {
    const { client, recorder } = connector([{ status: 200, json: {} }]);

    await expect(client.check('12345')).rejects.toThrowError(/geen herkenbaar Europees btw-nummer/);
    expect(recorder.requests).toHaveLength(0);
  });

  /**
   * `check-status` levert náást de landenlijst een los vlaggetje `vow` over de
   * webdienst. Dat is een object, geen lijst; wie daarop terugvalt krijgt een
   * parseerfout in plaats van beschikbaarheid.
   */
  it('leest de beschikbaarheid per lidstaat uit "countries", niet uit "vow"', async () => {
    const { client } = connector([
      {
        status: 200,
        json: {
          vow: { available: true },
          countries: [
            { countryCode: 'NL', availability: 'Available' },
            { countryCode: 'DE', availability: 'Unavailable' },
            { countryCode: 'BE' },
          ],
        },
      },
    ]);

    const states = await client.status();

    expect(states).toHaveLength(3);
    expect(states[0]).toEqual({ countryCode: 'NL', availability: 'Available' });
    expect(states[1]?.availability).toBe('Unavailable');
    expect(states[2]?.availability).toBe('Unknown');
  });

  it('geeft een lege lijst wanneer VIES geen landen meldt', async () => {
    const { client } = connector([{ status: 200, json: { vow: { available: false } } }]);
    await expect(client.status()).resolves.toEqual([]);
  });
});
