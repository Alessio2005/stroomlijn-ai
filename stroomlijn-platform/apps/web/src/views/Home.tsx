import { useQuery } from '@tanstack/react-query';
import { fetchHealth } from '../api.js';
import { IconExternal, NewTabHint, PortalFooter } from '../components/portalFooter.js';
import { SystemPill } from '../components/ui.js';
import { EXTERNAL_LINK, SITE } from '../site.js';

/**
 * Het beginscherm — wat `app.stroomlijn.ai/` laat zien zonder sessie.
 *
 * Hier stond een wachtwoordveld. Elk adres dat geen `/register` was en niet bij
 * de vier e-maillinks hoorde, kwam uit op `<Login />`; wie hier voor het eerst
 * belandde, kreeg dus een vraag voordat er iets gezegd was. Met `start_url: "/"`
 * in het manifest zou dat bovendien het eerste zijn wat een geïnstalleerd icoon
 * opent. Zie DEC-024.
 *
 * **Dit scherm verkoopt niets.** Geen prijzen, geen opsomming van functies, geen
 * claim, geen logo van een klant, geen cijfer, geen schermafdruk. Dat is geen
 * bescheidenheid maar een regel: al die dingen staan op stroomlijn.ai, worden
 * daar onderhouden, en vallen daar onder de zes tekstregels uit
 * `docs/10_sales_marketing/website.md`. Een tweede kopie is een tweede plek waar
 * iets verjaart — en het dashboard blijft `noindex, nofollow`, dus die kopie zou
 * ook door niemand gevonden worden.
 *
 * Wat er wél staat: het merk, één zin, drie deuren en of de dienst het doet.
 */

/**
 * De ene zin.
 *
 * Letterlijk de omschrijving van `/` uit `stroomlijn-website/client/src/routes.ts`,
 * omgezet naar de aanspreekvorm die dit portaal al gebruikt ("u", niet "je" —
 * zie `portalFooter.tsx`). Niet hier bedacht en niet hier te herschrijven: er is
 * één waardepropositie en die woont op één plek. Verandert de zin daar, dan
 * verandert hij hier mee.
 */
const WAT_HET_IS =
  'Uw Mollie-uitbetaling is één bedrag, uw Shopify-orders zijn er tientallen. ' +
  'Stroomlijn doet het afletteren en legt alleen de uitzonderingen bij u neer.';

export function Home(props: { onLogin: () => void; onRegister: () => void }): JSX.Element {
  /**
   * De gezondheidscontrole draait ongeauthenticeerd — daar leunt `App.tsx` in
   * zijn offline-tak ook al op.
   *
   * Dat is precies waarom hij hier hoort: wie niet naar binnen komt, verdient in
   * één oogopslag te weten of dat aan hem ligt of aan ons. Zonder die pil is het
   * verschil tussen "ik ben mijn wachtwoord kwijt" en "de dienst ligt plat" een
   * telefoontje.
   *
   * `retry: false`, want een storing hóórt hier zichtbaar te worden en niet
   * weggepoetst door drie stille herhalingen.
   */
  const health = useQuery({
    queryKey: ['health'],
    queryFn: () => fetchHealth(),
    retry: false,
    staleTime: 30_000,
  });

  return (
    <div className="login-page">
      <div className="portal-stack">
        <div className="home-card">
          <div className="home-brand">
            <img className="home-mark" src="/favicon.svg" alt="" width="48" height="48" />
            <h1>Stroomlijn</h1>
          </div>

          <p className="home-lead">{WAT_HET_IS}</p>

          {/*
            Drie deuren, in de volgorde waarin ze gebruikt worden.

            Inloggen bovenaan omdat verreweg de meeste mensen die dit adres
            openen een account hebben; dat is de dagelijkse handeling en die
            hoort geen zoekwerk te kosten. Aanmaken eronder. De weg naar buiten
            als laatste, want wie die nodig heeft, is hier per ongeluk.
          */}
          <div className="home-doors">
            <button type="button" className="btn primary block large" onClick={props.onLogin}>
              Inloggen
            </button>
            <button type="button" className="btn block large" onClick={props.onRegister}>
              Omgeving aanmaken
            </button>
            <a className="btn block large home-door-out" href={SITE.hoeHetWerkt} {...EXTERNAL_LINK}>
              Bekijk hoe het werkt
              <IconExternal />
              <NewTabHint />
            </a>
          </div>

          {/*
            De statuspil onderaan en niet bovenaan.

            Hij is er voor het geval dat het misgaat, en dat geval is zeldzaam.
            Bovenaan zou hij elke dag aandacht vragen voor het enige dat vrijwel
            altijd in orde is; onderaan staat hij op de plek waar je kijkt zodra
            inloggen niet lukt. Zonder klik, want `/systeem` vraagt een sessie.
          */}
          <div className="home-status">
            <SystemPill ok={health.data?.ok} />
          </div>
        </div>

        <PortalFooter />
      </div>
    </div>
  );
}
