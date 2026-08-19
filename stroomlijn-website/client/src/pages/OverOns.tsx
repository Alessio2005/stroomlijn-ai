import { Link } from "wouter";
import { ChevronRight } from "@/components/Icons";
import { Reveal } from "@/components/Motion";
import { PageHero } from "@/components/PageHero";
import { PageFrame } from "@/components/SiteChrome";
import { CONTACT_EMAIL } from "@/routes";

export default function OverOns() {
  return (
    <PageFrame>
      <PageHero
        eyebrow="Over Stroomlijn"
        title={
          <>
            Eén oprichter,
            <br />
            nul klanten.
          </>
        }
        intro="Dat is geen bescheidenheid, dat is de stand van zaken. Wie overweegt zijn boekhouding aan ons te koppelen, hoort te weten wie er aan de andere kant zit."
      />

      <section className="section section--paper">
        <div className="shell manifesto">
          <span aria-hidden="true">01</span>
          <div>
            <Reveal>
              <span className="eyebrow">Waarom dit bestaat</span>
              <h2>Afletteren is saai werk dat je niet fout mag doen.</h2>
              <p className="section-lead">
                Een uitbetaling die niet sluit is zelden een groot bedrag. Het is
                €47 die niemand kan plaatsen, en het kost een middag om uit te
                zoeken waar hij vandaan komt. Doe je het niet, dan stapelt het op
                tot het jaarwerk. Er bestaan koppelingen die het makkelijke deel
                automatiseren; wat we misten was iets dat het moeilijke deel
                uitlégt.
              </p>
            </Reveal>
          </div>
        </div>
      </section>

      <section className="section section--ink">
        <div className="shell principle-grid">
          <div>
            <span aria-hidden="true">01</span>
            <h3>Bewijs boven beweringen</h3>
            <p>
              Elke boeking moet terug te voeren zijn op gebeurtenissen die je kunt
              nalezen. Daarom staat er nergens op deze site een percentage dat we
              niet hebben gemeten.
            </p>
          </div>
          <div>
            <span aria-hidden="true">02</span>
            <h3>De mens houdt het oordeel</h3>
            <p>
              Het systeem doet wat elke keer hetzelfde is. Wat uitleg of een besluit
              vraagt, gaat naar iemand toe. Ook als dat langzamer is.
            </p>
          </div>
          <div>
            <span aria-hidden="true">03</span>
            <h3>Liever onaf dan onwaar</h3>
            <p>
              Een halve oplossing waarvan je de grenzen kent, is bruikbaarder dan
              een complete oplossing waarvan je ze niet kent.
            </p>
          </div>
        </div>
      </section>

      <section className="section section--paper">
        <div className="shell split split--wide">
          <Reveal>
            <span className="eyebrow">De stand van zaken</span>
            <h2>Wat er is, en wat er niet is.</h2>
            <p className="section-lead">
              We schrijven dit liever zelf op dan dat je het later ontdekt.
            </p>
          </Reveal>
          <div className="status-list">
            <dl>
              <div>
                <dt>Rechtsvorm</dt>
                <dd>
                  B.V. in oprichting. Nog niet ingeschreven bij de KvK. Dat gebeurt
                  voordat er klantgegevens verwerkt worden.
                </dd>
              </div>
              <div>
                <dt>Klanten</dt>
                <dd>Nul. Er is nog nooit een factuur verstuurd.</dd>
              </div>
              <div>
                <dt>Product</dt>
                <dd>
                  De afletterkern, de wachtrij met verschillen en de koppelingen met
                  Mollie en Exact Online zijn gebouwd en getest. De Shopify-koppeling
                  niet. Er is nog geen echte transactie verwerkt.
                </dd>
              </div>
              <div>
                <dt>Team</dt>
                <dd>
                  Eén persoon. Dat heeft een voordeel — je praat met degene die het
                  bouwt — en een nadeel dat je mag meewegen.
                </dd>
              </div>
              <div>
                <dt>Financiering</dt>
                <dd>Geen. Er is geen investeerder en geen deadline van buitenaf.</dd>
              </div>
            </dl>
          </div>
        </div>
      </section>

      <section className="section section--paper">
        <div className="shell honest-note">
          <span className="eyebrow">Contact</span>
          <h2>Vragen die hier niet beantwoord zijn?</h2>
          <p className="section-lead">
            Mail gerust rechtstreeks: <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
            Er zit geen verkoopafdeling tussen.
          </p>
          <Link className="button button--dark" href="/contact">
            Plan een gesprek <ChevronRight />
          </Link>
        </div>
      </section>
    </PageFrame>
  );
}
