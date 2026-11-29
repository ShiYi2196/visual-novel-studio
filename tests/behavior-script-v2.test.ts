import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { behaviorScriptBlueprintCalls, behaviorScriptPins, behaviorScriptProblem, compileBehaviorScript, evaluateBehaviorScript, evaluateBehaviorScriptTransaction, remapBehaviorScriptBlueprintCalls, type ScriptCapabilities, type ScriptHost, type ScriptJournal, type ScriptTransaction, type ScriptValue } from '../src/core/behavior-script';
import { createBlueprintGraph } from '../src/core/blueprint';
import { commitUiScriptJournal, validateUiScriptJournal } from '../src/core/ui-script-component-writes';
import { createBehaviorScriptInterpreter } from '../src/runtime/behavior-script-interpreter';

const capabilities: ScriptCapabilities = {
  components: {
    first: { read: ['text', 'numberValue'], write: ['text', 'numberValue'] },
    second: { read: ['text', 'numberValue'], write: ['text', 'numberValue'] },
  },
  variables: { score: { id: 'project_score', type: 'number', access: 'readWrite' }, score_alias: { id: 'project_score', type: 'number', access: 'read' }, readonly: { id: 'project_readonly', type: 'number', access: 'read' } },
  state: { remaining: { type: 'number' }, labels: { type: 'list', itemType: 'string' }, layout: { type: 'uiTransform' }, failing: { type: 'number' } },
  messages: { done: { type: 'number' }, empty: {} },
  functions: {
    reward: { inputs: [{ id: 'amount', type: 'number' }], output: 'number' },
    broken: { inputs: [], output: 'number' },
    waiting: { inputs: [], output: 'number' },
    hidden: { inputs: [], output: 'number' },
    swallowed: { inputs: [], output: 'number' },
    recursion: { inputs: [], output: 'number' },
    notify: { inputs: [], output: 'void' },
    swallowed_read: { inputs: [], output: 'number' },
  },
};

function hostFixture(): { host: ScriptHost; state: Record<string, ScriptValue>; components: Record<string, { text: string; numberValue: number }>; variables: Record<string, number> } {
  const state: Record<string, ScriptValue> = { remaining: 4, labels: ['甲', '乙'], layout: { x: 12, opacity: .8 } };
  const components = { first: { text: '旧甲', numberValue: 1 }, second: { text: '旧乙', numberValue: 2 } };
  const variables = { project_score: 10, project_readonly: 7 };
  const host: ScriptHost = {
    capabilities: structuredClone(capabilities),
    get: (id, property) => components[id as keyof typeof components]?.[property],
    getVariable: id => variables[id as keyof typeof variables],
    getState: id => { if (id === 'failing') throw new Error('宿主读取失败'); return state[id]; },
    callBlueprint: (id, argumentsById, transaction) => {
      transaction.step();
      if (id === 'waiting') return Promise.resolve(1) as unknown as number;
      if (id === 'hidden') { transaction.set('outside', 'text', '禁止'); return 0; }
      if (id === 'recursion') return transaction.callBlueprint('recursion', []);
      if (id === 'notify') { transaction.emitMessage('empty'); return; }
      if (id === 'swallowed') { try { transaction.setVariable('readonly', 99); } catch {} return 0; }
      if (id === 'swallowed_read') { try { transaction.getState('failing'); } catch {} return 0; }
      transaction.setVariable('score', Number(transaction.getVariable('score')) + Number(argumentsById.amount ?? 1));
      transaction.set('second', 'text', '奖励');
      if (id === 'broken') throw new Error('同步蓝图失败');
      return transaction.getVariable('score');
    },
    validateJournal: journal => validateUiScriptJournal(journal, capabilities),
  };
  return { host, state, components, variables };
}

interface ConformanceCase { name: string; source: string; inputs?: Record<string, ScriptValue>; expected?: ScriptValue; error?: string }
const cases: ConformanceCase[] = [
  { name: '局部赋值与块作用域', source: 'function scope(): number { let total = 1; if (true) { total += 2; let local = 7; local--; } return total; }', expected: 3 },
  { name: '循环作用域与外层更新', source: 'function loop(): number { let total = 0; for (let index = 0; index < 4; index++) { total += index; } return total; }', expected: 6 },
  { name: '循环内同名遮蔽', source: 'function shadow(): number { let total = 1; for (let index = 0; index < 2; index++) { let total = 9; total++; } return total; }', expected: 1 },
  { name: '循环计数遮蔽不覆盖外层', source: 'function shadow(): number { let index = 7; for (let index = 0; index < 2; index++) { let index = 100; index++; } return index; }', expected: 7 },
  { name: '256次允许', source: 'function limit(): number { let total = 0; for (let index = 0; index < 256; index++) { total++; } return total; }', expected: 256 },
  { name: '257次全部撤销', source: 'function over(target: component): void { setText(target, "未提交"); for (let index = 0; index < 257; index++) {} }', inputs: { target: 'first' }, error: '循环超过 256' },
  { name: '嵌套循环共享预算', source: 'function nested(): void { for (let outer = 0; outer < 100; outer++) { for (let inner = 0; inner < 100; inner++) {} } }', error: '执行预算' },
  { name: '读取最新组件写入', source: 'function writes(first: component, second: component): string { setText(first, "甲"); setText(second, getText(first) + "乙"); return getText(second); }', inputs: { first: 'first', second: 'second' }, expected: '甲乙' },
  { name: '变量状态消息同事务', source: 'function state(): number { setVariable("score", getVariableNumber("score") + 2); setState("remaining", getStateNumber("remaining") - 1); emitMessage("done", getStateNumber("remaining")); return getVariableNumber("score"); }', expected: 12 },
  { name: '变量别名读取同事务最近值', source: 'function alias(): number { setVariable("score", 20); return getVariableNumber("score_alias"); }', expected: 20 },
  { name: '变量API拒真实编号冒充字段', source: 'function identity(): number { return getVariableNumber("project_score"); }', error: '未声明变量字段' },
  { name: '同事务蓝图成功', source: 'function blueprint(first: component): number { setText(first, "待奖励"); setVariable("score", 20); return callBlueprintNumber("reward", 5); }', inputs: { first: 'first' }, expected: 25 },
  { name: '蓝图失败撤销所有写入', source: 'function blueprint(first: component): number { setText(first, "未提交"); return callBlueprintNumber("broken"); }', inputs: { first: 'first' }, error: '同步蓝图失败' },
  { name: '蓝图等待拒绝', source: 'function wait(): number { return callBlueprintNumber("waiting"); }', error: '无效值' },
  { name: '蓝图目标越权', source: 'function hidden(): number { return callBlueprintNumber("hidden"); }', error: '未声明目标组件' },
  { name: '蓝图吞错仍失败', source: 'function swallowed(): number { return callBlueprintNumber("swallowed"); }', error: '事务已失败' },
  { name: '蓝图吞宿主读取错误仍失败', source: 'function swallowed(): number { return callBlueprintNumber("swallowed_read"); }', error: '事务已失败' },
  { name: '蓝图递归共享限制', source: 'function recursion(): number { return callBlueprintNumber("recursion"); }', error: '超过 16 层' },
  { name: '只读变量写入拒绝', source: 'function readonly(): void { setVariable("readonly", 4); }', error: '未声明变量字段' },
  { name: '未声明状态拒绝', source: 'function undeclared(): number { return getStateNumber("other"); }', error: '未声明' },
  { name: '错误状态类型拒绝', source: 'function wrong(): void { setState("remaining", "no"); }', error: '无效值' },
  { name: '消息类型检查', source: 'function message(): void { emitMessage("done", "wrong"); }', error: '无效值' },
  { name: '无载荷消息', source: 'function message(): void { emitMessage("empty"); }' },
  { name: '无返回蓝图消息', source: 'function notify(): void { callBlueprint("notify"); }' },
  { name: '有载荷消息拒缺值', source: 'function message(): void { emitMessage("done"); }', error: '无效值' },
  { name: '除零撤销', source: 'function divide(target: component): number { setText(target, "未提交"); return 1 / 0; }', inputs: { target: 'first' }, error: '除数不能为 0' },
  { name: '列表复制写入', source: 'function lists(): string { let labels = getStateList("labels"); labels = listWith(labels, 0, "丙"); labels = listAppend(labels, "丁"); setState("labels", labels); return listString(getStateList("labels"), 0) + String(listLength(labels)); }', expected: '丙3' },
  { name: '列表项类型校验', source: 'function lists(): void { setState("labels", listAppend(getStateList("labels"), 4)); }', error: '项目类型无效' },
  { name: '列表越界拒绝', source: 'function lists(): string { return listString(getStateList("labels"), 9); }', error: '列表位置超出范围' },
  { name: '界面变换覆盖', source: 'function layout(): number { let layout = getStateTransform("layout"); layout = transformWith(layout, "x", 30); setState("layout", layout); return transformNumber(getStateTransform("layout"), "x", 0); }', expected: 30 },
  { name: '界面变换范围拒绝', source: 'function layout(): void { setState("layout", transformWith(getStateTransform("layout"), "opacity", 2)); }', error: '无效值' },
  { name: '界面变换零值不走默认', source: 'function layout(): number { return transformNumber(transformWith(getStateTransform("layout"), "x", 0), "x", 999); }', expected: 0 },
  { name: '界面变换缺字段走默认', source: 'function layout(): number { return transformNumber(getStateTransform("layout"), "y", 25); }', expected: 25 },
  { name: '结构列表透传', source: 'function layouts(values: list): number { return transformNumber(listTransform(values, 0), "x", 0); }', inputs: { values: [{ x: 3 }] }, expected: 3 },
  { name: '大列表复制有预算', source: 'function large(values: list): list { let next = values; for (let index = 0; index < 100; index++) { next = listAppend(next, "x"); } return next; }', inputs: { values: Array.from({ length: 100 }, () => 'a'.repeat(1000)) }, error: '数据预算' },
  { name: '负数舍入和余数', source: 'function number(): string { return String(round(-1.5)) + ":" + String(-7 % 3); }', expected: '-1:-1' },
  { name: 'UTF16比较', source: String.raw`function unicode(): boolean { return ("\uD83D" + "\uDE00") === "😀"; }`, expected: true },
];

test('v2 compiles only supported syntax and keeps legacy grammar unchanged', () => {
  assert.equal(evaluateBehaviorScript(compileBehaviorScript('function legacy(): number { const value = 4; return value; }'), {}).value, 4);
  assert.throws(() => compileBehaviorScript('function mutable(): number { let value = 4; return value; }'));
  for (const source of [
    'function forbidden(): void { while (true) {} }',
    'function forbidden(): void { eval("unsafe"); }',
    'function forbidden(): void { process.exit(); }',
    'function forbidden(): void { for (;;) {} }',
    'function forbidden(): number { const value = 1; value = 2; return value; }',
    'function forbidden(): number { for (let index = 0; index < 2; index++) {} return index; }',
    'function forbidden(): void { let target = "score"; setVariable(target, 2); }',
    'function forbidden(): void { for (let index = 0; index < 2; other++) {} }',
    'function forbidden(value: uiTransform): boolean { return value === value; }',
    'function forbidden(): number { let value = 1; if (true) { let value = value + 1; } return value; }',
    'function forbidden(): number { let value = 1; if (true) { value++; let value = 2; } return value; }',
    'function forbidden(): number { let index = 1; for (let index = index; index < 2; index++) {} return index; }',
    'function forbidden(value: number): number { let value = 2; return value; }',
  ]) assert.throws(() => compileBehaviorScript(source, { version: 2 }), source);
});

test('v2 selects named event entry functions without changing the public default signature', () => {
  const source = 'function initialize(seconds: number): void { setState("remaining", seconds); }\nfunction tick(): number { setState("remaining", getStateNumber("remaining") - 1); return getStateNumber("remaining"); }';
  const program = compileBehaviorScript(source, { version: 2 });
  assert.equal(program.name, 'initialize'); assert.deepEqual(Object.keys(program.functions!), ['initialize', 'tick']);
  const tick = compileBehaviorScript(source, { version: 2, functionName: 'tick' });
  assert.equal(evaluateBehaviorScriptTransaction(tick, {}, hostFixture().host).value, 3);
  assert.throws(() => compileBehaviorScript(source, { version: 2, functionName: 'missing' }), /不存在/);
  assert.throws(() => compileBehaviorScript('function same(): void {} function same(): void {}', { version: 2 }), /重复/);
  const graph = { ...createBlueprintGraph('function', 'counter'), nodes: [], links: [], script: { language: 'vns-ts' as const, version: 2 as const, source }, ...behaviorScriptPins(program), componentDefinition: { version: 2 as const, events: [{ id: 'show', event: 'show' as const, scriptFunction: 'initialize' }, { id: 'tick', event: 'timer' as const, intervalSeconds: 1, scriptFunction: 'tick' }] } };
  assert.equal(behaviorScriptProblem(graph), undefined);
  graph.script.source = source.replace('function tick(): number', 'function tick(seconds: string): number');
  assert.match(behaviorScriptProblem(graph)!, /公开字段的名称与类型/);
  graph.script.source = source.replace('function tick(): number', 'function tick(other: number): number');
  assert.match(behaviorScriptProblem(graph)!, /公开字段的名称与类型/);
  graph.script.source = source; graph.componentDefinition.events[1].scriptFunction = 'missing';
  assert.match(behaviorScriptProblem(graph)!, /函数不存在/);
});

test('blueprint references remap only static calls including events and preserve quoted prose', () => {
  const source = 'function main(): number { const title = "😀 callBlueprintNumber(\\"reward\\")"; return callBlueprintNumber(/* reward */ (("reward")), 2); }\r\n// callBlueprint("other");\r\nfunction tick(): void { for (let index = 0; index < 2; index++) { callBlueprint("other"); } }';
  const program = compileBehaviorScript(source, { version: 2 });
  assert.deepEqual(behaviorScriptBlueprintCalls(program), ['reward', 'other']);
  const remapped = remapBehaviorScriptBlueprintCalls(source, new Map([['reward', 'installed_reward'], ['other', 'installed_other']]));
  assert.ok(remapped.includes('const title = "😀 callBlueprintNumber(\\"reward\\")";'));
  assert.ok(remapped.includes('// callBlueprint("other");'));
  assert.ok(remapped.includes('/* reward */ (("installed_reward"))'));
  assert.deepEqual(behaviorScriptBlueprintCalls(compileBehaviorScript(remapped, { version: 2 })), ['installed_reward', 'installed_other']);
});

test('v2 success and failure table shares AST, journals, errors and budgets between TS and Python', () => {
  const expected = cases.map(item => {
    const fixture = hostFixture(), before = structuredClone({ state: fixture.state, components: fixture.components, variables: fixture.variables });
    const program = compileBehaviorScript(item.source, { version: 2 });
    let result: Record<string, unknown>, evaluated: ReturnType<typeof evaluateBehaviorScriptTransaction> | undefined, failure: unknown;
    try { evaluated = evaluateBehaviorScriptTransaction(program, item.inputs ?? {}, fixture.host); } catch (error) { failure = error; }
    if (item.error) {
      assert.ok(failure, item.name + ' 必须失败'); assert.match(String(failure), new RegExp(item.error), item.name);
      result = { ok: false, error: failure instanceof Error ? failure.message : String(failure) };
    } else {
      if (failure) throw failure;
      assert.deepEqual(evaluated!.value, item.expected, item.name); result = { ...evaluated!, ok: true };
    }
    assert.deepEqual({ state: fixture.state, components: fixture.components, variables: fixture.variables }, before, item.name + ' 不得修改宿主');
    return { program, inputs: item.inputs ?? {}, result };
  });
  const python = `import json\n${createBehaviorScriptInterpreter()}\n` + `
cases = json.loads(${JSON.stringify(JSON.stringify(expected.map(({ program, inputs }) => ({ program, inputs }))))})
capabilities = json.loads(${JSON.stringify(JSON.stringify(capabilities))})
results = []
for case in cases:
    state = dict(remaining=4, labels=["甲", "乙"], layout=dict(x=12, opacity=.8))
    components = dict(first=dict(text="旧甲", numberValue=1), second=dict(text="旧乙", numberValue=2))
    variables = dict(project_score=10, project_readonly=7)
    before = json.dumps(dict(state=state, components=components, variables=variables), sort_keys=True)
    def get_state(identity):
        if identity == "failing": raise Exception("宿主读取失败")
        return state.get(identity)
    def call_blueprint(identity, arguments, transaction):
        transaction["step"]()
        if identity == "waiting": return {"pending": True}
        if identity == "hidden":
            transaction["set"]("outside", "text", "禁止")
            return 0
        if identity == "recursion": return transaction["callBlueprint"]("recursion", [])
        if identity == "notify":
            transaction["emitMessage"]("empty")
            return None
        if identity == "swallowed":
            try: transaction["setVariable"]("readonly", 99)
            except Exception: pass
            return 0
        if identity == "swallowed_read":
            try: transaction["getState"]("failing")
            except Exception: pass
            return 0
        transaction["setVariable"]("score", transaction["getVariable"]("score") + arguments.get("amount", 1))
        transaction["set"]("second", "text", "奖励")
        if identity == "broken": raise Exception("同步蓝图失败")
        return transaction["getVariable"]("score")
    host = dict(capabilities=capabilities, get=lambda identity, property: components.get(identity, {}).get(property), getVariable=lambda identity: variables.get(identity), getState=get_state, callBlueprint=call_blueprint)
    try:
        result = vn_script_v2_evaluate(case["program"], case["inputs"], host)
        result["ok"] = True
    except Exception as error: result = dict(ok=False, error=str(error))
    assert before == json.dumps(dict(state=state, components=components, variables=variables), sort_keys=True)
    results.append(result)
print(json.dumps(results, ensure_ascii=True))
`;
  const executable = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(executable, ['-I', '-B', '-'], { input: python, encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  assert.ifError(result.error); assert.equal(result.status, 0, result.stderr || result.stdout);
  const actual = JSON.parse(result.stdout) as unknown[];
  assert.equal(actual.length, expected.length);
  actual.forEach((value, index) => assert.deepEqual(value, JSON.parse(JSON.stringify(expected[index].result)), cases[index].name));
});

test('all target validation completes before the single transaction commit', () => {
  const fixture = hostFixture();
  const program = compileBehaviorScript('function multiple(first: component, second: component): void { setText(first, "新甲"); setText(second, "新乙"); setState("remaining", 3); setVariable("score", 30); emitMessage("done", 3); }', { version: 2 });
  const result = evaluateBehaviorScriptTransaction(program, { first: 'first', second: 'second' }, fixture.host);
  let commits = 0;
  assert.throws(() => commitUiScriptJournal(result.journal, capabilities, {
    prepare: () => { throw new Error('第二个组件已删除'); }, commit: () => { commits++; },
  }), /第二个组件已删除/);
  assert.equal(commits, 0); assert.equal(fixture.components.first.text, '旧甲'); assert.equal(fixture.variables.project_score, 10); assert.equal(fixture.state.remaining, 4);
  let committed: ScriptJournal | undefined;
  commitUiScriptJournal(result.journal, capabilities, { prepare: journal => journal, commit: journal => { commits++; committed = journal; } });
  assert.equal(commits, 1); assert.deepEqual(committed, result.journal);
  const invalid = structuredClone(result.journal); invalid.writes[1].componentId = 'outside';
  assert.throws(() => commitUiScriptJournal(invalid, capabilities, { prepare: journal => journal, commit: () => { commits++; } }), /未声明/);
  assert.equal(commits, 1);
  assert.throws(() => commitUiScriptJournal(result.journal, capabilities, { prepare: async journal => journal, commit: () => { commits++; } }), /必须同步/);
  assert.equal(commits, 1);
});

test('transaction lifetime and snapshots prevent retained callback writes and alias mutation', () => {
  const fixture = hostFixture(); let retained: ScriptTransaction | undefined;
  const originalCall = fixture.host.callBlueprint!;
  fixture.host.callBlueprint = (id, args, transaction) => { retained = transaction; return originalCall(id, args, transaction); };
  const program = compileBehaviorScript('function call(): number { return callBlueprintNumber("reward", 1); }', { version: 2 });
  const result = evaluateBehaviorScriptTransaction(program, {}, fixture.host), before = structuredClone(result.journal);
  assert.throws(() => retained!.setState('remaining', 99), /事务已结束/); assert.deepEqual(result.journal, before);
  const mutate = compileBehaviorScript('function copy(): list { let labels = getStateList("labels"); return listAppend(labels, "丙"); }', { version: 2 });
  const value = evaluateBehaviorScriptTransaction(mutate, {}, fixture.host).value as string[];
  value[0] = '改'; assert.deepEqual(fixture.state.labels, ['甲', '乙']);
});

test('caller budget remains shared through multiple v2 transactions and blueprint calls', () => {
  let budget = 16;
  const fixture = hostFixture(); fixture.host.step = () => --budget >= 0;
  const program = compileBehaviorScript('function budget(): number { return callBlueprintNumber("reward", 1); }', { version: 2 });
  evaluateBehaviorScriptTransaction(program, {}, fixture.host);
  assert.throws(() => { for (let attempt = 0; attempt < 4; attempt++) evaluateBehaviorScriptTransaction(program, {}, fixture.host); }, /执行预算/);
  assert.equal(fixture.variables.project_score, 10);
});

test('host guards reject async checks and JSON-unstable values before returning a transaction', () => {
  const pure = compileBehaviorScript('function pure(): number { return 1; }', { version: 2 });
  assert.throws(() => evaluateBehaviorScriptTransaction(pure, {}, { step: (() => Promise.resolve(true)) as unknown as () => boolean }), /执行预算/);
  assert.throws(() => evaluateBehaviorScriptTransaction(pure, {}, { validateJournal: async () => {} }), /必须同步/);
  const layout = compileBehaviorScript('function layout(value: uiTransform): uiTransform { return value; }', { version: 2 });
  assert.throws(() => evaluateBehaviorScriptTransaction(layout, { value: { x: undefined } }), /输入“value”需要有效的 uiTransform/);
  const list = compileBehaviorScript('function list(value: list): list { return value; }', { version: 2 });
  assert.throws(() => evaluateBehaviorScriptTransaction(list, { value: new Array(1) }), /输入“value”需要有效的 list/);
});

test('void message callbacks serialize as an absent payload and null is never a typed payload', () => {
  const fixture = hostFixture(), source = 'function notify(): void { callBlueprint("notify"); }';
  fixture.host.callBlueprint = (_id, _arguments, transaction) => { transaction.emitMessage('empty', undefined); return undefined; };
  const result = evaluateBehaviorScriptTransaction(compileBehaviorScript(source, { version: 2 }), {}, fixture.host);
  assert.deepEqual(result.journal.messages, [{ name: 'empty' }]);
  fixture.host.callBlueprint = (_id, _arguments, transaction) => { transaction.emitMessage('done', null as unknown as number); return undefined; };
  assert.throws(() => evaluateBehaviorScriptTransaction(compileBehaviorScript(source, { version: 2 }), {}, fixture.host), /无效值/);
});
