import { Link } from "wouter";
import { ChevronRight } from "@/components/Icons";
import { PageFrame } from "@/components/SiteChrome";

/**
 * In de eigen vormtaal en in het Nederlands (W-16). De vorige 404 was de enige
 * plek waar shadcn-kaarten stonden — precies het patroon dat ideas.md afwijst —
 * en hij was in het Engels.
 *
 * De server geeft hier ook echt HTTP 404 bij terug (W-14, server/index.js).
 */
export default function NotFound() {
  return (
    <PageFrame>
      <section className="notfound">
        <div className="shell">
          <span className="eyebrow">404</span>
          <h1>
            Deze pagina
            <br />
            sluit niet.
          </h1>
          <p>
            Het adres dat je opvroeg bestaat niet, of bestaat niet meer. Misschien
            stond er een link naar de oude site.
          </p>
          <div className="notfound-links">
            <Link href="/" className="button button--light">
              Naar de homepagina <ChevronRight />
            </Link>
            <Link href="/uitzonderingen" className="quiet-link">
              Of bekijk waar het om draait <ChevronRight />
            </Link>
          </div>
        </div>
      </section>
    </PageFrame>
  );
}
