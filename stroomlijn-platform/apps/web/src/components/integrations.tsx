import { useQuery } from '@tanstack/react-query';
import { api, type Connector, type ConnectorId } from '../api.js';
import { Section, Spinner, StatusBadge } from './ui.js';

/**
 * De koppelstatus van de MKB-pakketten, compact genoeg voor het startscherm.
 *
 * Op de koppelingenpagina kan de klant koppelen, testen en sleutels invoeren.
 * Hier gaat het alleen om de vraag die hij bij binnenkomst heeft: draait het,
 * en zo nee, waar hapert het? Vandaar per pakket niet meer dan een merkletter,
 * wat het doet en een status — met één doorklik naar de plek waar hij er iets
 * aan kan doen.
 */

/** Merkletters voor de tegels; geen externe logo's, geen tracking. */
export const CONNECTOR_MARK: Readonly<Record<ConnectorId, string>> = {
  moneybird: 'MB',
  exactonline: 'EO',
  eboekhouden: 'eB',
  snelstart: 'SS',
  mollie: 'Mo',
  kvk: 'KVK',
  vies: 'EU',
};

/**
 * Wat het pakket voor de ondernemer dóét, in zijn eigen woorden.
 *
 * De API levert per connector ook een omschrijving, maar die is technisch van
 * aard ("OAuth2-koppeling met de Exact Online REST API"). Op het startscherm
 * telt de uitkomst, niet het protocol.
 */
const PURPOSE: Readonly<Record<ConnectorId, string>> = {
  moneybird: 'Facturen en contacten',
  exactonline: 'Boekhouding en grootboek',
  eboekhouden: 'Relaties en mutaties',
  snelstart: 'Relaties en boekingen',
  mollie: 'Betalingen en incasso',
  kvk: 'Bedrijfsgegevens opzoeken',
  vies: 'Btw-nummers valideren',
};

export function IntegrationStatus(props: { onOpenConnections: () => void }): JSX.Element {
  const connectors = useQuery({
    queryKey: ['connectors'],
    queryFn: () => api<Connector[]>('/api/connectors'),
    refetchInterval: 60_000,
  });

  const tiles = connectors.data ?? [];
  /*
   * Alleen tellen wat de klant zelf moet koppelen.
   *
   * KVK en VIES hebben `kind: 'platform'`: Stroomlijn levert die toegang en de
   * klant hoeft er niets voor te doen, dus ze staan altijd op `connected`. Ze
   * meetellen leverde de zin "2 van de 7 koppelingen actief" op in een omgeving
   * waar nog helemaal niets gekoppeld was — een geruststelling over iets dat
   * niet klopt is erger dan een lege teller.
   */
  const own = tiles.filter((entry) => entry.kind !== 'platform');
  const live = own.filter((entry) => entry.status === 'connected').length;
  const attention = own.filter((entry) => entry.status === 'expired' || entry.status === 'error').length;

  return (
    <Section
      title="Uw automatisering op de achtergrond"
      subtitle={
        connectors.isPending
          ? 'De koppelingen worden opgehaald…'
          : attention > 0
            ? `${live} van de ${own.length} koppelingen actief — ${attention} vraagt aandacht`
            : `${live} van de ${own.length} koppelingen actief`
      }
      actions={
        <button type="button" className="btn small" onClick={props.onOpenConnections}>
          Beheren
        </button>
      }
   >
      {connectors.isPending ? (
        <div className="empty">
          <Spinner />
        </div>
      ) : (
        <div className="integration-grid">
          {tiles.map((connector) => (
            <button
              key={connector.id}
              type="button"
              className="integration"
              onClick={props.onOpenConnections}
              title={connector.description}
           >
              <span className="integration-mark" aria-hidden="true">
                {CONNECTOR_MARK[connector.id]}
              </span>
              <span className="integration-text">
                <strong>{connector.label}</strong>
                <span>{PURPOSE[connector.id]}</span>
              </span>
              <StatusBadge status={connector.status} />
            </button>
          ))}
        </div>
      )}
    </Section>
  );
}
