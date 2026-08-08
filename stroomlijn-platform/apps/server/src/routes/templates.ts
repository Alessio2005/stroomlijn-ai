import type { JsonValue } from '@stroomlijn/engine';
import { GraphError } from '@stroomlijn/engine';
import type { FastifyInstance } from 'fastify';
import { ApiError } from '../http/errors.js';
import { asObject, optionalString, requireString } from '../http/validate.js';
import { authOf, requireAuth } from '../auth/context.js';
import { writeAudit } from '../repositories/identity.js';
import { createWebhookEndpoint, createWorkflowWithGraph, updateWorkflow } from '../repositories/operations.js';
import { generateWebhookSlug } from '../security/tokens.js';
import { TemplateError, connectionsRequiredBy, fillTemplate, parseVariables } from '../templates/deploy.js';
import type { Services } from '../services.js';
import type { Tx } from '../db/pool.js';

/**
 * Templates: van catalogus naar draaiende workflow in één klik.
 *
 * Dit is de route die het handwerk per klant weghaalt. Tot nu toe bouwde
 * Stroomlijn elke automatisering met de hand in de motor, en daarmee was het
 * aantal workflows dat er per week bij kon de werkelijke bovengrens van het
 * bedrijf — niet de doorvoer van de techniek.
 *
 * Het uitrollen doet vier dingen, in deze volgorde, en stopt bij de eerste die
 * niet lukt:
 *
 *   1. de plaatshouders vullen met de koppelingen en instellingen van de klant;
 *   2. de resulterende graaf valideren met de motor zelf;
 *   3. de workflow opslaan — inactief, zodat niemand overvallen wordt;
 *   4. zo nodig een webhook-adres aanmaken en teruggeven.
 *
 * Stap 2 vóór stap 3 is het punt: een template dat naar een onbekend nodetype
 * verwijst of een gat overhoudt, mag nooit als kapotte workflow in de database
 * belanden.
 */

interface TemplateRow {
  id: string;
  slug: string;
  name: string;
  description: string;
  category: string;
  graph: JsonValue;
  required_connectors: string[];
  variables: unknown;
  minutes_saved_per_run: string;
  hourly_rate_eur: string;
  webhook_source: string | null;
  version: number;
  active: boolean;
  sort_order: number;
}

async function listTemplates(tx: Tx): Promise<readonly TemplateRow[]> {
  return tx.query<TemplateRow>(
    'SELECT * FROM workflow_templates WHERE active ORDER BY sort_order, name',
  );
}

async function getTemplate(tx: Tx, slug: string): Promise<TemplateRow | undefined> {
  return tx.queryOne<TemplateRow>('SELECT * FROM workflow_templates WHERE slug = $1 AND active', [slug]);
}

/** De koppelingen van deze klant, per provider. */
async function connectionsByProvider(tx: Tx): Promise<Map<string, { id: string; label: string }[]>> {
  const rows = await tx.query<{ id: string; provider: string; label: string }>(
    `SELECT id, provider, label FROM oauth_connections WHERE status = 'connected' ORDER BY created_at`,
  );
  const grouped = new Map<string, { id: string; label: string }[]>();
  for (const row of rows) {
    const list = grouped.get(row.provider) ?? [];
    list.push({ id: row.id, label: row.label });
    grouped.set(row.provider, list);
  }
  return grouped;
}

export function registerTemplateRoutes(app: FastifyInstance, services: Services): void {
  const { config, database, engines, authenticator } = services;

  app.get('/api/templates', {
    preHandler: requireAuth(authenticator, 'workflows:read'),
    handler: async (request) => {
      const auth = authOf(request);
      return database.withTenant(auth.tenantId, async (tx) => {
        const templates = await listTemplates(tx);
        const connections = await connectionsByProvider(tx);

        return templates.map((template) => {
          const required = template.required_connectors;
          const missing = required.filter((provider) => (connections.get(provider) ?? []).length === 0);
          return {
            slug: template.slug,
            name: template.name,
            description: template.description,
            category: template.category,
            requiredConnectors: required,
            // Wat de klant hier wil zien is niet "welke velden bestaan er",
            // maar "kan ik hier nú op klikken".
            ready: missing.length === 0,
            missingConnectors: missing,
            variables: parseVariables(template.variables),
            minutesSavedPerRun: Number(template.minutes_saved_per_run),
            startsWithWebhook: template.webhook_source !== null,
            version: template.version,
          };
        });
      });
    },
  });

  app.get('/api/templates/:slug', {
    preHandler: requireAuth(authenticator, 'workflows:read'),
    handler: async (request) => {
      const auth = authOf(request);
      const slug = requireString({ slug: (request.params as { slug?: unknown }).slug }, 'slug', { maxLength: 64 });

      return database.withTenant(auth.tenantId, async (tx) => {
        const template = await getTemplate(tx, slug);
        if (template === undefined) throw ApiError.notFound('Dit template bestaat niet');
        const connections = await connectionsByProvider(tx);

        return {
          slug: template.slug,
          name: template.name,
          description: template.description,
          category: template.category,
          variables: parseVariables(template.variables),
          minutesSavedPerRun: Number(template.minutes_saved_per_run),
          hourlyRateEur: Number(template.hourly_rate_eur),
          startsWithWebhook: template.webhook_source !== null,
          version: template.version,
          // Per benodigde koppeling wat de klant heeft; de wizard maakt hier
          // een keuzelijst van.
          connectors: connectionsRequiredBy(template.graph).map((provider) => ({
            provider,
            available: connections.get(provider) ?? [],
          })),
        };
      });
    },
  });

  app.post('/api/templates/:slug/deploy', {
    preHandler: requireAuth(authenticator, 'workflows:write'),
    handler: async (request, reply) => {
      const auth = authOf(request);
      const slug = requireString({ slug: (request.params as { slug?: unknown }).slug }, 'slug', { maxLength: 64 });
      const body = asObject(request.body);
      const chosenName = optionalString(body, 'name', { maxLength: 200 });

      const rawConnections = body['connections'];
      const chosenConnections: Record<string, string> =
        rawConnections !== null && typeof rawConnections === 'object' && !Array.isArray(rawConnections)
          ? Object.fromEntries(
              Object.entries(rawConnections as Record<string, unknown>).filter(
                (entry): entry is [string, string] => typeof entry[1] === 'string',
              ),
            )
          : {};

      const rawVariables = body['variables'];
      const chosenVariables: Record<string, JsonValue> =
        rawVariables !== null && typeof rawVariables === 'object' && !Array.isArray(rawVariables)
          ? (rawVariables as Record<string, JsonValue>)
          : {};

      const deployed = await database.withTenant(auth.tenantId, async (tx) => {
        const template = await getTemplate(tx, slug);
        if (template === undefined) throw ApiError.notFound('Dit template bestaat niet');

        const available = await connectionsByProvider(tx);

        /**
         * Koppelingen vaststellen.
         *
         * Heeft de klant er precies één van een provider, dan hoeft de wizard
         * niets te vragen. Zijn het er meerdere, dan moet er gekozen worden —
         * automatisch de eerste pakken zou betekenen dat facturen bij de
         * verkeerde administratie belanden.
         */
        const resolved: Record<string, string> = {};
        for (const provider of connectionsRequiredBy(template.graph)) {
          const explicit = chosenConnections[provider];
          const options = available.get(provider) ?? [];

          if (explicit !== undefined) {
            if (!options.some((option) => option.id === explicit)) {
              throw ApiError.badRequest(`De gekozen ${provider}-koppeling bestaat niet in deze omgeving`);
            }
            resolved[provider] = explicit;
            continue;
          }
          if (options.length === 0) {
            throw ApiError.conflict(`Koppel eerst ${provider} voordat u dit template uitrolt`);
          }
          if (options.length > 1) {
            throw ApiError.badRequest(
              `Er zijn meerdere ${provider}-koppelingen; geef in "connections.${provider}" aan welke u bedoelt`,
            );
          }
          resolved[provider] = options[0]?.id as string;
        }

        let filled;
        try {
          filled = fillTemplate({
            graph: template.graph,
            connections: resolved,
            variables: chosenVariables,
            declared: parseVariables(template.variables),
          });
        } catch (error) {
          if (error instanceof TemplateError) throw ApiError.badRequest(error.message);
          throw error;
        }

        // Valideren met de motor zelf, vóór opslaan. Een template dat naar een
        // onbekend nodetype verwijst hoort hier te stranden en niet bij de
        // eerste echte webhook van een leverancier.
        let inspection;
        try {
          inspection = engines.stroomlijn.inspectGraph(filled.graph);
        } catch (error) {
          if (error instanceof GraphError) {
            throw new ApiError(500, 'template_invalid', `Template "${slug}" is niet uitvoerbaar: ${error.message}`);
          }
          throw error;
        }
        const blocking = inspection.issues.filter((issue) => issue.severity === 'error');
        if (blocking.length > 0) {
          throw new ApiError(500, 'template_invalid', `Template "${slug}" is niet uitvoerbaar: ${blocking[0]?.message}`);
        }

        const workflow = await createWorkflowWithGraph(tx, {
          tenantId: auth.tenantId,
          name: chosenName ?? template.name,
          description: template.description,
          graph: inspection.graph,
        });

        await tx.execute('UPDATE workflows SET template_slug = $2, template_version = $3 WHERE id = $1', [
          workflow.id,
          template.slug,
          template.version,
        ]);
        await updateWorkflow(tx, workflow.id, {
          minutesSavedPerRun: Number(template.minutes_saved_per_run),
          hourlyRateEur: Number(template.hourly_rate_eur),
        });

        // Begint het template met een webhook, dan hoort daar meteen een adres
        // bij: zonder dat adres kan de klant niets aan zijn leverancier geven
        // en blijft de workflow een lege huls.
        let webhookUrl: string | null = null;
        if (template.webhook_source !== null) {
          const endpoint = await createWebhookEndpoint(tx, {
            tenantId: auth.tenantId,
            slug: generateWebhookSlug(),
            source: template.webhook_source,
            engineWebhookPath: null,
            workflowId: workflow.id,
            signingSecretBox: null,
            // Zonder ondertekeningsgeheim kan er niets geverifieerd worden. Dat
            // stelt de klant in bij zijn leverancier; tot die tijd staat de
            // controle uit en is dat zichtbaar in het koppelingenscherm.
            requireSignature: false,
          });
          webhookUrl = `${config.publicBaseUrl}/api/webhooks/${endpoint.slug}`;
        }

        await writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: auth.actorType,
          actorId: auth.actorId,
          action: 'template.deploy',
          subject: workflow.id,
          metadata: {
            template: template.slug,
            version: template.version,
            connections: filled.usedConnections,
          },
        });

        return { workflow, webhookUrl, issues: inspection.issues, template };
      });

      return reply.code(201).send({
        workflowId: deployed.workflow.id,
        name: deployed.workflow.name,
        // Bewust inactief: de klant zet hem zelf aan als hij het webhook-adres
        // bij zijn leverancier heeft ingevuld.
        active: false,
        template: deployed.template.slug,
        webhookUrl: deployed.webhookUrl,
        issues: deployed.issues,
        nextSteps: [
          deployed.webhookUrl === null
            ? 'Controleer de workflow en zet hem aan.'
            : 'Zet dit webhook-adres bij uw leverancier en zet de workflow daarna aan.',
        ],
      });
    },
  });
}
