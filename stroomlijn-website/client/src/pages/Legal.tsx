/**
 * Juridische pagina's, geschreven uit /docs/07_security_compliance/ en uit
 * niets anders (§12).
 *
 * De harde randvoorwaarde: er is nog geen rechtspersoon, geen
 * verwerkersovereenkomst, geen artikel-30-register en geen gekozen
 * subverwerker. Deze pagina's beschrijven daarom wat er vandaag waar is — een
 * website die vrijwel niets verwerkt — en benoemen expliciet wat er nog moet
 * bestaan voordat er één klantgegeven verwerkt wordt. Ze doen geen enkele
 * toezegging namens een entiteit die niet bestaat.
 */
import { Link } from "wouter";
import { PageHero } from "@/components/PageHero";
import { PageFrame } from "@/components/SiteChrome";
import { CONTACT_EMAIL } from "@/routes";

/** Datum van de laatste inhoudelijke wijziging van deze pagina's. */
const LAATST_GEWIJZIGD = "19 augustus 2026";

function LegalPage({
  eyebrow,
  title,
  intro,
  children,
}: {
  eyebrow: string;
  title: string;
  intro: string;
  children: React.ReactNode;
}) {
  return (
    <PageFrame>
      <PageHero eyebrow={eyebrow} title={title} intro={intro} />
      <section className="section section--paper legal-section">
        <div className="shell legal-body">
          {children}
          <p className="legal-updated">Laatst gewijzigd: {LAATST_GEWIJZIGD}.</p>
        </div>
      </section>
    </PageFrame>
  );
}

export function Privacy() {
  return (
    <LegalPage
      eyebrow="Privacy"
      title="Privacyverklaring"
      intro="Kort, omdat deze website weinig verwerkt. Wat er straks verandert zodra er echt met klantgegevens gewerkt wordt, staat er ook bij."
    >
      <h2>Wie is verantwoordelijk</h2>
      <p>
        Stroomlijn is een onderneming <strong>in oprichting</strong>. Er is nog geen
        besloten vennootschap ingeschreven bij de Kamer van Koophandel. Tot die
        inschrijving is de oprichter persoonlijk het aanspreekpunt en de
        verwerkingsverantwoordelijke voor deze website. Je bereikt hem op{" "}
        <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>. Zodra de
        vennootschap is ingeschreven, worden hier de naam, het KvK-nummer en het
        vestigingsadres opgenomen.
      </p>

      <h2>Wat deze website verwerkt</h2>
      <p>
        Deze website heeft geen contactformulier dat gegevens naar ons verstuurt. Het
        formulier op de contactpagina opent je eigen e-mailprogramma met een vooraf
        ingevuld bericht; wat je daar typt blijft in je eigen programma tot je zelf op
        verzenden drukt. De website slaat het niet op en stuurt het niet door.
      </p>
      <ul>
        <li>
          <strong>Geen cookies.</strong> Deze website plaatst geen cookies en gebruikt
          geen local storage. Er staat daarom ook geen cookiemelding.
        </li>
        <li>
          <strong>Geen analytics.</strong> Er draait geen bezoekersstatistiek, geen
          pixel en geen tag manager.
        </li>
        <li>
          <strong>Geen externe verzoeken.</strong> Lettertypen, afbeeldingen en
          scripts komen van deze website zelf. Je browser legt bij het bekijken van
          deze pagina geen verbinding met een ander bedrijf.
        </li>
        <li>
          <strong>Serverlogs.</strong> De server waar deze website op draait legt, zoals
          elke webserver, verzoeken vast: IP-adres, tijdstip, opgevraagde pagina en
          browsertype. Die gegevens gebruiken we alleen om storingen en misbruik te
          onderzoeken.
        </li>
      </ul>

      <h2>E-mail die je ons stuurt</h2>
      <p>
        Mail je ons, dan verwerken we je naam, e-mailadres, bedrijfsnaam en de inhoud
        van je bericht om je vraag te beantwoorden. De grondslag daarvoor is ons
        gerechtvaardigd belang om op een vraag te reageren. We bewaren zulke berichten
        zolang het gesprek loopt en daarna maximaal twaalf maanden, tenzij er een
        overeenkomst uit voortkomt.
      </p>
      <p>
        We gebruiken je adres niet voor een nieuwsbrief, verkopen het niet en delen
        het niet met anderen.
      </p>

      <h2>Jouw rechten</h2>
      <p>
        Je hebt het recht om je gegevens in te zien, te laten corrigeren of te laten
        verwijderen, en om bezwaar te maken tegen de verwerking. Stuur daarvoor een
        mail naar <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>; we
        reageren binnen een maand. Ben je het oneens met hoe we daarmee omgaan, dan
        kun je een klacht indienen bij de Autoriteit Persoonsgegevens.
      </p>

      <h2>Wat er verandert zodra we klantgegevens verwerken</h2>
      <p>
        Op dit moment verwerkt Stroomlijn <strong>geen</strong> gegevens van klanten
        van een webshop. Er is geen productieomgeving en er is nog nooit een echte
        transactie verwerkt. Zodra dat wel gebeurt, verandert de rolverdeling: de
        webshop wordt dan verwerkingsverantwoordelijke voor de gegevens van zijn
        eigen klanten, en Stroomlijn wordt verwerker.
      </p>
      <p>Voordat dat kan, moet het volgende bestaan — vandaag bestaat het niet:</p>
      <ul>
        <li>een ingeschreven rechtspersoon die een verwerkersovereenkomst kan tekenen;</li>
        <li>die verwerkersovereenkomst zelf, beoordeeld door een jurist;</li>
        <li>een verwerkingsregister zoals artikel 30 AVG dat voorschrijft;</li>
        <li>
          een vastgelegde keuze over waar de gegevens draaien, en een{" "}
          <Link href="/subverwerkers">gepubliceerde lijst subverwerkers</Link>;
        </li>
        <li>
          een bewaartermijnenbeleid dat rekening houdt met de fiscale bewaarplicht van
          zeven jaar op de administratie.
        </li>
      </ul>
      <p>
        Deze verklaring wordt bijgewerkt voordat de eerste klantgegevens verwerkt
        worden, niet erna.
      </p>
    </LegalPage>
  );
}

export function Voorwaarden() {
  return (
    <LegalPage
      eyebrow="Voorwaarden"
      title="Voorwaarden"
      intro="Er zijn nog geen algemene voorwaarden, omdat er nog niets geleverd wordt. Wat er wél geldt voor deze website, staat hieronder."
    >
      <h2>Er is nog geen dienst</h2>
      <p>
        Stroomlijn levert vandaag geen dienst en heeft geen klanten. Er is geen
        abonnement af te sluiten, er is niets te bestellen en er wordt niet
        gefactureerd. Er zijn daarom ook geen algemene voorwaarden: voorwaarden horen
        bij een overeenkomst, en die is er niet.
      </p>
      <p>
        Zodra er een dienst wordt aangeboden, komen hier algemene voorwaarden te
        staan, en die worden overeengekomen vóórdat er iets geleverd wordt — niet
        achteraf via een verwijzing op een website.
      </p>

      <h2>Deze website</h2>
      <ul>
        <li>
          <strong>Informatie, geen aanbod.</strong> Wat hier staat is een beschrijving
          van wat we bouwen. Het is geen aanbod in juridische zin en er kunnen geen
          rechten aan worden ontleend.
        </li>
        <li>
          <strong>Prijzen zijn hypotheses.</strong> De bedragen op de{" "}
          <Link href="/prijzen">prijzenpagina</Link> zijn een onderbouwde inschatting
          die nog niet bij een klant is getoetst. Ze kunnen veranderen. Wat je met ons
          afspreekt, spreken we schriftelijk af.
        </li>
        <li>
          <strong>Status van het product.</strong> Waar deze site zegt dat iets
          gebouwd en getest is, betekent dat dat de code bestaat en in een
          testomgeving draait. Het betekent niet dat er ooit een echte transactie
          doorheen is gegaan; dat is nog nooit gebeurd.
        </li>
        <li>
          <strong>Auteursrecht.</strong> De teksten, vormgeving en afbeeldingen op
          deze website zijn van Stroomlijn.
        </li>
      </ul>

      <h2>De onderneming</h2>
      <p>
        Stroomlijn is een B.V. in oprichting. Er is nog geen inschrijving bij de Kamer
        van Koophandel en dus geen KvK-nummer en geen btw-nummer om hier te noemen.
        Zodra die er zijn, staan ze hier. Vragen kunnen naar{" "}
        <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
      </p>
    </LegalPage>
  );
}

export function Subverwerkers() {
  return (
    <LegalPage
      eyebrow="Subverwerkers"
      title="Subverwerkers"
      intro="Een lijst van derde partijen die gegevens voor ons verwerken. Vandaag is die lijst leeg, en dat is een eerlijker antwoord dan een lijst met namen die nog niet gekozen zijn."
    >
      <h2>Vandaag</h2>
      <p>
        Stroomlijn verwerkt op dit moment <strong>geen</strong> klantgegevens. Er is
        geen productieomgeving en er is nog nooit een echte transactie verwerkt. Er
        zijn daarom ook geen subverwerkers voor klantgegevens.
      </p>
      <p>Voor deze website zelf geldt:</p>
      <ul>
        <li>
          <strong>Hostingpartij.</strong> Deze website draait bij een hostingpartij die
          daarmee toegang heeft tot de serverlogs. Zodra de definitieve hosting
          gekozen is, wordt de naam en de locatie hier vermeld.
        </li>
        <li>
          <strong>Verder niemand.</strong> Geen analyticsleverancier, geen
          advertentienetwerk, geen lettertypedienst, geen chatwidget, geen CDN van een
          derde. De pagina die je nu bekijkt legt geen verbinding met een ander
          bedrijf.
        </li>
      </ul>

      <h2>Wat er komt te staan</h2>
      <p>
        Zodra Stroomlijn klantgegevens gaat verwerken, worden hier per partij naam,
        doel, vestigingsland en de status van de verwerkersovereenkomst vermeld. Naar
        verwachting gaat het om de volgende categorieën. Voor geen van deze
        categorieën is een leverancier gekozen; ze staan hier zodat je weet welke
        keuzes er nog gemaakt worden.
      </p>
      <ul>
        <li>hosting van de applicatie en de database;</li>
        <li>opslag van versleutelde back-ups;</li>
        <li>verzending van transactionele e-mail;</li>
        <li>foutregistratie;</li>
        <li>
          eventueel een taalmodelleverancier, uitsluitend voor het formuleren van een
          toelichting — nooit voor een bedrag of een boeking;
        </li>
        <li>een betaaldienst voor onze eigen facturatie.</li>
      </ul>

      <h2>Wijzigingen</h2>
      <p>
        Wanneer er klanten zijn, hoort bij deze lijst de afspraak dat een nieuwe of
        gewijzigde subverwerker vooraf wordt aangekondigd. Die afspraak leggen we vast
        in de verwerkersovereenkomst, die nog geschreven en juridisch beoordeeld moet
        worden — zie de <Link href="/privacy">privacyverklaring</Link>.
      </p>
    </LegalPage>
  );
}
