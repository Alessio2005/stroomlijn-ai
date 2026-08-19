/**
 * Kleine controles die de merge afdwingen, zodat ze niet terugkomen.
 *
 * Geen ESLint: dat zou een dozijn pakketten meebrengen voor vier regels. Wat
 * hier staat is precies wat er in dit project mis kan gaan.
 */
import fs from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, "client", "src");

const RULES = [
  {
    name: "Geen resten van de vorige leverancier (W-11)",
    pattern: /manus/i,
    where: /\.(tsx?|css|html|json|mjs)$/,
  },
  {
    name: "Geen verwijzing naar stroomlijn.nl of hello@ (D-D)",
    pattern: /stroomlijn\.nl|hello@/i,
    where: /\.(tsx?|css|html)$/,
  },
  {
    name: "Geen requestAnimationFrame buiten lib/motion.ts en Motion.tsx (§6 regel 1)",
    pattern: /\brequestAnimationFrame\s*\(/,
    where: /\.tsx?$/,
    skip: p => /lib[\\/]motion\.ts$|components[\\/]Motion\.tsx$/.test(p),
  },
  {
    name: "Prijzen horen alleen op de prijzenpagina (AGENTS.md regel 3)",
    pattern: /€\s?(?:99|199|399|250)\b/,
    where: /\.tsx$/,
    skip: p => /pages[\\/](Prijzen|Legal)\.tsx$/.test(p),
  },
];

async function walk(dir) {
  const out = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else out.push(p);
  }
  return out;
}

const files = [
  ...(await walk(SRC)),
  path.join(ROOT, "client", "index.html"),
  path.join(ROOT, "vite.config.ts"),
  path.join(ROOT, "package.json"),
];

const problems = [];
for (const file of files) {
  const rel = path.relative(ROOT, file);
  for (const rule of RULES) {
    if (!rule.where.test(file)) continue;
    if (rule.skip?.(file)) continue;
    const text = await fs.readFile(file, "utf8");
    const lines = text.split("\n");
    lines.forEach((line, i) => {
      if (rule.pattern.test(line)) {
        problems.push(`${rel}:${i + 1}  ${rule.name}\n    ${line.trim().slice(0, 110)}`);
      }
    });
  }
}

if (problems.length) {
  console.error("Lint gefaald:\n\n  " + problems.join("\n\n  ") + "\n");
  process.exit(1);
}
console.log("Lint: %d bestanden, geen bevindingen.", files.length);
