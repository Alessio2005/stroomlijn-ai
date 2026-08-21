#!/usr/bin/env node
/**
 * Eén merk, drie plekken: het tabblad, het beginscherm van een besturings-
 * systeem, en de zijbalk in de applicatie zelf.
 *
 * Het merk is niet hier bedacht. Het staat al op de site — `favicon.svg`, 316
 * bytes: een afgeronde vierkant in `#101113` met drie stromende lijnen in
 * `#E7E7E3`. Het ís letterlijk een stroomlijn, het blijft klein leesbaar, en
 * het is al het merk van het bedrijf. Dit script leidt alle bestanden dáár uit
 * af in plaats van er een tweede naast te tekenen. Als het merk het niet
 * uithoudt op 48 px, verbeter je het één keer op de site en draai je dit
 * opnieuw.
 *
 * ## Waarom de uitvoer in versiebeheer staat
 *
 * `Dockerfile.web` bouwt het dashboard. Sharp daaraan toevoegen zou een native
 * afhankelijkheid in dat image zetten om zes bestanden te maken die nooit
 * veranderen. De bestanden zijn de bron in het image; dit script is de bron van
 * de bestanden. Zelfde afweging als DEC-021 voor de lettertypen.
 *
 * ## Waarom sharp uit de site-map komt
 *
 * Sharp is al een devDependency van `stroomlijn-website` en wordt daar gebruikt
 * door `build-images.mjs`. Het platform heeft hem niet nodig — behalve hier, één
 * keer, buiten elke build om. Hem daar toevoegen zou een native binary in een
 * dependencytree zetten die verder niets met beeld doet. Draai dit script dus
 * ná `npm install`; hij zegt het zelf als sharp ontbreekt.
 *
 * ## De maskable-variant en waarom die anders is
 *
 * Android legt zijn eigen masker over het icoon (cirkel, squircle, druppel —
 * de fabrikant kiest) en iOS legt er een superellips overheen. Een bron die
 * zelf al afgerond is, wordt dus twee keer afgerond en houdt aan elke rand een
 * lichte sliver over. De maskable-bron is daarom een **vierkant tot de rand**,
 * zonder `rx`, met het merk binnen de veilige cirkel van 80 %. De favicon houdt
 * zijn `rx` juist wél: die wordt door niemand gemaskeerd.
 *
 * Gebruik:
 *   node scripts/build-icons.mjs           bouwen en wegschrijven
 *   node scripts/build-icons.mjs --check   alleen controleren of ze kloppen
 */

import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BRON = join(REPO, 'stroomlijn-website', 'client', 'public', 'favicon.svg');
const DOEL = join(REPO, 'stroomlijn-platform', 'apps', 'web', 'public');

/**
 * De tweede bestemming: de desktopschil.
 *
 * Bewust dezelfde bron en hetzelfde script, en niet een tweede iconenpijp naast
 * deze. Eén bedrijf, één merk — en een merk dat op twee plekken wordt afgeleid,
 * loopt uiteen op de dag dat iemand er één bijwerkt. `design-drift.mjs`
 * vergelijkt de uitvoer van beide bestemmingen met de bron.
 */
const DOEL_DESKTOP = join(REPO, 'stroomlijn-platform', 'apps', 'desktop', 'src-tauri', 'icons');

/** De inktkleur van de site. Het icoon is het *bedrijf*, niet het werkblad. */
const INKT = '#101113';

/**
 * De drie lijnen, letterlijk uit `favicon.svg`.
 *
 * Bewust overgeschreven en niet geparseerd: een SVG-parser hier zou een
 * afhankelijkheid zijn, en dit zijn drie regels die één keer per jaar wijzigen.
 * De controle hieronder faalt wanneer ze uit elkaar lopen, dus het overtypen
 * kan niet stilzwijgend verouderen.
 */
const LIJNEN = [
  'M12 21C30 21 38 30 53 31.4',
  'M12 32h32',
  'M12 43c18 0 26-9 41-10.4',
];
const LIJNDIKTE = 5;
const LIJNKLEUR = '#E7E7E3';

/**
 * De omhullende cirkel van het merk in het 64-eenheden-stelsel van de bron.
 *
 * De lijnen lopen van x 12 tot 53 en van y 21 tot 43; daar komt de halve
 * lijndikte (2,5) omheen vanwege de ronde uiteinden. Middelpunt (32,5 · 32),
 * halve breedte 23, halve hoogte 13,5, dus straal sqrt(23² + 13,5²) ≈ 26,67.
 *
 * Uitgerekend en niet geschat: het is de enige getal in dit bestand waar een
 * fout zichtbaar wordt op het beginscherm van iemand anders.
 */
const MERK = { cx: 32.5, cy: 32, straal: Math.sqrt(23 ** 2 + 13.5 ** 2) };

/**
 * De bestanden, met de reden dat elk bestaat.
 *
 * Geen `screenshots` en geen extra maten: een manifest met een screenshot moet
 * dat beeld labelen als voorbeeldweergave (website.md regel 2) en daar is in een
 * manifest geen plek voor. Liever niets dan een onbelabeld productbeeld.
 */
const BESTANDEN = [
  { naam: 'icon-192.png', maat: 192, vorm: 'afgerond', waarvoor: 'Android-beginscherm' },
  { naam: 'icon-512.png', maat: 512, vorm: 'afgerond', waarvoor: 'splash en lijstweergaven' },
  { naam: 'icon-maskable-512.png', maat: 512, vorm: 'maskable', waarvoor: 'Android adaptive icons' },
  { naam: 'apple-touch-icon.png', maat: 180, vorm: 'vierkant', waarvoor: 'iOS-beginscherm' },
];

/* -------------------------------------------------------------------------- */

/** Het merk op een vlak van `maat`, in een van de drie vormen. */
function svgVoor(maat, vorm) {
  const schaal = maat / 64;
  const achtergrond =
    vorm === 'afgerond'
      ? `<rect width="${maat}" height="${maat}" rx="${14 * schaal}" fill="${INKT}"/>`
      : `<rect width="${maat}" height="${maat}" fill="${INKT}"/>`;

  // Bij `maskable` moet het merk binnen de veilige cirkel van 80 % passen: een
  // cirkel met een straal van 40 % van de zijde, om het middelpunt. Bij de
  // andere twee vormen houdt het merk de verhouding van de bron.
  const k = vorm === 'maskable' ? (0.4 * maat) / MERK.straal : schaal;

  const paden = LIJNEN.map((d) => `<path d="${d}"/>`).join('');
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${maat}" height="${maat}" viewBox="0 0 ${maat} ${maat}">` +
      achtergrond +
      `<g transform="translate(${maat / 2} ${maat / 2}) scale(${k}) translate(${-MERK.cx} ${-MERK.cy})" ` +
      `stroke="${LIJNKLEUR}" stroke-width="${LIJNDIKTE}" stroke-linecap="round" fill="none">${paden}</g>` +
      '</svg>',
    'utf8',
  );
}

/**
 * Een ICO met één of meer PNG's erin.
 *
 * Meerdere maten sinds 2026-08-21, want Windows kiest zelf welke hij pakt: 16 px
 * in de titelbalk, 32 px op de taakbalk, 48 px in Verkenner en 256 px in de
 * grote-pictogrammenweergave en bij de installer. Eén maat leveren betekent dat
 * Windows de rest zelf schaalt, en dat is precies waar een logo er goedkoop uit
 * gaat zien.
 *
 * Handgeschreven, want het is een header van 22 bytes en het alternatief is een
 * afhankelijkheid. Elke Windows sinds Vista leest een PNG binnen een ICO; de
 * oudere BMP-vorm met zijn omgekeerde regelvolgorde en AND-masker is precies het
 * soort bestand waar niemand later nog iets van begrijpt.
 */
function icoMet(afbeeldingen) {
  const aantal = afbeeldingen.length;
  const kop = Buffer.alloc(6 + 16 * aantal);
  kop.writeUInt16LE(0, 0); // gereserveerd
  kop.writeUInt16LE(1, 2); // 1 = icoon
  kop.writeUInt16LE(aantal, 4);

  // De PNG's beginnen achter de kop en alle directory-ingangen.
  let verschuiving = 6 + 16 * aantal;
  afbeeldingen.forEach(({ png, maat }, i) => {
    const o = 6 + 16 * i;
    kop.writeUInt8(maat === 256 ? 0 : maat, o + 0); // breedte, 0 betekent 256
    kop.writeUInt8(maat === 256 ? 0 : maat, o + 1); // hoogte
    kop.writeUInt8(0, o + 2); // aantal kleuren in het palet: 0 = geen palet
    kop.writeUInt8(0, o + 3); // gereserveerd
    kop.writeUInt16LE(1, o + 4); // kleurvlakken
    kop.writeUInt16LE(32, o + 6); // bits per pixel
    kop.writeUInt32LE(png.length, o + 8);
    kop.writeUInt32LE(verschuiving, o + 12);
    verschuiving += png.length;
  });

  return Buffer.concat([kop, ...afbeeldingen.map((a) => a.png)]);
}

const BUDGET = 120 * 1024;

async function main() {
  const controleren = process.argv.includes('--check');

  let sharp;
  try {
    sharp = createRequire(join(REPO, 'stroomlijn-website', 'package.json'))('sharp');
  } catch {
    process.stderr.write(
      'sharp is niet gevonden. Hij is een devDependency van stroomlijn-website;\n' +
        'draai daar eerst `npm install`.\n',
    );
    process.exit(1);
  }

  if (!existsSync(BRON)) {
    process.stderr.write(`De bron ontbreekt: ${BRON}\n`);
    process.exit(1);
  }
  const bron = readFileSync(BRON);

  // Het merk in dit script naast het merk op de site. Loopt het uiteen, dan
  // klopt de afleiding niet meer en zijn de PNG's een ander logo dan de favicon.
  const bronTekst = bron.toString('utf8');
  for (const d of LIJNEN) {
    if (!bronTekst.includes(d)) {
      process.stderr.write(
        `De lijn "${d}" staat niet meer in favicon.svg. Werk LIJNEN in dit script bij,\n` +
          'of draai het icoon terug — twee merken is geen merk.\n',
      );
      process.exit(1);
    }
  }

  mkdirSync(DOEL, { recursive: true });
  const geschreven = [];

  /** Schrijft, of vergelijkt bij `--check`. */
  const leg = (naam, inhoud, map = DOEL) => {
    const pad = join(map, naam);
    if (controleren) {
      if (!existsSync(pad) || !readFileSync(pad).equals(inhoud)) {
        process.stderr.write(`${naam} loopt niet gelijk met de bron. Draai: node scripts/build-icons.mjs\n`);
        process.exitCode = 1;
        return;
      }
    } else {
      writeFileSync(pad, inhoud);
    }
    geschreven.push({ naam: map === DOEL ? naam : `desktop/${naam}`, bytes: inhoud.length });
  };

  // 1. De vector, byte voor byte gelijk aan de site. `design-drift.mjs`
  //    vergelijkt hem, om dezelfde reden als de twee woff2-bestanden: wie er
  //    één vervangt, denkt niet aan de ander.
  leg('favicon.svg', bron);

  /**
   * De PNG-instellingen, en waarom ze zo staan.
   *
   * Het merk is twee kleuren plus de antialiasing van de randen. Een palet van
   * 32 kleuren dekt dat ruim en houdt het bestand een orde van grootte kleiner:
   * gemeten op 512 px is dit **3 040 bytes** tegen **56 670** met de standaard
   * `effort` en zonder paletgrootte. Datzelfde budget is anders in zijn eentje op.
   *
   * `effort: 10` is de dure kant van de encoder. Dat mag: dit draait één keer
   * met de hand en nooit in een build.
   */
  const pngOpties = { compressionLevel: 9, effort: 10, palette: true, colours: 32 };

  // 2. De rasterbestanden.
  //
  //    `density` schaalt de SVG vóór het rasteren: bij 600 wordt een vlak van
  //    512 px eerst op 4 266 px getekend. De `resize` daarna is dus geen
  //    formaliteit maar de helft van het recept — zonder hem schrijf je een
  //    afbeelding van 4 266 px weg (gemeten: 34 923 bytes in plaats van 3 040)
  //    en dat vreet het hele iconenbudget op. Mét hem krijg je de scherpte van
  //    supersampling op de ronde uiteinden.
  for (const { naam, maat, vorm } of BESTANDEN) {
    let pijp = sharp(svgVoor(maat, vorm), { density: 600 }).resize(maat, maat);
    // iOS accepteert geen doorzichtigheid op het beginscherm en zet er zwart
    // achter waar hij die vindt. Het vlak is toch al dekkend inkt, dus dit
    // kost niets en sluit een verrassing uit.
    if (vorm === 'vierkant') pijp = pijp.flatten({ background: INKT });
    leg(naam, await pijp.png(pngOpties).toBuffer());
  }

  // 3. De .ico voor de browser. Eén maat, want een tabblad dat hier terechtkomt
  //    heeft geen SVG-ondersteuning en dan is 32 px genoeg.
  const ico32 = await sharp(svgVoor(32, 'afgerond'), { density: 600 }).resize(32, 32).png(pngOpties).toBuffer();
  leg('favicon.ico', icoMet([{ png: ico32, maat: 32 }]));

  /* ------------------------------------------------------------------------ */
  /*  4. De desktopschil                                                       */
  /* ------------------------------------------------------------------------ */

  /**
   * Dezelfde bron, dezelfde vorm, andere maten — en dat is het hele punt.
   *
   * DEC-026 laat een downloadbare Windows- en Linux-applicatie toe, en de eerste
   * manier waarop zoiets er los van het product uit gaat zien, is een tweede
   * iconenpijp. Die is er dus niet: dit zijn dezelfde regels uit dezelfde
   * `favicon.svg`, afgeleid in hetzelfde script, gecontroleerd door dezelfde
   * `--check`.
   *
   * **De maten volgen het besturingssysteem en niet onze smaak.** Windows kiest
   * zelf welke hij uit de ICO pakt: 16 in de titelbalk, 32 op de taakbalk, 48 in
   * Verkenner, 256 bij grote pictogrammen en in de installer. Linux-omgevingen
   * lezen losse PNG's; 32 en 128 zijn de maten die `.desktop`-launchers
   * gebruiken, 256 en 512 die van een appoverzicht.
   *
   * Vorm `afgerond` en niet `maskable`: op een bureaublad wordt niets bijgesneden
   * tot een cirkel, en het merk hoort daar de verhouding van de bron te houden.
   */
  /**
   * De desktopiconen krijgen een **8-bits** palet, de webiconen niet.
   *
   * Gevonden door de echte Tauri-build op 2026-08-21, in twee stappen, en geen
   * van beide was zichtbaar door naar het bestand te kijken:
   *
   *     failed to decode icon icons/icon.ico: Unsupported PNG bit depth: Four
   *     failed to decode icon icons/icon.ico: Unsupported PNG color type: Indexed
   *
   * De webiconen gebruiken `palette: true, colours: 32`. De encoder kiest daar
   * een paletdiepte van 4 bits bij, elke browser leest dat prima, en het scheelt
   * een factor drie. **Tauri's icoondecoder wil geen palet en geen 4 bits** — hij
   * verlangt echte RGBA (kleurtype 6, 8 bits per kanaal).
   *
   * `palette: false` levert dat. De prijs op 512 px is 11 338 tegen 3 039 bytes.
   * Ruim binnen het budget, en het alternatief is een build die omvalt met een
   * melding die pas verschijnt als je werkelijk bouwt.
   *
   * Dit is precies waarom fase 15 een echte compiler nodig had en niet alleen
   * een goed gelezen documentatiepagina.
   */
  const pngOptiesDesktop = { compressionLevel: 9, effort: 10, palette: false };

  mkdirSync(DOEL_DESKTOP, { recursive: true });

  const desktopPngs = new Map();
  for (const maat of [32, 128, 256, 512]) {
    const png = await sharp(svgVoor(maat, 'afgerond'), { density: 600 })
      .resize(maat, maat)
      .png(pngOptiesDesktop)
      .toBuffer();
    desktopPngs.set(maat, png);
    leg(`${maat}x${maat}.png`, png, DOEL_DESKTOP);
  }

  // Tauri verwacht deze naam voor het venstericoon op Linux; 256 px is wat een
  // moderne desktopomgeving daar wil.
  const png256 = desktopPngs.get(256);
  if (png256 !== undefined) leg('icon.png', png256, DOEL_DESKTOP);

  // De ICO met alle maten die Windows kan kiezen.
  const icoDelen = [];
  for (const maat of [16, 32, 48, 64, 256]) {
    const png =
      desktopPngs.get(maat) ??
      (await sharp(svgVoor(maat, 'afgerond'), { density: 600 })
        .resize(maat, maat)
        .png(pngOptiesDesktop)
        .toBuffer());
    icoDelen.push({ png, maat });
  }
  leg('icon.ico', icoMet(icoDelen), DOEL_DESKTOP);

  const totaal = geschreven.reduce((som, b) => som + b.bytes, 0);
  process.stdout.write(`\nMerk — ${controleren ? 'gecontroleerd' : 'afgeleid'} uit ${'client/public/favicon.svg'}\n\n`);
  for (const { naam, bytes } of geschreven) {
    process.stdout.write(`  ${naam.padEnd(24)} ${String(bytes).padStart(6)} bytes\n`);
  }
  process.stdout.write(`  ${'totaal'.padEnd(24)} ${String(totaal).padStart(6)} bytes\n\n`);

  /**
   * Het budget.
   *
   * Fase 11 zette 60 kB voor de zes webiconen. Fase 15 zet er zes desktop-
   * bestanden naast, waaronder een 512 px PNG en een ICO met vijf maten erin —
   * dus het budget gaat naar 120 kB. Verhoogd met een reden en niet omdat het
   * niet paste: een icoon dat groter wordt dan de code die het toont, is een
   * icoon dat iets anders doet.
   */
  if (totaal > BUDGET) {
    process.stderr.write(`De iconen zijn samen ${totaal} bytes; het budget is ${BUDGET}.\n`);
    process.exit(1);
  }
}

await main();

