import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/**
 * Uitgaand verkeer dat niet naar binnen wijst.
 *
 * ============================================================================
 * WAT MED-02 WAS
 * ============================================================================
 *
 * De allowlist van de motor gaat op **hostnaam**, en het commentaar erbij zei
 * het zelf al: *"Wie een hostnaam toestaat die hij niet beheert, kan nog steeds
 * door DNS-rebinding omgeleid worden."*
 * [audit.md](../../../../docs/00_meta/audit.md) MED-02 staat daarom open sinds
 * 2026-08-11, met twee genoemde uitwegen: een uitgaande proxy met IP-controle,
 * of opzoeken-en-dan-naar-het-gevonden-IP-verbinden. Dit is de tweede.
 *
 * De aanval is niet exotisch. Een klant zet een workflow op met een `http`-node
 * naar een host die hij zelf beheert, wij zetten die host op de allowlist, en
 * daarna wijst hij het A-record naar `169.254.169.254`. De motor draait in ons
 * netwerk, dus dat is het metadata-endpoint van de cloudleverancier — en dat
 * geeft inloggegevens terug.
 *
 * ============================================================================
 * WAAROM CONTROLEREN ALLEEN NIET GENOEG IS
 * ============================================================================
 *
 * Opzoeken en dan de URL laten bellen door `fetch` is een **TOCTOU**: tussen
 * onze opzoekactie en die van de HTTP-client zit een tweede DNS-vraag, en een
 * record met een TTL van nul kan daar iets anders teruggeven. Dat is precies de
 * klassieke rebinding-aanval.
 *
 * Daarom levert dit ook een `lookup` op die het **gekeurde adres vastpint**. De
 * verbinding gaat naar het IP dat wij hebben goedgekeurd; de `Host`-header en
 * het TLS-certificaat blijven van de oorspronkelijke naam, dus HTTPS blijft
 * kloppen.
 *
 * ============================================================================
 * WAT DIT NIET DEKT
 * ============================================================================
 *
 * Een omleiding. Volgt de HTTP-client een 302 naar een ander adres, dan wordt
 * daar opnieuw opgezocht. De aanroeper hoort omleidingen dus uit te zetten
 * (`redirect: 'manual'`), en de motor doet dat.
 *
 * En IPv6-overgangsvormen zijn breed genomen: alles wat naar een privéadres
 * kán wijzen wordt geweigerd, ook als het in de praktijk misschien routeerbaar
 * zou zijn. Bij twijfel dicht.
 */

/** Adressen waar niets van ons ooit heen hoort te verbinden. */
export interface AdresOordeel {
  readonly ok: boolean;
  readonly reason: string;
}

/**
 * Is dit IPv4-adres privé, loopback of anderszins intern?
 *
 * Alle blokken uit RFC 1918, 3927, 5735, 5737, 6598 en 6890 die niet op het
 * publieke internet horen. `169.254.169.254` valt onder link-local en is de
 * belangrijkste van allemaal: dat is het metadata-endpoint van vrijwel elke
 * cloudleverancier.
 */
function isPrivaatIPv4(adres: string): boolean {
  const delen = adres.split('.').map(Number);
  if (delen.length !== 4 || delen.some((d) => !Number.isInteger(d) || d < 0 || d > 255)) return true;
  const [a = 0, b = 0] = delen;

  if (a === 0) return true; // 0.0.0.0/8 — "dit netwerk"
  if (a === 10) return true; // privé
  if (a === 127) return true; // loopback
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT, RFC 6598
  if (a === 169 && b === 254) return true; // link-local — cloudmetadata
  if (a === 172 && b >= 16 && b <= 31) return true; // privé
  if (a === 192 && b === 0) return true; // IETF-protocoltoewijzingen
  if (a === 192 && b === 168) return true; // privé
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarknetwerk
  if (a === 198 && b === 51) return true; // TEST-NET-2
  if (a === 203 && b === 0) return true; // TEST-NET-3
  if (a >= 224) return true; // multicast en gereserveerd, inclusief 255.255.255.255
  return false;
}

/** Idem voor IPv6, inclusief de vormen die een IPv4-adres verpakken. */
function isPrivaatIPv6(adres: string): boolean {
  const laag = adres.toLowerCase().split('%')[0] ?? '';

  if (laag === '::' || laag === '::1') return true; // onbepaald en loopback
  if (laag.startsWith('fe8') || laag.startsWith('fe9') || laag.startsWith('fea') || laag.startsWith('feb')) {
    return true; // link-local fe80::/10
  }
  if (laag.startsWith('fc') || laag.startsWith('fd')) return true; // unique local fc00::/7
  if (laag.startsWith('ff')) return true; // multicast

  /**
   * IPv4 in een IPv6-jas. `::ffff:169.254.169.254` en `64:ff9b::a9fe:a9fe`
   * verbinden allebei met het metadata-endpoint, en een controle die alleen
   * naar de tekstvorm kijkt laat ze door.
   */
  const ingebed = /(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(laag);
  if (ingebed?.[1] !== undefined) return isPrivaatIPv4(ingebed[1]);

  // NAT64-prefix met een hex-gecodeerd IPv4-adres erin.
  if (laag.startsWith('64:ff9b:')) return true;

  return false;
}

export function isPrivaatAdres(adres: string): boolean {
  const soort = isIP(adres);
  if (soort === 4) return isPrivaatIPv4(adres);
  if (soort === 6) return isPrivaatIPv6(adres);
  return true; // geen geldig IP: bij twijfel dicht
}

export interface GekeurdDoel {
  readonly ok: true;
  /** Het adres waarnaar verbonden mag worden, al gekeurd. */
  readonly adres: string;
  readonly familie: 4 | 6;
  /**
   * Een `lookup` die uitsluitend dit adres teruggeeft.
   *
   * Zonder deze pin zou de HTTP-client zelf opnieuw opzoeken en kan het antwoord
   * ondertussen veranderd zijn. Geef hem mee aan de agent van het verzoek.
   */
  readonly lookup: PinLookup;
}

/**
 * De vorm die Node van een eigen `lookup` verwacht.
 *
 * Twee vormen, en dat is geen keuze van ons. Sinds `autoSelectFamily` standaard
 * aanstaat roept `net.connect` de opzoekfunctie aan met `{ all: true }` en
 * verwacht dan een **lijst** `{ address, family }` terug; zonder die vlag
 * verwacht hij een losse tekst plus familie. Een pin die alleen de tweede vorm
 * kent, valt om met `Invalid IP address: undefined` — en de typecheck merkt daar
 * niets van, want beide vormen passen in `unknown`.
 */
export type PinLookup = (
  hostname: string,
  options: unknown,
  // Geen `readonly`: Node's eigen `LookupFunction` verwacht een muteerbare lijst,
  // en een strenger type past daar niet in.
  callback: (fout: Error | null, adres: string | { address: string; family: number }[], familie?: number) => void,
) => void;

/** Een opzoekfunctie die altijd hetzelfde, al gekeurde adres teruggeeft. */
export function pinLookup(adres: string, familie: 4 | 6): PinLookup {
  return (_hostname, options, callback) => {
    const alle = typeof options === 'object' && options !== null && (options as { all?: boolean }).all === true;
    if (alle) callback(null, [{ address: adres, family: familie }]);
    else callback(null, adres, familie);
  };
}

export type DoelOordeel = GekeurdDoel | { readonly ok: false; readonly reason: string };

/**
 * Zoekt de host op en keurt **elk** adres dat eruit komt.
 *
 * Élk, niet het eerste: een naam met twee A-records, waarvan er één naar
 * `127.0.0.1` wijst, is precies de aanval. Wie alleen het gekozen adres keurt,
 * heeft een kans van 50 % om hem te missen — en dat is geen beveiliging maar een
 * muntworp.
 */
export async function keurUitgaandDoel(hostname: string): Promise<DoelOordeel> {
  // Een letterlijk IP in de URL wordt niet opgezocht; keur het direct.
  if (isIP(hostname) !== 0) {
    if (isPrivaatAdres(hostname)) {
      return { ok: false, reason: `${hostname} is een intern adres` };
    }
    const familie = isIP(hostname) === 4 ? 4 : 6;
    return { ok: true, adres: hostname, familie, lookup: pinLookup(hostname, familie) };
  }

  let adressen: { address: string; family: number }[];
  try {
    adressen = await dnsLookup(hostname, { all: true, verbatim: true });
  } catch (fout) {
    return { ok: false, reason: `${hostname} is niet op te zoeken: ${(fout as Error).message}` };
  }

  if (adressen.length === 0) {
    return { ok: false, reason: `${hostname} levert geen enkel adres op` };
  }

  const intern = adressen.filter((a) => isPrivaatAdres(a.address));
  if (intern.length > 0) {
    return {
      ok: false,
      reason:
        `${hostname} verwijst naar een intern adres (${intern.map((a) => a.address).join(', ')}). ` +
        'Een naam op de allowlist die naar binnen wijst, is het patroon van een rebinding-aanval.',
    };
  }

  const eerste = adressen[0];
  if (eerste === undefined) return { ok: false, reason: `${hostname} levert geen adres op` };

  const familie: 4 | 6 = eerste.family === 6 ? 6 : 4;
  return { ok: true, adres: eerste.address, familie, lookup: pinLookup(eerste.address, familie) };
}

/** Hoeveel antwoord we hoogstens inlezen voordat we de verbinding verbreken. */
const MAX_ANTWOORD_BYTES = 2 * 1024 * 1024;

export interface GepindVerzoek {
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body?: string;
  readonly timeoutMs: number;
}

/**
 * Een HTTP-verzoek dat uitsluitend naar het gekeurde adres gaat.
 *
 * ============================================================================
 * WAAROM NIET GEWOON `fetch`
 * ============================================================================
 *
 * Omdat `fetch` de naam zélf nog een keer opzoekt. Tussen onze keuring en die
 * tweede opzoekactie zit precies het venster dat DNS-rebinding nodig heeft: een
 * record met TTL 0 geeft de eerste keer een publiek adres en de tweede keer
 * `169.254.169.254`. De keuring hierboven is dan een TOCTOU en dus theater.
 *
 * Undici's `dispatcher`-optie kan dat afsluiten, maar `undici` is geen module
 * die Node blootstelt — hij zit ingebakken in `fetch` en staat niet als
 * specifier ter beschikking. Hem als npm-pakket toevoegen levert een tweede
 * kopie van dezelfde bibliotheek op, naast de ingebakken versie waar `fetch` op
 * draait. Dat is een afhankelijkheid en een versieverschil erbij voor iets wat
 * `node:https` uit zichzelf kan.
 *
 * `https.request` neemt namelijk `lookup` aan en geeft hem door tot in
 * `net.connect`. De verbinding gaat daarmee naar het IP dat wij hebben
 * goedgekeurd, terwijl `servername` de oorspronkelijke naam houdt — dus SNI en
 * certificaatcontrole blijven kloppen. Dat is precies wat we willen: pinnen op
 * het adres, niet op de naam.
 *
 * ============================================================================
 * DE DETAILS DIE ANDERS TERUGKOMEN
 * ============================================================================
 *
 * - **`agent: false`.** Een gedeelde agent hergebruikt verbindingen over doelen
 *   heen, en dan hangt het gepinde adres af van een eerdere aanroep. Dat is
 *   dezelfde fout in een andere jas.
 * - **Geen omleidingen.** Het gekeurde adres geldt voor dít verzoek; een 302
 *   naar elders zou opnieuw opgezocht worden, buiten de keuring om. De 3xx komt
 *   ongewijzigd terug en de workflow ziet hem.
 * - **Een dak op de omvang.** Zonder limiet leest één antwoord het geheugen vol.
 */
export async function pinnedFetch(url: string, doel: GekeurdDoel, verzoek: GepindVerzoek): Promise<Response> {
  const doelUrl = new URL(url);
  const beveiligd = doelUrl.protocol === 'https:';
  if (!beveiligd && doelUrl.protocol !== 'http:') {
    throw new Error(`${doelUrl.protocol} wordt niet ondersteund voor uitgaand verkeer`);
  }

  const { request } = beveiligd ? await import('node:https') : await import('node:http');

  return await new Promise<Response>((gelukt, mislukt) => {
    const req = request(
      {
        // `host` bepaalt SNI en de naam waartegen het certificaat gecontroleerd
        // wordt; `lookup` bepaalt waar de socket daadwerkelijk heen gaat.
        host: doelUrl.hostname,
        servername: beveiligd ? doelUrl.hostname : undefined,
        port: doelUrl.port === '' ? (beveiligd ? 443 : 80) : Number(doelUrl.port),
        path: `${doelUrl.pathname}${doelUrl.search}`,
        method: verzoek.method,
        headers: { ...verzoek.headers, host: doelUrl.host },
        lookup: doel.lookup,
        agent: false,
        timeout: verzoek.timeoutMs,
      },
      (res) => {
        const stukken: Buffer[] = [];
        let bytes = 0;
        res.on('data', (stuk: Buffer) => {
          bytes += stuk.length;
          if (bytes > MAX_ANTWOORD_BYTES) {
            res.destroy();
            mislukt(new Error(`Antwoord van ${doelUrl.host} is groter dan ${MAX_ANTWOORD_BYTES} bytes`));
            return;
          }
          stukken.push(stuk);
        });
        res.on('end', () => {
          const kop = new Headers();
          for (const [naam, waarde] of Object.entries(res.headers)) {
            if (waarde === undefined) continue;
            // `set-cookie` komt als lijst binnen; de rest als tekst.
            for (const enkel of Array.isArray(waarde) ? waarde : [waarde]) kop.append(naam, enkel);
          }
          /**
           * 204 en 304 mogen per specificatie geen inhoud hebben, en `Response`
           * weigert er een. Zonder deze uitzondering valt een geldig leeg
           * antwoord om met een nietszeggende TypeError.
           */
          const leeg = res.statusCode === 204 || res.statusCode === 304;
          gelukt(new Response(leeg ? null : Buffer.concat(stukken), { status: res.statusCode ?? 502, headers: kop }));
        });
        res.on('error', mislukt);
      },
    );

    req.on('error', mislukt);
    req.on('timeout', () => {
      req.destroy(new Error(`${doelUrl.host} antwoordde niet binnen ${verzoek.timeoutMs} ms`));
    });
    if (verzoek.body !== undefined) req.write(verzoek.body);
    req.end();
  });
}
