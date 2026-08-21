import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  api,
  type Connector,
  type ConnectorId,
  type ConnectorTestResult,
  type Credential,
  type WebhookEndpoint,
  type WebhookEvent,
} from '../api.js';
import { IconShield } from '../components/icons.js';
import { CONNECTOR_MARK } from '../components/integrations.js';
import { useToast } from '../components/toast.js';
import {
  Empty,
  ErrorState,
  PageHeader,
  Section,
  Spinner,
  StatusBadge,
  Tabs,
  formatDateTime,
  type TabDefinition,
} from '../components/ui.js';
import type { HubProps } from './screen.js';

/**
 * Koppelingen en geheimen.
 *
 * Vijf connectoren, drie manieren om ze aan te zetten — maar voor de klant is
 * het één rij tegels met per tegel dezelfde twee vragen: staat hij aan, en
 * werkt hij echt? Die tweede vraag beantwoordt "Verbinding testen" met een
 * échte call naar de leverancier, want een opgeslagen sleutel die is
 * ingetrokken ziet er in de database precies zo uit als een geldige.
 *
 * Alles wat de klant hier invoert verlaat de browser één keer en komt er nooit
 * meer uit: het Control Plane versleutelt het met AES-256-GCM en geeft
 * uitsluitend metadata terug. Vandaar dat er nergens een "tonen"-knop staat.
 */

/**
 * Wat vragen we per connector, en waar haalt de klant het vandaan?
 *
 * Deze drie werken alle drie met "een geheim in een veld", maar het heet bij
 * elke leverancier iets anders en staat op een andere plek. "API-sleutel"
 * vragen aan iemand die in zijn SnelStart-scherm naar een *koppelsleutel* zit
 * te kijken, kost een supportgesprek.
 */
const SECRET_FORM: Readonly<Record<string, { label: string; short: string; placeholder: string; where: string }>> = {
  mollie: {
    label: 'API-sleutel',
    short: 'Sleutel',
    placeholder: 'live_…',
    where: 'Mollie-dashboard → Ontwikkelaars → API-sleutels.',
  },
  eboekhouden: {
    label: 'API-token',
    short: 'Token',
    placeholder: 'Het token uit uw e-Boekhouden-account',
    where: 'e-Boekhouden → Beheer → Instellingen → Koppelingen → API/SOAP. Kies daar "API-token toevoegen".',
  },
  snelstart: {
    label: 'Koppelsleutel',
    short: 'Koppelsleutel',
    placeholder: 'De koppelsleutel uit uw SnelStart-abonnement',
    where:
      'SnelStart → Extra → Koppelingen → Koppelsleutel. Het abonnement op de SnelStart-API zelf regelt Stroomlijn; u hoeft alleen deze sleutel te leveren.',
  },
};

function secretForm(id: string): { label: string; short: string; placeholder: string; where: string } {
  return (
    SECRET_FORM[id] ?? {
      label: 'API-sleutel',
      short: 'Sleutel',
      placeholder: '',
      where: 'Zie de instellingen van uw account bij deze leverancier.',
    }
  );
}

export function Connections(props: HubProps): JSX.Element {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [keyFor, setKeyFor] = useState<ConnectorId | null>(null);
  const [results, setResults] = useState<Partial<Record<ConnectorId, ConnectorTestResult>>>({});

  const connectors = useQuery({
    queryKey: ['connectors'],
    queryFn: () => api<Connector[]>('/api/connectors'),
    refetchInterval: 60_000,
  });
  const credentials = useQuery({
    queryKey: ['credentials'],
    queryFn: () => api<Credential[]>('/api/credentials'),
  });
  const endpoints = useQuery({
    queryKey: ['webhook-endpoints'],
    queryFn: () => api<WebhookEndpoint[]>('/api/webhook-endpoints'),
    // Beheer van endpoints vraagt een apart recht; zonder dat recht slaan we
    // het blok over in plaats van een foutmelding te tonen.
    retry: false,
  });
  const events = useQuery({
    queryKey: ['webhook-events'],
    queryFn: () => api<WebhookEvent[]>('/api/webhook-events?limit=25'),
    retry: false,
  });

  function refreshConnectors(): void {
    void queryClient.invalidateQueries({ queryKey: ['connectors'] });
    void queryClient.invalidateQueries({ queryKey: ['credentials'] });
  }

  const authorize = useMutation({
    mutationFn: (provider: ConnectorId) =>
      api<{ authorizationUrl: string }>(`/api/oauth/${provider}/authorize`, { method: 'POST', body: {} }),
    onSuccess: (result) => {
      // Nieuw venster: de klant logt bij de leverancier in en komt via de
      // callback terug, zonder dit dashboard te verlaten.
      window.open(result.authorizationUrl, '_blank', 'noopener,noreferrer,width=560,height=760');
      toast.info('Rond de koppeling af in het nieuwe venster', 'Daarna ververst dit overzicht vanzelf.');
    },
    onError: (caught) => toast.fromError(caught, 'De koppeling kon niet gestart worden.'),
  });

  const test = useMutation({
    mutationFn: (id: ConnectorId) => api<ConnectorTestResult>(`/api/connectors/${id}/test`, { method: 'POST' }),
    onSuccess: (result) => {
      setResults((current) => ({ ...current, [result.id]: result }));
      if (result.ok) toast.success(result.message, result.detail ?? `Antwoord in ${result.durationMs} ms.`);
      else toast.error(result.message);
    },
    onError: (caught) => toast.fromError(caught, 'De verbindingstest kon niet worden uitgevoerd.'),
  });

  const refreshConnection = useMutation({
    mutationFn: (id: string) => api<unknown>(`/api/oauth/connections/${id}/refresh`, { method: 'POST' }),
    onSuccess: () => {
      toast.success('De koppeling is ververst', 'Er is een nieuw toegangstoken opgehaald.');
      refreshConnectors();
    },
    onError: (caught) => toast.fromError(caught, 'Verversen is niet gelukt.'),
  });

  const disconnect = useMutation({
    mutationFn: (id: string) => api<void>(`/api/oauth/connections/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('De koppeling is verwijderd', 'Workflows die hem gebruiken werken niet meer.');
      refreshConnectors();
    },
    onError: (caught) => toast.fromError(caught, 'Verwijderen is niet gelukt.'),
  });

  const saveCredential = useMutation({
    mutationFn: (input: { name: string; value: string; description: string }) =>
      api<Credential>(`/api/credentials/${encodeURIComponent(input.name)}`, {
        method: 'PUT',
        body: { value: input.value, description: input.description, kind: 'api_key' },
      }),
    onSuccess: (_result, input) => {
      setKeyFor(null);
      toast.success('De sleutel is versleuteld opgeslagen', 'Test de verbinding om te zien of hij werkt.');
      refreshConnectors();
      // Meteen bewijzen dat de zojuist ingevoerde sleutel echt werkt.
      const connector = (connectors.data ?? []).find((entry) => entry.credentialName === input.name);
      if (connector !== undefined) test.mutate(connector.id);
    },
    onError: (caught) => toast.fromError(caught, 'Opslaan is niet gelukt.'),
  });

  const removeCredential = useMutation({
    mutationFn: (name: string) => api<void>(`/api/credentials/${encodeURIComponent(name)}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('De sleutel is verwijderd');
      refreshConnectors();
    },
    onError: (caught) => toast.fromError(caught, 'Verwijderen is niet gelukt.'),
  });

  const tiles = connectors.data ?? [];
  const oauthConnections = tiles.flatMap((entry) =>
    entry.connections.map((connection) => ({ connector: entry, connection })),
  );

  /*
   * Drie tabbladen in plaats van vijf secties onder elkaar.
   *
   * Geheimen en webhook-adressen zijn geen dagelijkse handelingen — je richt ze
   * één keer in en kijkt er daarna alleen naar als er iets misgaat. Ze stonden
   * onder de connectoren op hetzelfde scherm, en zorgden ervoor dat de pagina
   * waar iemand elke week komt, begon met twee tabellen die hij nooit nodig
   * heeft.
   *
   * Het webhook-tabblad is er niet wanneer het recht ontbreekt: een leeg
   * tabblad met een 403 erachter is geen navigatie maar een val.
   */
  const tabs: TabDefinition[] = [
    { id: 'integraties', label: 'Integraties', path: '/koppelingen' },
    { id: 'geheimen', label: 'Geheimen', path: '/koppelingen/geheimen', count: credentials.data?.length ?? 0 },
  ];
  if (endpoints.isSuccess) {
    tabs.push({ id: 'webhooks', label: 'Webhooks', path: '/koppelingen/webhooks' });
  }
  const active = tabs.find((tab) => tab.path === props.path) ?? tabs[0];

  return (
    <>
      <PageHeader
        title={props.destination.title}
        description={props.destination.description}
        actions={
          <button
            type="button"
            className="btn"
            disabled={connectors.isFetching}
            onClick={() => void connectors.refetch()}
         >
            {connectors.isFetching ? <Spinner /> : 'Verversen'}
          </button>
        }
      />
      <Tabs
        label="Onderdelen van koppelingen"
        tabs={tabs}
        activeId={active?.id ?? 'integraties'}
        onSelect={(tab) => props.navigate(tab.path)}
      />

      {active?.id === 'integraties' && (
        <>
          {connectors.isPending ? (
            <div className="tile-grid">
              {[0, 1, 2, 3].map((index) => (
                <div className="tile" key={index}>
                  <span className="skeleton title" />
                  <span className="skeleton line" />
                  <span className="skeleton short" />
                </div>
              ))}
            </div>
          ) : connectors.isError ? (
            <Section padded={false}>
              <ErrorState
                title="De koppelingen konden niet worden opgehaald"
                onRetry={() => void connectors.refetch()}
                busy={connectors.isFetching}
              >
                Het Control Plane antwoordde niet. Uw koppelingen zijn niet gewijzigd — dit scherm weet alleen even
                niet welke er zijn.
              </ErrorState>
            </Section>
          ) : (
            <div className="tile-grid">
              {tiles.map((connector) => (
                <ConnectorTile
                  key={connector.id}
                  connector={connector}
                  result={results[connector.id]}
                  busyTest={test.isPending && test.variables === connector.id}
                  busyAuthorize={authorize.isPending && authorize.variables === connector.id}
                  onAuthorize={() => authorize.mutate(connector.id)}
                  onTest={() => test.mutate(connector.id)}
                  onEnterKey={() => setKeyFor(keyFor === connector.id ? null : connector.id)}
                  keyFormOpen={keyFor === connector.id}
                />
              ))}
            </div>
          )}

          {keyFor !== null && (
            <ApiKeyForm
              connector={tiles.find((entry) => entry.id === keyFor) as Connector}
              busy={saveCredential.isPending}
              onCancel={() => setKeyFor(null)}
              onSave={(value, description) =>
                saveCredential.mutate({
                  name: (tiles.find((entry) => entry.id === keyFor)?.credentialName ?? keyFor) as string,
                  value,
                  description,
                })
              }
            />
          )}

          {oauthConnections.length > 0 && (
            <Section
              title="Gekoppelde administraties"
              subtitle="Per koppeling het token en wanneer het verloopt"
              padded={false}
            >
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Koppeling</th>
                      <th>Administratie</th>
                      <th>Status</th>
                      <th>Verloopt</th>
                      <th>Laatst ververst</th>
                      <th className="right">Actie</th>
                    </tr>
                  </thead>
                  <tbody>
                    {oauthConnections.map(({ connector, connection }) => (
                      <tr key={connection.id}>
                        <td>
                          <strong>{connector.label}</strong>
                        </td>
                        <td>
                          <div>{connection.label}</div>
                          {connection.externalAccountId !== null && (
                            <div className="small mono">{connection.externalAccountId}</div>
                          )}
                        </td>
                        <td>
                          <StatusBadge status={connection.status} />
                          {connection.lastError !== null && <div className="small muted">{connection.lastError}</div>}
                        </td>
                        <td className="mono">{formatDateTime(connection.expiresAt)}</td>
                        <td className="mono">{formatDateTime(connection.lastRefreshedAt)}</td>
                        <td className="right">
                          <div className="row end">
                            <button
                              type="button"
                              className="btn small"
                              disabled={refreshConnection.isPending}
                              onClick={() => refreshConnection.mutate(connection.id)}
                           >
                              Verversen
                            </button>
                            <button
                              type="button"
                              className="btn small danger"
                              disabled={disconnect.isPending}
                              onClick={() => disconnect.mutate(connection.id)}
                           >
                              Ontkoppelen
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Section>
          )}
        </>
      )}

      {active?.id === 'geheimen' && (
        <Section
          title="Opgeslagen geheimen"
          subtitle="Versleuteld met AES-256-GCM en nooit meer op te vragen — ook niet door Stroomlijn"
          padded={false}
       >
          {(credentials.data?.length ?? 0) === 0 ? (
            <Empty title="Nog geen geheimen opgeslagen" mark={<IconShield />}>
              Sleutels die u bij een koppeling invoert, verschijnen hier als naam en datum. De waarde zelf verlaat de
              browser één keer en komt er nooit meer uit.
            </Empty>
          ) : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Naam</th>
                    <th>Waarde</th>
                    <th>Omschrijving</th>
                    <th>Bijgewerkt</th>
                    <th className="right">Actie</th>
                  </tr>
                </thead>
                <tbody>
                  {(credentials.data ?? []).map((credential) => (
                    <tr key={credential.id}>
                      <td className="mono">{credential.name}</td>
                      {/*
                        Hier hoort volgens de gangbare vorm een [Toon]-knop te
                        staan. Die komt er niet, en dat is geen omissie: het
                        Control Plane geeft de waarde niet terug — aan niemand,
                        ook niet aan een beheerder, ook niet aan ons. Een knop
                        die dat suggereert zou liegen over de enige eigenschap
                        die dit scherm te verkopen heeft. Wat u wél kunt, is hem
                        vervangen via de koppeling waar hij bij hoort.
                      */}
                      <td className="mono nowrap">
                        <span aria-hidden="true">••••••••••••</span>
                        <span className="sr-only">Versleuteld en niet in te zien</span>
                      </td>
                      <td className="small muted">{credential.description || '—'}</td>
                      <td className="mono">{formatDateTime(credential.updatedAt)}</td>
                      <td className="right">
                        <button
                          type="button"
                          className="btn small danger"
                          disabled={removeCredential.isPending}
                          onClick={() => removeCredential.mutate(credential.name)}
                       >
                          Verwijderen
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      )}

      {active?.id === 'webhooks' && (
        <>
          <Section
            title="Webhook-adressen"
            subtitle="Deze adressen geeft u aan uw leverancier; wij controleren de handtekening"
            padded={false}
         >
            {(endpoints.data ?? []).length === 0 ? (
              <Empty title="Nog geen webhook-adressen">
                Stroomlijn richt deze in zodra een koppeling inkomende meldingen nodig heeft.
              </Empty>
            ) : (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Bron</th>
                      <th>Adres</th>
                      <th>Handtekening</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(endpoints.data ?? []).map((endpoint) => (
                      <tr key={endpoint.id}>
                        <td>
                          <strong>{endpoint.source}</strong>
                        </td>
                        <td className="mono break">{endpoint.url}</td>
                        <td>
                          <StatusBadge
                            status={
                              endpoint.requireSignature
                                ? endpoint.hasSigningSecret
                                  ? 'valid'
                                  : 'absent'
                                : 'not_required'
                            }
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>

          <Section title="Laatst ontvangen webhooks" subtitle="De laatste 25, nieuwste eerst" padded={false}>
            {!events.isSuccess || (events.data ?? []).length === 0 ? (
              <Empty title="Nog niets binnengekomen">
                Zodra een leverancier een melding stuurt, staat hier of de handtekening klopte en of Stroomlijn hem
                heeft doorgezet.
              </Empty>
            ) : (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Bron</th>
                      <th>Handtekening</th>
                      <th>Doorgezet</th>
                      <th>Ontvangen</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(events.data ?? []).map((event) => (
                      <tr key={event.id}>
                        <td>
                          <strong>{event.source}</strong>
                        </td>
                        <td>
                          <StatusBadge status={event.signatureStatus} />
                          {event.signatureReason !== null && (
                            <div className="small muted">{event.signatureReason}</div>
                          )}
                        </td>
                        <td className="mono">
                          {event.forwardStatus === null ? (event.forwardError ?? '—') : `HTTP ${event.forwardStatus}`}
                        </td>
                        <td className="mono">{formatDateTime(event.receivedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        </>
      )}
    </>
  );
}

function ConnectorTile(props: {
  connector: Connector;
  result: ConnectorTestResult | undefined;
  busyTest: boolean;
  busyAuthorize: boolean;
  keyFormOpen: boolean;
  onAuthorize: () => void;
  onTest: () => void;
  onEnterKey: () => void;
}): JSX.Element {
  const { connector, result } = props;

  return (
    <article className="tile">
      <div className="tile-head">
        <span className="tile-logo" aria-hidden="true">
          {CONNECTOR_MARK[connector.id]}
        </span>
        <div className="tile-title">
          <strong>{connector.label}</strong>
          <span>{connector.category}</span>
        </div>
        <StatusBadge status={connector.status} />
      </div>

      <p className="tile-note">{connector.description}</p>

      {connector.kind === 'platform' && (
        <p className="tile-note small muted tight">
          Inbegrepen bij Stroomlijn — u hoeft hier niets in te stellen.
        </p>
      )}

      {connector.kind === 'oauth2' && connector.connections.length > 0 && (
        <p className="tile-note small muted tight">
          {connector.connections.length === 1
            ? `Gekoppeld aan ${connector.connections[0]?.label}`
            : `${connector.connections.length} administraties gekoppeld`}
        </p>
      )}

      {connector.kind === 'api_key' && connector.hasCredential && (
        <p className="tile-note small muted tight">
          Sleutel opgeslagen op {formatDateTime(connector.credentialUpdatedAt)}
        </p>
      )}

      {!connector.available && (
        <p className="tile-note small tone-warn tight">
          Stroomlijn moet deze koppeling eerst inrichten.
        </p>
      )}

      {result !== undefined && (
        <div className={`tile-result ${result.ok ? 'ok' : 'danger'}`}>
          <strong>{result.message}</strong>
          {result.detail !== null && <span>{result.detail}</span>}
          {result.ok && <span className="mono">{result.durationMs} ms</span>}
        </div>
      )}

      <div className="tile-actions">
        {connector.kind === 'oauth2' && (
          <button
            type="button"
            className="btn small primary"
            disabled={!connector.available || props.busyAuthorize}
            onClick={props.onAuthorize}
         >
            {props.busyAuthorize ? (
              <Spinner />
            ) : connector.connections.length === 0 ? (
              'Koppelen via OAuth2'
            ) : (
              'Extra administratie'
            )}
          </button>
        )}

        {connector.kind === 'api_key' && (
          <button
            type="button"
            className="btn small primary"
            disabled={!connector.available}
            onClick={props.onEnterKey}
         >
            {props.keyFormOpen
              ? 'Sluiten'
              : connector.hasCredential
                ? `${secretForm(connector.id).short} vervangen`
                : `${secretForm(connector.id).short} invoeren`}
          </button>
        )}

        <button type="button" className="btn small" disabled={!connector.testable || props.busyTest} onClick={props.onTest}>
          {props.busyTest ? <Spinner /> : 'Verbinding testen'}
        </button>
      </div>
    </article>
  );
}

function ApiKeyForm(props: {
  connector: Connector;
  busy: boolean;
  onCancel: () => void;
  onSave: (value: string, description: string) => void;
}): JSX.Element {
  const [value, setValue] = useState('');
  const [description, setDescription] = useState('');
  const form = secretForm(props.connector.id);

  return (
    <Section
      title={`${form.short} voor ${props.connector.label}`}
      subtitle="Eén keer invoeren; daarna is de waarde ook voor ons niet meer leesbaar"
   >
      <div className="field">
        <label htmlFor="secret-value">{form.label}</label>
        <input
          id="secret-value"
          type="password"
          autoComplete="off"
          value={value}
          placeholder={form.placeholder}
          onChange={(event) => setValue(event.target.value)}
        />
        <p className="field-hint">Waar u die vindt: {form.where}</p>
      </div>
      <div className="field">
        <label htmlFor="secret-description">Waar wordt dit voor gebruikt? (optioneel)</label>
        <input
          id="secret-description"
          value={description}
          placeholder="Betaallinks bij verkoopfacturen"
          onChange={(event) => setDescription(event.target.value)}
        />
      </div>
      <p className="small muted">
        Wordt opgeslagen onder de naam <span className="mono">{props.connector.credentialName}</span>. Direct na het
        opslaan controleren we of {props.connector.label} de sleutel accepteert.
      </p>
      <div className="row">
        <button
          type="button"
          className="btn primary"
          disabled={value.trim() === '' || props.busy}
          onClick={() => props.onSave(value.trim(), description.trim())}
       >
          {props.busy ? <Spinner /> : 'Versleuteld opslaan'}
        </button>
        <button type="button" className="btn" onClick={props.onCancel}>
          Annuleren
        </button>
      </div>
    </Section>
  );
}
