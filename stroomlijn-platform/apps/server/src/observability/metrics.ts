import { Counter, Histogram, Registry, collectDefaultMetrics } from 'prom-client';

/**
 * Prometheus-metrics.
 *
 * De vraag die dit moet beantwoorden is niet "hoeveel verzoeken kreeg de API",
 * maar de vier dingen waar een klant last van heeft als ze misgaan: komen
 * webhooks binnen, lopen executies goed af, komt de post aan, en hoe lang duurt
 * een verzoek.
 *
 * **Labelcardinaliteit is hier het enige echte gevaar.** Elke unieke combinatie
 * van labelwaarden is een aparte tijdreeks in Prometheus. Een `path`-label met
 * de rúwe URL erin — `/api/workflows/8f3a…` — levert één reeks per workflow op
 * en legt na een paar duizend executies de monitoring om. Daarom staat overal
 * het routepatroon (`/api/workflows/:id`) en nooit het ingevulde pad, en zit er
 * bewust géén tenant-id in: dat is precies de as die onbegrensd groeit.
 */

export const registry = new Registry();

registry.setDefaultLabels({ service: 'stroomlijn-control-plane' });

// Geheugen, event-loop-vertraging, GC, open handles. Vooral de
// event-loop-vertraging is bruikbaar: die loopt op zodra de eigen motor een
// zware graaf draait, en dat merk je eerder hier dan bij een klant.
collectDefaultMetrics({ register: registry, prefix: 'stroomlijn_' });

export const httpRequests = new Counter({
  name: 'stroomlijn_http_requests_total',
  help: 'Afgehandelde HTTP-verzoeken.',
  labelNames: ['method', 'route', 'status'] as const,
  registers: [registry],
});

export const httpDuration = new Histogram({
  name: 'stroomlijn_http_request_duration_seconds',
  help: 'Duur van een HTTP-verzoek.',
  labelNames: ['method', 'route'] as const,
  // Buckets rond wat het platform doet: een dashboardquery is enkele
  // tientallen milliseconden, een webhook-ingress hoort onder de 100 ms te
  // blijven, en alles boven een seconde is een probleem.
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [registry],
});

export const executions = new Counter({
  name: 'stroomlijn_executions_total',
  help: 'Executies, geteld op de motor die ze uitvoerde en hun eindstand.',
  labelNames: ['engine', 'status'] as const,
  registers: [registry],
});

export const executionDuration = new Histogram({
  name: 'stroomlijn_execution_duration_seconds',
  help: 'Looptijd van een executie op de eigen motor.',
  labelNames: ['engine'] as const,
  buckets: [0.05, 0.1, 0.5, 1, 2.5, 5, 10, 30, 60],
  registers: [registry],
});

export const executionSteps = new Counter({
  name: 'stroomlijn_execution_steps_total',
  help: 'Uitgevoerde nodes, op status.',
  labelNames: ['status'] as const,
  registers: [registry],
});

export const webhooks = new Counter({
  name: 'stroomlijn_webhooks_total',
  help: 'Binnengekomen webhooks, op bron en uitkomst.',
  labelNames: ['source', 'outcome'] as const,
  registers: [registry],
});

export const mailDeliveries = new Counter({
  name: 'stroomlijn_mail_total',
  help: 'Verstuurde transactionele e-mail, op sjabloon en uitkomst.',
  labelNames: ['template', 'status'] as const,
  registers: [registry],
});

export const authEvents = new Counter({
  name: 'stroomlijn_auth_events_total',
  help: 'Inloggebeurtenissen. Een piek in "failed" is het eerste signaal van een aanval.',
  labelNames: ['event'] as const,
  registers: [registry],
});

/**
 * Het routepatroon van een verzoek, of `unknown`.
 *
 * Fastify vult `routeOptions.url` met het patroon zoals het geregistreerd is.
 * Bij een 404 is er geen route, en dan mág er geen pad in het label komen: een
 * scanner die duizend willekeurige URL's probeert, zou anders duizend
 * tijdreeksen aanmaken.
 */
export function routeLabel(routeUrl: string | undefined, statusCode: number): string {
  if (routeUrl === undefined || routeUrl === '') return statusCode === 404 ? 'unmatched' : 'unknown';
  return routeUrl;
}

export async function renderMetrics(): Promise<{ body: string; contentType: string }> {
  return { body: await registry.metrics(), contentType: registry.contentType };
}
