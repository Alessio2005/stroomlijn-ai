import { describe, expect, it } from 'vitest';
import {
  EXACT_ONLINE_OAUTH,
  MONEYBIRD_OAUTH,
  SHOPIFY_OAUTH,
  type OAuth2ProviderDefinition,
} from '@stroomlijn/connectors';
import { needsRefresh } from '../src/oauth/manager.js';
import type { OAuthConnectionRow } from '../src/repositories/secrets.js';

/**
 * Wanneer mag een token ververst worden — en wanneer weigert de leverancier dat?
 *
 * ============================================================================
 * WAAROM DIT EEN EIGEN BESTAND IS
 * ============================================================================
 *
 * Omdat dit geen implementatiedetail is maar een **feit van de leverancier**, en
 * feiten van leveranciers zijn precies wat er in dit project al twee keer mis is
 * gegaan (de Shopify-API-versie, Mollie's vier decimalen).
 *
 * Exact Online's knowledge base, "Step 3. Get/use access tokens":
 *
 *   *"You can only request a new access token 9 minutes and 30 seconds after you
 *   received it. If you request an access token before the 9 minutes and 30
 *   seconds have passed, your call will be rejected with response code 401 and
 *   reason Access Token not expired."*
 *
 * Een Exact-token leeft 600 seconden. Er is dus een venster van dertig seconden
 * — van 570 tot 600 — waarin verversen zowel toegestaan als nodig is. Daarbuiten
 * levert het een 401 op, en een mislukte verversing zet de koppeling op
 * `expired`: de klant moet Exact Online dan opnieuw koppelen.
 *
 * `refreshSkewSeconds` stond op 60. Dat vroeg om seconde 540 een nieuwe token en
 * viel dus **elke keer** buiten het venster.
 */

/** Een koppeling waarvan het token over `resterend` seconden verloopt. */
function koppeling(resterend: number | null, status = 'connected'): OAuthConnectionRow {
  return {
    expires_at: resterend === null ? null : new Date(Date.now() + resterend * 1000),
    status,
  } as unknown as OAuthConnectionRow;
}

/**
 * Het vroegste moment (in seconden na uitgifte) waarop wij zouden verversen.
 *
 * Gemeten en niet uitgerekend: de ondergrens `MIN_REMAINING_SECONDS` zit binnen
 * `needsRefresh` en is niet geëxporteerd, dus een berekening hier zou een tweede
 * kopie van de regel zijn in plaats van een toets erop.
 */
function eersteVerversingNaSeconden(provider: OAuth2ProviderDefinition, levensduur: number): number {
  for (let verstreken = 0; verstreken <= levensduur; verstreken += 1) {
    if (needsRefresh(koppeling(levensduur - verstreken), provider)) return verstreken;
  }
  return levensduur;
}

describe('Verversingsvenster per leverancier', () => {
  describe('Exact Online', () => {
    const LEVENSDUUR = 600;
    /** Exact's ondergrens: 9 minuten en 30 seconden na uitgifte. */
    const VROEGST_TOEGESTAAN = 570;

    it('ververs niet vóór het moment waarop Exact het accepteert', () => {
      const moment = eersteVerversingNaSeconden(EXACT_ONLINE_OAUTH, LEVENSDUUR);
      expect(moment).toBeGreaterThanOrEqual(VROEGST_TOEGESTAAN);
    });

    it('ververs wél vóór het token verloopt', () => {
      // De andere kant van hetzelfde venster: te laat is geen 401 maar een
      // koppeling die tussendoor omvalt op een verlopen token.
      const moment = eersteVerversingNaSeconden(EXACT_ONLINE_OAUTH, LEVENSDUUR);
      expect(moment).toBeLessThan(LEVENSDUUR);
    });

    it('laat een token met ruim de tijd met rust', () => {
      expect(needsRefresh(koppeling(400), EXACT_ONLINE_OAUTH)).toBe(false);
    });

    it('ververst hoe dan ook zodra de koppeling al stuk is', () => {
      // Een koppeling die op `expired` of `error` staat, wacht niet op een
      // venster: daar is niets meer te beschermen.
      expect(needsRefresh(koppeling(9999, 'expired'), EXACT_ONLINE_OAUTH)).toBe(true);
      expect(needsRefresh(koppeling(9999, 'error'), EXACT_ONLINE_OAUTH)).toBe(true);
    });
  });

  describe('De andere twee', () => {
    it('Moneybird geeft geen vervaldatum en wordt dus niet vooraf ververst', () => {
      // Moneybird-tokens zijn langlevend en de provider geeft geen `expires_in`.
      // Verversen gebeurt reactief op een 401; vooraf verversen zou raden zijn.
      expect(MONEYBIRD_OAUTH.fallbackExpiresInSeconds).toBeNull();
      expect(needsRefresh(koppeling(null), MONEYBIRD_OAUTH)).toBe(false);
    });

    it('Shopify heeft geen refresh-token en dus geen venster', () => {
      expect(SHOPIFY_OAUTH.rotatesRefreshToken).toBe(false);
      expect(SHOPIFY_OAUTH.fallbackExpiresInSeconds).toBeNull();
      expect(needsRefresh(koppeling(null), SHOPIFY_OAUTH)).toBe(false);
    });
  });

  describe('PKCE per leverancier', () => {
    /**
     * MED-05 in `audit.md` beweerde dat `grep -rn "code_challenge"` niets
     * opleverde. Dat klopte niet meer, en niemand merkte het. Deze test legt de
     * stand vast zodat de bevinding niet nóg een keer op een verouderde meting
     * gebaseerd raakt.
     *
     * De waarden zijn op 2026-08-21 nagekeken in de documentatie van de
     * leveranciers zelf; de vindplaatsen staan bij `usesPkce` in `oauth2.ts`.
     */
    it('staat aan waar de leverancier het documenteert, en uit waar niet', () => {
      expect(SHOPIFY_OAUTH.usesPkce).toBe(true);
      expect(MONEYBIRD_OAUTH.usesPkce).toBe(false);
      expect(EXACT_ONLINE_OAUTH.usesPkce).toBe(false);
    });
  });
});
