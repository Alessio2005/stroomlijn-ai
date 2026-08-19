/**
 * Prerender, geen SSR (§9.1).
 *
 * Elke route wordt één keer met `react-dom/server` naar HTML gerenderd en als
 * eigen bestand weggeschreven. De browser hydrateert die HTML. Gevolg: de tekst
 * en de titel staan er zonder dat er JavaScript gedraaid heeft, elke route
 * heeft een eigen <title> en meta description, en er is geen server nodig om
 * het resultaat te serveren.
 *
 * sitemap.xml en robots.txt komen uit dezelfde routetabel als de router, zodat
 * ze niet uit elkaar kunnen lopen (§9.3).
 */
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import react from "@vitejs/plugin-react";
import { build } from "vite";

const ROOT = path.resolve(import.meta.dirname, "..");
const DIST = path.join(ROOT, "dist");
const SSR_DIR = path.join(ROOT, "node_modules", ".prerender");

const OG_IMAGE = "/img/og-image.jpg";
const HERO_SIZES = "100vw";

/** Alleen de homepagina heeft een LCP-beeld dat vooraf geladen moet worden. */
const HERO_SLOT = {
  "/": "home-hero",
  "/hoe-het-werkt": "hero-hoe-het-werkt",
  "/uitzonderingen": "hero-uitzonderingen",
  "/integraties": "hero-integraties",
  "/beveiliging": "hero-beveiliging",
};

const WIDTHS = [640, 960, 1280, 1920, 2560, 3840];
const avifSrcset = slot => WIDTHS.map(w => `/img/${slot}-${w}.avif ${w}w`).join(", ");

const escape = s =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

async function loadRouteTable() {
  // De routetabel is TypeScript, dus hij wordt eerst als los ESM-bundeltje
  // gebouwd. Zo blijft er één bron voor router, prerender, sitemap en robots.
  await build({
    configFile: false,
    root: ROOT,
    logLevel: "error",
    build: {
      ssr: path.join(ROOT, "client", "src", "routes.ts"),
      outDir: SSR_DIR,
      emptyOutDir: true,
      rollupOptions: { output: { entryFileNames: "routes.mjs" } },
    },
  });
  return import(pathToFileURL(path.join(SSR_DIR, "routes.mjs")).href);
}

async function buildServerBundle() {
  await build({
    configFile: false,
    root: ROOT,
    logLevel: "error",
    plugins: [react()],
    resolve: { alias: { "@": path.join(ROOT, "client", "src") } },
    build: {
      ssr: path.join(ROOT, "client", "src", "entry-server.tsx"),
      outDir: SSR_DIR,
      emptyOutDir: false,
      rollupOptions: { output: { entryFileNames: "entry-server.mjs" } },
    },
  });
  return import(pathToFileURL(path.join(SSR_DIR, "entry-server.mjs")).href);
}

function headFor(route, origin) {
  const canonical = `${origin}${route.path === "/" ? "" : route.path}`;
  const slot = HERO_SLOT[route.path];

  const tags = [
    `<title>${escape(route.title)}</title>`,
    `<meta name="description" content="${escape(route.description)}" />`,
    `<link rel="canonical" href="${canonical}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="Stroomlijn" />`,
    `<meta property="og:locale" content="nl_NL" />`,
    `<meta property="og:title" content="${escape(route.title)}" />`,
    `<meta property="og:description" content="${escape(route.description)}" />`,
    `<meta property="og:url" content="${canonical}" />`,
    `<meta property="og:image" content="${origin}${OG_IMAGE}" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escape(route.title)}" />`,
    `<meta name="twitter:description" content="${escape(route.description)}" />`,
    `<meta name="twitter:image" content="${origin}${OG_IMAGE}" />`,
  ];

  if (slot) {
    tags.push(
      `<link rel="preload" as="image" type="image/avif" ` +
        `imagesrcset="${avifSrcset(slot)}" imagesizes="${HERO_SIZES}" fetchpriority="high" />`
    );
  }

  // Eén Organization-blok, alleen op /. Geen aggregateRating, geen verzonnen
  // oprichtingsdatum (§9.3).
  if (route.path === "/") {
    tags.push(
      `<script type="application/ld+json">${JSON.stringify({
        "@context": "https://schema.org",
        "@type": "Organization",
        name: "Stroomlijn",
        url: origin,
        email: "info@stroomlijn.ai",
        description: route.description,
      })}</script>`
    );
  }

  return tags.join("\n    ");
}

async function main() {
  // `vite build` draaide al via het build-script; hier alleen nog de twee
  // SSR-bundeltjes en het uitschrijven van de routes.
  const { ROUTES, REDIRECTS, SITE_ORIGIN } = await loadRouteTable();
  const { render } = await buildServerBundle();

  const template = await fs.readFile(path.join(DIST, "index.html"), "utf8");
  if (!template.includes("<!--prerender:app-->")) {
    throw new Error("Het sjabloon mist <!--prerender:app-->.");
  }

  const written = [];
  // De 404-pagina hoort er ook geprerenderd bij: de server serveert hem met
  // status 404 (W-14).
  const targets = [...ROUTES, { path: "/404", title: "Pagina niet gevonden — Stroomlijn", description: "Dit adres bestaat niet of bestaat niet meer.", noSitemap: true }];

  for (const route of targets) {
    const html = template
      .replace("<!--prerender:head-->", headFor(route, SITE_ORIGIN))
      .replace("<!--prerender:app-->", render(route.path));

    const file =
      route.path === "/"
        ? path.join(DIST, "index.html")
        : path.join(DIST, route.path.slice(1), "index.html");

    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, html);
    written.push({ path: route.path, bytes: Buffer.byteLength(html) });
  }

  // 404.html naast /404/index.html: statische hosts zoeken hem daar.
  await fs.copyFile(path.join(DIST, "404", "index.html"), path.join(DIST, "404.html"));

  const sitemapPaths = ROUTES.filter(r => !r.noSitemap).map(r => r.path);
  await fs.writeFile(
    path.join(DIST, "sitemap.xml"),
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
      sitemapPaths
        .map(p => `  <url><loc>${SITE_ORIGIN}${p === "/" ? "/" : p}</loc></url>`)
        .join("\n") +
      `\n</urlset>\n`
  );

  await fs.writeFile(
    path.join(DIST, "robots.txt"),
    `User-agent: *\nAllow: /\n\nSitemap: ${SITE_ORIGIN}/sitemap.xml\n`
  );

  await fs.writeFile(
    path.join(DIST, "_redirects"),
    Object.entries(REDIRECTS)
      .map(([from, to]) => `${from} ${to} 301`)
      .join("\n") + "\n"
  );

  console.log("Geprerenderd: %d routes.", written.length);
  for (const w of written) console.log("  %s  %d B", w.path.padEnd(18), w.bytes);
  console.log("sitemap.xml: %d routes · robots.txt · _redirects: %d regels", sitemapPaths.length, Object.keys(REDIRECTS).length);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
