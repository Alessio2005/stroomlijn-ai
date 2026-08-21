import react from "@vitejs/plugin-react";
import path from "node:path";
import { defineConfig } from "vite";

/**
 * De site is één statische build. Geen dev-runtime, geen debug-collector, geen
 * storage-proxy: alles wat de pagina nodig heeft staat in deze repository.
 *
 * Poort 3000 is van de site; het dashboard van het platform draait op 3001.
 * Beide zijn `strictPort`, zodat een bezette poort een foutmelding geeft in
 * plaats van stilletjes te verhuizen naar een nummer waar niemand meer naar
 * linkt. `PORT` overschrijft, zodat deze waarde en die van `server/index.js`
 * op dezelfde manier te sturen zijn.
 */

const port = Number(process.env.PORT ?? 3000);

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "client", "src") },
  },
  root: path.resolve(import.meta.dirname, "client"),
  build: {
    outDir: path.resolve(import.meta.dirname, "dist"),
    emptyOutDir: true,
    assetsInlineLimit: 0,
  },
  server: { port, strictPort: true, host: true },
  preview: { port, strictPort: true },
});
