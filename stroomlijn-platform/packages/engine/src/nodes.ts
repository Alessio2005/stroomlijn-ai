import { evaluateConditions, readCombinator, readConditions, validateConditions } from './conditions.js';
import { NodeRegistry } from './registry.js';
import {
  MAIN_BRANCH,
  isJsonObject,
  type JsonObject,
  type JsonValue,
  type NodeField,
  type NodeType,
} from './types.js';

/**
 * De ingebouwde nodetypes.
 *
 * Dit is de eerste set: genoeg om de automatiseringen te draaien die Stroomlijn
 * vandaag met de hand in een automatiseringstool bouwt (webhook binnen → filteren → boekhouding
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

/** De methodekeuze is voor elke uitgaande node dezelfde lijst. */
const METHOD_FIELD: NodeField = {
  key: 'method',
  label: 'Methode',
  kind: 'select',
  options: HTTP_METHODS.map((method) => ({ value: method, label: method })),
};

/** Voorwaardenvelden van `flow.filter` en `flow.if` zijn identiek. */
const CONDITION_FIELDS: readonly NodeField[] = [
  {
    key: 'conditions',
    label: 'Voorwaarden',
    kind: 'conditions',
    hint: 'Links staat meestal een expressie, bijvoorbeeld {{ $json.bedrag }}.',
  },
  {
    key: 'combinator',
    label: 'Alle voorwaarden of één ervan',
    kind: 'select',
    options: [
      { value: 'and', label: 'Alle voorwaarden moeten kloppen' },
      { value: 'or', label: 'Eén voorwaarde is genoeg' },
    ],
  },
];

/* -------------------------------------------------------------------------- */

export const webhookTrigger: NodeType = {
  type: 'trigger.webhook',
  label: 'Webhook ontvangen',
  kind: 'trigger',
  branches: [MAIN_BRANCH],
  description: 'Start zodra er iets binnenkomt op het webhook-adres van deze workflow.',
  fields: [],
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
  description: 'Begint zonder externe aanleiding — handig zolang u aan het bouwen bent.',
  fields: [],
  validate: () => [],
  execute: async (input) => ({ kind: 'ok', output: input.json }),
};

export const setNode: NodeType = {
  type: 'transform.set',
  label: 'Velden bepalen',
  kind: 'action',
  branches: [MAIN_BRANCH],
  description: 'Stelt de gegevens samen die de volgende stap krijgt.',
  fields: [
    {
      key: 'fields',
      label: 'Velden',
      kind: 'keyValue',
      required: true,
      hint: 'De waarde mag een expressie zijn, bijvoorbeeld {{ $json.klant.naam }}.',
    },
    {
      key: 'keepInput',
      label: 'Binnengekomen gegevens behouden',
      kind: 'boolean',
      hint: 'Aan: de velden hierboven komen bovenop wat er binnenkwam. Uit: alleen deze velden gaan door.',
    },
  ],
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
  description: 'Stopt de run wanneer de voorwaarde niet klopt. Dat is geen fout.',
  fields: [
    ...CONDITION_FIELDS,
    {
      key: 'stopReason',
      label: 'Reden bij stoppen',
      kind: 'text',
      placeholder: 'Bedrag onder de drempel',
      hint: 'Deze zin komt bij de executie te staan, zodat achteraf duidelijk is waarom er niets gebeurde.',
    },
  ],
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
  description: 'Stuurt de run over de ja- of de nee-tak, afhankelijk van de voorwaarde.',
  fields: CONDITION_FIELDS,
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
  description: 'Praat met een boekhoud- of betaalkoppeling die u onder Koppelingen heeft ingesteld.',
  fields: [
    {
      key: 'connectionId',
      label: 'Koppeling',
      kind: 'connection',
      required: true,
      hint: 'Alleen het id van de koppeling staat in de workflow; het token blijft in de kluis.',
    },
    METHOD_FIELD,
    {
      key: 'path',
      label: 'Pad',
      kind: 'text',
      required: true,
      placeholder: 'sales_invoices.json',
      hint: 'Het stuk achter het basisadres van de leverancier.',
    },
    { key: 'query', label: 'Queryparameters', kind: 'keyValue' },
    { key: 'body', label: 'Inhoud', kind: 'json', hint: 'Alleen bij POST, PUT en PATCH.' },
  ],
  validate: (parameters) => [
    ...requireText(parameters, 'connectionId', 'Koppeling'),
    ...requireText(parameters, 'path', 'Pad'),
    ...validateMethod(parameters),
  ],
  /**
   * Let op wat hier *niet* staat: geen token, geen client secret, geen
   * autorisatieheader. De graaf bevat alleen het id van de koppeling. Het
   * Control Plane haalt het verse access token uit de kluis en zet het pas op
   * de uitgaande call — precies zoals de connector-proxy dat doet,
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
  description: 'Een gewone https-aanroep naar een adres dat Stroomlijn heeft vrijgegeven.',
  fields: [
    {
      key: 'url',
      label: 'URL',
      kind: 'text',
      required: true,
      placeholder: 'https://api.voorbeeld.nl/v1/klanten',
      hint: 'Alleen https, en alleen naar hosts die op de uitgaande allowlist staan.',
    },
    METHOD_FIELD,
    { key: 'headers', label: 'Headers', kind: 'keyValue', hint: 'Autorisatie hoort via een koppeling te lopen.' },
    { key: 'body', label: 'Inhoud', kind: 'json' },
  ],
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
  description: 'Onderbreekt de run tot iemand in het dashboard akkoord geeft.',
  fields: [
    { key: 'title', label: 'Titel', kind: 'text', required: true, placeholder: 'Factuur boven 1.000 euro' },
    { key: 'description', label: 'Toelichting', kind: 'textarea' },
    {
      key: 'payload',
      label: 'Wat de beoordelaar te zien krijgt',
      kind: 'json',
      hint: 'Zet hier alleen in wat nodig is om te beslissen.',
    },
  ],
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
  description: 'Schrijft een regel weg bij deze executie. Verandert niets aan de gegevens.',
  fields: [
    {
      key: 'message',
      label: 'Bericht',
      kind: 'text',
      required: true,
      placeholder: 'Factuur {{ $json.nummer }} verwerkt',
    },
  ],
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
