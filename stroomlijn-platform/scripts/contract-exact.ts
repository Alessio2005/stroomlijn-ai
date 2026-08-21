#!/usr/bin/env tsx
import { afsluiten, faal, info, kop, ok, ophalen, waarschuw } from './lib/contract.js';

/**
 * Toetst de Exact Online-endpoints tegen Exact's eigen publieke resourceoverzicht.
 *
 * ============================================================================
 * WAT HIER NIET KAN, EN WAAROM DAT ZO OPGESCHREVEN STAAT
 * ============================================================================
 *
 * Exact publiceert **geen machineleesbaar contract zonder inloggegevens.**
 * Gecontroleerd op 2026-08-21: `https://start.exactonline.nl/api/v1/$metadata`
 * geeft een 302 naar het inlogscherm en daarna een HTML-pagina met status 200 —
 * dus een naïeve controle die alleen naar de statuscode kijkt, zou hier groen
 * staan op een inlogformulier. Dat is precies het soort valse zekerheid dat
 * deze fase moet uitroeien, en daarom staat het hier opgeschreven in plaats van
 * dat het endpoint stilzwijgend niet gebruikt wordt.
 *
 * Wat wél publiek is: het **resourceoverzicht** op
 * `https://start.exactonline.nl/docs/HlpRestAPIResources.aspx`. Dat is HTML en
 * geen schema, maar het is Exact's eigen document, het is zonder account te
 * lezen, en het bevat elk URI-pad letterlijk. Daarmee is één ding hard te
 * toetsen: **bestaat het endpoint dat wij aanroepen nog, en heet het nog zo?**
 *
 * Dat is minder dan bij Mollie en Shopify, en het is opzettelijk niet meer.
 * Uit HTML afleiden welke velden een resource heeft, zou een regex zijn die
 * meebeweegt met een opmaakwijziging — en een controle die stilvalt zodra
 * iemand een `<td>` verplaatst, is een controle die je op het verkeerde moment
 * in de steek laat.
 *
 * ============================================================================
 * WAAROM DIT ER ONDANKS DAT TOE DOET
 * ============================================================================
 *
 * `AGENTS.md` noemt Exact's limiet — 60 aanroepen per minuut en 5.000 per dag
 * per administratie — **de bindende beperking op het product**. Het is de
 * leverancier waar het geld daadwerkelijk geboekt wordt, en de enige waar deze
 * software schrijft. Een endpoint dat hernoemd wordt, valt daar dus stil op het
 * schrijfpad, en dat is het duurste pad dat er is.
 */

const OVERZICHT = 'https://start.exactonline.nl/docs/HlpRestAPIResources.aspx';

/**
 * Het `$metadata`-adres, alleen om te bewijzen dat het niet bruikbaar is.
 *
 * Dit wordt bij elke run opnieuw gecontroleerd. Zou Exact ooit een publiek
 * OData-schema aanzetten, dan hoort dat opgemerkt te worden: dan kan deze
 * controle van "bestaat het pad" naar "klopt elk veld" — dezelfde stap die
 * Mollie en Shopify al gezet hebben.
 */
const METADATA = 'https://start.exactonline.nl/api/v1/$metadata';

/**
 * De paden die de connector aanroept, zoals Exact ze documenteert.
 *
 * `{division}` is Exact's eigen tijdelijke aanduiding in het overzicht; de
 * connector vult daar het administratienummer in.
 */
const GEBRUIKTE_PADEN: readonly { readonly pad: string; readonly waarvoor: string }[] = [
  { pad: '/api/v1/{division}/financialtransaction/BankEntries', waarvoor: 'bankboekingen schrijven en teruglezen' },
  { pad: '/api/v1/{division}/financialtransaction/BankEntryLines', waarvoor: 'de regels van een bankboeking' },
  { pad: '/api/v1/{division}/read/financial/ReceivablesList', waarvoor: 'openstaande debiteurenposten' },
  { pad: '/api/v1/{division}/salesinvoice/SalesInvoices', waarvoor: 'verkoopfacturen' },
  { pad: '/api/v1/{division}/crm/Accounts', waarvoor: 'relaties bij een openstaande post' },
];

/** De limiet uit `AGENTS.md` en SRC-007, hier alleen om hem naast de tekst te leggen. */
const LIMIET_PER_MINUUT = 60;
const LIMIET_PER_DAG = 5000;

async function main(): Promise<void> {
  kop('Exact Online-contract — publiek resourceoverzicht');

  /* --- 1. Is er inmiddels wél een machineleesbaar schema? ---------------- */

  const metadata = await ophalen(METADATA, { pin: 'publiek', statusIsAntwoord: true });
  const isEdmx = metadata.includes('<edmx:Edmx') || metadata.includes('<Schema ');
  if (isEdmx) {
    waarschuw(
      '$metadata levert nu wél een OData-schema op zonder inloggegevens. Dat is nieuws: deze controle ' +
        'kan dan van "bestaat het pad" naar "klopt elk veld", net als bij Mollie en Shopify.',
    );
  } else {
    info('$metadata is niet publiek (levert het inlogscherm) — alleen padcontrole mogelijk');
  }

  /* --- 2. Bestaan onze endpoints nog, en heten ze nog zo? ---------------- */

  const html = await ophalen(OVERZICHT, { pin: 'publiek' });

  // Elk gedocumenteerd pad staat als losse tabelcel in het overzicht. Bewust
  // op die vorm gematcht en niet op een losse zoekterm: `BankEntries` komt ook
  // in beschrijvende tekst voor, en dan zou de controle groen staan op een zin.
  const gedocumenteerd = new Set(
    [...html.matchAll(/<td>(\/api\/v1\/[^<]*)<\/td>/g)].map((m) => (m[1] ?? '').trim()),
  );

  if (gedocumenteerd.size === 0) {
    faal(
      'geen enkel `/api/v1/...`-pad gevonden in het overzicht. Ofwel Exact heeft de pagina anders ' +
        'opgemaakt, ofwel dit is niet de pagina. In beide gevallen toetst deze controle niets meer, ' +
        'en dat mag niet groen zijn.',
    );
    afsluiten('Exact Online-contract');
  }
  ok(`${gedocumenteerd.size} gedocumenteerde paden gelezen`);

  for (const { pad, waarvoor } of GEBRUIKTE_PADEN) {
    if (gedocumenteerd.has(pad)) {
      ok(`${pad} — ${waarvoor}`);
    } else {
      faal(
        `${pad} staat niet meer in Exact's resourceoverzicht (gebruikt voor: ${waarvoor}). ` +
          'Dit is het enige pad waarop deze software écht schrijft; een hernoemd endpoint valt daar stil.',
      );
    }
  }

  /* --- 3. Staat de limiet nog zoals wij hem hebben vastgelegd? ----------- */

  kop('De limiet die de vorm van het product bepaalt');

  // Geen harde controle: Exact publiceert de limiet in lopende tekst en niet in
  // een veld. Wat hier wél kan, is het getal naast de tekst leggen en de mens
  // laten kijken zodra het niet meer voorkomt.
  const noemtMinuut = new RegExp(`${LIMIET_PER_MINUUT}\\s*(calls|requests|aanroepen)`, 'i').test(html);
  const noemtDag = new RegExp(`${LIMIET_PER_DAG.toLocaleString('en-US')}|${LIMIET_PER_DAG}`).test(html);
  if (noemtMinuut || noemtDag) {
    ok(`het overzicht noemt de limieten die wij aanhouden (${LIMIET_PER_MINUUT}/min, ${LIMIET_PER_DAG}/dag)`);
  } else {
    info(
      `het overzicht noemt de limieten niet; ze staan in SRC-007 en in AGENTS.md ` +
        `(${LIMIET_PER_MINUUT}/min, ${LIMIET_PER_DAG}/dag per administratie). Niet automatisch te toetsen.`,
    );
  }

  afsluiten('Exact Online-contract');
}

await main();
