import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import type { LoweredBlueprintGraph } from '../src/core/blueprints/ir';
import { addGameRuntimeUiObject } from '../src/core/game-runtime-ui';
import { createProject, projectSchema, type BlueprintGraph, type BlueprintNode, type UiComponent } from '../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../src/core/project-format';
import { addUiAnimationTrack, createUiAnimationClip } from '../src/core/ui-animation-clips';
import { addUiAudioSource } from '../src/core/ui-audio-source';
import { withUiControllerPageInput } from '../src/core/ui-controller-page-ports';
import { createUiEventGraph, ensureUiClickEvent, uiPageComponents } from '../src/core/ui-logic';
import { addUiObjectComponent, insertUiObject, uiObjectMembers } from '../src/core/ui-objects';
import { compileGodotStory } from '../src/runtime/godot-story';
import { godotAnimationWaits, godotUiAnimation, isGodotAnimationNode } from '../src/runtime/godot-ui-animations';
import { godotUiEvents } from '../src/runtime/godot-ui-events';

const pageId = 'ui:say';

function add(graph: BlueprintGraph, type: BlueprintNode['type'], properties: BlueprintNode['properties'] = {}) {
  const node = blueprintNodeDefaults(type, graph.nodes.length);
  Object.assign(node.properties, properties);
  graph.nodes.push(node);
  return node;
}

function connect(graph: BlueprintGraph, source: BlueprintNode, pin: string, target: BlueprintNode, input = 'exec_in') {
  const problem = connectBlueprintPins(graph, source.id, pin, target.id, input);
  assert.equal(problem, undefined);
}

function fixture() {
  const project = createProject('进站广播');
  project.ui.pages = { say: { layout: 'custom' } };
  insertUiObject(project, pageId, 'text', { text: '', binding: 'dialogue', x: .1, y: .7, width: .8, height: .2 });
  const root = insertUiObject(project, pageId, 'text', { text: '列车即将进站', x: .2, y: .15, width: .5, height: .1, style: { opacity: .8 } });
  const [member] = uiObjectMembers(project.ui.components, root.id);
  const clip = createUiAnimationClip(project, pageId);
  clip.duration = 3;
  const movement = addUiAnimationTrack(clip, root, 'x');
  movement.keys = [{ id: 'arrival', time: 2, value: .45, easing: 'easeout' }, { id: 'departure', time: .5, value: .3, easing: 'step' }];
  const fade = addUiAnimationTrack(clip, member, 'opacity');
  fade.keys[1].value = .1;
  const graph = createUiEventGraph(project, pageId, '站台提示');
  const compile = (node: BlueprintNode, target?: UiComponent, included?: ReadonlySet<string>) =>
    godotUiAnimation(project, graph, node, uiPageComponents(project, pageId), target, included);
  return { project, root, member, clip, movement, fade, graph, compile };
}

function writes(program: LoweredBlueprintGraph) {
  return program.blocks.flatMap(block => block.statements).flatMap(statement => {
    if (statement.kind !== 'effect' || statement.effectId !== 'writeUiProperties') return [];
    const record = statement.args[1];
    assert.ok(record.kind === 'makeRecord');
    return [record.fields];
  });
}

test('页面显示末端的命名动画编译为多轨指令，保留首帧前的空白、尾段和设计值', () => {
  const { project, graph, clip, root, member } = fixture();
  const play = add(graph, 'playUiAnimation', { animationId: clip.id, playMode: 'pingpong', loops: 2, speed: 1.5, fromCurrent: true });
  connect(graph, graph.nodes[0], 'exec', play);
  requireProjectFormat(project, pageAndBindingFormat(project));
  const parsed = projectSchema.parse(project);
  const before = structuredClone(parsed);
  const { book, diagnostics, warnings } = compileGodotStory(parsed, {}, 'ui-animations');
  assert.deepEqual([...diagnostics, ...warnings], []);
  const page = book.ui.dialogue!;
  assert.equal(page.onShow?.length, 1);
  const key = 'playUiAnimation:' + clip.id + ':pingpong';
  assert.deepEqual(page.animationControls, { [key]: {
    operation: 'playUiAnimation', animationId: clip.id, mode: 'pingpong', duration: 3,
    tracks: [
      { key: 'x:' + root.id, keys: [{ time: .5, value: .3, easing: 'step' }, { time: 2, value: .45, easing: 'easeout' }] },
      { key: 'opacity:' + member.id, keys: [{ time: 0, value: .8, easing: 'linear' }, { time: 3, value: .1, easing: 'linear' }] },
    ],
  } });
  assert.equal(page.pageProperties?.['x:' + root.id].initial, .2);
  assert.equal(page.pageProperties?.['opacity:' + member.id].initial, .8);
  const position = page.layout?.nodes.find(item => item.id === pageId + '/' + root.id)?.bindings?.x;
  assert.ok(position && 'base' in position);
  assert.deepEqual(position.override, { pageId, key: 'x:' + root.id });
  const [fields] = writes(book.uiEvents!.entries[page.onShow![0]]);
  assert.deepEqual(Object.keys(fields), [key, 'speed', 'fromCurrent', 'wait']);
  assert.deepEqual(Object.values(fields).map(field => field.kind === 'const' && field.value), [2, 1.5, true, true]);
  assert.deepEqual(parsed, before);
});

test('五种操作保留动态输入和对象接线，点击可等待无限循环，停止操作共用原播放属性', () => {
  const { project, graph, root, member, clip } = fixture();
  const button = insertUiObject(project, pageId, 'button', { text: '播放', action: 'history' });
  const [trigger] = uiObjectMembers(project.ui.components, button.id);
  const click = ensureUiClickEvent(project, graph, trigger.id, pageId);
  project.variables.push({ id: 'amount', name: '播放数值', type: 'number', initial: 1, persistent: false },
    { id: 'toggle', name: '播放选项', type: 'boolean', initial: true, persistent: false });
  const amount = add(graph, 'getVariable', { variableId: 'amount' });
  const toggle = add(graph, 'getVariable', { variableId: 'toggle' });
  const owner = add(graph, 'getUiObject', { pageId, objectId: root.id });
  const child = add(graph, 'getUiObjectComponent', { pageId, memberId: member.id, memberKind: member.kind });
  const play = add(graph, 'playUiAnimation', { animationId: clip.id, loops: 0, speed: -1 });
  const stop = add(graph, 'stopUiAnimationPlayback', { animationId: clip.id });
  const preset = add(graph, 'playUiAnimationPreset', { componentId: 'stale', presetId: 'builtin_slide_up', duration: -2 });
  const animate = add(graph, 'animateUiProperty', { componentId: 'stale', property: 'opacity', easing: 'step', value: 2, wait: false });
  const finish = add(graph, 'stopUiAnimation', { componentId: member.id });
  synchronizeBlueprintSignatures(project);
  connect(graph, owner, 'object', child, 'object');
  connect(graph, owner, 'object', preset, 'componentId');
  connect(graph, child, 'component', animate, 'componentId');
  let previous = click;
  for (const node of [play, stop, preset, animate, finish]) {
    assert.ok(isGodotAnimationNode(node));
    connect(graph, previous, previous === click ? 'exec' : 'exec_out', node);
    previous = node;
    for (const pin of node.pins) {
      if (pin.dataType === 'boolean' && !(node === play && pin.id === 'wait')) connect(graph, toggle, 'value', node, pin.id);
      if (pin.dataType === 'number' && pin.id !== 'loops') connect(graph, amount, 'value', node, pin.id);
    }
  }
  assert.equal(isGodotAnimationNode(owner), false);
  assert.equal(godotAnimationWaits(graph), true);
  const events = godotUiEvents(project);
  const [entry] = events.bind(pageId, [{ graphId: graph.id, nodeId: click.id }], 'click');
  const commands = writes(events.data()!.entries[entry]);
  const { animationControls, pageProperties } = events.properties(pageId).fields();
  assert.ok(animationControls);
  assert.equal(Object.keys(animationControls).length, 5);
  assert.deepEqual(commands.map(fields => animationControls[Object.keys(fields)[0]].operation),
    ['playUiAnimation', 'stopUiAnimationPlayback', 'playUiAnimationPreset', 'animateUiProperty', 'stopUiAnimation']);
  const [playKey, stopKey, presetKey, animateKey, finishKey] = commands.map(fields => Object.keys(fields)[0]);
  assert.deepEqual(animationControls[stopKey], { operation: 'stopUiAnimationPlayback', animationId: clip.id });
  assert.equal(animationControls[presetKey].componentId, root.id);
  assert.deepEqual(animationControls[animateKey], { operation: 'animateUiProperty', componentId: member.id, property: 'opacity', easing: 'step' });
  assert.deepEqual(animationControls[finishKey], { operation: 'stopUiAnimation', componentId: member.id, property: 'all' });
  assert.deepEqual(Object.keys(pageProperties!).sort(), ['x:' + root.id, 'y:' + root.id, 'opacity:' + root.id, 'opacity:' + member.id].sort());
  const loops = commands[0][playKey];
  assert.ok(loops.kind === 'const' && loops.value === 0);
  assert.deepEqual(commands.map(fields => Object.values(fields).map(value => value.dataOrigin?.pinId)), [
    [undefined, 'speed', 'fromCurrent', undefined], ['finish'], ['duration', 'speed', 'wait'], ['value', 'duration', 'wait'], ['finish'],
  ]);
  for (const command of commands) for (const field of Object.values(command)) {
    if (!field.dataOrigin) continue;
    assert.ok(field.kind === 'readState');
    assert.equal(field.key, field.expectedType === 'number' ? 'amount' : 'toggle');
  }
  play.properties.loops = -1;
  connect(graph, amount, 'value', play, 'loops');
  const dynamic = godotUiEvents(project);
  const [replay] = dynamic.bind(pageId, [{ graphId: graph.id, nodeId: click.id }], 'click');
  const count = writes(dynamic.data()!.entries[replay])[0][playKey];
  assert.ok(count.kind === 'readState' && count.key === 'amount' && count.dataOrigin?.pinId === 'loops');
  owner.properties.pageId = 'ui:main';
  assert.throws(() => godotUiEvents(project).bind(pageId, [{ graphId: graph.id, nodeId: click.id }], 'click'), /本页/);
});

test('预设保留相对值、原始秒数和 -1 时长；不同预设、方向、属性和缓动有独立控制键', () => {
  const { project, graph, root, member, clip, compile } = fixture();
  root.layout = { version: 1, scaleX: -2 };
  project.ui.animationPresets = [{ id: 'arrival', name: '靠站', duration: 2, tracks: [
    { property: 'x', keys: [{ time: .75, value: -.1, easing: 'easein' }] },
    { property: 'scaleX', keys: [{ time: 0, value: .5, easing: 'linear' }, { time: 1, value: 1, easing: 'step' }] },
  ] }];
  const preset = add(graph, 'playUiAnimationPreset', { componentId: root.id, presetId: 'arrival', speed: 2 });
  const compiled = compile(preset, root);
  assert.equal(compiled.control.duration, 2);
  assert.deepEqual(compiled.control.tracks, [
    { key: 'x:' + root.id, keys: [{ time: .75, value: -.1, easing: 'easein' }] },
    { key: 'scaleX:' + root.id, keys: [{ time: 0, value: .5, easing: 'linear' }, { time: 1, value: 1, easing: 'step' }] },
  ]);
  assert.deepEqual(compiled.slot.rows[0], { pinId: 'duration', type: 'number', initial: -1, key: compiled.key });
  Object.assign(preset.properties, { duration: .35, speed: .5, wait: false });
  assert.deepEqual(compile(preset, root), compiled);
  preset.properties.presetId = 'builtin_fade_in';
  const keys = [compiled.key, compile(preset, root).key];
  preset.properties.componentId = member.id;
  keys.push(compile(preset, member).key);
  for (const playMode of ['forward', 'reverse', 'pingpong']) keys.push(compile(add(graph, 'playUiAnimation', { animationId: clip.id, playMode })).key);
  for (const easing of ['ease', 'step']) keys.push(compile(add(graph, 'animateUiProperty', { componentId: root.id, property: 'x', easing }), root).key);
  for (const property of ['x', 'all']) keys.push(compile(add(graph, 'stopUiAnimation', { componentId: root.id, property }), root).key);
  assert.equal(new Set(keys).size, keys.length);
});

test('显示事件允许末端播放，显式后继、动态等待和序列或循环内的隐式后继受同步限制', () => {
  const { project, graph, root } = fixture();
  const preset = add(graph, 'playUiAnimationPreset', { componentId: root.id });
  const after = add(graph, 'stopUiAnimation', { componentId: root.id });
  const bind = () => godotUiEvents(project).bind(pageId, [{ graphId: graph.id }]);
  connect(graph, graph.nodes[0], 'exec', preset);
  assert.equal(godotAnimationWaits(graph), false);
  assert.deepEqual(bind(), [0]);
  connect(graph, preset, 'exec_out', after);
  assert.throws(bind, /立即完成/);
  preset.properties.wait = false;
  assert.deepEqual(bind(), [0]);
  project.variables.push({ id: 'hold', name: '等待', type: 'boolean', initial: false, persistent: false });
  const hold = add(graph, 'getVariable', { variableId: 'hold' });
  synchronizeBlueprintSignatures(project);
  connect(graph, hold, 'value', preset, 'wait');
  assert.throws(bind, /立即完成/);
  preset.properties.duration = 0;
  assert.deepEqual(bind(), [0]);
  preset.properties.duration = -1;
  graph.links = graph.links.filter(link => link.fromNodeId !== preset.id);
  const sequence = add(graph, 'sequence');
  const branch = add(graph, 'branch');
  connect(graph, graph.nodes[0], 'exec', sequence);
  connect(graph, sequence, 'then_0', branch);
  connect(graph, branch, 'true', preset);
  connect(graph, sequence, 'then_1', after);
  assert.throws(bind, /立即完成/);
  const loop = add(graph, 'forLoop');
  connect(graph, graph.nodes[0], 'exec', loop);
  connect(graph, loop, 'loop_body', preset);
  assert.throws(bind, /立即完成/);
});

test('属性动画按实际接线判定等待，动态时长覆盖残留零值，常量开关与目标值可静态判定', () => {
  const { project, graph, member, compile } = fixture();
  project.variables.push({ id: 'seconds', name: '过渡秒数', type: 'number', initial: 0, persistent: false });
  const seconds = add(graph, 'getVariable', { variableId: 'seconds' });
  const hold = add(graph, 'literal', { value: false });
  hold.pins[0].dataType = 'boolean';
  const value = add(graph, 'literal', { value: .5 });
  value.pins[0].dataType = 'number';
  const animate = add(graph, 'animateUiProperty', { componentId: member.id, duration: 0 });
  const stop = add(graph, 'stopUiAnimation', { componentId: member.id, property: 'opacity', finish: true });
  synchronizeBlueprintSignatures(project);
  connect(graph, graph.nodes[0], 'exec', animate);
  connect(graph, animate, 'exec_out', stop);
  connect(graph, value, 'value', animate, 'value');
  assert.equal(godotAnimationWaits(graph), false);
  connect(graph, seconds, 'value', animate, 'duration');
  assert.equal(godotAnimationWaits(graph), true);
  connect(graph, hold, 'value', animate, 'wait');
  assert.equal(godotAnimationWaits(graph), false);
  const events = godotUiEvents(project);
  const [entry] = events.bind(pageId, [{ graphId: graph.id }]);
  const [start, finish] = writes(events.data()!.entries[entry]);
  assert.equal(start.duration.kind, 'readState');
  assert.ok(start.wait.kind === 'const' && start.wait.value === false);
  const stopped = compile(stop, member);
  assert.equal(stopped.control.property, 'opacity');
  assert.deepEqual(stopped.properties, []);
  const finishValue = finish[stopped.key];
  assert.ok(finishValue.kind === 'const' && finishValue.value === true);
  hold.properties.value = true;
  assert.equal(godotAnimationWaits(graph), true);
  value.properties.value = 1.1;
  assert.throws(() => compile(animate, member), /范围/);
});

test('空片段与零时长片段即使无限循环也无需等待，零时长关键帧仍须下发', () => {
  const { project, graph, clip, movement, compile } = fixture();
  const play = add(graph, 'playUiAnimation', { animationId: clip.id, loops: 0 });
  const bind = () => godotUiEvents(project).bind(pageId, [{ graphId: graph.id }]);
  connect(graph, graph.nodes[0], 'exec', play);
  connect(graph, play, 'exec_out', add(graph, 'stopUiAnimationPlayback', { animationId: clip.id }));
  assert.equal(godotAnimationWaits(graph, project), true);
  assert.throws(bind, /立即完成/);
  clip.tracks = [];
  assert.equal(godotAnimationWaits(graph, project), false);
  assert.deepEqual(bind(), [0]);
  assert.deepEqual(compile(play).properties, []);
  assert.deepEqual(compile(play).control.tracks, []);
  clip.duration = 0;
  movement.keys = [{ id: 'instant', time: 0, value: .9, easing: 'step' }];
  clip.tracks = [movement];
  assert.equal(godotAnimationWaits(graph, project), false);
  assert.deepEqual(bind(), [0]);
  const { control } = compile(play);
  assert.equal(control.duration, 0);
  assert.deepEqual(control.tracks?.[0].keys, [{ time: 0, value: .9, easing: 'step' }]);
  movement.keys = [];
  assert.throws(() => compile(play), /关键帧/);
});

test('零时长作者预设以覆盖时长决定是否等待后继，不改变原始轨道时长', () => {
  const { project, graph, root, compile } = fixture();
  project.ui.animationPresets = [{ id: 'instant', name: '瞬间切换', duration: 0, tracks: [
    { property: 'opacity', keys: [{ time: 0, value: .5, easing: 'step' }] },
  ] }];
  const preset = add(graph, 'playUiAnimationPreset', { presetId: 'instant', componentId: root.id });
  connect(graph, graph.nodes[0], 'exec', preset);
  connect(graph, preset, 'exec_out', add(graph, 'stopUiAnimation', { componentId: root.id }));
  assert.equal(godotAnimationWaits(graph, project), false);
  preset.properties.duration = .5;
  assert.equal(godotAnimationWaits(graph, project), true);
  assert.equal(compile(preset, root).control.duration, 0);
});

test('常驻画布可以播放本页预设，跨页、非当前方案、布局外的轨道和重复行不能混入', () => {
  const { project, graph, root, member, clip, compile } = fixture();
  const { root: resident } = addGameRuntimeUiObject(project, '站名牌');
  const canvas = project.gameRuntime!.pageId!;
  addUiObjectComponent(project, canvas, resident.id, 'text', { text: '站名' });
  const hud = createUiEventGraph(project, canvas, '常驻提示');
  const preset = add(hud, 'playUiAnimationPreset', { componentId: resident.id });
  connect(hud, hud.nodes[0], 'exec', preset);
  const events = godotUiEvents(project);
  events.bind(canvas, [{ graphId: hud.id }]);
  assert.equal(events.properties(canvas).fields().pageProperties?.['opacity:' + resident.id].initial, 1);
  const play = add(graph, 'playUiAnimation', { animationId: clip.id });
  assert.throws(() => compile(play, undefined, new Set([root.id])), /布局/);
  const foreign = add(graph, 'animateUiProperty', { componentId: resident.id });
  assert.throws(() => compile(foreign, resident), /本页/);
  const speaker = addUiAudioSource(project, pageId, root.id);
  const sound = add(graph, 'playUiAnimationPreset', { componentId: speaker.id });
  assert.throws(() => compile(sound, speaker), /音源/);
  root.repeat = { source: 'history' };
  const stop = add(graph, 'stopUiAnimation', { componentId: member.id });
  assert.throws(() => compile(stop, member), /重复行/);
  delete root.repeat;
  const other = createUiAnimationClip(project, 'ui:main');
  const stopOther = add(graph, 'stopUiAnimationPlayback', { animationId: other.id });
  assert.throws(() => compile(stopOther), /当前页面/);
  project.ui.instances = [{ id: 'night', name: '夜间', components: [] }];
  project.ui.activeInstanceId = 'night';
  graph.uiInstanceId = 'night';
  assert.throws(() => compile(play), /界面方案/);
});

test('多轨校验失败不注册部分属性，诊断重复轨道、关键帧时间、数值和受控来源', () => {
  const { project, graph, root, member, clip, movement, fade, compile } = fixture();
  const play = add(graph, 'playUiAnimation', { animationId: clip.id });
  connect(graph, graph.nodes[0], 'exec', play);
  clip.tracks.push({ ...movement, id: 'duplicate' });
  assert.throws(() => compile(play), /一条轨道/);
  clip.tracks.pop();
  fade.keys[1].time = 0;
  assert.throws(() => compile(play), /同一时间/);
  fade.keys[1].time = 4;
  assert.throws(() => compile(play), /超出动画时长/);
  fade.keys[1].time = 3;
  movement.property = 'width';
  movement.keys[0].value = -.1;
  assert.throws(() => compile(play), /宽度.*范围/);
  movement.keys[0].value = .1;
  project.variables.push({ id: 'alpha', name: '透明度', type: 'number', initial: .5, persistent: false });
  member.propertyControls = { opacity: { mode: 'follow', parameterId: 'alpha' } };
  const events = godotUiEvents(project);
  assert.throws(() => events.bind(pageId, [{ graphId: graph.id }]), /不透明度.*单向关联/);
  const fields = events.properties(pageId).fields();
  assert.equal(fields.animationControls, undefined);
  assert.equal(fields.pageProperties, undefined);
  member.propertyControls.opacity.mode = 'sync';
  assert.throws(() => compile(play), /双向同步/);
  const preset = add(graph, 'playUiAnimationPreset', { componentId: member.id });
  const stop = add(graph, 'stopUiAnimationPlayback', { animationId: clip.id });
  assert.throws(() => compile(preset, member), /双向同步/);
  assert.throws(() => compile(stop), /双向同步/);
  root.transformInput = { pageId, parameterId: 'pose' };
  const move = add(graph, 'animateUiProperty', { componentId: root.id, property: 'x' });
  assert.throws(() => compile(move, root), /变换输入/);
  const bar = addUiObjectComponent(project, pageId, root.id, 'progress');
  const bound = withUiControllerPageInput(bar, 'value', { pageId, parameterId: 'percent', type: 'number', initial: .5 });
  const node = add(graph, 'animateUiProperty', { componentId: bar.id, property: 'value' });
  const projected = uiPageComponents(project, pageId).map(item => item === bar ? bound : item);
  assert.throws(() => godotUiAnimation(project, graph, node, projected, bound), /单向关联/);
});

test('错误的静态播放选项、组件属性和预设曲线给出具体诊断', () => {
  const { project, graph, member, clip, compile } = fixture();
  const invalid: [BlueprintNode['type'], BlueprintNode['properties'], RegExp][] = [
    ['playUiAnimation', { playMode: 'sideways' }, /播放方向/],
    ['playUiAnimation', { loops: 1.5 }, /循环次数/],
    ['playUiAnimation', { speed: .009 }, /播放速度/],
    ['playUiAnimation', { fromCurrent: 'true' }, /开关值/],
    ['stopUiAnimationPlayback', { finish: 1 }, /开关值/],
    ['playUiAnimationPreset', { duration: -.5 }, /预设播放时长/],
    ['playUiAnimationPreset', { speed: 0 }, /预设播放倍速/],
    ['playUiAnimationPreset', { presetId: 'builtin_scale_in' }, /不支持动画/],
    ['playUiAnimationPreset', { presetId: 'deleted' }, /预设不存在/],
    ['animateUiProperty', { property: 'x' }, /不支持动画/],
    ['animateUiProperty', { value: 1.2 }, /范围/],
    ['animateUiProperty', { duration: -1 }, /时长/],
    ['animateUiProperty', { easing: 'invalid' }, /缓动/],
    ['animateUiProperty', { wait: 0 }, /开关值/],
    ['stopUiAnimation', { property: 'text' }, /动画属性/],
  ];
  for (const [type, properties, message] of invalid) {
    const node = add(graph, type, { animationId: clip.id, componentId: member.id, ...properties });
    assert.throws(() => compile(node, member), message);
  }
  project.ui.animationPresets = [{ id: 'broken', name: '错误曲线', duration: 1, tracks: [
    { property: 'opacity', keys: [{ time: 2, value: .5, easing: 'linear' }] },
  ] }];
  const broken = add(graph, 'playUiAnimationPreset', { componentId: member.id, presetId: 'broken' });
  assert.throws(() => compile(broken, member), /关键帧/);
});
