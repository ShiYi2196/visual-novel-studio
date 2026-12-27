import assert from 'node:assert/strict';
import test from 'node:test';
import { ensureAssetAssignments } from '../src/core/asset-library';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import type { LoweredBlueprintGraph } from '../src/core/blueprints/ir';
import type { BlueprintGraph, BlueprintNode, Project } from '../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../src/core/project-format';
import { createUiEventGraph, ensureUiClickEvent, ensureUiSpineEvent, ensureUiVideoEvent, uiPageComponents } from '../src/core/ui-logic';
import { insertUiAuthoringObject } from '../src/core/ui-object-recipes';
import { addUiObjectComponent, insertUiObject } from '../src/core/ui-objects';
import { assignSystemPage } from '../src/core/ui-system-page-settings';
import { addUiSystemPresenter } from '../src/core/ui-system-presenter-authoring';
import { validateProject } from '../src/core/validate';
import { parseProject, serializeProjectForSave } from '../src/desktop/project-store';
import { compileGodotStory } from '../src/runtime/godot-story';
import { godotUiEvents } from '../src/runtime/godot-ui-events';
import type { GodotUiLayer } from '../src/runtime/godot-ui-page';
import { controlledVideoGamePage } from './fixtures/godot-ui-page-video';

const snapshot = [
  ['assetId', 'asset', 'movie_asset'],
  ['position', 'number', 'movie_position'],
  ['duration', 'number', 'movie_duration'],
  ['durationKnown', 'boolean', 'movie_known'],
  ['error', 'string', 'movie_error'],
] as const;

function videoProject() {
  const fixture = controlledVideoGamePage();
  fixture.project.assets.push(
    { id: 'screen_film', name: '系统页影片', kind: 'video', category: 'video', path: 'assets/screen.webm' },
    { id: 'screen_art', name: '系统页封面', kind: 'image', category: 'ui', path: 'assets/screen.png' },
  );
  ensureAssetAssignments(fixture.project);
  return fixture;
}

function savedProject(project: Project) {
  synchronizeBlueprintSignatures(project);
  requireProjectFormat(project, pageAndBindingFormat(project));
  const parsed = parseProject(JSON.parse(serializeProjectForSave(project))).project;
  assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
  return parsed;
}

function wire(graph: BlueprintGraph, source: BlueprintNode, output: string, target: BlueprintNode, input: string) {
  const problem = connectBlueprintPins(graph, source.id, output, target.id, input);
  assert.equal(problem, undefined);
}

function addVideoLayer(project: Project, pageId: string) {
  const owner = insertUiObject(project, pageId, undefined, { name: '放映机', x: .25, y: .1, width: .5, height: .5 });
  return addUiObjectComponent(project, pageId, owner.id, 'video', {
    name: '影片', assetId: 'screen_film', posterId: 'screen_art', style: { imageFit: 'contain' },
  });
}

function addVideo(project: Project, pageId: string) {
  const video = addVideoLayer(project, pageId);
  video.loop = false;
  const graph = createUiEventGraph(project, pageId, '放映反馈');
  const ended = ensureUiVideoEvent(project, graph, video.id, pageId, 'ended');
  const failed = ensureUiVideoEvent(project, graph, video.id, pageId, 'failed');
  for (const event of [ended, failed]) {
    let tail = event;
    for (const [pin, , variableId] of snapshot) {
      const write = blueprintNodeDefaults('setVariable', graph.nodes.length);
      write.properties.variableId = variableId;
      graph.nodes.push(write);
      wire(graph, tail, tail === event ? 'exec' : 'exec_out', write, 'exec_in');
      wire(graph, event, pin, write, 'value');
      tail = write;
    }
  }
  return { pageId, video, graph, ended, failed };
}

function systemPages() {
  const fixture = videoProject();
  const { project } = fixture;
  project.ui.pages = { ...project.ui.pages, main: { layout: 'custom' } };
  insertUiAuthoringObject(project, 'ui:main', 'button', { text: '开始游戏', action: 'start', y: .82 });
  const canvas = 'video_canvas';
  project.ui.customPages.push({ id: canvas, name: '常驻画布', modal: false, components: [] });
  project.gameRuntime = { version: 1, id: 'game_runtime', name: '常驻对象', pageId: canvas, objects: [] };
  return { ...fixture, canvas };
}

function systemVideos() {
  const fixture = systemPages();
  const { project, canvas } = fixture;
  return { ...fixture, title: addVideo(project, 'ui:main'), hud: addVideo(project, canvas) };
}

function addControls(project: Project, source: ReturnType<typeof addVideo>) {
  const { graph, pageId, video } = source;
  function control(text: string, left: number, type: 'playUiVideo' | 'pauseUiVideo' | 'stopUiVideo') {
    const owner = insertUiAuthoringObject(project, pageId, 'button', {
      name: text, text, action: undefined, x: left, y: .65, width: .16, height: .1,
    });
    const button = uiPageComponents(project, pageId).find(item => item.objectId === owner.id && item.kind === 'button');
    assert.ok(button);
    const click = ensureUiClickEvent(project, graph, button.id, pageId);
    const command = blueprintNodeDefaults(type, graph.nodes.length);
    command.properties.componentId = video.id;
    graph.nodes.push(command);
    wire(graph, click, 'exec', command, 'exec_in');
    return { buttonId: button.id, click, command };
  }
  const play = control('播放', .02, 'playUiVideo');
  const restart = control('从头播放', .22, 'playUiVideo');
  const pause = control('暂停', .42, 'pauseUiVideo');
  const resume = control('继续', .62, 'pauseUiVideo');
  const stop = control('停止', .82, 'stopUiVideo');
  restart.command.properties = { restart: true };
  resume.command.properties.paused = false;
  const root = blueprintNodeDefaults('getUiObject');
  root.properties = { pageId, objectId: video.objectId! };
  const member = blueprintNodeDefaults('getUiObjectComponent');
  member.properties = { pageId, memberId: video.id, memberKind: 'video' };
  const flag = blueprintNodeDefaults('getVariable');
  flag.properties.variableId = 'show_screen';
  graph.nodes.push(root, member, flag);
  wire(graph, root, 'object', member, 'object');
  wire(graph, member, 'component', restart.command, 'componentId');
  wire(graph, flag, 'value', pause.command, 'paused');
  return { ...source, play, restart, pause, resume, stop, root };
}

function eventProgram(entries: readonly LoweredBlueprintGraph[], indices: number[] | undefined, graph: BlueprintGraph, event: BlueprintNode) {
  assert.ok(indices && indices.length === 1);
  const program = entries[indices[0]];
  assert.equal(program.graphId, graph.id);
  assert.equal(program.entries[0].id, 'entry:' + event.id);
  return program;
}

function buttonFields(entries: readonly LoweredBlueprintGraph[], layers: readonly GodotUiLayer[], source: ReturnType<typeof addControls>,
  control: ReturnType<typeof addControls>['play']) {
  const button = layers.find(layer => layer.id === control.buttonId)?.button;
  assert.ok(button && !button.disabled && button.action === 'blueprint');
  const program = eventProgram(entries, button.events, source.graph, control.click);
  const effects = program.blocks.flatMap(block => block.statements).filter(statement => statement.kind === 'effect');
  assert.equal(effects.length, 1);
  const [write] = effects;
  assert.equal(write.effectId, 'writeUiProperties');
  assert.deepEqual(write.args[0], { kind: 'const', dataType: 'ui', value: source.pageId });
  const record = write.args[1];
  assert.ok(record.kind === 'makeRecord');
  return Object.fromEntries(Object.entries(record.fields).map(([key, input]) => {
    if (input.kind === 'const') return [key, input.value];
    assert.ok(input.kind === 'readState');
    return [key, { scope: input.scope, key: input.key }];
  }));
}

function assertSnapshot(program: LoweredBlueprintGraph) {
  assert.deepEqual(program.inputTypes, Object.fromEntries(snapshot.map(([pin, type]) => ['video:' + pin, type])));
  const effects = program.blocks.flatMap(block => block.statements).filter(statement => statement.kind === 'effect');
  assert.equal(effects.length, snapshot.length);
  for (const [pin, type, variableId] of snapshot) {
    const write = effects.find(effect => effect.args[0].kind === 'const' && effect.args[0].value === variableId);
    assert.ok(write && write.effectId === 'setVariable' && write.capabilityScope === 'project');
    const value = write.args[1];
    assert.ok(value.kind === 'readArg');
    assert.equal(value.inputId, 'video:' + pin);
    assert.equal(value.dataType, type);
  }
}

test('标题和常驻画布的纯展示视频默认循环，缺少视频源时只收集封面', () => {
  const { project, canvas } = systemPages();
  const title = addVideoLayer(project, 'ui:main');
  const hud = addVideoLayer(project, canvas);
  const preview = () => compileGodotStory(project, { flowStart: 'title' }, 'display-video');
  const { book, media, diagnostics, warnings } = preview();
  assert.deepEqual([...diagnostics, ...warnings], []);
  assert.equal(media.get('screen_film')?.asset.kind, 'video');
  assert.equal(book.title?.videoControls, undefined);
  assert.equal(book.hud?.videoControls, undefined);
  for (const [target, layers] of [[title, book.title?.items], [hud, book.hud?.layers]] as const) {
    const layer = layers?.find(item => item.id === target.id);
    assert.ok(layer?.kind === 'video' && layer.loop && !layer.videoEvents);
    assert.equal(layer.assetId, 'screen_film');
    delete target.assetId;
  }
  const fallback = preview();
  assert.deepEqual(fallback.diagnostics, []);
  assert.equal(fallback.media.has('screen_film'), false);
  assert.equal(fallback.media.get('screen_art')?.asset.kind, 'image');
  for (const [target, layers] of [[title, fallback.book.title?.items], [hud, fallback.book.hud?.layers]] as const) {
    const layer = layers?.find(item => item.id === target.id);
    assert.ok(layer?.kind === 'video' && !layer.assetId && layer.posterId === 'screen_art');
    assert.ok(fallback.warnings.some(issue => issue.ui?.componentId === target.id && issue.message.includes('仅显示封面')));
  }
});

test('标题和常驻画布的视频及封面出错时分别定位到所属控件，不中断整次兼容性检查', () => {
  const { project, canvas } = systemPages();
  const title = addVideoLayer(project, 'ui:main');
  const hud = addVideoLayer(project, canvas);
  title.assetId = 'screen_art';
  hud.posterId = 'missing_poster';
  const { diagnostics, media } = compileGodotStory(project, { flowStart: 'title' }, 'invalid-system-video');
  assert.equal(diagnostics.length, 2);
  assert.ok(diagnostics.some(issue => issue.assetId === 'screen_art' && issue.ui?.componentId === title.id && issue.ui.page === 'main'));
  assert.ok(diagnostics.some(issue => issue.assetId === 'missing_poster' && issue.ui?.componentId === hud.id && issue.ui.customPageId === canvas));
  assert.equal(media.get('screen_film')?.location.ui?.componentId, hud.id);
});

test('标题和常驻画布按本页按钮控制同源视频，分别读取结束和失败快照，普通页保持独立', () => {
  const fixture = systemVideos();
  const title = addControls(fixture.project, fixture.title);
  const hud = addControls(fixture.project, fixture.hud);
  const parsed = savedProject(fixture.project);
  const original = structuredClone(parsed);
  const { book, diagnostics, warnings, media } = compileGodotStory(parsed, { flowStart: 'title' }, 'system-video');
  assert.deepEqual([...diagnostics, ...warnings], []);
  assert.deepEqual(parsed, original);
  assert.equal(media.get('screen_film')?.asset.kind, 'video');
  assert.equal(media.get('screen_art')?.asset.kind, 'image');
  assert.ok(book.title && book.hud && book.uiEvents);
  const { entries } = book.uiEvents;
  for (const [source, page, layers] of [[title, book.title, book.title.items], [hud, book.hud, book.hud.layers]] as const) {
    assert.equal(page.pageId, source.pageId);
    const componentId = source.video.id;
    const layer = layers.find(item => item.id === componentId);
    assert.ok(layer?.kind === 'video' && !layer.states && !layer.button);
    assert.deepEqual([layer.assetId, layer.posterId, layer.loop, layer.style.imageFit], ['screen_film', 'screen_art', false, 'contain']);
    assert.deepEqual([layer.frame.width, layer.frame.height], [640, 360]);
    const play = 'playUiVideo:' + componentId;
    const pause = 'pauseUiVideo:' + componentId;
    const stop = 'stopUiVideo:' + componentId;
    assert.deepEqual(page.videoControls, {
      [play]: { componentId, operation: 'play' }, [pause]: { componentId, operation: 'pause' }, [stop]: { componentId, operation: 'stop' },
    });
    const fields = (control: typeof source.play) => buttonFields(entries, layers, source, control);
    assert.deepEqual(fields(source.play), { [play]: false });
    assert.deepEqual(fields(source.restart), { [play]: true });
    assert.deepEqual(fields(source.pause), { [pause]: { scope: 'project', key: 'show_screen' } });
    assert.deepEqual(fields(source.resume), { [pause]: false });
    assert.deepEqual(fields(source.stop), { [stop]: true });
    for (const trigger of ['ended', 'failed'] as const) {
      assertSnapshot(eventProgram(entries, layer.videoEvents?.[trigger], source.graph, source[trigger]));
    }
  }
  const call = book.nodes[fixture.callId];
  assert.ok(call?.kind === 'gamePage');
  const ordinary = call.page;
  assert.equal(ordinary.pageId, fixture.page.id);
  assert.deepEqual(Object.keys(ordinary.videoControls!).sort(), ['pauseUiVideo:', 'playUiVideo:', 'stopUiVideo:'].map(key => key + fixture.contain.id));
  const handlers = ordinary.layers.find(layer => layer.id === fixture.contain.id)?.videoEvents;
  for (const trigger of ['ended', 'failed'] as const) {
    const event = fixture.graph.nodes.find(node => node.type === 'eventVideo'
      && node.properties.componentId === fixture.contain.id && node.properties.trigger === trigger);
    assert.ok(event);
    eventProgram(entries, handlers?.[trigger], fixture.graph, event);
  }
});

test('标题和常驻画布只接反馈时，视频和骨骼的同名失败事件各自读取本组件的错误', () => {
  const { project, title, hud } = systemVideos();
  project.assets.push({ id: 'screen_rig', name: '银幕动画', kind: 'spine', path: 'assets/rig.json', spine: {
    version: '4.2.43', atlasPath: 'assets/rig.atlas', pages: [{ name: 'rig.png', path: 'assets/rig.png', width: 64, height: 64 }],
    animations: [{ name: 'idle', duration: 1 }], skins: ['default'], bounds: { x: 0, y: 0, width: 64, height: 64 },
  } });
  ensureAssetAssignments(project);
  const sources = [title, hud].map(source => {
    const { graph, pageId } = source;
    const owner = insertUiObject(project, pageId, undefined, { name: '动画', x: .05, y: .1, width: .15, height: .15 });
    const spine = addUiObjectComponent(project, pageId, owner.id, 'spine', { assetId: 'screen_rig' });
    const event = ensureUiSpineEvent(project, graph, spine.id, pageId, 'failed');
    const write = blueprintNodeDefaults('setVariable');
    write.properties.variableId = 'movie_error';
    graph.nodes.push(write);
    wire(graph, event, 'exec', write, 'exec_in');
    wire(graph, event, 'error', write, 'value');
    return { ...source, spine, event };
  });
  const { book, warnings, diagnostics } = compileGodotStory(savedProject(project), { flowStart: 'title' }, 'system-video-failed');
  assert.deepEqual([...diagnostics, ...warnings], []);
  assert.ok(book.title && book.hud && book.uiEvents);
  assert.equal(book.title.videoControls, undefined);
  assert.equal(book.hud.videoControls, undefined);
  for (const source of sources) {
    const layers: readonly GodotUiLayer[] = source.pageId === title.pageId ? book.title.items : book.hud.layers;
    const video: GodotUiLayer | undefined = layers.find(layer => layer.id === source.video.id);
    const spine: GodotUiLayer | undefined = layers.find(layer => layer.id === source.spine.id);
    assert.ok(video && spine);
    assert.equal(video.spineEvents, undefined);
    assert.equal(spine.videoEvents, undefined);
    assertSnapshot(eventProgram(book.uiEvents.entries, video.videoEvents?.failed, source.graph, source.failed));
    const failed = eventProgram(book.uiEvents.entries, spine.spineEvents?.failed, source.graph, source.event);
    assert.deepEqual(failed.inputTypes, { 'spine:error': 'string' });
  }
});

test('标题与常驻画布拒绝跨页入口、错误对象、非视频和缺失目标，同图的有效操作和结束事件仍可用', () => {
  const fixture = systemVideos();
  const { project } = fixture;
  const title = addControls(project, fixture.title);
  const hud = addControls(project, fixture.hud);
  const bindings = godotUiEvents(savedProject(project));
  const invalidNodes = new Set<string>();
  for (const [source, other] of [[title, hud], [hud, title]]) {
    for (const trigger of ['ended', 'failed'] as const) {
      const entry = { graphId: source.graph.id, nodeId: source[trigger].id };
      assert.throws(() => bindings.bind(other.pageId, [entry], trigger), /不能作为当前页面的事件入口/);
    }
    source.pause.command.properties.componentId = other.video.id;
    source.resume.command.properties.componentId = source.play.buttonId;
    source.stop.command.properties.componentId = 'missing_video';
    source.root.properties.pageId = other.pageId;
    source.restart.command.properties.componentId = source.video.id;
    source.failed.properties.componentId = other.video.id;
    for (const node of [source.pause.command, source.resume.command, source.stop.command, source.root, source.failed]) {
      invalidNodes.add(node.id);
    }
  }
  assert.equal(bindings.data(), undefined);
  const errors = validateProject(project).filter(issue => issue.severity === 'error');
  for (const nodeId of invalidNodes) assert.ok(errors.some(issue => issue.nodeId === nodeId), nodeId);
  const { book, diagnostics, warnings } = compileGodotStory(project, { flowStart: 'title' }, 'isolated-videos');
  assert.deepEqual(diagnostics, []);
  assert.ok(book.title && book.hud && book.uiEvents);
  for (const [source, page, layers] of [[title, book.title, book.title.items], [hud, book.hud, book.hud.layers]] as const) {
    const componentId = source.video.id;
    const play = 'playUiVideo:' + componentId;
    assert.deepEqual(page.videoControls, { [play]: { componentId, operation: 'play' } });
    assert.deepEqual(buttonFields(book.uiEvents.entries, layers, source, source.play), { [play]: false });
    for (const { buttonId } of [source.pause, source.resume, source.stop, source.restart]) {
      assert.ok(warnings.some(issue => issue.ui?.componentId === buttonId && issue.message.includes('视频')));
      assert.equal(layers.find(item => item.id === buttonId)?.button?.events, undefined);
    }
    const handlers = layers.find(item => item.id === componentId)?.videoEvents;
    assert.equal(handlers?.failed, undefined);
    assertSnapshot(eventProgram(book.uiEvents.entries, handlers?.ended, source.graph, source.ended));
  }
});

function assertUnsupported(bindings: ReturnType<typeof godotUiEvents>, source: ReturnType<typeof addControls>) {
  const { pageId, graph, play } = source;
  assert.throws(() => bindings.bind(pageId, [{ graphId: graph.id, nodeId: play.click.id }], 'click'), /视频播放操作|已停用/);
  for (const trigger of ['ended', 'failed'] as const) {
    const entry = { graphId: graph.id, nodeId: source[trigger].id };
    assert.throws(() => bindings.bind(pageId, [entry], trigger), /视频事件|已停用/);
  }
  assert.equal(bindings.properties(pageId).fields().videoControls, undefined);
  assert.equal(bindings.data(), undefined);
}

test('自定义页接管标题后按实际页标识收集视频、按钮和回调，原内置标题退出投影', () => {
  const { project } = videoProject();
  project.ui.pages = { ...project.ui.pages, main: { layout: 'custom' } };
  insertUiAuthoringObject(project, 'ui:main', 'button', { text: '开始游戏', action: 'start', y: .82 });
  const builtin = addControls(project, addVideo(project, 'ui:main'));
  const pageId = 'opening_canvas';
  project.ui.customPages.push({ id: pageId, name: '序幕', modal: false, components: [] });
  const presenter = insertUiObject(project, pageId, undefined, { name: '标题呈现' });
  addUiSystemPresenter(project, pageId, presenter.id, 'main', false);
  assignSystemPage(project, 'main', pageId);
  insertUiAuthoringObject(project, pageId, 'button', { text: '进入故事', action: 'start', y: .82 });
  const custom = addControls(project, addVideo(project, pageId));
  custom.video.assetId = 'signal';
  custom.video.posterId = 'cover_art';
  const parsed = savedProject(project);
  assertUnsupported(godotUiEvents(parsed), builtin);
  const { book, media, diagnostics, warnings } = compileGodotStory(parsed, { flowStart: 'title' }, 'custom-video-title');
  assert.deepEqual([...diagnostics, ...warnings], []);
  assert.ok(book.title && book.uiEvents);
  assert.equal(book.title.pageId, pageId);
  assert.equal(media.has('screen_film'), false);
  assert.equal(media.has('screen_art'), false);
  assert.ok(book.uiEvents.entries.every(entry => entry.graphId !== builtin.graph.id));
  const videos = book.title.items.filter(item => item.kind === 'video');
  assert.deepEqual(videos.map(item => item.id), [custom.video.id]);
  assert.equal(videos[0].assetId, 'signal');
  const play = 'playUiVideo:' + custom.video.id;
  assert.deepEqual(book.title.videoControls?.[play], { componentId: custom.video.id, operation: 'play' });
  assert.deepEqual(buttonFields(book.uiEvents.entries, book.title.items, custom, custom.restart), { [play]: true });
  for (const trigger of ['ended', 'failed'] as const) {
    assertSnapshot(eventProgram(book.uiEvents.entries, videos[0].videoEvents?.[trigger], custom.graph, custom[trigger]));
  }
  parsed.ui.disabledPages = ['main'];
  const disabled = godotUiEvents(parsed);
  assertUnsupported(disabled, builtin);
  assertUnsupported(disabled, custom);
});

test('停用标题时拒绝系统视频入口，直达剧情只保留启用的常驻视频和普通游戏页', () => {
  const { project, title, hud, callId } = systemVideos();
  const controls = addControls(project, title);
  const parsed = savedProject(project);
  parsed.ui.disabledPages = ['main'];
  assertUnsupported(godotUiEvents(parsed), controls);
  const direct = () => compileGodotStory(parsed, { entryId: parsed.entryId }, 'disabled-video-title');
  const active = direct();
  assert.deepEqual([...active.diagnostics, ...active.warnings], []);
  assert.equal(active.book.title, undefined);
  const layer = active.book.hud?.layers.find(item => item.id === hud.video.id);
  assert.ok(layer?.videoEvents?.ended && layer.videoEvents.failed);
  assert.equal(active.media.get('screen_film')?.asset.kind, 'video');
  assert.ok(active.book.uiEvents!.entries.every(entry => entry.graphId !== title.graph.id));
  parsed.gameRuntime!.objects.push({ id: 'screen_owner', name: '放映机', enabled: false, uiObjectId: hud.video.objectId!, components: [] });
  const hidden = direct();
  assert.deepEqual([...hidden.diagnostics, ...hidden.warnings], []);
  assert.equal(hidden.book.hud, undefined);
  assert.equal(hidden.media.has('screen_film'), false);
  assert.equal(hidden.media.has('screen_art'), false);
  assert.ok(hidden.book.uiEvents!.entries.every(entry => entry.graphId !== hud.graph.id && entry.graphId !== title.graph.id));
  assert.equal(hidden.book.nodes[callId]?.kind, 'gamePage');
  assert.equal(hidden.media.get('signal_once')?.asset.kind, 'video');
});

test('结束页支持视频显示、控制与两种回调，保留重新开始操作，停用后跳过整页', () => {
  const { project } = videoProject();
  const pageId = 'ui:gameOver';
  project.ui.pages = { ...project.ui.pages, gameOver: { layout: 'custom' } };
  insertUiAuthoringObject(project, pageId, 'button', { text: '重新开始', action: 'start', y: .82 });
  const source = addControls(project, addVideo(project, pageId));
  const parsed = savedProject(project);
  const preview = () => compileGodotStory(parsed, { flowStart: 'title' }, 'ending-video');
  const { book, media, diagnostics, warnings } = preview();
  assert.deepEqual(diagnostics, []);
  const ending = book.title?.ending;
  assert.ok(ending);
  assert.ok(ending.items.some(item => item.button?.action === 'start'));
  assert.deepEqual(warnings, []);
  const layer = ending.items.find(item => item.id === source.video.id);
  assert.ok(layer?.kind === 'video' && book.uiEvents);
  const play = 'playUiVideo:' + source.video.id;
  assert.equal(ending.videoControls?.[play].componentId, source.video.id);
  assert.deepEqual(buttonFields(book.uiEvents.entries, ending.items, source, source.play), { [play]: false });
  for (const trigger of ['ended', 'failed'] as const) {
    assertSnapshot(eventProgram(book.uiEvents.entries, layer.videoEvents?.[trigger], source.graph, source[trigger]));
  }
  assert.ok(media.has('screen_film') && media.has('screen_art'));
  parsed.ui.disabledPages = ['gameOver'];
  assertUnsupported(godotUiEvents(parsed), source);
  const disabled = preview();
  assert.ok(!disabled.media.has('screen_film') && !disabled.media.has('screen_art'));
  assert.ok(!disabled.book.uiEvents?.entries.some(entry => entry.graphId === source.graph.id));
  assert.deepEqual([...disabled.diagnostics, ...disabled.warnings], []);
  assert.equal(disabled.book.title?.ending, undefined);
});
