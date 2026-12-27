import assert from 'node:assert/strict';
import test from 'node:test';
import {
  blueprintCatalog, blueprintInputValue, blueprintNodeDefaults, blueprintNodeSummary, blueprintPin, connectBlueprintPins,
  createBlueprintGraph, synchronizeBlueprintSignatures,
} from '../src/core/blueprint';
import { blueprintNodeAssetFilter } from '../src/core/blueprint-assets';
import { blueprintNodeCapabilities } from '../src/core/blueprint-capability-types';
import { blueprintCardSummary } from '../src/core/blueprint-card-summary';
import { blueprintNodePresentation, blueprintNumericPresentation } from '../src/core/blueprint-presentation';
import { validateBlueprints } from '../src/core/blueprint-validation';
import { lowerBlueprintGraph } from '../src/core/blueprints/lowering';
import { stageNodeTypes, type BlueprintStageType } from '../src/core/blueprints/stage-contracts';
import { flowScopeMusicTrack, flowStageScope, isFlowStageNode, stageTrackVisible } from '../src/core/blueprints/stage-flow-contracts';
import {
  stageAssetInput, stageNodeDefinition, stageNodeDefinitions, validateStageNodeDefinitions,
} from '../src/core/blueprints/stage-registry';
import { blueprintNodeSchema, createProject, type BlueprintNode } from '../src/core/model';

const expected: Record<BlueprintStageType, {
  name: string;
  properties: BlueprintNode['properties'];
  inputs: [string, string, 'asset' | 'number' | 'boolean', (number | boolean)?][];
}> = {
  showBackground: {
    name: '切换背景', properties: { transition: 'dissolve' },
    inputs: [['assetId', '背景素材', 'asset'], ['duration', '时长', 'number', .5], ['wait', '等待完成', 'boolean', true]],
  },
  playMusic: {
    name: '播放音乐', properties: { loop: true, fade: .3 },
    inputs: [['assetId', '音乐素材', 'asset'], ['loop', '循环播放', 'boolean', true], ['fade', '淡入秒数', 'number', .3]],
  },
  playSound: {
    name: '播放音效', properties: { channel: 'sound', loop: false },
    inputs: [['assetId', '音效素材', 'asset'], ['loop', '循环播放', 'boolean', false]],
  },
  stopMusic: { name: '停止音乐', properties: { fade: .3, channel: 'music' }, inputs: [['fade', '淡出秒数', 'number', .3]] },
  setMusicVolume: { name: '背景音乐音量', properties: {}, inputs: [['volume', '音量（0～1）', 'number', 1], ['fade', '渐变秒数', 'number', 0]] },
};

function fixture(type: BlueprintStageType, properties?: BlueprintNode['properties']) {
  const project = createProject('演出节点契约');
  project.assets = [
    { id: 'garden', name: '花园', kind: 'image', path: 'assets/garden.png' },
    { id: 'wind', name: '风声', kind: 'audio', path: 'assets/wind.ogg' },
  ];
  const graph = createBlueprintGraph('function', '演出节点测试'), node = blueprintNodeDefaults(type), next = blueprintNodeDefaults('return');
  if (properties) node.properties = properties;
  graph.nodes.push(node, next);
  project.blueprints = [graph];
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', node.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, node.id, 'exec_out', next.id, 'exec_in'), undefined);
  const lower = () => lowerBlueprintGraph(project, graph, { profile: 'godot-flow' });
  const errors = () => validateBlueprints(project).filter(issue => issue.nodeId === node.id && issue.severity === 'error').map(issue => issue.message);
  const summary = () => blueprintCardSummary(project, graph, node);
  const effect = () => {
    const program = lower();
    assert.deepEqual(program.diagnostics, []);
    assert.equal(program.irVersion, 1);
    const block = program.blocks.find(item => item.id === `block:${node.id}`);
    assert.ok(block);
    assert.deepEqual(block.statements.map(statement => statement.kind), ['checkpoint', 'effect', 'jump']);
    assert.deepEqual(block.statements.at(-1), { kind: 'jump', target: `block:${next.id}` });
    const statement = block.statements[1];
    assert.ok(statement.kind === 'effect');
    assert.equal(statement.effectId, type);
    assert.deepEqual(program.originMap.byInstruction[statement.originId!], {
      authoringNodeId: node.id, authoringNodeType: type, enteredExecPinId: 'exec_in', traversedLinkIds: [graph.links[0].id],
    });
    return statement;
  };
  return { project, graph, node, lower, errors, summary, effect };
}

function assertFrozen(value: unknown) {
  if (!value || typeof value !== 'object') return;
  assert.ok(Object.isFrozen(value));
  for (const child of Object.values(value)) assertFrozen(child);
}

test('演出声明生成原始图格式、目录与可独立编辑的节点', () => {
  assertFrozen(stageNodeDefinitions);
  assertFrozen(stageNodeTypes);
  assert.deepEqual(stageNodeDefinitions.map(item => item.storedType), Object.keys(expected));
  assert.deepEqual(Object.values(stageNodeTypes).flat(), Object.keys(expected));
  for (const definition of stageNodeDefinitions) {
    const type = definition.storedType, contract = expected[type];
    const first = blueprintNodeDefaults(type), second = blueprintNodeDefaults(type);
    assert.equal(stageNodeDefinition(type), definition);
    assert.equal(definition.id, `core.stage.${type}`);
    assert.equal(definition.contractVersion, 1);
    assert.equal(first.name, contract.name);
    assert.equal(blueprintCatalog[type], definition.display);
    assert.equal(definition.display.category, '常用演出');
    assert.deepEqual(first.properties, contract.properties);
    assert.deepEqual(first.pins, [
      blueprintPin('exec_in', '执行', 'input'),
      ...contract.inputs.map(([id, name, dataType, defaultValue]) => blueprintPin(id, name, 'input', dataType, defaultValue)),
      blueprintPin('exec_out', '完成', 'output'),
    ]);
    assert.deepEqual(blueprintNodeSchema.parse(first), first);
    assert.deepEqual(blueprintNodePresentation(first), { family: 'action', compact: false });
    assert.deepEqual(blueprintNodeCapabilities(first), type === 'showBackground' ? ['stage'] : []);
    assert.equal(definition.wait.kind, type === 'showBackground' ? 'transition' : 'none');
    assert.notEqual(first.properties, definition.propertyDefaults);
    assert.notEqual(first.pins, definition.pins);
    first.pins[1].name = '独立修改'; Object.assign(first.properties, { test: 42 });
    assert.deepEqual(second.pins, definition.pins);
    assert.deepEqual(second.properties, definition.propertyDefaults);
  }
});

test('演出注册表拒绝缺失、重复、篡改和访问器，校验不安装或冻结外部数据', () => {
  const copy = structuredClone(stageNodeDefinitions);
  validateStageNodeDefinitions(copy);
  assert.ok(!Object.isFrozen(copy[0]));
  assert.throws(() => validateStageNodeDefinitions(copy.slice(1)), /缺少.*showBackground/);
  assert.throws(() => validateStageNodeDefinitions([...copy, copy[0]]), /重复.*showBackground/);
  for (const type of ['unknown', '__proto__', 'toString', 'constructor', 'prototype']) {
    assert.equal(stageNodeDefinition(type), undefined);
    assert.throws(() => validateStageNodeDefinitions([{ ...copy[0], storedType: type }, ...copy.slice(1)]), /未知/);
  }
  let reads = 0;
  const accessor = Object.defineProperty({}, 'kind', { get() { reads++; return 'transition'; } });
  for (const patch of [
    { id: 'core.stage.playSound' }, { contractVersion: 2 }, { flow: 'sound' }, { wait: accessor }, { pins: copy[0].pins.slice(1) },
    { inputs: [...copy[0].inputs].reverse() }, { propertyDefaults: { transition: 'fade' } }, { contextCapabilities: [] },
    { route: { ...copy[0].route, invalid: () => '不可执行' } },
  ]) {
    assert.throws(() => validateStageNodeDefinitions([{ ...copy[0], ...patch }, ...copy.slice(1)]), /契约不匹配/);
  }
  assert.equal(reads, 0);
  assert.deepEqual(copy, stageNodeDefinitions);
});

test('素材选择、通道、轨号、单位和卡片沿用原来的显示与错误提示', () => {
  for (const [type, kind, category] of [['showBackground', 'image', 'scene'], ['playMusic', 'audio', 'bgm'], ['playSound', 'audio', 'sound']] as const) {
    const { node, project, graph, errors } = fixture(type);
    const media = stageAssetInput(type, 'assetId');
    assert.ok(media);
    assert.deepEqual({ kind: media.resource.kind, category: media.resource.category }, { kind, category });
    assert.deepEqual(blueprintNodeAssetFilter(node, 'assetId', project), { kind, category });
    assert.match(errors().join(' '), /请选择/);
    node.properties.assetId = kind === 'image' ? 'wind' : 'garden';
    assert.match(errors().join(' '), kind === 'image' ? /图片素材/ : /音频素材/);
    node.properties.assetId = kind === 'image' ? 'garden' : 'wind';
    assert.deepEqual(errors(), []);
    assert.equal(blueprintNodeSummary(project, graph, node), kind === 'image' ? '花园' : '风声');
  }
  const background = fixture('showBackground', { assetId: 'garden', transition: 'fade' });
  assert.equal(background.summary(), '花园 · 先淡出再淡入');
  const transition = stageNodeDefinition('showBackground')!.route;
  assert.ok(transition.kind === 'transition');
  assert.deepEqual(Object.keys(transition.select.options), ['none', 'dissolve', 'fade']);
  background.node.properties.transition = 'move';
  assert.equal(background.summary(), '花园 · 移动');
  assert.deepEqual(background.errors(), []);
  assert.equal(fixture('playMusic', { assetId: 'wind', track: 3 }).summary(), '风声 · 背景音乐轨 3');
  assert.equal(fixture('playSound', { assetId: 'wind', channel: 'ambient' }).summary(), '风声 · 环境音通道');
  const stop = fixture('stopMusic'), route = stageNodeDefinition('stopMusic')!.route;
  assert.equal(stop.summary(), '背景音乐轨 1');
  assert.equal(stageTrackVisible(route, stop.node.properties), true);
  stop.node.properties.channel = 'sound';
  assert.equal(stageTrackVisible(route, stop.node.properties), false);
  assert.equal(stop.summary(), '音效通道');
  stop.node.properties.channel = 'missing';
  assert.equal(stop.summary(), '停止通道无效');
  const volume = fixture('setMusicVolume');
  assert.equal(volume.summary(), '背景音乐轨 1 · 1 · 0');
  assert.deepEqual(blueprintNumericPresentation(volume.node, 'volume'), { min: 0, max: 1, step: .05 });
  for (const type of ['playMusic', 'stopMusic', 'setMusicVolume'] as const) {
    assert.deepEqual(blueprintNumericPresentation(blueprintNodeDefaults(type), 'fade'), { min: 0, step: .1, unit: '秒' });
  }
});

test('IR v1 使用契约参数顺序，保留新建初值、属性缺省、显式零和关闭等待的差异', () => {
  const cases: [BlueprintStageType, BlueprintNode['properties'], string, (string | number | boolean)[]][] = [
    ['showBackground', { assetId: 'garden' }, 'none', ['garden', .5, true]],
    ['showBackground', { assetId: 'garden', transition: 'dissolve' }, 'dissolve', ['garden', .5, true]],
    ['showBackground', { assetId: 'garden', transition: 'fade' }, 'fade', ['garden', 1, true]],
    ['showBackground', { assetId: 'garden', transition: 'fade', duration: 0, wait: false }, 'fade', ['garden', 0, false]],
    ['showBackground', { assetId: 'garden', transition: 'move', duration: 2 }, 'move', ['garden', 2, true]],
    ['playMusic', { assetId: '' }, 'music', ['', true, .3]],
    ['playMusic', { assetId: 'wind', track: 4, loop: false, fade: 0 }, 'music:4', ['wind', false, 0]],
    ['playSound', { assetId: '' }, 'sound', ['', false]],
    ['playSound', { assetId: 'wind', channel: 'ambient', loop: true }, 'ambient', ['wind', true]],
    ['stopMusic', {}, 'music', [.3]],
    ['stopMusic', { channel: 'sound', fade: 0 }, 'sound', [0]],
    ['stopMusic', { channel: 'ambient', track: 2 }, 'ambient', [.3]],
    ['stopMusic', { track: 5 }, 'music:5', [.3]],
  ];
  for (const [type, properties, scope, args] of cases) {
    const { node, graph, effect } = fixture(type, properties);
    node.pins.reverse();
    const before = structuredClone(graph), statement = effect();
    assert.equal(statement.capabilityScope, scope);
    assert.deepEqual(statement.args.map(arg => arg.kind === 'const' ? arg.value : undefined), args);
    assert.deepEqual(stageNodeDefinition(type)!.inputs.map(input => blueprintInputValue(node, input.id)), args);
    assert.deepEqual(graph, before);
  }
  const fresh = fixture('showBackground');
  fresh.node.properties.assetId = 'garden';
  assert.equal(fresh.effect().capabilityScope, 'dissolve');
  fresh.node.properties.transition = 'fade';
  fresh.node.pins = fresh.node.pins.filter(pin => pin.id !== 'duration');
  synchronizeBlueprintSignatures(fresh.project);
  assert.equal(fresh.node.pins.find(pin => pin.id === 'duration')?.defaultValue, 1);
  assert.equal(fresh.node.properties.duration, undefined);
  fresh.node.properties.transition = 'dissolve';
  assert.equal(blueprintInputValue(fresh.node, 'duration'), .5);
});

test('接线优先，动态输入不借用占位值，确定的负时长在作者校验提示', () => {
  const { node, graph, effect, errors, lower, summary } = fixture('showBackground', { transition: 'fade', assetId: 'wind', wait: 1, duration: -1 });
  for (const [id, type, fallback] of [['assetId', 'asset', 'wind'], ['duration', 'number', 0], ['wait', 'boolean', false]] as const) {
    const source = blueprintNodeDefaults('getInput');
    const inputId = `arg_${id.toLowerCase()}`;
    graph.exposedInputs.push(blueprintPin(inputId, inputId, 'input', type, fallback));
    source.properties.inputId = inputId;
    source.pins[0].dataType = type;
    graph.nodes.push(source);
    assert.equal(connectBlueprintPins(graph, source.id, 'value', node.id, id), undefined);
  }
  assert.deepEqual(errors(), []);
  assert.match(summary()!, /来自/);
  const statement = effect();
  assert.deepEqual(statement.args.map(arg => [arg.kind, arg.expectedType, arg.dataOrigin?.pinId]), [
    ['readArg', 'asset', 'assetId'], ['readArg', 'number', 'duration'], ['readArg', 'boolean', 'wait'],
  ]);
  const wire = graph.links.find(link => link.toPinId === 'duration')!;
  assert.deepEqual(lower().originMap.byDataEdge[`${node.id}:duration`], [wire.id]);
  const source = graph.nodes.find(item => item.id === wire.fromNodeId)!;
  source.type = 'literal'; source.properties = { value: -1 };
  assert.match(errors().join(' '), /非负秒数/);
  source.properties.value = 0;
  assert.deepEqual(errors(), []);
});

test('Godot 流程校验全部舞台动作和轨道音量的引脚契约，其他执行环境保持拒绝', () => {
  for (const { storedType } of stageNodeDefinitions) {
    const { project, graph, node, lower, errors } = fixture(storedType);
    assert.equal(isFlowStageNode(storedType), ['showBackground', 'playMusic', 'stopMusic'].includes(storedType));
    const media = stageAssetInput(storedType);
    if (media) node.properties[media.id] = media.resource.kind === 'image' ? 'garden' : 'wind';
    for (const profile of [undefined, 'preview-flow', 'preview-component-transaction', 'godot-component-transaction'] as const) {
      const program = lowerBlueprintGraph(project, graph, { profile });
      assert.ok(program.diagnostics.some(issue => issue.code === 'unsupportedNode' && issue.nodeId === node.id));
      assert.deepEqual(program.entries, []);
      assert.deepEqual(program.blocks, []);
    }
    assert.deepEqual(lower().diagnostics, []);
    const original = structuredClone(node.pins);
    for (const pin of original) {
      node.pins = original.filter(item => item.id !== pin.id);
      assert.ok(lower().diagnostics.some(issue => issue.code === 'missingPin' && issue.pinId === pin.id));
      assert.match(errors().join(' '), /缺少声明引脚/);
      node.pins = original.map(item => item.id === pin.id ? { ...item, dataType: 'string' } : item);
      assert.ok(lower().diagnostics.some(issue => issue.code === 'pinContractMismatch' && issue.pinId === pin.id));
      assert.match(errors().join(' '), /方向或类型/);
    }
    node.pins = [...original, { ...original[0] }];
    assert.ok(lower().diagnostics.some(issue => issue.code === 'duplicatePin'));
    node.pins = [...original, blueprintPin('extra', '多余参数', 'input', 'number', 0)];
    const rejected = lower();
    assert.ok(rejected.diagnostics.some(issue => issue.code === 'pinContractMismatch' && issue.pinId === 'extra'));
    assert.deepEqual(rejected.entries, []);
    assert.deepEqual(rejected.blocks, []);
    assert.match(errors().join(' '), /未声明/);
  }
});

test('静态配置无效时作者和 IR 都拒绝，非音乐频道也不能掩盖非法轨号', () => {
  const cases: [BlueprintStageType, BlueprintNode['properties']][] = [
    ['showBackground', { assetId: 'garden', transition: 'constructor' }],
    ['playMusic', { assetId: 'wind', channel: 'sound' }],
    ['playSound', { assetId: 'wind', channel: 'music' }],
    ['stopMusic', { channel: 'voice' }],
  ];
  for (const track of [0, -1, .5, '3', false, Number.MAX_SAFE_INTEGER + 1]) {
    cases.push(['playMusic', { assetId: 'wind', track }], ['stopMusic', { channel: 'ambient', track }]);
  }
  for (const [type, properties] of cases) {
    const { errors, lower } = fixture(type, properties);
    assert.match(errors().join(' '), /轨道|通道|频道|出现或离开/);
    const program = lower();
    assert.ok(program.diagnostics.some(issue => issue.code === 'invalidConfiguration'));
    assert.deepEqual(program.blocks, []);
  }
  assert.deepEqual(flowStageScope('playMusic', { track: 1 }), { ok: true, value: 'music' });
  assert.deepEqual(flowStageScope('stopMusic', { track: 8 }), { ok: true, value: 'music:8' });
  assert.equal(flowScopeMusicTrack('music'), 1);
  assert.equal(flowScopeMusicTrack('music:8'), 8);
  for (const value of ['sound', 'music:1', 'music:01', 'music:0', 'music:0x2', 'music:2.0', 'music:9007199254740992']) assert.equal(flowScopeMusicTrack(value), undefined);
});

test('作者输入拒绝负时长、越界音量、伪开关以及未指定的素材', () => {
  const cases: [BlueprintStageType, BlueprintNode['properties'], RegExp][] = [
    ['showBackground', { assetId: 'garden', duration: -.5 }, /非负秒数/],
    ['showBackground', { assetId: 'garden', wait: 'false' }, /等待完成/],
    ['playMusic', { assetId: 'wind', fade: '0' }, /淡入淡出秒数/],
    ['playSound', { assetId: '', loop: 0 }, /循环播放/],
    ['stopMusic', { fade: -1 }, /淡入淡出秒数/],
    ['setMusicVolume', { volume: 1.01 }, /背景音乐音量/],
    ['setMusicVolume', { track: 0 }, /轨道/],
  ];
  for (const [type, properties, message] of cases) assert.match(fixture(type, properties).errors().join(' '), message);
  for (const type of ['playMusic', 'playSound', 'showBackground'] as const) {
    const { errors, lower } = fixture(type);
    assert.match(errors().join(' '), /请选择/);
    assert.ok(lower().diagnostics.some(issue => issue.code === 'missingInput' && issue.pinId === 'assetId'));
  }
});
