import type { FetchLike, SleepLike } from '../src/http.js';

/**
 * Testgereedschap: een `fetch` die een vooraf bepaalde reeks antwoorden geeft
 * en elk verzoek vastlegt. Zo zijn retries, headers en idempotency-keys exact
 * te controleren zonder netwerk.
 */

export interface RecordedRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string | undefined;
}

export type ResponseSpec =
  | {
      readonly status: number;
      readonly json?: unknown;
      readonly text?: string;
      readonly headers?: Readonly<Record<string, string>>;
    }
  | { readonly error: Error };

export interface FetchRecorder {
  readonly fetch: FetchLike;
  readonly requests: RecordedRequest[];
}

function headerRecord(init: RequestInit): Record<string, string> {
  const headers = init.headers;
  const record: Record<string, string> = {};
  if (headers === undefined) return record;
  if (headers instanceof Headers) {
    headers.forEach((value, key) => {
      record[key.toLowerCase()] = value;
    });
    return record;
  }
  if (Array.isArray(headers)) {
    for (const entry of headers) {
      const key = entry[0];
      const value = entry[1];
      if (key !== undefined && value !== undefined) record[key.toLowerCase()] = value;
    }
    return record;
  }
  for (const [key, value] of Object.entries(headers)) {
    record[key.toLowerCase()] = String(value);
  }
  return record;
}

function toResponse(spec: ResponseSpec): Response {
  if ('error' in spec) throw spec.error;
  const headers = new Headers(spec.headers ?? {});
  if (spec.json !== undefined && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  const body =
    spec.json !== undefined ? JSON.stringify(spec.json) : spec.text !== undefined ? spec.text : null;
  return new Response(spec.status === 204 ? null : body, { status: spec.status, headers });
}

export function fetchSequence(
  specs: readonly (ResponseSpec | ((request: RecordedRequest) => ResponseSpec))[],
): FetchRecorder {
  const requests: RecordedRequest[] = [];
  let index = 0;

  const fetch: FetchLike = async (url, init) => {
    const request: RecordedRequest = {
      url,
      method: init.method ?? 'GET',
      headers: headerRecord(init),
      body: typeof init.body === 'string' ? init.body : undefined,
    };
    requests.push(request);
    const spec = specs[Math.min(index, specs.length - 1)];
    index += 1;
    if (spec === undefined) throw new Error(`Geen testantwoord gedefinieerd voor ${request.method} ${url}`);
    return toResponse(typeof spec === 'function' ? spec(request) : spec);
  };

  return { fetch, requests };
}

/** Slaapt niet echt, maar noteert hoelang er gewacht zou zijn. */
export function recordingSleep(): { sleep: SleepLike; waits: number[] } {
  const waits: number[] = [];
  const sleep: SleepLike = async (ms) => {
    waits.push(ms);
  };
  return { sleep, waits };
}

export function networkError(code: string): Error {
  const error = new Error(`socket ${code}`);
  Object.assign(error, { code });
  return error;
}
