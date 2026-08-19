/**
 * Beeldpijplijn — vier bronnen, acht slots.
 *
 * De bronbestanden in assets/img/ zijn 1920x947 JPEG's met echte
 * compressieschade in de donkere verlopen (beam.jpg is 47 kB voor dat formaat).
 * Vergroten alleen maakt die schade groter, dus de volgorde is: herstellen,
 * lichter graderen, en pas daarna schalen.
 *
 * Uitvoer staat in client/public/img/ en staat NIET in versiebeheer: het is
 * afleidbaar uit de bron. Draait opnieuw alleen wanneer bron of recept wijzigt
 * (zie manifest.json).
 */
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC_DIR = path.join(ROOT, "assets", "img");
const OUT_DIR = path.join(ROOT, "client", "public", "img");
const MANIFEST = path.join(OUT_DIR, "manifest.json");

const WIDTHS = [640, 960, 1280, 1920, 2560, 3840];

/** AVIF-kwaliteit per breedte. Groter beeld mag meer bytes, maar niet onbeperkt. */
const AVIF_QUALITY = { 640: 52, 960: 50, 1280: 48, 1920: 45, 2560: 40, 3840: 36 };
const WEBP_QUALITY = { 640: 74, 960: 72, 1280: 70, 1920: 68, 2560: 62, 3840: 56 };
const JPEG_QUALITY = { 640: 78, 960: 76, 1280: 74, 1920: 72, 2560: 66, 3840: 60 };

/** Bytebudget voor AVIF (§8). Overschrijding is een fout, geen waarschuwing. */
const AVIF_BUDGET = { 1920: 120 * 1024, 3840: 260 * 1024 };

/**
 * Acht slots op vier bronnen. Elk slot krijgt een eigen uitsnede en gradatie,
 * zodat twee pagina's nooit hetzelfde beeld tonen.
 *
 * crop      deel van de bron dat overblijft, als fractie {left,top,width,height}
 * lift      optelling bij het zwartpunt (0..1) — tilt de schaduwen op
 * gain      vermenigvuldiging van het contrast
 * gamma     >1 haalt de middentonen omhoog
 * grain     korrel tegen banding, 0..1
 */
const SLOTS = [
  {
    name: "home-hero",
    source: "hero",
    crop: { left: 0.06, top: 0.0, width: 0.94, height: 1.0 },
    lift: 0.1,
    gain: 1.04,
    gamma: 1.24,
    grain: 0.5,
    alt: "",
    use: "/ — hero",
  },
  {
    name: "home-model",
    source: "flow",
    crop: { left: 0.0, top: 0.05, width: 0.72, height: 0.9 },
    lift: 0.09,
    gain: 1.02,
    gamma: 1.2,
    grain: 0.45,
    alt: "",
    use: "/ — sectie Het model",
  },
  {
    name: "home-exception",
    source: "beam",
    crop: { left: 0.2, top: 0.0, width: 0.8, height: 1.0 },
    lift: 0.11,
    gain: 1.08,
    gamma: 1.26,
    grain: 0.75,
    alt: "",
    use: "/ — sectie Afwijkingen",
  },
  {
    name: "home-cta",
    source: "texture-curve",
    crop: { left: 0.22, top: 0.1, width: 0.78, height: 0.9 },
    lift: 0.07,
    gain: 1.0,
    gamma: 1.14,
    grain: 0.5,
    alt: "",
    use: "/ — afsluitende CTA",
  },
  {
    name: "hero-hoe-het-werkt",
    source: "flow",
    crop: { left: 0.3, top: 0.12, width: 0.7, height: 0.8 },
    lift: 0.1,
    gain: 1.05,
    gamma: 1.22,
    grain: 0.45,
    alt: "",
    use: "/hoe-het-werkt — hero",
  },
  {
    name: "hero-uitzonderingen",
    source: "beam",
    crop: { left: 0.0, top: 0.08, width: 0.62, height: 0.84 },
    lift: 0.12,
    gain: 1.06,
    gamma: 1.28,
    grain: 0.75,
    alt: "",
    use: "/uitzonderingen — hero",
  },
  {
    name: "hero-integraties",
    source: "texture-curve",
    crop: { left: 0.0, top: 0.0, width: 0.66, height: 1.0 },
    lift: 0.1,
    gain: 1.03,
    gamma: 1.2,
    grain: 0.5,
    alt: "",
    use: "/integraties — hero",
  },
  {
    name: "hero-beveiliging",
    source: "hero",
    crop: { left: 0.0, top: 0.14, width: 0.58, height: 0.86 },
    lift: 0.08,
    gain: 1.02,
    gamma: 1.16,
    grain: 0.5,
    alt: "",
    use: "/beveiliging — hero",
  },
];

/** Het recept zit in de hash, zodat een gewijzigde gradatie opnieuw rendert. */
const RECIPE_VERSION = 3;

async function sourceFingerprint() {
  const names = [...new Set(SLOTS.map(s => s.source))].sort();
  const hash = createHash("sha256");
  hash.update(String(RECIPE_VERSION));
  hash.update(JSON.stringify(SLOTS));
  hash.update(JSON.stringify({ WIDTHS, AVIF_QUALITY, WEBP_QUALITY, JPEG_QUALITY }));
  for (const n of names) {
    hash.update(await fs.readFile(path.join(SRC_DIR, `${n}.jpg`)));
  }
  return hash.digest("hex");
}

/**
 * Herstellen en lichter graderen, op de oorspronkelijke resolutie. Pas daarna
 * schalen — anders vergroot je de artefacten die je juist wilde wegwerken.
 */
async function repairAndGrade(slot) {
  const file = path.join(SRC_DIR, `${slot.source}.jpg`);
  const meta = await sharp(file).metadata();
  const box = {
    left: Math.round(slot.crop.left * meta.width),
    top: Math.round(slot.crop.top * meta.height),
    width: Math.round(slot.crop.width * meta.width),
    height: Math.round(slot.crop.height * meta.height),
  };

  const base = await sharp(file)
    .extract(box)
    // Mediaanfilter tegen JPEG-ruis in de donkere helft. Radius 1 haalt de
    // blokkerigheid weg zonder de lichtstrepen zacht te maken.
    .median(1)
    // lift/gain: y = gain*x + lift. Tilt het zwartpunt op zodat het beeld niet
    // in het zwart wegvalt zodra de gradient-overlay eroverheen gaat.
    .linear(slot.gain, slot.lift * 255)
    // Gamma haalt de middentonen omhoog: het beeld draagt zichzelf.
    .gamma(slot.gamma)
    .modulate({ saturation: 0 })
    .toColorspace("b-w")
    .toFormat("png")
    .toBuffer();

  const { width, height } = await sharp(base).metadata();

  // Korrel verbergt banding beter dan meer blur. Gaussische ruis, zwak
  // doorgevoerd met soft-light zodat de zwarten niet grijs worden.
  const noise = await sharp({
    create: {
      width,
      height,
      channels: 3,
      background: "#808080",
      noise: { type: "gaussian", mean: 128, sigma: 10 + slot.grain * 12 },
    },
  })
    .toColorspace("b-w")
    .png()
    .toBuffer();

  return sharp(base)
    .composite([{ input: noise, blend: "soft-light" }])
    .toColorspace("b-w")
    .png()
    .toBuffer();
}

async function writeVariants(slot, graded, report) {
  const meta = await sharp(graded).metadata();
  const targetW = 3840;
  const scale = targetW / meta.width;

  // Eén keer opschalen naar de grootste maat, daarna terugschalen. Lanczos3.
  const upscaled = await sharp(graded)
    .resize(targetW, Math.round(meta.height * scale), {
      kernel: "lanczos3",
      fit: "fill",
    })
    // Na het opschalen één keer verscherpen; anders oogt 3840 wattig.
    .sharpen({ sigma: 0.7, m1: 0.4, m2: 0.9 })
    .png()
    .toBuffer();

  const files = [];
  for (const w of WIDTHS) {
    const h = Math.round((w / targetW) * Math.round(meta.height * scale));
    const resized = await sharp(upscaled)
      .resize(w, h, { kernel: "lanczos3", fit: "fill" })
      .toBuffer();

    for (const [ext, opts] of [
      ["avif", { quality: AVIF_QUALITY[w], effort: 6, chromaSubsampling: "4:2:0" }],
      ["webp", { quality: WEBP_QUALITY[w], effort: 5 }],
      ["jpg", { quality: JPEG_QUALITY[w], progressive: true, mozjpeg: true }],
    ]) {
      const out = path.join(OUT_DIR, `${slot.name}-${w}.${ext}`);
      const buf = await sharp(resized)
        [ext === "jpg" ? "jpeg" : ext](opts)
        .toBuffer();
      await fs.writeFile(out, buf);
      files.push({ file: path.basename(out), width: w, height: h, bytes: buf.length });

      if (ext === "avif" && AVIF_BUDGET[w] && buf.length > AVIF_BUDGET[w]) {
        throw new Error(
          `Budget overschreden: ${path.basename(out)} is ${buf.length} B, ` +
            `maximum is ${AVIF_BUDGET[w]} B. Snijd de uitsnede krapper — ` +
            `verlaag de kwaliteit niet.`
        );
      }
    }
  }
  report.push({ slot: slot.name, source: slot.source, use: slot.use, files });
}

/** og:image — 1200x630 uit de gegradeerde hero, met het woordmerk erop. */
async function writeOgImage(graded) {
  const wordmark = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
       <g fill="none" stroke="#E7E7E3" stroke-width="7" stroke-linecap="round">
         <path d="M70 452 C 116 452, 137 475, 175 478"/>
         <path d="M70 480 H 152"/>
         <path d="M70 508 C 116 508, 137 486, 175 481"/>
       </g>
       <text x="196" y="497" font-family="Manrope, DejaVu Sans, sans-serif"
             font-size="54" font-weight="700" letter-spacing="-3" fill="#E7E7E3">stroomlijn</text>
       <text x="70" y="560" font-family="DM Sans, DejaVu Sans, sans-serif"
             font-size="25" fill="#B4B6B2">Afletteren en uitzonderingen voor Nederlandse webshops</text>
     </svg>`
  );
  const buf = await sharp(graded)
    .resize(1200, 630, { fit: "cover", position: "right" })
    .linear(1, 8)
    .composite([
      {
        input: Buffer.from(
          `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
             <rect width="1200" height="630" fill="#101113" opacity="0.42"/>
           </svg>`
        ),
        blend: "over",
      },
      { input: wordmark, blend: "over" },
    ])
    .jpeg({ quality: 82, progressive: true, mozjpeg: true })
    .toBuffer();
  await fs.writeFile(path.join(OUT_DIR, "og-image.jpg"), buf);
  return buf.length;
}

/** apple-touch-icon: hetzelfde merkteken, 180x180, op grafiet. */
async function writeAppleTouchIcon() {
  const svg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="180">
       <rect width="180" height="180" fill="#101113"/>
       <g fill="none" stroke="#E7E7E3" stroke-width="13" stroke-linecap="round">
         <path d="M40 62 C 90 62, 112 88, 143 91"/>
         <path d="M40 90 H 130"/>
         <path d="M40 118 C 90 118, 112 94, 143 89"/>
       </g>
     </svg>`
  );
  const buf = await sharp(svg).png({ compressionLevel: 9 }).toBuffer();
  await fs.writeFile(path.join(ROOT, "client", "public", "apple-touch-icon.png"), buf);
  return buf.length;
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  const fingerprint = await sourceFingerprint();

  try {
    const prev = JSON.parse(await fs.readFile(MANIFEST, "utf8"));
    if (prev.fingerprint === fingerprint) {
      console.log("Beelden zijn actueel (%d slots).", prev.slots.length);
      return;
    }
  } catch {
    /* geen manifest: gewoon bouwen */
  }

  console.log("Beelden bouwen: %d slots x %d breedtes x 3 formaten.", SLOTS.length, WIDTHS.length);
  const report = [];
  let ogBytes = 0;
  for (const slot of SLOTS) {
    const graded = await repairAndGrade(slot);
    await writeVariants(slot, graded, report);
    if (slot.name === "home-hero") ogBytes = await writeOgImage(graded);
    console.log("  %s <- %s.jpg", slot.name, slot.source);
  }
  const iconBytes = await writeAppleTouchIcon();

  await fs.writeFile(
    MANIFEST,
    JSON.stringify({ fingerprint, slots: report, ogBytes, iconBytes }, null, 2)
  );
  console.log("Klaar. og-image %d B, apple-touch-icon %d B.", ogBytes, iconBytes);
}

main().catch(err => {
  console.error(err.message);
  process.exit(1);
});
