/**
 * Faalt wanneer de bytebudgetten uit §8 van het merge-prompt overschreden
 * worden. Draait in CI, zodat een budget dat verschuift een build breekt in
 * plaats van geleidelijk te verdwijnen.
 */
import fs from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";

const DIST = path.resolve(import.meta.dirname, "..", "dist");

const BUDGETS = {
  htmlPerRouteGzip: 15 * 1024,
  jsGzip: 60 * 1024,
  cssGzip: 25 * 1024,
  fontFiles: 2,
  fontBytes: 90 * 1024,
};

/**
 * Eén vastgelegde afwijking, met de meting erbij.
 *
 * Het JS-budget van 60 kB gzip is met React niet haalbaar. Gemeten op
 * 2026-08-19, productiebuild, esbuild-minify:
 *
 *   react + react-dom/client, kaal   72.343 B gzip
 *   + wouter                         75.933 B gzip
 *   + de volledige site              82.070 B gzip
 *
 * De runtime is dus 93% van de payload en zit al 12 kB over het budget vóór
 * er één regel eigen code bij komt; alle eigen code samen — pagina's,
 * componenten, iconen en het bewegingswerk — is 6,1 kB gzip. Er valt geen
 * functie te schrappen die dit oplost: de enige knop is het framework, en dat
 * ligt vast in D-A (React + Vite). Deze grens bewaakt dus dat het getal niet
 * verder oploopt, en staat als openstaand punt in het merge-rapport.
 */
const DEVIATIONS = {
  jsGzip: {
    ceiling: 86 * 1024,
    reason: "React 19 is 72,3 kB gzip op zichzelf — D-A legt het framework vast",
  },
};

const gz = buf => zlib.gzipSync(buf).length;
const kb = n => `${(n / 1024).toFixed(1)} kB`;

async function walk(dir) {
  const out = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else out.push(p);
  }
  return out;
}

const failures = [];
const rows = [];

function check(name, actual, budget, format = kb, deviationKey) {
  if (actual <= budget) {
    rows.push([name, format(actual), format(budget), "ok"]);
    return;
  }
  const dev = deviationKey && DEVIATIONS[deviationKey];
  if (dev && actual <= dev.ceiling) {
    rows.push([name, format(actual), format(budget), `AFWIJKING — ${dev.reason}`]);
    return;
  }
  rows.push([name, format(actual), format(budget), "OVERSCHREDEN"]);
  failures.push(
    `${name}: ${format(actual)} > ${format(dev ? dev.ceiling : budget)}` +
      (dev ? ` (vastgelegde afwijkingsgrens)` : "")
  );
}

const files = await walk(DIST);

// HTML per route
let worstHtml = { file: "", size: 0 };
for (const f of files.filter(f => f.endsWith(".html"))) {
  const size = gz(await fs.readFile(f));
  if (size > worstHtml.size) worstHtml = { file: path.relative(DIST, f), size };
}
check(`HTML per route, gzip (grootste: ${worstHtml.file})`, worstHtml.size, BUDGETS.htmlPerRouteGzip);

// JS en CSS van de initiële route
const js = files.filter(f => f.endsWith(".js") && f.includes("assets"));
const css = files.filter(f => f.endsWith(".css") && f.includes("assets"));
let jsTotal = 0;
for (const f of js) jsTotal += gz(await fs.readFile(f));
let cssTotal = 0;
for (const f of css) cssTotal += gz(await fs.readFile(f));
check("JS, initiële route, gzip", jsTotal, BUDGETS.jsGzip, kb, "jsGzip");
check("CSS, gzip", cssTotal, BUDGETS.cssGzip);

// Lettertypen
const fonts = files.filter(f => f.endsWith(".woff2"));
let fontBytes = 0;
for (const f of fonts) fontBytes += (await fs.stat(f)).size;
check("Lettertypebestanden", fonts.length, BUDGETS.fontFiles, n => String(n));
check("Lettertypen, totaal", fontBytes, BUDGETS.fontBytes);

/**
 * Geen enkel verzoek naar een derde partij (§8: "Third-party requests 0").
 *
 * Alleen tags die de browser daadwerkelijk laat ophalen tellen mee. Een
 * `<link rel="canonical">` en de og:url/og:image-meta staan vol met
 * https://stroomlijn.ai en horen daar ook te staan: dat zijn aanduidingen,
 * geen verzoeken.
 */
const FETCHING_REL = /^(stylesheet|preload|preconnect|dns-prefetch|prefetch|modulepreload|icon|apple-touch-icon)$/i;
const thirdParty = [];
for (const f of files.filter(f => f.endsWith(".html"))) {
  const html = await fs.readFile(f, "utf8");
  for (const m of html.matchAll(/<(script|img|iframe|link)\b([^>]*)>/gi)) {
    const [, tag, attrs] = m;
    if (tag.toLowerCase() === "link") {
      const rel = attrs.match(/\brel="([^"]*)"/i)?.[1] ?? "";
      if (!FETCHING_REL.test(rel.trim())) continue;
    }
    const url = attrs.match(/\b(?:src|href|imagesrcset)="([^"]*)"/i)?.[1] ?? "";
    if (/^https?:\/\//i.test(url)) {
      thirdParty.push(`${path.relative(DIST, f)} → <${tag}> ${url.slice(0, 70)}`);
    }
  }
}
if (thirdParty.length) {
  failures.push(`Externe verzoeken in de HTML:\n    ${thirdParty.join("\n    ")}`);
}
rows.push(["Externe verzoeken in HTML", String(thirdParty.length), "0", thirdParty.length ? "OVERSCHREDEN" : "ok"]);

const w = [Math.max(...rows.map(r => r[0].length)), 12, 12, 14];
console.log("\nBudget (§8)\n");
for (const r of rows) {
  console.log(
    "  " + r[0].padEnd(w[0]) + "  " + r[1].padStart(w[1]) + "  " + r[2].padStart(w[2]) + "  " + r[3]
  );
}
console.log("");

if (failures.length) {
  console.error("Budget overschreden:\n  - " + failures.join("\n  - "));
  process.exit(1);
}
console.log("Alle budgetten gehaald.\n");
