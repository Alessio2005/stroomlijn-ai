import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

/**
 * Eén testrunner voor de hele monorepo, met twee projecten.
 *
 * De control plane en de connectoren zijn plain ESM/TypeScript en draaien in
 * Node; het dashboard heeft een DOM nodig. Dat verschil is een `environment`,
 * geen tweede runner — `npm test` blijft dus alles draaien.
 *
 * Integratietests die een echte PostgreSQL nodig hebben, slaan zichzelf over
 * wanneer `STROOMLIJN_DATABASE_URL` niet is gezet (zie apps/server/test/setup.ts).
 */
export default defineConfig({
  test: {
    reporters: ['default'],
    projects: [
      {
        test: {
          name: 'server',
          include: ['packages/*/test/**/*.test.ts', 'apps/server/test/**/*.test.ts'],
          environment: 'node',
          testTimeout: 30_000,
          hookTimeout: 60_000,
          // Eén proces: de integratietests delen één database en zouden elkaar
          // parallel in de weg zitten.
          pool: 'forks',
          poolOptions: {
            forks: { singleFork: true },
          },
        },
      },
      {
        plugins: [react()],
        test: {
          name: 'web',
          include: ['apps/web/test/**/*.test.tsx'],
          environment: 'jsdom',
          setupFiles: ['apps/web/test/setup.ts'],
          globals: true,
        },
      },
    ],
  },
});
