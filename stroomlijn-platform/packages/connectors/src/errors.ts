/**
 * Foutmodel van de connectorlaag.
 *
 * Elke fout die uit een connector komt is van dit type, zodat de
 * Control Plane kan besluiten of een executie herhaalbaar is (`retryable`),
 * of dat de klant iets moet doen (bijv. opnieuw autoriseren).
 */

export type ConnectorErrorKind =
  | 'http'
  | 'network'
  | 'timeout'
  | 'validation'
  | 'auth'
  | 'rate_limit'
  | 'configuration';

export class ConnectorError extends Error {
  readonly kind: ConnectorErrorKind;
  readonly connector: string;
  readonly retryable: boolean;
  readonly status: number | undefined;
  readonly responseBody: string | undefined;
  readonly retryAfterMs: number | undefined;

  constructor(
    connector: string,
    kind: ConnectorErrorKind,
    message: string,
    options: {
      retryable?: boolean;
      status?: number;
      responseBody?: string;
      retryAfterMs?: number;
      cause?: unknown;
    } = {},
  ) {
    super(`[${connector}] ${message}`, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'ConnectorError';
    this.connector = connector;
    this.kind = kind;
    this.retryable = options.retryable ?? false;
    this.status = options.status;
    this.responseBody = options.responseBody;
    this.retryAfterMs = options.retryAfterMs;
  }

  /** Compacte, log-veilige weergave (geen tokens, alleen status + korte body). */
  toJSON(): Record<string, unknown> {
    return {
      name: this.name,
      connector: this.connector,
      kind: this.kind,
      message: this.message,
      retryable: this.retryable,
      status: this.status,
      responseBody: this.responseBody?.slice(0, 512),
    };
  }
}

export function isConnectorError(value: unknown): value is ConnectorError {
  return value instanceof ConnectorError;
}
