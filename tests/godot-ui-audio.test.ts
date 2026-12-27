import assert from 'node:assert/strict';
import test from 'node:test';
import { ensureAssetAssignments } from '../src/core/asset-library';
import { installDefaultBackgroundSource } from '../src/core/audio-source-defaults';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createBlueprintAssetNode } from '../src/core/blueprint-asset-node';
import type { LoweredBlueprintGraph } from '../src/core/blueprints/ir';
import { ensureGameRuntimeUiPage } from '../src/core/game-runtime-ui';
import { createProject, makeId, projectSchema, type BlueprintGraph, type BlueprintNode, type Diagnostic, type Project } from '../src/core/model';
import { addUiAudioSource } from '../src/core/ui-audio-source';
import { createUiEventGraph } from '../src/core/ui-logic';
import { insertUiObject } from '../src/core/ui-objects';
import { prepareGodotCalledPage } from '../src/runtime/godot-game-page';
import { compileGodotStory } from '../src/runtime/godot-story';
import { godotUiEvents } from '../src/runtime/godot-ui-events';
import { projectGodotPage } from '../src/runtime/godot-ui-page';
import { failureGamePage } from './fixtures/godot-game-pages';
import { recordPagesProject } from './fixtures/godot-record-pages';

function resources(project = createProject('页内音源')) {
  project.assets.push(
    { id: 'rain', name: '窗外雨声', kind: 'audio', path: 'assets/rain.ogg' },
    { id: 'bell', name: '门铃', kind: 'audio', path: 'assets/bell.wav' },
    { id: 'call', name: '呼唤', kind: 'audio', path: 'assets/call.mp3' },
  );
  ensureAssetAssignments(project);
  return project;
}

function source(project: Project, pageId: string, assetId?: string) {
  const owner = insertUiObject(project, pageId, undefined, { name: '声音', width: 0, height: 0 });
  const component = addUiAudioSource(project, pageId, owner.id);
  if (assetId) component.audioSource!.assetId = assetId;
  return { owner, component, id: component.id, settings: component.audioSource! };
}

function wire(graph: BlueprintGraph, from: BlueprintNode, output: string, to: BlueprintNode, input: string) {
  assert.equal(connectBlueprintPins(graph, from.id, output, to.id, input), undefined);
}

function node(graph: BlueprintGraph, type: BlueprintNode['type'], properties: BlueprintNode['properties'], previous?: BlueprintNode) {
  const item = blueprintNodeDefaults(type, graph.nodes.length);
  Object.assign(item.properties, properties);
  graph.nodes.push(item);
  if (previous) wire(graph, previous, previous.type.startsWith('event') ? 'exec' : 'exec_out', item, 'exec_in');
  return item;
}

function writes(program: LoweredBlueprintGraph, pageId: string) {
  return program.blocks.flatMap(block => block.statements).filter(statement => statement.kind === 'effect').map(statement => {
    assert.equal(statement.effectId, 'writeUiProperties');
    assert.deepEqual(statement.args[0], { kind: 'const', dataType: 'ui', value: pageId });
    const record = statement.args[1];
    assert.ok(record.kind === 'makeRecord');
    return Object.entries(record.fields).map(([key, expression]) => {
      if (expression.kind === 'const') return [key, expression.dataType, expression.value];
      assert.ok(expression.kind === 'readState');
      return [key, expression.scope, expression.key];
    });
  });
}

test('无形音源独立于显隐、透明度和尺寸，纯音源标题、默认对白和常驻画布均收集设计音频', () => {
  const project = resources();
  const title = source(project, 'ui:main', 'rain');
  title.owner.visible = false;
  title.owner.style = { opacity: 0 };
  Object.assign(title.settings, { mixer: 'ambient', autoplay: true, volume: .35, loop: true, fadeIn: .5, fadeOut: 1.2 });
  const voice = source(project, 'ui:say', 'call');
  voice.settings.mixer = 'voice';
  voice.settings.autoplay = true;
  const stopped = source(project, 'ui:say', 'bell');
  stopped.owner.active = false;
  const canvas = ensureGameRuntimeUiPage(project);
  const music = installDefaultBackgroundSource(project, makeId);
  Object.assign(music.audioSource!, { assetId: 'rain', autoplay: true });
  const parsed = projectSchema.parse(project);
  const original = structuredClone(parsed);
  const { book, diagnostics, warnings, media } = compileGodotStory(parsed, { flowStart: 'title' }, 'audio-only');
  assert.deepEqual([...diagnostics, ...warnings], []);
  assert.deepEqual(parsed, original);
  assert.deepEqual(book.title?.items, []);
  assert.deepEqual(book.title?.audioSources, { [title.id]: {
    assetId: 'rain', mixer: 'ambient', autoplay: true, volume: .35, loop: true, fadeIn: .5, fadeOut: 1.2,
  } });
  assert.equal(book.ui.dialogue, undefined);
  assert.equal(book.ui.dialogueEvents?.audioSources?.[voice.id].mixer, 'voice');
  assert.equal(book.ui.dialogueEvents?.audioSources?.[stopped.id].active, false);
  assert.equal(book.hud?.pageId, canvas.id);
  assert.deepEqual(book.hud?.layers, []);
  assert.equal(book.hud?.audioSources?.[music.id].background, true);
  assert.deepEqual([...media.keys()].sort(), ['bell', 'call', 'rain']);
  assert.equal(book.uiEvents, undefined);
});

test('纯音源游戏页可在显示时播放并通过定时事件关闭，不要求可视图层', () => {
  const project = resources();
  const pageId = 'listening';
  project.ui.customPages.push({ id: pageId, name: '聆听', modal: true, components: [] });
  const { id } = source(project, pageId, 'rain');
  const graph = createUiEventGraph(project, pageId, '听雨');
  node(graph, 'playAudio', { componentId: id }, graph.nodes[0]);
  const timer = node(graph, 'eventTimer', { pageId, interval: 3, repeat: false });
  node(graph, 'closeUiPage', { pageId }, timer);
  synchronizeBlueprintSignatures(project);
  const events = godotUiEvents(project);
  const media: string[] = [], warnings: Diagnostic[] = [];
  const { page } = prepareGodotCalledPage(project, 'listen', { pageId, inputs: {}, outputs: [] },
    (assetId, kind) => media.push(kind + ':' + assetId), warnings, {}, events);
  assert.deepEqual(warnings, []);
  assert.deepEqual(media, ['audio:rain']);
  assert.deepEqual(page.layers, []);
  assert.equal(page.audioSources?.[id].assetId, 'rain');
  assert.equal(page.timers?.[0].interval, 3);
  assert.deepEqual(writes(events.data()!.entries[page.onShow![0]], pageId), [
    [['playAudio:' + id, 'boolean', false], ['assetId', 'string', '']],
  ]);
});

test('游戏页音频操作沿用属性写入，静态素材接线和组件引用折叠，暂停开关保留作品参数接线', () => {
  const { project, plan } = failureGamePage();
  resources(project);
  const pageId = plan.pageId;
  const local = source(project, pageId, 'rain');
  const manual = source(project, pageId);
  project.variables.push({ id: 'muted', name: '暂停', type: 'boolean', initial: false, persistent: false });
  const graph = createUiEventGraph(project, pageId, '播放控制');
  const componentId = local.id;
  const key = (name: string) => node(graph, 'eventKey', { pageId, key: 'K_' + name });
  node(graph, 'playAudio', { componentId }, graph.nodes[0]);
  const restart = node(graph, 'playAudio', { componentId: manual.id, restart: true }, key('r'));
  const literal = createBlueprintAssetNode(project.assets.find(asset => asset.id === 'bell')!)!;
  graph.nodes.push(literal);
  wire(graph, literal, 'value', restart, 'assetId');
  const pause = node(graph, 'pauseAudio', {}, key('p'));
  const owner = node(graph, 'getUiObject', { pageId, objectId: local.owner.id });
  const member = node(graph, 'getUiObjectComponent', { pageId, memberId: componentId, memberKind: local.component.kind });
  wire(graph, owner, 'object', member, 'object');
  wire(graph, member, 'component', pause, 'componentId');
  wire(graph, node(graph, 'getVariable', { variableId: 'muted' }), 'value', pause, 'paused');
  node(graph, 'pauseAudio', { componentId, paused: false }, key('u'));
  node(graph, 'stopAudio', { componentId }, key('s'));
  node(graph, 'playAudio', { componentId, assetId: 'call' });
  synchronizeBlueprintSignatures(project);
  const original = structuredClone(project);
  const { book, diagnostics, media } = compileGodotStory(project, {}, 'game-audio');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(project, original);
  const call = book.nodes[plan.callId];
  assert.ok(call?.kind === 'gamePage' && book.uiEvents);
  const { page } = call;
  const { entries } = book.uiEvents;
  const fields = (key: string) => writes(entries[page.keys![key][0]], pageId);
  const play = 'playAudio:' + componentId, stop = 'stopAudio:' + componentId, paused = 'pauseAudio:' + componentId;
  const override = 'playAudio:' + manual.id;
  assert.deepEqual(page.audioControls, {
    [play]: { componentId, operation: 'playAudio' }, [override]: { componentId: manual.id, operation: 'playAudio' },
    [stop]: { componentId, operation: 'stopAudio' }, [paused]: { componentId, operation: 'pauseAudio' },
  });
  assert.ok(page.audioSources?.[manual.id] && !page.audioSources[manual.id].assetId);
  assert.ok(!page.layers.some(layer => layer.id === manual.id || layer.id === componentId));
  assert.deepEqual(writes(entries[page.onShow![0]], pageId), [[[play, 'boolean', false], ['assetId', 'string', '']]]);
  assert.deepEqual(fields('R'), [[[override, 'boolean', true], ['assetId', 'string', 'bell']]]);
  assert.deepEqual(fields('P'), [[[paused, 'project', 'muted']]]);
  assert.deepEqual(fields('U'), [[[paused, 'boolean', false]]]);
  assert.deepEqual(fields('S'), [[[stop, 'boolean', true]]]);
  assert.ok(media.has('rain') && media.has('bell') && !media.has('call'));
});

test('空背景源只因实际引用而保留，后编译的对白页可手选并覆盖常驻素材，常驻本页不加跨页标记', () => {
  const project = resources();
  const canvas = ensureGameRuntimeUiPage(project);
  const background = installDefaultBackgroundSource(project, makeId);
  const componentId = background.id;
  const graph = createUiEventGraph(project, 'ui:say', '对白音乐');
  const play = node(graph, 'playAudio', { componentId, assetId: 'bell' });
  const empty = compileGodotStory(project, {}, 'empty-audio');
  assert.equal(empty.book.hud, undefined);
  assert.ok(!empty.media.has('bell'));
  wire(graph, graph.nodes[0], 'exec', play, 'exec_in');
  const late = compileGodotStory(project, {}, 'late-hud');
  assert.deepEqual([...late.diagnostics, ...late.warnings], []);
  const page = late.book.ui.dialogueEvents!;
  assert.equal(page.audioSources, undefined);
  assert.deepEqual(page.audioControls, { ['playAudio:' + componentId]: { componentId, operation: 'playAudio', hud: true } });
  assert.deepEqual(writes(late.book.uiEvents!.entries[page.onShow![0]], page.pageId), [
    [['playAudio:' + componentId, 'boolean', false], ['assetId', 'string', 'bell']],
  ]);
  assert.equal(late.book.hud?.audioSources?.[componentId].background, true);
  assert.ok(late.media.has('bell'));
  const local = createUiEventGraph(project, canvas.id, '常驻画布播放');
  node(local, 'playAudio', { componentId, assetId: 'rain' }, local.nodes[0]);
  node(local, 'playAudio', { componentId, assetId: 'call' }, node(local, 'eventTimer', { pageId: canvas.id }));
  node(local, 'stopAudio', { componentId }, node(local, 'eventKey', { pageId: canvas.id, key: 'K_j' }));
  const { book, media, diagnostics, warnings } = compileGodotStory(project, {}, 'hud-audio');
  assert.deepEqual([...diagnostics, ...warnings], []);
  assert.deepEqual(book.hud?.audioControls, { ['playAudio:' + componentId]: { componentId, operation: 'playAudio' } });
  for (const key of ['pageDefaults', 'timers', 'keys']) assert.equal(Object.hasOwn(book.hud!, key), false);
  assert.equal(book.uiEvents?.entries[book.hud!.onShow![0]].graphId, local.id);
  assert.ok(media.has('rain') && media.has('bell') && !media.has('call'));
  project.gameRuntime!.objects.find(item => item.uiObjectId === background.objectId)!.enabled = false;
  assert.equal(compileGodotStory(project, {}, 'hud-off').book.hud?.audioSources?.[componentId].active, false);
});

test('存读档选择性布局按祖先筛选非视觉音源和操作，其他方案及停用事件不收集覆盖音频', () => {
  const project = resources(recordPagesProject());
  const pageId = 'ui:save';
  const saving = source(project, pageId, 'rain'), loading = source(project, pageId);
  saving.owner.parentId = insertUiObject(project, pageId, undefined, { saveMode: 'save' }).id;
  loading.owner.saveMode = 'load';
  const graph = createUiEventGraph(project, pageId, '档案音频');
  node(graph, 'playAudio', { componentId: saving.id }, graph.nodes[0]);
  node(graph, 'playAudio', { componentId: loading.id, assetId: 'bell' }, node(graph, 'eventKey', { pageId, key: 'K_j' }));
  node(graph, 'playAudio', { componentId: saving.id, assetId: 'call' }, node(graph, 'eventKey', { pageId, key: 'K_k', uiInstanceId: 'night' }));
  const { book, diagnostics, media } = compileGodotStory(project, {}, 'audio-layout');
  assert.deepEqual(diagnostics, []);
  const { save, load } = book.recordPages!;
  assert.ok(save && load);
  assert.deepEqual(Object.keys(save.audioSources!), [saving.id]);
  assert.deepEqual(Object.keys(load.audioSources!), [loading.id]);
  assert.deepEqual(Object.keys(save.audioControls!), ['playAudio:' + saving.id]);
  assert.deepEqual(Object.keys(load.audioControls!), ['playAudio:' + loading.id]);
  assert.ok(save.onShow && !load.onShow && !save.keys && load.keys?.J);
  assert.ok(media.has('rain') && media.has('bell') && !media.has('call'));
});

test('默认对白只保留当前界面方案的音源，启用取试玩初值并明确提示未支持的动态绑定', () => {
  const project = resources();
  const active = source(project, 'ui:say', 'rain'), hidden = source(project, 'ui:say', 'bell');
  project.ui.instances = [{ id: 'night', name: '夜间', components: [], hiddenComponentIds: [hidden.owner.id] }];
  project.ui.activeInstanceId = 'night';
  project.variables.push(
    { id: 'audible', name: '启用音源', type: 'boolean', initial: true, persistent: false },
    { id: 'music', name: '音频素材', type: 'asset', assetKind: 'audio', initial: 'call', persistent: false },
  );
  active.owner.propertyControls = { active: { mode: 'follow', parameterId: 'audible' } };
  active.component.propertyControls = { audioAsset: { mode: 'follow', parameterId: 'music' } };
  const { book, diagnostics, warnings, media } = compileGodotStory(project, { variables: { audible: false } }, 'initial-audio');
  assert.deepEqual(diagnostics, []);
  const sources = book.ui.dialogueEvents!.audioSources!;
  assert.deepEqual(Object.keys(sources), [active.id]);
  assert.equal(sources[active.id].active, false);
  assert.equal(sources[active.id].assetId, 'rain');
  assert.deepEqual([...media.keys()], ['rain']);
  assert.ok(warnings.some(issue => issue.ui?.componentId === active.id && issue.message.includes('动态启用')));
  assert.ok(warnings.some(issue => issue.ui?.componentId === active.id && issue.message.includes('音频素材')));
});

test('撤销绑定和无法同步完成的显示入口都不保留覆盖媒体或空背景源引用', () => {
  const project = resources();
  ensureGameRuntimeUiPage(project);
  const componentId = installDefaultBackgroundSource(project, makeId).id;
  const pageId = 'ui:say';
  const graph = createUiEventGraph(project, pageId, '播放短音');
  const play = node(graph, 'playAudio', { componentId, assetId: 'call' }, graph.nodes[0]);
  const events = godotUiEvents(project);
  const rollback = events.checkpoint();
  events.bind(pageId, [{ graphId: graph.id }]);
  rollback();
  assert.equal(events.collectAudio(() => assert.fail('已撤销的事件不能保留素材')).size, 0);
  node(graph, 'delay', { seconds: 1 }, play);
  const { book, warnings, media } = compileGodotStory(project, {}, 'timed-audio');
  assert.ok(warnings.some(issue => issue.message.includes('立即完成')));
  assert.equal(book.hud, undefined);
  assert.equal(book.uiEvents, undefined);
  assert.ok(!media.has('call'));
});

test('音频素材变量保留运行时输入并收集音频候选；其他动态素材、无素材、跨页及重复行仍会诊断', () => {
  const project = resources();
  const pageId = 'ui:say';
  const local = source(project, pageId), remote = source(project, 'ui:main', 'rain');
  project.variables.push({ id: 'clip', name: '音频', type: 'asset', assetKind: 'audio', initial: 'bell', persistent: false });
  project.variables.push({ id: 'poster', name: '图片', type: 'asset', assetKind: 'image', initial: '', persistent: false });
  const graph = createUiEventGraph(project, pageId, '动态音频输入');
  const play = node(graph, 'playAudio', { componentId: local.id }, graph.nodes[0]);
  const asset = node(graph, 'getVariable', { variableId: 'clip' });
  synchronizeBlueprintSignatures(project);
  wire(graph, asset, 'value', play, 'assetId');
  const bind = () => godotUiEvents(project).bind(pageId, [{ graphId: graph.id }]);
  assert.doesNotThrow(bind);
  const dynamic = compileGodotStory(project, {}, 'audio-dynamic');
  assert.deepEqual([...dynamic.diagnostics, ...dynamic.warnings], []);
  assert.deepEqual([...dynamic.media.keys()].sort(), ['bell', 'call', 'rain']);
  const page = dynamic.book.ui.dialogueEvents!;
  assert.ok(page.audioSources?.[local.id]);
  assert.deepEqual(writes(dynamic.book.uiEvents!.entries[page.onShow![0]], pageId), [
    [['playAudio:' + local.id, 'boolean', false], ['assetId', 'project', 'clip']],
  ]);
  asset.properties.variableId = 'poster';
  assert.throws(bind, /音频类型的素材变量/);
  asset.properties.variableId = 'clip';
  graph.links = graph.links.filter(link => link.toPinId !== 'assetId');
  assert.throws(bind, /音源尚未选择素材/);
  play.properties.componentId = remote.id;
  assert.throws(bind, /本页或常驻画布/);
  play.properties.componentId = local.id;
  local.settings.assetId = 'rain';
  local.owner.repeat = { source: 'history' };
  assert.throws(bind, /重复行/);
  const warnings: Diagnostic[] = [];
  const view = projectGodotPage(project, pageId, 'dialogue', () => assert.fail('重复行不应收集音频'), warnings);
  assert.equal(view.fields().audioSources, undefined);
  assert.ok(!view.rows.some(row => row.component.id === local.id));
  assert.ok(warnings.some(issue => issue.ui?.componentId === local.id && issue.message.includes('重复行')));
  const confirmation = projectGodotPage(project, pageId, 'confirmation', () => assert.fail('确认框不应收集音频'), warnings);
  assert.equal(confirmation.fields().audioSources, undefined);
  assert.ok(warnings.some(issue => issue.ui?.componentId === local.id && issue.message.includes('不支持播放')));
});
