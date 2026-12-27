import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, blueprintPin, callablePins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { blueprintNumericOutputType } from '../src/core/blueprint-numeric';
import { numericCases } from '../scripts/lib/blueprint-numeric-fixture';
import { commitUiScriptJournal, validateUiScriptJournal } from '../src/core/ui-script-component-writes';
import { blueprintUiPropertyPins, setBlueprintUiPropertyRows } from '../src/core/blueprint-ui-property-batch';
import { componentBlueprintTransactionProblem, evaluateComponentBlueprintTransaction } from '../src/core/component-transaction-blueprint';
import { createProject, projectSchema, type BlueprintGraph, type BlueprintNode } from '../src/core/model';
import { validateBlueprints } from '../src/core/blueprint-validation';
import { compileBehaviorScript, evaluateBehaviorScriptTransaction, type ScriptCapabilities, type ScriptHost, type ScriptJournal, type ScriptTransaction } from '../src/core/behavior-script';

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

test('restricted script and ordinary nested blueprints share one commit candidate', () => {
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
    // Expected values are independent fixture literals, never another evaluator's output.
    ...numericCases.map(item => ({ type: item.type, output: blueprintNumericOutputType(item.type), values: { ...item.inputs, ...(item.mode ? { mode: item.mode } : {}) }, expected: item.expected })),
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
    const before = structuredClone(project);
    assert.equal(componentBlueprintTransactionProblem(project, graph.id), undefined);
    const value = evaluateComponentBlueprintTransaction(project, graph.id, {}, transaction);
    assert.equal(value, item.expected);
    assert.deepEqual(project, before);
    expected.push(item.expected);
  }
  const authored = structuredClone(project);
  assert.deepEqual(project, authored);
});

test('a real V2 script discards all four staged effects when a numeric helper fails before the journal commit', () => {
  const project = createProject('数值失败零提交'), graph = createBlueprintGraph('function', '动态数值插值');
  project.schemaVersion = 49;
  graph.id = 'numeric_atomic_helper';
  graph.exposedInputs = [blueprintPin('alpha', '实时比例', 'input', 'number')];
  graph.exposedOutputs = [blueprintPin('result', '结果', 'output', 'number')];
  const input = node(graph, 'getInput', 'alpha_input', { inputId: 'alpha' });
  const calculation = node(graph, 'lerp', 'unsafe_numeric', { a: 1e308, b: -1e308, clampAlpha: false });
  const output = node(graph, 'setOutput', 'result_output', { outputId: 'result' });
  connect(graph, graph.nodes[0], 'exec', output, 'exec_in');
  connect(graph, input, 'value', calculation, 'alpha');
  connect(graph, calculation, 'result', output, 'value');
  project.blueprints.push(graph);
  project.variables.push({ id: 'project_score', name: '分数', type: 'number', initial: 11, persistent: false });
  synchronizeBlueprintSignatures(project);
  const beforeProject = structuredClone(project);
  assert.equal(componentBlueprintTransactionProblem(project, graph.id), undefined);
  assert.doesNotThrow(() => projectSchema.parse(project));
  assert.deepEqual(validateBlueprints(project).filter(issue => issue.severity === 'error'), []);
  const program = compileBehaviorScript(`function update(target: component, alpha: number): number {
    setNumber(target, 55);
    setVariable("score", 66);
    setState("recent", 77);
    emitMessage("queued", 88);
    return callBlueprintNumber("numeric_atomic_helper", alpha);
  }`, { version: 2 });
  const capabilities: ScriptCapabilities = {
    components: { counter: { read: ['numberValue'], write: ['numberValue'] } },
    variables: { score: { id: 'project_score', type: 'number', access: 'readWrite' } },
    state: { recent: { type: 'number' } }, messages: { queued: { type: 'number' } },
    functions: { [graph.id]: { inputs: [{ id: 'alpha', type: 'number' }], output: 'number' } },
  };
  const live = { components: { counter: { numberValue: 10 } }, variables: { project_score: 11 }, state: { recent: 12 }, messages: [{ name: 'old', value: 13 }] };
  const beforeLive = structuredClone(live), beforeCapabilities = structuredClone(capabilities);
  const stagedReads: unknown[] = [], validated: ScriptJournal[] = [];
  let prepares = 0, commits = 0;
  const host: ScriptHost = {
    capabilities,
    get: () => live.components.counter.numberValue,
    getVariable: () => live.variables.project_score,
    getState: () => live.state.recent,
    validateJournal: journal => { validateUiScriptJournal(journal, capabilities); validated.push(structuredClone(journal)); },
    callBlueprint: (id, args, transaction) => {
      stagedReads.push([transaction.get('counter', 'numberValue'), transaction.getVariable('score'), transaction.getState('recent')]);
      assert.deepEqual(live, beforeLive, '暂存值不得提前写入宿主');
      return evaluateComponentBlueprintTransaction(project, id, args, transaction);
    },
  };
  const executeAndCommit = (alpha: number) => {
    const result = evaluateBehaviorScriptTransaction(program, { target: 'counter', alpha }, host);
    commitUiScriptJournal(result.journal, capabilities, {
      prepare: journal => { prepares++; return journal; },
      commit: journal => {
        commits++;
        for (const write of journal.writes) live.components.counter.numberValue = write.value as number;
        for (const write of journal.variableWrites) live.variables.project_score = write.value as number;
        for (const write of journal.stateWrites) live.state.recent = write.value as number;
        live.messages.push(...journal.messages.map(message => ({ name: message.name, value: message.value as number })));
      },
    });
    return result;
  };
  assert.throws(() => executeAndCommit(4), /有限数值/);
  assert.deepEqual(stagedReads, [[55, 66, 77]], '必须真的执行四项暂存后才进入数值求值');
  assert.deepEqual(validated, []);
  assert.equal(prepares, 0); assert.equal(commits, 0);
  assert.deepEqual(live.components, beforeLive.components);
  assert.deepEqual(live.variables, beforeLive.variables);
  assert.deepEqual(live.state, beforeLive.state);
  assert.deepEqual(live.messages, beforeLive.messages);
  assert.deepEqual(project, beforeProject); assert.deepEqual(capabilities, beforeCapabilities);

  // A valid dynamic input reaches the exact same real commit path; the zero count is not vacuous.
  const success = executeAndCommit(0);
  assert.equal(success.value, 1e308);
  assert.equal(prepares, 1); assert.equal(commits, 1);
  assert.deepEqual(success.journal, {
    writes: [{ componentId: 'counter', property: 'numberValue', value: 55 }],
    variableWrites: [{ id: 'project_score', value: 66 }], stateWrites: [{ id: 'recent', value: 77 }],
    messages: [{ name: 'queued', value: 88 }],
  });
  assert.deepEqual(project, beforeProject);

  assert.deepEqual(project, beforeProject);
});
