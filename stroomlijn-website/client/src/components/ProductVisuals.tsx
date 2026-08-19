/**
 * Productbewijs: feitelijk, spaarzaam, rustig.
 *
 * Elk paneel hieronder is een **voorbeeldweergave**. Stroomlijn heeft nul
 * klanten en heeft nog geen enkele echte transactie verwerkt; een cijfer op
 * deze site beschrijft dus nooit een behaald resultaat (W-03, audit.md
 * HIGH-02/HIGH-04). De getallen zijn realistisch gekozen zodat een ondernemer
 * de situatie herkent — ze zijn niet gemeten en worden nergens zo gebracht.
 * Daarom draagt elk paneel zichtbaar het label "Voorbeeldweergave" én een
 * aria-label dat hetzelfde zegt.
 */
import { useState } from "react";
import { Alert, ArrowRight, Check, ChevronDown } from "@/components/Icons";

function ExampleTag() {
  return <span className="example-tag">Voorbeeldweergave</span>;
}

const providers = ["Shopify", "Mollie", "Exact Online"];

/**
 * Waar de gegevens vandaan komen en waar ze heen gaan. Dezelfde informatie
 * staat als tekst onder de afbeelding, zodat de figuur niet de enige drager is.
 */
export function SystemFlow() {
  return (
    <figure className="system-flow-figure">
      <div
        className="system-flow"
        role="img"
        aria-label="Shopify en Mollie leveren orders en uitbetalingen aan Stroomlijn; Stroomlijn normaliseert, letter af en verklaart, en levert het resultaat aan Exact Online."
      >
        <div className="system-flow__sources">
          {providers.slice(0, 2).map((p, i) => (
            <span key={p} className={`source-node source-node--${i}`}>
              {p}
            </span>
          ))}
          <span className="source-node source-node--2 source-node--planned">
            Amazon · bol.com <em>gepland</em>
          </span>
        </div>
        <div className="flow-lines" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
        <div className="system-flow__core">
          <span className="kicker">Controlelaag</span>
          <b>stroomlijn</b>
          <div>
            <span>Normaliseer</span>
            <span>Letter af</span>
            <span>Verklaar</span>
          </div>
        </div>
        <div className="system-flow__out">
          <span className="out-line" aria-hidden="true" />
          <span>Exact Online</span>
        </div>
      </div>
      <figcaption>
        Shopify levert de orders, Mollie de uitbetalingen. Stroomlijn brengt beide
        terug tot één model, lettert af en boekt het resultaat naar Exact Online.
        Amazon en bol.com zijn gepland, niet gebouwd.
      </figcaption>
    </figure>
  );
}

/**
 * Eén uitbetaling, opgebouwd uit wat er verkocht, terugbetaald en ingehouden is.
 * Dit is het beeld waar het zoomtoneel op de homepagina naartoe scrollt (§5.4).
 */
export function SettlementLedger() {
  return (
    <div
      className="ledger-shell panel"
      role="group"
      aria-label="Voorbeeldweergave van een afgeletterde uitbetaling. De bedragen zijn een illustratie, geen meting."
    >
      <div className="ledger-topbar">
        <span className="micro-brand">stroomlijn</span>
        <span className="ledger-breadcrumb">
          Afletteren <ChevronDown />
        </span>
        <ExampleTag />
      </div>
      <div className="ledger-main">
        <div className="ledger-heading">
          <div>
            <span className="eyebrow-dark">Uitbetaling · Mollie</span>
            <p className="panel-figure">€12.842,16</p>
            <p>Uitbetaald op 30 mei 2026</p>
          </div>
          <span className="status status--success">
            <Check size={13} />
            Sluit
          </span>
        </div>
        <div className="ledger-breakdown">
          <div>
            <span>Bruto omzet</span>
            <b>€13.558,27</b>
          </div>
          <div>
            <span>Terugbetalingen</span>
            <b>− €431,20</b>
          </div>
          <div>
            <span>Transactiekosten</span>
            <b>− €284,91</b>
          </div>
          <div className="ledger-emphasis">
            <span>Verwachte uitbetaling</span>
            <b>€12.842,16</b>
          </div>
          <div className="ledger-emphasis">
            <span>Werkelijke uitbetaling</span>
            <b>€12.842,16</b>
          </div>
        </div>
        <div className="ledger-foot">
          <span>
            <i className="check-dot">
              <Check size={10} />
            </i>
            1.284 betalingen gekoppeld
          </span>
          <span>Laatste synchronisatie 12:04</span>
        </div>
      </div>
    </div>
  );
}

/**
 * De uitbetaling die *niet* sluit. Dit is het sterkste middel dat de site heeft
 * (§4 regel 5) en het voorbeeld komt letterlijk uit website.md: uitbetaling
 * #12842, €47,31 onverklaard over 43 betalingen, €181,22 kosten en 2
 * terugbetalingen.
 *
 * `detailed` toont de oorzaken meteen uitgeklapt; op de homepagina klapt de
 * bezoeker ze zelf open — de enige echte statuswijziging die dit paneel kent
 * (§6 regel 6).
 */
export function ExceptionPanel({ detailed = false }: { detailed?: boolean }) {
  const [openCauses, setOpenCauses] = useState(detailed);

  return (
    <div
      className="exception-panel panel"
      role="group"
      aria-label="Voorbeeldweergave van een uitbetaling die niet sluit. De bedragen zijn een illustratie, geen meting."
    >
      <div className="exception-topbar">
        <span className="micro-brand">stroomlijn</span>
        <ExampleTag />
      </div>
      <div className="exception-body">
        <div className="exception-head">
          <div>
            <span className="eyebrow-dark">Uitbetaling #12842</span>
            <p className="panel-figure panel-figure--text">Deze uitbetaling sluit niet</p>
          </div>
          <span className="status status--alert">
            <Alert size={13} />
            Beoordeling nodig
          </span>
        </div>

        <div className="exception-amount">
          <span>Niet verklaard</span>
          <strong>€47,31</strong>
          <small>
            Over 43 betalingen · €181,22 transactiekosten · 2 terugbetalingen
          </small>
        </div>

        <div className="cause-list">
          <button
            type="button"
            className="cause-toggle"
            aria-expanded={openCauses}
            onClick={() => setOpenCauses(v => !v)}
          >
            <span>Waarschijnlijke oorzaak</span>
            <ChevronDown size={14} />
          </button>
          {openCauses && (
            <div className="cause-items">
              <div>
                <span>
                  <i className="cause-mark">01</i>
                  Terugbetaling uit april, verrekend in deze uitbetaling
                </span>
                <b>€38,55</b>
              </div>
              <div>
                <span>
                  <i className="cause-mark">02</i>
                  Correctie op transactiekosten
                </span>
                <b>€8,76</b>
              </div>
              <p className="cause-note">
                Voorstel: boek beide op de tussenrekening en laat de tegenboeking
                aan de terugbetaling hangen. Niets wordt geboekt tot iemand
                akkoord geeft.
              </p>
            </div>
          )}
        </div>

        <div className="exception-actions">
          <span className="button button--dark button--static" aria-hidden="true">
            Beoordeel <ArrowRight size={15} />
          </span>
          <span className="button button--quiet button--static" aria-hidden="true">
            Later
          </span>
        </div>
      </div>
    </div>
  );
}
