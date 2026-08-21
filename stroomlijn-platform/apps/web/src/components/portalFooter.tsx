import { EXTERNAL_LINK, SITE } from '../site.js';

/**
 * De terugweg, bovenaan het inlogscherm.
 *
 * De uitleg onder het formulier is er voor wie zich afvraagt wát Stroomlijn is.
 * Deze knop is voor het andere geval: iemand die hier per ongeluk belandde en
 * gewoon weer weg wil. Die zoekt linksboven, niet onderaan de pagina — vandaar
 * de dubbeling.
 *
 * Ook deze opent een nieuw tabblad. "Terug" slaat op de richting, niet op de
 * geschiedenis van de browser: een half ingevuld inlogformulier hoort niet weg
 * te vallen omdat iemand even wilde kijken waar hij beland was.
 */
export function BackToSite(): JSX.Element {
  return (
    <a className="back-to-site" href={SITE.home} {...EXTERNAL_LINK}>
      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M9.5 3.5 5 8l4.5 4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      Terug naar {SITE.label}
      <NewTabHint />
    </a>
  );
}

/**
 * De uitgang voor wie hier nog niets te zoeken heeft.
 *
 * Op het inlogscherm komen twee soorten mensen: klanten die naar binnen willen,
 * en bezoekers die zijn doorgeklikt zonder account. Voor die tweede groep was
 * dit scherm een doodlopende weg — inloggen kan niet, en waar Stroomlijn
 * eigenlijk over gaat staat op een site die hier nergens genoemd werd.
 *
 * Bewust ónder de kaart en in gedempte kleuren: het is een uitweg, geen
 * concurrent van het inlogformulier waar de klant voor kwam.
 */
export function PortalFooter(): JSX.Element {
  return (
    <div className="portal-foot">
      <p className="portal-foot-lead">Nog geen klant bij Stroomlijn?</p>
      <p className="portal-foot-body">
        Stroomlijn lettert uw uitbetalingen af tegen uw boekhouding en legt alleen de uitzonderingen bij u
        neer. Wat dat precies is, staat op{' '}
        <a href={SITE.uitzonderingen} {...EXTERNAL_LINK}>
          uitzonderingen
          <NewTabHint />
        </a>{' '}
        en{' '}
        <a href={SITE.hoeHetWerkt} {...EXTERNAL_LINK}>
          hoe het werkt
          <NewTabHint />
        </a>
        .
      </p>
      <div className="portal-foot-links">
        <a className="btn small" href={SITE.home} {...EXTERNAL_LINK}>
          Naar {SITE.label}
          <IconExternal />
          <NewTabHint />
        </a>
        <a className="btn small" href={SITE.contact} {...EXTERNAL_LINK}>
          Neem contact op
          <IconExternal />
          <NewTabHint />
        </a>
      </div>
    </div>
  );
}

/**
 * Het pijltje uit het vakje: de gangbare aankondiging dat een link wegvoert.
 * Puur decoratief — de tekstuele aankondiging doet `NewTabHint`.
 */
export function IconExternal(): JSX.Element {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M6.5 3.5H3.5v9h9v-3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M9.5 3.5h3v3M12.5 3.5 7 9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * Zegt hardop wat het icoontje laat zien.
 *
 * Schermlezers kondigen `target="_blank"` uit zichzelf niet aan; wie niet ziet
 * dat er een pijltje staat, krijgt onaangekondigd een nieuw venster. Deze tekst
 * staat wel in de toegankelijkheidsboom maar niet in beeld — anders dan een
 * `title` of `aria-label`, die de naam van de link zouden overschrijven.
 */
export function NewTabHint(): JSX.Element {
  return <span className="sr-only"> (opent in een nieuw tabblad)</span>;
}
