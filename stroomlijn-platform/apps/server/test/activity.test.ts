import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DATABASE_AVAILABLE, createTestContext, type TestContext, type TestTenant } from './setup.js';

/**
 * Het logboek en de instellingen van de omgeving.
 *
 * Het auditlogboek werd al vanaf het begin geschreven, maar er was geen scherm
 * en dus ook geen test die aantoonde dat je er iets zinnigs uit kunt halen.
 * Twee dingen moeten kloppen: er staat bij wíe iets deed (niet alleen een
 * uuid), en het logboek van de ene klant is voor de andere onzichtbaar.
 */

const suite = DATABASE_AVAILABLE ? describe : describe.skip;

interface AuditPage {
  actions: string[];
  entries: {
    action: string;
    actorEmail: string | null;
    actorType: string;
    subject: string | null;
    metadata: Record<string, unknown>;
    createdAt: string;
  }[];
}

suite('Activiteit en instellingen', () => {
  let context: TestContext;
  let tenant: TestTenant;
  let token: string;

  beforeAll(async () => {
    context = await createTestContext();
    tenant = await context.createTenant();
    token = await context.login(tenant);
  });

  afterAll(async () => {
    await context.close();
  });

  async function audit(query = '', withToken = token): Promise<AuditPage> {
    const response = await context.app.inject({
      method: 'GET',
      url: `/api/audit${query}`,
      headers: { authorization: `Bearer ${withToken}` },
    });
    expect(response.statusCode).toBe(200);
    return JSON.parse(response.body) as AuditPage;
  }

  describe('Naam van de omgeving', () => {
    it('wijzigt de naam en laat het kenmerk ongemoeid', async () => {
      const response = await context.app.inject({
        method: 'PATCH',
        url: '/api/auth/tenant',
        headers: { authorization: `Bearer ${token}` },
        payload: { name: 'Bakkerij De Vroege Vogel' },
      });
      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body) as { name: string; slug: string };
      expect(body.name).toBe('Bakkerij De Vroege Vogel');
      // De slug zit in adressen die klanten al hebben; die mag niet meebewegen.
      expect(body.slug).toBe(tenant.slug);
    });

    it('legt de naamswijziging vast in het logboek, met de gebruiker erbij', async () => {
      const page = await audit('?action=tenant.rename');
      expect(page.entries).toHaveLength(1);
      expect(page.entries[0]?.actorEmail).toBe(tenant.email);
      expect(page.entries[0]?.metadata['name']).toBe('Bakkerij De Vroege Vogel');
    });

    it('laat een viewer de naam niet wijzigen', async () => {
      const email = `kijker-${Math.random().toString(36).slice(2, 8)}@test.stroomlijn.local`;
      const password = 'Zeer-Lang-Wachtwoord-2026';
      await context.app.inject({
        method: 'POST',
        url: '/api/auth/users',
        headers: { authorization: `Bearer ${token}` },
        payload: { email, password, role: 'viewer' },
      });
      const session = await context.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email, password },
      });
      const viewerToken = (JSON.parse(session.body) as { accessToken: string }).accessToken;

      const response = await context.app.inject({
        method: 'PATCH',
        url: '/api/auth/tenant',
        headers: { authorization: `Bearer ${viewerToken}` },
        payload: { name: 'Overgenomen BV' },
      });
      expect(response.statusCode).toBe(403);
    });
  });

  describe('Logboek', () => {
    it('geeft de soorten handelingen mee die er echt in staan', async () => {
      const page = await audit();
      expect(page.actions).toContain('tenant.rename');
      expect(page.actions).toContain('user.create');
      // Geen vaste lijst uit het dashboard: alleen wat er daadwerkelijk is.
      expect(page.actions).not.toContain('workflow.create');
    });

    it('filtert op tijdvak', async () => {
      const straksNiets = await audit(`?since=${encodeURIComponent(new Date(Date.now() + 60_000).toISOString())}`);
      expect(straksNiets.entries).toHaveLength(0);

      const alles = await audit(`?since=${encodeURIComponent(new Date(Date.now() - 3_600_000).toISOString())}`);
      expect(alles.entries.length).toBeGreaterThan(0);
    });

    it('weigert een onleesbare datum in plaats van hem stilzwijgend te negeren', async () => {
      const response = await context.app.inject({
        method: 'GET',
        url: '/api/audit?since=vorige-week',
        headers: { authorization: `Bearer ${token}` },
      });
      expect(response.statusCode).toBe(400);
    });

    it('toont het logboek van de ene klant niet aan de andere', async () => {
      const other = await context.createTenant();
      const otherToken = await context.login(other);
      const page = await audit('', otherToken);
      expect(page.entries.some((entry) => entry.action === 'tenant.rename')).toBe(false);
    });
  });
});
