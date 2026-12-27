import { BehaviorScriptError, compileBehaviorScript, validScriptValue, type ScriptCapabilities, type ScriptExpression,
  type ScriptFunctionContract, type ScriptProgram, type ScriptStatement, type ScriptType } from '../core/behavior-script';
import { blueprintInputValue } from '../core/blueprint';
import type { LoweredBlueprintGraph } from '../core/blueprints/ir';
import { lowerBlueprintGraph } from '../core/blueprints/lowering';
import { componentBlueprintTransactionProblem } from '../core/component-transaction-blueprint';
import { componentScriptCapabilities } from '../core/component-v2-execution';
import type { BlueprintGraph, Project } from '../core/model';
import { isReusableBlueprint } from '../core/project-resources';
import { checkSynchronousGraphBudget } from '../core/runtime-component-transaction';
import type { RuntimeObjectMount } from '../core/runtime-object-plan';

type Call = Extract<ScriptExpression, { kind: 'call' }>;
type Handler = Pick<ScriptProgram, 'inputs' | 'output' | 'body'>;
type Contract = ScriptFunctionContract & { outputId?: string };
type ScriptUse = { handler: string; call: Call };

const pureCalls = new Set(['round', 'abs', 'floor', 'ceil', 'min', 'max', 'clamp', 'String',
  'listLength', 'listNumber', 'listString', 'listBoolean', 'listComponent', 'listAsset', 'listTransform',
  'listWith', 'listAppend', 'transformNumber', 'transformWith']);
const textTypes = new Set<ScriptType>(['string', 'asset', 'component']);

function own<Value>(table: Record<string, Value> | undefined, id: string) {
  return table && Object.hasOwn(table, id) ? table[id] : undefined;
}

function collectUses(program: ScriptProgram, uses: ScriptUse[]) {
  const handler = program.name;
  function visit(expression: ScriptExpression, depth = 1) {
    if (depth > 64) throw new BehaviorScriptError('Godot 组件表达式不能超过 64 层，请拆分为局部值。', expression.line, expression.column, handler);
    delete (expression as { text?: string }).text;
    const child = (value: ScriptExpression) => visit(value, depth + 1);
    switch (expression.kind) {
      case 'unary': child(expression.operand); break;
      case 'binary': child(expression.left); child(expression.right); break;
      case 'conditional': child(expression.condition); child(expression.yes); child(expression.no); break;
      case 'call':
        expression.args.forEach(child);
        if (!pureCalls.has(expression.name)) uses.push({ handler, call: expression });
        break;
      case 'literal':
        if (typeof expression.value === 'string' && /[\x00\ud800-\udfff]/u.test(expression.value)) {
          throw new BehaviorScriptError('文字包含空字符或不完整的 Unicode 字符。', expression.line, expression.column, handler);
        }
        break;
      case 'name': break;
    }
  }
  function walk(statements: ScriptStatement[]) {
    for (const statement of statements) {
      delete (statement as { text?: string }).text;
      if (statement.kind === 'if') {
        visit(statement.condition);
        walk(statement.yes);
        walk(statement.no);
      } else if (statement.kind === 'for') {
        visit(statement.initial);
        visit(statement.condition);
        walk([statement.update]);
        walk(statement.body);
      } else if (statement.expression) visit(statement.expression);
    }
  }
  walk(program.body);
}

function compatible(value: ScriptExpression | undefined, expected: ScriptType) {
  if (!value) return expected === 'void';
  if (value.kind === 'literal') return validScriptValue(value.value, expected);
  return value.type === expected || textTypes.has(value.type) && textTypes.has(expected);
}

function checkHelperSemantics(graph: BlueprintGraph) {
  for (const node of graph.nodes) {
    if (node.type === 'math' && ['modulo', 'mod', '%'].includes(String(node.properties.operation ?? node.properties.operator))) {
      throw new Error(`「${graph.name}」的取余节点在负数上的规则与脚本不同，请在脚本内使用 % 运算。`);
    }
    if (node.type !== 'formatText') continue;
    const format = blueprintInputValue(node, 'format') ?? '{value}';
    if (typeof format !== 'string' || format.split('{value}').length > 2 || graph.links.some(link => link.toNodeId === node.id && link.toPinId === 'format')) {
      throw new Error(`「${graph.name}」的同步辅助函数只支持固定格式和至多一个 {value}，请在脚本内拼接文字。`);
    }
  }
}

function checkUse({ handler, call }: ScriptUse, capabilities: ScriptCapabilities) {
  const { name, args, line, column } = call;
  const error = (message: string) => new BehaviorScriptError(message, line, column, handler);
  if (['getText', 'getNumber', 'setText', 'setNumber'].includes(name)) throw error('常驻和在场组件不能读写页面组件。');
  const key = args[0];
  if (key?.kind !== 'literal' || typeof key.value !== 'string') throw error('组件操作需要固定的声明名称。');
  const id = key.value;
  if (name === 'setVariable' || name.startsWith('getVariable')) {
    const field = own(capabilities.variables, id);
    if (!field || name === 'setVariable' && field.access !== 'readWrite') {
      throw error(`变量字段「${id}」没有获得${name === 'setVariable' ? '写入' : '读取'}权限，请检查能力声明和本次挂载。`);
    }
    if (!compatible(name === 'setVariable' ? args[1] : call, field.type)) throw error(`变量字段「${id}」需要 ${field.type} 类型。`);
  } else if (name === 'setState' || name.startsWith('getState')) {
    const field = own(capabilities.state, id);
    if (!field) throw error(`实例状态「${id}」未声明。`);
    if (!compatible(name === 'setState' ? args[1] : call, field.type)) throw error(`实例状态「${id}」需要 ${field.type} 类型。`);
  } else if (name === 'emitMessage') {
    const message = own(capabilities.messages, id);
    if (!message) throw error(`没有声明消息「${id}」的发送能力。`);
    if (!compatible(args[1], message.type ?? 'void')) throw error(`消息「${id}」的载荷与声明类型不符。`);
  } else if (name.startsWith('callBlueprint')) {
    const contract = own(capabilities.functions, id);
    if (!contract) throw error(`没有声明同步蓝图函数「${id}」的调用能力。`);
    if (contract.output !== call.type || contract.inputs.length !== args.length - 1
      || contract.inputs.some((input, index) => !compatible(args[index + 1], input.type))) {
      throw error(`同步蓝图函数「${id}」的实参或返回值类型与声明不符。`);
    }
    return id;
  } else throw error(`Godot 组件不支持脚本操作「${name}」。`);
}

function compileHelpers(project: Project, graphs: ReadonlyMap<string, BlueprintGraph>, capabilities: ScriptCapabilities, targets: Set<string>) {
  const programs = new Map<string, LoweredBlueprintGraph>();
  const contracts = new Map<string, Contract>();
  for (const id of targets) {
    const graph = graphs.get(id);
    const contract = own(capabilities.functions, id);
    if (!contract) throw new Error(`同步调用的函数「${graph?.name ?? id}」未在组件能力中声明。`);
    if (!graph || !isReusableBlueprint(graph) || graph.kind !== 'function') throw new Error('脚本组件只能调用独立的普通同步蓝图函数。');
    const problem = componentBlueprintTransactionProblem(project, id);
    if (problem) throw new Error(`「${problem.graphName}」${problem.message}`);
    checkSynchronousGraphBudget(graph);
    checkHelperSemantics(graph);
    const program = lowerBlueprintGraph(project, graph, { profile: 'godot-component-transaction' });
    if (program.diagnostics.length) throw new Error(program.diagnostics.map(issue => issue.message).join(' '));
    for (const block of program.blocks) for (const statement of block.statements) {
      if (statement.kind === 'callGraph') targets.add(statement.graphId);
    }
    programs.set(id, program);
    contracts.set(id, { ...contract, outputId: graph.exposedOutputs[0]?.id });
  }
  return { programs: Object.fromEntries(programs), contracts: Object.fromEntries(contracts) };
}

export function compileGodotComponentScript(project: Project, mount: RuntimeObjectMount, graphs: ReadonlyMap<string, BlueprintGraph>) {
  const { graph } = mount.binding;
  const script = graph.script;
  if (script?.language !== 'vns-ts' || script.version !== 2) throw new Error('只支持第二版受限组件脚本。');
  const compiled = compileBehaviorScript(script.source, { version: 2 });
  const functions = new Map<string, Handler>();
  const entries = new Map<string, string>();
  const uses: ScriptUse[] = [];
  for (const event of mount.events) {
    const name = event.binding.scriptFunction ?? compiled.name;
    const handler = own(compiled.functions, name);
    if (!handler) throw new Error(`事件「${event.id}」指定的脚本函数不存在。`);
    entries.set(event.id, name);
    if (functions.has(name)) continue;
    collectUses(handler, uses);
    const { inputs, output, body } = handler;
    functions.set(name, { inputs, output, body });
  }
  const capabilities = componentScriptCapabilities(project, graph, mount.inputs);
  const targets = new Set<string>();
  const variableUses: ScriptUse[] = [];
  for (const use of uses) {
    const target = checkUse(use, capabilities);
    if (target) targets.add(target);
    if (use.call.name === 'setVariable' || use.call.name.startsWith('getVariable')) variableUses.push(use);
  }
  const helpers = compileHelpers(project, graphs, capabilities, targets);
  return {
    program: { version: 2 as const, entries: Object.fromEntries(entries), functions: Object.fromEntries(functions), ...helpers },
    checkMount(fields: RuntimeObjectMount['fields']) {
      for (const use of variableUses) checkUse(use, { variables: fields });
    },
  };
}
