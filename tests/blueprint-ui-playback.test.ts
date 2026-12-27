import assert from 'node:assert/strict';
import test from 'node:test';
import { spineFixtureAssets } from '../scripts/lib/ui-spine-fixture';
import { blueprintInputValue, blueprintNodeDefaults, blueprintNodeSummary, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import { blueprintCardSummary } from '../src/core/blueprint-card-summary';
import { captureBlueprintFragment } from '../src/core/blueprint-clipboard';
import { blueprintFragmentWarnings } from '../src/core/blueprint-clipboard-references';
import { prepareUiBlueprintMemberOperation, uiBlueprintObjectWireMenu } from '../src/core/blueprint-ui-object-menu';
import { initializeUiPlaybackNode, uiAnimationActions, uiObjectAnimations, uiPlaybackActions, uiPlaybackAnimation, uiPlaybackClips, uiPlaybackTargets } from '../src/core/blueprint-ui-playback';
import { validateBlueprints } from '../src/core/blueprint-validation';
import { addGameRuntimeUiObject } from '../src/core/game-runtime-ui';
import { createProject, type BlueprintNode } from '../src/core/model';
import { addUiAnimationTrack, createUiAnimationClip } from '../src/core/ui-animation-clips';
import { addUiAudioSource } from '../src/core/ui-audio-source';
import { createUiEventGraph, uiPageComponents } from '../src/core/ui-logic';
import { previewUiLogic } from '../src/core/ui-logic-preview';
import { addUiObjectComponent, insertUiObject } from '../src/core/ui-objects';
import { appendUiPageEventOperation } from '../src/core/ui-page-event-authoring';
import { uiOperationApplies } from '../src/core/ui-properties';

const pageId = 'media_page';
function fixture() {
  const project = createProject('测试播放目标');
  project.assets.push(...structuredClone(spineFixtureAssets.slice(0, 2)));
  project.ui.customPages.push({ id: pageId, name: '本页', modal: false, components: [] });
  const add = (page: string, alternate = false) => {
    const owner = insertUiObject(project, page, undefined, { name: '展台' });
    const video = addUiObjectComponent(project, page, owner.id, 'video', { name: '背景' });
    const spine = addUiObjectComponent(project, page, owner.id, 'spine', { name: '装饰', assetId: alternate ? 'rig_b' : 'rig_a',
      spine: { animation: alternate ? 'bounce' : 'quick', loop: alternate, autoplay: true } });
    return { owner, video, spine };
  };
  const other = add('ui:main', true);
  const create = (type: BlueprintNode['type'], selectedId?: string) => {
    const node = blueprintNodeDefaults(type);
    initializeUiPlaybackNode(project, { uiPageId: pageId }, node, selectedId);
    return node.properties;
  };
  return { project, add, other, create };
}

test('播放目标不跨页：优先选中组件或同对象成员，本页多个同名目标不代选', () => {
  const { project, add, other, create } = fixture();
  assert.ok(!create('playUiVideo').componentId);
  const universal = blueprintNodeDefaults('playSpine');
  initializeUiPlaybackNode(project, {}, universal);
  assert.equal(universal.properties.componentId, other.spine.id);
  const first = add(pageId);
  assert.equal(create('eventVideo').componentId, first.video.id);
  const second = add(pageId, true);
  assert.ok(!create('playSpine').componentId);
  assert.ok(!create('eventSpine', other.spine.id).componentId);
  assert.equal(create('pauseUiVideo', second.owner.id).componentId, second.video.id);
  assert.equal(create('stopUiVideo', first.spine.id).componentId, first.video.id);
  assert.equal(create('playSpine', first.spine.id).animation, 'quick');
  assert.equal(create('playSpine', second.owner.id).animation, 'bounce');
  const targets = uiPlaybackTargets(project, { uiPageId: pageId }, 'video');
  assert.deepEqual(targets.map(item => item.component.id), [first.video.id, second.video.id]);
  assert.deepEqual(targets.map(item => item.label), ['展台 / 背景 #1', '展台 / 背景 #2']);
});

test('系统页面按事件图所属方案选取目标；隐藏、失效和重复行均不回退到错误的组件', () => {
  const { project, other, add } = fixture();
  const page = 'ui:main', second = add(page);
  project.ui.instances = [{ id: 'alternate', name: '另一方案', components: [], hiddenComponentIds: [other.video.id] }];
  project.ui.activeInstanceId = 'alternate';
  const base = { uiPageId: page, uiInstanceId: 'base' }, alternate = { uiPageId: page, uiInstanceId: 'alternate' };
  assert.deepEqual(uiPlaybackTargets(project, base, 'video').map(item => item.component.id), [other.video.id, second.video.id]);
  assert.deepEqual(uiPlaybackTargets(project, { ...base, uiInstanceId: 'removed' }, 'video'), []);
  const event = blueprintNodeDefaults('eventVideo');
  initializeUiPlaybackNode(project, alternate, event);
  assert.deepEqual(event.properties, { componentId: second.video.id, trigger: 'ended', uiInstanceId: 'alternate' });
  second.owner.repeat = { source: 'saveSlots' };
  assert.match(uiPlaybackTargets(project, alternate, 'video')[0].problem ?? '', /重复行/);
  const invalid = blueprintNodeDefaults('playUiVideo');
  initializeUiPlaybackNode(project, base, invalid, second.owner.id);
  assert.ok(!invalid.properties.componentId);
  initializeUiPlaybackNode(project, base, invalid);
  assert.equal(invalid.properties.componentId, other.video.id);
});

test('页面操作列表采用本页唯一骨骼的设计动作与循环方式，新增第二个后不猜测', () => {
  const { project, add } = fixture();
  const first = add(pageId);
  const entry = appendUiPageEventOperation(project, pageId, 'show', 'playSpine');
  const added = (nodeId: string) => project.blueprints.find(item => item.id === entry.graphId)!.nodes.find(node => node.id === nodeId)!;
  assert.deepEqual(added(entry.nodeId).properties, { componentId: first.spine.id, animation: 'quick', loop: false, restart: true });
  const second = add(pageId, true);
  const next = appendUiPageEventOperation(project, pageId, 'show', 'playSpine', { ...entry, port: { nodeId: entry.nodeId, pinId: 'exec_out' } });
  assert.ok(!added(next.nodeId).properties.componentId);
  assert.ok(!added(next.nodeId).properties.animation);
  assert.equal(uiPlaybackAnimation(project, first.spine, 'swing'), 'swing');
  assert.equal(uiPlaybackAnimation(project, first.spine, 'bounce'), 'quick');
  assert.equal(uiPlaybackAnimation(project, second.spine, 'quick'), 'bounce');
  assert.equal(uiPlaybackAnimation(project, { ...first.spine, spine: undefined }), 'swing');
  assert.equal(uiPlaybackAnimation(project, { ...first.spine, assetId: 'missing' }), '');
});

test('对象拖线和组件输出共用播放操作，继续、重播和调速节点保留正确的参数与连线', () => {
  const { project, add } = fixture();
  const { owner, video, spine } = add(pageId);
  const audio = addUiAudioSource(project, pageId, owner.id);
  const graph = createBlueprintGraph('ui', '播放控制');
  graph.uiPageId = pageId;
  project.blueprints.push(graph);
  const getter = blueprintNodeDefaults('getUiObject');
  getter.properties = { pageId, objectId: owner.id };
  graph.nodes.push(getter);
  const origin = { nodeId: getter.id, direction: 'output' as const, pinId: 'object' };
  const menu = uiBlueprintObjectWireMenu(project, graph, origin)!;
  function operation(id: string, operationId: string) {
    const choice = menu.groups.find(group => group.id === id)?.items().find(item => item.via.operationId === operationId);
    assert.ok(choice, operationId);
    const plan = prepareUiBlueprintMemberOperation(project, graph, origin, choice.via);
    assert.deepEqual(plan.links.map(link => [link.fromNodeId, link.toNodeId, link.toPinId]), [[getter.id, plan.member.id, 'object'], [plan.member.id, plan.operation.id, 'componentId']]);
    assert.equal(plan.operation.properties.componentId, undefined);
    const direct = uiBlueprintObjectWireMenu(project, plan.graph, { nodeId: plan.member.id, direction: 'output', pinId: 'component' });
    assert.deepEqual(direct?.choices.find(item => item.id === operationId)?.properties, choice.properties);
    return plan;
  }
  assert.equal(operation(video.id, 'playUiVideo:restart').operation.properties.restart, true);
  assert.equal(operation(video.id, 'playUiVideo').operation.properties.restart, false);
  assert.equal(operation(spine.id, 'setSpineSpeed').operation.properties.speed, 1);
  assert.deepEqual(operation(spine.id, 'playSpine').operation.properties, { animation: 'quick', loop: false, restart: true });
  const replay = operation(audio.id, 'playAudio:restart');
  assert.equal(replay.operation.properties.restart, true);
  assert.match(blueprintCardSummary(project, replay.graph, replay.operation)!, /沿用组件素材 · 从头播放/);
  assert.equal(operation(audio.id, 'playAudio').operation.properties.restart, false);
  assert.equal(operation(audio.id, 'pauseAudio').operation.properties.paused, true);
  assert.equal(operation(audio.id, 'stopAudio').operation.type, 'stopAudio');
  for (const plan of [operation(video.id, 'pauseUiVideo:resume'), operation(spine.id, 'pauseSpine:resume'), operation(audio.id, 'pauseAudio:resume')]) {
    assert.equal(plan.operation.properties.paused, false);
    assert.match(blueprintNodeSummary(project, plan.graph, plan.operation), /继续/);
    assert.match(blueprintCardSummary(project, plan.graph, plan.operation) ?? '', /继续/);
    const source = blueprintNodeDefaults('literal');
    source.pins[0].dataType = 'boolean'; source.properties.value = true;
    plan.graph.nodes.push(source);
    assert.equal(connectBlueprintPins(plan.graph, source.id, 'value', plan.operation.id, 'paused'), undefined);
    assert.doesNotMatch(blueprintNodeSummary(project, plan.graph, plan.operation), / · 继续$/);
    assert.match(blueprintCardSummary(project, plan.graph, plan.operation) ?? '', /暂停 来自：/);
  }
});

test('音源按能力筛选：常驻音源可以手选但不替本页自动播放，普通对象和重复行不能冒充音源', () => {
  const { project, other, add, create } = fixture();
  const persistent = addGameRuntimeUiObject(project, '跨页环境音');
  const resident = addUiAudioSource(project, project.gameRuntime!.pageId!, persistent.root.id);
  addUiAudioSource(project, 'ui:main', other.owner.id);
  assert.ok(!create('stopAudio').componentId);
  const first = add(pageId), second = add(pageId);
  const speaker = addUiAudioSource(project, pageId, first.owner.id);
  assert.equal(first.owner.kind, speaker.kind);
  assert.ok(uiOperationApplies(project, speaker, 'playAudio'));
  assert.ok(!uiOperationApplies(project, speaker, 'animateUiProperty'));
  assert.ok(!uiOperationApplies(project, first.owner, 'playAudio'));
  assert.equal(create('playAudio').componentId, speaker.id);
  const another = addUiAudioSource(project, pageId, second.owner.id);
  const targets = uiPlaybackTargets(project, { uiPageId: pageId }, 'audio');
  assert.deepEqual(targets.map(item => item.component.id), [speaker.id, another.id, resident.id]);
  assert.match(targets[2].label, /常驻/);
  assert.match(targets[0].label, /#1/);
  assert.equal(uiPlaybackTargets(project, { uiPageId: project.gameRuntime!.pageId }, 'audio').length, 1);
  assert.ok(!create('pauseAudio').componentId);
  assert.equal(create('pauseAudio', first.spine.id).componentId, speaker.id);
  assert.equal(create('stopAudio', second.owner.id).componentId, another.id);
  second.owner.repeat = { source: 'saveSlots' };
  assert.match(uiPlaybackTargets(project, { uiPageId: pageId }, 'audio')[1].problem!, /重复行/);
  assert.ok(!create('playAudio', another.id).componentId);
  assert.ok(!uiPlaybackTargets(project, { uiPageId: pageId }, 'preset').some(item => item.component.audioSource));
  assert.ok(!create('playUiAnimationPreset', speaker.id).componentId);
  assert.equal(create('playUiAnimationPreset', first.video.id).componentId, first.video.id);
});

test('音频接线优先于节点残留值，常驻跨页复制不误报，错误的固定成员连线能在作者侧诊断', () => {
  const { project, add } = fixture();
  const { root } = addGameRuntimeUiObject(project, '环境音');
  const resident = addUiAudioSource(project, project.gameRuntime!.pageId!, root.id);
  const { owner, video } = add(pageId);
  const graph = createUiEventGraph(project, pageId, '检查音源');
  const audio = blueprintNodeDefaults('playAudio');
  audio.properties.componentId = resident.id;
  graph.nodes.push(audio);
  const fragment = captureBlueprintFragment(project, graph, [audio.id]);
  assert.deepEqual(blueprintFragmentWarnings(project, { ...graph, uiPageId: 'ui:main' }, fragment), []);
  assert.ok(!validateBlueprints(project).some(issue => issue.nodeId === audio.id));
  const getter = blueprintNodeDefaults('getUiObject'), member = blueprintNodeDefaults('getUiObjectComponent');
  getter.properties = { pageId, objectId: owner.id };
  member.properties = { pageId, memberId: video.id, memberKind: video.kind };
  graph.nodes.push(getter, member);
  assert.equal(connectBlueprintPins(graph, getter.id, 'object', member.id, 'object'), undefined);
  assert.equal(connectBlueprintPins(graph, member.id, 'component', audio.id, 'componentId'), undefined);
  assert.ok(validateBlueprints(project).some(issue => issue.nodeId === audio.id && issue.message.includes('音频播放组件')));
  const speaker = addUiAudioSource(project, pageId, owner.id);
  Object.assign(member.properties, { memberId: speaker.id, memberKind: speaker.kind });
  assert.ok(!validateBlueprints(project).some(issue => issue.nodeId === audio.id && issue.message.includes('音频播放组件')));
});

test('命名动画按页面、方案和对象轨道定位，关联多个成员只列一次，存在歧义不默认取第一条', () => {
  const { project, add, other, create } = fixture();
  const first = add(pageId), second = add(pageId);
  const foreign = createUiAnimationClip(project, 'ui:main');
  addUiAnimationTrack(foreign, other.owner, 'x');
  assert.ok(!create('playUiAnimation').animationId);
  const slide = createUiAnimationClip(project, pageId);
  addUiAnimationTrack(slide, first.owner, 'x');
  addUiAnimationTrack(slide, first.video, 'opacity');
  assert.equal(create('playUiAnimation').animationId, slide.id);
  const fade = createUiAnimationClip(project, pageId);
  addUiAnimationTrack(fade, second.spine, 'opacity');
  assert.ok(!create('playUiAnimation').animationId);
  assert.equal(create('stopUiAnimationPlayback', second.owner.id).animationId, fade.id);
  assert.equal(create('playUiAnimation', first.spine.id).animationId, slide.id);
  const clips = uiPlaybackClips(project, { uiPageId: pageId });
  assert.deepEqual(uiObjectAnimations(clips, { object: first.owner, members: [first.spine, first.video] }), [slide]);
  addUiAnimationTrack(fade, first.spine, 'opacity');
  assert.ok(!create('playUiAnimation', first.owner.id).animationId);
  assert.equal(create('playUiAnimation', first.spine.id).animationId, fade.id);
  assert.equal(create('playUiAnimation', first.video.id).animationId, slide.id);
  project.ui.instances = [{ id: 'alternate', name: '替代方案', components: [] }];
  project.ui.activeInstanceId = 'alternate';
  const alternate = createUiAnimationClip(project, 'ui:main');
  const scope = { uiPageId: 'ui:main', uiInstanceId: 'base' };
  assert.deepEqual(uiPlaybackClips(project, scope), [foreign]);
  assert.deepEqual(uiPlaybackClips(project, { uiPageId: 'ui:main' }), [alternate]);
  assert.deepEqual(uiPlaybackClips(project, { ...scope, uiInstanceId: 'deleted' }), []);
  const graph = createUiEventGraph(project, 'ui:main', '本方案动画');
  for (const type of ['playUiAnimation', 'stopUiAnimationPlayback'] as const) {
    const node = blueprintNodeDefaults(type);
    node.properties.animationId = foreign.id;
    graph.nodes.push(node);
    assert.ok(validateBlueprints(project).some(issue => issue.nodeId === node.id && issue.message.includes('界面方案')));
    assert.match(blueprintCardSummary(project, graph, node)!, /动画不属于/);
    assert.equal(node.properties.animationId, foreign.id);
  }
  project.ui.customPages = project.ui.customPages.filter(page => page.id !== pageId);
  assert.deepEqual(uiPlaybackClips(project, { uiPageId: pageId }), []);
  assert.ok(!uiPlaybackClips(project, {}).some(clip => clip.pageId === pageId));
});

test('页面显示事件通过统一入口获得音源与片段，在预演中使用组件素材并按快捷方向播放', () => {
  const project = createProject('站台广播');
  project.ui.customPages.push({ id: pageId, name: '站台', modal: false, components: [] });
  project.assets.push({ id: 'tone', name: '提示音', kind: 'audio', path: 'assets/tone.wav' });
  const owner = insertUiObject(project, pageId, undefined, { name: '广播面板', x: .1, y: .1 });
  const caption = addUiObjectComponent(project, pageId, owner.id, 'text', { text: '下一站' });
  const speaker = addUiAudioSource(project, pageId, owner.id);
  speaker.audioSource!.assetId = 'tone';
  const clip = createUiAnimationClip(project, pageId);
  addUiAnimationTrack(clip, caption, 'opacity').keys[1].value = 0;
  const start = appendUiPageEventOperation(project, pageId, 'show', 'playAudio');
  const motion = appendUiPageEventOperation(project, pageId, 'show', 'playUiAnimation', { ...start, port: { nodeId: start.nodeId, pinId: 'exec_out' } });
  const graph = project.blueprints.find(item => item.id === start.graphId)!;
  const audio = graph.nodes.find(node => node.id === start.nodeId)!, animation = graph.nodes.find(node => node.id === motion.nodeId)!;
  assert.equal(audio.properties.componentId, speaker.id);
  assert.equal(blueprintInputValue(audio, 'assetId'), '');
  assert.equal(animation.properties.animationId, clip.id);
  Object.assign(audio.properties, uiPlaybackActions(project, speaker).find(action => action.id === 'playAudio:restart')!.properties);
  const actions = uiAnimationActions(clip.id);
  assert.deepEqual(actions.map(action => action.id), ['forward', 'reverse', 'pingpong', 'stop']);
  for (const [mode, seconds, expected] of [['forward', .25, .75], ['reverse', .25, .25], ['pingpong', 1.75, .75]] as const) {
    Object.assign(animation.properties, actions.find(action => action.id === mode)!.properties);
    const view = previewUiLogic(project, uiPageComponents(project, pageId), pageId, {}, [{ kind: 'advance', seconds }], { timed: true });
    assert.equal(view.incomplete, false);
    assert.equal(Object.values(view.audioRequests).find(request => request.sourceId.endsWith(':' + speaker.id))?.assetId, 'tone');
    assert.equal(view.components.find(row => row.component.id === caption.id)?.component.style?.opacity, expected);
  }
});
