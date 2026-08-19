import { Link } from "wouter";
import { ChevronRight } from "@/components/Icons";
import { Reveal } from "@/components/Motion";
import { PageHero } from "@/components/PageHero";
import { SystemFlow } from "@/components/ProductVisuals";
import { Timeline, type Step } from "@/components/ScrollStage";
import { PageFrame } from "@/components/SiteChrome";

const steps: Step[] = [
  {
    number: "01",
    title: "Koppelen",
    body: "Je geeft Stroomlijn leesrechten op Mollie en Exact Online, en straks op Shopify. Wij bewaren geen wachtwoorden: de koppeling loopt via de autorisatiepagina van de leverancier zelf, en je kunt hem daar ook weer intrekken.",
  },
  {
    number: "02",
    title: "Normaliseren",
    body: "Orders, betalingen, terugbetalingen, transactiekosten en uitbetalingen zien er bij elke leverancier anders uit. Ze worden teruggebracht tot één model met bedragen in hele centen — nooit een kommagetal dat gaat afronden.",
  },
  {
    number: "03",
    title: "Afletteren",
    body: "Per uitbetaling wordt uitgerekend wat er verwacht werd, en dat wordt naast het werkelijke bedrag gelegd. Elke match krijgt een reden: waarom hoort deze betaling bij deze order. Sluit het niet, dan wordt het verschil uitgesplitst.",
  },
  {
    number: "04",
    title: "Goedkeuren",
    body: "Alleen een exacte match wordt zonder mens geboekt. Al het andere komt in één lijst, met de uitleg en een voorstel erbij. Jij keurt goed of af, en dat besluit blijft terugvindbaar.",
  },
];

export default function HoeHetWerkt() {
  return (
    <PageFrame>
      <PageHero
        eyebrow="Hoe het werkt"
        title={
          <>
            Vier stappen tussen
            <br />
            de order en de boeking.
          </>
        }
        intro="Van een binnenkomende order tot een regel in Exact Online waar je boekhouder achter kan staan — en op elk punt is terug te zien waarom er staat wat er staat."
        image="hero-hoe-het-werkt"
      />

      <section className="section section--paper">
        <div className="shell">
          <Reveal className="section-heading">
            <span className="eyebrow">De control loop</span>
            <h2>Vier stappen. Eén uitkomst die je kunt navertellen.</h2>
          </Reveal>
          <Timeline steps={steps} />
        </div>
      </section>

      <section className="section section--paper model-section">
        <div className="shell">
          <Reveal className="section-heading section-heading--narrow">
            <span className="eyebrow">Waar het langs gaat</span>
            <h2>Drie systemen die elkaar niet kennen.</h2>
          </Reveal>
          <SystemFlow />
        </div>
      </section>

      <section className="section section--ink">
        <div className="shell split">
          <div className="light-copy">
            <span className="eyebrow">Wat er níet gebeurt</span>
            <h2>Er wordt niets geboekt dat niemand gezien heeft.</h2>
            <p>
              Alleen een exacte match gaat zonder tussenkomst door. Twijfelt het
              systeem — twee kandidaten, een bedrag dat een paar cent afwijkt, een
              terugbetaling uit een vorige periode — dan boekt het niet. Dan vraagt
              het. Dat is trager dan volledige automatisering, en het is de reden dat
              een boekhouder ermee kan werken.
            </p>
            <Link className="text-link text-link--light" href="/uitzonderingen">
              Zo ziet zo'n vraag eruit <ChevronRight />
            </Link>
          </div>
          <div className="rule-list">
            <h3>De regels die vastliggen</h3>
            <ul>
              <li>Bedragen zijn hele centen met een valutacode, nooit een kommagetal.</li>
              <li>Een binnengekomen bron wordt nooit overschreven; een correctie is een nieuwe gebeurtenis.</li>
              <li>Elke boeking krijgt een sleutel, zodat dezelfde opdracht twee keer uitvoeren niet twee boekingen oplevert.</li>
              <li>Wie wat goedkeurde en wanneer, blijft vastgelegd.</li>
            </ul>
          </div>
        </div>
      </section>

      <section className="section section--paper">
        <div className="shell honest-note">
          <span className="eyebrow">Waar het nu staat</span>
          <p className="section-lead">
            De keten hierboven is gebouwd en getest, maar heeft nog geen echte
            transactie verwerkt. De Shopify-koppeling is de laatste die ontbreekt.
            Wat we zoeken is één webshop die de eerste keer met ons meekijkt.
          </p>
          <Link className="button button--dark" href="/contact">
            Meekijken? <ChevronRight />
          </Link>
        </div>
      </section>
    </PageFrame>
  );
}
