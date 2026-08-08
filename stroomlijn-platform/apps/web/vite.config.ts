import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * Het dashboard draait op poort 3000 en praat via een proxy met het Control
 * Plane op 4000. Die proxy is er niet voor het gemak: hij zorgt dat de browser
 * alles als één origin ziet, waardoor er in ontwikkeling geen CORS-uitzondering
 * nodig is die in productie niet bestaat.
 */

const controlPlane = process.env['STROOMLIJN_API_URL'] ?? 'http://127.0.0.1:4000';
const port = Number(process.env['STROOMLIJN_WEB_PORT'] ?? 3000);

export default defineConfig({
  plugins: [react()],
  server: {
    port,
    strictPort: true,
    proxy: {
      '/api': { target: controlPlane, changeOrigin: true },
      // De OAuth2-callback komt binnen op het Control Plane, maar de klant
      // belandt er via het dashboard; zonder deze regel loopt de terugkeer dood.
      '/internal': { target: controlPlane, changeOrigin: true },
    },
  },
  preview: {
    port,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
});
