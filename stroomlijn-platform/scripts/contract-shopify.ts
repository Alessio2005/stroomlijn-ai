#!/usr/bin/env tsx
import { SHOPIFY_API_VERSION, SHOPIFY_DOCUMENTS, SHOPIFY_VELDGEBRUIK } from '../packages/connectors/src/shopify.js';
import { afsluiten, faal, info, kop, ok, ophalen, waarschuw } from './lib/contract.js';

/**
 * Toetst elk GraphQL-document dat de Shopify-connector verstuurt tegen Shopify's
 * eigen schema — zonder winkel, zonder Partner-account, zonder token.
 *
 * ============================================================================
 * DE VONDST DIE DIT SCRIPT BESTAANSRECHT GAF
 * ============================================================================
 *
 * Op 2026-08-21 stond `SHOPIFY_API_VERSION` op `2025-07`. Die versie werd
 * ondersteund tot **2026-07-16** en was dus ruim een maand verlopen. Het
 * vervelende is niet dat zo'n verzoek faalt — het faalt niet. Shopify **valt
 * vooruit**: een verzoek dat een ingetrokken versie noemt wordt bediend door de
 * oudste nog beschikbare stabiele versie. De connector kreeg dus stilzwijgend
 * een ándere API dan die waartegen zijn 38 contracttests geschreven zijn, en
 * elke brekende wijziging daartussen zou zijn binnengekomen als een databug in
 * plaats van als een fout.
 *
 * Niets in deze repository zou dat gemerkt hebben. Dit script wel, de dag erna.
 *
 * ============================================================================
 * HOE HET KAN ZONDER INLOGGEGEVENS
 * ============================================================================
 *
 * Shopify publiceert een introspectieproxy op
 * `https://shopify.dev/admin-graphql-direct-proxy/<versie>`. Die beantwoordt
 * echte queries tegen een demowinkel, zonder authenticatie, en levert drie
 * dingen op die elk een eigen controle waard zijn:
 *
 *   1. **Bestaat de versie nog?** Een ingetrokken versie geeft
 *      `{"error":"Invalid API version"}`. Dat is de controle die G-2 op
 *      2026-07-17 gevangen zou hebben in plaats van op 2026-08-21.
 *   2. **Klopt elk veld?** Een onbekend veld geeft
 *      `Field 'x' doesn't exist on type 'Order'` met `code: undefinedField`.
 *      Shopify valideert dus voor ons, tegen het echte schema. Dat is beter dan
 *      zelf een schema parsen: er kan geen verschil zitten tussen wat wij
 *      valideren en wat zij accepteren.
 *   3. **Wat kost het écht?** `extensions.cost.requestedQueryCost` is Shopify's
 *      eigen getal. Onze throttling was tot nu toe getoetst tegen onze eigen
 *      schatting van de kosten; nu tegen die van hen.
 *
 * ============================================================================
 * WAT DIT NIET IS
 * ============================================================================
 *
 * Geen bewijs dat de connector tegen een echte winkel werkt. De proxy kent geen
 * webhooks, geen OAuth, geen bulk-uitvoering en geen echte throttle-emmer. En
 * CON-03 — welk veld een Shopify-order aan een Mollie-betaling koppelt — wordt
 * hier niet beantwoord en kán hier niet beantwoord worden.
 */

const PROXY = 'https://shopify.dev/admin-graphql-direct-proxy';

/**
 * De harde grens per query, uit `AGENTS.md`.
 *
 * Geen throttle maar een weigering: boven duizend punten voert Shopify de query
 * niet uit. Onze `ORDERS_QUERY` haalt bewust `first: 100` en niet 250 om
 * hieronder te blijven, en dat is tot nu toe beredeneerd in plaats van gemeten.
 */
const MAX_KOSTEN_PER_QUERY = 1000;

/**
 * Hoeveel kwartaalversies achterlopen nog acceptabel is.
 *
 * Shopify ondersteunt elke versie minstens twaalf maanden en brengt er elk
 * kwartaal een uit, dus vier versies achterlopen is precies op de rand. Twee is
 * ruim genoeg om niet elke drie maanden te hoeven verhogen, en vroeg genoeg om
 * de verhoging in te plannen in plaats van te moeten haasten.
 */
const MAX_VERSIES_ACHTER = 2;

interface GraphqlAntwoord {
  readonly data?: unknown;
  readonly errors?: readonly { readonly message?: string; readonly extensions?: Record<string, unknown> }[];
  readonly extensions?: { readonly cost?: { readonly requestedQueryCost?: number; readonly actualQueryCost?: number } };
  readonly error?: string;
}

async function vraag(versie: string, document: string, variables: Record<string, unknown>): Promise<GraphqlAntwoord> {
  const ruw = await ophalen(`${PROXY}/${versie}`, {
    pin: versie,
    methode: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query: document, variables }),
    // Een ingetrokken versie komt terug als HTTP 400 met de reden in de body.
    // Dat is het antwoord, niet een storing.
    statusIsAntwoord: true,
  });
  try {
    const ontleed: unknown = JSON.parse(ruw);
    // Een lijst op het hoogste niveau is Shopify's vorm voor validatiefouten.
    if (Array.isArray(ontleed)) return { errors: ontleed as GraphqlAntwoord['errors'] };
    return ontleed as GraphqlAntwoord;
  } catch {
    return { error: `geen JSON: ${ruw.slice(0, 120)}` };
  }
}

/** Bestaat een versie nog? De proxy weigert een ingetrokken versie bij naam. */
async function versieLeeft(versie: string): Promise<boolean> {
  const antwoord = await vraag(versie, '{ __typename }', {});
  return antwoord.error !== 'Invalid API version' && antwoord.errors === undefined && antwoord.data !== undefined;
}

/**
 * Alle kwartaalversies vanaf een jaar terug tot een half jaar vooruit.
 *
 * Bewust berekend en niet hardgecodeerd: een lijst met versienummers in een
 * bestand is per definitie het volgende ding dat veroudert, en dat is precies
 * het defect dat dit script moet vinden.
 */
function kandidaatVersies(): string[] {
  const nu = new Date();
  const uit: string[] = [];
  for (let verschuiving = -12; verschuiving <= 6; verschuiving += 3) {
    const d = new Date(Date.UTC(nu.getUTCFullYear(), nu.getUTCMonth() + verschuiving, 1));
    const maand = Math.floor(d.getUTCMonth() / 3) * 3 + 1;
    const naam = `${d.getUTCFullYear()}-${String(maand).padStart(2, '0')}`;
    if (!uit.includes(naam)) uit.push(naam);
  }
  return uit;
}

/**
 * Is deze versie al uitgebracht, of is het een release candidate?
 *
 * Shopify stelt de volgende kwartaalversie beschikbaar vóór zijn ingangsdatum.
 * Op 2026-08-21 antwoordde de proxy al op `2026-10`. Daarop vastpinnen zou
 * betekenen dat we op een versie zitten die nog kan veranderen — en de hele
 * reden dat `SHOPIFY_API_VERSION` bestaat, is dat de API onder ons niet
 * verandert. Een release candidate telt hier dus niet mee als "de nieuwste".
 *
 * De ingangsdatum is de eerste van de maand in de naam. Dat is Shopify's eigen
 * afspraak (elk kwartaal, begin van het kwartaal) en hij hoeft nergens vandaan
 * opgehaald te worden.
 */
function isUitgebracht(versie: string, nu: Date): boolean {
  const [jaar, maand] = versie.split('-').map(Number);
  if (jaar === undefined || maand === undefined) return false;
  return Date.UTC(jaar, maand - 1, 1) <= nu.getTime();
}

async function main(): Promise<void> {
  kop(`Shopify-contract — vastgepinde versie ${SHOPIFY_API_VERSION}`);

  /* --- 1. Leeft de vastgepinde versie nog? ------------------------------- */

  if (await versieLeeft(SHOPIFY_API_VERSION)) {
    ok(`versie ${SHOPIFY_API_VERSION} wordt nog bediend`);
  } else {
    faal(
      `versie ${SHOPIFY_API_VERSION} wordt NIET meer bediend. Shopify valt vooruit naar de oudste ` +
        'beschikbare versie, dus de connector krijgt stilzwijgend een andere API dan waartegen hij ' +
        'getest is. Verhoog SHOPIFY_API_VERSION en lees de changelogs ertussen.',
    );
  }

  /* --- 2. Hoeveel versies loopt hij achter? ------------------------------ */

  const nu = new Date();
  const levend: string[] = [];
  for (const versie of kandidaatVersies()) {
    if (await versieLeeft(versie)) levend.push(versie);
  }
  levend.sort();

  const stabiel = levend.filter((v) => isUitgebracht(v, nu));
  const kandidaten = levend.filter((v) => !isUitgebracht(v, nu));
  info(`stabiele versies vandaag: ${stabiel.join(', ')}`);
  if (kandidaten.length > 0) {
    info(`al beschikbaar maar nog niet uitgebracht (release candidate, niet op pinnen): ${kandidaten.join(', ')}`);
  }

  const nieuwsteStabiel = stabiel[stabiel.length - 1];
  const positie = stabiel.indexOf(SHOPIFY_API_VERSION);
  const achter = positie === -1 ? Number.POSITIVE_INFINITY : stabiel.length - 1 - positie;
  if (achter === 0) {
    ok(`${SHOPIFY_API_VERSION} is de nieuwste stabiele versie`);
  } else if (achter <= MAX_VERSIES_ACHTER) {
    info(`${achter} versie(s) achter op ${nieuwsteStabiel} — binnen de marge van ${MAX_VERSIES_ACHTER}`);
  } else if (Number.isFinite(achter)) {
    faal(
      `${achter} versies achter op ${nieuwsteStabiel}, en de marge is ${MAX_VERSIES_ACHTER}. ` +
        'Plan de verhoging nu in; over een kwartaal is het een storing in plaats van een taak.',
    );
  }

  /* --- 3. Valideert Shopify elk document dat wij versturen? -------------- */

  const versieOmTeToetsen = stabiel.includes(SHOPIFY_API_VERSION) ? SHOPIFY_API_VERSION : nieuwsteStabiel;
  if (versieOmTeToetsen !== SHOPIFY_API_VERSION) {
    waarschuw(
      `de documenten worden getoetst tegen ${versieOmTeToetsen}, want ${SHOPIFY_API_VERSION} bestaat niet meer`,
    );
  }

  kop(`De ${SHOPIFY_DOCUMENTS.length} documenten die de connector verstuurt, tegen ${versieOmTeToetsen}`);

  for (const { naam, document, variables, bulk } of SHOPIFY_DOCUMENTS) {
    const antwoord = await vraag(versieOmTeToetsen, document, variables);

    if (antwoord.error !== undefined) {
      faal(`${naam}: ${antwoord.error}`);
      continue;
    }

    if (antwoord.errors !== undefined && antwoord.errors.length > 0) {
      for (const fout of antwoord.errors) {
        const code = fout.extensions?.['code'];
        faal(`${naam}: ${fout.message ?? 'onbekende fout'}${code === undefined ? '' : ` (${String(code)})`}`);
      }
      continue;
    }

    const kosten = antwoord.extensions?.cost?.requestedQueryCost;
    if (kosten === undefined) {
      ok(`${naam}: geldig (Shopify meldde geen kosten)`);
      continue;
    }

    if (bulk) {
      // Een bulk operation omzeilt de kostenlimiet volledig; de grens toepassen
      // zou een geldige mutatie afkeuren.
      ok(`${naam}: geldig — ${kosten} punt(en), bulk dus ongelimiteerd`);
    } else if (kosten > MAX_KOSTEN_PER_QUERY) {
      faal(
        `${naam}: ${kosten} punten, boven de harde grens van ${MAX_KOSTEN_PER_QUERY}. ` +
          'Dat is geen throttle maar een weigering — verklein de `first`-argumenten.',
      );
    } else {
      ok(`${naam}: geldig — ${kosten} punt(en) van ${MAX_KOSTEN_PER_QUERY}`);
    }
  }

  /* --- 4. Gebruiken we een veld dat Shopify afraadt? --------------------- */

  kop(`Verouderde velden, over ${Object.keys(SHOPIFY_VELDGEBRUIK).length} typen`);

  let verouderd = 0;
  for (const [type, velden] of Object.entries(SHOPIFY_VELDGEBRUIK)) {
    const antwoord = await vraag(
      versieOmTeToetsen,
      `{ __type(name: "${type}") { fields(includeDeprecated: true) { name isDeprecated deprecationReason } } }`,
      {},
    );
    const veldenVanShopify = (
      antwoord.data as
        | { __type?: { fields?: { name: string; isDeprecated: boolean; deprecationReason: string | null }[] } }
        | undefined
    )?.__type?.fields;

    if (veldenVanShopify === undefined) {
      // `Mutation` heet bij Shopify anders, en sommige typen zijn geen object.
      // Dat is geen contractbreuk maar wel iets om te weten.
      info(`${type}: geen introspectie beschikbaar — overgeslagen`);
      continue;
    }

    const perNaam = new Map(veldenVanShopify.map((v) => [v.name, v]));
    for (const veld of velden) {
      const gevonden = perNaam.get(veld);
      if (gevonden === undefined) {
        faal(`${type}.${veld} bestaat niet in ${versieOmTeToetsen}`);
        continue;
      }
      if (gevonden.isDeprecated) {
        verouderd += 1;
        faal(`${type}.${veld} is VEROUDERD — ${gevonden.deprecationReason ?? 'geen reden opgegeven'}`);
      }
    }
  }
  if (verouderd === 0) ok('geen enkel gebruikt veld is verouderd');

  afsluiten('Shopify-contract');
}

await main();
