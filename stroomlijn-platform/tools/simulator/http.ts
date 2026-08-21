import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Een minimale HTTP-server voor de nagebootste leveranciers.
 *
 * ============================================================================
 * WAAROM ER HIER GEEN FRAMEWORK STAAT
 * ============================================================================
 *
 * Fastify draait al in de applicatie, dus het zou "gratis" lijken. Het is het
 * niet: de simulator moet dingen doen die een net framework juist tegenhoudt —
 * antwoorden met een verminkte body, een header weglaten, een `content-type`
 * sturen die niet klopt, een verbinding halverwege verbreken. Precies de
 * gevallen waar een connector op stukgaat. Zestig regels `node:http` doen dat
 * zonder ertegen te vechten, en het houdt de belofte uit het masterprompt:
 * **nul nieuwe runtime-afhankelijkheden**.
 *
 * ============================================================================
 * WAAROM DIT GEEN STUB IS
 * ============================================================================
 *
 * De connectors worden elders al met een geïnjecteerde `fetch` getest. Dat
 * toetst de ontleding en niet het transport: geen echte sockets, geen
 * pagineerlussen over meerdere verzoeken, geen throttle die werkelijk wacht,
 * geen retry na een echte 500. Door hier een échte server te zetten en de
 * connector zijn eigen `baseUrl` te geven, loopt alles wat in productie loopt —
 * inclusief de `HttpClient`, zijn retries en zijn foutafhandeling.
 */

export interface Verzoek {
  readonly methode: string;
  readonly pad: string;
  readonly query: URLSearchParams;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly body: string;
}

export interface Antwoord {
  readonly status: number;
  /** Wordt als JSON verstuurd. Gebruik `ruw` voor iets anders. */
  readonly json?: unknown;
  readonly ruw?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly contentType?: string;
}

export type Behandelaar = (verzoek: Verzoek) => Antwoord | Promise<Antwoord>;

export interface DraaiendeServer {
  readonly poort: number;
  readonly basisUrl: string;
  /** Elk verzoek dat binnenkwam, op volgorde. Voor asserties achteraf. */
  readonly verzoeken: readonly Verzoek[];
  stop(): Promise<void>;
}

/**
 * Start een server op een vrije poort.
 *
 * Poort 0 laat de kernel er een kiezen. Een vaste poort zou betekenen dat twee
 * gelijktijdige runs elkaar in de weg zitten, en dat een vergeten proces uit een
 * eerdere run stilzwijgend de verzoeken van deze run beantwoordt — een
 * faalmodus die zich voordoet als een geslaagde test.
 */
export async function start(naam: string, behandel: Behandelaar): Promise<DraaiendeServer> {
  const verzoeken: Verzoek[] = [];

  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const stukken: Buffer[] = [];
    req.on('data', (stuk: Buffer) => stukken.push(stuk));
    req.on('end', () => {
      void (async () => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        const verzoek: Verzoek = {
          methode: req.method ?? 'GET',
          pad: url.pathname,
          query: url.searchParams,
          headers: req.headers,
          body: Buffer.concat(stukken).toString('utf8'),
        };
        verzoeken.push(verzoek);

        let antwoord: Antwoord;
        try {
          antwoord = await behandel(verzoek);
        } catch (oorzaak) {
          // Een fout in de simulator is een fout in de test, geen 500 die de
          // connector moet verwerken. Hij komt er dus herkenbaar uit.
          antwoord = {
            status: 599,
            json: { simulatorfout: `${naam}: ${String(oorzaak)}` },
          };
        }

        const body = antwoord.ruw ?? JSON.stringify(antwoord.json ?? {});
        res.writeHead(antwoord.status, {
          'content-type': antwoord.contentType ?? 'application/hal+json; charset=utf-8',
          'content-length': Buffer.byteLength(body),
          ...antwoord.headers,
        });
        res.end(body);
      })();
    });
  });

  await new Promise<void>((klaar) => server.listen(0, '127.0.0.1', klaar));
  const poort = (server.address() as AddressInfo).port;

  return {
    poort,
    basisUrl: `http://127.0.0.1:${poort}`,
    verzoeken,
    stop: () =>
      new Promise<void>((klaar, mislukt) => {
        server.close((fout) => (fout ? mislukt(fout) : klaar()));
        // Openstaande keep-alive-verbindingen zouden `close` laten hangen. De
        // simulator hoort niet de reden te zijn dat een testrun niet eindigt.
        server.closeAllConnections();
      }),
  };
}
