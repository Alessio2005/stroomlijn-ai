import { buildCorpus } from './generator.js';
import { runCase } from './run.js';

/**
 * Het corpus doorrekenen en de uitkomst als JSON uitspugen.
 *
 * Een eigen bestandje omdat `tsx -e` met een meerregelig programma via `npx`
 * op Windows onbetrouwbaar bleek: de argv raakt onderweg zijn regeleinden
 * kwijt. Een bestand heeft dat probleem niet.
 *
 * `scripts/validate-corpus.mjs` leest dit en maakt er een leesbaar rapport van.
 * De berekening staat hier maar één keer, in `run.ts`, en wordt door de tests
 * én door het rapport gebruikt -- zodat ze elkaar niet kunnen tegenspreken.
 */
const uitkomsten = buildCorpus().map((kase) => ({
  ...runCase(kase),
  // Na de spread: `runCase` levert seed en scenario ook, en dan zou de volgorde
  // bepalen welke wint. Deze twee horen uit het geval zelf te komen.
  seed: kase.seed,
  scenario: kase.scenario,
  verwacht: kase.expectation,
  betalingen: kase.payments.length,
}));

process.stdout.write(`---JSON---${JSON.stringify(uitkomsten)}`);
