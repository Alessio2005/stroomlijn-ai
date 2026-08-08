import { defineConfig } from 'vitest/config';

/**
 * Eén testrunner voor de hele monorepo. De control plane en de connectoren zijn
 * beide plain ESM/TypeScript, dus ze delen dezelfde configuratie.
 *
 * Integratietests die een echte PostgreSQL nodig hebben, slaan zichzelf over
 * wanneer `STROOMLIJN_DATABASE_URL` niet is gezet (zie apps/server/test/setup.ts).
 */
export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/server/test/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
    hookTimeout: 60_000,
    pool: 'forks',
    poolOptions: {
      forks: { singleFork: true },
    },
    reporters: ['default'],
  },
});
