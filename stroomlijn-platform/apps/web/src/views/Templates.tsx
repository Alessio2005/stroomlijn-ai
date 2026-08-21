import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import {
  ApiError,
  deployTemplate,
  fetchTemplate,
  fetchTemplates,
  type DeployResult,
  type TemplateDetail,
  type TemplateSummary,
} from '../api.js';
import { useToast } from '../components/toast.js';
import { Section, Empty, Spinner } from '../components/ui.js';

/**
 * De templatecatalogus met uitrolwizard.
 *
 * Dit scherm bestaat om één reden: tot nu toe richtte Stroomlijn elke
 * automatisering met de hand in, en dat maakte het aantal klanten dat erbij kon
 * afhankelijk van hoeveel uur er in een week zit. Hier kiest de klant zelf een
 * template, wijst zijn koppeling aan en heeft een draaiende workflow.
 *
 * De wizard vraagt bewust alleen wat hij niet kan weten. Heeft de klant één
 * Moneybird-koppeling, dan is er niets te kiezen en verdwijnt die stap.
 */

const CATEGORY_LABEL: Readonly<Record<string, string>> = {
  boekhouding: 'Boekhouding',
  controle: 'Controle',
  administratie: 'Administratie',
  algemeen: 'Algemeen',
};

export function Templates(props: { onOpenConnections: () => void; onOpenWorkflows: () => void }): JSX.Element {
  const templates = useQuery<readonly TemplateSummary[]>({ queryKey: ['templates'], queryFn: fetchTemplates });
  const [chosen, setChosen] = useState<string | null>(null);
  const [result, setResult] = useState<DeployResult | null>(null);

  if (result !== null) {
    return <DeployedPanel result={result} onDone={() => setResult(null)} onOpenWorkflows={props.onOpenWorkflows} />;
  }

  if (chosen !== null) {
    return (
      <DeployWizard
        slug={chosen}
        onCancel={() => setChosen(null)}
        onDeployed={(deployed) => {
          setChosen(null);
          setResult(deployed);
        }}
      />
    );
  }

  if (templates.isLoading) {
    return (
      <div className="tile-grid">
        {[0, 1, 2].map((index) => (
          <div className="tile" key={index}>
            <span className="skeleton title" />
            <span className="skeleton line" />
            <span className="skeleton short" />
          </div>
        ))}
      </div>
    );
  }

  const rows = templates.data ?? [];

  return (
    <Section
      title="Kant-en-klare automatiseringen"
      subtitle="Kies er een, wijs uw koppeling aan, en hij draait."
      plain
      padded={false}
   >
      {/*
        De kaarten liggen rechtstreeks op het canvas en niet in een tweede
        omlijnd vlak. Een kaart binnen een kaart tekent dezelfde inhoud twee
        keer af en maakt de binnenste onleesbaar als groep.
      */}
      {rows.length === 0 ? (
        <div className="section">
          <Empty title="Nog geen templates beschikbaar">
            Stroomlijn maakt kant-en-klare automatiseringen per branche. Zodra er een is die bij uw koppelingen past,
            staat hij hier klaar om uit te rollen.
          </Empty>
        </div>
      ) : (
        <div className="tile-grid">
          {rows.map((template) => (
            <article key={template.slug} className="tile">
              <div className="tile-head">
                <div className="tile-title">
                  <strong>{template.name}</strong>
                  <span>{CATEGORY_LABEL[template.category] ?? template.category}</span>
                </div>
              </div>
              <p className="tile-note">{template.description}</p>
              <p className="small subtle">
                Bespaart ongeveer {template.minutesSavedPerRun} minuten per keer.
                {template.startsWithWebhook && ' Start zodra uw leverancier iets meldt.'}
              </p>

              {template.ready ? (
                <div className="tile-actions">
                  <button type="button" className="btn primary" onClick={() => setChosen(template.slug)}>
                    Uitrollen
                  </button>
                </div>
              ) : (
                // Niet de knop uitzetten zonder uitleg: de klant moet weten
                // wat hij eerst moet doen, en waar.
                <div className="tile-result">
                  <strong>Nog niet uit te rollen</strong>
                  <span>Koppel eerst {template.missingConnectors.join(' en ')}.</span>
                  <div className="tile-actions">
                    <button type="button" className="btn small" onClick={props.onOpenConnections}>
                      Naar koppelingen
                    </button>
                  </div>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </Section>
  );
}

/* -------------------------------------------------------------------------- */

function DeployWizard(props: {
  slug: string;
  onCancel: () => void;
  onDeployed: (result: DeployResult) => void;
}): JSX.Element {
  const toast = useToast();
  const queryClient = useQueryClient();
  const detail = useQuery<TemplateDetail>({
    queryKey: ['template', props.slug],
    queryFn: () => fetchTemplate(props.slug),
  });

  const [name, setName] = useState('');
  const [connections, setConnections] = useState<Record<string, string>>({});
  const [variables, setVariables] = useState<Record<string, string>>({});

  const deploy = useMutation({
    mutationFn: () =>
      deployTemplate(props.slug, {
        ...(name.trim() === '' ? {} : { name: name.trim() }),
        connections,
        variables,
      }),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ['workflows'] });
      void queryClient.invalidateQueries({ queryKey: ['templates'] });
      props.onDeployed(result);
    },
    onError: (caught: unknown) => {
      toast.error(caught instanceof ApiError ? caught.message : 'Uitrollen is niet gelukt.');
    },
  });

  if (detail.isLoading || detail.data === undefined) {
    return (
      <Section title="Uitrollen">
        <Spinner />
      </Section>
    );
  }

  const template = detail.data;
  // Alleen vragen wat de klant écht moet kiezen: bij één koppeling valt er
  // niets te beslissen.
  const keuzes = template.connectors.filter((connector) => connector.available.length > 1);

  return (
    <Section title={template.name} subtitle={template.description}>
      <form
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          deploy.mutate();
        }}
     >
        <div className="field">
          <label htmlFor="wf-name">Naam van de workflow</label>
          <input
            id="wf-name"
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={template.name}
          />
        </div>

        {keuzes.map((connector) => (
          <div className="field" key={connector.provider}>
            <label htmlFor={`conn-${connector.provider}`}>Welke {connector.provider}-koppeling?</label>
            <select
              id={`conn-${connector.provider}`}
              required
              value={connections[connector.provider] ?? ''}
              onChange={(event) =>
                setConnections((current) => ({ ...current, [connector.provider]: event.target.value }))
              }
           >
              <option value="" disabled>
                Kies een administratie
              </option>
              {connector.available.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        ))}

        {template.variables.map((variable) => (
          <div className="field" key={variable.key}>
            <label htmlFor={`var-${variable.key}`}>
              {variable.label}
              {variable.suffix !== undefined && <span className="muted"> ({variable.suffix})</span>}
            </label>
            <input
              id={`var-${variable.key}`}
              type={variable.type === 'number' ? 'number' : 'text'}
              value={variables[variable.key] ?? String(variable.default ?? '')}
              onChange={(event) => setVariables((current) => ({ ...current, [variable.key]: event.target.value }))}
            />
          </div>
        ))}

        <p className="field-hint">
          De workflow wordt uitgeschakeld aangemaakt. U zet hem zelf aan wanneer alles klaarstaat.
        </p>

        <div className="row">
          <button type="submit" className="btn primary" disabled={deploy.isPending}>
            {deploy.isPending ? <Spinner /> : 'Uitrollen'}
          </button>
          <button type="button" className="btn" onClick={props.onCancel}>
            Annuleren
          </button>
        </div>
      </form>
    </Section>
  );
}

/* -------------------------------------------------------------------------- */

function DeployedPanel(props: {
  result: DeployResult;
  onDone: () => void;
  onOpenWorkflows: () => void;
}): JSX.Element {
  const toast = useToast();

  return (
    <Section title="Uitgerold" subtitle={props.result.name}>
      <div className="alert ok" role="status">
        De workflow staat klaar. Hij is nog uitgeschakeld.
      </div>

      {props.result.webhookUrl !== null && (
        <>
          <p>
            Zet dit adres bij uw leverancier neer als webhook-adres. Zodra daar iets gebeurt, start deze workflow.
          </p>
          <div className="field">
            <label htmlFor="webhook-url">Webhook-adres</label>
            <input
              id="webhook-url"
              type="text"
              readOnly
              value={props.result.webhookUrl}
              onFocus={(event) => event.currentTarget.select()}
            />
          </div>
          <div className="row wrap">
            <button
              type="button"
              className="btn"
              onClick={() => {
                void navigator.clipboard
                  .writeText(props.result.webhookUrl as string)
                  .then(() => toast.success('Het adres staat op het klembord.'))
                  .catch(() => toast.error('Kopiëren lukte niet. Selecteer het adres en kopieer het zelf.'));
              }}
           >
              Kopiëren
            </button>
          </div>
        </>
      )}

      <ol className="prose">
        {props.result.nextSteps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>

      <div className="row">
        <button type="button" className="btn primary" onClick={props.onOpenWorkflows}>
          Naar workflows
        </button>
        <button type="button" className="btn" onClick={props.onDone}>
          Nog een template
        </button>
      </div>
    </Section>
  );
}
