#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Staat er een sleutel in de repository — nu, of in de commits die binnenkomen?
 *
 *   node scripts/secret-scan.mjs                  de huidige boom
 *   node scripts/secret-scan.mjs --bereik A..B    elke toegevoegde regel in A..B
 *   node scripts/secret-scan.mjs --bereik HEAD    de hele geschiedenis
 *
 * ============================================================================
 * WAAROM DE GESCHIEDENIS, EN NIET ALLEEN DE BOOM
 * ============================================================================
 *
 * GitHub's eigen secret scanning is voor deze privérepository niet
 * beschikbaar: aanzetten gaf op 2026-09-27 HTTP 422, "Secret scanning is not
 * available for this repository". De poortwachter keek tot dan alleen naar de
 * huidige boom. Een sleutel die in commit 1 binnenkomt en in commit 2 weer
 * verdwijnt, staat in geen van beide bomen, maar wél voorgoed in de
 * geschiedenis op GitHub. Juist dat is de sleutel die je moet intrekken, en
 * juist die zag niemand.
 *
 * ============================================================================
 * DE PATRONEN
 * ============================================================================
 *
 * Eén lijst voor beide standen, zodat boom en geschiedenis niet uit elkaar
 * kunnen lopen. Ze zijn strak gekozen zodat testfixtures er niet in vallen.
 * `shpat_geheim` en `sk_test_stroomlijn` staan in de tests en horen daar ook: een
 * fixture is per definitie geen productiegeheim. Een écht Shopify-token is
 * `shpat_` plus 32 hex; dat is het verschil.
 *
 * Mollie is de uitzondering: een live-sleutel is `live_` plus dertig
 * alfanumerieke tekens, en een placeholder in een test ziet er precies zo uit.
 * Daar zijn testbestanden dus uitgesloten.
 */

const REGELS = [
  {
    naam: 'ingevulde STROOMLIJN-sleutel',
    patroon: /STROOMLIJN_(MASTER_KEY|JWT_SECRET|INTERNAL_TOKEN)=[A-Za-z0-9+/=_-]{16,}/,
  },
  { naam: 'Stripe live-sleutel', patroon: /[sr]k_live_[A-Za-z0-9]{20,}/ },
  { naam: 'Shopify-token', patroon: /shp(at|ss)_[a-f0-9]{32}/ },
  { naam: 'AWS-toegangssleutel', patroon: /AKIA[0-9A-Z]{16}/ },
  { naam: 'GitHub-token', patroon: /gh[pousr]_[A-Za-z0-9]{36}/ },
  { naam: 'private sleutel', patroon: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { naam: 'minisign-sleutel', patroon: /untrusted comment: minisign/ },
  {
    naam: 'Mollie live-sleutel',
    // Woordgrens vóór `live_`, als lookbehind geschreven.
    patroon: /(?<![A-Za-z0-9_])live_[A-Za-z0-9]{30,}/,
    testsUitgezonderd: true,
  },
];

/**
 * Paden die nooit meetellen. Voorbeeldbestanden tonen de vorm van een sleutel,
 * de workflows bevatten wegwerpwaarden voor een wegwerpdatabase, en dit script
 * noemt de patronen zelf.
 */
function uitgezonderd(pad, regel) {
  if (pad.endsWith('.example')) return true;
  if (pad.startsWith('.github/')) return true;
  if (pad === 'stroomlijn-platform/scripts/secret-scan.mjs') return true;
  if (regel.testsUitgezonderd && (pad.includes('/test/') || pad.endsWith('.test.ts'))) return true;
  return false;
}

const WORTEL = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const git = (args) =>
  execFileSync('git', args, { cwd: WORTEL, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });

/** Eén treffer per regel tekst; een sleutel verschijnt niet in de uitvoer. */
function toets(pad, tekst, plek, treffers) {
  for (const regel of REGELS) {
    if (regel.patroon.test(tekst) && !uitgezonderd(pad, regel)) {
      treffers.push(`${plek}  ${regel.naam}`);
    }
  }
}

function scanBoom() {
  const treffers = [];
  const paden = git(['ls-files', '-z']).split('\0').filter(Boolean);
  for (const pad of paden) {
    let inhoud;
    try {
      inhoud = readFileSync(join(WORTEL, pad));
    } catch {
      continue; // een getrackt bestand dat lokaal verwijderd is
    }
    if (inhoud.includes(0)) continue; // binair
    inhoud
      .toString('utf8')
      .split('\n')
      .forEach((tekst, i) => toets(pad, tekst, `${pad}:${i + 1}`, treffers));
  }
  return { treffers, omvang: `${paden.length} bestanden in de huidige boom` };
}

function scanBereik(bereik) {
  const treffers = [];
  const commits = git(['rev-list', '--count', bereik]).trim();
  // --no-renames: een hernoemd bestand komt dan als toevoeging langs, en een
  // sleutel die meeverhuist wordt dus opnieuw gezien.
  const uitvoer = git(['log', '-p', '--no-color', '--no-renames', '--format=%x00%h', bereik]);
  let commit = '';
  let pad = '';
  for (const tekst of uitvoer.split('\n')) {
    if (tekst.startsWith('\0')) commit = tekst.slice(1);
    else if (tekst.startsWith('+++ ')) pad = tekst.startsWith('+++ b/') ? tekst.slice(6) : '';
    else if (tekst.startsWith('+') && pad !== '') toets(pad, tekst, `${commit} ${pad}`, treffers);
  }
  return { treffers, omvang: `${commits} commit(s) in ${bereik}` };
}

const argv = process.argv.slice(2);
const i = argv.indexOf('--bereik');
const { treffers, omvang } = i === -1 ? scanBoom() : scanBereik(argv[i + 1] ?? 'HEAD');

process.stdout.write(`\nSleutels in de repository: ${omvang}\n\n`);

if (treffers.length > 0) {
  for (const t of [...new Set(treffers)]) process.stdout.write(`::error::${t}\n`);
  process.stdout.write(
    `\n  ${treffers.length} treffer(s). Staat een echte sleutel in een commit die al gepusht is,\n` +
      '  dan is hem weghalen niet genoeg: trek hem in bij de leverancier. Hij staat in\n' +
      '  de geschiedenis op GitHub, en daar blijft hij tot iemand die herschrijft.\n\n',
  );
  process.exit(1);
}

process.stdout.write(`  OK geen sleutels gevonden (${REGELS.length} patronen)\n\n`);
