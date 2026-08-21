#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Schrijft `client/src/releases.json` uit de installers die werkelijk gebouwd
 * zijn.
 *
 * ============================================================================
 * WAAROM DIT BESTAAT
 * ============================================================================
 *
 * De downloadpagina mag geen bestandsnaam bevatten die iemand heeft ingetypt.
 * Tauri noemt zijn uitvoer `Stroomlijn_1.0.0_x64-setup.exe` — mét versienummer
 * — dus elke handmatige link is precies één release lang goed, en daarna een
 * 404 op de pagina waar iemand het product wil krijgen.
 *
 * Dit script leest de bundelmap, berekent de SHA-256 opnieuw (niet overnemen
 * uit een ander bestand: dan controleer je je eigen kopieerwerk) en schrijft
 * het manifest. Wat er niet gebouwd is, komt er niet in.
 *
 * ============================================================================
 * ONDERTEKENING
 * ============================================================================
 *
 * `--ondertekend` markeert de Windows-bestanden als getekend. De CI-stap zet die
 * vlag alleen wanneer het certificaat-secret er werkelijk was. Standaard staat
 * hij dus op **niet ondertekend**, en dan zet de pagina de SmartScreen-
 * waarschuwing erbij.
 *
 * Die kant op is de veilige kant: te veel waarschuwen kost een zin, te weinig
 * waarschuwen kost het vertrouwen van iemand die net "Toch uitvoeren" moest
 * aanklikken op software die zijn boekhouding aanraakt.
 *
 * Gebruik:
 *   node scripts/write-releases.mjs <bundelmap> --versie 1.0.0 [--basis-url ...] [--ondertekend]
 */

const HIER = dirname(fileURLToPath(import.meta.url));
const DOEL = resolve(HIER, "..", "client", "src", "releases.json");

/** Welke bestandssoort hoort bij welke extensie, en op welk platform. */
const SOORTEN = {
  ".exe": { platform: "windows", soort: "NSIS-installer" },
  ".msi": { platform: "windows", soort: "MSI-pakket" },
  ".AppImage": { platform: "linux", soort: "AppImage" },
  ".deb": { platform: "linux", soort: "Debian-pakket" },
};

/** Alles onder een map, plat. Tauri nestelt per bundelsoort. */
function alleBestanden(map) {
  const uit = [];
  for (const naam of readdirSync(map)) {
    const pad = join(map, naam);
    if (statSync(pad).isDirectory()) uit.push(...alleBestanden(pad));
    else uit.push(pad);
  }
  return uit;
}

function main() {
  const argv = process.argv.slice(2);
  const map = argv.find((a) => !a.startsWith("--"));
  const vlag = (naam) => {
    const i = argv.indexOf(`--${naam}`);
    return i === -1 ? undefined : argv[i + 1];
  };

  if (map === undefined) {
    process.stderr.write(
      "\nGeef de bundelmap op.\n" +
        "  node scripts/write-releases.mjs ../stroomlijn-platform/apps/desktop/src-tauri/target/release/bundle --versie 1.0.0\n\n",
    );
    process.exit(1);
  }

  const versie = vlag("versie");
  if (versie === undefined) {
    process.stderr.write("\n--versie ontbreekt. Zonder versienummer is een release geen release.\n\n");
    process.exit(1);
  }

  const basisUrl = (vlag("basis-url") ?? "/downloads").replace(/\/+$/, "");
  const ondertekend = argv.includes("--ondertekend");

  const bestanden = [];
  for (const pad of alleBestanden(map)) {
    const ext = extname(pad);
    const soort = SOORTEN[ext];
    if (soort === undefined) continue;

    const inhoud = readFileSync(pad);
    const bestandsnaam = pad.split(/[\\/]/).pop() ?? "";
    bestanden.push({
      platform: soort.platform,
      soort: soort.soort,
      bestandsnaam,
      url: `${basisUrl}/${bestandsnaam}`,
      bytes: inhoud.length,
      sha256: createHash("sha256").update(inhoud).digest("hex"),
      // Alleen Windows kent SmartScreen; op Linux zegt "ondertekend" iets anders
      // (pakketsignatuur) en dat doen we niet, dus daar is de vlag onwaar en
      // toont de pagina er ook niets over.
      ondertekend: soort.platform === "windows" ? ondertekend : false,
    });
  }

  if (bestanden.length === 0) {
    process.stderr.write(
      `\nGeen installers gevonden onder ${map}.\n` +
        "Een leeg manifest schrijven zou de vorige release wegvagen zonder dat iemand\n" +
        "het merkt — dat is erger dan geen manifest. Er wordt niets weggeschreven.\n\n",
    );
    process.exit(1);
  }

  // Vaste volgorde, zodat het manifest tussen twee builds alleen verschilt waar
  // er werkelijk iets veranderd is. Een diff vol herschikkingen leest niemand.
  bestanden.sort((a, b) => a.platform.localeCompare(b.platform) || a.soort.localeCompare(b.soort));

  const manifest = {
    $commentaar: [
      "GEGENEREERD door stroomlijn-website/scripts/write-releases.mjs.",
      "Niet met de hand bijwerken: de bestandsnamen dragen het versienummer en",
      "de SHA-256 hoort van dezelfde build te komen als het bestand.",
    ],
    versie,
    uitgebrachtOp: new Date().toISOString().slice(0, 10),
    bestanden,
  };

  writeFileSync(DOEL, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

  process.stdout.write(`\nManifest geschreven — versie ${versie}, ${bestanden.length} bestand(en)\n\n`);
  for (const b of bestanden) {
    const mb = (b.bytes / (1024 * 1024)).toFixed(1);
    const teken = b.platform === "windows" ? (b.ondertekend ? "ondertekend" : "NIET ondertekend") : "";
    process.stdout.write(`  ${b.bestandsnaam.padEnd(46)} ${mb.padStart(6)} MB  ${teken}\n`);
  }
  if (!ondertekend && bestanden.some((b) => b.platform === "windows")) {
    process.stdout.write(
      "\n  ! De Windows-installers zijn niet ondertekend. De downloadpagina zet daar\n" +
        "    de SmartScreen-waarschuwing bij. Zie founder_checklist.md.\n",
    );
  }
  process.stdout.write("\n");
}

main();
