import { HttpClient, type HttpClientOptions } from './http.js';
import {
  expectArray,
  expectObject,
  expectString,
  optionalArray,
  optionalBoolean,
  optionalNumber,
  optionalObject,
  optionalString,
} from './json.js';

/**
 * KVK — Handelsregister. Gebruikt voor automatische verrijking bij lead-intake
 * en onboarding: op basis van een KVK-nummer of handelsnaam halen we naam,
 * rechtsvorm, SBI-activiteiten en vestigingsadres op, zodat de klant die niet
 * hoeft in te tikken.
 *
 * Authenticatie is een statische `apikey`-header. De test-omgeving van KVK
 * heeft een eigen basis-URL en een publieke sleutel; die staan hieronder zodat
 * een acceptatie-deploy geen productie-quota opsnoept.
 */

export const KVK_API_BASE_URL = 'https://api.kvk.nl/api';
export const KVK_TEST_API_BASE_URL = 'https://api.kvk.nl/test/api';
/** Publieke testsleutel uit de KVK-documentatie; werkt alleen op de test-URL. */
export const KVK_TEST_API_KEY = 'l7xx1f2691f2520d487b902f4e0b57a0b197';

const CONNECTOR = 'kvk';

export interface KvkSearchResult {
  readonly kvkNummer: string;
  readonly vestigingsnummer: string | undefined;
  readonly naam: string | undefined;
  readonly type: string | undefined;
  readonly straatnaam: string | undefined;
  readonly huisnummer: string | undefined;
  readonly postcode: string | undefined;
  readonly plaats: string | undefined;
}

export interface KvkSearchResponse {
  readonly totaal: number;
  readonly pagina: number;
  readonly resultaten: readonly KvkSearchResult[];
}

export interface KvkSbiActivity {
  readonly sbiCode: string;
  readonly omschrijving: string | undefined;
  readonly hoofdactiviteit: boolean;
}

export interface KvkBasisprofiel {
  readonly kvkNummer: string;
  readonly naam: string | undefined;
  readonly statutaireNaam: string | undefined;
  readonly handelsnamen: readonly string[];
  readonly formeleRegistratiedatum: string | undefined;
  readonly totaalWerkzamePersonen: number | undefined;
  readonly sbiActiviteiten: readonly KvkSbiActivity[];
  readonly indNonMailing: boolean | undefined;
}

export interface KvkConnectorOptions {
  readonly apiKey: string;
  readonly baseUrl?: string;
  readonly http?: Pick<HttpClientOptions, 'fetch' | 'sleep' | 'retry' | 'timeoutMs' | 'onResponse'>;
}

function parseSearchResult(payload: unknown): KvkSearchResult {
  const row = expectObject(CONNECTOR, payload, '$.resultaat');
  return {
    kvkNummer: expectString(CONNECTOR, row, 'kvkNummer', '$.resultaat'),
    vestigingsnummer: optionalString(row, 'vestigingsnummer'),
    naam: optionalString(row, 'naam') ?? optionalString(row, 'handelsnaam'),
    type: optionalString(row, 'type'),
    straatnaam: optionalString(row, 'straatnaam'),
    huisnummer: optionalString(row, 'huisnummer'),
    postcode: optionalString(row, 'postcode'),
    plaats: optionalString(row, 'plaats'),
  };
}

function parseSbi(payload: unknown): KvkSbiActivity {
  const row = expectObject(CONNECTOR, payload, '$.sbiActiviteit');
  return {
    sbiCode: expectString(CONNECTOR, row, 'sbiCode', '$.sbiActiviteit'),
    omschrijving: optionalString(row, 'sbiOmschrijving'),
    hoofdactiviteit: optionalBoolean(row, 'indHoofdactiviteit') ?? false,
  };
}

export class KvkConnector {
  private readonly client: HttpClient;

  constructor(options: KvkConnectorOptions) {
    this.client = new HttpClient({
      connector: CONNECTOR,
      baseUrl: options.baseUrl ?? KVK_API_BASE_URL,
      defaultHeaders: { apikey: options.apiKey },
      ...options.http,
    });
  }

  /**
   * Zoeken in het Handelsregister (Zoeken-API v2).
   *
   * KVK antwoordt met **404** wanneer niets aan de zoekcriteria voldoet, met
   * een `fout`-body en code `IPD5200`. Dat is geen fout maar een uitkomst: een
   * naam die niet in het register staat is precies wat je wilt weten bij een
   * intake. Vandaar dat 404 hier tot een lege lijst leidt in plaats van tot een
   * exception die de hele workflow zou laten struikelen.
   */
  async zoeken(
    criteria: {
      readonly kvkNummer?: string;
      readonly rsin?: string;
      readonly vestigingsnummer?: string;
      readonly naam?: string;
      readonly postcode?: string;
      readonly huisnummer?: string;
      readonly type?: 'hoofdvestiging' | 'nevenvestiging' | 'rechtspersoon';
      readonly pagina?: number;
      readonly resultatenPerPagina?: number;
    },
  ): Promise<KvkSearchResponse> {
    return this.client.request({
      method: 'GET',
      path: '/v2/zoeken',
      query: {
        kvkNummer: criteria.kvkNummer,
        rsin: criteria.rsin,
        vestigingsnummer: criteria.vestigingsnummer,
        naam: criteria.naam,
        postcode: criteria.postcode,
        huisnummer: criteria.huisnummer,
        type: criteria.type,
        pagina: criteria.pagina,
        resultatenPerPagina: criteria.resultatenPerPagina,
      },
      acceptedStatus: [200, 404],
      parse: (payload) => {
        const body = expectObject(CONNECTOR, payload);
        // De 404-body heeft geen `resultaten`; die valt hieronder terug op leeg.
        const rows = optionalArray(body, 'resultaten') ?? [];
        return {
          totaal: optionalNumber(body, 'totaal') ?? rows.length,
          pagina: optionalNumber(body, 'pagina') ?? 1,
          resultaten: rows.map(parseSearchResult),
        };
      },
    });
  }

  /** Basisprofiel van een ingeschreven onderneming. */
  async basisprofiel(kvkNummer: string): Promise<KvkBasisprofiel> {
    return this.client.request({
      method: 'GET',
      path: `/v1/basisprofielen/${encodeURIComponent(kvkNummer)}`,
      parse: (payload) => {
        const body = expectObject(CONNECTOR, payload, '$.basisprofiel');
        const handelsnamen = (optionalArray(body, 'handelsnamen') ?? [])
          .map((item) => (typeof item === 'string' ? item : optionalString(expectObject(CONNECTOR, item, '$.handelsnaam'), 'naam')))
          .filter((naam): naam is string => naam !== undefined);
        const materieleRegistratie = optionalObject(body, 'materieleRegistratie');
        return {
          kvkNummer: expectString(CONNECTOR, body, 'kvkNummer', '$.basisprofiel'),
          naam: optionalString(body, 'naam'),
          statutaireNaam: optionalString(body, 'statutaireNaam'),
          handelsnamen,
          formeleRegistratiedatum:
            optionalString(body, 'formeleRegistratiedatum') ??
            (materieleRegistratie === undefined ? undefined : optionalString(materieleRegistratie, 'datumAanvang')),
          totaalWerkzamePersonen: optionalNumber(body, 'totaalWerkzamePersonen'),
          sbiActiviteiten: (optionalArray(body, 'sbiActiviteiten') ?? []).map(parseSbi),
          indNonMailing: optionalBoolean(body, 'indNonMailing'),
        };
      },
    });
  }

  /** Vestigingen bij een KVK-nummer; nuttig voor multi-locatie MKB. */
  async vestigingen(kvkNummer: string): Promise<readonly KvkSearchResult[]> {
    return this.client.request({
      method: 'GET',
      path: `/v1/basisprofielen/${encodeURIComponent(kvkNummer)}/vestigingen`,
      parse: (payload) => {
        const body = expectObject(CONNECTOR, payload);
        const embedded = optionalObject(body, '_embedded');
        const rows = embedded === undefined ? undefined : optionalArray(embedded, 'vestigingen');
        return expectArray(CONNECTOR, rows ?? optionalArray(body, 'vestigingen') ?? []).map(parseSearchResult);
      },
    });
  }
}

/** Een KVK-nummer is exact acht cijfers; oudere nummers zijn links opgevuld. */
export function normalizeKvkNumber(input: string): string | undefined {
  const digits = input.replace(/\D/g, '');
  if (digits.length === 0 || digits.length > 8) return undefined;
  return digits.padStart(8, '0');
}
