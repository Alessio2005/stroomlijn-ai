import { describe, expect, it } from 'vitest';
import { ConfigError, isLoopbackAddress, loadConfig } from '../src/config.js';

/**
 * De opstartcontrole die een deployfout onmogelijk maakt.
 *
 * De aanleiding is geen theorie. `docker-compose.yml` laadde `apps/server/.env`
 * in — het ontwikkelbestand, waarin alles naar 127.0.0.1 wijst. Binnen een
 * compose-netwerk is dat adres de container zélf: niet de host, niet de
 * database-container. Het Control Plane zocht PostgreSQL dus in zijn eigen
 * container en meldde "connection refused" op een plek waar niemand iets
 * verwacht.
 *
 * Dit soort fout hoort niet gevonden te worden tijdens een deploy, maar
 * geweigerd te worden bij het opstarten, met de naam van de variabele erbij.
 */

const BASIS = {
  STROOMLIJN_MASTER_KEY: 'a'.repeat(64),
  STROOMLIJN_JWT_SECRET: 'j'.repeat(48),
  STROOMLIJN_INTERNAL_TOKEN: 'i'.repeat(48),
};

/** Een productieconfiguratie die klopt: alles wijst naar containernamen. */
function productie(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    ...BASIS,
    NODE_ENV: 'production',
    STROOMLIJN_DATABASE_URL: 'postgresql://stroomlijn:pw@postgres:5432/stroomlijn_control',
    STROOMLIJN_APP_DATABASE_URL: 'postgresql://stroomlijn_cp:pw@postgres:5432/stroomlijn_control',
    STROOMLIJN_PUBLIC_BASE_URL: 'https://app.stroomlijn.ai',
    STROOMLIJN_DASHBOARD_URL: 'https://app.stroomlijn.ai',
    STROOMLIJN_CORS_ORIGINS: 'https://app.stroomlijn.ai',
    ...overrides,
  };
}

describe('isLoopbackAddress', () => {
  it('herkent de gebruikelijke schrijfwijzen', () => {
    expect(isLoopbackAddress('postgresql://u:p@127.0.0.1:5432/db')).toBe(true);
    expect(isLoopbackAddress('postgresql://u:p@localhost:5432/db')).toBe(true);
    expect(isLoopbackAddress('http://localhost:3000')).toBe(true);
  });

  it('herkent het hele 127.0.0.0/8-blok en niet alleen 127.0.0.1', () => {
    // 127.0.0.1 hardcoderen zou 127.0.0.2 doorlaten, en dat is precies zo fout.
    expect(isLoopbackAddress('postgresql://u:p@127.0.0.2:5432/db')).toBe(true);
    expect(isLoopbackAddress('postgresql://u:p@127.1.2.3:5432/db')).toBe(true);
  });

  it('herkent IPv6-loopback', () => {
    expect(isLoopbackAddress('http://[::1]:4000')).toBe(true);
  });

  it('herkent .localhost, dat per RFC 6761 voor de eigen machine gereserveerd is', () => {
    expect(isLoopbackAddress('http://api.localhost:4000')).toBe(true);
  });

  it('laat echte adressen met rust', () => {
    expect(isLoopbackAddress('postgresql://u:p@postgres:5432/db')).toBe(false);
    expect(isLoopbackAddress('https://app.stroomlijn.ai')).toBe(false);
    // Een hostnaam die toevallig 'localhost' bevat is geen loopback.
    expect(isLoopbackAddress('https://localhost.example.com')).toBe(false);
    // 128.x is geen loopback, ook al lijkt het getal erop.
    expect(isLoopbackAddress('postgresql://u:p@128.0.0.1:5432/db')).toBe(false);
  });

  it('geeft geen oordeel over iets dat geen URL is', () => {
    expect(isLoopbackAddress('dit is geen url')).toBe(false);
  });
});

describe('Productie weigert een adres op de eigen machine', () => {
  it('start gewoon met containernamen', () => {
    const config = loadConfig(productie());
    expect(config.env).toBe('production');
    expect(config.databaseUrl).toContain('@postgres:');
  });

  it('weigert een database-URL op 127.0.0.1', () => {
    expect(() =>
      loadConfig(
        productie({ STROOMLIJN_DATABASE_URL: 'postgresql://stroomlijn:pw@127.0.0.1:5433/stroomlijn_control' }),
      ),
    ).toThrowError(ConfigError);
  });

  it('noemt de variabele bij naam in plaats van alleen te klagen', () => {
    // Een melding die niet zegt wélke variabele fout is, verplaatst het
    // zoekwerk in plaats van het weg te nemen.
    try {
      loadConfig(
        productie({ STROOMLIJN_APP_DATABASE_URL: 'postgresql://app:pw@localhost:5432/stroomlijn_control' }),
      );
      expect.unreachable('had moeten weigeren');
    } catch (error) {
      expect((error as Error).message).toContain('STROOMLIJN_APP_DATABASE_URL');
      expect((error as Error).message).toContain('.env.production.example');
    }
  });

  it('laat het wachtwoord niet in de foutmelding staan', () => {
    // De melding komt in containerlogs terecht, en die worden doorgestuurd.
    try {
      loadConfig(
        productie({
          STROOMLIJN_DATABASE_URL: 'postgresql://stroomlijn:zeergeheim123@127.0.0.1:5432/stroomlijn_control',
        }),
      );
      expect.unreachable('had moeten weigeren');
    } catch (error) {
      expect((error as Error).message).not.toContain('zeergeheim123');
      expect((error as Error).message).toContain('***');
    }
  });

  it('noemt ze allemaal in één keer', () => {
    // Eén voor één laten vinden betekent net zoveel mislukte deploys als er
    // fouten zijn.
    try {
      loadConfig(
        productie({
          STROOMLIJN_DATABASE_URL: 'postgresql://s:pw@127.0.0.1:5432/db',
          STROOMLIJN_APP_DATABASE_URL: 'postgresql://a:pw@127.0.0.1:5432/db',
          STROOMLIJN_PUBLIC_BASE_URL: 'http://localhost:4000',
        }),
      );
      expect.unreachable('had moeten weigeren');
    } catch (error) {
      const bericht = (error as Error).message;
      expect(bericht).toContain('STROOMLIJN_DATABASE_URL');
      expect(bericht).toContain('STROOMLIJN_APP_DATABASE_URL');
      expect(bericht).toContain('STROOMLIJN_PUBLIC_BASE_URL');
    }
  });

  it('weigert ook een publieke URL of CORS-origin op localhost', () => {
    // Die staan in e-mails en OAuth-redirects; wijzen ze naar localhost, dan
    // komt de klant bij zijn eigen machine uit.
    expect(() => loadConfig(productie({ STROOMLIJN_DASHBOARD_URL: 'http://localhost:3000' }))).toThrowError(
      /STROOMLIJN_DASHBOARD_URL/,
    );
    expect(() =>
      loadConfig(productie({ STROOMLIJN_CORS_ORIGINS: 'https://app.stroomlijn.ai,http://localhost:3000' })),
    ).toThrowError(/STROOMLIJN_CORS_ORIGINS/);
  });

  it('controleert ook de admin-URL, die alleen db:prepare gebruikt', () => {
    expect(() =>
      loadConfig(productie({ STROOMLIJN_ADMIN_DATABASE_URL: 'postgresql://postgres:pw@127.0.0.1:5432/postgres' })),
    ).toThrowError(/STROOMLIJN_ADMIN_DATABASE_URL/);
  });

  it('laat ontwikkeling en tests volledig met rust', () => {
    // Lokaal is 127.0.0.1 juist het goede antwoord. Zou deze controle daar ook
    // gelden, dan kon niemand het platform meer op zijn eigen machine draaien.
    const lokaal = {
      ...BASIS,
      NODE_ENV: 'development',
      STROOMLIJN_DATABASE_URL: 'postgresql://s:pw@127.0.0.1:5433/stroomlijn_control',
      STROOMLIJN_APP_DATABASE_URL: 'postgresql://a:pw@127.0.0.1:5433/stroomlijn_control',
      STROOMLIJN_PUBLIC_BASE_URL: 'http://127.0.0.1:4000',
      STROOMLIJN_CORS_ORIGINS: 'http://localhost:3000',
    };
    expect(() => loadConfig(lokaal)).not.toThrow();
    expect(() => loadConfig({ ...lokaal, NODE_ENV: 'test' })).not.toThrow();
  });
});
