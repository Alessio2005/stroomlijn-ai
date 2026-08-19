import { Link } from "wouter";
import { Check, ChevronRight } from "@/components/Icons";
import { Reveal } from "@/components/Motion";
import { PageHero } from "@/components/PageHero";
import { Faq } from "@/components/ScrollStage";
import { PageFrame } from "@/components/SiteChrome";

/**
 * Elke prijs en elke plannaam komt uit docs/02_strategy/pricing_strategy.md §4.
 * Dat document is de enige plek waar een prijs mag staan (AGENTS.md regel 3);
 * verandert die daar, dan verandert hij hier.
 *
 * §4 sluit af met: "These are hypotheses, not decisions." Dat staat er dus ook
 * bij — zie de noot onder de tabel.
 */
const plans = [
  {
    name: "Start",
    price: "€99",
    unit: "per maand",
    volume: "tot 1.000 orders per maand",
    detail: "Voor een webshop die het afletteren nu zelf of bij de boekhouder legt.",
    items: [
      "Mollie en Exact Online gekoppeld",
      "Afletteren per uitbetaling",
      "Alle verschillen in één lijst",
      "Audittrail per boeking",
    ],
  },
  {
    name: "Groei",
    price: "€199",
    unit: "per maand",
    volume: "tot 5.000 orders per maand",
    detail:
      "Voor het volume waar handmatig afletteren een vaste kostenpost wordt.",
    items: [
      "Alles uit Start",
      "Meerdere verkoopkanalen",
      "Terugbetalingen over perioden heen",
      "Voorstellen per soort verschil",
    ],
  },
  {
    name: "Schaal",
    price: "€399",
    unit: "per maand",
    volume: "tot 20.000 orders per maand",
    detail: "Voor meerdere betaalproviders naast elkaar.",
    items: [
      "Alles uit Groei",
      "Meerdere betaalproviders",
      "Hoger volume per administratie",
      "Voorrang bij ondersteuning",
    ],
  },
];

const faq = [
  {
    q: "Waarom staat er dat de prijzen hypotheses zijn?",
    a: (
      <>
        Omdat niemand ze ooit betaald heeft. Ze zijn afgeleid van wat het werk nu
        kost als je het bij een boekhouder laat, en van wat vergelijkbare
        koppelingen vragen. Of ze kloppen, blijkt pas uit de eerste tien
        gesprekken. We vinden het eerlijker om dat te zeggen dan een prijslijst
        neer te zetten die stelliger oogt dan hij is.
      </>
    ),
  },
  {
    q: "Waarom per order en niet per koppeling of per gebruiker?",
    a: (
      <>
        Omdat een order het enige aantal is dat je zelf al kent. Je weet hoeveel
        je er vorige maand had; je weet niet hoeveel "verwerkingen" dat oplevert.
        Een eenheid die de klant niet kan voorspellen is een eenheid die de
        rekening onvoorspelbaar maakt.
      </>
    ),
  },
  {
    q: "Zit er een verplichte implementatievergoeding op?",
    a: (
      <>
        Nee. Er is een begeleide inrichting van €250 eenmalig, en die is optioneel.
        Zeg je binnen 30 dagen op, dan krijg je hem terug. We willen niet beloond
        worden voor een moeizame inrichting.
      </>
    ),
  },
  {
    q: "Is het goedkoper per jaar?",
    a: <>Ja: bij jaarbetaling betaal je tien maanden in plaats van twaalf.</>,
  },
  {
    q: "Wat kost het als ik boven mijn aantal orders uitkom?",
    a: (
      <>
        Dat weten we nog niet en we gaan het niet verzinnen. Zolang er geen klant
        is, is een staffel voor overschrijding een getal zonder onderbouwing. In
        een eerste gesprek spreken we dit gewoon af.
      </>
    ),
  },
];

export default function Prijzen() {
  return (
    <PageFrame>
      <PageHero
        eyebrow="Prijzen"
        title={
          <>
            Drie plannen.
            <br />
            Afgerekend per order.
          </>
        }
        intro="Alle bedragen zijn exclusief btw en per maand. Het aantal orders bepaalt het plan — niet het aantal gebruikers, koppelingen of verwerkingen."
      />

      <section className="section section--paper pricing-section">
        <div className="shell">
          <div className="pricing-ledger-heading" aria-hidden="true">
            <span>Plan</span>
            <span>Per maand</span>
            <span>Inbegrepen volume</span>
          </div>
          <div className="pricing-grid">
            {plans.map((plan, index) => (
              <article className="price-column" key={plan.name}>
                <span>
                  <i className="plan-mark">0{index + 1}</i>
                  {plan.name}
                </span>
                <b>
                  {plan.price}
                  <small> {plan.unit}</small>
                </b>
                <p className="price-volume">{plan.volume}</p>
                <p>{plan.detail}</p>
                <ul>
                  {plan.items.map(item => (
                    <li key={item}>
                      <Check size={15} />
                      {item}
                    </li>
                  ))}
                </ul>
                <Link href="/contact" className="text-link">
                  Bespreek {plan.name}
                  <ChevronRight />
                </Link>
              </article>
            ))}
          </div>

          <h2 className="pricing-subhead">Wat er nog bij komt</h2>
          <div className="pricing-extras">
            <div>
              <h3>Begeleide inrichting</h3>
              <p>
                <b>€250 eenmalig, optioneel.</b> Terugbetaald als je binnen 30 dagen
                opzegt.
              </p>
            </div>
            <div>
              <h3>Jaarbetaling</h3>
              <p>
                <b>Twee maanden gratis.</b> Je betaalt tien maanden in plaats van
                twaalf.
              </p>
            </div>
            <div>
              <h3>Btw</h3>
              <p>
                <b>Alle bedragen zijn exclusief btw.</b> Voor een Nederlandse
                onderneming komt daar 21% bij.
              </p>
            </div>
          </div>

          {/* W-06: pricing_strategy.md §4 sluit af met "These are hypotheses,
              not decisions." Dat mag de bezoeker weten. */}
          <Reveal className="pricing-note">
            <h2>Deze prijzen staan nog niet vast</h2>
            <p>
              Stroomlijn heeft nul klanten. Deze bedragen zijn afgeleid van wat
              handmatig afletteren kost wanneer een boekhouder het per uur factureert
              — geschat op €228 tot €585 per maand voor een webshop met 1.000 tot
              5.000 orders — en van wat vergelijkbare koppelingen in de markt vragen.
              Ze zijn een onderbouwde gok, geen gevalideerde prijs, en ze kunnen na de
              eerste tien gesprekken veranderen. Wat je met ons afspreekt, spreken we
              schriftelijk af.
            </p>
          </Reveal>
        </div>
      </section>

      <section className="section section--paper faq-section">
        <div className="shell split split--wide">
          <Reveal>
            <span className="eyebrow">Vragen over prijs</span>
            <h2>Wat er meestal gevraagd wordt.</h2>
          </Reveal>
          <Faq items={faq} />
        </div>
      </section>
    </PageFrame>
  );
}
