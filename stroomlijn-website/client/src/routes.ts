/**
 * Eén routetabel. De router, de prerender, sitemap.xml en robots.txt lezen
 * allemaal hier — zodat ze niet uit elkaar kunnen lopen.
 */
export const SITE_ORIGIN = "https://stroomlijn.ai";
export const CONTACT_EMAIL = "info@stroomlijn.ai";

export type RouteDef = {
  path: string;
  /** <title>, maximaal 60 tekens. */
  title: string;
  /** meta description, maximaal 155 tekens. */
  description: string;
  /** Uit de sitemap houden (juridische pagina's mogen wel geïndexeerd worden). */
  noSitemap?: boolean;
};

export const ROUTES: RouteDef[] = [
  {
    path: "/",
    title: "Stroomlijn — afletteren en uitzonderingen voor webshops",
    description:
      "Je Mollie-uitbetaling is één bedrag, je Shopify-orders zijn er tientallen. Stroomlijn doet het afletteren en legt alleen de uitzonderingen bij je neer.",
  },
  {
    path: "/hoe-het-werkt",
    title: "Hoe het werkt — Stroomlijn",
    description:
      "Koppelen, normaliseren, afletteren, goedkeuren. Vier stappen van een binnenkomende order tot een boeking waar je boekhouder achter kan staan.",
  },
  {
    path: "/uitzonderingen",
    title: "Uitzonderingen — Stroomlijn",
    description:
      "Een uitbetaling die niet sluit, tot op de cent uitgesplitst: welk bedrag ontbreekt, over hoeveel betalingen, en wat de waarschijnlijke oorzaak is.",
  },
  {
    path: "/integraties",
    title: "Integraties — Stroomlijn",
    description:
      "Welke koppelingen bestaan, welke gebouwd worden en welke nog niet bestaan. Shopify, Mollie en Exact Online, zonder mooier voorstellen dan het is.",
  },
  {
    path: "/prijzen",
    title: "Prijzen — Stroomlijn",
    description:
      "Drie plannen vanaf €99 per maand, afgerekend per order. Prijzen zijn hypotheses die we nog toetsen bij ondernemers — dat staat er ook bij.",
  },
  {
    path: "/beveiliging",
    title: "Beveiliging — Stroomlijn",
    description:
      "Scheiding per organisatie in de database, versleutelde koppelingen, een volledig audittrail en menselijke goedkeuring voor elke boeking.",
  },
  {
    path: "/over-ons",
    title: "Over Stroomlijn",
    description:
      "Wie hierachter zit, waar het bedrijf staat en wat er nog niet is. Eén oprichter, nul klanten, en een product dat nog geen echte transactie zag.",
  },
  {
    path: "/contact",
    title: "Contact — Stroomlijn",
    description:
      "Vertel welke kanalen, betaalproviders en boekhouding je gebruikt. Eén gesprek van een half uur, geen verkooptraject.",
  },
  {
    path: "/app",
    title: "Stroomlijn op uw beginscherm",
    description:
      "Het portaal als applicatie op Windows, macOS, iOS en Android. Wat installeren oplevert, wat het niet doet, en drie stappen per systeem.",
  },
  {
    path: "/privacy",
    title: "Privacyverklaring — Stroomlijn",
    description:
      "Welke gegevens deze website verwerkt, waarom, hoe lang en hoe je ze laat verwijderen. Kort, omdat er weinig te verwerken valt.",
  },
  {
    path: "/voorwaarden",
    title: "Voorwaarden — Stroomlijn",
    description:
      "De status van deze website en van Stroomlijn als onderneming. Er zijn nog geen algemene voorwaarden omdat er nog niets geleverd wordt.",
  },
  {
    path: "/subverwerkers",
    title: "Subverwerkers — Stroomlijn",
    description:
      "Welke derde partijen betrokken zijn bij deze website, en welke er betrokken zouden worden zodra er klantgegevens verwerkt worden.",
  },
];

/**
 * Oude adressen van de vorige site. 301 zodat gedeelde links blijven werken.
 * Wordt door server/index.js gelezen en door de prerender in sitemap.xml
 * uitgesloten.
 */
export const REDIRECTS: Record<string, string> = {
  "/index.html": "/",
  "/diensten.html": "/hoe-het-werkt",
  "/diensten": "/hoe-het-werkt",
  "/aanpak.html": "/hoe-het-werkt",
  "/aanpak": "/hoe-het-werkt",
  "/hoe-het-werkt.html": "/hoe-het-werkt",
  "/cases.html": "/uitzonderingen",
  "/cases": "/uitzonderingen",
  "/over-ons.html": "/over-ons",
  "/contact.html": "/contact",
  // Versie B beloofde een portaal dat niet bestaat (W-05).
  "/inloggen": "/contact",
  "/aanmelden": "/contact",
  // /product is opgegaan in / en /uitzonderingen (§9.2).
  "/product": "/uitzonderingen",
  // /accountants is verwijderd: de portefeuilleweergave bestaat niet in het
  // product (pricing_strategy.md §3, model D).
  "/accountants": "/contact",
};

export const routeFor = (p: string) => ROUTES.find(r => r.path === p);
