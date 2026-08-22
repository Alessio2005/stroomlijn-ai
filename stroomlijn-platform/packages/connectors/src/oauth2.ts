import { createHash, randomBytes } from 'node:crypto';
import { ConnectorError } from './errors.js';
import { expectObject, optionalNumber, optionalString } from './json.js';

/**
 * Declaratieve beschrijving van een OAuth2-provider.
 *
 * De Control Plane kent de OAuth2-*flow*; de connectorlaag kent de *provider*.
 * Alles wat per leverancier verschilt staat hier, zodat er in de flow-code geen
 * enkele `if (provider === 'moneybird')` hoeft te staan.
 */
export interface OAuth2ProviderDefinition {
  readonly id: string;
  readonly label: string;
  readonly authorizationUrl: string;
  readonly tokenUrl: string;
  readonly defaultScopes: readonly string[];
  readonly scopeSeparator: string;
  readonly authorizationParams: Readonly<Record<string, string>>;
  /** `basic` = client_id/secret in de Authorization-header, `body` = in de form-body. */
  readonly clientAuth: 'basic' | 'body';
  /** Levert de provider bij elke refresh een nieuwe refresh-token (rotatie)? */
  readonly rotatesRefreshToken: boolean;
  /** Hoeveel seconden vóór het verlopen we al verversen. */
  readonly refreshSkewSeconds: number;
  /** Levenduur die geldt wanneer de provider geen `expires_in` teruggeeft. */
  readonly fallbackExpiresInSeconds: number | null;
  /**
   * Gebruikt deze provider PKCE (RFC 7636)?
   *
   * ==========================================================================
   * GEMETEN, NIET AANGENOMEN — 2026-08-21
   * ==========================================================================
   *
   * Hier stond eerder "die kennen het niet" zonder bron. Dat is precies de vorm
   * van bewering die MED-05 in `audit.md` de vorige keer de mist in liet gaan.
   * Daarom nu per provider nagekeken in de documentatie van de leverancier zelf:
   *
   * - **Moneybird — niet gedocumenteerd.** `developer.moneybird.com/authentication/`
   *   noemt voor het autorisatieverzoek `client_id`, `redirect_uri`,
   *   `response_type` en optioneel `scope`. `code_challenge`,
   *   `code_challenge_method`, `code_verifier` en het woord PKCE komen er niet
   *   in voor.
   * - **Exact Online — niet gedocumenteerd.** De knowledge base ("Step 2. Set up
   *   authorization requests") noemt precies vier parameters: `client_id`,
   *   `redirect_uri`, `response_type` en `force_login`. Stap 3 noemt voor het
   *   tokenverzoek `code`, `redirect_uri`, `grant_type`, `client_id` en
   *   `client_secret` — geen `code_verifier`.
   * - **Shopify — wel.** Zie `SHOPIFY_OAUTH` hieronder.
   *
   * ==========================================================================
   * WAAROM "NIET GEDOCUMENTEERD" HIER "UIT" BETEKENT
   * ==========================================================================
   *
   * Omdat aanzetten een gok is met de koppeling van een klant als inzet. Negeert
   * de server `code_challenge`, dan hebben we niets gewonnen; weigert hij het
   * verzoek, dan kan niemand meer koppelen. En de winst zou hoe dan ook klein
   * zijn: PKCE beschermt in de eerste plaats **publieke** clients tegen het
   * onderscheppen van de autorisatiecode op het apparaat. Stroomlijn is een
   * vertrouwelijke client — de code komt binnen op onze eigen redirect-URI en de
   * tokenruil draagt een client secret. Dat is geen reden om PKCE te laten
   * liggen waar het kán (Shopify doet het), maar het is wel de reden dat het
   * ontbreken ervan bij de andere twee geen open deur is.
   *
   * Navragen bij beide leveranciers of PKCE ondersteund wordt zonder dat het
   * gedocumenteerd is, staat op de founder-checklist. Dat is een vraag die een
   * mens moet stellen, geen aanname die code mag maken.
   */
  readonly usesPkce: boolean;
  /**
   * Verwacht de provider een winkel- of omgevingsnaam in zijn URL's?
   *
   * Bij Shopify staat het autorisatie- én het token-endpoint op het domein van
   * de winkel zelf (`{shop}.myshopify.com`), niet op een vast adres van de
   * leverancier. Dat is de reden dat de URL's hieronder een `{shop}`-plaatshouder
   * dragen in plaats van een echt domein: hem hardcoderen zou betekenen dat er
   * precies één winkel gekoppeld kan worden.
   */
  readonly requiresShop: boolean;
}

export const MONEYBIRD_OAUTH: OAuth2ProviderDefinition = {
  id: 'moneybird',
  label: 'Moneybird',
  authorizationUrl: 'https://moneybird.com/oauth/authorize',
  tokenUrl: 'https://moneybird.com/oauth/token',
  defaultScopes: ['sales_invoices', 'documents', 'estimates', 'bank', 'settings', 'time_entries'],
  scopeSeparator: ' ',
  authorizationParams: {},
  clientAuth: 'body',
  rotatesRefreshToken: false,
  refreshSkewSeconds: 300,
  // Moneybird geeft geen expires_in; de tokens zijn langlevend. We verversen
  // pas wanneer een call een 401 geeft (zie HttpClient.onUnauthorized).
  fallbackExpiresInSeconds: null,
  usesPkce: false,
  requiresShop: false,
};

export const EXACT_ONLINE_OAUTH: OAuth2ProviderDefinition = {
  id: 'exactonline',
  label: 'Exact Online',
  authorizationUrl: 'https://start.exactonline.nl/api/oauth2/auth',
  tokenUrl: 'https://start.exactonline.nl/api/oauth2/token',
  // Exact stuurt de rechten mee op app-niveau; de scope-parameter blijft leeg.
  defaultScopes: [],
  scopeSeparator: ' ',
  // force_login=0 hergebruikt een bestaande Exact-sessie in plaats van altijd
  // opnieuw om inloggegevens te vragen.
  authorizationParams: { force_login: '0' },
  clientAuth: 'body',
  // Exact roteert de refresh-token bij élke refresh: de oude is daarna dood.
  rotatesRefreshToken: true,
  /**
   * Nul, en dat is geen slordigheid maar Exact's eigen regel.
   *
   * ==========================================================================
   * HIER STOND 60, EN DAT BRAK ELKE VERVERSING
   * ==========================================================================
   *
   * Exact's knowledge base, "Step 3. Get/use access tokens", zegt het in twee
   * zinnen die samen een venster van dertig seconden opleveren:
   *
   *   *"You can only request a new access token 9 minutes and 30 seconds after
   *   you received it. If you request an access token before the 9 minutes and
   *   30 seconds have passed, your call will be rejected with response code 401
   *   and reason Access Token not expired."*
   *
   * Een token leeft 600 seconden. Verversen mag dus pas vanaf seconde 570. Met
   * een skew van 60 vroeg `needsRefresh` om seconde 540 een nieuwe — dertig
   * seconden te vroeg, en dus **elke keer** een 401. En omdat een mislukte
   * verversing de koppeling op `expired` zet, was het gevolg niet een keurige
   * herhaling maar een klant die Exact Online opnieuw moet koppelen.
   *
   * Met nul valt de ondergrens `MIN_REMAINING_SECONDS` (30) terug op precies wat
   * Exact zelf adviseert: *"request a new access token not earlier than 30
   * seconds before it expires."*
   */
  refreshSkewSeconds: 0,
  fallbackExpiresInSeconds: 600,
  usesPkce: false,
  requiresShop: false,
};

/**
 * Shopify — de derde provider, en de eerste met PKCE.
 *
 * **De URL's dragen `{shop}`.** Shopify autoriseert op het domein van de winkel
 * zelf, dus is er geen vast endpoint dat hier kan staan. `shopifyUrls()`
 * hieronder vult hem in en controleert de winkelnaam eerst — een ongecontroleerde
 * plaatshouder in een URL is een open redirect met een OAuth-code erin.
 *
 * **Alleen leesrechten, en elk recht is hieronder verantwoord.** Stroomlijn
 * schrijft niet naar Shopify: er is geen enkele handeling in het product die dat
 * zou doen, en een schrijfrecht dat we nooit gebruiken is een aansprakelijkheid
 * die niemand aan een klant kan uitleggen.
 *
 *   `read_orders`     De orders zelf. Dit ís de wedge — zonder dit valt er niets
 *                     af te letteren. Let op de grens: Shopify levert onder dit
 *                     recht standaard alleen de laatste **60 dagen**.
 *   `read_refunds`    Een creditering verandert wat er van een order overblijft
 *                     en dus wat er in de uitbetaling zit. Zonder dit recht
 *                     wordt elke gecrediteerde order een uitzondering die geen
 *                     uitzondering is.
 *   `read_customers`  Alleen voor de klantreferentie op een order, die de
 *                     matching als zwakke aanwijzing gebruikt wanneer het
 *                     betaalkenmerk ontbreekt. **Dit is het eerste recht dat
 *                     eruit gaat** als blijkt dat het niets toevoegt: het is
 *                     persoonsgegevens, en die haal je niet op omdat het kán.
 *
 * `read_all_orders` staat er bewust **niet** bij, ook al is de historische
 * backfill precies waar de klant om vraagt. De brief markeert het als
 * onbevestigd — het zou goedkeuring van Shopify vragen — en `AGENTS.md`
 * §API INTEGRATION RULES staat niet toe dat we op een onbevestigde aanname
 * bouwen. Zie `shopify.md` §"Scopes"; dit is founder-checklistpunt 10.
 */
export const SHOPIFY_OAUTH: OAuth2ProviderDefinition = {
  id: 'shopify',
  label: 'Shopify',
  // `{shop}` wordt ingevuld door `shopifyUrls()`. Rechtstreeks gebruiken van
  // deze twee waarden levert een ongeldige URL op — met opzet: dan valt het op.
  authorizationUrl: 'https://{shop}/admin/oauth/authorize',
  tokenUrl: 'https://{shop}/admin/oauth/access_token',
  defaultScopes: ['read_orders', 'read_refunds', 'read_customers'],
  scopeSeparator: ',',
  authorizationParams: {},
  clientAuth: 'body',
  // Een custom-app-token van Shopify verloopt niet en er is geen refresh-token.
  // Zie de opmerking bij `rotatesRefreshToken` in `shopify.ts`.
  rotatesRefreshToken: false,
  refreshSkewSeconds: 0,
  fallbackExpiresInSeconds: null,
  usesPkce: true,
  requiresShop: true,
};

/**
 * De winkelnaam, gecontroleerd, en de twee URL's die eruit volgen.
 *
 * Waarom dit een aparte functie met een strenge regex is en geen
 * `replace('{shop}', shop)`: de winkelnaam komt uiteindelijk van buiten — uit een
 * formulierveld of uit een `?shop=`-parameter die Shopify meestuurt. Een
 * ongecontroleerde waarde belandt in de host van een URL waar de gebruiker
 * naartoe gestuurd wordt mét een OAuth-code. `evil.example/#` als winkelnaam is
 * dan een open redirect met een autorisatiecode erin.
 *
 * De regel is die van Shopify zelf: kleine letters, cijfers en koppeltekens,
 * gevolgd door `.myshopify.com`, en niets anders — geen pad, geen poort, geen
 * userinfo.
 */
const SHOPIFY_SHOP = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;

export function shopifyUrls(shop: string): { readonly authorizationUrl: string; readonly tokenUrl: string } {
  const genormaliseerd = shop.trim().toLowerCase();
  if (!SHOPIFY_SHOP.test(genormaliseerd)) {
    throw new ConnectorError(
      'shopify',
      'configuration',
      `"${shop}" is geen geldig Shopify-winkeladres. Verwacht: naam.myshopify.com`,
    );
  }
  return {
    authorizationUrl: SHOPIFY_OAUTH.authorizationUrl.replace('{shop}', genormaliseerd),
    tokenUrl: SHOPIFY_OAUTH.tokenUrl.replace('{shop}', genormaliseerd),
  };
}

/* -------------------------------------------------------------------------- */
/*  PKCE (RFC 7636)                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Wat PKCE toevoegt aan een flow die al een `state` heeft.
 *
 * `state` beschermt tegen CSRF: het bewijst dat de terugkeer bij ónze aanvraag
 * hoort. PKCE beschermt tegen iets anders: dat iemand die de autorisatiecode
 * onderweg te pakken krijgt — uit een log van een proxy, uit de
 * `Referer`-header van een pagina met een externe afbeelding, uit de historie
 * van een gedeelde browser — hem kan inwisselen. Zonder PKCE is de code plus de
 * client-secret genoeg; mét PKCE is ook de `code_verifier` nodig, en die heeft
 * de aanvraag nooit verlaten.
 *
 * MED-05 stond sinds 2026-08-11 open met precies dit advies: bouw het één keer,
 * in de declaratieve laag, terwijl er nog maar twee providers zijn.
 */
export interface PkcePair {
  /** Het geheim. Blijft bij ons, gaat mee in de token-aanvraag. */
  readonly verifier: string;
  /** De afgeleide. Gaat mee in de autorisatie-URL en is publiek. */
  readonly challenge: string;
  /** `S256`. `plain` wordt hier niet ondersteund en dat is de bedoeling. */
  readonly method: 'S256';
}

/**
 * Maakt een verifier en de bijbehorende challenge.
 *
 * 32 willekeurige bytes in base64url is 43 tekens — precies de ondergrens die
 * RFC 7636 §4.1 stelt, en ruim voldoende entropie. `S256` en nooit `plain`: die
 * laatste zet de verifier onversleuteld in de URL en voegt dan dus niets toe
 * boven `state`.
 */
export function createPkcePair(): PkcePair {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge, method: 'S256' };
}

export const OAUTH2_PROVIDERS: Readonly<Record<string, OAuth2ProviderDefinition>> = {
  [MONEYBIRD_OAUTH.id]: MONEYBIRD_OAUTH,
  [EXACT_ONLINE_OAUTH.id]: EXACT_ONLINE_OAUTH,
  [SHOPIFY_OAUTH.id]: SHOPIFY_OAUTH,
};

export function getOAuth2Provider(id: string): OAuth2ProviderDefinition {
  const provider = OAUTH2_PROVIDERS[id];
  if (provider === undefined) {
    throw new ConnectorError('oauth2', 'configuration', `Onbekende OAuth2-provider "${id}"`);
  }
  return provider;
}

export interface OAuth2TokenResponse {
  readonly accessToken: string;
  readonly refreshToken: string | undefined;
  readonly tokenType: string;
  readonly scope: readonly string[];
  readonly expiresInSeconds: number | undefined;
}

/**
 * Leest een token-respons volgens RFC 6749 §5.1 en normaliseert de verschillen
 * tussen providers (scope als string vs. ontbrekend, expires_in als string).
 */
export function parseOAuth2TokenResponse(
  provider: OAuth2ProviderDefinition,
  payload: unknown,
): OAuth2TokenResponse {
  const body = expectObject(provider.id, payload);

  const error = optionalString(body, 'error');
  if (error !== undefined) {
    const description = optionalString(body, 'error_description') ?? '';
    throw new ConnectorError(provider.id, 'auth', `Token-endpoint gaf "${error}" ${description}`.trim(), {
      retryable: error === 'temporarily_unavailable',
    });
  }

  const accessToken = optionalString(body, 'access_token');
  if (accessToken === undefined || accessToken === '') {
    throw new ConnectorError(provider.id, 'auth', 'Token-respons bevat geen access_token');
  }

  const rawExpires = body['expires_in'];
  const expiresIn =
    optionalNumber(body, 'expires_in') ??
    (typeof rawExpires === 'string' && /^\d+$/.test(rawExpires) ? Number(rawExpires) : undefined) ??
    (provider.fallbackExpiresInSeconds ?? undefined);

  const scopeRaw = optionalString(body, 'scope');
  const scope = scopeRaw === undefined || scopeRaw === '' ? [] : scopeRaw.split(/[\s,]+/).filter(Boolean);

  return {
    accessToken,
    refreshToken: optionalString(body, 'refresh_token'),
    tokenType: optionalString(body, 'token_type') ?? 'Bearer',
    scope,
    expiresInSeconds: expiresIn,
  };
}

/** Bouwt de autorisatie-URL waar de klant naartoe gestuurd wordt. */
export function buildAuthorizationUrl(
  provider: OAuth2ProviderDefinition,
  input: {
    readonly clientId: string;
    readonly redirectUri: string;
    readonly state: string;
    readonly scopes?: readonly string[];
    readonly authorizationUrlOverride?: string;
    /**
     * Het winkeladres, verplicht bij een provider met `requiresShop`.
     * `shopifyUrls()` controleert hem; deze functie weigert zonder.
     */
    readonly shop?: string;
    /**
     * De PKCE-challenge uit `createPkcePair()`. Verplicht bij een provider met
     * `usesPkce` — vergeten zou de bescherming stilzwijgend weglaten, en dat is
     * precies het soort beveiligingsfout dat niemand ooit opmerkt omdat alles
     * blijft werken.
     */
    readonly pkce?: PkcePair;
  },
): string {
  let basis = input.authorizationUrlOverride ?? provider.authorizationUrl;
  if (provider.requiresShop) {
    if (input.shop === undefined) {
      throw new ConnectorError(provider.id, 'configuration', `${provider.label} vraagt een winkeladres`);
    }
    // Via `shopifyUrls` en niet via een eigen replace: die functie draagt de
    // controle op de winkelnaam, en die controle is hier het beveiligingspunt.
    if (input.authorizationUrlOverride === undefined) basis = shopifyUrls(input.shop).authorizationUrl;
  }

  const url = new URL(basis);
  url.searchParams.set('client_id', input.clientId);
  url.searchParams.set('redirect_uri', input.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('state', input.state);
  const scopes = input.scopes ?? provider.defaultScopes;
  if (scopes.length > 0) url.searchParams.set('scope', scopes.join(provider.scopeSeparator));

  if (provider.usesPkce) {
    if (input.pkce === undefined) {
      throw new ConnectorError(
        provider.id,
        'configuration',
        `${provider.label} gebruikt PKCE; geef het paar uit createPkcePair() mee`,
      );
    }
    url.searchParams.set('code_challenge', input.pkce.challenge);
    url.searchParams.set('code_challenge_method', input.pkce.method);
  }

  for (const [key, value] of Object.entries(provider.authorizationParams)) {
    url.searchParams.set(key, value);
  }
  return url.toString();
}
