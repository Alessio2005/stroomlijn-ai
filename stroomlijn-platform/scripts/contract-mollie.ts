#!/usr/bin/env tsx
import { parse as parseYaml } from 'yaml';
import { MOLLIE_VELDGEBRUIK } from '../packages/connectors/src/mollieSettlements.js';
import { afsluiten, faal, info, kop, ok, ophalen, waarschuw } from './lib/contract.js';

/**
 * Toetst wat de Mollie-connector leest tegen Mollie's eigen OpenAPI 3.1-spec.
 *
 * ============================================================================
 * WAAROM DIT DE ENIGE MANIER IS
 * ============================================================================
 *
 * `GET /v2/settlements` is het endpoint waar dit hele product op staat, en het
 * is het endpoint dat **niemand kan sandboxen**. Mollie: *"all API endpoints
 * which are related to business operations, do not support test mode."*
 * Settlements horen daarbij. Een goedgekeurd account met een echte KvK verandert
 * daar niets aan — zie [G-4](../../docs/00_meta/MASTER_PROMPT_PHASE_12_TO_END.md).
 *
 * Er blijven dan twee wegen over: een echte uitbetaling op een echt account, of
 * de gepubliceerde specificatie als scheidsrechter. De eerste is buiten scope;
 * dit is de tweede.
 *
 * ============================================================================
 * DRIE UITKOMSTEN, EN HET VERSCHIL DOET ERTOE
 * ============================================================================
 *
 * **Gedeclareerd.** Het veld staat in het schema. Mollie belooft het.
 *
 * **Alleen in voorbeelden.** Het veld staat niet in `properties`, maar wél in
 * Mollie's eigen voorbeeldantwoorden. Dat is precies wat er op 2026-08-21 bleek
 * te gelden voor `settlementAmount`: het bestaat, wij hebben het nodig, en de
 * specificatie declareert het niet. Dat is een **waarschuwing** — het is een
 * afhankelijkheid zonder belofte, en die hoort zichtbaar te zijn.
 *
 * **Nergens.** Het veld komt in de hele specificatie niet voor. Dat is een
 * **fout**: dan lezen we iets wat we zelf verzonnen hebben. Aan de Shopify-kant
 * bleek precies dat het geval (`LineItem.totalTaxSet`), en geen enkele test zag
 * het, omdat de fixtures uit dezelfde lezing kwamen als de query.
 *
 * ============================================================================
 * WAT DIT NIET IS
 * ============================================================================
 *
 * Geen bewijs dat Mollie zich aan zijn eigen specificatie houdt, en geen
 * vervanging van de eerste begeleide echte run. Het corpus zegt dat zelf al bij
 * elke run, en dat blijft staan.
 */

/**
 * De commit waarop de specificatie vaststaat.
 *
 * **Niet `main`.** De specificatie kreeg op 2026-08-21 nog een commit; een
 * contract dat onder je handen verandert is geen contract, en een build die
 * vandaag iets anders toetst dan gisteren zonder dat iemand iets veranderde, is
 * geen bewaking.
 *
 * Verhogen is een bewuste handeling: haal de nieuwe SHA op, draai dit script, en
 * lees wat er veranderd is. Verschijnt er een nieuwe fout, dan heeft Mollie iets
 * gewijzigd en is dat nieuws — geen onderhoud.
 */
const SPEC_SHA = '48ca5ee2cc267c93c181ef2d23470e9daafd76fe';
const SPEC_URL = `https://raw.githubusercontent.com/mollie/openapi/${SPEC_SHA}/specs.yaml`;

interface Schema {
  readonly properties?: Record<string, unknown>;
  readonly allOf?: readonly Schema[];
  readonly $ref?: string;
  readonly [sleutel: string]: unknown;
}

/**
 * Vlakt `$ref` en `allOf` uit tot één verzameling eigenschapsnamen.
 *
 * OpenAPI beschrijft Mollie's settlement als `allOf: [entity-settlement-base,
 * { properties: { id, _links } }]`. Alleen naar `properties` op het bovenste
 * niveau kijken levert dan twee velden op in plaats van elf, en dat zou elke
 * controle hieronder zinloos groen maken.
 *
 * De `gezien`-verzameling is er tegen kringverwijzingen; die komen in echte
 * specificaties voor en een oneindige lus in een buildstap is een storing die
 * niemand meteen herkent.
 */
function eigenschappen(schema: Schema | undefined, schemas: Record<string, Schema>, gezien = new Set<string>()): Set<string> {
  const uit = new Set<string>();
  if (schema === undefined) return uit;

  if (typeof schema.$ref === 'string') {
    const naam = schema.$ref.split('/').pop() ?? '';
    if (gezien.has(naam)) return uit;
    gezien.add(naam);
    for (const veld of eigenschappen(schemas[naam], schemas, gezien)) uit.add(veld);
    return uit;
  }

  for (const naam of Object.keys(schema.properties ?? {})) uit.add(naam);
  for (const deel of schema.allOf ?? []) {
    for (const veld of eigenschappen(deel, schemas, gezien)) uit.add(veld);
  }
  return uit;
}

async function main(): Promise<void> {
  kop(`Mollie-contract — specs.yaml op ${SPEC_SHA.slice(0, 12)}`);

  const ruw = await ophalen(SPEC_URL, { pin: SPEC_SHA });
  const spec = parseYaml(ruw) as { openapi?: string; components?: { schemas?: Record<string, Schema> } };
  const schemas = spec.components?.schemas ?? {};

  if (spec.openapi === undefined) {
    faal('specs.yaml bevat geen `openapi`-veld — dit is geen OpenAPI-document.');
    afsluiten('Mollie-contract');
  }
  ok(`OpenAPI ${spec.openapi}, ${Object.keys(schemas).length} schema's`);

  /* --- 1. Bestaan de endpoints die de connector aanroept? ---------------- */

  const paden = Object.keys((spec as { paths?: Record<string, unknown> }).paths ?? {});
  const nodig = [
    '/v2/settlements',
    '/v2/settlements/{settlementId}',
    '/v2/settlements/{settlementId}/payments',
    '/v2/settlements/{settlementId}/refunds',
    '/v2/settlements/{settlementId}/chargebacks',
  ];
  for (const pad of nodig) {
    if (paden.includes(pad)) ok(`endpoint ${pad}`);
    else faal(`endpoint ${pad} staat niet in de specificatie`);
  }

  /* --- 2. Bestaat elk veld dat de connector leest? ----------------------- */

  kop('De velden die de connector leest');

  for (const [schemaNaam, velden] of Object.entries(MOLLIE_VELDGEBRUIK)) {
    const schema = schemas[schemaNaam];
    if (schema === undefined) {
      faal(`schema ${schemaNaam} bestaat niet in de specificatie`);
      continue;
    }

    const gedeclareerd = eigenschappen(schema, schemas);
    const ontbrekend: string[] = [];
    const alleenVoorbeeld: string[] = [];

    for (const veld of velden) {
      if (gedeclareerd.has(veld)) continue;
      // Niet gedeclareerd. Komt het elders in de specificatie voor — in een
      // voorbeeldantwoord bijvoorbeeld? Dan bestaat het wél, maar zonder
      // belofte. Bewust een tekstzoektocht op de hele specificatie en niet op
      // dit ene schema: een voorbeeld hangt aan een pad, niet aan een schema.
      if (new RegExp(`(^|[^A-Za-z])${veld}\\s*:`, 'm').test(ruw)) alleenVoorbeeld.push(veld);
      else ontbrekend.push(veld);
    }

    const gedekt = velden.length - ontbrekend.length - alleenVoorbeeld.length;
    if (ontbrekend.length === 0 && alleenVoorbeeld.length === 0) {
      ok(`${schemaNaam}: alle ${velden.length} gelezen velden zijn gedeclareerd`);
    } else {
      info(`${schemaNaam}: ${gedekt}/${velden.length} gedeclareerd`);
    }

    for (const veld of alleenVoorbeeld) {
      waarschuw(
        `${schemaNaam}.${veld} staat niet in het schema maar wel elders in de specificatie ` +
          '(Mollie toont het in zijn eigen voorbeelden). Wij hangen ervan af; Mollie belooft het niet.',
      );
    }
    for (const veld of ontbrekend) {
      faal(
        `${schemaNaam}.${veld} komt nergens in de specificatie voor. De connector leest een veld ` +
          'dat Mollie niet kent — dat is dezelfde fout als LineItem.totalTaxSet aan de Shopify-kant.',
      );
    }
  }

  /* --- 3. Vier decimalen in `periods`, twee op het hoogste niveau -------- */

  kop('De vorm van de bedragen');

  // Dit is het detail dat een handgeschreven fixture bijna altijd fout heeft en
  // een echte afrekening nooit: binnen `periods` levert Mollie bedragen met
  // **vier** decimalen ("86.1000", "0.3500"), terwijl `amount` bovenaan er twee
  // heeft. `parseMoney` moet allebei aankunnen; staat de fixture alleen op twee,
  // dan is die code nooit op vier geoefend.
  const vierDecimalen = /'\d+\.\d{4}'/.test(ruw) || /"\d+\.\d{4}"/.test(ruw);
  if (vierDecimalen) {
    ok('de specificatie toont bedragen met vier decimalen — `parseMoney` moet die aankunnen');
  } else {
    waarschuw(
      'geen enkel bedrag met vier decimalen gevonden in de specificatie. Ofwel Mollie is ermee ' +
        'gestopt, ofwel deze controle kijkt op de verkeerde plek. Beide zijn nieuws.',
    );
  }

  afsluiten('Mollie-contract');
}

await main();
