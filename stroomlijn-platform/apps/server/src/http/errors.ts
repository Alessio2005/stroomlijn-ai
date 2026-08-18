import { ConnectorError } from '@stroomlijn/connectors';
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { TenantContextError } from '../db/pool.js';
import { UnknownEngineError } from '../engine/index.js';
import { OAuthError } from '../oauth/manager.js';
import { PasswordPolicyError } from '../security/password.js';
import { VaultError } from '../security/vault.js';

/**
 * Eén foutmodel naar buiten.
 *
 * De regel: een klant krijgt te horen wát er mis is en wat hij eraan kan doen,
 * maar nooit interne details. Stacktraces, database-fouten en de naam van de
 * motor blijven binnen; ze gaan wél volledig het log in, met dezelfde
 * `requestId` die de klant terugkrijgt zodat een melding te herleiden is.
 */

export class ApiError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details: Readonly<Record<string, unknown>> | undefined;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: Readonly<Record<string, unknown>>,
  ) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }

  static badRequest(message: string, details?: Readonly<Record<string, unknown>>): ApiError {
    return new ApiError(400, 'bad_request', message, details);
  }

  static unauthorized(message = 'Authenticatie vereist'): ApiError {
    return new ApiError(401, 'unauthorized', message);
  }

  static forbidden(message = 'Onvoldoende rechten'): ApiError {
    return new ApiError(403, 'forbidden', message);
  }

  static notFound(message = 'Niet gevonden'): ApiError {
    return new ApiError(404, 'not_found', message);
  }

  static conflict(message: string, details?: Readonly<Record<string, unknown>>): ApiError {
    return new ApiError(409, 'conflict', message, details);
  }

  /**
   * Dit adres bestond, en is bewust weg.
   *
   * Het verschil met 404 is precies wat een integratie moet weten: bij 404 is
   * de eerste gedachte "ik typ het adres verkeerd" en blijft iemand zoeken. 410
   * zegt dat het klopte en dat er iets veranderd is — dus dat het antwoord in
   * de melding staat en niet in de documentatie van vorig jaar.
   */
  static gone(message: string, details?: Readonly<Record<string, unknown>>): ApiError {
    return new ApiError(410, 'gone', message, details);
  }
}

interface ErrorBody {
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly requestId: string;
    readonly details?: Readonly<Record<string, unknown>>;
  };
}

function classify(error: unknown): { status: number; code: string; message: string; details?: Readonly<Record<string, unknown>> } {
  if (error instanceof ApiError) {
    return {
      status: error.statusCode,
      code: error.code,
      message: error.message,
      ...(error.details === undefined ? {} : { details: error.details }),
    };
  }
  if (error instanceof OAuthError) {
    return { status: error.statusCode, code: 'oauth_error', message: error.message };
  }
  if (error instanceof PasswordPolicyError) {
    return { status: 400, code: 'weak_password', message: error.message };
  }
  if (error instanceof ConnectorError) {
    // Een fout bij een leverancier is geen fout van de klant; 502 is eerlijker
    // dan 500 en vertelt de klant dat het aan de andere kant zit.
    return {
      status: error.kind === 'validation' || error.kind === 'configuration' ? 400 : 502,
      code: `connector_${error.kind}`,
      message: error.message,
    };
  }
  if (error instanceof UnknownEngineError) {
    // 409: de aanvraag is op zichzelf goed, maar de toestand van deze workflow
    // laat hem niet toe. Een 500 zou suggereren dat het aan ons ligt en dat er
    // niets aan te doen valt; hier is er wél iets te doen, en het bericht van
    // de fout zegt precies wat.
    return { status: 409, code: 'engine_unavailable', message: error.message };
  }
  if (error instanceof VaultError) {
    return { status: 500, code: 'vault_error', message: 'Een opgeslagen geheim kon niet gelezen worden' };
  }
  if (error instanceof TenantContextError) {
    return { status: 500, code: 'tenant_context', message: 'Interne fout in de tenant-context' };
  }

  const fastifyError = error as FastifyError;
  if (typeof fastifyError.statusCode === 'number' && fastifyError.statusCode < 500) {
    return {
      status: fastifyError.statusCode,
      code: typeof fastifyError.code === 'string' ? fastifyError.code.toLowerCase() : 'bad_request',
      message: fastifyError.message,
    };
  }

  return { status: 500, code: 'internal_error', message: 'Er ging intern iets mis' };
}

export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error: unknown, request: FastifyRequest, reply: FastifyReply) => {
    const classified = classify(error);
    if (classified.status >= 500) {
      request.log.error({ err: error }, 'onverwerkte fout');
    } else {
      request.log.warn({ err: error, code: classified.code }, 'verzoek afgewezen');
    }

    const body: ErrorBody = {
      error: {
        code: classified.code,
        message: classified.message,
        requestId: request.id,
        ...(classified.details === undefined ? {} : { details: classified.details }),
      },
    };
    return reply.code(classified.status).send(body);
  });

  app.setNotFoundHandler((request: FastifyRequest, reply: FastifyReply) =>
    reply.code(404).send({
      error: {
        code: 'not_found',
        message: `Geen route voor ${request.method} ${request.url}`,
        requestId: request.id,
      },
    } satisfies ErrorBody),
  );
}
