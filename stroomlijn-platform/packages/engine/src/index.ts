/**
 * @stroomlijn/engine — de executiekern van het platform.
 *
 * Waarom dit pakket bestaat: n8n's Sustainable Use License staat niet toe dat
 * klanten zélf workflows bouwen in een omgeving die wij aanbieden. Deze motor
 * is volledig eigen code en legt daarmee geen enkele beperking op aan wat we
 * onze klanten mogen laten doen.
 *
 * Twee eigenschappen die bewust anders zijn dan in de bestaande motoren:
 *
 *  - **Geen code-uitvoering.** Geen `function`-node, geen `eval`, geen
 *    `node:vm`. Een workflow is data. Node.js' `vm` is door zijn eigen
 *    documentatie geen beveiligingsmechanisme, en bij een gedeelde SaaS betekent
 *    een ontsnapping uit die sandbox toegang tot andermans gegevens.
 *  - **Geen I/O in de kern.** Alles wat het netwerk raakt komt binnen via
 *    `NodeServices`. Wat een workflow kan bereiken, bepaalt het Control Plane —
 *    niet de graaf.
 */

export {
  MAIN_BRANCH,
  isJsonObject,
  type JsonObject,
  type JsonPrimitive,
  type JsonValue,
  type NodeContext,
  type NodeField,
  type NodeFieldKind,
  type NodeInput,
  type NodeOutcome,
  type NodeServices,
  type NodeStatus,
  type NodeType,
  type RunMetadata,
  type RunResult,
  type RunState,
  type RunStatus,
  type StepRecord,
  type WorkflowEdge,
  type WorkflowGraph,
  type WorkflowNode,
} from './types.js';

export {
  ExpressionError,
  evaluateExpression,
  parseExpression,
  resolveParameters,
  resolveText,
  resolveValue,
  type ExpressionScope,
} from './expression.js';

export {
  CONDITION_OPERATORS,
  evaluateCondition,
  evaluateConditions,
  readCombinator,
  readConditions,
  validateConditions,
  type Combinator,
  type Condition,
  type ConditionOperator,
} from './conditions.js';

export {
  GraphError,
  assertValidGraph,
  branchOf,
  edgeKey,
  findTrigger,
  parseGraph,
  topologicalOrder,
  validateGraph,
  type GraphIssue,
} from './graph.js';

export { NodeRegistry } from './registry.js';

export {
  BUILTIN_NODES,
  approvalNode,
  connectorRequestNode,
  createDefaultRegistry,
  filterNode,
  httpRequestNode,
  ifNode,
  logNode,
  manualTrigger,
  setNode,
  webhookTrigger,
} from './nodes.js';

export { runWorkflow, type RunOptions } from './runner.js';
