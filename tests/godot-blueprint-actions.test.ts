import assert from 'node:assert/strict';
import test from 'node:test';
import { ensureAssetAssignments } from '../src/core/asset-library';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins } from '../src/core/blueprint';
import { blueprintFromPerformance, exposePerformanceInputs, performanceInputs } from '../src/core/blueprint-authoring';
import { defaultShowCharacter, displayPresetPlacement } from '../src/core/character-presets';
import { createProject, projectSchema, type BlueprintGraph, type StageAction } from '../src/core/model';
import { arrangePerformanceTimeline, performanceTimeline } from '../src/core/performance-timeline';
import { portraitPlacement } from '../src/core/portrait';
import { latestProjectFormat } from '../src/core/project-format';
import { normalizeProjectResources } from '../src/core/project-resources';
import { validateProject } from '../src/core/validate';
import { createVisualObject } from '../src/core/visual-object';
import { compileGodotStory } from '../src/runtime/godot-story';
import { godotUiEvents } from '../src/runtime/godot-ui-events';

const camera = { kind: 'camera', x: .1, y: .2, zoom: 1.1, rotation: 0, duration: .4, wait: true, easing: 'linear' } as const;
const chapter = { kind: 'chapter', title: '序章', subtitle: '', duration: 4, effect: 'ink', wait: false } as const;

function fixture(...actions: StageAction[]) {
  const project = createProject('蓝图演出');
  project.schemaVersion = latestProjectFormat;
  project.assets.push({ id: 'portrait', name: '侧身', kind: 'image', path: 'assets/portrait.png', width: 420, height: 800,
    visibleBounds: { x: 10, y: 20, width: 340, height: 760 } }, { id: 'second', name: '正面', kind: 'image', path: 'assets/second.png' });
  project.characters.push({ id: 'hero', name: '阿竹', color: '#123456', expressions: [{ id: 'normal', name: '平静', assetId: 'portrait' }] },
    { id: 'friend', name: '阿荷', color: '#234567', expressions: [{ id: 'smile', name: '微笑', assetId: 'second' }] });
  const graph = blueprintFromPerformance(project, actions, '登台');
  project.blueprints.push(graph);
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const call = { kind: 'blueprint' as const, blueprintId: graph.id };
  passage.lines = [{ id: 'first', speakerId: 'hero', text: '开始。', actions: [call] }];
  return { project, passage, graph, call };
}

function compiled({ project }: ReturnType<typeof fixture>) {
  ensureAssetAssignments(project);
  assert.deepEqual(validateProject(projectSchema.parse(project)).filter(issue => issue.severity === 'error'), []);
  const original = structuredClone(project);
  const result = compileGodotStory(project, {}, 'stage');
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(project, original);
  return result;
}

function variable(graph: BlueprintGraph, type: 'number' | 'string', id: string, nodeId: string, pinId: string) {
  const reader = blueprintNodeDefaults('getVariable');
  reader.properties.variableId = id;
  reader.pins[0].dataType = type;
  graph.nodes.push(reader);
  assert.equal(connectBlueprintPins(graph, reader.id, 'value', nodeId, pinId), undefined);
}

test('封装演出和时间轴预设按执行线派发界面显隐，跨说话人复用无参数动作', () => {
  const source = fixture({ kind: 'hideInterface' }, { kind: 'pause', seconds: .5 }, { kind: 'showInterface' });
  const { graph, passage, call, project } = source;
  passage.lines.push({ id: 'reply', speakerId: 'friend', text: '再看一次。', actions: [call] });
  const [, hide, delay, show] = graph.nodes;
  const check = () => {
    const { book, media } = compiled(source);
    assert.equal(media.size, 0);
    const program = book.programs[graph.id];
    const block = (nodeId: string) => program.blocks.find(item => item.id === `block:${nodeId}`)!.statements;
    for (const [node, kind] of [[hide, 'hideInterface'], [show, 'showInterface']] as const) {
      const effect = block(node.id).find(step => step.kind === 'effect');
      assert.ok(effect && effect.effectId === 'savedAction');
      const [handle, overrides] = effect.args;
      assert.ok(handle.kind === 'const' && typeof handle.value === 'string');
      assert.deepEqual(overrides, { kind: 'makeRecord', schemaId: 'savedActionOverrides', fields: {} });
      assert.deepEqual(book.stageActions[handle.value], [{ values: {}, runtime: [], action: { kind } }]);
    }
    assert.deepEqual(block(hide.id).at(-1), { kind: 'jump', target: `block:${delay.id}` });
    const wait = block(delay.id).at(-1);
    assert.ok(wait?.kind === 'suspend' && wait.suspendKind === 'time');
    assert.equal(wait.resumeTarget, `block:${show.id}`);
  };
  check();
  graph.timelineComponent = true;
  graph.timeline = { tracks: [{ id: 'commands', name: '指令' }], clips: [hide, show].map(node => ({ nodeId: node.id, trackId: 'commands' })) };
  normalizeProjectResources(project);
  check();
});

test('章节节点按固定值和公开参数注册句柄变体，保留原节点和连线定位', () => {
  const source = fixture({ ...chapter, titleImageId: 'portrait', soundId: 'bell', layer: 3 }, { kind: 'showInterface' });
  const { graph, project, passage, call } = source;
  project.assets.push({ id: 'bell', name: '钟声', kind: 'audio', path: 'assets/bell.ogg' });
  const [, title, next] = graph.nodes;
  exposePerformanceInputs(graph, performanceInputs(graph).filter(field => ['title', 'titleImageId', 'wait'].includes(field.pinId)));
  const [textInput, imageInput, waitInput] = graph.exposedInputs;
  const second = { ...call, inputs: { [textInput.id]: '第一章', [imageInput.id]: 'second', [waitInput.id]: true } };
  passage.lines.push({ id: 'reply', speakerId: 'friend', text: '出发。', actions: [second, call] });
  const literal = blueprintNodeDefaults('literal');
  literal.properties.value = '春雨';
  graph.nodes.push(literal);
  assert.equal(connectBlueprintPins(graph, literal.id, 'value', title.id, 'subtitle'), undefined);
  const { book, media } = compiled(source);
  assert.deepEqual([...media.keys()].sort(), ['bell', 'portrait', 'second']);
  assert.equal(media.get('second')?.location.lineId, 'reply');
  const program = book.programs[graph.id];
  const steps = program.blocks.find(block => block.id === `block:${title.id}`)!.statements;
  assert.deepEqual(steps.map(step => step.kind), ['checkpoint', 'effect', 'jump']);
  assert.deepEqual(steps.at(-1), { kind: 'jump', target: `block:${next.id}` });
  const effect = steps[1];
  assert.ok(effect.kind === 'effect' && effect.effectId === 'savedAction');
  assert.equal(program.originMap.byInstruction[effect.originId!].authoringNodeType, 'showChapter');
  const [handle, overrides] = effect.args;
  assert.ok(handle.kind === 'const' && typeof handle.value === 'string');
  assert.ok(overrides.kind === 'makeRecord' && overrides.schemaId === 'savedActionOverrides');
  for (const link of graph.links.filter(link => link.toNodeId === title.id && link.toPinId !== 'exec_in')) {
    assert.deepEqual(program.originMap.byDataEdge[`${title.id}:${link.toPinId}`], [link.id]);
    assert.equal(overrides.fields[`object_${link.toPinId}`].dataOrigin?.pinId, link.toPinId);
  }
  const firstAction = { ...chapter, subtitle: '春雨', titleImageId: 'portrait', soundId: 'bell', layer: 3 };
  assert.deepEqual(book.stageActions[handle.value], [
    { values: { object_title: '序章', object_subtitle: '春雨', object_titleImageId: 'portrait', object_wait: false }, runtime: [], action: firstAction },
    { values: { object_title: '第一章', object_subtitle: '春雨', object_titleImageId: 'second', object_wait: true }, runtime: [],
      action: { ...firstAction, title: '第一章', titleImageId: 'second', wait: true } },
  ]);
});

test('普通章节节点默认等待，编排成固定时间轴后只保留轨道间隔和整表尾等待', () => {
  const source = fixture({ kind: 'chapter', title: '序章', subtitle: '', duration: 4, effect: 'ink' }, camera);
  const { graph, project } = source;
  const [, title, lens] = graph.nodes;
  const before = Object.values(compiled(source).book.stageActions).flat().find(item => item.action.kind === 'chapter');
  assert.deepEqual(before, { values: {}, runtime: [], action: { ...chapter, wait: true } });
  const model = performanceTimeline(project, graph);
  arrangePerformanceTimeline(project, graph, model.clips.map(clip => ({ ...clip, at: clip.nodeId === title.id ? 0 : 1 })), model.tracks);
  const { book, diagnostics } = compiled(source);
  assert.deepEqual(diagnostics, []);
  assert.ok(project.timelinePresets?.some(item => item.id === graph.id));
  const program = book.programs[graph.id];
  const block = (id: string) => program.blocks.find(item => item.id === `block:${id}`)!.statements;
  const interval = graph.nodes.find(node => node.type === 'delay' && node.id !== graph.timeline!.tailNodeId)!;
  assert.equal(Reflect.get(program, 'timelineTail'), `origin:${graph.timeline!.tailNodeId}`);
  assert.notEqual(Reflect.get(program, 'timelineTail'), `origin:${interval.id}`);
  assert.deepEqual(block(title.id).at(-1), { kind: 'jump', target: `block:${interval.id}` });
  const delay = block(interval.id).at(-1);
  assert.ok(delay?.kind === 'suspend' && delay.resumeTarget === `block:${lens.id}`);
  assert.deepEqual(block(lens.id).at(-1), { kind: 'jump', target: `block:${graph.timeline!.tailNodeId}` });
  const waits = program.blocks.flatMap(item => item.statements).filter(step => step.kind === 'suspend');
  assert.deepEqual(waits.map(step => step.payload), [1, 3].map(value => ({ kind: 'const', value, dataType: 'number', expectedType: 'number' })));
  const binding = Object.values(book.stageActions).flat().find(item => item.action.kind === 'chapter');
  assert.deepEqual(binding, { values: {}, runtime: [], action: chapter });
});

test('保存的章节沿用预编译句柄，禁止伪造章节覆盖引脚或通过页面调用', () => {
  const source = fixture(chapter);
  const { graph, project, passage } = source;
  graph.kind = 'function';
  const denied = () => {
    const events = godotUiEvents(project);
    assert.throws(() => events.bind('ui:main', [{ graphId: graph.id }], 'click'), /showChapter|请将舞台演出放入剧情/);
    assert.equal(events.data(), undefined);
  };
  denied();
  const saved = blueprintNodeDefaults('savedAction');
  saved.id = graph.nodes[1].id;
  saved.properties.action = JSON.stringify(chapter);
  graph.nodes[1] = saved;
  denied();
  assert.deepEqual(Object.values(compiled(source).book.stageActions).flat(), [{ values: {}, runtime: [], action: chapter }]);
  saved.pins.push(blueprintPin('object_title', '标题', 'input', 'string', '未授权'));
  const { diagnostics, book } = compileGodotStory(project, {}, 'chapter-override');
  assert.ok(diagnostics.some(issue => issue.nodeId === passage.id && issue.lineId === 'first' && /不支持参数覆盖引脚/.test(issue.message)));
  assert.deepEqual(Object.values(book.stageActions).flat(), []);
});

test('章节声明、参数、素材和动态输入错误定位到剧情调用行', () => {
  const { project, passage, graph } = fixture(chapter);
  const title = graph.nodes[1];
  const invalid = (pattern: RegExp) => assert.ok(compileGodotStory(project, {}, 'chapter-input').diagnostics.some(issue =>
    issue.nodeId === passage.id && issue.lineId === 'first' && pattern.test(issue.message)), String(pattern));
  title.pins.push(blueprintPin('object_wait', '等待', 'input', 'boolean', false));
  invalid(/引脚与章节演出声明不符/);
  title.pins.pop();
  title.properties.wait = 'false';
  invalid(/等待完成.*类型不符/);
  title.properties.wait = false;
  title.properties.duration = -1;
  invalid(/时长.*无效/);
  title.properties.duration = 1;
  title.properties.soundId = 'portrait';
  invalid(/素材.*类型不符/);
  delete title.properties.soundId;
  project.variables.push({ id: 'heading', name: '标题', type: 'string', initial: '标题', persistent: false });
  variable(graph, 'string', 'heading', title.id, 'title');
  invalid(/标题.*固定值/);
});

test('封装的界面显隐拒绝音频参数覆盖，并在原调用行报告', () => {
  const { project, graph, passage } = fixture({ kind: 'hideInterface' });
  graph.nodes[1].pins.push(blueprintPin('clip_volume', '音量', 'input', 'number', .5));
  const { diagnostics, book } = compileGodotStory(project, {}, 'interface-override');
  assert.ok(diagnostics.some(issue => issue.nodeId === passage.id && issue.lineId === 'first' && /不支持参数覆盖引脚/.test(issue.message)));
  assert.deepEqual(Object.values(book.stageActions).flat(), []);
});

test('页面点击事件不能通过可复用函数派发剧情界面显隐', () => {
  for (const kind of ['hideInterface', 'showInterface'] as const) {
    const { project, graph } = fixture({ kind });
    graph.kind = 'function';
    const events = godotUiEvents(project);
    assert.throws(() => events.bind('ui:main', [{ graphId: graph.id }], 'click'), /请将舞台演出放入剧情/);
    assert.equal(events.data(), undefined);
  }
});

test('剧情封装的角色、镜头、震屏、动画与道具只派发预编译句柄，保留等待、过渡和可见范围', () => {
  const prop = { ...createVisualObject('image', 'portrait'), persistent: true, transitionWait: true,
    visualTransitions: { enter: { mode: 'dissolve' as const, duration: .3 }, exit: { mode: 'move' as const, duration: .2 } } };
  const source = fixture(defaultShowCharacter({ characterId: 'hero', presetId: 'right', lifetime: 'persistent', instanceId: '2' }), camera,
    { kind: 'shake', direction: 'horizontal', duration: .25, wait: false, amplitude: 16 },
    { kind: 'playActorMotion', characterId: 'hero', instanceId: '2', wait: true, motion: { source: 'inline', duration: .6,
      curves: { x: [{ at: 0, mode: 'add', value: .1, easing: 'linear' }] } } }, prop,
    { kind: 'hideVisual', instanceId: prop.instanceId, wait: true },
    { kind: 'hide', characterId: 'hero', instanceId: '2', transition: 'move', duration: .7, wait: false });
  const { book, media } = compiled(source);
  assert.deepEqual([...media.keys()], ['portrait']);
  const bindings = Object.values(book.stageActions).flat();
  assert.equal(bindings.length, 7);
  assert.ok(bindings.every(binding => !binding.runtime.length));
  const program = book.programs[source.graph.id];
  assert.doesNotMatch(JSON.stringify(program), /\\"kind\\":\\"(playActorMotion|visual|hideVisual)\\"/);
  for (const block of program.blocks) for (const step of block.statements) if (step.kind === 'effect') {
    const handle = step.args[0];
    assert.ok(handle.kind === 'const' && typeof handle.value === 'string');
    assert.match(handle.value, step.effectId === 'savedAction' ? /^visual_\d+$/ : /^stage_\d+$/);
    assert.ok(book.stageActions[handle.value]);
  }
  const actions = bindings.map(binding => binding.action);
  const show = actions.find(action => action.kind === 'show')!;
  assert.equal(show.actor.x, displayPresetPlacement(source.project, 'hero', 'normal', 'right').x);
  assert.ok('bounds' in show.actor);
  assert.deepEqual(show.actor.bounds, source.project.assets[0].visibleBounds);
  assert.equal(actions.find(action => action.kind === 'hide')?.id, show.id);
  assert.equal(actions.find(action => action.kind === 'hide')?.wait, false);
  assert.equal(actions.find(action => action.kind === 'camera')?.transitionDuration, .4);
  assert.equal(actions.find(action => action.kind === 'shake')?.amplitude, 16);
  assert.equal(actions.find(action => action.kind === 'playActorMotion')?.duration, .6);
  const visual = actions.find(action => action.kind === 'visual')!;
  assert.deepEqual(visual.visualTransitions, prop.visualTransitions);
  assert.equal(visual.nodeCount, 1);
  assert.equal(actions.find(action => action.kind === 'hideVisual')?.instanceId, prop.instanceId);
});

test('同一张演出图按说话人、公开参数注册变体，共享固定镜头并去重重复调用', () => {
  const source = fixture(defaultShowCharacter({ presetId: undefined }), camera);
  const { graph, passage, call } = source;
  exposePerformanceInputs(graph, [performanceInputs(graph).find(field => field.pinId === 'x')!]);
  const moved = { ...call, inputs: { [graph.exposedInputs[0].id]: .8 } };
  passage.lines.push({ id: 'reply', speakerId: 'friend', text: '好。', actions: [call, moved] },
    { id: 'again', speakerId: 'hero', text: '再来。', actions: [call] });
  const { book, media } = compiled(source);
  const variants = Object.values(book.stageActions).flat();
  assert.equal(variants.length, 4);
  const positions = variants.flatMap(item => 'speakerId' in item && item.action.kind === 'show'
    ? [[item.speakerId, item.action.actor.assetId, item.action.actor.x, item.action.followSpeaker]] : []);
  assert.deepEqual(positions, [['hero', 'portrait', .5, true], ['friend', 'second', .5, true], ['friend', 'second', .8, true]]);
  assert.deepEqual([...media.keys()], ['portrait', 'second']);
});

test('嵌套演出保留各层过渡，动态数值留到运行时计算，默认构图按原始素材折算', () => {
  const source = fixture(defaultShowCharacter({ characterId: 'hero', presetId: undefined, actorTransitions: { expression: { mode: 'fade', duration: .9 } } }), camera);
  const { project, graph, passage, call } = source;
  project.variables.push({ id: 'position', name: '位置', type: 'number', initial: .75, persistent: false });
  graph.nodes[1].properties.useDefaultFraming = true;
  variable(graph, 'number', 'position', graph.nodes[1].id, 'x');
  variable(graph, 'number', 'position', graph.nodes[1].id, 'duration');
  variable(graph, 'number', 'position', graph.nodes[2].id, 'zoom');
  const inner = { enter: { mode: 'move' as const, duration: .3 } };
  const outer = { exit: { mode: 'fade' as const, duration: .4 } };
  const parent = blueprintFromPerformance(project, [{ ...call, actorTransitions: inner }], '开场');
  project.blueprints.push(parent);
  passage.lines[0].actions = [{ kind: 'blueprint', blueprintId: parent.id, actorTransitions: outer }];
  const { book } = compiled(source);
  const start = book.nodes[passage.id]!.lines![0].actions[0];
  assert.ok(start.kind === 'blueprint');
  assert.deepEqual(start.actorTransitions, outer);
  const child = book.programs[parent.id].blocks.flatMap(block => block.statements).find(step => step.kind === 'callGraph');
  assert.ok(child && 'actorTransitions' in child);
  assert.deepEqual(child.actorTransitions, inner);
  const variants = Object.values(book.stageActions).flat();
  const show = variants.find(item => item.action.kind === 'show');
  assert.ok(show && 'frame' in show && show.frame);
  assert.deepEqual(show.frame.unit, portraitPlacement(project, 'hero', 'normal', 0, 0, 1));
  assert.deepEqual(show.inheritedDuration, ['enter']);
  assert.deepEqual(show.runtime, ['x', 'duration']);
  assert.ok(!('x' in show.values));
  assert.deepEqual(variants.find(item => item.action.kind === 'camera')?.runtime, ['zoom']);
});

test('旁白跳过自动显示，指定角色缺失、动态表情和非法数值仍定位到剧情调用行', () => {
  const source = fixture(defaultShowCharacter());
  const { project, passage, graph } = source;
  const invalid = (pattern: RegExp) => assert.ok(compileGodotStory(project, {}, 'stage').diagnostics.some(issue =>
    issue.nodeId === passage.id && issue.lineId === 'first' && issue.message.includes(graph.name) && pattern.test(issue.message)), String(pattern));
  delete passage.lines[0].speakerId;
  const narration = compileGodotStory(project, {}, 'stage');
  assert.deepEqual(narration.diagnostics, []);
  assert.ok(Object.values(narration.book.stageActions).flat().some(variant => variant.action.kind === 'skip' && 'speakerId' in variant && variant.speakerId === ''));
  graph.nodes[1].properties.characterId = 'missing';
  invalid(/角色或表情/);
  graph.nodes[1].properties.characterId = 'hero';
  graph.nodes[1].properties.duration = -1;
  invalid(/时长/);
  graph.nodes[1].properties.duration = .1;
  project.variables.push({ id: 'face', name: '表情参数', type: 'string', initial: 'normal', persistent: false });
  variable(graph, 'string', 'face', graph.nodes[1].id, 'expressionId');
  invalid(/表情.*固定值/);
});
