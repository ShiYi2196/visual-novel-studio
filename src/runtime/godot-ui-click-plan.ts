import { defaultBlueprintValue } from '../core/blueprint';
import { variableAssetKind, type BlueprintValue, type Project, type UiComponent } from '../core/model';
import { projectGraphs } from '../core/project-resources';
import { findUiClickPlan, uiButtonClickPlan, uiClickPlanRows, uiClickStepBranches } from '../core/ui-click-plan-structure';
import { uiClickPlanComponentProblems } from '../core/ui-click-steps-validation';
import { dataDialogActions, dialogRoleActionId, isFixedConfirmationParameter } from '../core/ui-confirmation';
import type { UiClickPlan, UiClickStep } from '../core/ui-interaction-stack-schema';
import type { UiValueStack } from '../core/ui-value-stack-schema';
import { uiPageInputValues, uiPageOutputDefaults } from '../core/ui-page-interface';
import type { GodotButtonAction, GodotConfirmation, GodotUiAction, GodotUiHandlers } from './godot-ui-button';
import type { GodotUiEventCall } from './godot-ui-events';
import { godotPlanInputs, godotUiStackValue, type ClickOutputs, type GodotClickValue } from './godot-ui-value';

type Builtin = Extract<UiClickStep, { kind: 'builtin' }>;
type Dialog = Extract<UiClickStep, { kind: 'dialog' }>;
type Values = Record<string, BlueprintValue>;
type Sources = Record<string, GodotClickValue>;
type RouteStep =
  | { kind: 'events'; id: string; events: GodotUiEventCall[]; outputTypes?: Record<string, string>; requiredOutputs?: string[] }
  | { kind: 'plan'; id: string; inputs: Sources; plan: GodotClickPlanRuntime }
  | { kind: 'setVariable'; id: string; variableId: string; value: GodotClickValue; assetIds?: string[] }
  | { kind: 'sound'; asset: GodotClickValue; assetIds: string[] }
  | { kind: 'story'; id: string; playback: number }
  | { kind: 'condition'; id: string; value: GodotClickValue; branches: { value: boolean; steps: RouteStep[] }[] }
  | { kind: 'dialog'; id: string; confirmation: GodotConfirmation; inputs: Record<string, GodotClickValue>;
      branches: { value: string; outputs: ClickOutputs[string]; cancelledOutputs?: Values; steps: RouteStep[] }[] }
  | { kind: 'builtin'; action: GodotUiAction; newGame?: number }
  | { kind: 'stop' };

export interface GodotClickPlanRuntime {
  steps: RouteStep[];
  inputs?: Values;
  outputs?: Sources;
}

interface ClickPlan {
  graphs: string[];
  actions: Builtin[];
  sounds?: Set<string>;
  confirmation?: GodotConfirmation;
  runtime?: GodotClickPlanRuntime;
}

function assetCandidates(project: Project, value: GodotClickValue, kind: string, allowEmpty = false): string[] {
  if (!value.assetIds?.length) throw new Error('请使用固定素材、条件选择或候选素材明确的前序结果');
  for (const id of value.assetIds) {
    if (allowEmpty && id === '') continue;
    if (!project.assets.some(asset => asset.id === id && asset.kind === kind)) {
      throw new Error(kind === 'audio' ? '音效素材不存在或不是声音文件' : '素材不存在或与目标参数的素材种类不符');
    }
  }
  return value.assetIds;
}

export function buttonMayUseAction(project: Project, component: UiComponent, action: UiComponent['action']) {
  if (component.kind !== 'button') return false;
  const attachment = uiButtonClickPlan(project.ui, component);
  if (!attachment) return component.action === action;
  const visited = new Set<string>();
  const uses = (plan?: UiClickPlan): boolean => {
    if (!plan || visited.has(plan.id)) return false;
    visited.add(plan.id);
    return [...uiClickPlanRows(plan, false)].some(step => step.kind === 'builtin' && step.action === action
      || step.kind === 'plan' && uses(findUiClickPlan(project.ui, step.planId)));
  };
  return attachment.mount.enabled !== false && uses(attachment.plan);
}

function usesAction(steps: RouteStep[], action: string): boolean {
  return steps.some(step => step.kind === 'builtin' && step.action === action
    || step.kind === 'plan' && usesAction(step.plan.steps, action)
    || (step.kind === 'condition' || step.kind === 'dialog') && step.branches.some(branch => usesAction(branch.steps, action)));
}

export function compiledButtonUses(button: GodotButtonAction | undefined, action: GodotUiAction): boolean {
  return button?.clickPlan ? usesAction(button.clickPlan.steps, action) : button?.action === action;
}

function flatten(steps: UiClickStep[]): UiClickStep[] {
  const result: UiClickStep[] = [];
  for (const step of steps) {
    if (step.enabled === false || step.kind === 'noop') continue;
    if (step.kind === 'sequence') result.push(...flatten(step.steps));
    else result.push(step);
    if (result.at(-1)?.kind === 'stop') break;
  }
  return result;
}

function prepareDialog(project: Project, dialog: Dialog, inputs: Sources, answers: Map<string, Values[]>, events?: GodotUiHandlers) {
  const supplied = uiPageInputValues(project, dialog.pageId, Object.fromEntries(Object.entries(inputs).map(([id, value]) => [id, value.initial])), false, 'data');
  const confirmation = events?.confirm?.({ pageId: dialog.pageId, inputs: supplied }, inputs, answers, !dialog.confirms);
  if (!confirmation) throw new Error('询问弹窗缺少 Godot 确认页面');
  const options = dataDialogActions(project, dialog.pageId);
  const accept = dialogRoleActionId(project, dialog.pageId, 'accept');
  const cancel = dialogRoleActionId(project, dialog.pageId, 'cancel');
  const defaults = uiPageOutputDefaults(project, dialog.pageId);
  const fixedConfirmation = isFixedConfirmationParameter(dialog.pageId, 'outputs', 'confirmed', project.ui.pageInterfaces?.[dialog.pageId]);
  const paths = dialog.branches?.length ? dialog.branches : [{ value: dialog.passActionId ?? accept, steps: [] }];
  const branches = paths.map(({ value, steps }) => {
    if (!options.some(action => action.id === value)) throw new Error('询问弹窗分支引用了未声明的结果');
    const body = flatten(steps);
    const result: Values = { ...defaults, ...confirmation.resultOutputs?.[value], actionId: value, reason: value === cancel ? 'cancelled' : 'completed' };
    if (fixedConfirmation) result.confirmed = value === accept;
    const cancelledOutputs: Values | undefined = value === cancel ? { ...defaults, actionId: value, reason: 'cancelled' } : undefined;
    if (cancelledOutputs && fixedConfirmation) cancelledOutputs.confirmed = false;
    return { value, outputs: result, steps: body, cancelledOutputs };
  });
  const accepted = branches.find(branch => branch.value === accept);
  const binary = options.length === 2 && branches.every(branch => !branch.cancelledOutputs || branch.steps[0]?.kind === 'stop');
  return { inputs, confirmation, branches, accepted, binary };
}

function simple(steps: UiClickStep[]) {
  return steps.every((step, index) => step.kind === 'stop' || step.kind === 'builtin' && index === steps.length - 1
    || step.kind === 'blueprint' && !Object.keys(step.inputs ?? {}).length);
}

function linear(steps: UiClickStep[], confirmation?: GodotConfirmation): ClickPlan {
  return { confirmation, graphs: steps.flatMap(step => step.kind === 'blueprint' ? [step.graphId] : []),
    actions: steps.filter((step): step is Builtin => step.kind === 'builtin') };
}

export function godotClickPlan(project: Project, pageId: string, component: UiComponent, events?: GodotUiHandlers,
  startGame?: (options: NonNullable<UiComponent['newGame']>) => number): ClickPlan | undefined {
  const attachment = uiButtonClickPlan(project.ui, component);
  if (!attachment) return;
  const problem = uiClickPlanComponentProblems(project, pageId, component)[0];
  if (problem) throw new Error(problem.message);
  const plan = attachment.mount.enabled !== false ? attachment.plan : undefined;
  const steps = flatten(plan?.steps ?? []);
  if (!plan || !plan.outputs?.length && simple(steps)) return linear(steps);
  const graphs = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  const actions: Builtin[] = [];
  const sounds = new Set<string>();
  const terminated = new WeakSet<RouteStep[]>();
  let remaining = 4096;

  function compile(definition: UiClickPlan, rows: UiClickStep[], argumentsById: Sources, after: UiClickStep[]): GodotClickPlanRuntime {
    const planInputs = godotPlanInputs(project, definition, argumentsById);
    const answers = new Map<string, Values[]>();
    const assets = new Map<string, Map<string, string[] | undefined>>();
    function read(stack: UiValueStack, available: ClickOutputs) {
      const value = godotUiStackValue(project, pageId, stack, available, events?.clickInputs, planInputs);
      if (stack.type !== 'asset' || value.modifiers?.length) return value;
      const { base } = value;
      const options = (base.kind === 'select' ? [base.whenTrue, base.whenFalse] : [base]).map(arm => {
        if (arm.kind === 'resource' && arm.resource === 'asset') return [arm.id];
        if (arm.kind === 'literal' && typeof arm.value === 'string') return [arm.value];
        if (arm.kind === 'planInput') {
          const initial = planInputs[arm.inputId];
          return Object.hasOwn(argumentsById, arm.inputId) ? argumentsById[arm.inputId].assetIds : typeof initial === 'string' ? [initial] : undefined;
        }
        if (arm.kind === 'stepOutput') return assets.get(arm.stepId)?.get(arm.outputId);
      });
      if (options.every((ids): ids is string[] => !!ids)) value.assetIds = [...new Set(options.flat())];
      return value;
    }
    const argumentsFor = (inputs: Record<string, UiValueStack> | undefined, available: ClickOutputs) =>
      Object.fromEntries(Object.entries(inputs ?? {}).map(([id, stack]) => [id, read(stack, available)]));

    function route(items: UiClickStep[], outputs: ClickOutputs, tail: UiClickStep[]): RouteStep[] {
      const result: RouteStep[] = [];
      for (const [index, step] of items.entries()) {
        if (--remaining < 0) throw new Error('展开后的点击步骤超过 4096 步');
        if (step.kind === 'stop') {
          result.push({ kind: 'stop' });
          terminated.add(result);
          break;
        }
        else if (step.kind === 'dialog') {
          const inputs = argumentsFor(step.inputs, outputs);
          const dialog = prepareDialog(project, step, inputs, answers, events);
          function rememberAnswers(results: Values[]) {
            answers.set(step.id, results);
            const candidates = new Map<string, string[]>();
            for (const key of Object.keys(results[0])) {
              if (results.some(answer => dialog.confirmation.resultSources?.[String(answer.actionId)]?.[key])) continue;
              const ids = results.map(answer => answer[key]);
              if (ids.every((id): id is string => typeof id === 'string')) candidates.set(key, ids);
            }
            assets.set(step.id, candidates);
          }
          const following = items.slice(index + 1).concat(tail);
          if (step.confirms && (!dialog.accepted || ![...uiClickPlanRows({ steps: flatten([...dialog.accepted.steps, ...following]) }, false)]
            .some(item => item.kind === 'builtin' && item.action === step.confirms))) {
            throw new Error('询问弹窗的放行操作与实际操作不一致');
          }
          const branches = dialog.branches.map(branch => {
            const active = branch.cancelledOutputs ?? branch.outputs;
            rememberAnswers([active]);
            const steps = route(branch.steps, { ...outputs, [step.id]: active }, following);
            if (step.confirms && branch !== dialog.accepted && (!terminated.has(steps) || usesAction(steps, step.confirms))) {
              throw new Error('系统操作的非确认分支需要结束本次点击');
            }
            return { value: branch.value, outputs: branch.outputs, cancelledOutputs: branch.cancelledOutputs, steps };
          });
          result.push({ kind: 'dialog', id: step.id, confirmation: dialog.confirmation, inputs, branches });
          const continuing = branches.filter(branch => !terminated.has(branch.steps)).map(branch => branch.cancelledOutputs ?? branch.outputs);
          if (!continuing.length) { terminated.add(result); break; }
          rememberAnswers(continuing);
          outputs[step.id] = continuing[0];
        } else if (step.kind === 'condition') {
          const value = read(step.condition, outputs);
          outputs[step.id] = { value: value.initial };
          const following = items.slice(index + 1).concat(tail);
          const branches = uiClickStepBranches(step).map(branch => ({ value: branch.value as boolean, steps: route(flatten(branch.steps), { ...outputs }, following) }));
          result.push({ kind: 'condition', id: step.id, value, branches });
          if (branches.length && branches.every(branch => terminated.has(branch.steps))) { terminated.add(result); break; }
        } else if (step.kind === 'setVariable') {
          const variable = project.variables.find(item => item.id === step.variableId);
          if (!variable || variable.source) throw new Error('请选择可写入的作品参数');
          const value = read(step.value, outputs);
          if (value.valueType !== variable.type || typeof value.initial !== typeof variable.initial) {
            throw new Error(`写入值与作品参数「${variable.name}」的类型不符`);
          }
          const kind = variableAssetKind(variable);
          const assetIds = kind ? assetCandidates(project, value, kind, true) : undefined;
          if (assetIds) assets.set(step.id, new Map([['value', assetIds]]));
          outputs[step.id] = { value: value.initial };
          result.push({ kind: 'setVariable', id: step.id, variableId: variable.id, value, assetIds });
        } else if (step.kind === 'sound') {
          const asset = read(step.asset, outputs);
          const assetIds = assetCandidates(project, asset, 'audio');
          for (const id of assetIds) sounds.add(id);
          result.push({ kind: 'sound', asset, assetIds });
        } else if (step.kind === 'blueprint') {
          const graph = graphs.get(step.graphId);
          if (!events || !graph) throw new Error('点击步骤需要有效的界面蓝图事件执行器');
          const calls = events.bindCalls(pageId, [step], outputs, events.clickInputs, planInputs);
          const ports = graph.exposedOutputs;
          outputs[step.id] = Object.fromEntries(ports.map(pin => [pin.id, pin.defaultValue ?? defaultBlueprintValue(pin.dataType)]));
          const outputTypes = ports.length ? Object.fromEntries(ports.map(pin => [pin.id, pin.dataType])) : undefined;
          const requiredOutputs = ports.filter(pin => pin.defaultValue !== undefined).map(pin => pin.id);
          result.push({ kind: 'events', id: step.id, events: calls, outputTypes, ...(requiredOutputs.length && { requiredOutputs }) });
        } else if (step.kind === 'plan') {
          const target = findUiClickPlan(project.ui, step.planId);
          if (!target?.reusable) throw new Error('点击步骤需要已公开的步骤预设');
          const inputs = argumentsFor(step.inputs, outputs);
          const child = compile(target, flatten(target.steps), inputs, items.slice(index + 1).concat(tail));
          outputs[step.id] = Object.fromEntries(Object.entries(child.outputs ?? {}).map(([id, value]) => [id, value.initial]));
          assets.set(step.id, new Map(Object.entries(child.outputs ?? {}).map(([id, value]) => [id, value.assetIds])));
          result.push({ kind: 'plan', id: step.id, plan: child, inputs });
          if (terminated.has(child.steps)) { terminated.add(result); break; }
        } else if (step.kind === 'playStory') {
          if (!events?.playStory) throw new Error('请在启动流程或剧情打开的自定义页面中使用「进入剧情」');
          result.push({ kind: 'story', id: step.id, playback: events.playStory(step) });
          if (step.mode === 'jump') { terminated.add(result); break; }
        } else if (step.kind === 'builtin') {
          const next = items[index + 1] ?? tail[0];
          if (step.action !== 'start' && next && next.kind !== 'stop') throw new Error('系统操作需要放在点击流程末尾');
          actions.push(step);
          if (step.newGame !== undefined) {
            if (step.action !== 'start' || !startGame) throw new Error('请在标题或结束页的开始游戏操作中配置新游戏');
            result.push({ kind: 'builtin', action: 'start', newGame: startGame(step.newGame) });
          } else result.push({ kind: 'builtin', action: step.action as GodotUiAction });
          if (step.action === 'start') { terminated.add(result); break; }
        } else throw new Error('Godot 点击操作支持修改参数、播放音效、询问弹窗、条件、进入剧情、步骤预设、等待执行完成的蓝图和末尾系统操作');
      }
      return result;
    }

    const available: ClickOutputs = Object.create(null);
    const runtime: GodotClickPlanRuntime = { steps: route(rows, available, after) };
    if (definition.inputs?.length) runtime.inputs = planInputs;
    if (definition.outputs?.length && !terminated.has(runtime.steps)) {
      runtime.outputs = Object.fromEntries(definition.outputs.map(port => [port.id, read(port.value, available)]));
    }
    return runtime;
  }

  if (!plan.outputs?.length && !component.confirmBeforeClick && steps[0]?.kind === 'dialog' && !steps[0].confirms) {
    const dialog = steps[0];
    const inputs = godotPlanInputs(project, plan);
    const sources = Object.fromEntries(Object.entries(dialog.inputs ?? {}).map(([id, stack]) =>
      [id, godotUiStackValue(project, pageId, stack, {}, events?.clickInputs, inputs)]));
    if (Object.values(sources).every(value => value.base.kind === 'literal')) {
      const first = prepareDialog(project, dialog, sources, new Map(), events);
      if (first.binary && first.accepted) {
        const accepted = flatten([...first.accepted.steps, ...steps.slice(1)]);
        if (simple(accepted)) return linear(accepted, first.confirmation);
      }
    }
  }
  return { actions, graphs: [], sounds, runtime: compile(plan, steps, {}, []) };
}
