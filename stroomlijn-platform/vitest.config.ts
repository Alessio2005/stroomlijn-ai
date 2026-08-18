import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

/**
 * Eén testrunner voor de hele monorepo, met twee projecten.
 *
 * De control plane en de connectoren zijn plain ESM/TypeScript en draaien in
 * Node; het dashboard heeft een DOM nodig. Dat verschil is een `environment`,
 * geen tweede runner — `npm test` blijft dus alles draaien.
 *
 * Integratietests hebben een echte PostgreSQL nodig. Staat er geen database in
 * de omgeving, dan start `apps/server/test/global-postgres.ts` er zelf een —
 * dezelfde versie als in productie, met meegeleverde binaries. Een verse clone
 * kan daardoor meteen `npm test` draaien, en de integratietests slaan zichzelf
 * niet langer stilletjes over.
 */
export default defineConfig({
  test: {
    // De tweede reporter schrijft het werkelijke testaantal weg; docs-check
    // leest dat en faalt op elk document dat iets anders beweert.
    reporters: ['default', './scripts/vitest-count-reporter.mjs'],
    projects: [
      {
        test: {
          name: 'server',
          include: ['packages/*/test/**/*.test.ts', 'apps/server/test/**/*.test.ts'],
          environment: 'node',
          globalSetup: ['apps/server/test/global-postgres.ts'],
          testTimeout: 30_000,
          // Ruim: de allereerste run moet een cluster initialiseren en migreren.
          hookTimeout: 120_000,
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
