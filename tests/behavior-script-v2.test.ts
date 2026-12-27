import assert from 'node:assert/strict';
import test from 'node:test';
import { behaviorScriptBlueprintCalls, behaviorScriptPins, behaviorScriptProblem, compileBehaviorScript, evaluateBehaviorScript, evaluateBehaviorScriptTransaction, remapBehaviorScriptBlueprintCalls, type ScriptCapabilities, type ScriptHost, type ScriptJournal, type ScriptTransaction, type ScriptValue } from '../src/core/behavior-script';
import { createBlueprintGraph } from '../src/core/blueprint';
import { commitUiScriptJournal, validateUiScriptJournal } from '../src/core/ui-script-component-writes';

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
