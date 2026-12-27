import type { GameFlowPhase } from './game-flow-schema';
import type { Project, StageAction } from './model';

export function hasBlueprintResults(action: StageAction) {
  return action.kind === 'blueprint' && !!action.outputs && Object.keys(action.outputs).length > 0;
}

export const boundResultsMessage = '本句正在接收蓝图结果。请先解除接收，再封装演出或保存为效果。';

type CallLocation =
  | { kind: 'gameFlow'; phase: GameFlowPhase; stepId: string; name?: string }
  | { kind: 'story'; nodeId: string; lineId: string; index: number; name: string; lineNumber: number };

type BindingUse = CallLocation & { graphId: string; direction: 'input' | 'output'; pinId: string; bindings: Record<string, string> };

export function blueprintBindingUses(project: Project, variableId: string) {
  const uses: BindingUse[] = [];
  function collect(call: { inputBindings?: Record<string, string>; outputs?: Record<string, string> }, graphId: string, location: CallLocation) {
    for (const [direction, bindings] of [['input', call.inputBindings], ['output', call.outputs]] as const) {
      if (!bindings) continue;
      for (const [pinId, id] of Object.entries(bindings)) {
        if (id === variableId) uses.push({ ...location, graphId, direction, pinId, bindings });
      }
    }
  }
  const flow = project.gameFlow;
  if (flow) for (const phase of ['beforeTitle', 'beforeNewGame'] as const) {
    for (const step of phase === 'beforeTitle' ? flow.beforeTitle.steps : flow.beforeNewGame) {
      if (step.kind === 'blueprint') collect(step, step.graphId, { kind: 'gameFlow', phase, stepId: step.id, name: step.name });
    }
  }
  for (const node of project.nodes) if (node.kind === 'passage') {
    for (const [lineIndex, line] of node.lines.entries()) for (const [index, action] of line.actions.entries()) {
      if (action.kind !== 'blueprint' || !action.inputBindings && !action.outputs) continue;
      collect(action, action.blueprintId, { kind: 'story', nodeId: node.id, name: node.name, lineId: line.id, lineNumber: lineIndex + 1, index });
    }
  }
  return uses;
}

export function blueprintBindingProtection(project: Project, variableId: string) {
  const uses = blueprintBindingUses(project, variableId);
  if (uses.some(use => use.direction === 'output')) return '此参数正在接收蓝图结果，请先解除接收';
  if (uses.length) return '此参数正在传入蓝图，请先解除输入绑定';
}
