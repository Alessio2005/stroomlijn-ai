/**
 * Statische server voor de geprerenderde site.
 *
 * Plain Node, geen Express: het is een bestandserver met drie regels, en dat
 * kost minder dan het pakket dat het zou oplossen. Wat hij wél doet en een
 * kale statische host niet vanzelf doet:
 *
 *   - onbekende adressen krijgen HTTP **404** met de Nederlandse 404-pagina.
 *     Versie B antwoordde daar `index.html` met status 200, waardoor elk
 *     typefoutje een indexeerbare pagina werd (W-14);
 *   - de oude adressen van versie A krijgen een 301 naar hun opvolger (§9.2).
 *
 * De uitvoer in dist/ werkt ook zonder deze server op elke statische host;
 * dist/_redirects bevat dezelfde 301's in het formaat dat de meeste hosts
 * lezen.
 */
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "dist");
const PORT = Number(process.env.PORT) || 3000;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".woff2": "font/woff2",
  ".json": "application/json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

async function loadRedirects() {
  try {
    const raw = await fs.readFile(path.join(DIST, "_redirects"), "utf8");
    return Object.fromEntries(
      raw
        .split("\n")
        .filter(Boolean)
        .map(line => line.trim().split(/\s+/))
        .map(([from, to]) => [from, to])
    );
  } catch {
    return {};
  }
}

const redirects = await loadRedirects();

/** Houd het pad binnen dist/: geen ../ naar buiten. */
function resolveSafe(urlPath) {
  const clean = path.normalize(decodeURIComponent(urlPath)).replace(/^(\.\.[/\\])+/, "");
  const full = path.join(DIST, clean);
  return full.startsWith(DIST) ? full : null;
}

async function statFile(p) {
  try {
    const s = await fs.stat(p);
    return s.isFile() ? s : null;
  } catch {
    return null;
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host ?? "localhost"}`);
  let pathname = url.pathname;

  if (redirects[pathname]) {
    res.writeHead(301, { Location: redirects[pathname] });
    res.end();
    return;
  }

  // /pagina/ en /pagina wijzen naar hetzelfde bestand.
  if (pathname.length > 1 && pathname.endsWith("/")) pathname = pathname.slice(0, -1);

  const base = resolveSafe(pathname);
  if (!base) {
    res.writeHead(400, { "Content-Type": "text/plain" });
    res.end("Ongeldig pad");
    return;
  }

  const candidates =
    path.extname(base) === ""
      ? [path.join(base, "index.html"), `${base}.html`]
      : [base];

  for (const file of candidates) {
    const stat = await statFile(file);
    if (!stat) continue;
    const ext = path.extname(file);
    const immutable = /\/assets\/|\/img\/|\/fonts\//.test(pathname);
    res.writeHead(200, {
      "Content-Type": TYPES[ext] ?? "application/octet-stream",
      "Content-Length": stat.size,
      "Cache-Control": immutable
        ? "public, max-age=31536000, immutable"
        : "public, max-age=0, must-revalidate",
      "X-Content-Type-Options": "nosniff",
    });
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    createReadStream(file).pipe(res);
    return;
  }

  // W-14: onbekend adres is 404, niet 200.
  const notFound = path.join(DIST, "404.html");
  const stat = await statFile(notFound);
  res.writeHead(404, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
  });
  if (req.method === "HEAD" || !stat) {
    res.end();
    return;
  }
  createReadStream(notFound).pipe(res);
});

server.listen(PORT, () => {
  console.log(`Stroomlijn draait op http://localhost:${PORT}/`);
});
