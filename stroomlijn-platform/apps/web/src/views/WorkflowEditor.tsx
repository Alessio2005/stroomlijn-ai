import { MAIN_BRANCH, type GraphIssue, type WorkflowGraph } from '@stroomlijn/engine';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Background,
  Controls,
  ReactFlow,
  type Connection,
  type Edge,
  type EdgeChange,
  type NodeChange,
  type NodeTypes,
  type ReactFlowInstance,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  api,
  createWorkflowFromGraph,
  fetchEngineNodes,
  fetchExecutionSteps,
  fetchWorkflowGraph,
  saveWorkflowGraph,
  type Connector,
  type EngineNodeType,
  type Execution,
  type ExecutionStep,
  type WebhookEndpoint,
  type Workflow,
} from '../api.js';
import { useToast } from '../components/toast.js';
import { PageHeader, Section, SkeletonBlock, Spinner, formatDateTime, formatDuration } from '../components/ui.js';
import { BRANCH_LABEL, FlowNode, STEP_LABEL, type EditorFlowNode } from '../editor/FlowNode.js';
import { NodeInspector } from '../editor/NodeInspector.js';

/* De opmaak van de editor hangt aan dit scherm en niet aan het raamwerk: het
   scherm wordt lui geladen, dus de stijl reist mee in dezelfde chunk. */
import '../editor.css';
import {
  addNode,
  blockingIssues,
  connect,
  disconnect,
  edgeKey,
  inspect,
  issuesByNode,
  patchNode,
  registryFor,
  removeNode,
  setParameter,
} from '../editor/graph.js';

/**
 * De workflow-editor.
 *
 * Hiermee vervalt de laatste reden waarom een klant ons nodig had om iets te
 * veranderen: tot nu toe was een graaf alleen te bewerken door kale JSON naar
 * `PUT /api/workflows/:id/graph` te sturen.
 *
 * Drie keuzes die het gedrag bepalen:
 *
 *  - **De catalogus komt van de server** (`GET /api/engine/nodes`), inclusief
 *    de velden per nodetype. Het dashboard verzint geen formulieren.
 *  - **Valideren gebeurt tijdens het tekenen**, met dezelfde `validateGraph`
 *    die de server gebruikt. Waarschuwingen mogen mee de database in, fouten
 *    niet — dat onderscheid staat in de motor en wordt hier alleen getoond,
 *    niet opnieuw bedacht.
 *  - **Een run laden legt de werkelijkheid over de tekening heen.** De stappen
 *    uit `GET /api/executions/:id/steps` kleuren de nodes, inclusief wat er is
 *    overgeslagen en waarom.
 */

const NODE_TYPES: NodeTypes = { stroomlijn: FlowNode as unknown as NodeTypes[string] };

/** Koppelingen die de motor via de credential-kluis benadert in plaats van OAuth2. */
const CREDENTIAL_CONNECTORS = new Set<string>(['eboekhouden', 'snelstart']);

/** Waar een node landt als hij nog geen positie heeft. */
function fallbackPosition(index: number): { x: number; y: number } {
  return { x: 60 + (index % 3) * 260, y: 60 + Math.floor(index / 3) * 150 };
}

export function WorkflowEditor(props: {
  workflowId: string | null;
  onBack: () => void;
  onCreated: (id: string) => void;
}): JSX.Element {
  const { workflowId } = props;
  const toast = useToast();
  const queryClient = useQueryClient();

  const [graph, setGraph] = useState<WorkflowGraph>({ version: 1, nodes: [], edges: [] });
  const [selected, setSelected] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [name, setName] = useState('');
  const [runId, setRunId] = useState<string>('');
  /** Bevindingen zoals de server ze bij het laatste opslaan teruggaf. */
  const [serverIssues, setServerIssues] = useState<readonly GraphIssue[]>([]);
  const seeded = useRef(false);
  /** Het canvas zelf, om het beeld te kunnen bijstellen na het toevoegen. */
  const flow = useRef<ReactFlowInstance<EditorFlowNode, Edge> | null>(null);

  const catalogue = useQuery({ queryKey: ['engine-nodes'], queryFn: fetchEngineNodes });
  const workflow = useQuery({
    queryKey: ['workflow', workflowId],
    queryFn: () => api<Workflow>(`/api/workflows/${workflowId as string}`),
    enabled: workflowId !== null,
  });
  const stored = useQuery({
    queryKey: ['workflow-graph', workflowId],
    queryFn: () => fetchWorkflowGraph(workflowId as string),
    enabled: workflowId !== null,
  });
  const connectors = useQuery({ queryKey: ['connectors'], queryFn: () => api<Connector[]>('/api/connectors') });
  const executions = useQuery({
    queryKey: ['executions', workflowId],
    queryFn: () => api<Execution[]>(`/api/executions?limit=20&workflowId=${workflowId as string}`),
    enabled: workflowId !== null,
  });
  const steps = useQuery({
    queryKey: ['execution-steps', runId],
    queryFn: () => fetchExecutionSteps(runId),
    enabled: runId !== '',
  });

  /* --------------------------- Beginstand inlezen --------------------------- */

  useEffect(() => {
    if (stored.data === undefined) return;
    setGraph(stored.data.graph);
    setDirty(false);
  }, [stored.data]);

  useEffect(() => {
    if (workflow.data !== undefined) setName(workflow.data.name);
  }, [workflow.data]);

  // Een nieuwe workflow begint met een trigger. Zonder starttrigger is een
  // graaf ongeldig, en dan kan de klant zijn eerste stap niet eens opslaan.
  useEffect(() => {
    if (workflowId !== null || seeded.current || catalogue.data === undefined) return;
    const trigger = catalogue.data.find((entry) => entry.type === 'trigger.webhook') ?? catalogue.data[0];
    if (trigger === undefined) return;
    seeded.current = true;
    const created = addNode({ version: 1, nodes: [], edges: [] }, trigger, fallbackPosition(0));
    setGraph(created.graph);
    setSelected(created.nodeId);
    setName('Nieuwe workflow');
  }, [workflowId, catalogue.data]);

  /* -------------------------------- Validatie ------------------------------- */

  const registry = useMemo(() => registryFor(catalogue.data ?? []), [catalogue.data]);
  const issues = useMemo(
    () => (catalogue.data === undefined || graph.nodes.length === 0 ? [] : inspect(graph, registry)),
    [graph, registry, catalogue.data],
  );
  const errors = blockingIssues(issues);
  const perNode = useMemo(() => issuesByNode(issues), [issues]);

  const typesByKey = useMemo(() => {
    const map = new Map<string, EngineNodeType>();
    for (const entry of catalogue.data ?? []) map.set(entry.type, entry);
    return map;
  }, [catalogue.data]);

  /* ------------------------------ Uitvoerstanden ---------------------------- */

  const stepsByNode = useMemo(() => {
    const map = new Map<string, ExecutionStep>();
    for (const step of steps.data ?? []) map.set(step.nodeId, step);
    return map;
  }, [steps.data]);

  /** Uitvoer per stapnaam — het voer voor de expressiehulp. */
  const samples = useMemo(() => {
    const map = new Map<string, unknown>();
    for (const step of steps.data ?? []) map.set(step.nodeName, step.output);
    return map;
  }, [steps.data]);

  /* --------------------------------- Canvas --------------------------------- */

  const update = useCallback((next: (current: WorkflowGraph) => WorkflowGraph) => {
    setGraph(next);
    setDirty(true);
  }, []);

  const flowNodes = useMemo<EditorFlowNode[]>(
    () =>
      graph.nodes.map((node, index) => {
        const type = typesByKey.get(node.type);
        const nodeIssues = perNode.get(node.id) ?? [];
        const step = stepsByNode.get(node.id);
        return {
          id: node.id,
          type: 'stroomlijn',
          position: node.position ?? fallbackPosition(index),
          selected: node.id === selected,
          data: {
            name: node.name,
            typeLabel: type?.label ?? node.type,
            kind: type?.kind ?? 'action',
            branches: type?.branches ?? [MAIN_BRANCH],
            errorCount: nodeIssues.filter((issue) => issue.severity === 'error').length,
            warningCount: nodeIssues.filter((issue) => issue.severity === 'warning').length,
            runStatus: step?.status ?? null,
            runDetail:
              step === undefined
                ? null
                : step.error !== null
                  ? step.error
                  : step.status === 'done'
                    ? formatDuration(step.durationMs)
                    : null,
          },
        };
      }),
    [graph.nodes, typesByKey, perNode, stepsByNode, selected],
  );

  const flowEdges = useMemo<Edge[]>(
    () =>
      graph.edges.map((edge) => {
        const branch = edge.branch ?? MAIN_BRANCH;
        const label = BRANCH_LABEL[branch] ?? branch;
        return {
          id: edgeKey(edge.from, edge.branch, edge.to),
          source: edge.from,
          target: edge.to,
          sourceHandle: branch,
          ...(label === '' ? {} : { label }),
        };
      }),
    [graph.edges],
  );

  const onNodesChange = useCallback(
    (changes: NodeChange<EditorFlowNode>[]) => {
      let touched = false;
      setGraph((current) => {
        let next = current;
        for (const change of changes) {
          if (change.type === 'position' && change.position !== undefined) {
            next = patchNode(next, change.id, { position: change.position });
            touched = true;
          }
          if (change.type === 'remove') {
            next = removeNode(next, change.id);
            touched = true;
          }
        }
        return next;
      });
      if (touched) setDirty(true);
      for (const change of changes) {
        if (change.type === 'remove' && change.id === selected) setSelected(null);
      }
    },
    [selected],
  );

  const onEdgesChange = useCallback((changes: EdgeChange<Edge>[]) => {
    let touched = false;
    setGraph((current) => {
      let next = current;
      for (const change of changes) {
        if (change.type === 'remove') {
          next = disconnect(next, change.id);
          touched = true;
        }
      }
      return next;
    });
    if (touched) setDirty(true);
  }, []);

  const onConnect = useCallback(
    (connection: Connection) => {
      if (connection.source === null || connection.target === null) return;
      const branch = connection.sourceHandle ?? MAIN_BRANCH;
      update((current) =>
        connect(current, {
          from: connection.source,
          to: connection.target,
          ...(branch === MAIN_BRANCH ? {} : { branch }),
        }),
      );
    },
    [update],
  );

  /**
   * Bewust niet via de functievorm van `setGraph`: die draait pas bij het
   * hervormen, en dan is het id van de nieuwe node hier nog niet bekend. De
   * nieuwe stap moet meteen geselecteerd zijn, want daar staat wat er nog
   * ingevuld moet worden.
   *
   * En het canvas schuift mee. Zonder dat laatste belandt de derde stap buiten
   * beeld en lijkt het alsof er niets gebeurde — terwijl het paneel rechts wél
   * over die onzichtbare stap gaat.
   */
  const addFromPalette = useCallback(
    (entry: EngineNodeType) => {
      const created = addNode(graph, entry, fallbackPosition(graph.nodes.length));
      setGraph(created.graph);
      setDirty(true);
      setSelected(created.nodeId);
      window.requestAnimationFrame(() => flow.current?.fitView({ duration: 200, padding: 0.25 }));
    },
    [graph],
  );

  /* --------------------------------- Opslaan -------------------------------- */

  const save = useMutation({
    mutationFn: async () => {
      if (workflowId === null) {
        return createWorkflowFromGraph({ name: name.trim() === '' ? 'Nieuwe workflow' : name.trim(), graph });
      }
      // Naam en graaf staan achter twee endpoints; de naam alleen aanraken als
      // hij daadwerkelijk veranderd is, anders staat er onnodig ruis in het
      // auditlogboek.
      if (workflow.data !== undefined && name.trim() !== '' && name.trim() !== workflow.data.name) {
        await api<Workflow>(`/api/workflows/${workflowId}`, { method: 'PATCH', body: { name: name.trim() } });
      }
      return saveWorkflowGraph(workflowId, graph);
    },
    onSuccess: (result) => {
      setServerIssues(result.issues);
      setDirty(false);
      void queryClient.invalidateQueries({ queryKey: ['workflows'] });
      void queryClient.invalidateQueries({ queryKey: ['workflow', workflowId] });
      void queryClient.invalidateQueries({ queryKey: ['workflow-graph', workflowId] });
      const warnings = result.issues.filter((issue) => issue.severity === 'warning');
      toast.success(
        'De workflow is opgeslagen',
        warnings.length === 0
          ? `${graph.nodes.length} stappen bewaard.`
          : `${warnings.length} waarschuwing(en); opslaan mocht wel.`,
      );
      if (workflowId === null) props.onCreated(result.id);
    },
    onError: (caught) => toast.fromError(caught, 'Opslaan is niet gelukt.'),
  });

  /* ---------------------------------- Beeld --------------------------------- */

  if (catalogue.isPending || (workflowId !== null && stored.isPending)) {
    return (
      <>
        <PageHeader title="Workflow bewerken" />
        <Section padded={false}>
          <SkeletonBlock lines={4} label="De workflow wordt opgehaald" />
        </Section>
      </>
    );
  }

  if (workflowId !== null && stored.isError) {
    return (
      <>
        <PageHeader title="Workflow bewerken" />
        <div className="alert" role="alert">
          Deze workflow is hier niet te bewerken. Workflows die Stroomlijn op de afgeschermde motor heeft ingericht,
          hebben geen graaf in dit scherm.
        </div>
        <div className="row">
          <button type="button" className="btn" onClick={props.onBack}>
            Terug naar workflows
          </button>
        </div>
      </>
    );
  }

  const selectedNode = graph.nodes.find((node) => node.id === selected);
  const connectionOptions = (connectors.data ?? []).flatMap((connector) => {
    // Twee koppelingen lopen niet via OAuth2 maar via de credential-kluis;
    // die hebben geen koppeling-uuid. De graaf verwijst er daarom naar met
    // `credential:<provider>` — zie `resolveRequestTarget` op de server.
    if (CREDENTIAL_CONNECTORS.has(connector.id)) {
      return connector.hasCredential ? [{ id: `credential:${connector.id}`, label: connector.label }] : [];
    }
    return connector.connections.map((connection) => ({
      id: connection.id,
      label: `${connector.label} — ${connection.label}`,
    }));
  });
  const hasWebhookTrigger = graph.nodes.some((node) => node.type === 'trigger.webhook');

  return (
    <>
      {/*
        De editor draagt zijn eigen paginakop, net als elk ander scherm. Hij
        hangt onder /workflows/<id> en heeft dus geen regel in de
        bestemmingentabel; de titel en de stand van het opslaan komen hier
        vandaan. Zonder deze kop had dit als enige scherm geen <h1>.
      */}
      <PageHeader
        title={workflowId === null ? 'Nieuwe workflow' : 'Workflow bewerken'}
        description={
          errors.length > 0
            ? `${errors.length} punt(en) moeten nog kloppen voordat u kunt opslaan.`
            : dirty
              ? 'Er zijn wijzigingen die nog niet bewaard zijn.'
              : 'Alles is bewaard.'
        }
        actions={
          <>
            <button type="button" className="btn" onClick={props.onBack}>
              Terug
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={save.isPending || errors.length > 0 || (!dirty && workflowId !== null)}
              onClick={() => save.mutate()}
           >
              {save.isPending ? <Spinner /> : 'Opslaan'}
            </button>
          </>
        }
      />
      <Section>
        <div className="editor-toolbar">
          <div className="field grow">
            <label htmlFor="wf-title">Naam van de workflow</label>
            <input
              id="wf-title"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setDirty(true);
              }}
            />
          </div>
          {workflowId !== null && (
            <div className="field">
              <label htmlFor="wf-run">Een eerdere run erover leggen</label>
              <select id="wf-run" value={runId} onChange={(event) => setRunId(event.target.value)}>
                <option value="">Geen run gekozen</option>
                {(executions.data ?? []).map((execution) => (
                  <option key={execution.id} value={execution.id}>
                    {formatDateTime(execution.startedAt)} · {execution.status}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {errors.length > 0 && (
          <div className="alert" role="alert">
            <strong>Nog niet compleet.</strong>
            <ul className="issue-list">
              {errors.map((issue) => (
                <li key={`${issue.nodeId ?? ''}-${issue.message}`}>{issue.message}</li>
              ))}
            </ul>
          </div>
        )}

        {errors.length === 0 && serverIssues.some((issue) => issue.severity === 'warning') && (
          <div className="alert info" role="status">
            <strong>Opgeslagen, met kanttekeningen.</strong>
            <ul className="issue-list">
              {serverIssues
                .filter((issue) => issue.severity === 'warning')
                .map((issue) => (
                  <li key={`${issue.nodeId ?? ''}-${issue.message}`}>{issue.message}</li>
                ))}
            </ul>
          </div>
        )}
      </Section>

      <div className="editor">
        <aside className="editor-palette">
          <h3>Stappen</h3>
          {(catalogue.data ?? []).map((entry) => (
            <button
              key={entry.type}
              type="button"
              className="palette-item"
              title={entry.description}
              onClick={() => addFromPalette(entry)}
           >
              <span className={`palette-kind kind-${entry.kind}`} aria-hidden="true" />
              <span>
                <strong>{entry.label}</strong>
                <em>{entry.description}</em>
              </span>
            </button>
          ))}
        </aside>

        <div className="editor-canvas" data-testid="editor-canvas">
          <ReactFlow<EditorFlowNode, Edge>
            nodes={flowNodes}
            edges={flowEdges}
            nodeTypes={NODE_TYPES}
            colorMode="dark"
            fitView
            onInit={(instance) => {
              flow.current = instance;
            }}
            proOptions={{ hideAttribution: false }}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeClick={(_event, node) => setSelected(node.id)}
            onPaneClick={() => setSelected(null)}
         >
            <Background />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>

        <aside className="editor-inspector">
          {selectedNode === undefined ? (
            <div className="inspector-empty">
              <strong>Kies een stap</strong>
              <p>
                Klik links op een stap om hem toe te voegen, sleep hem op zijn plek en verbind de bolletjes aan de
                rechterkant met de volgende stap.
              </p>
            </div>
          ) : (
            <NodeInspector
              node={selectedNode}
              type={typesByKey.get(selectedNode.type)}
              graph={graph}
              issues={perNode.get(selectedNode.id) ?? []}
              connections={connectionOptions}
              samples={samples}
              onRename={(next) => update((current) => patchNode(current, selectedNode.id, { name: next }))}
              onParameter={(key, value) =>
                update((current) => setParameter(current, selectedNode.id, key, value))
              }
              onMeta={(patch) => update((current) => patchNode(current, selectedNode.id, patch))}
              onRemove={() => {
                update((current) => removeNode(current, selectedNode.id));
                setSelected(null);
              }}
            />
          )}
        </aside>
      </div>

      {runId !== '' && (
        <Section title="Wat er in deze run gebeurde" subtitle="Per stap, in de volgorde waarin de motor ze afwerkte" padded={false}>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Stap</th>
                  <th>Resultaat</th>
                  <th className="right">Pogingen</th>
                  <th className="right">Duur</th>
                  <th>Melding</th>
                </tr>
              </thead>
              <tbody>
                {(steps.data ?? []).map((step) => (
                  <tr key={`${step.sequence}-${step.nodeId}`}>
                    <td>{step.nodeName}</td>
                    <td>{STEP_LABEL[step.status] ?? step.status}</td>
                    <td className="right mono">{step.attempts}</td>
                    <td className="right mono">{formatDuration(step.durationMs)}</td>
                    <td className="small muted">{step.error ?? '—'}</td>
                  </tr>
                ))}
                {(steps.data ?? []).length === 0 && (
                  <tr>
                    <td colSpan={5} className="small muted">
                      Deze run heeft geen stappen vastgelegd. Dat gebeurt alleen bij workflows op de eigen motor.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Section>
      )}

      {hasWebhookTrigger && workflowId !== null && <WebhookPanel workflowId={workflowId} />}
    </>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * Het adres waarop deze workflow start.
 *
 * Een webhook-trigger zonder endpoint is een workflow die nooit afgaat. Hij
 * hier kunnen aanmaken is het verschil tussen een tekening en iets dat draait.
 * Zonder ondertekeningsgeheim kan íedereen die het adres kent de workflow
 * starten; dat staat er daarom met zoveel woorden bij.
 */
function WebhookPanel(props: { workflowId: string }): JSX.Element {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [secret, setSecret] = useState('');

  const endpoints = useQuery({
    queryKey: ['webhook-endpoints'],
    queryFn: () => api<WebhookEndpoint[]>('/api/webhook-endpoints'),
    retry: false,
  });

  const create = useMutation({
    mutationFn: () =>
      api<{ url: string }>('/api/webhook-endpoints', {
        method: 'POST',
        body: {
          source: 'generic',
          workflowId: props.workflowId,
          ...(secret.trim() === '' ? { requireSignature: false } : { signingSecret: secret.trim() }),
        },
      }),
    onSuccess: () => {
      setSecret('');
      toast.success('Het webhook-adres staat klaar', 'Geef dit adres aan de partij die de workflow moet starten.');
      void queryClient.invalidateQueries({ queryKey: ['webhook-endpoints'] });
    },
    onError: (caught) => toast.fromError(caught, 'Het adres kon niet worden aangemaakt.'),
  });

  const mine = (endpoints.data ?? []).filter((endpoint) => endpoint.workflowId === props.workflowId);

  return (
    <Section
      title="Startadres"
      subtitle="Deze workflow begint met een webhook, dus er moet een adres zijn waar die op binnenkomt"
   >
      {mine.length > 0 ? (
        <div className="stack">
          {mine.map((endpoint) => (
            <div className="field" key={endpoint.id}>
              <label htmlFor={`endpoint-${endpoint.id}`}>
                Webhook-adres {endpoint.requireSignature ? '(handtekening vereist)' : '(zonder handtekening)'}
              </label>
              <input
                id={`endpoint-${endpoint.id}`}
                readOnly
                value={endpoint.url}
                onFocus={(event) => event.currentTarget.select()}
              />
            </div>
          ))}
        </div>
      ) : (
        <>
          <p>
            Er is nog geen adres voor deze workflow. Vult u een geheim in, dan controleren wij bij elke melding de
            handtekening — laat u het leeg, dan kan iedereen die het adres kent deze workflow starten.
          </p>
          <div className="field">
            <label htmlFor="wh-secret">Ondertekeningsgeheim (optioneel)</label>
            <input
              id="wh-secret"
              type="password"
              autoComplete="off"
              value={secret}
              onChange={(event) => setSecret(event.target.value)}
              placeholder="Het geheim dat uw leverancier gebruikt"
            />
          </div>
          <button type="button" className="btn primary" disabled={create.isPending} onClick={() => create.mutate()}>
            {create.isPending ? <Spinner /> : 'Adres aanmaken'}
          </button>
        </>
      )}
    </Section>
  );
}
