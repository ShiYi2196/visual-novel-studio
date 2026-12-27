import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { projectSchema, type Diagnostic } from '../src/core/model';
import { createUiEventGraph, ensureUiVideoEvent } from '../src/core/ui-logic';
import { uiObjectComponentOptions } from '../src/core/ui-objects';
import { validateProject } from '../src/core/validate';
import { compileGodotStory } from '../src/runtime/godot-story';
import { godotUiEvents } from '../src/runtime/godot-ui-events';
import { projectGodotPage } from '../src/runtime/godot-ui-page';
import { controlledVideoGamePage, videoGamePage } from './fixtures/godot-ui-page-video';

test('作者可在普通对象添加循环视频，同源实例共用物料，保留各自布局、循环和封面', () => {
  const { project, page, callId, left, stretch, contain, cover } = videoGamePage();
  const option = uiObjectComponentOptions(project, page.id, left.id).find(item => item.kind === 'video');
  assert.ok(option && option.name === '循环视频' && !option.problem);
  assert.equal(stretch.assetId, 'signal');
  const parsed = projectSchema.parse(project);
  assert.deepEqual(validateProject(parsed).filter(item => item.severity === 'error'), []);
  const before = structuredClone(parsed);
  const { book, diagnostics, warnings, media } = compileGodotStory(parsed, {}, 'page-video');
  assert.deepEqual([...diagnostics, ...warnings], []);
  assert.deepEqual(parsed, before);
  const call = book.nodes[callId];
  assert.ok(call?.kind === 'gamePage');
  const videos = call.page.layers.filter(layer => layer.kind === 'video');
  assert.equal(videos.length, 3);
  assert.ok(videos.every(layer => layer.assetId === 'signal' && !layer.states && !layer.button));
  const first = videos.find(layer => layer.id === stretch.id)!;
  const once = videos.find(layer => layer.id === contain.id)!;
  const last = videos.find(layer => layer.id === cover.id)!;
  assert.deepEqual([first.loop, first.style.imageFit, first.frame.width, first.frame.height], [true, 'stretch', 320, 180]);
  assert.deepEqual(first.gates?.[0].parameters, ['show_screen']);
  assert.deepEqual([once.loop, once.posterId, once.style.imageFit], [false, 'cover_art', 'contain']);
  assert.ok(last.loop && last.frame.layoutId && last.style.imageFit === 'cover');
  assert.equal(media.get('signal')?.asset.kind, 'video');
  assert.equal(media.get('cover_art')?.asset.kind, 'image');
  assert.equal([...media.values()].filter(item => item.asset.kind === 'video').length, 1);
});

test('缺少玩家分支图的页面和确认框跳过视频，普通游戏页静态隐藏、停用、全透明的控件不收集物料', () => {
  const { project, page, stretch, contain, cover } = videoGamePage();
  for (const purpose of ['flowchart', 'confirmation'] as const) {
    const warnings: Diagnostic[] = [], media: string[] = [];
    const view = projectGodotPage(project, page.id, purpose, id => media.push(id), warnings);
    const layers = view.layers(view.rows);
    assert.ok(!layers.some(layer => layer.kind === 'video'));
    assert.ok(warnings.some(issue => issue.ui?.componentId === stretch.id && issue.message.includes('暂不支持')));
    assert.ok(!media.includes('signal') && !media.includes('cover_art'));
  }
  stretch.style = { opacity: 0 };
  contain.visible = false;
  cover.active = false;
  const hidden = compileGodotStory(project, {}, 'hidden-video');
  assert.deepEqual(hidden.diagnostics, []);
  assert.ok(!hidden.media.has('signal') && !hidden.media.has('cover_art'));
});

test('普通游戏页可以修改视频组件显隐，但不能把视频专用属性当作通用属性写入', () => {
  const { project, page, callId, contain } = videoGamePage();
  const graph = project.blueprints.find(item => item.uiPageId === page.id)!;
  const entry = graph.nodes.find(node => node.type === 'event')!;
  contain.visible = false;
  const show = blueprintNodeDefaults('setUiProperty');
  show.properties = { componentId: contain.id, property: 'visible', value: true };
  graph.nodes.push(show);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, entry.id, 'exec', show.id, 'exec_in'), undefined);
  const result = compileGodotStory(project, {}, 'show-video');
  assert.deepEqual([...result.diagnostics, ...result.warnings], []);
  const call = result.book.nodes[callId];
  assert.ok(call?.kind === 'gamePage');
  assert.equal(call.page.pageProperties?.['visible:' + contain.id].initial, false);
  assert.ok(call.page.layers.find(layer => layer.id === contain.id)?.gates?.length);
  show.properties.property = 'videoLoop';
  synchronizeBlueprintSignatures(project);
  const invalid = compileGodotStory(project, {}, 'change-video');
  assert.ok(invalid.diagnostics.some(issue => issue.nodeId === callId && /暂不支持修改.*视频循环播放/.test(issue.message)));
});

test('视频素材参数可动态换源，其他未支持属性仍保留诊断，只编译接了执行线的视频事件', () => {
  const { project, page, callId, stretch, contain } = videoGamePage();
  project.variables.push({ id: 'film', name: '影片', type: 'asset', assetKind: 'video', initial: 'signal', persistent: false });
  stretch.assetParameterId = 'film';
  contain.propertyControls = { videoLoop: { mode: 'follow', parameterId: 'show_screen' } };
  const graph = project.blueprints.find(item => item.uiPageId === page.id)!;
  const ended = ensureUiVideoEvent(project, graph, contain.id, page.id, 'ended');
  ensureUiVideoEvent(project, graph, contain.id, page.id, 'failed');
  const stop = blueprintNodeDefaults('stopUiVideo');
  stop.properties.componentId = contain.id;
  graph.nodes.push(stop);
  assert.equal(connectBlueprintPins(graph, ended.id, 'exec', stop.id, 'exec_in'), undefined);
  const { diagnostics, warnings, book } = compileGodotStory(project, {}, 'video-warnings');
  assert.deepEqual(diagnostics, []);
  assert.doesNotMatch(warnings.filter(item => item.ui?.componentId === stretch.id).map(item => item.message).join(' '), /视频参数/);
  const messages = warnings.filter(item => item.ui?.componentId === contain.id).map(item => item.message).join(' ');
  assert.match(messages, /视频循环播放关联不可用/);
  assert.doesNotMatch(messages, /视频播放结束时|视频播放失败时/);
  const call = book.nodes[callId];
  assert.ok(call?.kind === 'gamePage');
  const video = call.page.layers.find(layer => layer.id === contain.id)!;
  assert.equal(video.loop, false);
  assert.equal(video.videoEvents?.ended?.length, 1);
  assert.equal(video.videoEvents?.failed, undefined);
  assert.deepEqual(call.page.videoControls?.['stopUiVideo:' + contain.id], { componentId: contain.id, operation: 'stop' });
  const dynamic = call.page.layers.find(layer => layer.id === stretch.id)!;
  assert.equal(dynamic.assetId, 'signal');
  assert.equal(dynamic.bindings?.video?.initial, 'signal');
});

test('本页视频指令复用组件引用、开关联线和页面事务，两个事件均能读取对应快照', () => {
  const { project, callId, contain, stretch, cover } = controlledVideoGamePage();
  const parsed = projectSchema.parse(project);
  assert.deepEqual(validateProject(parsed).filter(item => item.severity === 'error'), []);
  const original = structuredClone(parsed);
  const { book, diagnostics, warnings } = compileGodotStory(parsed, {}, 'video-control');
  assert.deepEqual([...diagnostics, ...warnings], []);
  assert.deepEqual(parsed, original);
  const call = book.nodes[callId];
  assert.ok(call?.kind === 'gamePage');
  const { page } = call;
  assert.deepEqual(Object.values(page.videoControls!).map(control => control.operation).sort(), ['pause', 'play', 'stop']);
  assert.ok(Object.values(page.videoControls!).every(control => control.componentId === contain.id));
  assert.equal(page.pageProperties, undefined);
  const program = (entry: number) => book.uiEvents!.entries[entry];
  assert.match(JSON.stringify(program(page.keys!.P[0])), /show_screen/);
  assert.equal(program(page.keys!.T[0]).blocks.flatMap(block => block.statements).filter(statement => statement.kind === 'effect').length, 3);
  const handlers = page.layers.find(layer => layer.id === contain.id)!.videoEvents!;
  assert.notDeepEqual(handlers.ended, handlers.failed);
  for (const indices of [handlers.ended!, handlers.failed!]) {
    assert.equal(indices.length, 1);
    assert.deepEqual(program(indices[0]).inputTypes, { 'video:assetId': 'asset', 'video:position': 'number', 'video:duration': 'number',
      'video:durationKnown': 'boolean', 'video:error': 'string' });
  }
  assert.equal(page.layers.find(layer => layer.id === stretch.id)?.videoEvents, undefined);
  assert.equal(page.layers.find(layer => layer.id === cover.id)?.videoEvents?.ended?.length, 1);
});

test('按声明顺序绑定同一视频的多图入口，隔离其他方案、用途和失效的对象引用', () => {
  const { project, page, graph, contain, member, callId } = controlledVideoGamePage();
  const extra = createUiEventGraph(project, page.id, '放映反馈');
  const entry = ensureUiVideoEvent(project, extra, contain.id, page.id, 'failed');
  const stop = blueprintNodeDefaults('stopUiVideo');
  stop.properties.componentId = contain.id;
  extra.nodes.push(stop);
  assert.equal(connectBlueprintPins(extra, entry.id, 'exec', stop.id, 'exec_in'), undefined);
  const events = godotUiEvents(project);
  const triggers = () => events.videoTriggers(page.id, contain.id, assert.fail);
  assert.throws(() => events.bind(page.id, [{ graphId: extra.id, nodeId: entry.id }], 'failed'), /视频事件/);
  assert.throws(() => events.bind(page.id, [{ graphId: graph.id }]), /视频播放操作/);
  assert.equal(events.data(), undefined);
  const indices = events.forGamePage(triggers)!.failed!;
  assert.deepEqual(indices.map(index => events.data()!.entries[index].graphId), [graph.id, extra.id]);
  entry.properties.uiInstanceId = 'inactive';
  const scoped = godotUiEvents(project);
  assert.equal(scoped.forGamePage(() => scoped.videoTriggers(page.id, contain.id, assert.fail))?.failed?.length, 1);
  member.properties.memberId = 'missing';
  const result = compileGodotStory(project, {}, 'video-missing-member');
  assert.ok(result.diagnostics.some(issue => issue.nodeId === callId && issue.message.includes('视频组件')));
});

test('普通游戏页的已连线视频事件丢失目标时，诊断仍定位到调用节点', () => {
  const { project, graph, callId, contain } = controlledVideoGamePage();
  const failed = graph.nodes.find(node => node.type === 'eventVideo' && node.properties.componentId === contain.id && node.properties.trigger === 'failed')!;
  failed.properties.componentId = 'missing_video';
  const { diagnostics } = compileGodotStory(project, {}, 'missing-video-event');
  assert.ok(diagnostics.some(issue => issue.nodeId === callId && /找不到视频控件.*missing_video/.test(issue.message)));
});

test('单次播放结束可以直接关闭游戏页，循环边界不能作为唯一退出途径', () => {
  const { project, page, callId, contain } = videoGamePage();
  const graph = project.blueprints.find(item => item.uiPageId === page.id)!;
  const ended = ensureUiVideoEvent(project, graph, contain.id, page.id, 'ended');
  const close = graph.nodes.find(node => node.type === 'closeUiPage')!;
  for (const button of page.components.filter(item => item.kind === 'button')) button.visible = false;
  assert.equal(connectBlueprintPins(graph, ended.id, 'exec', close.id, 'exec_in'), undefined);
  const once = compileGodotStory(project, {}, 'video-close');
  assert.deepEqual([...once.diagnostics, ...once.warnings], []);
  contain.loop = true;
  assert.ok(compileGodotStory(project, {}, 'loop-close').diagnostics.some(issue => issue.nodeId === callId && issue.message.includes('退出操作')));
});

test('错类型视频和无效封面沿用媒体检查，缺少来源时保留可显示的封面', () => {
  const { project, callId, contain } = videoGamePage();
  contain.assetId = 'cover_art';
  const wrong = compileGodotStory(project, {}, 'wrong-video');
  assert.ok(wrong.diagnostics.some(issue => issue.nodeId === callId && /视频素材.*类型不符/.test(issue.message)));
  delete contain.assetId;
  const fallback = compileGodotStory(project, {}, 'poster-only');
  const call = fallback.book.nodes[callId];
  assert.ok(call?.kind === 'gamePage');
  assert.ok(fallback.warnings.some(issue => issue.ui?.componentId === contain.id && issue.message.includes('仅显示封面')));
  assert.equal(call.page.layers.find(layer => layer.id === contain.id)?.posterId, 'cover_art');
  contain.posterId = 'unknown';
  assert.ok(compileGodotStory(project, {}, 'missing-poster').diagnostics.some(issue => issue.assetId === 'unknown'));
});
