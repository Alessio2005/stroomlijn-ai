import { buildApp } from './app.js';
import { ConfigError, loadConfig } from './config.js';
import { loadEnvFile } from './env.js';
import { flushSentry, initSentry } from './observability/sentry.js';

/**
 * Opstarten van het Stroomlijn Control Plane.
 *
 * De volgorde is bewust streng: configuratie valideren, dan controleren dat de
 * databaseverbinding écht onder Row Level Security draait, en pas dan de poort
 * openen. Een instantie die luistert zonder tenant-isolatie mag niet bestaan.
 */

async function main(): Promise<void> {
  loadEnvFile();
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      process.stderr.write(`Configuratiefout: ${error.message}\n`);
      process.exit(1);
    }
    throw error;
  }

  // Vóór buildApp: een fout tíjdens het opbouwen is er precies één die je wilt
  // zien, en die zou anders buiten Sentry om verdwijnen.
  const sentryOn = initSentry(config);

  const { app, services } = await buildApp(config);
  app.log.info(
    { sentry: sentryOn, metrics: config.metricsToken !== undefined },
    sentryOn ? 'error-tracking actief' : 'error-tracking uit (geen STROOMLIJN_SENTRY_DSN)',
  );

  try {
    await services.database.assertRowLevelSecurity();
    app.log.info('tenant-isolatie geverifieerd: row level security is actief');
  } catch (error) {
    app.log.error({ err: error }, 'tenant-isolatie is niet gegarandeerd — het proces stopt');
    await services.database.close();
    process.exit(1);
  }

  if (config.schedulerEnabled) {
    services.scheduler.start();
    app.log.info(
      { stripe: config.stripe !== undefined },
      config.stripe === undefined
        ? 'scheduler actief — verbruik wordt geteld, maar niet gemeld (geen Stripe)'
        : 'scheduler actief — verbruik wordt geteld en bij Stripe gemeld',
    );
  } else {
    app.log.warn('scheduler staat uit; verbruik wordt niet geteld (STROOMLIJN_SCHEDULER_ENABLED)');
  }

  // De financiële keten draait mee met dezelfde schakelaar. Bewust samen: een
  // worker zonder scheduler doet niets, en een scheduler zonder worker vult
  // alleen de wachtrij.
  if (config.schedulerEnabled) {
    services.syncScheduler.start();
    services.worker.start();
    /**
     * De opruimer hoort bij dezelfde schakelaar.
     *
     * MED-03 en MED-04 stonden open met de opmerking dat een opruimfunctie die
     * nergens gepland is, niets opruimt. Dit is die planning. Meteen één ronde
     * bij het opstarten: na een herstart hoort de achterstand niet nog een uur
     * te blijven liggen, en het is de goedkoopste manier om te zien dát het
     * werkt in plaats van het te hopen.
     */
    services.housekeeper.start();
    void services.housekeeper.runOnce().then((ronde) => {
      if (ronde.errors.length > 0) app.log.warn({ errors: ronde.errors }, 'opruimen deels mislukt');
      else app.log.info(ronde, 'opruimronde bij opstarten');
    });
    app.log.info('reconciliatie actief — synchronisatie ingepland, opruimen gepland en de worker draait');
  } else {
    app.log.warn('reconciliatie staat uit; er wordt niets gesynchroniseerd of geboekt');
  }

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info({ signal }, 'afsluiten');
    services.scheduler.stop();
    services.syncScheduler.stop();
    services.housekeeper.stop();
    // Wachten tot de lopende job klaar is. Een worker die middenin een boeking
    // wordt afgekapt laat een onbekende toestand achter bij de leverancier —
    // precies wat `indeterminate` moet voorkomen, dus dat wil je niet zelf
    // veroorzaken bij een herstart.
    await services.worker.stop();
    await app.close();
    await services.database.close();
    // Meldingen die nog in de wachtrij staan alsnog versturen; juist de fout
    // vlak vóór een herstart is degene die je wilt zien.
    await flushSentry();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await listenWithRetry(app, config);
}

/**
 * Openen van de poort, met een korte hardnekkigheid bij EADDRINUSE.
 *
 * Bij een herstart in ontwikkeling (`tsx watch`) start het nieuwe proces eerder
 * dan dat het oude zijn socket loslaat. Zonder deze poging sterft het verse
 * proces met EADDRINUSE en komt het niet meer terug, want het bestand is niet
 * nóg een keer gewijzigd. Acht seconden is ruim: `forceCloseConnections` zorgt
 * dat het oude proces de poort binnen een fractie van een seconde vrijgeeft.
 * Een poort die écht door iets anders bezet is faalt nog steeds — alleen later,
 * met dezelfde melding.
 */
async function listenWithRetry(
  app: Awaited<ReturnType<typeof buildApp>>['app'],
  config: ReturnType<typeof loadConfig>,
): Promise<void> {
  const attempts = 16;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await app.listen({ port: config.port, host: config.host });
      app.log.info(
        { origins: config.corsOrigins },
        `Stroomlijn Control Plane luistert op http://${config.host}:${config.port}`,
      );
      return;
    } catch (error) {
      const busy = (error as NodeJS.ErrnoException).code === 'EADDRINUSE';
      if (!busy || attempt === attempts) {
        app.log.error({ err: error }, 'kon niet starten');
        process.exit(1);
      }
      app.log.warn({ port: config.port, attempt }, 'poort nog bezet — opnieuw proberen');
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
}

await main();
