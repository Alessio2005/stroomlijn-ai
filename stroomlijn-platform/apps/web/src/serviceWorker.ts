/**
 * De kant van de service worker die in de applicatie zit.
 *
 * `public/sw.js` bepaalt wát er gecachet wordt; dit bestand bepaalt wanneer een
 * nieuwe versie actief wordt. Dat is bewust een andere beslissing en een andere
 * plek: de eerste gaat over correctheid, de tweede over het moment waarop je
 * iemands scherm onder zijn handen vandaan trekt.
 *
 * **Nooit ongevraagd `skipWaiting()`.** Er kan iemand halverwege een goedkeuring
 * zitten. Een stille herlaadbeurt is voor de meeste websites een schoonheidsfout
 * en voor dit product een onacceptabele faalwijze (DEC-023). De volgorde is dus:
 *
 *   1. de nieuwe worker installeert en blijft wachten;
 *   2. de pagina ziet dat en toont één melding met één knop;
 *   3. de knop stuurt `SKIP_WAITING` en herlaadt zodra de wissel rond is;
 *   4. wie niets doet, krijgt de nieuwe versie bij zijn volgende koude start.
 */

/**
 * Alleen in een productiebuild registreren.
 *
 * `vite dev` serveert `public/` ongewijzigd, dus zonder deze grens zou de worker
 * tijdens ontwikkeling de dev-schil gaan cachen en met HMR gaan vechten. Dat
 * levert precies het soort spookfout op waar een service worker berucht om is —
 * en het zou niets bewijzen over de productieopstelling, want daar staat een
 * nginx met andere cacheregels voor.
 *
 * Wie het lokaal wil zien: `npm run build:web` en `dist/` uitserveren.
 */
const ACTIEF = import.meta.env.PROD;

/**
 * Zet de service worker aan en meldt het wanneer er een nieuwe versie klaarstaat.
 *
 * `onUpdate` wordt precies één keer aangeroepen per wachtende worker, met de
 * functie die de wissel uitvoert. Die functie hoort achter een knop te zitten en
 * nergens anders.
 */
export function registerServiceWorker(onUpdate: (apply: () => void) => void): void {
  if (!ACTIEF) return;
  if (!('serviceWorker' in navigator)) return;

  /**
   * Na `load`, zodat de registratie niet met de eerste render om bandbreedte
   * vecht. Het dashboard is een werkomgeving: de eerste seconde hoort naar het
   * scherm te gaan, niet naar een cache die pas de vólgende keer helpt.
   *
   * **Maar wel controleren of `load` al gewéést is.** Deze functie wordt
   * aangeroepen vanuit een `useEffect`, en die draait na de eerste tekenbeurt —
   * dus geregeld ná `load`. Een luisteraar toevoegen aan een gebeurtenis die al
   * geweest is, betekent dat hij nooit afgaat: de worker registreerde zich dan
   * helemaal niet, zonder foutmelding en zonder dat er iets in de console stond.
   * Gemeten in een echte browser op de productiebuild, niet beredeneerd.
   */
  const start = (): void => {
    void navigator.serviceWorker
      .register('/sw.js')
      .then((registration) => {
        /** De wissel: één keer, en daarna herladen zodra de nieuwe het overneemt. */
        const wissel = (wachtend: ServiceWorker) => () => {
          // `controllerchange` vuurt zodra de nieuwe worker de pagina overneemt.
          // Pas dán herladen: eerder herladen levert opnieuw de oude versie op,
          // en dan lijkt de knop stuk.
          navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), {
            once: true,
          });
          wachtend.postMessage('SKIP_WAITING');
        };

        // Geval 1: er stond al een nieuwe versie te wachten toen deze pagina
        // opende. Gebeurt wanneer iemand een tabblad dagenlang open laat staan
        // en dan een tweede opent.
        if (registration.waiting !== null && navigator.serviceWorker.controller !== null) {
          onUpdate(wissel(registration.waiting));
        }

        // Geval 2: er komt er een binnen terwijl de pagina open staat.
        registration.addEventListener('updatefound', () => {
          const nieuwe = registration.installing;
          if (nieuwe === null) return;
          nieuwe.addEventListener('statechange', () => {
            // `installed` mét een bestaande controller betekent: dit is een
            // vervanging, geen eerste installatie. Zonder die tweede voorwaarde
            // krijgt iemand bij zijn állereerste bezoek al een melding dat er
            // een nieuwe versie is, wat onzin is.
            if (nieuwe.state === 'installed' && navigator.serviceWorker.controller !== null) {
              onUpdate(wissel(nieuwe));
            }
          });
        });
      })
      .catch(() => {
        // Registratie mislukt: de applicatie werkt gewoon, alleen zonder cache
        // en zonder offlinepagina. Dat is geen reden om de gebruiker iets te
        // melden — hij kan er niets mee, en het scherm dat hij wilde zien staat
        // er al.
      });
  };

  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
}
