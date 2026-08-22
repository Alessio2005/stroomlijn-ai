import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  isPrivaatAdres,
  keurUitgaandDoel,
  pinLookup,
  pinnedFetch,
  type GekeurdDoel,
  type GepindVerzoek,
} from '../src/engine/outbound.js';

/**
 * MED-02: een naam op de allowlist die naar binnen wijst.
 *
 * ============================================================================
 * WAAROM DIT MEER IS DAN EEN LIJSTJE IP-BEREIKEN
 * ============================================================================
 *
 * De allowlist van de motor keurt een **hostnaam**. Het commentaar erbij zei het
 * zelf: wie een naam toestaat die hij niet beheert, kan door DNS-rebinding
 * omgeleid worden. De motor draait in ons netwerk, dus het doelwit is niet
 * abstract — het is `169.254.169.254`, het metadata-endpoint van de
 * cloudleverancier, dat inloggegevens teruggeeft aan wie het vraagt.
 *
 * Elk geval hieronder is een vorm waarin dat adres bereikt kan worden zonder dat
 * er `169.254.169.254` in de URL staat.
 */
describe('Uitgaand verkeer — MED-02', () => {
  describe('Interne adressen', () => {
    it('weigert het metadata-endpoint van de cloud, in elke vermomming', () => {
      // De directe vorm.
      expect(isPrivaatAdres('169.254.169.254')).toBe(true);
      // IPv4 in een IPv6-jas. Verbindt met exact hetzelfde endpoint, en een
      // controle die alleen naar de tekst kijkt laat hem door.
      expect(isPrivaatAdres('::ffff:169.254.169.254')).toBe(true);
      // NAT64: de hex-vorm van hetzelfde adres.
      expect(isPrivaatAdres('64:ff9b::a9fe:a9fe')).toBe(true);
    });

    it('weigert loopback, privé, link-local en CGNAT', () => {
      for (const adres of [
        '127.0.0.1',
        '127.1.2.3',
        '::1',
        '10.0.0.1',
        '172.16.0.1',
        '172.31.255.255',
        '192.168.1.1',
        '169.254.1.1',
        '100.64.0.1', // CGNAT — het bereik van een mobiel netwerk
        '0.0.0.0',
        'fd00::1', // unique local
        'fe80::1', // link-local
        '255.255.255.255',
        '224.0.0.1', // multicast
      ]) {
        expect(isPrivaatAdres(adres), `${adres} hoort geweigerd te worden`).toBe(true);
      }
    });

    it('laat publieke adressen door', () => {
      for (const adres of ['1.1.1.1', '8.8.8.8', '93.184.216.34', '2606:4700:4700::1111']) {
        expect(isPrivaatAdres(adres), `${adres} hoort toegestaan te zijn`).toBe(false);
      }
    });

    it('weigert wat geen geldig adres is', () => {
      // Bij twijfel dicht: een onparseerbaar adres doorlaten is precies de
      // opening waar een creatieve invoer op mikt.
      for (const rommel of ['', 'localhost', '1.2.3', '1.2.3.4.5', '999.1.1.1', 'niet-een-ip']) {
        expect(isPrivaatAdres(rommel), `${rommel} hoort geweigerd te worden`).toBe(true);
      }
    });

    it('weigert 172.15 en 172.32 niet, want die vallen buiten het privébereik', () => {
      // De klassieke afwijking-van-één: RFC 1918 is 172.16–172.31, niet 172.0–172.255.
      expect(isPrivaatAdres('172.15.0.1')).toBe(false);
      expect(isPrivaatAdres('172.32.0.1')).toBe(false);
      expect(isPrivaatAdres('172.16.0.1')).toBe(true);
      expect(isPrivaatAdres('172.31.0.1')).toBe(true);
    });
  });

  describe('Doelkeuring', () => {
    it('weigert een letterlijk intern adres in de URL', async () => {
      const oordeel = await keurUitgaandDoel('169.254.169.254');
      expect(oordeel.ok).toBe(false);
      if (!oordeel.ok) expect(oordeel.reason).toContain('intern adres');
    });

    it('keurt een letterlijk publiek adres en pint het vast', async () => {
      const oordeel = await keurUitgaandDoel('1.1.1.1');
      expect(oordeel.ok).toBe(true);
      if (oordeel.ok) {
        expect(oordeel.adres).toBe('1.1.1.1');
        // De pin geeft hetzelfde adres terug, ongeacht welke naam er gevraagd
        // wordt. Dat is precies wat het TOCTOU-venster dichtzet.
        await new Promise<void>((klaar) => {
          oordeel.lookup('iets.anders.nl', {}, (fout, adres) => {
            expect(fout).toBeNull();
            expect(adres).toBe('1.1.1.1');
            klaar();
          });
        });
        /**
         * En de andere vorm. Node roept een eigen `lookup` met `{ all: true }`
         * aan sinds `autoSelectFamily` standaard aanstaat, en verwacht dan een
         * lijst. Een pin die alleen de tekstvorm kent, valt daar om — wat hier
         * ook precies gebeurd is, en wat geen enkele typecheck zag.
         */
        await new Promise<void>((klaar) => {
          oordeel.lookup('iets.anders.nl', { all: true }, (fout, adressen) => {
            expect(fout).toBeNull();
            expect(adressen).toEqual([{ address: '1.1.1.1', family: 4 }]);
            klaar();
          });
        });
      }
    });

    it('weigert een naam die naar loopback wijst', async () => {
      // `localhost` staat in elke hosts-file op 127.0.0.1 en is daarmee de
      // goedkoopste echte test van de opzoekweg — geen netwerk nodig.
      const oordeel = await keurUitgaandDoel('localhost');
      expect(oordeel.ok).toBe(false);
      if (!oordeel.ok) expect(oordeel.reason).toMatch(/intern adres|niet op te zoeken/);
    });

    it('weigert een naam die niet bestaat, in plaats van hem door te laten', async () => {
      const oordeel = await keurUitgaandDoel('deze-naam-bestaat-echt-niet.stroomlijn-test.invalid');
      expect(oordeel.ok).toBe(false);
    });

    it('weigert een opzoekactie die nul adressen oplevert', async () => {
      // Node geeft voor een lege naam geen fout maar een lege lijst terug. Dat
      // is de enige tak die niet via een uitzondering loopt, en hij is zonder
      // netwerk te bereiken — dus hij hoort hier getoetst te worden en niet
      // aangenomen.
      const oordeel = await keurUitgaandDoel('');
      expect(oordeel.ok).toBe(false);
      if (!oordeel.ok) expect(oordeel.reason).toContain('geen enkel adres');
    });
  });
});

/**
 * De gepinde client, tegen een echte server.
 *
 * ============================================================================
 * WAAROM DIT NIET WEGGELATEN KON WORDEN
 * ============================================================================
 *
 * De eerste versie van deze code gebruikte `require('undici')` om undici's
 * `dispatcher` op te halen. `npm run typecheck` gaf geen fout — `require` staat
 * in de Node-typen — maar dit project is ESM, dus `require` bestaat er niet, en
 * het pakket `undici` staat niet eens in `node_modules`. Elke `http.request` in
 * een klantworkflow zou zijn omgevallen met `ReferenceError`, en de typecheck
 * had er niets over te zeggen gehad.
 *
 * Vandaar deze tests. Ze draaien tegen een echte HTTP-server op de lus, dus ze
 * hebben geen netwerk nodig en ze bewijzen wat een typecheck niet kan.
 *
 * De pin wordt hier bewezen met een naam die **nergens** naartoe resolveert:
 * `gepind.test` bestaat niet. Komt het verzoek toch aan, dan kan dat alleen
 * doordat de meegegeven `lookup` gebruikt is. Werkt de pin niet, dan is het
 * geen stille verzwakking maar een ENOTFOUND.
 */
describe('Gepinde uitgaande client', () => {
  let server: Server;
  let poort: number;
  let doel: GekeurdDoel;
  const ontvangen: { url: string; method: string; host: string | undefined; body: string }[] = [];
  let antwoord: (req: IncomingMessage, res: ServerResponse) => void;

  beforeAll(async () => {
    server = createServer((req, res) => {
      const stukken: Buffer[] = [];
      req.on('data', (stuk: Buffer) => stukken.push(stuk));
      req.on('end', () => {
        ontvangen.push({
          url: req.url ?? '',
          method: req.method ?? '',
          host: req.headers.host,
          body: Buffer.concat(stukken).toString('utf8'),
        });
        antwoord(req, res);
      });
    });
    await new Promise<void>((klaar) => server.listen(0, '127.0.0.1', klaar));
    poort = (server.address() as AddressInfo).port;

    /**
     * Met de hand samengesteld, en dat is geen kortsluiting maar de enige weg.
     *
     * `keurUitgaandDoel('127.0.0.1')` **weigert** — precies zoals het hoort, en
     * de tests hierboven bewijzen dat. Hier gaat het om het transport: doet de
     * client wat het gekeurde doel zegt? Die vraag staat los van de vraag of het
     * doel gekeurd zou worden, en de twee door elkaar halen zou betekenen dat we
     * dit stuk helemaal niet kunnen toetsen zonder het net op te gaan.
     */
    doel = { ok: true, adres: '127.0.0.1', familie: 4, lookup: pinLookup('127.0.0.1', 4) };
  });

  afterAll(async () => {
    await new Promise<void>((klaar) => server.close(() => klaar()));
  });

  const bel = (pad: string, extra: Partial<GepindVerzoek> = {}): Promise<Response> =>
    pinnedFetch(`http://gepind.test:${poort}${pad}`, doel, {
      method: 'GET',
      headers: { accept: 'application/json' },
      timeoutMs: 5_000,
      ...extra,
    });

  it('verbindt met het gepinde adres terwijl de naam nergens naar wijst', async () => {
    antwoord = (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    };

    const res = await bel('/data?x=1');

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const laatste = ontvangen.at(-1);
    expect(laatste?.url).toBe('/data?x=1');
    // De Host-header houdt de oorspronkelijke naam. Zou hij het IP bevatten,
    // dan zou virtual hosting stukgaan en zou TLS tegen het verkeerde
    // certificaat gecontroleerd worden.
    expect(laatste?.host).toBe(`gepind.test:${poort}`);
  });

  it('stuurt een body mee en geeft de statuscode ongewijzigd terug', async () => {
    antwoord = (_req, res) => {
      res.writeHead(422, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ fout: 'nee' }));
    };

    const res = await bel('/maak', { method: 'POST', body: JSON.stringify({ a: 1 }) });

    expect(res.status).toBe(422);
    expect(ontvangen.at(-1)?.body).toBe('{"a":1}');
  });

  it('volgt een omleiding niet', async () => {
    // Een 302 zou opnieuw opgezocht worden, buiten de keuring om. Dán is de
    // omleiding zelf de rebinding-aanval.
    antwoord = (_req, res) => {
      res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' });
      res.end();
    };

    const res = await bel('/weg');

    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('http://169.254.169.254/latest/meta-data/');
  });

  it('verwerkt een 204 zonder inhoud in plaats van erop om te vallen', async () => {
    antwoord = (_req, res) => {
      res.writeHead(204);
      res.end();
    };

    const res = await bel('/niets');

    expect(res.status).toBe(204);
    expect(await res.text()).toBe('');
  });

  it('kapt een antwoord af dat het geheugen zou vullen', async () => {
    antwoord = (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      // Ruim boven de limiet van 2 MiB, in stukken zodat de afkap tijdens het
      // stromen gebeurt en niet pas achteraf.
      for (let i = 0; i < 40; i += 1) res.write(Buffer.alloc(128 * 1024, 0x61));
      res.end();
    };

    await expect(bel('/veel')).rejects.toThrow(/groter dan/);
  });

  it('geeft op als de andere kant niet antwoordt', async () => {
    antwoord = () => {
      // Met opzet geen antwoord: een hangende tegenpartij mag geen worker
      // vasthouden tot het einde der tijden.
    };

    await expect(bel('/stilte', { timeoutMs: 300 })).rejects.toThrow(/antwoordde niet binnen/);
  });

  it('weigert een protocol dat we niet ondersteunen', async () => {
    await expect(
      pinnedFetch('ftp://gepind.test/bestand', doel, { method: 'GET', headers: {}, timeoutMs: 1_000 }),
    ).rejects.toThrow(/wordt niet ondersteund/);
  });
});
