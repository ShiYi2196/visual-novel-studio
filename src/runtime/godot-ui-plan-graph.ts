import { blueprintNodeDefaults, blueprintPin, callablePins, defaultBlueprintValue } from '../core/blueprint';
import { interactionBlueprintPins, sceneOwnedClickPlan } from '../core/blueprint-interaction';
import { componentBlueprintTransactionLimits } from '../core/component-transaction-blueprint';
import type { BlueprintGraph, BlueprintNode, BlueprintValue, Project, UiClickPlan, UiClickStep, UiValueStack } from '../core/model';
import { isReusableBlueprint, projectGraphs } from '../core/project-resources';
import { setStoryEntryTarget } from '../core/story-entry';
import { findUiClickPlan } from '../core/ui-click-plan-structure';
import { uiClickPlanProblems } from '../core/ui-click-steps-validation';
import { confirmationInputPinId, confirmationPageInterface, dataDialogActions, dialogRoleActionId } from '../core/ui-confirmation';
import { clickPlanNodeTransferProblem } from '../core/ui-interaction-transfer';
import { uiPageNodePins } from '../core/ui-page-interface';
import { checkedUiValue } from '../core/ui-value-source-data';
import type { UiValueAtom } from '../core/ui-value-stack-schema';

type Source = { fromNodeId: string; fromPinId: string };
type Value = Source | { constant: BlueprintValue };
type Values = Map<string, Value>;
type Scope = { inputs: Values; results: Map<string, Values> };

function output(node: BlueprintNode, fromPinId = 'exec_out'): Source {
  return { fromNodeId: node.id, fromPinId };
}

function checkOutputPaths(graph: BlueprintGraph, calls: BlueprintNode[]) {
  const nodes = new Map(graph.nodes.map(item => [item.id, item]));
  const execution = new Map<string, BlueprintGraph['links']>();
  const consumers = new Map<string, string[]>();
  for (const link of graph.links) {
    const from = nodes.get(link.fromNodeId)!;
    if (from.pins.find(pin => pin.id === link.fromPinId)?.dataType === 'exec') {
      const edges = execution.get(from.id) ?? [];
      edges.push(link);
      execution.set(from.id, edges);
    } else {
      const targets = consumers.get(from.id) ?? [];
      targets.push(link.toNodeId);
      consumers.set(from.id, targets);
    }
  }
  for (const call of calls) {
    if (!consumers.has(call.id)) continue;
    const bypass = new Set(graph.nodes.filter(item => item.type === 'event').map(item => item.id));
    for (const id of bypass) for (const edge of execution.get(id) ?? []) {
      if (id !== call.id || edge.fromPinId !== 'exec_out') bypass.add(edge.toNodeId);
    }
    const targets = new Set(consumers.get(call.id));
    for (const id of targets) {
      if (bypass.has(id)) throw new Error('只能在步骤预设的完成出口读取本次输出，不能从中止或未执行的路径读取');
      if (!nodes.get(id)!.pins.some(pin => pin.dataType === 'exec')) {
        for (const next of consumers.get(id) ?? []) targets.add(next);
      }
    }
  }
}

export function expandGodotClickPlanCalls(project: Project, original: BlueprintGraph, pageId?: string): BlueprintGraph {
  const calls = original.nodes.filter(node => node.type === 'runClickPlan');
  if (!calls.length) return original;
  checkOutputPaths(original, calls);
  const graph = { ...original, nodes: [...original.nodes], links: [...original.links], localVariables: [...original.localVariables ?? []] };
  const graphs = new Map(projectGraphs(project).map(target => [target.id, target]));
  const reserved = new Set([...graph.nodes, ...graph.links, ...graph.localVariables].map(item => item.id));
  let serial = 0, remaining = 4096;
  function identity() {
    while (reserved.has('click:' + ++serial)) continue;
    return 'click:' + serial;
  }
  function node(type: BlueprintNode['type'], properties: BlueprintNode['properties'] = {}) {
    if (graph.nodes.length >= componentBlueprintTransactionLimits.nodes) throw new Error('展开点击预设后，事件图节点超过上限');
    const created = blueprintNodeDefaults(type);
    created.id = identity();
    created.properties = properties;
    graph.nodes.push(created);
    return created;
  }
  function connect(value: Value, target: BlueprintNode, pin: string) {
    if ('constant' in value) target.properties[pin] = value.constant;
    else graph.links.push({ id: identity(), ...value, toNodeId: target.id, toPinId: pin });
  }
  function append(flow: Source[], target: BlueprintNode) {
    for (const source of flow) connect(source, target, 'exec_in');
    return [output(target)];
  }
  function capture(flow: Source[], type: string, value: Value): Source {
    if (type !== 'boolean' && type !== 'number' && type !== 'string') throw new Error('蓝图调用的步骤预设需要文字、数值或开关端口');
    const variableId = identity();
    graph.localVariables.push({ id: variableId, name: '步骤结果', type, initial: defaultBlueprintValue(type) });
    const fields = { scope: 'call', variableId };
    const store = node('setVariable', { ...fields });
    connect(value, store, 'value');
    const next = append(flow, store);
    flow.splice(0, flow.length, ...next);
    const getter = node('getVariable', fields);
    getter.pins[0].dataType = type;
    return output(getter, 'value');
  }
  function read(stack: UiValueStack, scope: Scope): Value {
    function atom(source: UiValueAtom): Value {
      if (source.kind === 'literal' && !Array.isArray(source.value)) return { constant: source.value };
      if (source.kind === 'resource') return { constant: source.id };
      if (source.kind === 'content' && source.binding === 'title') return { constant: project.name };
      if (source.kind === 'variable' || source.kind === 'pageState') {
        const fields: BlueprintNode['properties'] = source.kind === 'pageState' ? { scope: 'page', pageId: source.pageId, variableId: source.variableId } : { variableId: source.variableId };
        const getter = node('getVariable', fields);
        const variables = source.kind === 'pageState' ? project.ui.pageVariables?.[source.pageId] : project.variables;
        getter.pins[0].dataType = variables?.find(item => item.id === source.variableId)?.type ?? 'any';
        return output(getter, 'value');
      }
      if (source.kind === 'pageInput') {
        const getter = node('getPageInput', { pageId: source.pageId, parameterId: source.parameterId });
        getter.pins = uiPageNodePins(project, graph, getter) ?? [];
        return output(getter, 'value');
      }
      const value = source.kind === 'planInput' ? scope.inputs.get(source.inputId)
        : source.kind === 'stepOutput' ? scope.results.get(source.stepId)?.get(source.outputId) : undefined;
      if (!value) throw new Error('蓝图调用的步骤预设含有当前作用域无法读取的来源');
      return value;
    }
    const base = stack.base;
    let value: Value;
    if (base.kind === 'select') {
      const select = node('select');
      connect(atom(base.condition), select, 'condition');
      connect(atom(base.whenTrue), select, 'true_value');
      connect(atom(base.whenFalse), select, 'false_value');
      value = output(select, 'result');
    } else if (base.kind === 'template') {
      const parts = base.parts.filter(part => typeof part !== 'string');
      if (!parts.length) value = { constant: base.parts.join('') };
      else {
        if (parts.length > 1 || base.parts.some(part => typeof part === 'string' && part.includes('{value}'))) throw new Error('蓝图调用的预设文字模板只支持一个动态值');
        const format = node('formatText', { format: base.parts.map(part => typeof part === 'string' ? part : '{value}').join('') });
        const part = atom(parts[0]);
        if ('constant' in part) {
          connect(typeof part.constant === 'boolean' ? { constant: part.constant ? '是' : '否' } : part, format, 'value');
        } else {
          const pin = graph.nodes.find(item => item.id === part.fromNodeId)?.pins.find(item => item.id === part.fromPinId);
          if (pin?.dataType === 'boolean') {
            const label = node('select', { true_value: '是', false_value: '否' });
            connect(part, label, 'condition');
            connect(output(label, 'result'), format, 'value');
          } else if (pin?.dataType === 'any') throw new Error('模板中的动态值需要明确的文字、数值或开关类型');
          else connect(part, format, 'value');
        }
        value = output(format, 'text');
      }
    } else value = atom(base);
    function math(operation: string, amount: number) {
      const calculation = node('math', { operation, b: amount });
      connect(value, calculation, 'a');
      value = output(calculation, 'result');
    }
    for (const modifier of stack.modifiers ?? []) {
      if (modifier.enabled === false) continue;
      if (modifier.kind === 'number') math(modifier.operation, modifier.value);
      else if (modifier.kind === 'clamp') { math('max', modifier.min); math('min', modifier.max); }
      else if (modifier.kind === 'affix' && !modifier.prefix?.includes('{value}') && !modifier.suffix?.includes('{value}')) {
        const format = node('formatText', { format: (modifier.prefix ?? '') + '{value}' + (modifier.suffix ?? '') });
        connect(value, format, 'value');
        value = output(format, 'text');
      } else throw new Error('蓝图调用的步骤预设暂不支持此修改器');
    }
    return value;
  }

  for (const call of calls) {
    const plan = findUiClickPlan(project.ui, String(call.properties.planId));
    const problem = clickPlanNodeTransferProblem(plan, call, original.links, !!sceneOwnedClickPlan(project, original, call));
    if (!plan || problem) throw new Error(problem ?? '请选择有效且已公开的步骤预设');
    const issue = uiClickPlanProblems(project, plan, { pageId })[0];
    if (issue) throw new Error(issue.message);
    const pins = interactionBlueprintPins(call, project, original) ?? [];
    if (pins.length !== call.pins.length || pins.some(pin => !call.pins.some(actual => actual.id === pin.id && actual.direction === pin.direction && actual.dataType === pin.dataType))) {
      throw new Error('调用步骤预设的连接点与当前接口不符');
    }
    const incoming = graph.links.filter(link => link.toNodeId === call.id);
    const outgoing = graph.links.filter(link => link.fromNodeId === call.id);
    graph.nodes = graph.nodes.filter(node => node !== call);
    graph.links = graph.links.filter(link => link.toNodeId !== call.id && link.fromNodeId !== call.id);
    const aborted: Source[] = [];
    function invoke(target: UiClickPlan, flow: Source[], supplied: Values): { completed: Source[]; outputs: Values } {
      const inputs: Values = new Map();
      for (const port of target.inputs ?? []) {
        let argument = supplied.get(port.id);
        if (!argument || 'constant' in argument) {
          const value = checkedUiValue(project, port.type, argument?.constant ?? port.defaultValue, port.itemType);
          if (Array.isArray(value)) throw new Error('蓝图调用的步骤预设暂不支持列表');
          argument = { constant: value };
        }
        inputs.set(port.id, capture(flow, port.type, argument));
      }
      const scope: Scope = { inputs, results: new Map() };
      const completed = rows(target.steps, flow, scope);
      const outputs: Values = new Map();
      for (const port of target.outputs ?? []) {
        if (completed.length) outputs.set(port.id, capture(completed, port.type, read(port.value, scope)));
      }
      return { completed, outputs };
    }
    function rows(steps: UiClickStep[], flow: Source[], scope: Scope): Source[] {
      for (const step of steps) {
        if (!flow.length) break;
        if (step.enabled === false || step.kind === 'noop') continue;
        if (--remaining < 0) throw new Error('展开后的点击步骤超过 4096 步');
        const result: Values = new Map();
        const child = (): Scope => ({ inputs: scope.inputs, results: new Map(scope.results) });
        if (step.kind === 'stop') {
          aborted.push(...flow);
          return [];
        } else if (step.kind === 'sequence') {
          flow = rows(step.steps, flow, child());
        } else if (step.kind === 'setVariable') {
          const value = capture(flow, step.value.type, read(step.value, scope));
          const write = node('setVariable', { variableId: step.variableId });
          connect(value, write, 'value');
          flow = append(flow, write);
          result.set('value', value);
        } else if (step.kind === 'blueprint') {
          const target = graphs.get(step.graphId);
          if (!target || !isReusableBlueprint(target)) throw new Error('步骤预设只能调用普通函数或用户节点');
          const operation = node(target.kind === 'macro' ? 'callMacro' : 'callFunction', { graphId: target.id, wait: true });
          operation.pins = callablePins(target);
          for (const [id, stack] of Object.entries(step.inputs ?? {})) connect(read(stack, scope), operation, 'arg_' + id);
          for (const pin of target.exposedOutputs) result.set(pin.id, output(operation, 'out_' + pin.id));
          flow = append(flow, operation);
        } else if (step.kind === 'plan') {
          const target = findUiClickPlan(project.ui, step.planId);
          if (!target?.reusable) throw new Error('嵌套的步骤预设已失效');
          const argumentsById = new Map(Object.entries(step.inputs ?? {}).map(([id, stack]) => [id, read(stack, scope)]));
          const nested = invoke(target, flow, argumentsById);
          flow = nested.completed;
          scope.results.set(step.id, nested.outputs);
          continue;
        } else if (step.kind === 'playStory') {
          const play = node('playStory', { mode: step.mode });
          if (step.entry) setStoryEntryTarget(play, step.entry);
          if (step.dialoguePageId) play.properties.dialoguePageId = step.dialoguePageId;
          if (step.transition) play.properties.entryTransition = JSON.stringify(step.transition);
          if (step.nodeId) play.properties.nodeId = step.nodeId;
          if (step.target) connect(read(step.target, scope), play, 'nodeId');
          if (step.mode === 'call') play.pins.push(blueprintPin('exec_out', '返回后', 'output'));
          flow = append(flow, play);
          if (step.mode === 'jump') return [];
        } else if (step.kind === 'condition' || step.kind === 'dialog') {
          const choices = new Map<string | boolean, Source>();
          let pass: string | boolean = true;
          if (step.kind === 'condition') {
            const condition = capture(flow, 'boolean', read(step.condition, scope));
            const branch = node('branch');
            connect(condition, branch, 'condition');
            append(flow, branch);
            result.set('value', condition);
            for (const choice of [true, false]) choices.set(choice, output(branch, String(choice)));
          } else {
            if (step.confirms || dataDialogActions(project, step.pageId).length !== 2) throw new Error('蓝图调用的步骤预设需要确定、取消二选一的询问');
            const prompt = node('confirmMessage', { pageId: step.pageId, clickDialog: true });
            prompt.pins = uiPageNodePins(project, graph, prompt) ?? [];
            const definition = confirmationPageInterface(project, step.pageId);
            for (const [key, stack] of Object.entries(step.inputs ?? {})) connect(read(stack, scope), prompt, confirmationInputPinId(key, definition));
            for (const port of definition.outputs) result.set(port.id, output(prompt, 'out_' + port.id));
            append(flow, prompt);
            const accept = dialogRoleActionId(project, step.pageId, 'accept');
            const cancel = dialogRoleActionId(project, step.pageId, 'cancel');
            pass = step.passActionId ?? accept;
            for (const [key, yes, no] of [['actionId', accept, cancel], ['reason', 'completed', 'cancelled']]) {
              const variableId = identity();
              graph.localVariables.push({ id: variableId, name: key, type: 'string', initial: '' });
              for (const [choice, pin, value] of [[accept, 'yes', yes], [cancel, 'no', no]]) {
                const write = node('setVariable', { scope: 'call', variableId, value });
                connect(choices.get(choice) ?? output(prompt, pin), write, 'exec_in');
                choices.set(choice, output(write));
              }
              result.set(key, output(node('getVariable', { scope: 'call', variableId }), 'value'));
            }
          }
          scope.results.set(step.id, result);
          const branches = step.branches?.length ? step.branches : [{ value: pass, steps: [] }];
          flow = [];
          for (const [choice, source] of choices) {
            const branch = branches.find(item => item.value === choice);
            if (branch) flow.push(...rows(branch.steps, [source], child()));
            else aborted.push(source);
          }
        } else throw new Error('蓝图调用的步骤预设包含尚不支持的操作：' + step.id);
        scope.results.set(step.id, result);
      }
      return flow;
    }
    const supplied: Values = new Map();
    for (const port of plan.inputs ?? []) {
      const pin = 'arg_' + port.id;
      const sources = incoming.filter(link => link.toPinId === pin);
      if (sources.length > 1) throw new Error('步骤预设的输入连接了多个来源');
      if (sources.length) supplied.set(port.id, { fromNodeId: sources[0].fromNodeId, fromPinId: sources[0].fromPinId });
      else if (Object.hasOwn(call.properties, pin)) supplied.set(port.id, { constant: call.properties[pin] });
    }
    const starts = incoming.filter(link => link.toPinId === 'exec_in').map(({ fromNodeId, fromPinId }) => ({ fromNodeId, fromPinId }));
    const { completed, outputs } = invoke(plan, starts, supplied);
    for (const link of outgoing) {
      const target = graph.nodes.find(node => node.id === link.toNodeId);
      if (!target) throw new Error('步骤预设的后续连线已失效');
      if (link.fromPinId === 'exec_out' || link.fromPinId === 'aborted') {
        for (const source of link.fromPinId === 'exec_out' ? completed : aborted) connect(source, target, link.toPinId);
      } else {
        const source = outputs.get(link.fromPinId.slice(4));
        if (source) connect(source, target, link.toPinId);
        else if (completed.length) throw new Error('步骤预设未声明此输出');
      }
    }
  }
  return graph;
}
