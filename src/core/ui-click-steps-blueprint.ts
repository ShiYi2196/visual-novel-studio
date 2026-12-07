import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintNodeValuePins } from './blueprint';
import { blueprintChoicePinId, maxBlueprintChoices } from './blueprint-choice';
import { gameDataEntry } from './game-data';
import { availableBlueprintName } from './blueprint-names';
import { blueprintGraphSchema, makeId, type BlueprintGraph, type BlueprintNode, type BlueprintValue, type Condition, type Project, type UiComponent } from './model';
import { pageAndBindingFormat, requireProjectFormat, sceneInteractionProjectFormat, uiInteractionProjectFormat } from './project-format';
import { cloneData } from './project-mutation';
import { addProjectGraphs, projectGraphs } from './project-resources';
import { commitUiClickStepsEdit, removeUiButtonClickPlan, uiClickButtonEditScopes, uiClickStepsEditProblem } from './ui-click-steps-authoring';
import { findUiClickPlan, uiButtonClickPlan, uiClickDialogActions, uiClickDialogPassAction, uiClickPlanRows, uiClickStepBranches, uiClickStepLabel, uiClickStepOutputPorts, type UiClickPort } from './ui-click-steps';
import { uiClickPlanComponentProblems } from './ui-click-steps-validation';
import { uiAncestors } from './ui-hierarchy';
import { uiClickStepValues, type UiClickPlan, type UiClickStep } from './ui-interaction-stack-schema';
import { uiPageComponents } from './ui-logic';
import { componentName } from './ui-names';
import { uiPageInterface } from './ui-page-interface';
import { uiValueSourceAtoms, type UiValueStack } from './ui-value-stack-schema';
import { setStoryEntryTarget } from './story-entry';

type Out = { node: BlueprintNode; pin: string };
type Value = { value: BlueprintValue } | (Out & { type: BlueprintNode['pins'][number]['dataType'] });
type ResultScope = Map<string, Map<string, { data: Value; port: UiClickPort }>>;

function usedResults(plan: UiClickPlan): Map<string, Set<string>> {
  const used = new Map<string, Set<string>>();
  for (const row of uiClickPlanRows(plan, false)) {
    for (const [, stack] of uiClickStepValues(row)) for (const atom of uiValueSourceAtoms(stack.base)) if (atom.kind === 'stepOutput') {
      const outputs = used.get(atom.stepId) ?? new Set<string>(); outputs.add(atom.outputId); used.set(atom.stepId, outputs);
    }
  }
  return used;
}

function usesVariable(condition: Condition | undefined, variableId: string): boolean {
  if (!condition) return false;
  if (condition.kind === 'compare') return condition.variableId === variableId;
  if (condition.kind === 'not') return usesVariable(condition.condition, variableId);
  return condition.conditions.some(item => usesVariable(item, variableId));
}

function conversionPlan(project: Project, pageId: string, componentId: string) {
  const edit = uiClickStepsEditProblem(project, pageId, componentId);
  if (edit) throw new Error(edit);
  const button = uiPageComponents(project, pageId).find(component => component.id === componentId)!;
  const current = uiButtonClickPlan(project.ui, button);
  if (!current?.plan || !current.plan.steps.some(step => step.enabled !== false)) throw new Error('没有启用的按钮步骤可以转换。');
  if (current.mount.enabled === false) throw new Error('请先启用这份点击步骤，再转为可编辑蓝图。');
  if (current.plan.outputs?.length) throw new Error('这份旧点击操作声明了共享结果，转图无法保留该接口，请保留原操作。');
  if (projectGraphs(project).length >= 256) throw new Error('作品中的蓝图资源已达上限。');
  for (const scoped of uiClickButtonEditScopes(project, pageId, button)) {
    const problem = uiClickPlanComponentProblems(scoped, pageId, button)[0];
    if (!problem) continue;
    const scheme = scoped.ui.instances?.find(instance => instance.id === scoped.ui.activeInstanceId)?.name ?? '基础方案';
    throw new Error(scoped === project ? problem.message : `界面方案「${scheme}」：${problem.message}`);
  }
  return { button, plan: current.plan };
}

export function uiClickStepsBlueprintProblem(project: Project, pageId: string, componentId: string): string | undefined {
  try {
    const { button, plan } = conversionPlan(project, pageId, componentId);
    compileButton(project, pageId, button, plan);
  } catch (error) { return error instanceof Error ? error.message : String(error); }
}

function compileButton(project: Project, pageId: string, button: UiComponent, plan: UiClickPlan): BlueprintGraph {
  const stem = componentName(button).replace(/[\r\n:：，,;；=【】@/／#]+/g, ' ').trim().slice(0, 85) || '按钮';
  const graph = createBlueprintGraph('ui', availableBlueprintName(project, `${stem} · 点击步骤`));
  const entry = graph.nodes[0]; entry.name = '按钮主操作开始'; entry.x = 40; entry.y = 80;
  graph.description = '按钮点击步骤生成的主操作。旧的外层确认、组件点击、临时前置图和原事件仍留在各自的槽位。';
  let position = 1, compiledPaths = 1;
  const arrivals = new Map([[entry.id, 1]]);
  const availability = uiClickButtonEditScopes(project, pageId, button).flatMap(scoped => [button, ...uiAncestors(uiPageComponents(scoped, pageId), button.id)]);
  const node = (type: BlueprintNode['type'], name: string, properties: BlueprintNode['properties'] = {}, lane = 0): BlueprintNode => {
    if (graph.nodes.length >= 512) throw new Error('展开后蓝图节点超过 512 个。请精简步骤，或保留原点击操作。');
    const item = blueprintNodeDefaults(type);
    item.name = name.slice(0, 120); item.properties = { ...item.properties, ...properties };
    item.x = 40 + position++ * 400; item.y = 80 + lane * 370;
    graph.nodes.push(item);
    synchronizeBlueprintNodeValuePins(project, graph, item);
    return item;
  };
  const connect = (from: Out, target: BlueprintNode, pin = 'exec_in') => {
    const problem = connectBlueprintPins(graph, from.node.id, from.pin, target.id, pin);
    if (problem) throw new Error(problem);
  };
  const connectFlow = (flow: readonly Out[], target: BlueprintNode) => {
    const paths = flow.reduce((total, start) => total + (arrivals.get(start.node.id) ?? 0), 0);
    compiledPaths += paths;
    if (compiledPaths > 4096) throw new Error('展开后的分支执行路径过多。请精简分支，或保留原点击操作。');
    arrivals.set(target.id, paths);
    for (const start of flow) connect(start, target);
  };
  const out = (value: BlueprintNode, pin = 'exec_out'): Out[] => [{ node: value, pin }];
  const read = (value: BlueprintNode, pin: string): Value => {
    const type = value.pins.find(port => port.id === pin && port.direction === 'output')?.dataType;
    if (!type || type === 'exec') throw new Error(`蓝图中的结果「${value.name} / ${pin}」未声明。`);
    return { node: value, pin, type };
  };
  const wire = (value: Value, target: BlueprintNode, pin: string) => {
    if (!target.pins.some(port => port.id === pin && port.direction === 'input')) throw new Error(`蓝图中的输入「${target.name} / ${pin}」未声明。`);
    if ('value' in value) target.properties[pin] = cloneData(value.value);
    else connect(value, target, pin);
  };
  const calculate = (stack: UiValueStack, scope: ResultScope, plan: UiClickPlan, label: string, lane: number): Value => {
    const unsupported = () => new Error(`无法将「${label}」的动态来源或叠加无损展开为蓝图；请保留原点击操作。`);
    if (stack.modifiers?.some(row => row.enabled !== false)) throw unsupported();
    const atom = stack.base;
    if (atom.kind === 'select' && (stack.type === 'boolean' || stack.type === 'number' || stack.type === 'string' || stack.type === 'story')) {
      const choose = node('select', `选择${label}`, {}, lane);
      for (const pin of choose.pins) if (pin.id !== 'condition') {
        pin.dataType = stack.type;
        if (pin.direction === 'input') pin.defaultValue = stack.type === 'boolean' ? false : stack.type === 'number' ? 0 : '';
      }
      wire(calculate({ version: 1, type: 'boolean', base: atom.condition }, scope, plan, label, lane), choose, 'condition');
      wire(calculate({ version: 1, type: stack.type, base: atom.whenTrue }, scope, plan, label, lane), choose, 'true_value');
      wire(calculate({ version: 1, type: stack.type, base: atom.whenFalse }, scope, plan, label, lane), choose, 'false_value');
      return read(choose, 'result');
    }
    if (atom.kind === 'literal' && !Array.isArray(atom.value)) return { value: atom.value };
    if (atom.kind === 'resource') return { value: atom.id };
    if (atom.kind === 'planInput') {
      const value = plan.inputs?.find(port => port.id === atom.inputId)?.defaultValue;
      if (value !== undefined && !Array.isArray(value)) return { value };
    }
    if (atom.kind === 'stepOutput') {
      const previous = scope.get(atom.stepId)?.get(atom.outputId);
      if (previous?.port.type === stack.type && ('value' in previous.data || ['number', 'boolean', 'string', 'story', 'uiTransform'].includes(stack.type))) return previous.data;
    }
    if (atom.kind === 'pageInput' && atom.pageId === pageId && ['boolean', 'number', 'string', 'story', 'uiTransform'].includes(stack.type)) {
      const input = uiPageInterface(project, pageId)?.inputs.find(port => port.id === atom.parameterId);
      if (input?.dataType === stack.type) return read(node('getPageInput', `读取页面输入「${input.name}」`, { pageId, parameterId: atom.parameterId }, lane), 'value');
    }
    if (stack.type === 'boolean' || stack.type === 'number' || stack.type === 'string') {
      if (atom.kind === 'gameData' && gameDataEntry(atom.field).type === stack.type) return read(node('getGameData', '读取' + gameDataEntry(atom.field).name, { field: atom.field }, lane), 'value');
      if (atom.kind === 'variable') {
        const variable = project.variables.find(variable => variable.id === atom.variableId);
        if (variable?.type === stack.type && !variable.source) return read(node('getVariable', `读取「${variable.name}」`, { variableId: atom.variableId }, lane), 'value');
      }
      if (atom.kind === 'pageState' && atom.pageId === pageId) {
        const variable = project.ui.pageVariables?.[pageId]?.find(variable => variable.id === atom.variableId);
        if (variable?.type === stack.type) return read(node('getVariable', `读取页面变量「${variable.name}」`, { scope: 'page', pageId, variableId: atom.variableId }, lane), 'value');
      }
    }
    throw unsupported();
  };
  const capture = (flow: readonly Out[], value: Value, name: string, lane: number) => {
    if ('value' in value || value.node.type === 'openDataDialog' || value.node.properties.scope === 'call') return { flow, value };
    const type = value.type;
    if (type !== 'number' && type !== 'boolean' && type !== 'string') throw new Error(`无法保留「${name}」的取值时点，请保留原点击操作。`);
    const variables = graph.localVariables ??= [];
    if (variables.length >= 128) throw new Error('展开后需要超过 128 个蓝图局部变量，请精简步骤或保留原点击操作。');
    const id = makeId('state');
    const localName = `${variables.length + 1} · ${name}`.slice(0, 120);
    variables.push({ id, name: localName, type, initial: type === 'boolean' ? false : type === 'number' ? 0 : '' });
    const properties = { scope: 'call', variableId: id };
    const store = node('setVariable', `记录${name}`, properties, lane);
    connectFlow(flow, store);
    wire(value, store, 'value');
    return { flow: out(store), value: read(node('getVariable', `读取已记录的${name}`, properties, lane), 'value') };
  };
  const switchValue = (flow: readonly Out[], value: Value, cases: readonly { key: string; label: string }[], label: string, lane: number): Map<string, Out[]> => {
    const result = new Map<string, Out[]>();
    let remaining = flow;
    for (let start = 0; start < cases.length; start += maxBlueprintChoices) {
      const choices = cases.slice(start, start + maxBlueprintChoices).map((item, index) => ({ id: 'choice_' + index, name: item.label.slice(0, 100), key: item.key }));
      const branch = node('switchValue', label, { cases: JSON.stringify(choices), keyType: 'string' }, lane);
      connectFlow(remaining, branch); wire(value, branch, 'key');
      for (const choice of choices) result.set(choice.key, out(branch, blueprintChoicePinId(choice.id)));
      remaining = out(branch, 'default');
    }
    return result;
  };
  const dialogCompletion = (dialog: BlueprintNode, allowCancel: boolean, lane: number) => {
    const choices = [{ id: 'completed', name: '正常完成', key: 'completed' }, ...(allowCancel ? [{ id: 'cancelled', name: '明确取消', key: 'cancelled' }] : [])];
    const allowed = node('selectByKey', '检查弹窗关闭原因', { cases: JSON.stringify(choices), keyType: 'string', valueType: 'boolean', default: false }, lane);
    wire(read(dialog, 'reason'), allowed, 'key');
    for (const choice of choices) wire({ value: true }, allowed, blueprintChoicePinId(choice.id));
    const branch = node('branch', allowCancel ? '仅正常完成或明确取消时继续' : '仅正常完成时继续', {}, lane);
    connectFlow(out(dialog), branch);
    wire(read(allowed, 'result'), branch, 'condition');
    return out(branch, 'true');
  };
  let branchLane = 0, expandedRows = 0;
  const usedByPlan = new Map<string, Map<string, Set<string>>>();
  const rows = (owner: UiClickPlan, steps: readonly UiClickStep[], initial: readonly Out[], scope: ResultScope, lane = 0): readonly Out[] => {
    const used = usedByPlan.get(owner.id) ?? usedResults(owner);
    usedByPlan.set(owner.id, used);
    let next = initial;
    for (const step of steps) {
      if (!next.length) break;
      if (step.enabled === false) continue;
      if (next.some(start => start.node.type === 'finishDataDialog')) throw new Error('弹窗提交后的步骤需要保留原按钮的关闭与存活规则，请保留原点击操作。');
      if (++expandedRows > 4096) throw new Error('展开后的步骤过多，请精简操作后再转换。');
      const label = uiClickStepLabel(project, step), branches = uiClickStepBranches(step);
      const argument = (stack: UiValueStack, name: string) => calculate(stack, scope, owner, name, lane);
      const declared: Map<string, { data: Value; port: UiClickPort }> = new Map();
      const ports = uiClickStepOutputPorts(project, step);
      const result = (id: string, data: Value) => {
        const port = ports.find(port => port.id === id);
        if (port) declared.set(id, { data, port });
      };
      if (step.kind === 'noop') continue;
      if (step.kind === 'sequence') {
        next = rows(owner, step.steps, next, new Map(scope), lane);
        continue;
      }
      if (step.kind === 'stop') {
        const stop = node('return', label, {}, lane); connectFlow(next, stop); next = []; continue;
      } else if (step.kind === 'condition') {
        let condition = argument(step.condition, '条件值');
        if (used.get(step.id)?.has('value')) {
          const captured = capture(next, condition, '条件结果', lane);
          next = captured.flow; condition = captured.value;
          result('value', condition);
        }
        const branch = node('branch', label, {}, lane);
        connectFlow(next, branch); wire(condition, branch, 'condition');
        scope.set(step.id, declared);
        next = branches.length ? branches.flatMap(choice => rows(owner, choice.steps, out(branch, String(choice.value)), new Map(scope), ++branchLane)) : out(branch, 'true');
      } else if (step.kind === 'dialog') {
        if (step.confirms) throw new Error('此弹窗携带本次操作的确认许可，请保留点击操作以维持一次性确认。');
        const dialog = node('openDataDialog', label, { pageId: step.pageId }, lane);
        connectFlow(next, dialog);
        for (const [id, stack] of Object.entries(step.inputs ?? {})) wire(argument(stack, id), dialog, 'arg_' + id);
        for (const port of ports) if (used.get(step.id)?.has(port.id)) result(port.id, read(dialog, port.id === 'actionId' || port.id === 'reason' ? port.id : 'out_' + port.id));
        scope.set(step.id, declared);
        const action = read(dialog, 'actionId'), actions = uiClickDialogActions(project, step.pageId);
        const completed = dialogCompletion(dialog, !!branches.length, lane);
        if (branches.length) {
          const choose = switchValue(completed, action, branches.map(choice => ({ key: String(choice.value), label: actions.find(item => item.id === choice.value)?.label ?? String(choice.value) })), '按弹窗结果分支', lane);
          next = branches.flatMap(choice => rows(owner, choice.steps, choose.get(String(choice.value))!, new Map(scope), ++branchLane));
        } else {
          const id = uiClickDialogPassAction(project, step.pageId, step.passActionId);
          next = switchValue(completed, action, [{ key: id, label: actions.find(item => item.id === id)?.label ?? id }], '匹配放行结果', lane).get(id)!;
        }
      } else if (step.kind === 'setVariable') {
        const affectsButton = availability.some(component => usesVariable(component.visibleWhen, step.variableId) || usesVariable(component.enabledWhen, step.variableId)
          || (['visible', 'enabled', 'active'] as const).some(property => {
            const control = component.propertyControls?.[property];
            return control?.parameterId === step.variableId || control?.stack && uiValueSourceAtoms(control.stack.base).some(atom => atom.kind === 'variable' && atom.variableId === step.variableId);
          }));
        if (affectsButton) throw new Error('写入此参数可能改变原按钮或父对象的可用状态，事件图无法保留完整的点击存活检查。');
        let value = argument(step.value, '作品参数值');
        if (used.get(step.id)?.has('value')) {
          const captured = capture(next, value, '本次写入值', lane);
          next = captured.flow; value = captured.value;
          result('value', value);
        }
        const operation = node('setVariable', label, { variableId: step.variableId }, lane);
        connectFlow(next, operation);
        wire(value, operation, 'value');
        next = out(operation);
      } else if (step.kind === 'playStory') {
        const playback = node('playStory', label, { ...(step.nodeId ? { nodeId: step.nodeId } : {}), ...(step.dialoguePageId ? { dialoguePageId: step.dialoguePageId } : {}), mode: step.mode }, lane);
        if (step.entry) setStoryEntryTarget(playback, step.entry);
        else delete playback.properties.targetKind;
        if (step.transition) playback.properties.entryTransition = JSON.stringify(step.transition);
        if (!step.entry && step.mode === 'call' && !playback.pins.some(pin => pin.id === 'exec_out')) playback.pins.push({ id: 'exec_out', name: '剧情返回后', direction: 'output', dataType: 'exec', required: false });
        synchronizeBlueprintNodeValuePins(project, graph, playback);
        if (step.target) wire(argument(step.target, '剧情位置'), playback, 'nodeId');
        else if (project.schemaVersion < sceneInteractionProjectFormat) playback.pins = playback.pins.filter(pin => pin.id !== 'nodeId');
        connectFlow(next, playback);
        next = step.mode === 'jump' ? [] : out(playback);
      } else if (step.kind === 'animation') {
        if (step.wait !== false) throw new Error('等待动画期间无法保留点击操作的完整按钮存活检查，请保留原点击操作。');
        const operation = node('playUiAnimationPreset', label, { presetId: step.presetId, componentId: step.targetId ?? button.objectId ?? button.id, wait: false }, lane);
        connectFlow(next, operation);
        if (step.duration) wire(argument(step.duration, '动画时长'), operation, 'duration');
        if (step.speed) wire(argument(step.speed, '动画倍速'), operation, 'speed');
        next = out(operation);
      } else if (step.kind === 'finishDialog') {
        const operation = node('finishDataDialog', label, { pageId, actionId: step.actionId }, lane);
        connectFlow(next, operation);
        for (const [id, stack] of Object.entries(step.outputs ?? {})) wire(argument(stack, id), operation, 'out_' + id);
        next = out(operation);
      } else if (step.kind === 'plan') {
        const child = findUiClickPlan(project.ui, step.planId);
        if (!child?.reusable || child.inputs?.length || child.outputs?.length || Object.keys(step.inputs ?? {}).length) {
          throw new Error(`旧步骤预设「${child?.name ?? step.planId}」的输入或返回接口不能无损展开，请保留原点击操作。`);
        }
        next = rows(child, child.steps, next, new Map(), lane);
      } else {
        throw new Error(`无法在事件图中保留「${label}」的执行或中止协议，请保留原点击操作。`);
      }
      scope.set(step.id, declared);
    }
    return next;
  };
  rows(plan, plan.steps, out(entry, 'exec'), new Map());
  if (graph.nodes.length === 1) throw new Error('没有可展开的点击操作。');
  const parsed = blueprintGraphSchema.safeParse(graph);
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? '无法生成符合工程格式的蓝图。');
  return graph;
}

export function convertUiClickStepsToBlueprint(project: Project, pageId: string, componentId: string, expectedPlanId?: string) {
  const { button: before, plan } = conversionPlan(project, pageId, componentId);
  if (expectedPlanId && plan.id !== expectedPlanId) throw new Error('按钮步骤已变化，请重新打开。');
  const graph = compileButton(project, pageId, before, plan);
  return commitUiClickStepsEdit(project, draft => {
    removeUiButtonClickPlan(draft, pageId, componentId);
    const button = uiPageComponents(draft, pageId).find(button => button.id === componentId)!;
    Object.assign(button, { action: 'blueprint', blueprintId: graph.id });
    addProjectGraphs(draft, graph);
    requireProjectFormat(draft, uiInteractionProjectFormat);
    requireProjectFormat(draft, pageAndBindingFormat(draft));
    return { graphId: graph.id, nodeId: graph.nodes[0].id };
  });
}
