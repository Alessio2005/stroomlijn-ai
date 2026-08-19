/**
 * Black Current: open met een asymmetrisch productbewijs, en laat lijnwerk en
 * witruimte de financiële complexiteit beheersbaar laten voelen.
 */
import { Link } from "wouter";
import { ArrowDown, ArrowRight, ChevronRight } from "@/components/Icons";
import { Counter, Reveal } from "@/components/Motion";
import { Backdrop } from "@/components/Picture";
import { ExceptionPanel, SettlementLedger, SystemFlow } from "@/components/ProductVisuals";
import { KineticStatement, Marquee, ZoomStage, useHeroParallax } from "@/components/ScrollStage";
import { PageFrame } from "@/components/SiteChrome";

const connected = [
  "Shopify",
  "Mollie",
  "Exact Online",
  "Amazon (gepland)",
  "bol.com (gepland)",
];

export default function Home() {
  const heroCopy = useHeroParallax<HTMLDivElement>();

  return (
    <PageFrame>
      <section className="home-hero">
        <Backdrop slot="home-hero" priority />
        <div className="shell home-hero__grid">
          <div className="hero-copy" ref={heroCopy}>
            <span className="eyebrow">Afletteren voor Nederlandse webshops</span>
            <h1>
              Weet waar
              <br />
              <em>elke euro</em> gebleven is.
            </h1>
            <p>
              Je Mollie-uitbetaling komt binnen als één bedrag. Je Shopify-orders zijn
              er tientallen. Stroomlijn zoekt uit welke bij welke hoort — minus de
              kosten, minus die terugbetaling van vorige maand. Wat klopt, wordt
              geboekt. Wat niet klopt, komt in één lijst met uitleg.
            </p>
            <div className="hero-actions">
              <Link href="/contact" className="button button--light">
                Plan een gesprek <ArrowRight />
              </Link>
              <Link href="/hoe-het-werkt" className="quiet-link">
                Zie hoe het werkt <ArrowDown />
              </Link>
            </div>
          </div>
          <div className="hero-product">
            <SettlementLedger />
          </div>
        </div>
        <div className="provider-band">
          <div className="shell">
            <span>Werkt met</span>
          </div>
          <Marquee items={connected} />
          <div className="shell provider-band__text">
            <p>
              Live: Mollie en Exact Online. In aanbouw: Shopify. Gepland: Amazon en
              bol.com. <Link href="/integraties">Wat dat precies betekent</Link>.
            </p>
          </div>
        </div>
      </section>

      <section className="section section--paper problem-section">
        <div className="shell problem-grid">
          <Reveal>
            <span className="eyebrow">Het probleem</span>
            <h2>Eén bedrag binnen. Drieënveertig orders open.</h2>
          </Reveal>
          <Reveal delay={90}>
            <p className="section-lead">
              Iemand moet uitzoeken welke betaling bij welke order hoort. Meestal de
              boekhouder, meestal op vrijdagmiddag, meestal met een export in Excel
              ernaast. Gaat er iets mis, dan blijkt dat in maart — als de jaarrekening
              niet sluit en niemand meer weet waarom.
            </p>
            <Link className="text-link" href="/uitzonderingen">
              Zo ziet zo'n verschil eruit <ChevronRight />
            </Link>
          </Reveal>
        </div>
        <div className="shell fragment-flow" aria-hidden="true">
          <span>Order</span>
          <i />
          <span>Betaling</span>
          <i />
          <span>Terugbetaling</span>
          <i />
          <span>Kosten</span>
          <i />
          <span>Uitbetaling</span>
        </div>
      </section>

      {/* Donker veld met een verlicht productpaneel: het zoomtoneel scrollt op
          het afletteroverzicht in, niet op een verzonnen dashboard (§5.4). */}
      <section className="section section--ink zoom-section">
        <Backdrop slot="home-model" className="backdrop--quiet" />
        <div className="shell">
          <ZoomStage
            head={
              <>
                <span className="eyebrow">Afletteren</span>
                <h2>Van losse betalingen naar één uitbetaling die sluit.</h2>
              </>
            }
            captions={[
              "Eerst de bruto omzet: alles wat er in deze periode verkocht is.",
              "Dan eraf wat er niet uitbetaald wordt — terugbetalingen en transactiekosten.",
              "Wat overblijft is de verwachte uitbetaling. Die leggen we naast wat er werkelijk op de rekening stond.",
            ]}
          >
            <SettlementLedger />
          </ZoomStage>
        </div>
      </section>

      <section className="section section--paper model-section">
        <div className="shell">
          <Reveal className="section-heading">
            <span className="eyebrow">Het model</span>
            <h2>Drie systemen, één financiële werkelijkheid.</h2>
          </Reveal>
          <SystemFlow />
        </div>
      </section>

      <section className="section section--ink exception-section">
        <Backdrop slot="home-exception" />
        <div className="shell split">
          <div className="light-copy">
            <span className="eyebrow">Uitzonderingen</span>
            <h2>
              Als iets niet klopt,
              <br />
              zie je waarom.
            </h2>
            <p>
              Een verschil is zelden één fout. Stroomlijn splitst het uit tot op de
              cent, noemt de waarschijnlijke oorzaak en zegt erbij wat het voorstelt.
              Jij beslist. Er wordt niets geboekt zonder dat iemand akkoord geeft.
            </p>
            <Link className="button button--light" href="/uitzonderingen">
              Bekijk het voorbeeld <ChevronRight />
            </Link>
          </div>
          <ExceptionPanel />
        </div>
      </section>

      {/* De enige kinetische passage op de hele site (§2). */}
      <section className="section section--paper statement-section">
        <KineticStatement
          text="Het systeem doet het werk dat elke keer hetzelfde is."
          accent="Jij doet het werk dat oordeel vraagt."
        />
      </section>

      <section className="section section--paper human-section">
        <div className="shell human-grid">
          {/* 21 is geen resultaat bij een klant maar een eigenschap van de
              code: het aantal soorten verschil in packages/finance/exceptions.ts. */}
          <Reveal className="human-stat">
            <strong>
              <Counter to={21} />
            </strong>
            <span>
              soorten verschil die het systeem herkent, elk met een eigen uitleg en
              een voorgestelde volgende stap
            </span>
          </Reveal>
          <Reveal delay={90}>
            <span className="eyebrow">Menselijk oordeel</span>
            <h2>
              Automatisch waar het kan.
              <br />
              Menselijk waar het moet.
            </h2>
            <p className="section-lead">
              "Volledig automatisch" zou een verkeerde belofte zijn. Een uitbetaling
              die niet sluit heeft een reden, en die reden kent jouw administratie —
              niet een algoritme. Stroomlijn neemt het herhaalwerk over en legt de
              rest voor. Dat is geen tekortkoming van het product; dat is het punt.
            </p>
          </Reveal>
        </div>
      </section>

      <section className="section section--paper integrations-teaser">
        <div className="shell">
          <Reveal className="section-heading">
            <span className="eyebrow">Integraties</span>
            <h2>Wat er koppelt, en wat nog niet.</h2>
          </Reveal>
          <div className="integration-line">
            <span>Verkoop</span>
            <div>
              <b>Shopify</b>
              <em>in aanbouw</em>
            </div>
          </div>
          <div className="integration-line">
            <span>Betalingen</span>
            <div>
              <b>Mollie</b>
              <em>gebouwd en getest</em>
            </div>
          </div>
          <div className="integration-line">
            <span>Boekhouding</span>
            <div>
              <b>Exact Online</b>
              <em>gebouwd en getest</em>
            </div>
          </div>
          <Link href="/integraties" className="text-link">
            Alle integraties en hun status <ChevronRight />
          </Link>
        </div>
      </section>

      <section className="closing-cta">
        <Backdrop slot="home-cta" />
        <div className="shell">
          <span className="eyebrow">Nog geen klanten</span>
          <h2>
            We zoeken de eerste
            <br />
            tien gesprekken.
          </h2>
          <p>
            Stroomlijn is gebouwd maar heeft nog geen echte transactie verwerkt. Wat we
            nu zoeken is niet je handtekening, maar je verhaal: hoe je het vandaag
            doet, wat er misgaat, en wat het je kost. Een half uur.
          </p>
          <Link href="/contact" className="button button--light">
            Plan een gesprek <ArrowRight />
          </Link>
        </div>
      </section>
    </PageFrame>
  );
}
