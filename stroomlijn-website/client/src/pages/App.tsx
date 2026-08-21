import { Link } from "wouter";
import { ChevronRight } from "@/components/Icons";
import { Reveal } from "@/components/Motion";
import { PageHero } from "@/components/PageHero";
import { PageFrame } from "@/components/SiteChrome";
import { HAS_PORTAL, PORTAL } from "@/portal";
import {
  HEEFT_DOWNLOADS,
  HEEFT_ONONDERTEKEND,
  RELEASE,
  leesbareGrootte,
  platformNaam,
  vermoedelijkPlatform,
} from "@/releases";

/**
 * "Kan ik dit als app krijgen?" — één adres om iemand heen te sturen.
 *
 * Deze pagina bestaat voor een bestaande klant die de vraag stelt, en niet om
 * nieuwe klanten te trekken. Vandaar de toon: hij legt uit wat installeren
 * oplevert, en met evenveel nadruk wat het níet oplevert.
 *
 * **De belangrijkste zin op deze pagina is een ontkenning.** Het is een venster
 * en een icoon. Geen offline goedkeuringen, geen meldingen, geen tweede
 * programma — de gegevens komen bij elke handeling van de server, precies zoals
 * in een tabblad. Dat overdrijven zou regel 1 en regel 3 uit
 * `docs/10_sales_marketing/website.md` §"De regels waar de copy aan vastzit"
 * breken, en het zou bovendien een verwachting wekken die het product
 * bewust niet waarmaakt: DEC-023 sluit een offline schrijfpad uit, omdat
 * DEC-018 zegt dat een mens naar échte bedragen kijkt.
 *
 * **De instructies staan achter `HAS_PORTAL`.** Zolang `app.stroomlijn.ai`
 * geen A/AAAA-record heeft, is `VITE_STROOMLIJN_APP_URL` leeg in een
 * productiebuild en valt er niets te installeren. Drie stappen beschrijven naar
 * een adres dat niet bestaat, is W-05 opnieuw — daarom vertelt de pagina dan
 * wat er is en waar je heen kunt, en verzwijgt hij de stappen. Dat is bewust
 * gekozen boven "deze route pas toevoegen in dezelfde deploy als de omzetting":
 * de pagina heeft dan al een adres, een titel en een plek in de sitemap, en de
 * omzetting is één omgevingsvariabele in plaats van een nieuwe route.
 */

/** Per platform: waar je klikt, en wat je dan ziet. Drie stappen, niet meer. */
const STAPPEN: { platform: string; stappen: string[] }[] = [
  {
    platform: "Windows en macOS — Chrome of Edge",
    stappen: [
      "Open het portaal in Chrome of Edge.",
      "Klik rechts in de adresbalk op het installatie-icoon (een schermpje met een pijl naar beneden).",
      "Bevestig met Installeren. Stroomlijn staat daarna bij uw programma's.",
    ],
  },
  {
    platform: "iPhone en iPad — Safari",
    stappen: [
      "Open het portaal in Safari. Andere browsers op iOS kunnen dit niet.",
      "Tik onderin op Deel (het vierkantje met de pijl omhoog).",
      "Kies Zet op beginscherm en bevestig met Voeg toe.",
    ],
  },
  {
    platform: "Android — Chrome",
    stappen: [
      "Open het portaal in Chrome.",
      "Tik rechtsboven op de drie puntjes.",
      "Kies App installeren, of Toevoegen aan startscherm.",
    ],
  },
];

/** Wat installeren níet doet. Even lang als de lijst hierboven, met opzet. */
const NIET: [string, string][] = [
  [
    "Het werkt niet offline",
    "De schil start zonder verbinding op en zegt dan dat er geen verbinding is. Bedragen, uitzonderingen en goedkeuringen komen altijd van de server — er staat niets financieels op uw toestel. Dat is een keuze: een goedgekeurd bedrag dat uit een cache kwam, is een bedrag dat u niet gezien hebt.",
  ],
  [
    "Er komen geen meldingen",
    "Stroomlijn stuurt geen pushberichten. U opent hem wanneer u wilt; hij onderbreekt u niet.",
  ],
  [
    "Het is geen tweede programma",
    "Het is dezelfde applicatie als in uw browser, in een eigen venster en met een eigen icoon. Er is geen aparte versie die iets anders kan, en er valt niets uit een appwinkel te halen.",
  ],
];

/**
 * De bestanden, met het vermoedelijke platform van de bezoeker bovenaan.
 *
 * Alles blijft staan — een Linux-gebruiker op een Windows-machine moet er nog
 * steeds bij kunnen. Verkeerd raden kost dus niets; het bepaalt alleen wat er
 * als eerste in beeld komt.
 */
function gesorteerdeBestanden() {
  const eigen = vermoedelijkPlatform();
  if (eigen === null) return RELEASE.bestanden;
  return [...RELEASE.bestanden].sort((a, b) => Number(b.platform === eigen) - Number(a.platform === eigen));
}

export default function AppOpBeginscherm() {
  return (
    <PageFrame>
      <PageHero
        eyebrow="Op uw beginscherm"
        title={
          <>
            Stroomlijn als app,
            <br />
            in één venster.
          </>
        }
        intro="Voor Windows en Linux is er een installatiebestand; op elk ander systeem installeert uw browser hem. Het is allebei hetzelfde: een venster en een icoon, dezelfde applicatie, met de wachtrij één tik ver."
      />

      <section className="section section--paper">
        <div className="shell">
          <Reveal className="section-heading section-heading--narrow">
            <span className="eyebrow">Wat het oplevert</span>
            <h2>Een icoon in plaats van een adres.</h2>
            <p>
              Wie de uitzonderingenwachtrij elke ochtend leegmaakt, opent hem het liefst zoals hij zijn mail
              opent: door ergens op te tikken. In een eigen venster zonder tabbladen en zonder adresbalk staat
              er ook niets omheen dat afleidt.
            </p>
          </Reveal>
        </div>
      </section>

      <section className="section section--ink">
        <div className="shell">
          <Reveal className="section-heading section-heading--narrow light-copy">
            <span className="eyebrow">En wat niet</span>
            <h2>Drie dingen die het uitdrukkelijk niet doet.</h2>
          </Reveal>
          <div className="security-grid">
            {NIET.map(([titel, tekst]) => (
              <div key={titel}>
                <h3>{titel}</h3>
                <p>{tekst}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="section section--paper" id="downloaden">
        <div className="shell">
          {HEEFT_DOWNLOADS ? (
            <>
              <Reveal className="section-heading section-heading--narrow">
                <span className="eyebrow">Downloaden</span>
                <h2>Versie {RELEASE.versie}, voor Windows en Linux.</h2>
                <p>
                  Uitgebracht op {RELEASE.uitgebrachtOp}. Naast elk bestand staat de controlesom: daarmee
                  kunt u nakijken dat wat u binnenhaalt hetzelfde bestand is als wat wij hebben gebouwd.
                </p>
              </Reveal>
              <div className="security-grid">
                {gesorteerdeBestanden().map((bestand) => (
                  <div key={bestand.bestandsnaam}>
                    <h3>
                      {platformNaam(bestand.platform)} — {bestand.soort}
                    </h3>
                    <p>
                      <a href={bestand.url} className="text-link">
                        {bestand.bestandsnaam}
                        <ChevronRight />
                      </a>
                      <br />
                      {leesbareGrootte(bestand.bytes)}
                    </p>
                    <p>
                      <code>{bestand.sha256}</code>
                    </p>
                  </div>
                ))}
              </div>
              {HEEFT_ONONDERTEKEND ? (
                <Reveal className="section-heading section-heading--narrow">
                  <h3>Windows waarschuwt, en dat klopt</h3>
                  <p>
                    De Windows-bestanden zijn niet voorzien van een handtekening. Windows meldt daarom
                    &ldquo;De pc is beschermd door Windows&rdquo; en verstopt de knop om door te gaan achter
                    &ldquo;Meer informatie&rdquo;. Dat is geen fout in de download: het betekent dat wij nog
                    geen certificaat hebben gekocht. Vergelijk de controlesom hierboven als u zeker wilt weten
                    dat u het juiste bestand heeft.
                  </p>
                </Reveal>
              ) : null}
            </>
          ) : (
            /*
             * Geen build, dus geen knop.
             *
             * Zelfde regel als bij `HAS_PORTAL`: een downloadknop die naar een
             * bestand wijst dat niet bestaat, is W-05 in een nieuw jasje. Er
             * staat geen datum en geen "binnenkort" — dat zijn beloftes, en die
             * horen hier niet zolang niemand ze kan waarmaken.
             */
            <Reveal className="section-heading section-heading--narrow">
              <span className="eyebrow">Downloaden</span>
              <h2>Er is nog geen versie om te downloaden.</h2>
              <p>
                De applicatie is gebouwd en getest, maar er is nog geen installer uitgebracht. Zodra die er is,
                staat hij hier met zijn controlesom. Tot dan werkt Stroomlijn gewoon in uw browser, en kunt u
                hem daar als app installeren — dat staat hieronder.
              </p>
            </Reveal>
          )}
        </div>
      </section>

      <section className="section section--paper">
        <div className="shell">
          {HAS_PORTAL ? (
            <>
              <Reveal className="section-heading section-heading--narrow">
                <span className="eyebrow">Installeren</span>
                <h2>Drie stappen, per systeem.</h2>
                <p>
                  Log eerst in op{" "}
                  <a href={PORTAL.home}>{PORTAL.label}</a>. Installeren kan ook zonder in te loggen; u komt dan
                  in de app op hetzelfde beginscherm uit.
                </p>
              </Reveal>
              <div className="security-grid">
                {STAPPEN.map(({ platform, stappen }) => (
                  <div key={platform}>
                    <h3>{platform}</h3>
                    <ol>
                      {stappen.map((stap) => (
                        <li key={stap}>{stap}</li>
                      ))}
                    </ol>
                  </div>
                ))}
              </div>
            </>
          ) : (
            /*
             * Geen portaal, dus geen instructies. Wat hier staat is wat er wél
             * waar is, en het zegt dat zonder er een belofte van te maken: geen
             * datum, geen "binnenkort beschikbaar".
             */
            <Reveal className="section-heading section-heading--narrow">
              <span className="eyebrow">Nog niet te installeren</span>
              <h2>Het portaal staat nog niet online.</h2>
              <p>
                De applicatie is gebouwd en installeerbaar, maar er draait nog geen omgeving waar u hem vandaan
                kunt halen. Zodra die er is, staan de stappen per systeem hier. Wilt u het weten wanneer het
                zover is, laat dan iets achter via <Link href="/contact">contact</Link>.
              </p>
            </Reveal>
          )}
        </div>
      </section>

      <section className="section section--paper">
        <div className="shell">
          <Reveal>
            <Link href="/beveiliging" className="text-link">
              Wat er met uw gegevens gebeurt
              <ChevronRight />
            </Link>
          </Reveal>
        </div>
      </section>
    </PageFrame>
  );
}
