import { describe, expect, it } from 'vitest';
import { ConnectorError } from '../src/errors.js';
import { EBOEKHOUDEN_MUTATION_TYPES, EBoekhoudenConnector } from '../src/eboekhouden.js';
import { fetchSequence } from './helpers.js';

/**
 * e-Boekhouden.nl.
 *
 * Het eigenaardige aan deze API is de sessie: een API-token wordt eerst
 * ingewisseld voor een sessietoken. De meeste tests hier gaan daarover, want
 * dat is waar een koppeling in de praktijk op stukloopt — te vaak inloggen, of
 * na het verlopen niet opnieuw.
 */

const SESSION = { status: 200, json: { token: 'sessie-1', expiresIn: 3600 } };

function connector(specs: Parameters<typeof fetchSequence>[0], options: Record<string, unknown> = {}) {
  const recorder = fetchSequence(specs);
  return {
    recorder,
    client: new EBoekhoudenConnector({ accessToken: 'api-token', fetch: recorder.fetch, ...options }),
  };
}

describe('e-Boekhouden', () => {
  describe('Sessie', () => {
    it('wisselt het API-token in en stuurt het sessietoken kaal mee', async () => {
      const { recorder, client } = connector([SESSION, { status: 200, json: { items: [], count: 0 } }]);
      await client.listRelations();

      const login = recorder.requests[0];
      expect(login?.url).toBe('https://api.e-boekhouden.nl/v1/session');
      expect(JSON.parse(login?.body ?? '{}')).toEqual({ accessToken: 'api-token', source: 'Stroomlijn' });

      // De Quick Start schrijft een kaal token voor, zonder Bearer-prefix.
      expect(recorder.requests[1]?.headers['authorization']).toBe('sessie-1');
    });

    it('kan desgewenst met een Bearer-prefix werken', async () => {
      // De docs spreken zichzelf hierover tegen; dit is de omschakelaar.
      const { recorder, client } = connector([SESSION, { status: 200, json: { items: [], count: 0 } }], {
        authScheme: 'bearer',
      });
      await client.listRelations();
      expect(recorder.requests[1]?.headers['authorization']).toBe('Bearer sessie-1');
    });

    it('opent maar één sessie voor meerdere calls', async () => {
      const { recorder, client } = connector([
        SESSION,
        { status: 200, json: { items: [], count: 0 } },
        { status: 200, json: { items: [], count: 0 } },
      ]);
      await client.listRelations();
      await client.listLedgers();

      const sessies = recorder.requests.filter((request) => request.url.endsWith('/session'));
      expect(sessies).toHaveLength(1);
    });

    it('opent één sessie bij gelijktijdige calls', async () => {
      // e-Boekhouden kent een lockout op herhaalde logins; tien parallelle
      // calls mogen dus geen tien sessie-aanvragen worden.
      const { recorder, client } = connector([SESSION, { status: 200, json: { items: [], count: 0 } }]);
      await Promise.all([client.listRelations(), client.listRelations(), client.listRelations()]);

      expect(recorder.requests.filter((request) => request.url.endsWith('/session'))).toHaveLength(1);
    });

    it('opent een nieuwe sessie na een 401 en herhaalt het verzoek', async () => {
      const { recorder, client } = connector([
        SESSION,
        { status: 401, json: { type: 'security', code: 'SECURITY_010', title: 'Not authenticated', status: 401 } },
        { status: 200, json: { token: 'sessie-2', expiresIn: 3600 } },
        { status: 200, json: { items: [{ id: 5, name: 'Bakkerij Jansen' }], count: 1 } },
      ]);

      const page = await client.listRelations();
      expect(page.items[0]?.name).toBe('Bakkerij Jansen');
      expect(recorder.requests.filter((request) => request.url.endsWith('/session'))).toHaveLength(2);
      expect(recorder.requests.at(-1)?.headers['authorization']).toBe('sessie-2');
    });

    it('probeert een geweigerde login niet opnieuw', async () => {
      // Er zit een lockout op; blijven proberen maakt het alleen erger.
      const { recorder, client } = connector([
        { status: 400, json: { type: 'security', code: 'SECURITY_010', title: 'Login failed', lockoutMinutes: null } },
      ]);

      await expect(client.listRelations()).rejects.toThrow(/SECURITY_010/);
      expect(recorder.requests).toHaveLength(1);
    });

    it('weigert een source die langer is dan tien tekens', async () => {
      const { client } = connector([SESSION], { source: 'Stroomlijn AI' });
      await expect(client.listRelations()).rejects.toThrow(/10 tekens/);
    });
  });

  describe('Relaties', () => {
    it('leest de envelope met items en count', async () => {
      const { client } = connector([
        SESSION,
        { status: 200, json: { items: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }], count: 2 } },
      ]);
      const page = await client.listRelations();
      expect(page.count).toBe(2);
      expect(page.items.map((entry) => entry.id)).toEqual([1, 2]);
    });

    it('accepteert ook de PascalCase-vorm uit de spec-voorbeelden', async () => {
      const { client } = connector([SESSION, { status: 200, json: { Items: [{ id: 3, name: 'C' }], Count: 1 } }]);
      const page = await client.listRelations();
      expect(page.items[0]?.id).toBe(3);
    });

    it('maakt een relatie aan', async () => {
      const { recorder, client } = connector([SESSION, { status: 201, json: { id: 42, name: 'Bakkerij Jansen' } }]);
      const relation = await client.createRelation({ name: 'Bakkerij Jansen', emailAddress: 'jan@bakkerij.nl' });

      expect(relation.id).toBe(42);
      expect(JSON.parse(recorder.requests[1]?.body ?? '{}')).toMatchObject({ name: 'Bakkerij Jansen' });
    });

    it('weigert een KVK-nummer met letters erin', async () => {
      const { client } = connector([SESSION]);
      await expect(
        client.createRelation({ name: 'X', companyRegistrationNumber: 'NL123' }),
      ).rejects.toThrow(/alleen cijfers/);
    });
  });

  describe('Mutaties', () => {
    it('boekt een verkoopfactuur', async () => {
      const { recorder, client } = connector([SESSION, { status: 201, json: { id: 900 } }]);
      const result = await client.createMutation({
        type: EBOEKHOUDEN_MUTATION_TYPES.verkoopfactuurVerstuurd,
        date: '2026-08-08',
        ledgerId: 1300,
        invoiceNumber: 'F-2026-014',
        rows: [{ ledgerId: 8000, vatCode: 'HOOG_VERK_21', amount: 1000 }],
      });

      expect(result.id).toBe(900);
      expect(JSON.parse(recorder.requests[1]?.body ?? '{}')).toMatchObject({ type: '2', ledgerId: 1300 });
    });

    it('eist een factuurnummer per regel bij een factuurbetaling', async () => {
      // De API meldt dit wel, maar zonder te zeggen wélke regel het is.
      const { client } = connector([SESSION]);
      await expect(
        client.createMutation({
          type: EBOEKHOUDEN_MUTATION_TYPES.factuurbetalingOntvangen,
          date: '2026-08-08',
          ledgerId: 1000,
          rows: [{ ledgerId: 1300, vatCode: 'GEEN', amount: 100 }],
        }),
      ).rejects.toThrow(/Regel 1 mist invoiceNumber/);
    });

    it('weigert meer dan vijfhonderd regels', async () => {
      const { client } = connector([SESSION]);
      const rows = Array.from({ length: 501 }, () => ({ ledgerId: 8000, vatCode: 'GEEN', amount: 1 }));
      await expect(
        client.createMutation({ type: '7', date: '2026-08-08', ledgerId: 1300, rows }),
      ).rejects.toThrow(/500 regels/);
    });

    it('weigert een mutatie zonder regels', async () => {
      const { client } = connector([SESSION]);
      await expect(client.createMutation({ type: '7', date: '2026-08-08', ledgerId: 1300, rows: [] })).rejects.toThrow(
        ConnectorError,
      );
    });
  });

  it('kan tegen het Belgische domein praten', async () => {
    const { recorder, client } = connector([SESSION, { status: 200, json: { items: [], count: 0 } }], {
      baseUrl: 'https://api.e-boekhouden.be',
    });
    await client.listRelations();
    expect(recorder.requests[0]?.url).toContain('api.e-boekhouden.be');
  });
});
