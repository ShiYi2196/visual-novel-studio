import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lowerBlueprintGraph, computeBlueprintSemanticHash, type AuthoringGraph } from '../src/core/blueprints/lowering';
import { deepFreezeIr, type IrExpr } from '../src/core/blueprints/ir';
import { createProject, type BlueprintNode } from '../src/core/model';
import { createBlueprintGraph, blueprintNodeDefaults, blueprintPin, callablePins, connectBlueprintPins } from '../src/core/blueprint';
import { createAudioClip } from '../src/core/audio-clip';
import { blueprintFromPerformance } from '../src/core/blueprint-authoring';
import { createVisualObject } from '../src/core/visual-object';
import { blueprintTransformPins } from '../src/core/blueprint-ui-transform';
import { numericNodeDefinitions } from '../src/core/blueprints/numeric-registry';
import { blueprintGraphSemanticsEqual } from '../src/core/blueprint-debug-overlay';

const fixture = () => {
  const project = createProject('IR 降糖验收'), graph = createBlueprintGraph('function', 'IR');
  graph.id = 'ir_graph'; graph.nodes[0].id = 'event'; project.blueprints.push(graph);
  return { project, graph };
};
const link = (graph: ReturnType<typeof fixture>['graph'], from: BlueprintNode, source: string, to: BlueprintNode, target: string) => assert.equal(connectBlueprintPins(graph, from.id, source, to.id, target), undefined);
const assertFrozen = (value: unknown) => {
  if (!value || typeof value !== 'object') return;
  assert.ok(Object.isFrozen(value)); for (const child of Object.values(value)) assertFrozen(child);
};
const exprFor = (type: BlueprintNode['type'], configure?: (node: BlueprintNode, f: ReturnType<typeof fixture>) => void) => {
  const f = fixture(), node = blueprintNodeDefaults(type), out = blueprintNodeDefaults('setOutput'); node.id = 'data'; out.id = 'out'; out.properties.outputId = 'answer';
  f.graph.exposedOutputs = [blueprintPin('answer', '结果', 'output', 'any')];
  configure?.(node, f); f.graph.nodes.push(node, out);
  link(f.graph, f.graph.nodes[0], 'exec', out, 'exec_in');
  link(f.graph, node, node.pins.find(pin => pin.direction === 'output' && pin.dataType !== 'exec')!.id, out, 'value');
  const ir = lowerBlueprintGraph(f.project, f.graph, { profile: 'godot-flow', includeDebugMetadata: true }); assert.deepEqual(ir.diagnostics, []);
  const effect = ir.blocks.find(block => block.id === 'block:out')!.statements.find(stmt => stmt.kind === 'effect'); assert.ok(effect && effect.kind === 'effect');
  return { ...f, ir, node, expression: effect.args[1] };
};

test('降糖：纯函数零改写、零共享可变引用、所有层级深冻结且可JSON往返', () => {
  const f = fixture(), n = blueprintNodeDefaults('literal'); n.properties.value = { x: 4, opacity: .5 }; n.pins[0].dataType = 'uiTransform'; f.graph.nodes.push(n);
  const before = structuredClone(f), ir = lowerBlueprintGraph(f.project, f.graph);
  assert.deepEqual(f, before); assertFrozen(ir); assert.equal(Object.isFrozen(f.graph), false); assert.equal(Object.isFrozen(n.properties.value), false);
  assert.deepEqual(JSON.parse(JSON.stringify(ir)), ir);
  const own = deepFreezeIr({ nested: [{ value: true }] }); assertFrozen(own); assert.deepEqual(JSON.parse(JSON.stringify(own)), own);
});

test('降糖：全部7数值算子读取注册表声明顺序、默认值和严格语义版本', async t => {
  for (const definition of numericNodeDefinitions) await t.test(definition.storedType, () => {
    const f = exprFor(definition.storedType), e = f.expression;
    assert.equal(e.kind, 'callPureOp'); if (e.kind !== 'callPureOp') return;
    assert.equal(e.opId, definition.id); assert.deepEqual(e.semanticVersion, { id: 'core.numeric.strict', version: 1 });
    assert.deepEqual(e.args.map(e => e.kind === 'const' ? e.value : null), definition.pins.filter(pin => pin.direction === 'input').map(pin => pin.defaultValue));
    const defaultsBefore = structuredClone(definition); assert.deepEqual(definition, defaultsBefore);
    assert.equal(f.ir.blocks.some(block => block.statements.some(s => s.kind === 'checkpoint' && f.ir.originMap.byInstruction[s.originId].authoringNodeId === 'data')), false);
  });
});

test('降糖：数据运算、逻辑、短路选择、格式化与变换记录均降为显式IR', async t => {
  const cases: [BlueprintNode['type'], IrExpr['kind']][] = [['literal', 'const'], ['math', 'binary'], ['compare', 'binary'], ['not', 'unary'], ['and', 'lazyBranch'], ['or', 'lazyBranch'], ['xor', 'binary'], ['select', 'lazyBranch'], ['selectByKey', 'selectByKey'], ['formatText', 'formatText'], ['makeUiTransform', 'makeRecord']];
  for (const [type, kind] of cases) await t.test(type, () => {
    const f = exprFor(type, node => {
      if (type === 'makeUiTransform') { node.properties = { fields: 'x,opacity', x: 10, opacity: .5 }; node.pins = blueprintTransformPins(node); }
    });
    assert.equal(f.expression.kind, kind);
    if (f.expression.kind === 'selectByKey') assert.deepEqual(Object.keys(f.expression.cases), ['"A"', '"B"']);
    if (f.expression.kind === 'makeRecord') assert.deepEqual(Object.keys(f.expression.fields), ['x', 'opacity']);
  });
});

test('降糖：输入、输出、稳定变量ID和call/page/project/player作用域不混用', () => {
  const f = exprFor('getInput', (node, f) => { node.properties.inputId = 'stable_input'; f.graph.exposedInputs = [blueprintPin('stable_input', '输入', 'input', 'number', 4)]; });
  assert.equal(f.expression.kind, 'readArg'); if (f.expression.kind === 'readArg') assert.equal(f.expression.inputId, 'stable_input');
  for (const scope of ['call', 'page', 'project', 'player'] as const) {
    const f = exprFor('getVariable', (node, f) => {
      node.properties = { scope, variableId: 'stable_variable' };
      if (scope === 'call') f.graph.localVariables = [{ id: 'stable_variable', name: '局部', type: 'number', initial: 1 }];
      else if (scope === 'page') { f.graph.uiPageId = 'stable_page'; f.project.ui.pageVariables = { stable_page: [{ id: 'stable_variable', name: '页面', type: 'number', initial: 2 }] }; }
      else f.project.variables.push({ id: 'stable_variable', name: '作品', type: 'number', initial: 3, persistent: scope === 'player' });
    });
    assert.equal(f.expression.kind, 'readState'); if (f.expression.kind !== 'readState') continue;
    assert.equal(f.expression.scope, scope); assert.equal(f.expression.key, 'stable_variable');
    if (scope === 'page') assert.deepEqual(f.expression.pageExpr, { kind: 'const', value: 'stable_page', dataType: 'ui' });
  }
  const implicit = exprFor('getVariable', (node, f) => { node.properties.variableId = 'persistent_id'; f.project.variables.push({ id: 'persistent_id', name: '本机', type: 'number', initial: 3, persistent: true }); });
  assert.equal(implicit.expression.kind === 'readState' && implicit.expression.scope, 'player');
});

test('降糖：执行控制生成event跳转、branch、switch、sequence、真实loop、delay、callGraph与return', () => {
  const f = fixture(), target = createBlueprintGraph('function', '被调'); target.id = 'callee'; target.exposedInputs = [blueprintPin('count', '次数', 'input', 'number', 4)]; target.exposedOutputs = [blueprintPin('answer', '结果', 'output', 'number', 0)]; f.project.blueprints.push(target);
  const branch = blueprintNodeDefaults('branch'), sw = blueprintNodeDefaults('switchValue'), seq = blueprintNodeDefaults('sequence'), loop = blueprintNodeDefaults('forLoop'), delay = blueprintNodeDefaults('delay'), call = blueprintNodeDefaults('callFunction'), ret = blueprintNodeDefaults('return');
  call.properties.graphId = 'callee'; call.pins = callablePins(target); call.properties.arg_count = 5;
  [branch, sw, seq, loop, delay, call, ret].forEach((node, i) => node.id = `exec_${i}`); f.graph.nodes.push(branch, sw, seq, loop, delay, call, ret);
  link(f.graph, f.graph.nodes[0], 'exec', branch, 'exec_in'); link(f.graph, branch, 'true', seq, 'exec_in'); link(f.graph, seq, 'then_0', loop, 'exec_in'); link(f.graph, seq, 'then_1', sw, 'exec_in'); link(f.graph, loop, 'loop_body', call, 'exec_in'); link(f.graph, loop, 'completed', delay, 'exec_in'); link(f.graph, delay, 'exec_out', ret, 'exec_in');
  const ir = lowerBlueprintGraph(f.project, f.graph); assert.deepEqual(ir.diagnostics, []);
  const instructions = ir.blocks.flatMap(block => block.statements), kinds = new Set(instructions.map(s => s.kind));
  for (const kind of ['jump', 'branch', 'switch', 'pushSuccessors', 'evalToLocal', 'suspend', 'callGraph', 'return', 'fail']) assert.ok(kinds.has(kind as any));
  assert.ok(ir.blocks.some(block => block.id === `block:${loop.id}:increment`));
  const c = instructions.find(s => s.kind === 'callGraph'); assert.ok(c && c.kind === 'callGraph'); assert.deepEqual(c.args.count, { kind: 'const', value: 5, dataType: 'number', expectedType: 'number' }); assert.equal(c.resultSlots?.answer, `call:${call.id}:answer`);
  assert.ok(instructions.some(s => s.kind === 'branch' && s.truePinId === 'loop_body' && s.falsePinId === 'completed'));
});

test('降糖：全岛执行环路与数据环路拒绝，绝不产出半成品可执行IR', () => {
  const f = fixture(), a = blueprintNodeDefaults('delay'), b = blueprintNodeDefaults('delay'); f.graph.nodes.push(a, b);
  f.graph.links.push({ id: 'cycle_a', fromNodeId: a.id, fromPinId: 'exec_out', toNodeId: b.id, toPinId: 'exec_in' }, { id: 'cycle_b', fromNodeId: b.id, fromPinId: 'exec_out', toNodeId: a.id, toPinId: 'exec_in' });
  const cyclic = lowerBlueprintGraph(f.project, f.graph); assert.ok(cyclic.diagnostics.some(d => d.code === 'executionCycle')); assert.deepEqual(cyclic.blocks, []); assert.deepEqual(cyclic.entries, []);
  const data = fixture(), x = blueprintNodeDefaults('math'), y = blueprintNodeDefaults('math'); data.graph.nodes.push(x, y);
  data.graph.links.push({ id: 'data_a', fromNodeId: x.id, fromPinId: 'result', toNodeId: y.id, toPinId: 'a' }, { id: 'data_b', fromNodeId: y.id, fromPinId: 'result', toNodeId: x.id, toPinId: 'a' });
  const out = lowerBlueprintGraph(data.project, data.graph); assert.ok(out.diagnostics.some(d => d.code === 'dataCycle')); assert.deepEqual(out.blocks, []); assert.deepEqual(out.entries, []);
});

test('降糖：未知节点、缺失引脚、类型不匹配、悬空/歧义连接、非法作用域与接口均严格拒绝', () => {
  const mutations: ((f: ReturnType<typeof fixture>) => void)[] = [
    f => f.graph.nodes.push({ ...blueprintNodeDefaults('literal'), type: 'future' as any }),
    f => { const node = blueprintNodeDefaults('math'); node.pins = node.pins.filter(p => p.id !== 'a'); f.graph.nodes.push(node); },
    f => { const a = blueprintNodeDefaults('literal'), b = blueprintNodeDefaults('math'); f.graph.nodes.push(a, b); f.graph.links.push({ id: 'bad', fromNodeId: a.id, fromPinId: 'value', toNodeId: b.id, toPinId: 'a' }); },
    f => f.graph.links.push({ id: 'dangling', fromNodeId: 'missing', fromPinId: 'bad', toNodeId: 'event', toPinId: 'bad' }),
    f => { const n = blueprintNodeDefaults('getVariable'); n.properties = { scope: 'untrusted', variableId: 'same' }; f.graph.nodes.push(n); },
    f => f.graph.nodes.push(blueprintNodeDefaults('getInput')),
    f => f.graph.nodes.push(blueprintNodeDefaults('callFunction')),
    f => { const n = blueprintNodeDefaults('selectByKey'); n.properties.cases = '[broken'; f.graph.nodes.push(n); },
    f => { const n = blueprintNodeDefaults('round'); n.properties.mode = 'future'; f.graph.nodes.push(n); },
    f => { const n = blueprintNodeDefaults('literal'); (n.properties as any).value = Infinity; f.graph.nodes.push(n); },
  ];
  for (const mutate of mutations) { const f = fixture(); mutate(f); const ir = lowerBlueprintGraph(f.project, f.graph); assert.ok(ir.diagnostics.length); assert.deepEqual(ir.entries, []); assert.deepEqual(ir.blocks, []); assertFrozen(ir); }
});

test('降糖：只在 Godot 流程接通播放音效与保存演出，保留引脚来源与后继', () => {
  const project = createProject(), graph = blueprintFromPerformance(project, [
    { kind: 'sound', assetId: 'stinger' }, { kind: 'sound', assetId: 'ambience' },
    createVisualObject('text'), createAudioClip('voice', '片段', .5),
  ]);
  const [, first, second, visual, clip] = graph.nodes;
  second.properties.channel = 'ambient'; second.properties.loop = true;
  const volume = clip.pins.find(pin => pin.id === 'clip_volume')!; delete volume.defaultValue;
  const ir = lowerBlueprintGraph(project, graph, { profile: 'godot-flow' });
  assert.equal(ir.diagnostics.length, 0);
  const effects = ir.blocks.flatMap(block => block.statements).filter(stmt => stmt.kind === 'effect');
  assert.deepEqual(effects.map(effect => [effect.effectId, effect.capabilityScope]), [['playSound', 'sound'], ['playSound', 'ambient'], ['savedAction', undefined], ['savedAction', undefined]]);
  assert.deepEqual(effects.slice(0, 2).map(effect => effect.args.map(arg => arg.kind === 'const' ? arg.value : null)), [['stinger', false], ['ambience', true]]);
  const visualArgs = effects[2].args[1], clipArgs = effects[3].args[1];
  assert.ok(visualArgs.kind === 'makeRecord' && visualArgs.schemaId === 'savedActionOverrides' && Object.hasOwn(visualArgs.fields, 'object_text'));
  assert.ok(clipArgs.kind === 'makeRecord' && Object.hasOwn(clipArgs.fields, 'clip_assetId') && !Object.hasOwn(clipArgs.fields, 'clip_volume'));
  for (const [index, node] of [first, second, visual, clip].entries()) {
    const entry = ir.originMap.byInstruction[effects[index].originId!];
    assert.equal(entry.authoringNodeId, node.id); assert.equal(entry.enteredExecPinId, 'exec_in');
    assert.deepEqual(entry.traversedLinkIds, [graph.links[index].id]);
    const next = graph.nodes[index + 2];
    assert.deepEqual(ir.blocks.find(block => block.id === 'block:' + node.id)?.statements.at(-1), { kind: 'jump', target: next ? 'block:' + next.id : 'ir:end' });
  }
  for (const profile of [undefined, 'preview-flow', 'godot-component-transaction', 'preview-component-transaction'] as const) {
    const denied = lowerBlueprintGraph(project, graph, { profile });
    assert.equal(denied.diagnostics.filter(issue => issue.code === 'unsupportedNode').length, 4);
    assert.equal(denied.entries.length, 0); assert.equal(denied.blocks.length, 0);
  }
});

test('降糖：播放音效频道及保存演出 JSON／引脚契约异常时整图拒绝', () => {
  const project = createProject(), graph = blueprintFromPerformance(project, [{ kind: 'sound', assetId: 'cue' }, createVisualObject('text')]);
  const [, sound, saved] = graph.nodes;
  sound.properties.channel = 'music'; saved.properties.action = '{bad';
  saved.pins.push(blueprintPin('arg_text', '不是演出参数', 'input', 'string', 'test'), blueprintPin('object_result', '不是数据输出', 'output', 'string'));
  const rejected = lowerBlueprintGraph(project, graph, { profile: 'godot-flow' });
  assert.equal(rejected.diagnostics.filter(issue => issue.code === 'invalidConfiguration').length, 2);
  assert.equal(rejected.diagnostics.filter(issue => issue.code === 'pinContractMismatch').length, 2);
  assert.equal(rejected.entries.length, 0); assert.equal(rejected.blocks.length, 0);
});

test('降糖：同步事务Profile不允许隐式挂起；高级代码与无事件入口拒绝', () => {
  const f = fixture(); f.graph.nodes.push(blueprintNodeDefaults('delay'));
  assert.ok(lowerBlueprintGraph(f.project, f.graph, { profile: 'godot-component-transaction' }).diagnostics.some(d => d.code === 'unsupportedProfileNode'));
  const copy = structuredClone(f.graph); copy.nodes = []; assert.ok(lowerBlueprintGraph(f.project, copy).diagnostics.some(d => d.code === 'missingEntry'));
  assert.ok(lowerBlueprintGraph({}, { ...f.graph, native: { code: 'unsafe' } }).diagnostics.some(d => d.code === 'unsupportedGraph'));
});

test('降糖：语义哈希忽略仅节点坐标/折叠/comment，值/连线/接口/局部初值变化立即失效', () => {
  const f = fixture(), literal = blueprintNodeDefaults('literal'), note = blueprintNodeDefaults('comment'); literal.properties.value = 1; literal.pins[0].dataType = 'number'; f.graph.nodes.push(literal, note);
  const original = structuredClone(f.graph), hash = computeBlueprintSemanticHash(original), geometry = structuredClone(original);
  geometry.nodes[0].x += 100; geometry.nodes[0].y -= 200; geometry.nodes[0].collapsed = true; assert.equal(computeBlueprintSemanticHash(geometry), hash); assert.equal(blueprintGraphSemanticsEqual(geometry, original), true);
  geometry.nodes.find(n => n.type === 'comment')!.properties.text = '任意注释'; assert.equal(computeBlueprintSemanticHash(geometry), hash);
  // Deliberate protocol boundary: current overlay still includes comment nodes (coordinator-approved scope exception).
  assert.equal(blueprintGraphSemanticsEqual(geometry, original), false);
  const variants: AuthoringGraph[] = [
    { ...original, name: '语义名称' },
    { ...original, nodes: original.nodes.map(n => n.id === literal.id ? { ...n, properties: { ...n.properties, value: 2 } } : n) },
    { ...original, nodes: original.nodes.map(n => n.id === literal.id ? { ...n, properties: { ...n.properties, x: 42 } } : n) },
    { ...original, localVariables: [{ id: 'stable', initial: 1, type: 'number' }] },
    { ...original, exposedInputs: [blueprintPin('stable', '输入', 'input', 'number', 2)] },
    { ...original, links: [{ id: 'changed', fromNodeId: 'event', fromPinId: 'exec', toNodeId: 'other', toPinId: 'exec_in' }] },
  ];
  for (const variant of variants) assert.notEqual(computeBlueprintSemanticHash(variant), hash);
});

test('降糖：来源映射包括每个checkpoint进入引脚、真实exec连线与每个数据读取端点', () => {
  const f = exprFor('math'), out = f.graph.nodes.find(n => n.id === 'out')!, value = blueprintNodeDefaults('literal'); value.id = 'input'; value.properties.value = 9; value.pins[0].dataType = 'number'; f.graph.nodes.push(value); link(f.graph, value, 'value', f.node, 'a');
  const ir = lowerBlueprintGraph(f.project, f.graph); assert.deepEqual(ir.diagnostics, []);
  for (const block of ir.blocks) for (const stmt of block.statements) if (stmt.kind === 'checkpoint') {
    const origin = ir.originMap.byInstruction[stmt.originId]; assert.ok(origin); assert.equal(origin.authoringNodeId, block.id.slice(6));
    if (origin.authoringNodeId === out.id) { assert.equal(origin.enteredExecPinId, 'exec_in'); assert.equal(stmt.execPinId, 'exec_in'); assert.deepEqual(origin.traversedLinkIds, [f.graph.links[0].id]); }
  }
  assert.deepEqual(ir.originMap.byDataEdge['data:a'], [f.graph.links[2].id]);
  const s = ir.blocks.find(b => b.id === 'block:out')!.statements.find(s => s.kind === 'effect'); assert.ok(s && s.kind === 'effect'); const expression = s.args[1];
  assert.deepEqual(expression.dataOrigin, { sourceGraphId: f.graph.id, sourceNodeId: 'data', sourcePinId: 'result', nodeId: 'out', pinId: 'value' });
  assert.equal(expression.kind, 'binary'); if (expression.kind === 'binary') assert.deepEqual(expression.left.dataOrigin, { sourceGraphId: f.graph.id, sourceNodeId: 'input', sourcePinId: 'value', nodeId: 'data', pinId: 'a' });
});

test('降糖：冷启动先导入lowering/IR或先导入model均无ESM初始化循环', () => {
  const root = fileURLToPath(new URL('..', import.meta.url)), cli = resolve(root, 'node_modules/tsx/dist/cli.mjs');
  for (const modules of [['./src/core/blueprints/lowering.ts', './src/core/model.ts'], ['./src/core/model.ts', './src/core/blueprints/lowering.ts']]) {
    const code = `await import(${JSON.stringify(modules[0])}); await import(${JSON.stringify(modules[1])}); const m = await import('./src/core/blueprints/ir.ts'); if(typeof m.deepFreezeIr !== 'function') throw Error('missing');`;
    const result = spawnSync(process.execPath, [cli, '--eval', `(async()=>{${code}})()`], { cwd: root, encoding: 'utf8', timeout: 20000 }); assert.equal(result.status, 0, result.stderr || result.stdout);
  }
});
