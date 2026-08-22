import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, type RenderResult } from '@testing-library/react';
import type { ReactNode } from 'react';
import { vi } from 'vitest';
import { ToastProvider } from '../src/components/toast.js';

/**
 * Gedeelde opstelling voor de schermtests.
 *
 * De schermen praten via `fetch` met het Control Plane. In plaats van de
 * API-laag te vervangen, vervangen we `fetch` zelf: dan loopt een test door
 * dezelfde foutafhandeling, dezelfde JSON-vertaling en dezelfde
 * react-query-cache als de echte browser. Een test die de API-laag omzeilt,
 * bewijst alleen dat het component zijn eigen props kan tonen.
 */

export type RouteMap = Readonly<Record<string, unknown | ((body: unknown) => unknown)>>;

export interface FetchStub {
  /** Elke aanroep, in volgorde: methode en pad. */
  readonly calls: { method: string; url: string; body: unknown }[];
  readonly mock: ReturnType<typeof vi.fn>;
}

/**
 * Beantwoordt verzoeken uit een tabel `"METHODE /pad"` → antwoord.
 *
 * Een pad zonder ingang levert bewust een 404 met een leesbare melding; dan
 * valt in de testuitvoer meteen op wélke aanroep niet voorzien was.
 */
export function stubFetch(routes: RouteMap): FetchStub {
  const calls: { method: string; url: string; body: unknown }[] = [];

  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = init?.body === undefined ? undefined : JSON.parse(String(init.body)) as unknown;
    calls.push({ method, url, body });

    const path = url.split('?')[0] ?? url;
    const handler = routes[`${method} ${url}`] ?? routes[`${method} ${path}`];
    if (handler === undefined) {
      return new Response(JSON.stringify({ error: { code: 'not_found', message: `Geen stub voor ${method} ${url}` } }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      });
    }
    const payload = typeof handler === 'function' ? (handler as (input: unknown) => unknown)(body) : handler;
    /*
     * Een route mag een kant-en-klare `Response` teruggeven.
     *
     * Nodig sinds de refresh-token in een `HttpOnly`-cookie zit: de vraag "is er
     * een sessie?" wordt nu beantwoord door `POST /api/auth/refresh` met 200 of
     * 401, en zonder deze tak kan een stub geen 401 uitdrukken. Dan zou elke
     * test met een anonieme bezoeker stilzwijgend als ingelogd tellen.
     */
    if (payload instanceof Response) return payload;
    return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } });
  });

  vi.stubGlobal('fetch', mock);
  return { calls, mock };
}

export function renderWithProviders(ui: ReactNode): RenderResult {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>{ui}</ToastProvider>
    </QueryClientProvider>,
  );
}
