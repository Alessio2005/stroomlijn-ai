import { describe, expect, it } from 'vitest';
import { SNELSTART_MAX_PAGE_SIZE, SnelStartConnector, readSnelStartError } from '../src/snelstart.js';
import { fetchSequence } from './helpers.js';

/**
 * SnelStart.
 *
 * De twee dingen die hier misgaan bij een eerste koppeling: de subscription key
 * vergeten (dan geeft de gateway een 401 die op een auth-fout lijkt) en de
 * paginering, want de respons is een kale array zonder totaal.
 */

const TOKEN = { status: 200, json: { access_token: 'tok-1', token_type: 'bearer', expires_in: 3599 } };

function connector(specs: Parameters<typeof fetchSequence>[0]) {
  const recorder = fetchSequence(specs);
  return {
    recorder,
    client: new SnelStartConnector({
      clientKey: 'koppelsleutel',
      subscriptionKey: 'abonnement-sleutel',
      fetch: recorder.fetch,
    }),
  };
}

describe('SnelStart', () => {
  describe('Token', () => {
    it('wisselt de koppelsleutel in met grant_type=clientkey', async () => {
      const { recorder, client } = connector([TOKEN, { status: 200, json: [] }]);
      await client.listRelations();

      const login = recorder.requests[0];
      expect(login?.url).toBe('https://auth.snelstart.nl/b2b/token');
      expect(login?.headers['content-type']).toBe('application/x-www-form-urlencoded');
      const body = new URLSearchParams(login?.body ?? '');
      // Geen authorization-code-flow: er is geen redirect en geen scope.
      expect(body.get('grant_type')).toBe('clientkey');
      expect(body.get('clientkey')).toBe('koppelsleutel');
      expect(body.get('scope')).toBeNull();
    });

    it('stuurt bij elke call zowel het token als de subscription key mee', async () => {
      const { recorder, client } = connector([TOKEN, { status: 200, json: [] }]);
      await client.listRelations();

      const call = recorder.requests[1];
      expect(call?.headers['authorization']).toBe('Bearer tok-1');
      // Zonder deze header geeft de Azure-gateway een 401 die eruitziet als
      // een auth-fout — dat kost bij een eerste koppeling een middag.
      expect(call?.headers['ocp-apim-subscription-key']).toBe('abonnement-sleutel');
    });

    it('hergebruikt het token', async () => {
      const { recorder, client } = connector([TOKEN, { status: 200, json: [] }, { status: 200, json: [] }]);
      await client.listRelations();
      await client.listRelations();
      expect(recorder.requests.filter((request) => request.url.includes('/b2b/token'))).toHaveLength(1);
    });

    it('haalt een nieuw token op na een 401 en herhaalt', async () => {
      const { recorder, client } = connector([
        TOKEN,
        { status: 401, json: { Message: 'verlopen' } },
        { status: 200, json: { access_token: 'tok-2', expires_in: 3599 } },
        { status: 200, json: [{ Id: 'a1', Naam: 'Bakkerij' }] },
      ]);

      const rows = await client.listRelations();
      expect(rows[0]?.naam).toBe('Bakkerij');
      expect(recorder.requests.at(-1)?.headers['authorization']).toBe('Bearer tok-2');
    });
  });

  describe('OData', () => {
    it('gebruikt $top en $skip en begrenst de paginagrootte', async () => {
      const { recorder, client } = connector([TOKEN, { status: 200, json: [] }]);
      // De API geeft nooit meer dan 500, ongeacht wat je vraagt.
      await client.listRelations({ top: 5000, skip: 500 });

      const url = new URL(recorder.requests[1]?.url ?? '');
      expect(url.searchParams.get('$top')).toBe(String(SNELSTART_MAX_PAGE_SIZE));
      expect(url.searchParams.get('$skip')).toBe('500');
    });

    it('ontsnapt aanhalingstekens in een filter', async () => {
      const { recorder, client } = connector([TOKEN, { status: 200, json: [] }]);
      await client.findRelationByEmail("jan'o@bakkerij.nl");

      const url = new URL(recorder.requests[1]?.url ?? '');
      // Enkele quotes verdubbelen; anders breekt een adres met apostrof de query.
      expect(url.searchParams.get('$filter')).toBe("Email eq 'jan''o@bakkerij.nl'");
    });

    it('bouwt een gewijzigd-sinds-filter voor incrementele sync', async () => {
      const { recorder, client } = connector([TOKEN, { status: 200, json: [] }]);
      await client.listRelationsChangedSince(new Date('2026-08-01T09:30:00.000Z'));

      const url = new URL(recorder.requests[1]?.url ?? '');
      expect(url.searchParams.get('$filter')).toBe("ModifiedOn gt datetime'2026-08-01T09:30:00'");
    });

    it('pagineert door tot een pagina niet vol is', async () => {
      // Er is geen totaal en geen nextPageLink; "de pagina was niet vol" is het
      // enige signaal dat je klaar bent.
      const vol = Array.from({ length: SNELSTART_MAX_PAGE_SIZE }, (_unused, index) => ({
        Id: `id-${index}`,
        Naam: 'X',
      }));
      const { recorder, client } = connector([
        TOKEN,
        { status: 200, json: vol },
        { status: 200, json: [{ Id: 'laatste', Naam: 'Y' }] },
      ]);

      const rows = await client.listLedgers().catch(() => []);
      // listLedgers gebruikt dezelfde pagineerlus; twee pagina's, dan stoppen.
      expect(recorder.requests.filter((request) => request.url.includes('/grootboeken'))).toHaveLength(2);
      expect(rows.length).toBeGreaterThan(0);
    });
  });

  describe('Relaties', () => {
    it('leest UpperCamelCase-velden', async () => {
      const { client } = connector([
        TOKEN,
        {
          status: 200,
          json: [
            {
              Id: '75b4fe7b-062b-4ae1-bad1-5c5e3866a2ae',
              Naam: 'Bakkerij Jansen',
              Relatiesoort: ['Klant'],
              Email: 'jan@bakkerij.nl',
              ModifiedOn: '2026-08-01T09:30:00',
            },
          ],
        },
      ]);

      const rows = await client.listRelations();
      expect(rows[0]).toMatchObject({
        id: '75b4fe7b-062b-4ae1-bad1-5c5e3866a2ae',
        naam: 'Bakkerij Jansen',
        relatiesoort: ['Klant'],
        email: 'jan@bakkerij.nl',
      });
    });

    it('eist een relatiesoort', async () => {
      const { client } = connector([TOKEN]);
      await expect(client.createRelation({ naam: 'X', relatiesoort: [] })).rejects.toThrow(/relatiesoort/);
    });

    it('maakt een relatie aan', async () => {
      const { recorder, client } = connector([TOKEN, { status: 201, json: { Id: 'nieuw', Naam: 'Bakkerij' } }]);
      const created = await client.createRelation({ naam: 'Bakkerij', relatiesoort: ['Klant'] });

      expect(created.id).toBe('nieuw');
      expect(JSON.parse(recorder.requests[1]?.body ?? '{}')).toMatchObject({
        Naam: 'Bakkerij',
        Relatiesoort: ['Klant'],
      });
    });
  });

  describe('Foutformaat', () => {
    // SnelStart gebruikt drie verschillende vormen, met wisselende casing; de
    // community-bibliotheek noemt dat zelf inconsistent.
    it('leest de array-vorm met errorCode', () => {
      expect(readSnelStartError([{ errorCode: 'REL-0001', message: 'Relatie bestaat niet' }])).toBe(
        'REL-0001: Relatie bestaat niet',
      );
    });

    it('leest de modelState-vorm', () => {
      expect(readSnelStartError({ modelState: { Naam: ['is verplicht', 'te lang'] } })).toBe(
        'Naam: is verplicht, te lang',
      );
    });

    it('leest beide casings van het message-veld', () => {
      expect(readSnelStartError({ Message: 'hoofdletter' })).toBe('hoofdletter');
      expect(readSnelStartError({ message: 'kleine letter' })).toBe('kleine letter');
    });

    it('valt terug op een begrijpelijke melding', () => {
      expect(readSnelStartError(null)).toBe('Onbekende fout van SnelStart');
    });
  });
});
