import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { totp } from '../src/security/totp.js';
import { DATABASE_AVAILABLE, createTestContext, type TestContext, type TestTenant } from './setup.js';

/**
 * De laag die tot nu toe ontbrak: wachtwoordherstel, e-mailverificatie,
 * uitnodigingen en tweefactorauthenticatie.
 *
 * Wat hier getoetst wordt is niet alleen "werkt de gelukkige route", maar de
 * eigenschappen waar de veiligheid aan hangt: geen enumeratie van adressen,
 * tokens die één keer werken, sessies die verdwijnen na een wachtwoordwissel,
 * en een tweede factor die niet te omzeilen is met het tussentoken.
 */

const suite = DATABASE_AVAILABLE ? describe : describe.skip;

/**
 * De code van het vólgende tijdvenster.
 *
 * De code waarmee 2FA is aangezet, is daarmee verbruikt: hij staat als
 * `totp_last_counter` in de database en wordt bij hergebruik geweigerd. In de
 * praktijk wacht een gebruiker de dertig seconden uit; in een test schuiven we
 * de klok op. Dat het verificatievenster één stap vooruit accepteert, is
 * dezelfde speling die klokverschil tussen telefoon en server opvangt.
 */
function nextCode(secret: string): string {
  return totp(secret, { now: Date.now() + 30_000 });
}

/** Haalt het token uit de link in de verzonden e-mail. */
function tokenFrom(body: string): string {
  const match = /token=([A-Za-z0-9_-]+)/.exec(body);
  expect(match, 'de e-mail bevat een link met een token').not.toBeNull();
  return decodeURIComponent((match as RegExpExecArray)[1] as string);
}

suite('Accounts: herstel, verificatie, uitnodigingen en 2FA', () => {
  let context: TestContext;
  /** Tenants die via `/api/auth/register` zijn ontstaan; zie hieronder. */
  const registeredTenants: string[] = [];

  beforeAll(async () => {
    context = await createTestContext();
  });

  afterAll(async () => {
    for (const tenantId of registeredTenants) {
      await context.database.withSystem((tx) => tx.execute('DELETE FROM tenants WHERE id = $1', [tenantId]));
    }
    await context.close();
  });

  async function freshTenant(): Promise<{ tenant: TestTenant; token: string }> {
    const tenant = await context.createTenant();
    const token = await context.login(tenant);
    context.mailer.clear();
    return { tenant, token };
  }

  /* ====================================================================== */

  describe('Wachtwoord vergeten', () => {
    it('stuurt een herstellink en wisselt hem één keer in', async () => {
      const { tenant } = await freshTenant();

      const forgot = await context.app.inject({
        method: 'POST',
        url: '/api/auth/password/forgot',
        payload: { email: tenant.email },
      });
      expect(forgot.statusCode).toBe(202);

      const message = context.mailer.lastTo(tenant.email);
      expect(message?.subject).toContain('wachtwoord');
      const resetToken = tokenFrom(message?.textBody ?? '');

      const nieuw = `Nieuw-wachtwoord-${Date.now()}`;
      const reset = await context.app.inject({
        method: 'POST',
        url: '/api/auth/password/reset',
        payload: { token: resetToken, password: nieuw },
      });
      expect(reset.statusCode).toBe(200);

      // Inloggen met het nieuwe wachtwoord werkt, met het oude niet meer.
      const opnieuw = await context.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: tenant.email, password: nieuw },
      });
      expect(opnieuw.statusCode).toBe(200);

      const oud = await context.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: tenant.email, password: tenant.password },
      });
      expect(oud.statusCode).toBe(401);

      // Dezelfde link een tweede keer gebruiken kan niet.
      const nogmaals = await context.app.inject({
        method: 'POST',
        url: '/api/auth/password/reset',
        payload: { token: resetToken, password: `Anders-nog-eens-${Date.now()}` },
      });
      expect(nogmaals.statusCode).toBe(400);
    });

    it('verraadt niet of een e-mailadres bestaat', async () => {
      const { tenant } = await freshTenant();

      const bestaand = await context.app.inject({
        method: 'POST',
        url: '/api/auth/password/forgot',
        payload: { email: tenant.email },
      });
      const onbekend = await context.app.inject({
        method: 'POST',
        url: '/api/auth/password/forgot',
        payload: { email: `niemand-${Date.now()}@voorbeeld.nl` },
      });

      expect(onbekend.statusCode).toBe(bestaand.statusCode);
      expect(onbekend.body).toBe(bestaand.body);
      // En er is natuurlijk geen mail de deur uit gegaan naar het onbekende adres.
      expect(context.mailer.sent.filter((entry) => entry.to.startsWith('niemand-'))).toEqual([]);
    });

    it('beëindigt alle openstaande sessies bij een wachtwoordwissel', async () => {
      const { tenant, token } = await freshTenant();

      // De bestaande sessie werkt nu nog.
      const voor = await context.app.inject({
        method: 'GET',
        url: '/api/auth/me',
        headers: { authorization: `Bearer ${token}` },
      });
      expect(voor.statusCode).toBe(200);

      await context.app.inject({ method: 'POST', url: '/api/auth/password/forgot', payload: { email: tenant.email } });
      const resetToken = tokenFrom(context.mailer.lastTo(tenant.email)?.textBody ?? '');
      await context.app.inject({
        method: 'POST',
        url: '/api/auth/password/reset',
        payload: { token: resetToken, password: `Weer-iets-anders-${Date.now()}` },
      });

      const sessies = await context.database.withTenant(tenant.id, (tx) =>
        tx.query<{ id: string }>('SELECT id FROM sessions WHERE user_id = $1 AND revoked_at IS NULL', [tenant.userId]),
      );
      expect(sessies).toEqual([]);

      // En de gebruiker krijgt een melding, want misschien was hij het niet.
      expect(context.mailer.lastTo(tenant.email)?.subject).toContain('wachtwoord is gewijzigd');
    });
  });

  /* ====================================================================== */

  describe('E-mailverificatie', () => {
    it('bevestigt het adres via de link uit de registratiemail', async () => {
      const suffix = `${Date.now()}`;
      const registratie = await context.app.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: {
          companyName: `Testbedrijf ${suffix}`,
          email: `eigenaar-${suffix}@test.stroomlijn.local`,
          password: `Registratie-wachtwoord-${suffix}`,
        },
      });
      expect(registratie.statusCode).toBe(201);
      const { accessToken, tenant } = JSON.parse(registratie.body) as {
        accessToken: string;
        tenant: { id: string };
      };
      // Registreren maakt een échte tenant aan, buiten `createTenant` om, dus
      // buiten de opruiming van de testopstelling. Zelf weghalen: achterblijvers
      // stapelen zich op in de ontwikkeldatabase en blokkeren later de
      // sleutelrotatie, die immers élke doos van élke tenant langsloopt.
      registeredTenants.push(tenant.id);

      const mail = context.mailer.lastTo(`eigenaar-${suffix}@test.stroomlijn.local`);
      expect(mail?.subject).toContain('Bevestig');

      const voor = await context.app.inject({
        method: 'GET',
        url: '/api/auth/security',
        headers: { authorization: `Bearer ${accessToken}` },
      });
      expect(JSON.parse(voor.body)).toMatchObject({ emailVerified: false });

      const bevestig = await context.app.inject({
        method: 'POST',
        url: '/api/auth/email/verify',
        payload: { token: tokenFrom(mail?.textBody ?? '') },
      });
      expect(bevestig.statusCode).toBe(200);

      const na = await context.app.inject({
        method: 'GET',
        url: '/api/auth/security',
        headers: { authorization: `Bearer ${accessToken}` },
      });
      expect(JSON.parse(na.body)).toMatchObject({ emailVerified: true });
    });

    it('weigert een verzonnen bevestigingslink', async () => {
      const response = await context.app.inject({
        method: 'POST',
        url: '/api/auth/email/verify',
        payload: { token: 'dit-token-bestaat-niet' },
      });
      expect(response.statusCode).toBe(400);
    });
  });

  /* ====================================================================== */

  describe('Collega uitnodigen', () => {
    it('nodigt uit, laat de collega zelf een wachtwoord kiezen en geeft hem de juiste rol', async () => {
      const { tenant, token } = await freshTenant();
      const collega = `collega-${Date.now()}@test.stroomlijn.local`;

      const uitnodiging = await context.app.inject({
        method: 'POST',
        url: '/api/auth/invitations',
        headers: { authorization: `Bearer ${token}` },
        payload: { email: collega, role: 'member' },
      });
      expect(uitnodiging.statusCode).toBe(201);
      expect(JSON.parse(uitnodiging.body)).toMatchObject({ delivery: 'sent' });

      const mail = context.mailer.lastTo(collega);
      expect(mail?.subject).toContain('nodigt je uit');
      const inviteToken = tokenFrom(mail?.textBody ?? '');

      // De uitgenodigde ziet vooraf waar hij aan begint.
      const lookup = await context.app.inject({
        method: 'GET',
        url: `/api/auth/invitations/lookup?token=${encodeURIComponent(inviteToken)}`,
      });
      expect(JSON.parse(lookup.body)).toMatchObject({ email: collega, role: 'member' });

      const eigenWachtwoord = `Collega-wachtwoord-${Date.now()}`;
      const accept = await context.app.inject({
        method: 'POST',
        url: '/api/auth/invitations/accept',
        payload: { token: inviteToken, password: eigenWachtwoord, displayName: 'Nieuwe Collega' },
      });
      expect(accept.statusCode).toBe(201);

      const inloggen = await context.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: collega, password: eigenWachtwoord },
      });
      expect(inloggen.statusCode).toBe(200);
      const sessie = JSON.parse(inloggen.body) as { user: { role: string }; tenant: { id: string } };
      expect(sessie.user.role).toBe('member');
      // En hij zit in de omgeving van degene die hem uitnodigde.
      expect(sessie.tenant.id).toBe(tenant.id);

      // Tweemaal accepteren kan niet.
      const nogmaals = await context.app.inject({
        method: 'POST',
        url: '/api/auth/invitations/accept',
        payload: { token: inviteToken, password: `Weer-een-ander-${Date.now()}` },
      });
      expect(nogmaals.statusCode).toBe(409);
    });

    it('weigert een adres dat al bij een account hoort', async () => {
      const { tenant, token } = await freshTenant();
      const response = await context.app.inject({
        method: 'POST',
        url: '/api/auth/invitations',
        headers: { authorization: `Bearer ${token}` },
        payload: { email: tenant.email, role: 'member' },
      });
      expect(response.statusCode).toBe(409);
    });

    it('laat een ingetrokken uitnodiging niet meer accepteren', async () => {
      const { token } = await freshTenant();
      const collega = `ingetrokken-${Date.now()}@test.stroomlijn.local`;

      const uitnodiging = await context.app.inject({
        method: 'POST',
        url: '/api/auth/invitations',
        headers: { authorization: `Bearer ${token}` },
        payload: { email: collega, role: 'viewer' },
      });
      const { id } = JSON.parse(uitnodiging.body) as { id: string };
      const inviteToken = tokenFrom(context.mailer.lastTo(collega)?.textBody ?? '');

      const intrekken = await context.app.inject({
        method: 'DELETE',
        url: `/api/auth/invitations/${id}`,
        headers: { authorization: `Bearer ${token}` },
      });
      expect(intrekken.statusCode).toBe(204);

      const accept = await context.app.inject({
        method: 'POST',
        url: '/api/auth/invitations/accept',
        payload: { token: inviteToken, password: `Mag-niet-meer-${Date.now()}` },
      });
      expect(accept.statusCode).toBe(400);
    });

    it('toont de uitnodigingen van een andere omgeving niet', async () => {
      const eerste = await freshTenant();
      await context.app.inject({
        method: 'POST',
        url: '/api/auth/invitations',
        headers: { authorization: `Bearer ${eerste.token}` },
        payload: { email: `geheim-${Date.now()}@test.stroomlijn.local`, role: 'member' },
      });

      const tweede = await freshTenant();
      const lijst = await context.app.inject({
        method: 'GET',
        url: '/api/auth/invitations',
        headers: { authorization: `Bearer ${tweede.token}` },
      });
      expect(JSON.parse(lijst.body)).toEqual([]);
    });
  });

  /* ====================================================================== */

  describe('Tweefactorauthenticatie', () => {
    async function enableTotp(token: string): Promise<{ secret: string; recoveryCodes: readonly string[] }> {
      const setup = await context.app.inject({
        method: 'POST',
        url: '/api/auth/totp/setup',
        headers: { authorization: `Bearer ${token}` },
      });
      expect(setup.statusCode).toBe(200);
      const { secret, otpauthUri } = JSON.parse(setup.body) as { secret: string; otpauthUri: string };
      expect(otpauthUri).toContain('otpauth://totp/');

      const activate = await context.app.inject({
        method: 'POST',
        url: '/api/auth/totp/activate',
        headers: { authorization: `Bearer ${token}` },
        payload: { code: totp(secret) },
      });
      expect(activate.statusCode).toBe(200);
      const { recoveryCodes } = JSON.parse(activate.body) as { recoveryCodes: readonly string[] };
      expect(recoveryCodes).toHaveLength(10);
      return { secret, recoveryCodes };
    }

    it('vraagt na het wachtwoord om een code en laat pas dán binnen', async () => {
      const { tenant, token } = await freshTenant();
      const { secret } = await enableTotp(token);

      const eersteStap = await context.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: tenant.email, password: tenant.password },
      });
      expect(eersteStap.statusCode).toBe(200);
      const stap = JSON.parse(eersteStap.body) as { mfaRequired: boolean; mfaToken: string; accessToken?: string };
      expect(stap.mfaRequired).toBe(true);
      // Cruciaal: er komt hier géén bruikbaar access-token mee.
      expect(stap.accessToken).toBeUndefined();

      // En het tussentoken werkt nergens anders, want het heeft een eigen publiek.
      const misbruik = await context.app.inject({
        method: 'GET',
        url: '/api/auth/me',
        headers: { authorization: `Bearer ${stap.mfaToken}` },
      });
      expect(misbruik.statusCode).toBe(401);

      const tweedeStap = await context.app.inject({
        method: 'POST',
        url: '/api/auth/login/totp',
        payload: { mfaToken: stap.mfaToken, code: nextCode(secret) },
      });
      expect(tweedeStap.statusCode).toBe(200);
      const sessie = JSON.parse(tweedeStap.body) as { accessToken: string; usedRecoveryCode: boolean };
      expect(sessie.usedRecoveryCode).toBe(false);

      const werkt = await context.app.inject({
        method: 'GET',
        url: '/api/auth/me',
        headers: { authorization: `Bearer ${sessie.accessToken}` },
      });
      expect(werkt.statusCode).toBe(200);
    });

    it('weigert een verkeerde code', async () => {
      const { tenant, token } = await freshTenant();
      await enableTotp(token);

      const eerste = await context.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: tenant.email, password: tenant.password },
      });
      const { mfaToken } = JSON.parse(eerste.body) as { mfaToken: string };

      const fout = await context.app.inject({
        method: 'POST',
        url: '/api/auth/login/totp',
        payload: { mfaToken, code: '000000' },
      });
      expect(fout.statusCode).toBe(401);
    });

    it('laat een herstelcode precies één keer werken', async () => {
      const { tenant, token } = await freshTenant();
      const { recoveryCodes } = await enableTotp(token);
      const code = recoveryCodes[0] as string;

      const start = async (): Promise<string> => {
        const response = await context.app.inject({
          method: 'POST',
          url: '/api/auth/login',
          payload: { email: tenant.email, password: tenant.password },
        });
        return (JSON.parse(response.body) as { mfaToken: string }).mfaToken;
      };

      const eerste = await context.app.inject({
        method: 'POST',
        url: '/api/auth/login/totp',
        payload: { mfaToken: await start(), code },
      });
      expect(eerste.statusCode).toBe(200);
      expect(JSON.parse(eerste.body)).toMatchObject({ usedRecoveryCode: true });

      const tweede = await context.app.inject({
        method: 'POST',
        url: '/api/auth/login/totp',
        payload: { mfaToken: await start(), code },
      });
      expect(tweede.statusCode).toBe(401);
    });

    it('bewaart het geheim versleuteld, niet leesbaar', async () => {
      const { tenant, token } = await freshTenant();
      const { secret } = await enableTotp(token);

      const row = await context.database.withTenant(tenant.id, (tx) =>
        tx.queryOne<{ totp_secret_box: string }>('SELECT totp_secret_box FROM users WHERE id = $1', [tenant.userId]),
      );
      expect(row?.totp_secret_box).toBeDefined();
      expect(row?.totp_secret_box).not.toContain(secret);
      // iv.tag.ciphertext — de vorm van de kluis.
      expect((row?.totp_secret_box ?? '').split('.')).toHaveLength(3);
    });

    it('vraagt om wachtwoord én code voordat 2FA er weer af mag', async () => {
      const { tenant, token } = await freshTenant();
      const { secret } = await enableTotp(token);

      const zonderCode = await context.app.inject({
        method: 'DELETE',
        url: '/api/auth/totp',
        headers: { authorization: `Bearer ${token}` },
        payload: { password: tenant.password, code: '000000' },
      });
      expect(zonderCode.statusCode).toBe(400);

      const verkeerdWachtwoord = await context.app.inject({
        method: 'DELETE',
        url: '/api/auth/totp',
        headers: { authorization: `Bearer ${token}` },
        payload: { password: 'dit-is-het-niet', code: nextCode(secret) },
      });
      expect(verkeerdWachtwoord.statusCode).toBe(401);

      const goed = await context.app.inject({
        method: 'DELETE',
        url: '/api/auth/totp',
        headers: { authorization: `Bearer ${token}` },
        payload: { password: tenant.password, code: nextCode(secret) },
      });
      expect(goed.statusCode).toBe(200);

      // Daarna is inloggen weer één stap.
      const inloggen = await context.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: tenant.email, password: tenant.password },
      });
      expect(JSON.parse(inloggen.body)).toHaveProperty('accessToken');
    });
  });
});
