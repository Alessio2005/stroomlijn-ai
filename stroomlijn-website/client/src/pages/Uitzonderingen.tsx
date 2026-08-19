import { Link } from "wouter";
import { ChevronRight } from "@/components/Icons";
import { Counter, Reveal } from "@/components/Motion";
import { PageHero } from "@/components/PageHero";
import { ExceptionPanel } from "@/components/ProductVisuals";
import { Faq } from "@/components/ScrollStage";
import { PageFrame } from "@/components/SiteChrome";

/**
 * De pagina die volgens website.md verkoopt: één uitgewerkt verschil. De
 * getallen komen letterlijk uit dat document — uitbetaling #12842, €47,31
 * onverklaard over 43 betalingen, €181,22 kosten en 2 terugbetalingen — en
 * beschrijven een voorbeeld, geen klant.
 */
const faq = [
  {
    q: "Wat als jullie de oorzaak verkeerd raden?",
    a: (
      <>
        Dan keur je het voorstel af en boek je het zelf. Het voorstel is een
        voorstel: er wordt niets geboekt tot iemand akkoord geeft. Wat je afkeurt,
        blijft zichtbaar in de lijst — inclusief wat het systeem dácht.
      </>
    ),
  },
  {
    q: "Wordt er iets automatisch geboekt?",
    a: (
      <>
        Alleen wanneer een betaling exact op één order matcht en het bedrag tot op
        de cent klopt. Elke andere situatie — twee kandidaten, een afwijking van
        een paar cent, een terugbetaling uit een vorige periode — gaat naar de
        lijst.
      </>
    ),
  },
  {
    q: "Beslist er een taalmodel over mijn bedragen?",
    a: (
      <>
        Nee. Het rekenwerk en de matching zijn gewone, deterministische code:
        dezelfde invoer geeft altijd dezelfde uitkomst, en die is na te rekenen.
        Een taalmodel mag hoogstens een toelichting in gewone taal schrijven bij
        iets dat al besloten is. Een bedrag, een btw-tarief of een boeking komt er
        nooit uit.
      </>
    ),
  },
  {
    q: "Hoeveel verschillen krijg ik per maand?",
    a: (
      <>
        Dat weten we niet. Stroomlijn heeft nog geen klanten en heeft nog geen
        echte transactie verwerkt, dus elk getal dat we hier zouden noemen zou
        verzonnen zijn. Het is precies een van de dingen die we in een eerste
        gesprek willen meten.
      </>
    ),
  },
  {
    q: "Wat gebeurt er met een terugbetaling uit een vorige periode?",
    a: (
      <>
        Die krijgt een eigen soort verschil, omdat hij twee perioden raakt: de
        omzet stond in de ene maand, de correctie valt in de andere. Het systeem
        koppelt de terugbetaling aan de oorspronkelijke betaling en laat zien in
        welke periode elk deel thuishoort.
      </>
    ),
  },
];

export default function Uitzonderingen() {
  return (
    <PageFrame>
      <PageHero
        eyebrow="Uitzonderingen"
        title={
          <>
            €47,31 die nergens
            <br />
            vandaan lijkt te komen.
          </>
        }
        intro="Afletteren kan iedereen. Het verschil zit in wat er gebeurt als het níet sluit — en dat is precies het moment waarop een middag verdwijnt."
        image="hero-uitzonderingen"
      />

      <section className="section section--paper">
        <div className="shell split split--wide">
          <div>
            <Reveal>
              <span className="eyebrow">Het voorbeeld</span>
              <h2>Uitbetaling #12842.</h2>
              <p className="section-lead">
                Eén bedrag van Mollie op de rekening. Daarachter 43 betalingen,
                €181,22 aan transactiekosten en 2 terugbetalingen. Het verwachte
                bedrag en het werkelijke bedrag schelen €47,31, en niemand ziet
                meteen waar dat vandaan komt.
              </p>
              <p className="section-lead">
                Dit is het moment waarop een boekhouder een export naar Excel
                trekt. Rechts staat wat Stroomlijn in plaats daarvan laat zien.
              </p>
            </Reveal>
            <div className="figure-row">
              <div className="figure-cell">
                <strong>
                  <Counter to={47.31} decimals={2} prefix="€" />
                </strong>
                <span>niet verklaard</span>
              </div>
              <div className="figure-cell">
                <strong>
                  <Counter to={43} />
                </strong>
                <span>betalingen in deze uitbetaling</span>
              </div>
              <div className="figure-cell">
                <strong>
                  <Counter to={2} />
                </strong>
                <span>terugbetalingen, één uit een vorige periode</span>
              </div>
            </div>
          </div>
          <ExceptionPanel detailed />
        </div>
      </section>

      <section className="section section--ink">
        <div className="shell">
          <Reveal className="section-heading section-heading--light">
            <span className="eyebrow">Wat er in die uitleg staat</span>
            <h2>Vier dingen, elke keer.</h2>
          </Reveal>
          <div className="quad-grid">
            <div>
              <span>01</span>
              <h3>Wat er mis is</h3>
              <p>
                Het bedrag dat niet verklaard is, en waartegen het is afgezet.
                Nooit "er is een afwijking gevonden".
              </p>
            </div>
            <div>
              <span>02</span>
              <h3>Waar het vandaan komt</h3>
              <p>
                De onderliggende regels: welke terugbetaling, welke correctie,
                welke periode. Uitgesplitst tot de bedragen optellen.
              </p>
            </div>
            <div>
              <span>03</span>
              <h3>Wat wij denken</h3>
              <p>
                De waarschijnlijke oorzaak, met de reden erbij waarom het systeem
                daar op uitkomt. Je mag het oneens zijn.
              </p>
            </div>
            <div>
              <span>04</span>
              <h3>Wat je kunt doen</h3>
              <p>
                Een concreet voorstel — koppelen, afboeken, negeren — dat pas
                uitgevoerd wordt als jij akkoord geeft.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="section section--paper">
        <div className="shell split split--wide">
          <Reveal>
            <span className="eyebrow">Soorten verschil</span>
            <h2>Eenentwintig manieren waarop het niet sluit.</h2>
            <p className="section-lead">
              Een betaling zonder order. Een order zonder betaling. Twee
              kandidaten die allebei kunnen. Een terugbetaling die groter is dan
              de betaling. Een valuta die niet klopt. Een uitbetaling die over
              twee perioden loopt. Elk daarvan heeft een eigen code, een eigen
              uitleg en een eigen set vervolgstappen.
            </p>
            <Link className="text-link" href="/hoe-het-werkt">
              Hoe het afletteren werkt <ChevronRight />
            </Link>
          </Reveal>
          <div className="code-list">
            <ul>
              <li>Betaling zonder order</li>
              <li>Order zonder betaling</li>
              <li>Uitbetalingsregel zonder bron</li>
              <li>Betaling zonder openstaande post</li>
              <li>Bedrag wijkt af</li>
              <li>Uitbetaling sluit niet</li>
              <li>Deelbetaling</li>
              <li>Te veel betaald</li>
              <li>Meerdere kandidaten</li>
              <li>Mogelijk dubbele betaling</li>
              <li>Valuta wijkt af</li>
              <li>Onverwacht btw-tarief</li>
              <li>Onverwacht btw-land</li>
              <li>Uitbetaling over twee perioden</li>
              <li>Betaling vóór de order</li>
              <li>Terugbetaling zonder betaling</li>
              <li>Terugbetaling groter dan betaling</li>
              <li>Chargeback ontvangen</li>
            </ul>
            <p className="code-list__note">
              Achttien van de eenentwintig. De overige drie gaan over het systeem
              zelf, niet over je boekhouding.
            </p>
          </div>
        </div>
      </section>

      <section className="section section--paper faq-section">
        <div className="shell split split--wide">
          <Reveal>
            <span className="eyebrow">Vragen</span>
            <h2>Wat mensen als eerste vragen.</h2>
          </Reveal>
          <Faq items={faq} />
        </div>
      </section>
    </PageFrame>
  );
}
