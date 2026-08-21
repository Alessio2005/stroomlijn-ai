/**
 * @stroomlijn/connectors — productieklare integratie-definities voor het
 * Nederlandse MKB.
 *
 * De Control Plane gebruikt dit pakket voor twee dingen:
 *  - uitgaand verkeer (facturen, betalingen, verrijking) met retry, backoff,
 *    throttling en idempotentie;
 *  - inkomend verkeer: de handtekeningspecificaties waarmee webhooks van
 *    Mollie, Moneybird en Stripe geverifieerd worden vóórdat ze de motor bereiken.
 */

export { ConnectorError, isConnectorError, type ConnectorErrorKind } from './errors.js';

export {
  DEFAULT_RETRY_POLICY,
  HttpClient,
  backoffDelay,
  parseRetryAfter,
  parseVoid,
  type FetchLike,
  type HttpClientOptions,
  type RequestBody,
  type RequestSpec,
  type ResponseObservation,
  type RetryPolicy,
  type SleepLike,
  type Throttle,
} from './http.js';

export { WindowThrottle, type WindowThrottleOptions } from './rateLimiter.js';

export {
  EBOEKHOUDEN_BASE_URL_BE,
  EBOEKHOUDEN_BASE_URL_NL,
  EBOEKHOUDEN_MUTATION_TYPES,
  EBoekhoudenConnector,
  eboekhoudenAuthorization,
  openEBoekhoudenSession,
  type EBoekhoudenLedger,
  type EBoekhoudenMutationInput,
  type EBoekhoudenMutationRow,
  type EBoekhoudenMutationType,
  type EBoekhoudenOptions,
  type EBoekhoudenPage,
  type EBoekhoudenRelation,
  type EBoekhoudenRelationInput,
  type EBoekhoudenSession,
} from './eboekhouden.js';

export {
  SNELSTART_BASE_URL,
  SNELSTART_MAX_PAGE_SIZE,
  SNELSTART_TOKEN_URL,
  SnelStartConnector,
  fetchSnelStartToken,
  readSnelStartError,
  type SnelStartLedger,
  type SnelStartOptions,
  type SnelStartToken,
  type SnelStartRelation,
  type SnelStartRelationInput,
} from './snelstart.js';

export {
  MemoryIdempotencyStore,
  withIdempotency,
  type IdempotencyStore,
} from './idempotency.js';

export {
  expectArray,
  expectId,
  expectNumber,
  expectObject,
  expectString,
  isJsonObject,
  optionalArray,
  optionalBoolean,
  optionalNumber,
  optionalObject,
  optionalString,
  type JsonObject,
} from './json.js';

export {
  safeEqual,
  verifyWebhookSignature,
  type HmacAlgorithm,
  type WebhookVerificationInput,
  type WebhookVerificationResult,
  type WebhookVerificationSpec,
} from './webhookSignature.js';

export {
  EXACT_ONLINE_OAUTH,
  MONEYBIRD_OAUTH,
  OAUTH2_PROVIDERS,
  SHOPIFY_OAUTH,
  buildAuthorizationUrl,
  createPkcePair,
  getOAuth2Provider,
  parseOAuth2TokenResponse,
  shopifyUrls,
  type OAuth2ProviderDefinition,
  type OAuth2TokenResponse,
  type PkcePair,
} from './oauth2.js';

export {
  MONEYBIRD_API_BASE_URL,
  MONEYBIRD_WEBHOOK_SPEC,
  MoneybirdConnector,
  moneybirdWebhookIdempotencyKey,
  parseMoneybirdWebhookEvent,
  type MoneybirdAdministration,
  type MoneybirdConnectorOptions,
  type MoneybirdContact,
  type MoneybirdInvoiceLineInput,
  type MoneybirdSalesInvoice,
  type MoneybirdSalesInvoiceInput,
  type MoneybirdWebhookEvent,
  type MoneybirdWebhookRegistration,
} from './moneybird.js';

export {
  EXACT_ONLINE_BASE_URL,
  EXACT_ONLINE_MINUTELY_LIMIT,
  ExactOnlineConnector,
  createExactOnlineThrottle,
  isExactOnlineRow,
  readExactRateLimit,
  type ExactOnlineAccount,
  type ExactOnlineBankEntry,
  type ExactOnlineBankEntryInput,
  type ExactOnlineBankEntryLine,
  type ExactOnlineBankEntryLineInput,
  type ExactOnlineConnectorOptions,
  type ExactOnlineDivision,
  type ExactOnlineMe,
  type ExactOnlineQueryOptions,
  type ExactOnlineReceivable,
} from './exactonline.js';

export {
  MOLLIE_API_BASE_URL,
  MOLLIE_WEBHOOK_SPEC,
  MollieConnector,
  assertMollieAmount,
  parseMollieWebhookBody,
  type MollieAmount,
  type MollieConnectorOptions,
  type MolliePayment,
  type MolliePaymentInput,
  type MolliePaymentLink,
  type MolliePaymentLinkInput,
  type MollieWebhookBody,
} from './mollie.js';

export {
  MollieSettlementsConnector,
  MollieThrottle,
  classifyMollieFailure,
  parseMollieRateLimit,
  parseMollieSettlement,
  type MollieAmountDto,
  type MollieFailure,
  type MollieFailureClass,
  type MolliePage,
  type MollieRateLimit,
  type MollieSettlement,
  type MollieSettlementChargeback,
  type MollieSettlementPayment,
  type MollieSettlementRefund,
  type MollieSettlementStatus,
  type MollieSettlementsOptions,
  type MollieThrottleOptions,
} from './mollieSettlements.js';

export {
  SHOPIFY_API_VERSION,
  SHOPIFY_WEBHOOK_SPEC,
  ShopifyConnector,
  ShopifyCostThrottle,
  assertNoGraphqlErrors,
  collectBulkOrders,
  orderReferenceCandidates,
  parseShopifyCost,
  parseShopifyOrder,
  parseShopifyWebhook,
  shopifyGraphqlUrl,
  shopifyWebhookIdempotencyKey,
  type ReferenceCandidate,
  type ShopifyBulkStatus,
  type ShopifyConnectorOptions,
  type ShopifyCost,
  type ShopifyCostThrottleOptions,
  type ShopifyMoney,
  type ShopifyOrder,
  type ShopifyOrderLine,
  type ShopifyPage,
  type ShopifyRefund,
  type ShopifyTransaction,
  type ShopifyWebhookEvent,
} from './shopify.js';

export {
  KVK_API_BASE_URL,
  KVK_TEST_API_BASE_URL,
  KVK_TEST_API_KEY,
  KvkConnector,
  normalizeKvkNumber,
  type KvkBasisprofiel,
  type KvkConnectorOptions,
  type KvkSbiActivity,
  type KvkSearchResponse,
  type KvkSearchResult,
} from './kvk.js';

export {
  VIES_BASE_URL,
  ViesConnector,
  isPlausibleDutchVatNumber,
  parseVatNumber,
  type ViesCheckResult,
  type ViesConnectorOptions,
  type ViesMemberStateStatus,
  type VatNumberParts,
} from './vies.js';

/**
 * Handtekeningspecificaties per webhook-bron. Het Control Plane zoekt hier op
 * `source` op hoe een inkomende webhook geverifieerd moet worden.
 */
import { MOLLIE_WEBHOOK_SPEC as MOLLIE_SPEC } from './mollie.js';
import { MONEYBIRD_WEBHOOK_SPEC as MONEYBIRD_SPEC } from './moneybird.js';
import { SHOPIFY_WEBHOOK_SPEC as SHOPIFY_SPEC } from './shopify.js';
import type { WebhookVerificationSpec } from './webhookSignature.js';

/** Stripe tekent `"<timestamp>.<body>"` en zet dat in `Stripe-Signature`. */
export const STRIPE_WEBHOOK_SPEC: WebhookVerificationSpec = {
  scheme: 'hmac-timestamped',
  header: 'stripe-signature',
  timestampKey: 't',
  signatureKey: 'v1',
  algorithm: 'sha256',
  toleranceSeconds: 300,
};

export const WEBHOOK_SPECS: Readonly<Record<string, WebhookVerificationSpec>> = {
  mollie: MOLLIE_SPEC,
  moneybird: MONEYBIRD_SPEC,
  shopify: SHOPIFY_SPEC,
  stripe: STRIPE_WEBHOOK_SPEC,
};

export function getWebhookSpec(source: string): WebhookVerificationSpec | undefined {
  return WEBHOOK_SPECS[source.toLowerCase()];
}
