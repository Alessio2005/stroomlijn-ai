import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';

/**
 * Eén blok op het canvas.
 *
 * Drie dingen moeten in één oogopslag kloppen: wat doet deze stap, klopt zijn
 * instelling, en — als er een run bijgeladen is — wat deed hij tijdens die run.
 * Dat laatste is precies wat de vorige motor ons nooit gaf: bij een overgeslagen stap staat
 * er hier waarom hij is overgeslagen.
 */

export const BRANCH_LABEL: Readonly<Record<string, string>> = {
  main: '',
  true: 'ja',
  false: 'nee',
};

/** Nederlandse weergave van de stapstatus uit `GET /api/executions/:id/steps`. */
export const STEP_LABEL: Readonly<Record<string, string>> = {
  done: 'uitgevoerd',
  skipped: 'overgeslagen',
  stopped: 'hier gestopt',
  error: 'mislukt',
  suspended: 'wacht op goedkeuring',
};

export interface FlowNodeData extends Record<string, unknown> {
  readonly name: string;
  readonly typeLabel: string;
  readonly kind: 'trigger' | 'action' | 'control';
  readonly branches: readonly string[];
  readonly errorCount: number;
  readonly warningCount: number;
  readonly runStatus: string | null;
  readonly runDetail: string | null;
}

export type EditorFlowNode = Node<FlowNodeData, 'stroomlijn'>;

export function FlowNode(props: NodeProps<EditorFlowNode>): JSX.Element {
  const { data, selected } = props;
  const branches = data.branches.length === 0 ? ['main'] : data.branches;

  const classes = ['flow-node', `kind-${data.kind}`];
  if (selected === true) classes.push('selected');
  if (data.errorCount > 0) classes.push('has-error');
  if (data.runStatus !== null) classes.push(`run-${data.runStatus}`);

  return (
    <div className={classes.join(' ')}>
      {data.kind !== 'trigger' && <Handle type="target" position={Position.Left} />}

      <div className="flow-node-head">
        <span className="flow-node-kind">{data.typeLabel}</span>
        {data.errorCount > 0 && (
          <span className="flow-node-mark danger" title={`${data.errorCount} fout(en)`}>
            !
          </span>
        )}
        {data.errorCount === 0 && data.warningCount > 0 && (
          <span className="flow-node-mark warn" title={`${data.warningCount} waarschuwing(en)`}>
            ?
          </span>
        )}
      </div>
      <strong className="flow-node-name">{data.name}</strong>
      {data.runStatus !== null && (
        <span className="flow-node-run">
          {STEP_LABEL[data.runStatus] ?? data.runStatus}
          {data.runDetail !== null && <em>{data.runDetail}</em>}
        </span>
      )}

      {branches.map((branch, index) => (
        <Handle
          key={branch}
          id={branch}
          type="source"
          position={Position.Right}
          // Bij twee takken moeten de twee uitgangen zichtbaar uit elkaar
          // liggen, anders raadt de klant welke de "ja"-tak is.
          style={branches.length === 1 ? undefined : { top: `${30 + index * 34}px` }}
        >
          {BRANCH_LABEL[branch] !== '' && <span className="flow-branch-label">{BRANCH_LABEL[branch] ?? branch}</span>}
        </Handle>
      ))}
    </div>
  );
}
