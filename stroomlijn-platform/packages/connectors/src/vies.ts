import { ConnectorError } from './errors.js';
import { HttpClient, type HttpClientOptions } from './http.js';
import { expectArray, expectObject, expectString, optionalBoolean, optionalString } from './json.js';

/**
 * VIES — het btw-nummercontrolesysteem van de Europese Commissie.
 *
 * Onmisbaar bij intake: alleen met een geldig, geverifieerd btw-nummer mag een
 * ondernemer btw verleggen bij intracommunautaire levering. De REST-variant
 * wordt gebruikt (geen SOAP/XML) en het antwoord bevat een
 * `requestIdentifier` — bewaar die, want dat is het bewijs van de controle
 * richting de Belastingdienst.
 *
 * VIES is een federatie van nationale systemen: als een lidstaat plat ligt komt
 * er geen "ongeldig" terug maar een `MS_UNAVAILABLE`-fout. Dat onderscheid is
 * hier expliciet gemaakt, want "onbekend" mag nooit als "ongeldig" tellen.
 */

export const VIES_BASE_URL = 'https://ec.europa.eu/taxation_customs/vies/rest-api';
const CONNECTOR = 'vies';

/** EU-landcodes zoals VIES ze kent (Griekenland is EL, niet GR). */
const EU_COUNTRY_CODES = new Set([
  'AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'EL', 'ES', 'FI', 'FR',
  'HR', 'HU', 'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PL', 'PT', 'RO',
  'SE', 'SI', 'SK', 'XI',
]);

export interface VatNumberParts {
  readonly countryCode: string;
  readonly number: string;
}

export interface ViesCheckResult {
  readonly countryCode: string;
  readonly vatNumber: string;
  readonly valid: boolean;
  readonly requestDate: string | undefined;
  readonly name: string | undefined;
  readonly address: string | undefined;
  /** Bewijsnummer van de controle; alleen aanwezig bij een geconsulteerde aanvraag. */
  readonly requestIdentifier: string | undefined;
}

export interface ViesMemberStateStatus {
  readonly countryCode: string;
  readonly availability: string;
}

export interface ViesConnectorOptions {
  readonly baseUrl?: string;
  readonly http?: Pick<HttpClientOptions, 'fetch' | 'sleep' | 'retry' | 'timeoutMs' | 'onResponse'>;
}

/**
 * Splitst "NL123456789B01" of "NL 1234.56789.B01" in landcode + nummer.
 * Griekse nummers met `GR` worden naar `EL` vertaald: dat is de code die VIES
 * hanteert en een veelvoorkomende bron van valse "ongeldig"-meldingen.
 */
export function parseVatNumber(input: string): VatNumberParts | undefined {
  const cleaned = input.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (cleaned.length < 3) return undefined;
  let countryCode = cleaned.slice(0, 2);
  if (countryCode === 'GR') countryCode = 'EL';
  if (!EU_COUNTRY_CODES.has(countryCode)) return undefined;
  const number = cleaned.slice(2);
  if (number.length === 0) return undefined;
  return { countryCode, number };
}

/** Nederlandse btw-nummers: 9 cijfers, letter B, 2 cijfers (volgnummer). */
export function isPlausibleDutchVatNumber(input: string): boolean {
  const parts = parseVatNumber(input);
  return parts !== undefined && parts.countryCode === 'NL' && /^\d{9}B\d{2}$/.test(parts.number);
}

export class ViesConnector {
  private readonly client: HttpClient;

  constructor(options: ViesConnectorOptions = {}) {
    this.client = new HttpClient({
      connector: CONNECTOR,
      baseUrl: options.baseUrl ?? VIES_BASE_URL,
      // VIES is traag en wisselend beschikbaar; iets ruimer wachten loont.
      retry: { maxAttempts: 4, baseDelayMs: 1000, maxDelayMs: 8000 },
      timeoutMs: 20_000,
      ...options.http,
    });
  }

  /**
   * Controleert één btw-nummer. Gooit een `ConnectorError` wanneer VIES zelf
   * (of de lidstaat) niet kon antwoorden — dan is de uitkomst *onbekend*.
   */
  async check(vatNumber: string): Promise<ViesCheckResult> {
    const parts = parseVatNumber(vatNumber);
    if (parts === undefined) {
      throw new ConnectorError(
        CONNECTOR,
        'validation',
        `"${vatNumber}" is geen herkenbaar Europees btw-nummer`,
      );
    }

    return this.client.request({
      method: 'GET',
      path: `/ms/${parts.countryCode}/vat/${encodeURIComponent(parts.number)}`,
      parse: (payload) => {
        const body = expectObject(CONNECTOR, payload, '$.viesResponse');
        const userError = optionalString(body, 'userError');
        if (userError !== undefined && userError !== 'VALID' && userError !== 'INVALID') {
          throw new ConnectorError(CONNECTOR, 'http', `VIES gaf "${userError}" terug`, {
            // MS_UNAVAILABLE / TIMEOUT / SERVICE_UNAVAILABLE zijn tijdelijk.
            retryable: userError !== 'INVALID_INPUT',
          });
        }
        return {
          countryCode: optionalString(body, 'countryCode') ?? parts.countryCode,
          vatNumber: optionalString(body, 'vatNumber') ?? parts.number,
          valid: optionalBoolean(body, 'valid') ?? optionalBoolean(body, 'isValid') ?? false,
          requestDate: optionalString(body, 'requestDate'),
          name: normalizeViesField(optionalString(body, 'name')),
          address: normalizeViesField(optionalString(body, 'address')),
          requestIdentifier: optionalString(body, 'requestIdentifier'),
        };
      },
    });
  }

  /**
   * Beschikbaarheid per lidstaat; gebruik dit vóór een bulk-controle.
   *
   * De lijst staat in `countries`. Het veld `vow` ernaast is géén lijst maar een
   * los vlaggetje (`{"available": true}`) over de webdienst als geheel — daarop
   * terugvallen levert dus geen landen op maar een parseerfout.
   */
  async status(): Promise<readonly ViesMemberStateStatus[]> {
    return this.client.request({
      method: 'GET',
      path: '/check-status',
      parse: (payload) => {
        const body = expectObject(CONNECTOR, payload);
        const rows = expectArray(CONNECTOR, body['countries'] ?? [], '$.countries');
        return rows.map((row) => {
          const item = expectObject(CONNECTOR, row, '$.country');
          return {
            countryCode: expectString(CONNECTOR, item, 'countryCode', '$.country'),
            availability: optionalString(item, 'availability') ?? 'Unknown',
          };
        });
      },
    });
  }
}

/** VIES vult onbekende velden met "---"; dat is geen naam en geen adres. */
function normalizeViesField(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (trimmed === '' || /^-+$/.test(trimmed)) return undefined;
  return trimmed.replace(/\s*\n\s*/g, ', ');
}
