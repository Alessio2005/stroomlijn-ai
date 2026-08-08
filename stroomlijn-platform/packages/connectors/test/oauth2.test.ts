import { describe, expect, it } from 'vitest';
import {
  EXACT_ONLINE_OAUTH,
  MONEYBIRD_OAUTH,
  buildAuthorizationUrl,
  getOAuth2Provider,
  parseOAuth2TokenResponse,
} from '../src/oauth2.js';

describe('buildAuthorizationUrl', () => {
  it('zet alle verplichte parameters voor Moneybird', () => {
    const url = new URL(
      buildAuthorizationUrl(MONEYBIRD_OAUTH, {
        clientId: 'client-abc',
        redirectUri: 'https://app.stroomlijn.ai/api/oauth/callback/moneybird',
        state: 'state-xyz',
      }),
    );

    expect(url.origin + url.pathname).toBe('https://moneybird.com/oauth/authorize');
    expect(url.searchParams.get('client_id')).toBe('client-abc');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('state')).toBe('state-xyz');
    expect(url.searchParams.get('scope')).toContain('sales_invoices');
  });

  it('voegt de provider-specifieke parameters van Exact toe', () => {
    const url = new URL(
      buildAuthorizationUrl(EXACT_ONLINE_OAUTH, {
        clientId: 'exact-client',
        redirectUri: 'https://app.stroomlijn.ai/api/oauth/callback/exactonline',
        state: 's',
      }),
    );

    expect(url.searchParams.get('force_login')).toBe('0');
    expect(url.searchParams.has('scope')).toBe(false);
  });

  it('kan een eigen scope-lijst meekrijgen', () => {
    const url = new URL(
      buildAuthorizationUrl(MONEYBIRD_OAUTH, {
        clientId: 'c',
        redirectUri: 'https://x.test/cb',
        state: 's',
        scopes: ['sales_invoices'],
      }),
    );
    expect(url.searchParams.get('scope')).toBe('sales_invoices');
  });
});

describe('parseOAuth2TokenResponse', () => {
  it('leest een volledige respons', () => {
    const token = parseOAuth2TokenResponse(EXACT_ONLINE_OAUTH, {
      access_token: 'at',
      refresh_token: 'rt',
      token_type: 'bearer',
      expires_in: 600,
      scope: 'read write',
    });

    expect(token).toEqual({
      accessToken: 'at',
      refreshToken: 'rt',
      tokenType: 'bearer',
      scope: ['read', 'write'],
      expiresInSeconds: 600,
    });
  });

  it('accepteert expires_in als string', () => {
    const token = parseOAuth2TokenResponse(EXACT_ONLINE_OAUTH, { access_token: 'at', expires_in: '600' });
    expect(token.expiresInSeconds).toBe(600);
  });

  it('valt terug op de provider-standaard wanneer expires_in ontbreekt', () => {
    expect(parseOAuth2TokenResponse(EXACT_ONLINE_OAUTH, { access_token: 'at' }).expiresInSeconds).toBe(600);
    expect(parseOAuth2TokenResponse(MONEYBIRD_OAUTH, { access_token: 'at' }).expiresInSeconds).toBeUndefined();
  });

  it('vertaalt een OAuth-fout naar een auth-fout', () => {
    expect(() =>
      parseOAuth2TokenResponse(MONEYBIRD_OAUTH, { error: 'invalid_grant', error_description: 'code verlopen' }),
    ).toThrowError(/invalid_grant/);
  });

  it('weigert een respons zonder access_token', () => {
    expect(() => parseOAuth2TokenResponse(MONEYBIRD_OAUTH, { token_type: 'bearer' })).toThrowError(
      /geen access_token/,
    );
  });
});

describe('getOAuth2Provider', () => {
  it('vindt geregistreerde providers', () => {
    expect(getOAuth2Provider('moneybird').label).toBe('Moneybird');
    expect(getOAuth2Provider('exactonline').rotatesRefreshToken).toBe(true);
  });

  it('faalt hard op een onbekende provider', () => {
    expect(() => getOAuth2Provider('bonanza')).toThrowError(/Onbekende OAuth2-provider/);
  });
});
