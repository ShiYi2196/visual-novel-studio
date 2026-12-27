import type { BlueprintGraph, BlueprintNode, Project } from './model';
import { blueprintInputValue, blueprintTypesCompatible } from './blueprint';
import { evaluateBlueprintNumeric, isBlueprintNumericType, type BlueprintNumericResult } from './blueprint-numeric';
import { createValidatedNumericProfileBindings, numericNodeDefinition, numericNodeDefinitions } from './blueprints/numeric-registry';
import { blueprintTransformFields } from './blueprint-ui-transform';
import { isUiTransform, type UiTransform } from './ui-transform-value';
import { projectGraphs } from './project-resources';
import { blueprintUiPropertyDefinition, type BlueprintUiPropertyRow } from './blueprint-ui-property-batch';
import type { ScriptTransaction, ScriptType, ScriptValue } from './behavior-script';

export type ComponentTransactionNumericHandler = (input: (pin: string) => unknown, mode?: unknown) => BlueprintNumericResult;
/** Real synchronous evaluator functions; this table is also the support evidence. */
export const previewComponentTransactionNumericBindings = createValidatedNumericProfileBindings<ComponentTransactionNumericHandler>('preview-component-transaction', numericNodeDefinitions, numericNodeDefinitions.map(definition => ({
  storedType: definition.storedType, definitionId: definition.id, contractVersion: definition.contractVersion, semanticVersion: definition.semanticVersion,
  handler: (input, mode) => evaluateBlueprintNumeric(definition.storedType, input, mode),
})));

export const componentBlueprintTransactionLimits = { callDepth: 16, dataDepth: 64, nodes: 512, links: 2048, graphs: 128 } as const;
export const componentBlueprintTransactionNodes = [
  'event', 'sequence', 'branch', 'return', 'setOutput', 'getInput', 'literal', 'math', 'compare', 'comment',
  'not', 'and', 'or', 'xor', 'select', 'formatText', 'getUiProperty', 'setUiProperty', 'makeUiTransform', 'callFunction',
  ...previewComponentTransactionNumericBindings.storedTypes,
];
export const componentBlueprintTransactionAnyNodes = ['compare', 'formatText', 'setOutput', 'getInput', 'select', 'literal'];
const supportedNodes = new Set(componentBlueprintTransactionNodes);
const anyNodes = new Set(componentBlueprintTransactionAnyNodes);
const componentIdPattern = /^[a-z][a-z0-9_]{0,63}$/;
const activeCalls = new WeakMap<ScriptTransaction, string[]>();

export interface ComponentBlueprintProblem { graphId: string; graphName: string; message: string; nodeId?: string }

export type ComponentTransactionPropertyRow = Omit<BlueprintUiPropertyRow, 'property' | 'writeMode'> & { property: 'text' | 'numberValue'; writeMode: 'override' };

export function componentTransactionPropertyRows(node: BlueprintNode): { rows: ComponentTransactionPropertyRow[] } | { problem: string } {
  const definition = blueprintUiPropertyDefinition(node);
  if (definition.problems.length || !definition.rows) return { problem: definition.problems.join(' ') || '组件属性列表无法读取。' };
  if (!node.pins.some(pin => pin.id === 'componentId' && pin.direction === 'input' && pin.dataType === 'component')) return { problem: '缺少界面组件目标引脚。' };
  const rows: ComponentTransactionPropertyRow[] = [];
  for (const { id, property, writeMode } of definition.rows) {
    if (/[\r\n\u2028\u2029]$/.test(id)) return { problem: '组件属性项的标识格式无效，无法确认对应的输入连线。' };
    if (property !== 'text' && property !== 'numberValue') return { problem: `界面属性节点目前只支持“文字”和“当前数值”，不能设置“${property}”。` };
    if (writeMode !== 'override') return { problem: '同步组件蓝图只支持临时覆盖文字／当前数值，不支持修改绑定源。' };
    if (!node.pins.some(pin => pin.id === id && pin.direction === 'input' && pin.dataType === (property === 'text' ? 'string' : 'number'))) return { problem: `属性“${property}”的赋值引脚缺失或类型不符，请同步节点引脚。` };
    rows.push({ id, property, writeMode });
  }
  return { rows };
}

function graphById(project: Project, graphId: string): BlueprintGraph | undefined {
  return projectGraphs(project).find(graph => graph.id === graphId);
}

function problem(project: Project, graphId: string, message: string, nodeId?: string): ComponentBlueprintProblem {
  const graph = graphById(project, graphId);
  return { graphId, graphName: graph?.name ?? graphId, message, ...(nodeId ? { nodeId } : {}) };
}

function valueTypeAllowed(type: string): type is Exclude<ScriptType, 'void'> {
  return ['string', 'number', 'boolean', 'component', 'asset', 'list', 'uiTransform'].includes(type);
}

function checkGraph(project: Project, graph: BlueprintGraph, stack: string[], completed: Map<string, number>): ComponentBlueprintProblem | undefined {
  if (stack.includes(graph.id)) return problem(project, graph.id, '同步函数存在递归调用；请拆出无环的纯计算函数。');
  const completedHeight = completed.get(graph.id);
  if (stack.length + (completedHeight ?? 1) > componentBlueprintTransactionLimits.callDepth) return problem(project, graph.id, `同步函数嵌套不能超过 ${componentBlueprintTransactionLimits.callDepth} 层。`);
  if (completedHeight !== undefined) return undefined;
  if (completed.size + stack.length >= componentBlueprintTransactionLimits.graphs) return problem(project, graph.id, '同步调用涉及过多函数。');
  if (graph.kind !== 'function' || graph.native || graph.script || graph.componentDefinition || graph.timeline || graph.timelineComponent || graph.performanceKind) {
    return problem(project, graph.id, '只支持不含组件定义、脚本、原生代码或时间轴的普通同步辅助函数。');
  }
  if (graph.nodes.length > componentBlueprintTransactionLimits.nodes || graph.links.length > componentBlueprintTransactionLimits.links) return problem(project, graph.id, '蓝图节点或连线数量超出同步执行上限。');
  const entries = graph.nodes.filter(node => node.type === 'event');
  if (entries.length !== 1) return problem(project, graph.id, '同步蓝图必须且只能有一个“事件”开始节点。', entries[1]?.id ?? graph.nodes[0]?.id);
  if (graph.exposedOutputs.length > 1) return problem(project, graph.id, '同步蓝图最多只能有一个返回值。');
  for (const pins of [graph.exposedInputs, graph.exposedOutputs]) {
    const interfaceIds = new Set<string>();
    for (const pin of pins) {
      if (interfaceIds.has(pin.id)) return problem(project, graph.id, `蓝图参数标识重复：“${pin.name}”。`);
      interfaceIds.add(pin.id);
      if (!valueTypeAllowed(pin.dataType)) return problem(project, graph.id, `参数“${pin.name}”使用了同步组件暂不支持的类型“${pin.dataType}”。`);
    }
  }
  const nodeById = new Map(graph.nodes.map(node => [node.id, node]));
  if (nodeById.size !== graph.nodes.length) return problem(project, graph.id, '蓝图节点标识重复。');
  let callHeight = 1;
  for (const node of graph.nodes) {
    if (node.type === 'getComponentState' || node.type === 'setComponentState' || node.type === 'sendComponentMessage'
      || node.type === 'getComponentVariable' || node.type === 'setComponentVariable') {
      return problem(project, graph.id, '组件状态、变量与消息只在组件定义事件中可用；同步辅助函数请由调用脚本处理。', node.id);
    }
    if (node.type === 'getVariable' || node.type === 'setVariable') return problem(project, graph.id, '普通作品变量节点不能直接用于组件能力；请在调用脚本中使用声明的变量字段。', node.id);
    if (isBlueprintNumericType(node.type)) {
      try { previewComponentTransactionNumericBindings.require(node.type, numericNodeDefinition(node.type)!.semanticVersion); }
      catch (error) { return problem(project, graph.id, error instanceof Error ? error.message : String(error), node.id); }
    }
    if (!supportedNodes.has(node.type)) {
      return problem(project, graph.id, `节点“${node.name}”（${node.type}）不在同步组件蓝图支持范围内。`, node.id);
    }
    if (node.type === 'event' && node.pins.some(pin => pin.dataType === 'exec' && pin.direction !== 'output')) return problem(project, graph.id, '开始节点执行引脚方向无效。', node.id);
    if (node.type === 'getUiProperty') {
      const property = node.properties.property;
      if (property !== 'text' && property !== 'numberValue') return problem(project, graph.id, '界面属性节点目前只支持“文字”和“当前数值”。', node.id);
    }
    if (node.type === 'setUiProperty') {
      const definition = componentTransactionPropertyRows(node);
      if ('problem' in definition) return problem(project, graph.id, definition.problem, node.id);
    }
    if (node.type === 'math' && !['add', '+', 'subtract', 'sub', '-', 'multiply', 'mul', '*', 'divide', 'div', '/', 'modulo', 'mod', '%', 'min', 'max'].includes(String(node.properties.operation ?? node.properties.operator ?? 'add'))) {
      return problem(project, graph.id, '数学运算方式无效。', node.id);
    }
    if (node.type === 'compare' && !['eq', 'ne', 'gt', 'gte', 'lt', 'lte'].includes(String(node.properties.operator ?? 'eq'))) return problem(project, graph.id, '比较方式无效。', node.id);
    if (node.type === 'makeUiTransform') {
      const raw = node.properties.fields;
      if (raw !== undefined && (typeof raw !== 'string' || raw.split(',').filter(Boolean).length !== blueprintTransformFields(node).length)) return problem(project, graph.id, '界面变换字段列表无效。', node.id);
    }
    if (node.type === 'setOutput') {
      const outputId = node.properties.outputId;
      if (typeof outputId !== 'string' || !graph.exposedOutputs.some(pin => pin.id === outputId)) return problem(project, graph.id, '写入输出节点指向已删除的输出参数。', node.id);
    }
    if (node.type === 'getInput') {
      const inputId = node.properties.inputId;
      if (typeof inputId !== 'string' || !graph.exposedInputs.some(pin => pin.id === inputId)) return problem(project, graph.id, '读取输入节点指向已删除的输入参数。', node.id);
    }
    if (node.type === 'callFunction') {
      if (node.properties.wait === false || node.properties.actorTransitions) return problem(project, graph.id, '嵌套函数必须同步执行，不能启动后台任务或修改演出过渡。', node.id);
      const calledId = node.properties.graphId;
      const called = typeof calledId === 'string' ? graphById(project, calledId) : undefined;
      if (!called) return problem(project, graph.id, '嵌套函数引用已失效。', node.id);
      const invalid = checkGraph(project, called, [...stack, graph.id], completed);
      if (invalid) return problem(project, graph.id, `嵌套函数“${called.name}”：${invalid.message}`, node.id);
      for (const [index, inputPin] of called.exposedInputs.entries()) {
        const stable = node.pins.find(pin => pin.id === `arg_${inputPin.id}`);
        const pin = stable ?? node.pins.find(item => item.id === `arg_${index}`);
        if (!pin || pin.direction !== 'input' || pin.dataType !== inputPin.dataType) return problem(project, graph.id, `嵌套函数“${called.name}”的输入“${inputPin.name}”连接点缺失或类型已过期，请同步调用节点。`, node.id);
      }
      for (const outputPin of called.exposedOutputs) {
        const pin = node.pins.find(item => item.id === `out_${outputPin.id}`);
        if (!pin || pin.direction !== 'output' || pin.dataType !== outputPin.dataType) return problem(project, graph.id, `嵌套函数“${called.name}”的输出“${outputPin.name}”连接点缺失或类型已过期，请同步调用节点。`, node.id);
      }
      callHeight = Math.max(callHeight, 1 + completed.get(called.id)!);
    }
    const pinIds = new Set<string>();
    for (const pin of node.pins) {
      if (pinIds.has(pin.id)) return problem(project, graph.id, `连接点标识重复：“${pin.name}”。`, node.id);
      pinIds.add(pin.id);
      if (pin.dataType !== 'exec' && pin.dataType !== 'any' && !valueTypeAllowed(pin.dataType)) return problem(project, graph.id, `连接点“${pin.name}”使用了不受支持的类型“${pin.dataType}”。`, node.id);
      if (pin.dataType === 'any' && !anyNodes.has(node.type)) {
        return problem(project, graph.id, `连接点“${pin.name}”的 any 类型不属于该节点的安全值子集。`, node.id);
      }
    }
  }
  const executionEdges = new Map<string, string[]>(), dataEdges = new Map<string, string[]>();
  const used = new Set<string>();
  for (const link of graph.links) {
    const source = nodeById.get(link.fromNodeId), target = nodeById.get(link.toNodeId);
    const from = source?.pins.find(pin => pin.id === link.fromPinId), to = target?.pins.find(pin => pin.id === link.toPinId);
    if (!source || !target || !from || !to || from.direction !== 'output' || to.direction !== 'input') return problem(project, graph.id, '蓝图中存在失效的同步执行或数据连线。', target?.id ?? source?.id);
    if (!blueprintTypesCompatible(from.dataType, to.dataType)) return problem(project, graph.id, '同步连线两端的连接点类型不匹配。', target.id);
    const execution = from.dataType === 'exec';
    const key = JSON.stringify(execution ? [source.id, from.id] : [target.id, to.id]);
    if (used.has(key)) return problem(project, graph.id, execution ? '同一同步执行出口不能连接多个目标。' : '同一数据输入不能连接多个来源。', execution ? source.id : target.id);
    used.add(key);
    const edges = execution ? executionEdges : dataEdges;
    if (edges.has(source.id)) edges.get(source.id)!.push(target.id);
    else edges.set(source.id, [target.id]);
  }
  for (const [edges, message] of [[executionEdges, '执行连线存在循环；同步组件蓝图不支持循环。'], [dataEdges, '数据连线存在递归；同步组件蓝图不支持递归求值。']] as const) {
    const active = new Set<string>(), visited = new Set<string>();
    const visit = (id: string): string | undefined => {
      if (active.has(id)) return id;
      if (visited.has(id)) return undefined;
      active.add(id);
      for (const target of edges.get(id) ?? []) {
        const cycle = visit(target);
        if (cycle !== undefined) return cycle;
      }
      active.delete(id);
      visited.add(id);
      return undefined;
    };
    for (const id of nodeById.keys()) {
      const cycle = visit(id);
      if (cycle !== undefined) return problem(project, graph.id, message, cycle);
    }
  }
  completed.set(graph.id, callHeight);
  return undefined;
}

export function componentBlueprintTransactionProblem(project: Project, graphId: string): ComponentBlueprintProblem | undefined {
  const graph = graphById(project, graphId);
  if (!graph) return problem(project, graphId, '同步蓝图不存在。');
  return checkGraph(project, graph, [], new Map());
}

function displayName(problem: ComponentBlueprintProblem): string {
  return `组件同步蓝图“${problem.graphName}”${problem.nodeId ? `（节点 ${problem.nodeId}）` : ''}：${problem.message}`;
}

function own(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function validTransform(value: unknown): value is UiTransform {
  return isUiTransform(value) && Object.keys(value).every(key => typeof value[key as keyof UiTransform] === 'number');
}

function validListItem(value: unknown): boolean {
  return validValue(value, 'string') || validValue(value, 'number') || validValue(value, 'boolean') || validTransform(value);
}

function validValue(value: unknown, type: string): value is ScriptValue {
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (type === 'boolean') return typeof value === 'boolean';
  if (type === 'string') return typeof value === 'string' && value.length <= 32768;
  if (type === 'component' || type === 'asset') return typeof value === 'string' && (type === 'asset' && value === '' || componentIdPattern.test(value));
  if (type === 'uiTransform') return validTransform(value);
  if (type === 'list') return Array.isArray(value) && value.length <= 1024 && Array.from(value).every(validListItem);
  return type === 'any' && (validListItem(value) || validValue(value, 'list'));
}

function formatScalar(value: string | number | boolean): string {
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  return String(value);
}

interface EvaluationContext {
  project: Project;
  graph: BlueprintGraph;
  arguments: Record<string, ScriptValue>;
  transaction: ScriptTransaction;
  outputs: Map<string, ScriptValue>;
  callOutputs: Map<string, ScriptValue>;
  dataStack: Set<string>;
  visits: Map<string, number>;
  returned: boolean;
}

function input(context: EvaluationContext, node: BlueprintNode, pinId: string): ScriptValue | undefined {
  const pin = node.pins.find(item => item.id === pinId && item.direction === 'input');
  if (!pin) throw new Error(`节点“${node.name}”缺少输入“${pinId}”。`);
  const incoming = context.graph.links.filter(link => link.toNodeId === node.id && link.toPinId === pinId);
  if (incoming.length > 1) throw new Error(`节点“${node.name}”的输入“${pin.name}”有多条连线。`);
  let value: unknown;
  if (incoming.length) {
    const link = incoming[0];
    const source = context.graph.nodes.find(item => item.id === link.fromNodeId);
    if (!source) throw new Error(`节点“${node.name}”的输入“${pin.name}”连接来源已删除。`);
    value = output(context, source, link.fromPinId);
  } else {
    value = blueprintInputValue(node, pinId);
  }
  if (value === undefined && !pin.required) return undefined;
  if (!validValue(value, pin.dataType)) throw new Error(`节点“${node.name}”的输入“${pin.name}”类型无效或缺少必要值。`);
  return value;
}

function output(context: EvaluationContext, node: BlueprintNode, pinId: string): ScriptValue {
  const key = JSON.stringify([node.id, pinId]);
  if (context.dataStack.has(key)) throw new Error(`数据节点“${node.name}”存在递归连线。`);
  if (context.dataStack.size >= componentBlueprintTransactionLimits.dataDepth) throw new Error(`数据节点求值深度超过 ${componentBlueprintTransactionLimits.dataDepth} 层。`);
  context.transaction.step();
  const pin = node.pins.find(item => item.id === pinId && item.direction === 'output');
  if (!pin) throw new Error(`节点“${node.name}”缺少输出“${pinId}”。`);
  context.dataStack.add(key);
  try {
    let value: ScriptValue | undefined;
    const read = (inputId: string) => input(context, node, inputId);
    const type = String(node.type);
    if (type === 'literal') value = (node.properties.value ?? node.properties.text ?? pin.defaultValue) as ScriptValue | undefined;
    else if (type === 'getInput') {
      const inputId = String(node.properties.inputId ?? '');
      if (!own(context.arguments, inputId)) {
        const definition = context.graph.exposedInputs.find(item => item.id === inputId);
        value = definition?.defaultValue as ScriptValue | undefined;
      } else value = context.arguments[inputId];
    } else if (type === 'getUiProperty') {
      const componentId = read('componentId'), property = node.properties.property;
      if (typeof componentId !== 'string' || !validValue(componentId, 'component') || (property !== 'text' && property !== 'numberValue')) throw new Error('读取界面属性需要有效的组件目标和文字／当前数值属性。');
      value = context.transaction.get(componentId, property);
    } else if (type === 'callFunction') {
      const called = graphById(context.project, String(node.properties.graphId ?? ''));
      const outputId = pinId.startsWith('out_') ? pinId.slice(4) : '';
      const calledOutput = called?.exposedOutputs.find(item => item.id === outputId);
      if (!calledOutput) throw new Error(`嵌套函数“${called?.name ?? node.properties.graphId}”没有输出“${outputId}”。`);
      value = context.callOutputs.get(JSON.stringify([node.id, outputId])) ?? calledOutput.defaultValue;
    } else if (type === 'makeUiTransform') {
      const transform: UiTransform = {};
      for (const field of blueprintTransformFields(node)) {
        const fieldValue = read(field);
        if (fieldValue !== undefined) {
          if (typeof fieldValue !== 'number') throw new Error(`界面变换字段“${field}”需要数值。`);
          transform[field] = fieldValue;
        }
      }
      if (!isUiTransform(transform)) throw new Error('组合后的界面变换超出有效范围。');
      value = transform;
    } else if (isBlueprintNumericType(type)) {
      const definition = numericNodeDefinition(type)!;
      const binding = previewComponentTransactionNumericBindings.require(type, definition.semanticVersion);
      const result = binding.handler(pinIdValue => read(pinIdValue), node.properties.mode ?? definition.propertyDefaults.mode);
      if (!result.ok) throw new Error(result.message);
      value = result.value;
    } else if (type === 'math') {
      const a = read('a'), b = read('b'), operation = String(node.properties.operation ?? node.properties.operator ?? 'add');
      if (typeof a !== 'number' || typeof b !== 'number') throw new Error('数学节点需要有限数值输入。');
      if ((operation === 'divide' || operation === 'div' || operation === '/' || operation === 'modulo' || operation === 'mod' || operation === '%') && b === 0) throw new Error('除数不能为 0。');
      if (['subtract', 'sub', '-'].includes(operation)) value = a - b;
      else if (['multiply', 'mul', '*'].includes(operation)) value = a * b;
      else if (['divide', 'div', '/'].includes(operation)) value = a / b;
      else if (['modulo', 'mod', '%'].includes(operation)) {
        const remainder = a % b;
        value = remainder !== 0 && Math.sign(remainder) !== Math.sign(b) ? remainder + b : remainder;
      }
      else if (operation === 'min') value = Math.min(a, b);
      else if (operation === 'max') value = Math.max(a, b);
      else value = a + b;
    } else if (type === 'compare') {
      const a = read('a'), b = read('b'), operation = String(node.properties.operator ?? 'eq');
      if (a === undefined || b === undefined || typeof a === 'object' || typeof b === 'object') throw new Error('比较节点只接受有值的标量。');
      if (operation === 'eq') value = a === b;
      else if (operation === 'ne') value = a !== b;
      else if (typeof a === 'number' && typeof b === 'number') value = operation === 'gt' ? a > b : operation === 'gte' ? a >= b : operation === 'lt' ? a < b : a <= b;
      else throw new Error('只有数值可以使用大于／小于比较。');
    } else if (type === 'not' || type === 'and' || type === 'or' || type === 'xor') {
      const a = read('a');
      if (typeof a !== 'boolean') throw new Error('逻辑节点需要开关输入。');
      if (type === 'not') value = !a;
      else if (type === 'and' && !a || type === 'or' && a) value = a;
      else {
        const b = read('b');
        if (typeof b !== 'boolean') throw new Error('逻辑节点需要开关输入。');
        value = type === 'xor' ? a !== b : b;
      }
    } else if (type === 'select') {
      const condition = read('condition');
      if (typeof condition !== 'boolean') throw new Error('选择节点的条件需要开关值。');
      value = read(condition ? 'true_value' : 'false_value');
    } else if (type === 'formatText') {
      const format = read('format') ?? '{value}', content = read('value') ?? '';
      if (typeof format !== 'string' || content === null || typeof content === 'object') throw new Error('格式化文字目前只支持文字格式和标量输入。');
      const text = formatScalar(content), chunks = format.split('{value}');
      if (format.length + (chunks.length - 1) * (text.length - '{value}'.length) > 32768) throw new Error('格式化文字超过 32768 个字符。');
      value = chunks.join(text);
    } else throw new Error(`节点“${node.name}”（${node.type}）不能作为数据来源执行。`);
    if (!validValue(value, pin.dataType)) throw new Error(`节点“${node.name}”的输出“${pin.name}”类型无效。`);
    return value;
  } finally {
    context.dataStack.delete(key);
  }
}

function next(context: EvaluationContext, node: BlueprintNode, pinId: string): BlueprintNode | undefined {
  const links = context.graph.links.filter(link => link.fromNodeId === node.id && link.fromPinId === pinId);
  if (links.length > 1) throw new Error(`节点“${node.name}”的执行出口“${pinId}”连接了多个目标。`);
  if (!links.length) return undefined;
  const link = links[0], target = context.graph.nodes.find(item => item.id === link.toNodeId);
  if (!target || !target.pins.some(pin => pin.id === link.toPinId && pin.direction === 'input' && pin.dataType === 'exec')) throw new Error(`节点“${node.name}”的执行连线目标无效。`);
  return target;
}

function runExecution(context: EvaluationContext, node: BlueprintNode): void {
  try {
    runExecutionNode(context, node);
  } catch (error) {
    throw new Error(`节点“${node.name}”（${node.id}）：${error instanceof Error ? error.message : String(error)}`);
  }
}

function runExecutionNode(context: EvaluationContext, node: BlueprintNode): void {
  const seen = context.visits.get(node.id) ?? 0;
  if (seen) throw new Error(`执行路线重复访问节点“${node.name}”；同步蓝图不支持循环或汇合重复执行。`);
  if (context.visits.size >= 4096) throw new Error('同步蓝图超过 4096 个节点步骤，全部写入已取消。');
  context.visits.set(node.id, seen + 1);
  context.transaction.step();
  const type = String(node.type);
  if (type === 'comment') return;
  if (type === 'return') { context.returned = true; return; }
  if (type === 'branch') {
    const condition = input(context, node, 'condition');
    if (typeof condition !== 'boolean') throw new Error(`分支“${node.name}”的条件不是开关值。`);
    const target = next(context, node, condition ? 'true' : 'false');
    if (target) runExecution(context, target);
    return;
  }
  if (type === 'sequence') {
    const pins = node.pins.filter(pin => pin.direction === 'output' && pin.dataType === 'exec');
    if (!pins.length) throw new Error(`顺序节点“${node.name}”没有执行出口。`);
    for (const pin of pins) {
      const target = next(context, node, pin.id);
      if (target && !context.returned) runExecution(context, target);
    }
    return;
  }
  if (type === 'setUiProperty') {
    const definition = componentTransactionPropertyRows(node);
    if ('problem' in definition) throw new Error(definition.problem);
    const componentId = input(context, node, 'componentId');
    if (typeof componentId !== 'string' || !validValue(componentId, 'component')) throw new Error('写入界面属性需要有效的界面组件目标。');
    const batch = definition.rows.map(({ id, property }) => {
      const value = input(context, node, id);
      if (typeof value !== (property === 'text' ? 'string' : 'number')) throw new Error(`界面属性“${property}”缺少有效的写入值。`);
      return { property, value: value as string | number };
    });
    for (const { property, value } of batch) context.transaction.set(componentId, property, value);
  } else if (type === 'setOutput') {
    const outputId = String(node.properties.outputId ?? ''), value = input(context, node, 'value');
    if (value === undefined) throw new Error(`输出“${outputId}”没有写入值。`);
    context.outputs.set(outputId, value);
  } else if (type === 'callFunction') {
    const graphId = String(node.properties.graphId ?? ''), called = graphById(context.project, graphId);
    if (!called) throw new Error('嵌套函数引用已失效。');
    const args = called.exposedInputs.map((pin, index) => {
      const idPin = `arg_${pin.id}`, indexedPin = `arg_${index}`;
      const valuePin = node.pins.find(pin => pin.id === idPin) ? idPin : indexedPin;
      const value = input(context, node, valuePin) ?? pin.defaultValue;
      if (value === undefined) throw new Error(`嵌套函数“${called.name}”缺少输入“${pin.name}”。`);
      return value;
    });
    const value = context.transaction.callBlueprint(called.id, args);
    const out = called.exposedOutputs[0];
    if (out && value !== undefined) context.callOutputs.set(JSON.stringify([node.id, out.id]), value);
  } else throw new Error(`节点“${node.name}”（${node.type}）不能作为执行节点。`);
  const target = next(context, node, 'exec_out');
  if (target && !context.returned) runExecution(context, target);
}

function evaluateGraph(project: Project, graph: BlueprintGraph, args: Record<string, ScriptValue>, transaction: ScriptTransaction): ScriptValue | undefined {
  const definition = componentBlueprintTransactionProblem(project, graph.id);
  if (definition) throw new Error(displayName(definition));
  const expected = new Map(graph.exposedInputs.map(pin => [pin.id, pin]));
  for (const id of Object.keys(args)) if (!expected.has(id)) throw new Error(`蓝图“${graph.name}”未声明输入“${id}”。`);
  const values: Record<string, ScriptValue> = Object.create(null);
  for (const pin of graph.exposedInputs) {
    const hasValue = own(args, pin.id), value = hasValue ? args[pin.id] : pin.defaultValue;
    if (value === undefined && !pin.required) continue;
    if (value === undefined || !validValue(value, pin.dataType)) throw new Error(`蓝图“${graph.name}”缺少有效的输入“${pin.name}”（${pin.dataType}）。`);
    values[pin.id] = value;
  }
  const context: EvaluationContext = { project, graph, arguments: values, transaction, outputs: new Map(), callOutputs: new Map(), dataStack: new Set(), visits: new Map(), returned: false };
  const entry = graph.nodes.find(node => node.type === 'event')!;
  const target = next(context, entry, 'exec');
  if (target) runExecution(context, target);
  const resultPin = graph.exposedOutputs[0];
  if (!resultPin) return undefined;
  const result = context.outputs.get(resultPin.id) ?? resultPin.defaultValue;
  if ((result !== undefined || resultPin.required) && !validValue(result, resultPin.dataType)) throw new Error(`蓝图“${graph.name}”返回值“${resultPin.name}”类型无效或未设置。`);
  return result;
}

export function evaluateComponentBlueprintTransaction(project: Project, graphId: string, args: Record<string, ScriptValue>, transaction: ScriptTransaction): ScriptValue | undefined {
  const graph = graphById(project, graphId);
  if (!graph) throw new Error(`组件同步蓝图“${graphId}”不存在，全部组件写入已取消。`);
  const calls = activeCalls.get(transaction) ?? [];
  if (calls.length >= componentBlueprintTransactionLimits.callDepth || calls.includes(graphId)) throw new Error(`${displayName(problem(project, graphId, `同步蓝图调用超过 ${componentBlueprintTransactionLimits.callDepth} 层或发生递归。`))}全部写入已取消。`);
  activeCalls.set(transaction, calls);
  calls.push(graphId);
  try {
    return evaluateGraph(project, graph, args, transaction);
  } catch (error) {
    throw new Error(`${displayName(problem(project, graphId, error instanceof Error ? error.message : String(error)))} 全部组件写入已取消。`);
  } finally {
    calls.pop();
    if (!calls.length) activeCalls.delete(transaction);
  }
}
