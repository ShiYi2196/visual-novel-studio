import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { blueprintNodeDefaults, blueprintPin, callablePins, createBlueprintGraph } from '../src/core/blueprint';
import { blueprintUiPropertyPins, setBlueprintUiPropertyRows } from '../src/core/blueprint-ui-property-batch';
import { componentBlueprintTransactionProblem, evaluateComponentBlueprintTransaction } from '../src/core/component-transaction-blueprint';
import { createProject, type BlueprintGraph, type BlueprintNode, type Project } from '../src/core/model';
import { compileBehaviorScript, evaluateBehaviorScriptTransaction, type ScriptCapabilities, type ScriptTransaction } from '../src/core/behavior-script';
import { createBehaviorScriptInterpreter } from '../src/runtime/behavior-script-interpreter';
import { createComponentTransactionBlueprintRuntime } from '../src/runtime/component-transaction-blueprint-runtime';

function node(graph: BlueprintGraph, type: BlueprintNode['type'], id: string, properties: BlueprintNode['properties'] = {}): BlueprintNode {
  const value = blueprintNodeDefaults(type);
  value.id = id;
  Object.assign(value.properties, properties);
  graph.nodes.push(value);
  return value;
}

function connect(graph: BlueprintGraph, from: BlueprintNode, fromPin: string, to: BlueprintNode, toPin: string) {
  graph.links.push({ id: `link_${graph.links.length}`, fromNodeId: from.id, fromPinId: fromPin, toNodeId: to.id, toPinId: toPin });
}

function runPython(project: Project, code: string): unknown {
  const runtime = createComponentTransactionBlueprintRuntime(project).replace(/^init python:\n/, '').replace(/^    /gm, '');
  const executable = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const input = `import json\n${runtime}\n${createBehaviorScriptInterpreter()}\n${code}`;
  const result = spawnSync(executable, ['-I', '-B', '-X', 'utf8', '-'], { input, encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return JSON.parse(result.stdout);
}

function nestedFixture() {
  const project = createProject('组件事务蓝图'), helper = createBlueprintGraph('function', '增加控件分数'), root = createBlueprintGraph('function', '奖励并汇总');
  helper.id = 'component_update_score'; root.id = 'component_reward';
  helper.exposedInputs = [blueprintPin('increment', '增量', 'input', 'number'), blueprintPin('target', '对象', 'input', 'component')];
  root.exposedInputs = [blueprintPin('amount', '奖励', 'input', 'number'), blueprintPin('target', '对象', 'input', 'component')];
  helper.exposedOutputs = [blueprintPin('score', '新分数', 'output', 'number')];
  root.exposedOutputs = helper.exposedOutputs;

  const target = node(helper, 'getInput', 'target', { inputId: 'target' });
  const increment = node(helper, 'getInput', 'increment', { inputId: 'increment' });
  const read = node(helper, 'getUiProperty', 'read_number', { property: 'numberValue' });
  read.pins.find(pin => pin.id === 'value')!.dataType = 'number';
  const add = node(helper, 'math', 'add_score');
  const write = node(helper, 'setUiProperty', 'write_number', { property: 'numberValue', value: 0 });
  write.pins = blueprintUiPropertyPins(write)!;
  const updatedRead = node(helper, 'getUiProperty', 'read_updated_number', { property: 'numberValue' });
  updatedRead.pins.find(pin => pin.id === 'value')!.dataType = 'number';
  const output = node(helper, 'setOutput', 'output_score', { outputId: 'score' });
  connect(helper, helper.nodes[0], 'exec', write, 'exec_in');
  connect(helper, target, 'value', read, 'componentId'); connect(helper, target, 'value', write, 'componentId'); connect(helper, target, 'value', updatedRead, 'componentId');
  connect(helper, read, 'value', add, 'a'); connect(helper, increment, 'value', add, 'b');
  connect(helper, add, 'result', write, 'value'); connect(helper, write, 'exec_out', output, 'exec_in');
  connect(helper, updatedRead, 'value', output, 'value');

  const amount = node(root, 'getInput', 'amount', { inputId: 'amount' });
  const callerTarget = node(root, 'getInput', 'target', { inputId: 'target' });
  const call = node(root, 'callFunction', 'call_score', { graphId: helper.id }); call.pins = callablePins(helper);
  const twice = node(root, 'math', 'twice');
  const rootOutput = node(root, 'setOutput', 'write_root_output', { outputId: 'score' });
  connect(root, root.nodes[0], 'exec', call, 'exec_in'); connect(root, amount, 'value', call, 'arg_increment');
  connect(root, callerTarget, 'value', call, 'arg_target'); connect(root, call, 'exec_out', rootOutput, 'exec_in');
  connect(root, call, 'out_score', twice, 'a'); connect(root, call, 'out_score', twice, 'b');
  connect(root, twice, 'result', rootOutput, 'value');
  project.blueprints = [root, helper];
  return { project, root, helper };
}

test('restricted script and ordinary nested blueprints share one commit candidate on TS and Python', () => {
  const { project, root, helper } = nestedFixture();
  const program = compileBehaviorScript(`function reward(amount: number, target: component): number {
    setVariable("score", amount);
    setState("recent", amount);
    const value = callBlueprintNumber("component_reward", getVariableNumber("score"), target);
    emitMessage("reward", value);
    return value;
  }`, { version: 2 });
  const contract = (first: string): NonNullable<ScriptCapabilities['functions']>[string] => ({ inputs: [{ id: first, type: 'number' }, { id: 'target', type: 'component' }], output: 'number' });
  const capabilities: ScriptCapabilities = { variables: { score: { id: 'project_score', type: 'number', access: 'readWrite' } },
    state: { recent: { type: 'number' } }, messages: { reward: { type: 'number' } },
    components: { reward_counter: { read: ['numberValue'], write: ['numberValue'] } },
    functions: { [root.id]: contract('amount'), [helper.id]: contract('increment') },
  };
  const args = { amount: 5, target: 'reward_counter' };
  const host = { capabilities, get: () => 10, getVariable: () => 77, getState: () => 0,
    callBlueprint: (identity: string, inputs: Parameters<typeof evaluateComponentBlueprintTransaction>[2], transaction: ScriptTransaction) => evaluateComponentBlueprintTransaction(project, identity, inputs, transaction) };
  assert.equal(componentBlueprintTransactionProblem(project, root.id), undefined);
  const expected = evaluateBehaviorScriptTransaction(program, args, host);
  assert.equal(expected.value, 30);
  assert.deepEqual(expected.journal, { writes: [{ componentId: 'reward_counter', property: 'numberValue', value: 15 }],
    variableWrites: [{ id: 'project_score', value: 5 }], stateWrites: [{ id: 'recent', value: 5 }], messages: [{ name: 'reward', value: 30 }] });

  delete capabilities.functions![helper.id];
  assert.throws(() => evaluateBehaviorScriptTransaction(program, args, host), /未声明同步蓝图函数.*component_update_score/);
  capabilities.functions![helper.id] = contract('increment');
  const python = runPython(project, `
program = json.loads(${JSON.stringify(JSON.stringify(program))})
args = json.loads(${JSON.stringify(JSON.stringify(args))})
capabilities = json.loads(${JSON.stringify(JSON.stringify(capabilities))})
host = dict(capabilities=capabilities, get=lambda identity, prop: 10, getVariable=lambda identity: 77, getState=lambda identity: 0, callBlueprint=vn_component_call_transaction)
success = vn_script_v2_evaluate(program, args, host)
del capabilities["functions"]["component_update_score"]
validation_calls = []
host["validateJournal"] = lambda journal: validation_calls.append(journal)
failure = None
try: vn_script_v2_evaluate(program, args, host)
except Exception as error: failure = str(error)
print(json.dumps(dict(success=success, failure=failure, validationCalls=validation_calls)))
`) as { success: typeof expected; failure: string; validationCalls: unknown[] };
  assert.equal(python.success.value, expected.value);
  assert.deepEqual(python.success.journal, expected.journal);
  assert.equal(python.success.steps, expected.steps);
  assert.match(python.failure, /未声明同步蓝图函数.*component_update_score/);
  assert.deepEqual(python.validationCalls, []);
});

test('batch property rows are evaluated together before staging and never commit a partial journal', () => {
  const project = createProject('组件批量属性事务'), graph = createBlueprintGraph('function', '设置两个属性');
  graph.id = 'component_batch_properties';
  const batch = node(graph, 'setUiProperty', 'write_batch', { componentId: 'reward_counter' });
  setBlueprintUiPropertyRows(batch, [{ id: 'value_text', property: 'text', writeMode: 'override' }, { id: 'value_number', property: 'numberValue', writeMode: 'override' }]);
  batch.properties.value_text = '完成'; batch.pins = blueprintUiPropertyPins(batch)!;
  const divide = node(graph, 'math', 'divide', { operation: 'divide', a: 6, b: 2 });
  connect(graph, graph.nodes[0], 'exec', batch, 'exec_in'); connect(graph, divide, 'result', batch, 'value_number');
  project.blueprints = [graph];
  const writes: unknown[] = [];
  const transaction: ScriptTransaction = { step: () => undefined, get: () => '', set: (componentId, property, value) => { writes.push({ componentId, property, value }); }, getVariable: () => 0, setVariable: () => undefined, getState: () => 0, setState: () => undefined, emitMessage: () => undefined, callBlueprint: () => undefined };
  assert.equal(componentBlueprintTransactionProblem(project, graph.id), undefined);
  assert.equal(evaluateComponentBlueprintTransaction(project, graph.id, {}, transaction), undefined);
  const success = writes.splice(0);
  assert.deepEqual(success, [{ componentId: 'reward_counter', property: 'text', value: '完成' }, { componentId: 'reward_counter', property: 'numberValue', value: 3 }]);
  divide.properties.b = 0;
  assert.throws(() => evaluateComponentBlueprintTransaction(project, graph.id, {}, transaction), /除数不能为 0/);
  assert.deepEqual(writes, []);
  const python = runPython(project, `
graph = vn_component_blueprint_graphs["component_batch_properties"]
divide = vn_component_blueprint_node_map(graph)["divide"]
def run_batch(denominator):
    writes = []
    divide["properties"]["b"] = denominator
    transaction = {"step": lambda: None, "set": lambda identity, prop, value: writes.append(dict(componentId=identity, property=prop, value=value))}
    failure = None
    try: vn_component_call_transaction(graph["id"], {}, transaction)
    except Exception as error: failure = str(error)
    return dict(writes=writes, failure=failure)
print(json.dumps([run_batch(2), run_batch(0)]))
`) as { writes: unknown[]; failure: string | null }[];
  assert.deepEqual(python[0], { writes: success, failure: null });
  assert.deepEqual(python[1].writes, []);
  assert.match(python[1].failure ?? '', /除数不能为 0/);
  setBlueprintUiPropertyRows(batch, [{ id: 'value_text', property: 'text', writeMode: 'source' }]);
  assert.match(componentBlueprintTransactionProblem(project, graph.id)?.message ?? '', /不支持修改绑定源/);
});

test('static validation names the rejecting node for waits, recursion and component event-only nodes', () => {
  const { project, root, helper } = nestedFixture();
  const wait = node(root, 'delay', 'unsafe_wait');
  assert.deepEqual(componentBlueprintTransactionProblem(project, root.id)?.nodeId, wait.id);
  assert.match(componentBlueprintTransactionProblem(project, root.id)?.message ?? '', /不在同步组件蓝图支持范围/);
  root.nodes.pop();
  node(helper, 'callFunction', 'recursion', { graphId: root.id });
  assert.match(componentBlueprintTransactionProblem(project, root.id)?.message ?? '', /递归/);
  helper.nodes.pop();
  for (const type of ['setComponentState', 'getComponentVariable', 'sendComponentMessage'] as const) {
    node(root, type, 'invalid_scope');
    assert.match(componentBlueprintTransactionProblem(project, root.id)?.message ?? '', /组件状态、变量与消息只在组件定义事件中可用/);
    root.nodes.pop();
  }
  node(root, 'getVariable', 'raw_project_variable');
  assert.match(componentBlueprintTransactionProblem(project, root.id)?.message ?? '', /普通作品变量节点/);
  const python = runPython(project, `
failure = None
try: vn_component_blueprint_validate("component_reward")
except Exception as error: failure = str(error)
print(json.dumps({"failure": failure}))
`) as { failure: string | null };
  assert.match(python.failure ?? '', /普通作品变量节点不能直接用于组件能力/);
});

test('both runtimes format large and small numbers and reject nested lists or oversized UTF-16 text', () => {
  const project = createProject('组件事务一致性'), graph = createBlueprintGraph('function', '格式化数值');
  graph.id = 'component_format';
  graph.exposedInputs = [blueprintPin('amount', '数值', 'input', 'number')];
  graph.exposedOutputs = [blueprintPin('text', '格式化结果', 'output', 'string')];
  const input = node(graph, 'getInput', 'amount_input', { inputId: 'amount' });
  const format = node(graph, 'formatText', 'format_amount', { format: '{value}/{value}' });
  const output = node(graph, 'setOutput', 'write_text', { outputId: 'text' });
  connect(graph, graph.nodes[0], 'exec', output, 'exec_in'); connect(graph, input, 'value', format, 'value'); connect(graph, format, 'text', output, 'value');
  project.blueprints = [graph];
  const transaction: ScriptTransaction = { step: () => undefined, get: () => '', set: () => undefined, getVariable: () => 0, setVariable: () => undefined, getState: () => 0, setState: () => undefined, emitMessage: () => undefined, callBlueprint: () => undefined };
  const values = [1e20, 1e21, 1e-6, 1e-7, -0];
  const expected = values.map(amount => evaluateComponentBlueprintTransaction(project, graph.id, { amount }, transaction));
  assert.deepEqual(expected, ['100000000000000000000/100000000000000000000', '1e+21/1e+21', '0.000001/0.000001', '1e-7/1e-7', '0/0']);
  format.properties.format = '{value}'.repeat(2800);
  assert.throws(() => evaluateComponentBlueprintTransaction(project, graph.id, { amount: 1e20 }, transaction), /格式化文字超过 32768/);
  format.properties.format = '{value}/{value}';
  const python = runPython(project, `
def format_amount(value): return vn_component_call_transaction("component_format", {"amount": value}, {"step": lambda: None})
values = [format_amount(value) for value in [1e20, 1e21, 1e-6, 1e-7, -0.0]]
vn_component_blueprint_node_map(vn_component_blueprint_graphs["component_format"])["format_amount"]["properties"]["format"] = "{value}" * 2800
overflow = None
try: format_amount(1e20)
except Exception as error: overflow = str(error)
print(json.dumps(dict(values=values, nestedList=vn_component_blueprint_valid([[1]], "any"), emojiBoundary=vn_component_blueprint_valid("😀" * 16384, "any"), emojiOverflow=vn_component_blueprint_valid("😀" * 16385, "any"), overflow=overflow)))
`) as { values: unknown[]; nestedList: boolean; emojiBoundary: boolean; emojiOverflow: boolean; overflow: string | null };
  assert.deepEqual(python.values, expected);
  assert.equal(python.nestedList, false);
  assert.equal(python.emojiBoundary, true);
  assert.equal(python.emojiOverflow, false);
  assert.match(python.overflow ?? '', /格式化文字超过 32768/);
});

test('all exposed pure numeric blueprint nodes produce matching TS and Python results', () => {
  const project = createProject('数值蓝图双端对照');
  const cases = [
    { type: 'clamp', output: 'number', values: { value: 8, min: -1, max: 5 }, expected: 5 },
    { type: 'abs', output: 'number', values: { value: -8 }, expected: 8 },
    { type: 'round', output: 'number', values: { value: -1.5 }, expected: -2 },
    { type: 'inRange', output: 'boolean', values: { value: 1, min: 0, max: 1, includeMin: false, includeMax: true }, expected: true },
    { type: 'nearlyEqual', output: 'boolean', values: { a: 1, b: 1.05, tolerance: 0.1 }, expected: true },
    { type: 'inRange', output: 'boolean', values: { value: 0, min: 0, max: 1, includeMin: false, includeMax: true }, expected: false },
    { type: 'mapRange', output: 'number', values: { value: 5, inputMin: 0, inputMax: 10, outputMin: 0, outputMax: 1, clamp: true }, expected: 0.5 },
    { type: 'lerp', output: 'number', values: { a: 0, b: 10, alpha: 1.5, clampAlpha: false }, expected: 15 },
  ] as const;
  const expected: (number | boolean)[] = [];
  for (const [index, item] of cases.entries()) {
    const graph = createBlueprintGraph('function', `纯数值 · ${item.type}`);
    graph.id = `numeric_${item.type}_${index}`;
    graph.exposedOutputs = [blueprintPin('result', '计算结果', 'output', item.output)];
    const calculation = node(graph, item.type, `calculate_${item.type}`, item.values);
    const output = node(graph, 'setOutput', `write_${item.type}`, { outputId: 'result' });
    connect(graph, graph.nodes[0], 'exec', output, 'exec_in');
    connect(graph, calculation, 'result', output, 'value');
    project.blueprints.push(graph);
    const transaction: ScriptTransaction = { step: () => undefined, get: () => '', set: () => undefined, getVariable: () => 0, setVariable: () => undefined, getState: () => 0, setState: () => undefined, emitMessage: () => undefined, callBlueprint: () => undefined };
    assert.equal(componentBlueprintTransactionProblem(project, graph.id), undefined);
    const value = evaluateComponentBlueprintTransaction(project, graph.id, {}, transaction);
    assert.equal(value, item.expected);
    expected.push(value as number | boolean);
  }
  const python = runPython(project, `
ids = ${JSON.stringify(project.blueprints.map(graph => graph.id))}
values = [vn_component_call_transaction(identity, {}, {"step": lambda: None}) for identity in ids]
print(json.dumps(values))
`) as (number | boolean)[];
  assert.deepEqual(python, expected);
});
