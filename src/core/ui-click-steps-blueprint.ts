import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintNodeValuePins } from './blueprint';
import { blueprintChoicePinId, maxBlueprintChoices } from './blueprint-choice';
import { availableBlueprintName } from './blueprint-names';
import { blueprintGraphSchema, makeId, type BlueprintGraph, type BlueprintNode, type BlueprintValue, type Project, type UiComponent } from './model';
import { requireProjectFormat, uiInteractionProjectFormat } from './project-format';
import { cloneData } from './project-mutation';
import { addProjectGraphs, projectGraphs } from './project-resources';
import { commitUiClickStepsEdit, removeUiButtonClickPlan, uiClickStepsEditProblem } from './ui-click-steps-authoring';
import { uiButtonClickPlan, uiClickDialogActions, uiClickDialogPassAction, uiClickPlanRows, uiClickStepBranches, uiClickStepLabel, uiClickStepOutputPorts, type UiClickPort } from './ui-click-steps';
import { uiClickPlanComponentProblems } from './ui-click-steps-validation';
import { uiClickPlanLibrarySchema, uiClickStepValues, type UiClickPlan, type UiClickPlanInput, type UiClickPlanOutput, type UiClickStep } from './ui-interaction-stack-schema';
import { uiPageComponents } from './ui-logic';
import { componentName } from './ui-names';
import { uiValueSourceAtoms, type UiValueAtom, type UiValueStack, type UiValueType } from './ui-value-stack-schema';

type Out = { node: BlueprintNode; pin: string };
type Value = { value: BlueprintValue } | (Out & { type: BlueprintNode['pins'][number]['dataType'] });
type ResultScope = Map<string, Map<string, { data: Value; port: UiClickPort }>>;
type CompiledButton = { graph: BlueprintGraph; plans: UiClickPlan[] };

function usedResults(plan: UiClickPlan): Map<string, Set<string>> {
  const used = new Map<string, Set<string>>();
  for (const row of uiClickPlanRows(plan, false)) {
    for (const [, stack] of uiClickStepValues(row)) for (const atom of uiValueSourceAtoms(stack.base)) if (atom.kind === 'stepOutput') {
      const outputs = used.get(atom.stepId) ?? new Set<string>(); outputs.add(atom.outputId); used.set(atom.stepId, outputs);
    }
  }
  return used;
}

export function uiClickStepsBlueprintProblem(project: Project, pageId: string, componentId: string): string | undefined {
  const edit = uiClickStepsEditProblem(project, pageId, componentId);
  if (edit) return edit;
  const button = uiPageComponents(project, pageId).find(component => component.id === componentId)!;
  const current = uiButtonClickPlan(project.ui, button);
  if (!current?.plan || !current.plan.steps.some(step => step.enabled !== false)) return '没有启用的按钮步骤可以转换。';
  if (current.mount.enabled === false) return '请先启用这份点击步骤，再转为可编辑蓝图。';
  if (current.plan.outputs?.length) return '直接挂载的计划声明了共享结果，请保留预设，或先将结果移到调用预设步骤。';
  if (projectGraphs(project).length >= 256) return '作品中的蓝图资源已达上限。';
  const problems = uiClickPlanComponentProblems(project, pageId, button);
  if (problems.length) return problems[0].message;
  const used = usedResults(current.plan);
  for (const row of uiClickPlanRows(current.plan, false)) {
    if (row.kind !== 'module' && row.kind !== 'blueprint') continue;
    const graph = projectGraphs(project).find(graph => graph.id === row.graphId);
    const optional = uiClickStepOutputPorts(project, row).find(port => used.get(row.id)?.has(port.id)
      && (port.type === 'any' || (port.defaultValue === undefined && !port.required && graph?.actionModule?.passOutputId !== port.id)));
    if (optional) return `该蓝图读取可能没有写入的结果「${optional.name}」。请为结果提供明确的输出契约，或保留原步骤。`;
  }
}

function compileButton(project: Project, pageId: string, button: UiComponent, plan: UiClickPlan): CompiledButton {
  const stem = componentName(button).replace(/[\r\n:：，,;；=【】@/／#]+/g, ' ').trim().slice(0, 85) || '按钮';
  const graph = createBlueprintGraph('ui', availableBlueprintName(project, `${stem} · 点击步骤`));
  const entry = graph.nodes[0]; entry.name = '按钮主操作开始'; entry.x = 40; entry.y = 80;
  graph.description = '按钮点击步骤生成的主操作。旧的外层确认、组件点击、临时前置图和原事件仍留在各自的槽位。';
  const plans: UiClickPlan[] = [];
  const used = usedResults(plan);
  const scopeProject = () => ({ ...project, ui: { ...project.ui, clickPlans: [...(project.ui.clickPlans ?? []), ...plans] } });
  let position = 1;
  const node = (type: BlueprintNode['type'], name: string, properties: BlueprintNode['properties'] = {}, lane = 0): BlueprintNode => {
    if (graph.nodes.length >= 512) throw new Error('展开后蓝图节点超过 512 个。请将一部分步骤另存为可复用预设，再转换。');
    const item = blueprintNodeDefaults(type);
    item.name = name.slice(0, 120); item.properties = { ...item.properties, ...properties };
    item.x = 40 + position++ * 400; item.y = 80 + lane * 370;
    graph.nodes.push(item);
    synchronizeBlueprintNodeValuePins(scopeProject(), graph, item);
    return item;
  };
  const connect = (from: Out, target: BlueprintNode, pin = 'exec_in') => {
    const problem = connectBlueprintPins(graph, from.node.id, from.pin, target.id, pin);
    if (problem) throw new Error(problem);
  };
  const connectFlow = (flow: readonly Out[], target: BlueprintNode) => { for (const start of flow) connect(start, target); };
  const out = (value: BlueprintNode, pin = 'exec_out'): Out[] => [{ node: value, pin }];
  const read = (value: BlueprintNode, pin: string): Value => {
    const type = value.pins.find(port => port.id === pin && port.direction === 'output')?.dataType;
    if (!type || type === 'exec') throw new Error(`蓝图中的结果「${value.name} / ${pin}」未声明。`);
    return { node: value, pin, type };
  };
  const wire = (value: Value, target: BlueprintNode, pin: string) => {
    if ('value' in value) target.properties[pin] = cloneData(value.value);
    else connect(value, target, pin);
  };
  const inputs = new Map((plan.inputs ?? []).map(port => [port.id, port]));
  const types = (port: UiClickPort, fallback?: UiValueType) => port.type === 'any' ? fallback : port.type;
  const prior = (scope: ResultScope, atom: UiValueAtom) => atom.kind === 'stepOutput' ? scope.get(atom.stepId)?.get(atom.outputId) : undefined;
  const simple = (stack: UiValueStack, scope: ResultScope): Value | undefined => {
    if (stack.modifiers?.some(row => row.enabled !== false)) return;
    const atom = stack.base;
    if (atom.kind === 'literal' && !Array.isArray(atom.value)) return { value: atom.value };
    if (atom.kind === 'resource') return { value: atom.id };
    if (atom.kind === 'planInput') {
      const value = inputs.get(atom.inputId)?.defaultValue;
      if (value !== undefined && !Array.isArray(value)) return { value };
    }
    if (atom.kind === 'stepOutput') {
      const previous = prior(scope, atom);
      if (previous && types(previous.port) === stack.type && (!stack.itemType || previous.port.itemType === stack.itemType)) return previous.data;
    }
  };
  const generated = (step: UiClickStep | undefined, label: string, scope: ResultScope, stacks: readonly UiValueStack[], lane: number,
    build: (rewrite: (stack: UiValueStack) => UiValueStack) => Pick<UiClickPlan, 'outputs' | 'steps'>) => {
    const identities = new Map<string, string>(), args: UiClickPlanInput[] = [], wires = new Map<string, Value>();
    const key = (atom: Extract<UiValueAtom, { kind: 'stepOutput' | 'planInput' }>) => atom.kind === 'stepOutput' ? `output/${atom.stepId}/${atom.outputId}` : `input/${atom.inputId}`;
    for (const stack of stacks) for (const atom of uiValueSourceAtoms(stack.base)) {
      if (atom.kind !== 'stepOutput' && atom.kind !== 'planInput') continue;
      const address = key(atom);
      if (identities.has(address)) continue;
      const id = `input_${args.length}`, previous = prior(scope, atom), original = atom.kind === 'planInput' ? inputs.get(atom.inputId) : undefined;
      const port = previous?.port ?? original, type = port && types(port, stack.type);
      if (!port || !type || previous?.port.type === 'any') throw new Error(`无法保持步骤「${label}」的输入作用域和结果类型。`);
      identities.set(address, id);
      args.push({ id, name: port.name, type, itemType: port.itemType, ...(original ? { defaultValue: original.defaultValue } : {}) });
      if (previous) wires.set(id, previous.data);
    }
    const atom = (source: UiValueAtom): UiValueAtom => source.kind === 'stepOutput' || source.kind === 'planInput' ? { kind: 'planInput', inputId: identities.get(key(source))! } : cloneData(source);
    const rewrite = (stack: UiValueStack): UiValueStack => {
      const base = stack.base;
      return { ...cloneData(stack), base: base.kind === 'template' ? { ...base, parts: base.parts.map(part => typeof part === 'string' ? part : atom(part)) }
        : base.kind === 'select' ? { kind: 'select', condition: atom(base.condition), whenTrue: atom(base.whenTrue), whenFalse: atom(base.whenFalse) } : atom(base) };
    };
    const helper: UiClickPlan = { version: 1, id: makeId('click_step_source'), name: `${stem} · ${label}`.slice(0, 120), reusable: true, inputs: args,
      description: step ? '由按钮转为蓝图时保留的一步操作。只修改这一个节点的参数和运行行为，执行顺序与分支在调用蓝图里编辑。' : '保留这一处来源和修改器的读取规则；计算结果在蓝图连线上可见。', ...build(rewrite) };
    plans.push(helper);
    const call = node('runClickPlan', label, { planId: helper.id }, lane);
    for (const [id, value] of wires) wire(value, call, 'arg_' + id);
    return call;
  };
  const calculate = (flow: readonly Out[], stack: UiValueStack, scope: ResultScope, name: string, lane: number) => {
    const direct = simple(stack, scope);
    if (direct) return { flow, value: direct };
    const call = generated(undefined, `读取${name}`, scope, [stack], lane, rewrite => ({ steps: [], outputs: [{ id: 'value', name, type: stack.type, itemType: stack.itemType, value: rewrite(stack) }] }));
    connectFlow(flow, call);
    return { flow: out(call), value: read(call, 'out_value') };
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
  let branchLane = 0;
  const rows = (steps: readonly UiClickStep[], initial: readonly Out[], scope: ResultScope, lane = 0): readonly Out[] => {
    let next = initial;
    for (const step of steps) {
      if (step.enabled === false || !next.length) continue;
      const label = uiClickStepLabel(project, step), branches = uiClickStepBranches(step);
      const declared: Map<string, { data: Value; port: UiClickPort }> = new Map();
      const ports = uiClickStepOutputPorts(project, step);
      const result = (id: string, data: Value) => {
        const port = ports.find(port => port.id === id);
        if (port) declared.set(id, { data, port });
      };
      if (step.kind === 'stop') {
        const stop = node('return', label, {}, lane); connectFlow(next, stop); next = []; continue;
      } else if (step.kind === 'condition') {
        const condition = calculate(next, step.condition, scope, '条件值', lane);
        const branch = node('branch', label, {}, lane);
        connectFlow(condition.flow, branch); wire(condition.value, branch, 'condition');
        result('value', condition.value); scope.set(step.id, declared);
        next = branches.length ? branches.flatMap(choice => rows(choice.steps, out(branch, String(choice.value)), new Map(scope), ++branchLane)) : out(branch, 'true');
      } else if (step.kind === 'dialog') {
        const values = new Map<string, Value>();
        for (const [id, stack] of Object.entries(step.inputs ?? {})) {
          const found = calculate(next, stack, scope, id, lane); next = found.flow; values.set(id, found.value);
        }
        const dialog = node('openDataDialog', label, { pageId: step.pageId }, lane);
        connectFlow(next, dialog);
        for (const [id, data] of values) wire(data, dialog, 'arg_' + id);
        for (const port of ports) result(port.id, read(dialog, port.id === 'actionId' || port.id === 'reason' ? port.id : 'out_' + port.id));
        scope.set(step.id, declared);
        const action = read(dialog, 'actionId'), actions = uiClickDialogActions(project, step.pageId);
        const completed = dialogCompletion(dialog, !!branches.length, lane);
        if (branches.length) {
          const choose = switchValue(completed, action, branches.map(choice => ({ key: String(choice.value), label: actions.find(item => item.id === choice.value)?.label ?? String(choice.value) })), '按弹窗结果分支', lane);
          next = branches.flatMap(choice => rows(choice.steps, choose.get(String(choice.value))!, new Map(scope), ++branchLane));
        } else {
          const id = uiClickDialogPassAction(project, step.pageId, step.passActionId);
          next = switchValue(completed, action, [{ key: id, label: actions.find(item => item.id === id)?.label ?? id }], '匹配放行结果', lane).get(id)!;
        }
      } else if (step.kind === 'setVariable' || step.kind === 'sound' && step.asset.base.kind === 'resource' || step.kind === 'animation') {
        const stacks = uiClickStepValues(step), values = new Map<string, Value>();
        for (const [[id], stack] of stacks) {
          const calculated = calculate(next, stack, scope, id === 'asset' ? '音效' : id === 'duration' ? '时长' : id === 'speed' ? '倍速' : '参数值', lane);
          next = calculated.flow; values.set(id, calculated.value);
        }
        const operation = step.kind === 'setVariable' ? node('setVariable', label, { variableId: step.variableId }, lane)
          : step.kind === 'sound' ? node('playSound', label, {}, lane)
          : node('playUiAnimationPreset', label, { presetId: step.presetId, componentId: step.targetId ?? button.objectId ?? button.id, wait: step.wait ?? true }, lane);
        connectFlow(next, operation);
        for (const [id, data] of values) wire(data, operation, id === 'asset' ? 'assetId' : id);
        if (step.kind === 'setVariable') result('value', values.get('value')!);
        next = out(operation);
      } else if (step.kind === 'plan') {
        const values = new Map<string, Value>();
        for (const [id, stack] of Object.entries(step.inputs ?? {})) {
          const found = calculate(next, stack, scope, id, lane); next = found.flow; values.set(id, found.value);
        }
        const call = node('runClickPlan', label, { planId: step.planId }, lane);
        connectFlow(next, call);
        for (const [id, data] of values) wire(data, call, 'arg_' + id);
        for (const port of ports) result(port.id, read(call, 'out_' + port.id));
        next = out(call);
      } else {
        const stacks = uiClickStepValues(step), leaf = cloneData(step);
        const helper = generated(step, label, scope, stacks.map(([, stack]) => stack), lane, rewrite => {
          const rewriteValues = (values: Record<string, UiValueStack>) => Object.fromEntries(Object.entries(values).map(([id, value]) => [id, rewrite(value)]));
          if (leaf.kind === 'builtin' && leaf.value) leaf.value = rewrite(leaf.value);
          if (leaf.kind === 'sound') leaf.asset = rewrite(leaf.asset);
          if (leaf.kind === 'finishDialog' && leaf.outputs) leaf.outputs = rewriteValues(leaf.outputs);
          if ((leaf.kind === 'blueprint' || leaf.kind === 'module') && leaf.inputs) leaf.inputs = rewriteValues(leaf.inputs);
          const outputs: UiClickPlanOutput[] = ports.filter(port => used.get(step.id)?.has(port.id)).map(port => {
            const type = types(port);
            if (!type) throw new Error(`“${port.name}”未声明可复用的结果类型，不能无损转换。`);
            return { id: port.id, name: port.name, type, itemType: port.itemType, value: { version: 1, type, itemType: port.itemType, base: { kind: 'stepOutput', stepId: leaf.id, outputId: port.id } } };
          });
          return { steps: [leaf], outputs };
        });
        connectFlow(next, helper);
        for (const port of ports) if (used.get(step.id)?.has(port.id)) result(port.id, read(helper, 'out_' + port.id));
        next = out(helper);
      }
      scope.set(step.id, declared);
    }
    return next;
  };
  rows(plan.steps, out(entry, 'exec'), new Map());
  const parsed = blueprintGraphSchema.safeParse(graph);
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? '无法生成符合工程格式的蓝图。');
  return { graph, plans };
}

export function convertUiClickStepsToBlueprint(project: Project, pageId: string, componentId: string, expectedPlanId?: string) {
  const problem = uiClickStepsBlueprintProblem(project, pageId, componentId);
  if (problem) throw new Error(problem);
  const before = uiPageComponents(project, pageId).find(button => button.id === componentId)!;
  const attachment = uiButtonClickPlan(project.ui, before)!;
  if (expectedPlanId && attachment.planId !== expectedPlanId) throw new Error('按钮步骤已变化，请重新打开。');
  const { graph, plans } = compileButton(project, pageId, before, attachment.plan!);
  return commitUiClickStepsEdit(project, draft => {
    removeUiButtonClickPlan(draft, pageId, componentId);
    const button = uiPageComponents(draft, pageId).find(button => button.id === componentId)!;
    const library = [...(draft.ui.clickPlans ?? []), ...plans];
    if (plans.length) {
      const valid = uiClickPlanLibrarySchema.safeParse(library);
      if (!valid.success) throw new Error(valid.error.issues[0]?.message ?? '转换后步骤引用不符合工程格式。');
      draft.ui.clickPlans = library;
    }
    Object.assign(button, { action: 'blueprint', blueprintId: graph.id });
    addProjectGraphs(draft, graph);
    requireProjectFormat(draft, uiInteractionProjectFormat);
    return { graphId: graph.id, nodeId: graph.nodes[0].id };
  });
}
