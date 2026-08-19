import { Link } from "wouter";
import { ChevronRight, Shield } from "@/components/Icons";
import { Reveal } from "@/components/Motion";
import { PageHero } from "@/components/PageHero";
import { PageFrame } from "@/components/SiteChrome";

/**
 * Alleen gedrag, nooit een status (§4 regel 6). Elk punt hieronder beschrijft
 * iets dat in de code staat en getest is. Wat er níet staat is net zo bewust:
 * geen certificering, geen "AVG-proof", en geen uitspraak over waar de data
 * draait — die keuze is nog niet gemaakt (OQ-P0-005).
 */
const measures: [string, string][] = [
  [
    "Scheiding per organisatie",
    "Elke tabel met klantgegevens heeft een regel die afdwingt dat je alleen je eigen rijen ziet, en die regel zit in de database — niet in de applicatie. De applicatie logt in met een rol die de tabellen niet bezit, dus die regel ook niet kan uitzetten. Start de server op met een rol die dat wél zou kunnen, dan weigert hij te starten.",
  ],
  [
    "Koppelingen in een kluis",
    "De tokens waarmee we bij Mollie of Exact naar binnen gaan, staan versleuteld opgeslagen en worden pas op het laatste moment aan een uitgaande aanroep gehangen. Ze staan niet in de werkstroom en niet in een log. Trek je een koppeling in, dan is dat direct effectief.",
  ],
  [
    "Geen boeking zonder controle",
    "Er is geen enkel pad waarlangs een boeking rechtstreeks naar Exact gaat. Elke schrijfactie loopt langs dezelfde vier stappen: mag dit volgens de regels, klopt de opdracht inhoudelijk, is hij niet al eerder uitgevoerd, en wordt hij vastgelegd. Een goedkeuring die te lang blijft liggen wordt vóór uitvoering opnieuw getoetst.",
  ],
  [
    "Bedragen die niet kunnen afronden",
    "Geld is een geheel aantal centen met een valutacode, nooit een kommagetal. €19,95 is 1995. Daardoor bestaat de klasse fouten waarbij een cent verdwijnt bij het optellen hier niet.",
  ],
  [
    "Bronnen blijven ongewijzigd",
    "Wat er binnenkomt van Shopify, Mollie of Exact wordt bewaard zoals het binnenkwam. Een correctie is een nieuwe gebeurtenis, nooit een aanpassing van het origineel. Daardoor is achteraf te reconstrueren wat er gebeurde, ook als iemand zich vergiste.",
  ],
  [
    "Audittrail",
    "Wie wat wanneer goedkeurde blijft vastgelegd, samen met de reden waarom het systeem iets voorstelde. Voor je accountant is dat het punt: niet dat het klopt, maar dat je kunt laten zien waaróm het klopt.",
  ],
];

export default function Beveiliging() {
  return (
    <PageFrame>
      <PageHero
        eyebrow="Beveiliging"
        title={
          <>
            Wat het systeem doet,
            <br />
            niet wat het beweert.
          </>
        }
        intro="Deze pagina noemt geen certificeringen, want die hebben we niet. Hij beschrijft wat er in de code zit, waarom het er zit, en wat er nog ontbreekt."
        image="hero-beveiliging"
      />

      <section className="section section--paper">
        <div className="shell">
          <Reveal className="section-heading section-heading--narrow">
            <span className="eyebrow">Maatregelen</span>
            <h2>Zes dingen die zijn gebouwd en getest.</h2>
          </Reveal>
          <div className="security-grid">
            {measures.map(([title, copy]) => (
              <div key={title}>
                <Shield />
                <h3>{title}</h3>
                <p>{copy}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="section section--ink">
        <div className="shell split">
          <div className="light-copy">
            <span className="eyebrow">Over taalmodellen</span>
            <h2>Geen model beslist over een bedrag.</h2>
            <p>
              Het afletteren, het rekenen en de matching zijn gewone
              deterministische code: dezelfde invoer geeft altijd dezelfde
              uitkomst, en die uitkomst is met de hand na te rekenen. Waar AI in de
              toekomst iets doet, is dat het schrijven van een toelichting bij iets
              dat al besloten is. Een bedrag, een btw-tarief, een
              toegangsbeslissing of een boeking komt er nooit uit. Voor de
              accountant die hier het meest op let: dat is een ontwerpbeslissing die
              vastligt, geen instelling.
            </p>
          </div>
          <div className="rule-list">
            <h3>Wat er nog niet is</h3>
            <ul>
              <li>
                Er is nog geen productieomgeving. Waar de gegevens komen te draaien
                is een open keuze, en die leggen we vast voordat er één klantgegeven
                verwerkt wordt.
              </li>
              <li>
                Er is nog geen verwerkersovereenkomst, omdat er nog geen
                rechtspersoon is die hem kan tekenen.
              </li>
              <li>
                Er is geen externe audit en geen certificering. Wie dat nodig heeft,
                is nu nog te vroeg bij ons.
              </li>
              <li>
                Het opruimen van oude auditregels is gebouwd maar draait nog niet op
                een schema.
              </li>
            </ul>
          </div>
        </div>
      </section>

      <section className="section section--paper">
        <div className="shell honest-note">
          <span className="eyebrow">Voor je accountant</span>
          <p className="section-lead">
            Als je boekhouder wil weten hoe een bepaalde boeking tot stand kwam,
            kunnen we dat regel voor regel laten zien. Nodig ze uit bij het gesprek —
            zij stellen de vragen waar wij het meest aan hebben.
          </p>
          <Link className="button button--dark" href="/contact">
            Plan een gesprek <ChevronRight />
          </Link>
        </div>
      </section>
    </PageFrame>
  );
}
