import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, projectSchema, type BlueprintGraph, type UiComponent } from '../src/core/model';
import { compileBehaviorScript, behaviorScriptPins, behaviorScriptProblem, behaviorScriptWriteBatch, defaultBehaviorScript, defaultUiBehaviorScript, evaluateBehaviorScript } from '../src/core/behavior-script';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { previewActionContext, previewActionRunner } from '../src/core/preview-actions';
import { previewUiLogic } from '../src/core/ui-logic-preview';
import { uiScriptBehaviorProblems } from '../src/core/ui-script-behaviors';
import { blueprintTaskProblems } from '../src/core/blueprint-tasks';
import { validateBlueprints } from '../src/core/blueprint-validation';
import { blueprintUsages } from '../src/core/blueprint-usages';
import { packageContents } from '../src/core/extension-package';
import { packageSource } from './helpers/extension-packages';

function scriptGraph(source = defaultBehaviorScript, id = 'format_volume'): BlueprintGraph {
  return { ...createBlueprintGraph('function', id), id, nodes: [], links: [], script: { language: 'vns-ts', version: 1, source }, ...behaviorScriptPins(compileBehaviorScript(source)) };
}

const roundCases = [
  [0.49999999999999994, 0], [0.5, 1], [0.5000000000000001, 1],
  [-0.5000000000000001, -1], [-0.5, 0], [-0.49999999999999994, 0],
  [1.4999999999999998, 1], [-1.5000000000000002, -2], [-1.5, -1],
  [4503599627370495.5, 4503599627370496], [4503599627370497, 4503599627370497],
  [-4503599627370497, -4503599627370497], [9007199254740991, 9007199254740991], [-9007199254740991, -9007199254740991],
] as const;

test('text functions return typed values with checked numeric semantics', () => {
  const program = compileBehaviorScript(defaultBehaviorScript);
  assert.equal(evaluateBehaviorScript(program, { value: 0 }).value, '静音');
  assert.equal(evaluateBehaviorScript(program, { value: .42 }).value, '42%');
  assert.equal(evaluateBehaviorScript(program, { value: 2 }).value, '100%');
  assert.equal(evaluateBehaviorScript(compileBehaviorScript('function negative(value: number): number { return round(value); }'), { value: -1.5 }).value, -1);
  assert.equal(evaluateBehaviorScript(compileBehaviorScript('function branches(value: number): string { const title = "外"; if (value > 0) { const title = "内"; } return title; }'), { value: 1 }).value, '外');
  assert.throws(() => evaluateBehaviorScript(program, { value: '0' }), /输入.*number/);
  assert.throws(() => evaluateBehaviorScript(program, { value: Infinity }), /输入.*number/);
  assert.throws(() => evaluateBehaviorScript(compileBehaviorScript('function fail(value: number): number { return value / 0; }'), { value: 1 }, { instance: 'page:4' }), /脚本函数“fail”.*第 1 行.*实例 page:4.*除数/);
  assert.throws(() => evaluateBehaviorScript(compileBehaviorScript('function fail(value: number): number { return value * value; }'), { value: 1e308 }), /非有限/);
});

test('round preserves near-half values and safe integer boundaries without pre-addition', () => {
  const program = compileBehaviorScript('function rounded(value: number): number { return round(value); }');
  for (const [value, expected] of roundCases) assert.equal(evaluateBehaviorScript(program, { value }).value, expected, String(value));
  assert.equal(evaluateBehaviorScript(compileBehaviorScript('function rounded_text(value: number): string { return String(round(value)); }'), { value: -0 }).value, '0');
});

test('unsupported host calls, recursive calls, loops and invalid signatures are rejected without evaluation', () => {
  for (const source of [
    'function loop(): void { while (true) {} }',
    'function access(): string { return document.cookie; }',
    'function recursive(value: number): number { return recursive(value); }',
    'function unsafe(): void { eval("anything"); }',
    'function async_call(): void { await wait(1); }',
    'function bad(value: number): string { if (value > 0) { return "yes"; } }',
    'function bad(result: number): number { return result; }',
    'function bad(target: string): void { setText(target, "no"); }',
  ]) assert.throws(() => compileBehaviorScript(source));
  const graph = scriptGraph(); graph.exposedInputs[0].dataType = 'string'; assert.match(behaviorScriptProblem(graph)!, /接口/);
  const mixed = scriptGraph(); mixed.nodes = [blueprintNodeDefaults('event')]; assert.match(behaviorScriptProblem(mixed)!, /独立保存.*不能同时保存节点/);
});

test('standalone text behavior packages reject invalid source and signatures during authoring and intake', () => {
  const project = createProject('文本扩展'), graph = scriptGraph(); project.schemaVersion = 11; project.blueprints = [graph];
  const source = packageSource('test.text-behavior', '1.0.0', project, [{ kind: 'blueprint', id: graph.id, name: graph.name }]);
  for (const authoring of [true, false]) assert.deepEqual(packageContents(source, authoring).problems, []);
  for (const invalid of ['syntax', 'signature']) {
    const broken = structuredClone(source);
    if (invalid === 'syntax') broken.project.blueprints[0].script!.source = 'function broken(): void { eval("no"); }';
    else broken.project.blueprints[0].exposedInputs[0].dataType = 'string';
    for (const authoring of [true, false]) assert.match(packageContents(broken, authoring).problems.join('；'), invalid === 'syntax' ? /蓝图.*第.*行/ : /蓝图.*接口/);
  }
});

test('blueprint display names may match identities while unknown settings remain guarded', () => {
  const project = createProject('蓝图名称'), graph = createBlueprintGraph('function', 'same_name'); graph.id = 'same_name'; project.blueprints = [graph];
  const source = packageSource('test.named-blueprint', '1.0.0', project, [{ kind: 'blueprint', id: graph.id, name: graph.name }]);
  for (const authoring of [true, false]) assert.deepEqual(packageContents(source, authoring).problems, []);
  source.project.blueprints[0].nodes[0].properties.futureReference = graph.id;
  for (const authoring of [true, false]) assert.match(packageContents(source, authoring).problems.join('；'), /认不出的引用.*properties.futureReference/);
});

test('Unicode surrogate joins and lone surrogates compare by the same UTF-16 units in both runtimes', () => {
  const cases = [
    { source: String.raw`function pair(): boolean { return ("\uD83D" + "\uDE00") === "\uD83D\uDE00"; }`, expected: true },
    { source: String.raw`function unequal(): boolean { return ("\uD83D" + "\uDE00") !== "😀"; }`, expected: false },
    { source: String.raw`function lone(): boolean { return "\uD83D" === "\uD83D"; }`, expected: true },
    { source: String.raw`function different(): boolean { return "\uD83D" !== "\uDE00"; }`, expected: true },
    { source: String.raw`function reversed(): boolean { return ("\uDE00" + "\uD83D") === "😀"; }`, expected: false },
    { source: String.raw`function external(value: string): boolean { return value === ("\uD83D" + "\uDE00"); }`, expected: true },
  ];
  const project = createProject('Unicode一致性'); project.blueprints = cases.map((item, index) => scriptGraph(item.source, 'unicode_' + index));
  for (const item of cases) assert.equal(evaluateBehaviorScript(compileBehaviorScript(item.source), { value: '😀' }).value, item.expected);
});

test('writes remain buffered through failure and a shared caller budget cannot reset per function', () => {
  const program = compileBehaviorScript('function failed(target: component, value: number): number { setText(target, "尚未提交"); return value / 0; }');
  assert.throws(() => evaluateBehaviorScript(program, { target: 'label', value: 1 }), /除数/);
  const result = evaluateBehaviorScript(compileBehaviorScript('function repeated(target: component): string { setText(target, "前"); setText(target, getText(target) + "后"); return getText(target); }'), { target: 'label' });
  assert.equal(result.value, '前后'); assert.deepEqual(behaviorScriptWriteBatch(result.writes), { componentId: 'label', assignments: [{ property: 'text', value: '前后', writeMode: 'override' }] });
  const multiple = evaluateBehaviorScript(compileBehaviorScript('function multiple(first: component, second: component): void { setText(first, "甲"); setText(second, "乙"); }'), { first: 'first', second: 'second' });
  assert.throws(() => behaviorScriptWriteBatch(multiple.writes), /一个目标组件/);
  let budget = 12;
  const step = () => --budget >= 0, pure = compileBehaviorScript('function pure(value: number): number { return value + 1; }');
  evaluateBehaviorScript(pure, { value: 1 }, { step }); evaluateBehaviorScript(pure, { value: 1 }, { step }); evaluateBehaviorScript(pure, { value: 1 }, { step });
  assert.throws(() => evaluateBehaviorScript(pure, { value: 1 }, { step }), /执行预算/);
});

test('ordinary blueprint calls consume text results and tasks accept the checked script entry', () => {
  const project = createProject('文本调用'), graph = scriptGraph(), caller = createBlueprintGraph('function', '调用者'); project.blueprints = [caller, graph];
  caller.exposedOutputs = [{ id: 'caption', name: '标题', direction: 'output', dataType: 'string', required: false, defaultValue: '' }];
  const call = blueprintNodeDefaults('callFunction'), output = blueprintNodeDefaults('setOutput'); call.properties = { graphId: graph.id, arg_value: .42 }; output.properties = { outputId: 'caption' }; caller.nodes.push(call, output);
  synchronizeBlueprintSignatures(project); connectBlueprintPins(caller, caller.nodes[0].id, 'exec', call.id, 'exec_in'); connectBlueprintPins(caller, call.id, 'exec_out', output.id, 'exec_in'); connectBlueprintPins(caller, call.id, 'out_result', output.id, 'value');
  const context = previewActionContext(project), runner = previewActionRunner(project, [{ kind: 'blueprint', blueprintId: caller.id }], context);
  for (let step = runner.iterator.next(); !step.done; step = runner.iterator.next()) {}
  assert.equal(context.incomplete, false); assert.deepEqual(runner.outputs(caller.id), { caption: '42%' }); assert.deepEqual(blueprintTaskProblems(project, graph.id), []); assert.deepEqual(blueprintTaskProblems(project, caller.id), []);
  const start = blueprintNodeDefaults('startTask'); start.properties.graphId = graph.id; caller.nodes.push(start); synchronizeBlueprintSignatures(project);
});

function controlsFixture() {
  const project = createProject('文本组件事件'), graph = scriptGraph(defaultUiBehaviorScript, 'show_volume'); project.blueprints = [graph];
  graph.script!.version = 2; graph.componentDefinition = { version: 2, fields: { target: { type: 'component', targetKind: 'text' } }, capabilities: { objects: [{ fieldId: 'target', access: 'write' }] } };
  Object.assign(graph, behaviorScriptPins(compileBehaviorScript(defaultUiBehaviorScript, { version: 2 })));
  project.ui.pages = { ...project.ui.pages, preferences: { layout: 'custom' } };
  const label = (id: string, y: number): UiComponent => ({ id, kind: 'text', page: 'preferences', text: '原值', x: .5, y, width: .25, height: .08 });
  const control = (id: string, target: string, y: number, preference: 'musicVolume' | 'soundVolume'): UiComponent => ({ id, kind: 'preference', page: 'preferences', text: '', preference, x: .1, y, width: .3, height: .08, scriptBehaviors: [{ id: id + '_behavior', graphId: graph.id, definition: true, version: 2, event: 'valueChanged', inputs: { value: { source: 'value' }, target: { source: 'component', componentId: target } } }] });
  const music = control('music', 'music_text', .2, 'musicVolume'), sound = control('sound', 'sound_text', .4, 'soundVolume'); project.ui.components = [music, label('music_text', .2), sound, label('sound_text', .4)];
  return { project, graph, music, sound };
}

test('two attached control instances keep independent targets and preserve data on serialization', () => {
  const { project, music } = controlsFixture();
  const result = previewUiLogic(project, project.ui.components, 'ui:preferences', {}, [{ kind: 'control', componentId: 'music', value: .42 }, { kind: 'control', componentId: 'sound', value: 0 }], { timed: true, trace: true });
  assert.equal(result.incomplete, false, JSON.stringify(result.trace)); assert.equal(result.components.find(row => row.component.id === 'music_text')?.component.text, '42%'); assert.equal(result.components.find(row => row.component.id === 'sound_text')?.component.text, '静音');
  assert.equal(result.preferences.musicVolume, .42); assert.equal(result.preferences.soundVolume, 0); assert.deepEqual(uiScriptBehaviorProblems(project, music), []); assert.equal(blueprintUsages(project, 'show_volume').length, 2);
  project.schemaVersion = 23; const loaded = projectSchema.parse(JSON.parse(JSON.stringify(project))); assert.equal(loaded.blueprints[0].script?.source, defaultUiBehaviorScript); assert.equal(loaded.ui.components[0].scriptBehaviors?.[0].inputs.target.source, 'component');
  assert.deepEqual(validateBlueprints(loaded).filter(item => item.severity === 'error'), []);
});

test('invalid event sources and cross-page component targets reject direct behaviors', () => {
  const { project, music, graph } = controlsFixture(); music.scriptBehaviors![0].inputs.target = { source: 'component', componentId: 'missing' }; assert.match(uiScriptBehaviorProblems(project, music).join(' '), /属于当前页面/);
  const result = previewUiLogic(project, project.ui.components, 'ui:preferences', {}, [{ kind: 'control', componentId: 'music', value: .42 }], { timed: true }); assert.equal(result.incomplete, true); assert.equal(result.components.find(row => row.component.id === 'music_text')?.component.text, '原值');
  music.scriptBehaviors![0].event = 'show'; music.scriptBehaviors![0].inputs.target = { source: 'component', componentId: 'music_text' };
  assert.deepEqual(uiScriptBehaviorProblems(project, music), []);
  graph.exposedInputs.find(pin => pin.id === 'value')!.required = true;
  assert.match(uiScriptBehaviorProblems(project, music).join(' '), /当前事件不提供此类型的值/);
});

test('page behaviors reject record variables outside a row and never share the repeated row identity', () => {
  const { project, music } = controlsFixture();
  project.variables.push({ id: 'record', name: '记录台词', type: 'string', initial: '样本文字', persistent: false, source: 'historyDialogue' });
  const graph = scriptGraph('function show(value: string, target: component): void { setText(target, value); }', 'show_record'); project.blueprints.push(graph);
  graph.script!.version = 2; graph.componentDefinition = { version: 2, targets: { target: 'text' } };
  Object.assign(graph, behaviorScriptPins(compileBehaviorScript(graph.script!.source, { version: 2 })));
  music.scriptBehaviors![0].graphId = graph.id; music.scriptBehaviors![0].inputs.value = { source: 'parameter', parameterId: 'record' };
  assert.match(uiScriptBehaviorProblems(project, music).join(' '), /一条记录/);
  const row: UiComponent = { id: 'record_row', kind: 'panel', page: 'preferences', text: '', x: 0, y: 0, width: 1, height: .1, repeat: { source: 'history' } };
  project.ui.components.push(row); music.parentId = row.id;
  assert.match(uiScriptBehaviorProblems(project, music).join(' '), /不能挂在按数据重复/);
});
