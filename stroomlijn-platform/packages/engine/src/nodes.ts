import { evaluateConditions, readCombinator, readConditions, validateConditions } from './conditions.js';
import { NodeRegistry } from './registry.js';
import { MAIN_BRANCH, isJsonObject, type JsonObject, type JsonValue, type NodeType } from './types.js';

/**
 * De ingebouwde nodetypes.
 *
 * Dit is de eerste set: genoeg om de automatiseringen te draaien die Stroomlijn
 * vandaag met de hand in n8n bouwt (webhook binnen → filteren → boekhouding
 * bijwerken → eventueel iemand laten meekijken). Elke connector die erbij komt
 * is een parameterset op `connector.request`, geen nieuw stuk motor.
 */

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

function isTemplate(value: JsonValue | undefined): boolean {
  return typeof value === 'string' && value.includes('{{');
}

function readString(parameters: JsonObject, key: string): string | undefined {
  const value = parameters[key];
  return typeof value === 'string' ? value : undefined;
}

function readObject(parameters: JsonObject, key: string): JsonObject | undefined {
  const value = parameters[key];
  return isJsonObject(value) ? value : undefined;
}

function requireText(parameters: JsonObject, key: string, label: string): readonly string[] {
  const value = parameters[key];
  if (typeof value !== 'string' || value.trim() === '') return [`${label} is verplicht`];
  return [];
}

function validateMethod(parameters: JsonObject): readonly string[] {
  const method = readString(parameters, 'method');
  if (method === undefined) return [];
  if (isTemplate(method)) return [];
  return (HTTP_METHODS as readonly string[]).includes(method.toUpperCase())
    ? []
    : [`"${method}" is geen ondersteunde HTTP-methode`];
}

function normalizeMethod(parameters: JsonObject): string {
  const method = (readString(parameters, 'method') ?? 'GET').toUpperCase();
  return (HTTP_METHODS as readonly string[]).includes(method) ? method : 'GET';
}

/* -------------------------------------------------------------------------- */

export const webhookTrigger: NodeType = {
  type: 'trigger.webhook',
  label: 'Webhook ontvangen',
  kind: 'trigger',
  branches: [MAIN_BRANCH],
  validate: () => [],
  // De ingress heeft het werk al gedaan: handtekening gecontroleerd, tenant
  // bepaald, gebeurtenis vastgelegd. Hier komt alleen de payload binnen.
  execute: async (input) => ({ kind: 'ok', output: input.json }),
};

export const manualTrigger: NodeType = {
  type: 'trigger.manual',
  label: 'Handmatig starten',
  kind: 'trigger',
  branches: [MAIN_BRANCH],
  validate: () => [],
  execute: async (input) => ({ kind: 'ok', output: input.json }),
};

export const setNode: NodeType = {
  type: 'transform.set',
  label: 'Velden bepalen',
  kind: 'action',
  branches: [MAIN_BRANCH],
  validate: (parameters) => {
    const fields = readObject(parameters, 'fields');
    if (fields === undefined) return ['"fields" moet een object met veldnamen zijn'];
    if (Object.keys(fields).length === 0) return ['Er is geen enkel veld ingesteld'];
    return [];
  },
  execute: async (input) => {
    const fields = readObject(input.parameters, 'fields') ?? {};
    const keepInput = input.parameters['keepInput'] === true;
    const base = keepInput && isJsonObject(input.json) ? input.json : {};
    return { kind: 'ok', output: { ...base, ...fields } };
  },
};

export const filterNode: NodeType = {
  type: 'flow.filter',
  label: 'Alleen doorgaan als',
  kind: 'control',
  branches: [MAIN_BRANCH],
  validate: validateConditions,
  execute: async (input) => {
    const passed = evaluateConditions(readConditions(input.parameters), readCombinator(input.parameters));
    if (passed) return { kind: 'ok', output: input.json };
    return {
      kind: 'stop',
      reason: readString(input.parameters, 'stopReason') ?? 'De voorwaarde was niet waar',
    };
  },
};

export const ifNode: NodeType = {
  type: 'flow.if',
  label: 'Splitsen',
  kind: 'control',
  branches: ['true', 'false'],
  validate: validateConditions,
  execute: async (input) => {
    const passed = evaluateConditions(readConditions(input.parameters), readCombinator(input.parameters));
    return { kind: 'ok', output: input.json, branch: passed ? 'true' : 'false' };
  },
};

export const connectorRequestNode: NodeType = {
  type: 'connector.request',
  label: 'Koppeling aanroepen',
  kind: 'action',
  branches: [MAIN_BRANCH],
  validate: (parameters) => [
    ...requireText(parameters, 'connectionId', 'Koppeling'),
    ...requireText(parameters, 'path', 'Pad'),
    ...validateMethod(parameters),
  ],
  /**
   * Let op wat hier *niet* staat: geen token, geen client secret, geen
   * autorisatieheader. De graaf bevat alleen het id van de koppeling. Het
   * Control Plane haalt het verse access token uit de kluis en zet het pas op
   * de uitgaande call — precies zoals de connector-proxy dat voor n8n doet,
   * maar zonder de omweg over een tweede proces.
   */
  execute: async (input, context) => {
    const result = await context.services.connectorRequest({
      connectionId: readString(input.parameters, 'connectionId') ?? '',
      method: normalizeMethod(input.parameters),
      path: readString(input.parameters, 'path') ?? '',
      ...(readObject(input.parameters, 'query') === undefined
        ? {}
        : { query: readObject(input.parameters, 'query') as JsonObject }),
      ...(input.parameters['body'] === undefined ? {} : { body: input.parameters['body'] }),
    });
    return { kind: 'ok', output: { status: result.status, body: result.body } };
  },
};

export const httpRequestNode: NodeType = {
  type: 'http.request',
  label: 'HTTP-aanroep',
  kind: 'action',
  branches: [MAIN_BRANCH],
  validate: (parameters) => {
    const issues = [...requireText(parameters, 'url', 'URL'), ...validateMethod(parameters)];
    const url = readString(parameters, 'url');
    if (url !== undefined && !isTemplate(url) && !url.startsWith('https://')) {
      issues.push('Een HTTP-aanroep moet over https gaan');
    }
    return issues;
  },
  execute: async (input, context) => {
    const result = await context.services.httpRequest({
      method: normalizeMethod(input.parameters),
      url: readString(input.parameters, 'url') ?? '',
      ...(readObject(input.parameters, 'headers') === undefined
        ? {}
        : { headers: readObject(input.parameters, 'headers') as JsonObject }),
      ...(input.parameters['body'] === undefined ? {} : { body: input.parameters['body'] }),
    });
    return { kind: 'ok', output: { status: result.status, body: result.body } };
  },
};

export const approvalNode: NodeType = {
  type: 'approval.request',
  label: 'Laten goedkeuren',
  kind: 'action',
  branches: [MAIN_BRANCH],
  validate: (parameters) => requireText(parameters, 'title', 'Titel'),
  /**
   * Onderbreekt de run. De tussenstand gaat de database in; er blijft geen
   * proces wachten. Dat is het verschil met een motor die een timer in het
   * geheugen aanhoudt: een herstart van de server kost hier niets.
   */
  execute: async (input, context) => {
    const { approvalId } = await context.services.requestApproval({
      title: readString(input.parameters, 'title') ?? 'Goedkeuring gevraagd',
      description: readString(input.parameters, 'description') ?? '',
      payload: readObject(input.parameters, 'payload') ?? {},
    });
    return {
      kind: 'suspend',
      reason: 'Wacht op goedkeuring',
      correlationId: approvalId,
    };
  },
};

export const logNode: NodeType = {
  type: 'flow.log',
  label: 'Notitie in het logboek',
  kind: 'action',
  branches: [MAIN_BRANCH],
  validate: (parameters) => requireText(parameters, 'message', 'Bericht'),
  execute: async (input, context) => {
    context.services.log('info', readString(input.parameters, 'message') ?? '', {
      nodeId: context.node.id,
    });
    return { kind: 'ok', output: input.json };
  },
};

export const BUILTIN_NODES: readonly NodeType[] = [
  webhookTrigger,
  manualTrigger,
  setNode,
  filterNode,
  ifNode,
  connectorRequestNode,
  httpRequestNode,
  approvalNode,
  logNode,
];

export function createDefaultRegistry(): NodeRegistry {
  return new NodeRegistry(BUILTIN_NODES);
}
