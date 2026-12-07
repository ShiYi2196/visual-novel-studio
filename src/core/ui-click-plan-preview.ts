import type { ComponentValue } from './component-v2-schema';
import type { PageValue, Project, UiComponent, VariableValue } from './model';
import type { PreviewUiRequest, PreviewUiResult } from './preview-actions';
import { findUiClickPlan, uiClickDialogPassAction, uiClickStepBranches } from './ui-click-steps';
import { dialogRoleActionId } from './ui-confirmation';
import { uiClickPlanProblems } from './ui-click-steps-validation';
import type { UiClickPlan, UiClickStep } from './ui-interaction-stack-schema';
import { checkedUiValue } from './ui-value-source-data';
import type { UiStackInputs, UiValueStack } from './ui-value-stack-schema';
import { uiStoryPlaybackTarget } from './ui-story-playback-target';
import { resolveStoryEntry } from './story-entry';

type Values = Record<string, ComponentValue>;
export interface PreviewPlanScope { planInputs: Values; stepOutputs: Record<string, Values> }
export interface PreviewClickPlanFrame extends PreviewPlanScope { planId: string; cursor: number; stepId?: string; branch?: string | boolean }
export interface PreviewClickPlanState { version: 1; id: number; pageId: string; instance: number; componentId?: string; task?: string; frames: PreviewClickPlanFrame[] }
export interface PreviewPlanOutcome { status: 'completed' | 'aborted'; outputs: Values }
export type PreviewPlanOperation = {kind:'planGraph'; graphId:string; inputs:Values; module:boolean; stepId:string; path:string[]}
  | {kind:'planBuiltin'; action:NonNullable<UiComponent['action']>; confirmed?:boolean; newGame?:UiComponent['newGame']; preference?:UiComponent['preference']; characterId?:string; value?:VariableValue};

const abort = (): PreviewPlanOutcome => ({ status:'aborted', outputs:{} });
export function previewScalar(value: ComponentValue | undefined): VariableValue | undefined {
  if (typeof value === 'object') throw new Error('此操作需要文字、数值或开关，不能使用结构化值。');
  return value;
}
export function previewPageValues(values: Values): Record<string, PageValue> {
  return Object.fromEntries(Object.entries(values).map(([id, value]) => {
    if (Array.isArray(value)) throw new Error('弹窗参数不支持列表：' + id);
    return [id, value];
  }));
}

export function* previewClickPlan(project: Project, plan: UiClickPlan, supplied: Values, state: PreviewClickPlanState, host: {
  button?: UiComponent; alive: () => boolean; evaluate: (stack: UiValueStack, scope: PreviewPlanScope) => ComponentValue;
  write: (id: string, value: VariableValue) => boolean; sound: (asset: string) => void; diagnose: (reason: string) => void;
}): Generator<PreviewUiRequest, PreviewPlanOutcome, PreviewUiResult> {
  let budget = 4096;
  const confirmations = new Set<string>();
  const evaluateInputs = (inputs: UiStackInputs | undefined, frame: PreviewPlanScope): Values => Object.fromEntries(Object.entries(inputs ?? {}).map(([id, stack]) => [id, host.evaluate(stack, frame)]));
  const invoke = function* (definition: UiClickPlan, inputs: Values, path: string[], branchDepth: number): Generator<PreviewUiRequest, PreviewPlanOutcome, PreviewUiResult> {
    const ports = definition.inputs ?? [];
    if (Object.keys(inputs).some(id => !ports.some(port => port.id === id))) throw new Error('步骤预设实参包含未声明的端口。');
    const planInputs = Object.fromEntries(ports.map(port => {
      const value = Object.hasOwn(inputs, port.id) ? inputs[port.id] : port.defaultValue;
      if (value === undefined) throw new Error('步骤缺少输入：' + port.name);
      return [port.id, checkedUiValue(project, port.type, value, port.itemType)];
    }));
    const frame: PreviewClickPlanFrame = { planId: definition.id, cursor:0, planInputs, stepOutputs:{} };
    state.frames.push(frame);
    const rows = function* (steps: readonly UiClickStep[], scope: PreviewClickPlanFrame, depth: number): Generator<PreviewUiRequest, boolean, PreviewUiResult> {
      for (const [index, step] of steps.entries()) {
        scope.cursor = index + 1;
        if (step.enabled === false) continue;
        if (!host.alive()) return false;
        if (--budget < 0) throw new Error('点击步骤超过单次执行上限，已停止。');
        scope.stepId = step.id;
        const read = (stack: UiValueStack) => host.evaluate(stack, scope);
        let result: Values = {}, match: string | boolean | undefined;
        const branches = uiClickStepBranches(step);
        switch (step.kind) {
          case 'noop': break;
          case 'sequence': {
            if (depth >= 16) throw new Error('动作嵌套最多 16 层。');
            const child: PreviewClickPlanFrame = { ...scope, cursor:0, stepOutputs:{ ...scope.stepOutputs } };
            state.frames.push(child);
            try { if (!(yield* rows(step.steps, child, depth + 1))) return false; }
            finally { state.frames.pop(); }
            break;
          }
          case 'playStory': {
            const target = step.entry ? resolveStoryEntry(project, step.entry).node : uiStoryPlaybackTarget(project, step.target ? read(step.target) : step.nodeId);
            if (!target) throw new Error('剧情目标段落或播放方式无效。');
            const resumed = yield { kind:'playStory', nodeId:target.id, dialoguePageId:step.dialoguePageId, mode:step.mode ?? 'call', unified:!!step.entry, transition:step.transition };
            if (step.mode === 'jump' || resumed !== true) return false;
            break;
          }
          case 'stop': return false;
          case 'condition': {
            const condition = read(step.condition);
            if (typeof condition !== 'boolean') throw new Error('条件步骤需要开关值。');
            match = condition; result = { value:condition };
            if (!branches.length && !condition) return false;
            break;
          }
          case 'dialog': {
            const reply = yield { kind:'dataDialog', pageId:step.pageId, inputs:previewPageValues(evaluateInputs(step.inputs, scope)) };
            if (typeof reply !== 'object' || !reply.actionId || !['completed','cancelled'].includes(reply.reason)) return false;
            match = reply.actionId; result = { ...reply.outputs, actionId:match, reason:reply.reason };
            if (step.confirms && reply.reason === 'completed' && match === dialogRoleActionId(project, step.pageId, 'accept')) confirmations.add(step.confirms);
            if (!branches.length && (reply.reason !== 'completed' || match !== uiClickDialogPassAction(project, step.pageId, step.passActionId))) return false;
            break;
          }
          case 'setVariable': {
            const value = previewScalar(read(step.value));
            if (value === undefined || !host.write(step.variableId, value)) throw new Error('作品参数未接受步骤写入。');
            result = { value }; break;
          }
          case 'animation': {
            const componentId = step.targetId ?? host.button?.objectId ?? host.button?.id;
            if (!componentId) throw new Error('播放动画预设需要指定本页对象。');
            yield { kind:'playUiPreset', componentId, presetId:step.presetId, duration:step.duration ? previewScalar(read(step.duration)) : -1, speed:step.speed ? previewScalar(read(step.speed)) : 1, wait:step.wait ?? true }; break;
          }
          case 'sound': {
            const value = read(step.asset);
            if (typeof value !== 'string' || !project.assets.some(asset => asset.kind === 'audio' && asset.id === value)) throw new Error('音效步骤未取得有效的声音素材。');
            host.sound(value); break;
          }
          case 'builtin': {
            const reply = yield { kind:'planBuiltin', action:step.action, confirmed:confirmations.delete(step.action), newGame:step.newGame, preference:step.preference, characterId:step.characterId, value:step.value ? previewScalar(read(step.value)) : undefined };
            if (reply !== true) return false;
            break;
          }
          case 'finishDialog': yield { kind:'finishDialog', pageId:state.pageId, actionId:step.actionId, outputs:previewPageValues(evaluateInputs(step.outputs, scope)) }; break;
          case 'blueprint': case 'module': {
            const reply = yield { kind:'planGraph', graphId:step.graphId, inputs:evaluateInputs(step.inputs, scope), module:step.kind === 'module', stepId:step.id, path };
            if (typeof reply !== 'object' || reply.clickPlan?.status !== 'completed') return false;
            result = reply.clickPlan.outputs; break;
          }
          case 'plan': {
            const target = findUiClickPlan(project.ui, step.planId);
            if (!target?.reusable || path.includes(target.id) || path.length >= 32) throw new Error('步骤预设不可用或形成递归调用。');
            const outcome = yield* invoke(target, evaluateInputs(step.inputs, scope), [...path, target.id], depth);
            if (outcome.status !== 'completed') return false;
            result = outcome.outputs; break;
          }
        }
        if (!host.alive()) return false;
        scope.stepOutputs[step.id] = structuredClone(result);
        if (branches.length) {
          const branch = branches.find(branch => branch.value === match);
          if (!branch) return false;
          if (depth >= 16) throw new Error('动作嵌套最多 16 层。');
          const child: PreviewClickPlanFrame = { ...scope, cursor:0, branch:branch.value, stepOutputs:{ ...scope.stepOutputs } };
          state.frames.push(child);
          try { if (!(yield* rows(branch.steps, child, depth + 1))) return false; }
          finally { state.frames.pop(); }
        }
      }
      return host.alive();
    };
    try {
      if (!(yield* rows(definition.steps, frame, branchDepth))) return abort();
      const outputs = Object.fromEntries((definition.outputs ?? []).map(port => [port.id, host.evaluate(port.value, frame)]));
      return { status:'completed', outputs };
    } finally { state.frames.pop(); }
  };
  try {
    const problem = uiClickPlanProblems(project, plan, { pageId:state.pageId, component:host.button })[0];
    if (problem) throw new Error(problem.message);
    return yield* invoke(plan, supplied, [plan.id], 0);
  } catch (error) { host.diagnose(error instanceof Error ? error.message : String(error)); return abort(); }
}
