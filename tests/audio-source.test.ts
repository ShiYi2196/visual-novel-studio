import assert from 'node:assert/strict';
import test from 'node:test';
import { createAuthoringProject, createProject, projectSchema } from '../src/core/model';
import { createAudioSourcePlayback } from '../src/core/audio-source-playback';
import { audioSourceSchema, audioSourceNodeTypes } from '../src/core/audio-source-schema';
import { addUiAudioSource, audioSourceProblems } from '../src/core/ui-audio-source';
import { insertUiObject } from '../src/core/ui-objects';
import { createUiPrefab, instantiateUiPrefab } from '../src/core/ui-prefab';
import { captureUiSelection, pasteUiSelection } from '../src/core/ui-component-clipboard';
import { collectReferences, componentShape } from '../src/core/project-references';
import { pageAndBindingFormat } from '../src/core/project-format';
import { planResourceShare, mergeResourceShare } from '../src/core/resource-share';
import { uiPropertyApplies } from '../src/core/ui-properties';
import { applyUiDesignProperty, readUiDesignProperty } from '../src/core/ui-design-properties';
import { previewAudioAt, previewAudioGain } from '../src/core/preview-audio';
import { appendUiPreviewEvent, previewUiLogic, uiPreviewInputCount, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { audioLatencyFixture, audioLifecycleFixture, audioSourceFixture } from '../scripts/lib/audio-source-fixture';
import { validateProject } from '../src/core/validate';
import { blueprintNodeDefaults } from '../src/core/blueprint';

function fixture() {
  const project = createProject('多音源');
  project.assets.push({ id: 'tone', name: '提示音', kind: 'audio', path: 'assets/tone.wav' });
  const root = insertUiObject(project, 'ui:main', undefined, { name: '声音' });
  const source = addUiAudioSource(project, 'ui:main', root.id);
  source.audioSource!.assetId = 'tone';
  return { project, root, source };
}

test('音源只在实际使用时升级，退役页面字段明确拒绝，默认工程只有一个常驻背景源', () => {
  const plain = createProject(); assert.equal(pageAndBindingFormat(plain), 1);
  const { project, source } = fixture();
  assert.equal(pageAndBindingFormat(project), 48); projectSchema.parse(project);
  for (const field of ['pageAudio', 'pageSound']) assert.equal(projectSchema.safeParse({ ...project, ui: { ...project.ui, components: project.ui.components.map(component => component.id === source.id ? { ...component, [field]: { version: 1 } } : component) } }).success, false);
  assert.equal(projectSchema.safeParse({ ...plain, ui: { ...plain.ui, menuMusicId: 'tone' } }).success, false);
  const authored = createAuthoringProject();
  const background = authored.ui.customPages.flatMap(page => page.components).filter(component => component.audioSource?.background);
  assert.equal(background.length, 1); assert.equal(background[0].audioSource!.autoplay, false);
  assert.deepEqual(audioSourceProblems(authored), []);
});

test('音源设计字段使用同一属性协议，不提供无效外观，引用可复制及跨项目重映射', () => {
  const { project, root, source } = fixture();
  for (const property of ['audioAsset', 'audioLoop', 'audioVolume', 'audioFadeIn', 'audioFadeOut'] as const) assert.equal(uiPropertyApplies(source, property), true);
  for (const property of ['visible', 'opacity', 'regionWidth', 'background'] as const) assert.equal(uiPropertyApplies(source, property), false);
  applyUiDesignProperty(project, source, 'audioVolume', .45);
  assert.equal(readUiDesignProperty(project, source, 'audioVolume').value, .45);
  assert.throws(() => applyUiDesignProperty(project, source, 'audioVolume', 2));
  assert.ok(collectReferences(source, componentShape).some(reference => reference.id === 'tone' && reference.kind === 'asset'));
  const clipboard = captureUiSelection(project, 'ui:main', [root.id]);
  pasteUiSelection(project, clipboard, 'ui:main');
  const prefab = createUiPrefab(project, 'ui:main', [root.id], '声音预制体');
  const first = instantiateUiPrefab(project, prefab.id, 'ui:preferences', {}), second = instantiateUiPrefab(project, prefab.id, 'ui:preferences', {});
  assert.notEqual(first, second); assert.deepEqual(audioSourceProblems(project), []);
  const sharing = planResourceShare(project, ['ui-page:ui:preferences']);
  assert.deepEqual(sharing.problems, []); assert.ok(sharing.data?.body.assets?.some(asset => asset.id === 'tone'));
  const merged = mergeResourceShare(createProject('接收'), sharing.data!, { replaceSystemPages: true }).project;
  const imported = merged.ui.components.find(component => component.audioSource);
  assert.ok(imported?.audioSource?.assetId); assert.ok(merged.assets.some(asset => asset.id === imported.audioSource!.assetId));
  projectSchema.parse(merged);
});

test('同素材完整请求不重播，修改音量或循环重播，终态反馈拒绝过期和重复', () => {
  const source = audioSourceSchema.parse({ version: 1, assetId: 'tone' });
  const audio = createAudioSourcePlayback();
  const first = audio.play('one', 'page:1', source, 0);
  assert.equal(audio.play('one', 'page:1', source, 1), first);
  const next = audio.play('one', 'page:1', source, 2, { volume: .4 });
  assert.equal(next.position, 0); assert.notEqual(next.revision, first.revision);
  assert.notEqual(next.playbackRevision, first.playbackRevision);
  assert.equal(audio.report({ ...first, status: 'completed' }, 3), false);
  assert.equal(audio.report({ ...next, status: 'completed' }, 3), true);
  assert.equal(audio.report({ ...next, status: 'completed' }, 3), false);
  assert.notEqual(audio.play('one', 'page:1', source, 4, { volume: .4 }).revision, next.revision);
  audio.play('two', 'page:2', source, 4);
  audio.close('page:1', 5); assert.ok(audio.requests.has('two'));
});

test('暂停与试听归还保留淡入进度，期间接管不恢复旧播放', () => {
  const source = audioSourceSchema.parse({ version: 1, assetId: 'tone', mixer: 'music', background: true, fadeIn: 10 });
  const audio = createAudioSourcePlayback();
  const first = audio.play('background', 'game', source, 0); audio.report({ ...first, status: 'started' }, 0);
  audio.pause('background', true, 2); const resumed = audio.pause('background', false, 5)!; audio.report({ ...resumed, status: 'started' }, 5);
  assert.equal(resumed.playbackRevision, first.playbackRevision);
  const event = previewAudioAt(audio.events, 5000)[0].source;
  assert.equal(previewAudioGain(5000, event.at, event.fade!, undefined, 0, undefined, event.fadeElapsed), .2);
  const hold = audio.holdBackground(6); hold.release(10);
  assert.equal(audio.requests.get('background')?.elapsed, 3);
  const restored = audio.requests.get('background')!;
  assert.equal(restored.playbackRevision, first.playbackRevision);
  assert.equal(restored.started, false);
  assert.equal(audio.report({ ...restored, status: 'started' }, 11), true);
  assert.equal(audio.requests.get('background')?.position, 3);
  assert.equal(audio.requests.get('background')?.at, 11);
  const stale = audio.holdBackground(11); audio.play('background', 'story', source, 12, { assetId: 'other' }); stale.release(14);
  assert.equal(audio.requests.get('background')?.assetId, 'other');
  assert.notEqual(audio.requests.get('background')?.playbackRevision, first.playbackRevision);
});

test('媒体结束反馈独立计数和去重，不挤占用户预演操作额度', () => {
  const event = { kind: 'audioReport' as const, sourceId: 'source', owner: 'page', revision: 1, assetId: 'tone', status: 'completed' as const };
  const events = appendUiPreviewEvent([], event);
  assert.equal(uiPreviewInputCount(events), 0); assert.equal(appendUiPreviewEvent(events, event), events);
});

test('自动播放与同一蓝图连续暂停恢复保留播放代次，重置重新建立请求', () => {
  const project = audioLifecycleFixture('预演播放周期');
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  const page = project.ui.customPages.find(page => page.id === 'audio_lab')!;
  const initial = previewUiLogic(project, page.components, page.id, {}, [], { timed: true });
  const first = Object.values(initial.audioRequests).find(request => request.background)!;
  assert.ok(first);
  const continued = previewUiLogic(project, page.components, page.id, {}, [
    { kind: 'audioReport', ...first, status: 'started' }, { kind: 'advance', seconds: 1 }, { kind: 'click', componentId: 'audio_button_cycle' },
  ], { timed: true }).audioRequests[first.sourceId];
  assert.equal(continued.paused, false);
  assert.equal(continued.playbackRevision, first.playbackRevision);
  assert.notEqual(continued.revision, first.revision);
  assert.equal(previewUiLogic(project, page.components, page.id, {}, [], { timed: true }).audioRequests[first.sourceId].position, 0);
});

test('验收工程和当前数据契约一致；背景源不能复制成两个默认源', () => {
  const project = projectSchema.parse(audioSourceFixture('合法音频验收'));
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  const page = project.ui.customPages.find(page => page.id === project.gameRuntime?.pageId)!;
  const background = page.components.find(component => component.audioSource?.background)!;
  page.components.push({ ...structuredClone(background), id: 'second_background' });
  assert.ok(audioSourceProblems(project).some(problem => problem.message.includes('只能指定一个')));
});

test('换音解码失败保留已成功播放的原曲和时钟，迟到失败不能回滚新请求', () => {
  const audio = createAudioSourcePlayback(), source = audioSourceSchema.parse({ version: 1, assetId: 'original', loop: true });
  const first = audio.play('source', 'page', source, 0);
  assert.equal(audio.report({ ...first, status: 'started' }, .1), true);
  const broken = audio.play('source', 'page', source, 2, { assetId: 'broken' });
  assert.equal(audio.report({ ...broken, status: 'failed' }, 3), true);
  assert.equal(audio.requests.get('source')?.assetId, 'original');
  assert.equal(audio.requests.get('source')?.position, 2.9);
  const next = audio.play('source', 'page', source, 4, { assetId: 'second' });
  assert.equal(audio.report({ ...broken, status: 'failed' }, 5), false);
  assert.equal(audio.requests.get('source'), next);
  assert.equal(appendUiPreviewEvent([{ ...first, kind: 'audioReport', status: 'started' }], { ...first, kind: 'audioReport', status: 'completed' }).length, 2);
});

test('页面音频操作允许常驻音源，其他页面音源与普通跨页组件仍拒绝', () => {
  for (const type of audioSourceNodeTypes) {
    const project = audioLatencyFixture('常驻音源目标');
    const background = project.ui.customPages.flatMap(page => page.components).find(component => component.audioSource?.background)!;
    const operation = project.blueprints.flatMap(graph => graph.nodes).find(node => node.type === 'playAudio' && node.properties.componentId === background.id)!;
    const defaults = blueprintNodeDefaults(type);
    Object.assign(operation, { type, pins: defaults.pins, properties: { ...defaults.properties, componentId: background.id } });
    assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
    operation.properties.componentId = 'audio_dual_source';
    assert.ok(validateProject(project).some(issue => issue.nodeId === operation.id && issue.message.includes('不属于此页面')));
    const property = blueprintNodeDefaults('getUiProperty');
    Object.assign(operation, { type: property.type, pins: property.pins, properties: { ...property.properties, componentId: background.id } });
    assert.ok(validateProject(project).some(issue => issue.nodeId === operation.id && issue.message.includes('不属于此页面')));
  }
});

test('音源以真实开始反馈起算淡入，宿主关闭保留配置的尾音', () => {
  const audio = createAudioSourcePlayback(), source = audioSourceSchema.parse({ version: 1, assetId: 'short', fadeIn: 2, fadeOut: .7 });
  const request = audio.play('source', 'page', source, 0);
  audio.report({ ...request, status: 'started' }, 1);
  const playing = previewAudioAt(audio.events, 1000)[0].source;
  assert.equal(playing.at, 1000); assert.equal(playing.offset, 0);
  assert.equal(previewAudioGain(1000, playing.at, playing.fade!), 0);
  audio.close('page', 2);
  assert.equal(previewAudioAt(audio.events, 2200).length, 1);
  assert.equal(previewAudioAt(audio.events, 2700).length, 0);
});

test('页面参数提供淡出值时，停用对象与关闭页面都使用实例值', () => {
  const project = audioSourceFixture('动态淡出');
  project.variables.push({ id: 'fade_time', name: '淡出', type: 'number', initial: 2, persistent: false }, { id: 'source_active', name: '启用', type: 'boolean', initial: true, persistent: false });
  const page = project.ui.customPages.find(page => page.id === 'audio_lab')!;
  page.components.find(component => component.id === 'audio_source_first')!.propertyControls = { audioFadeOut: { mode: 'follow', parameterId: 'fade_time' } };
  page.components.find(component => component.id === 'audio_owner_first')!.propertyControls = { active: { mode: 'follow', parameterId: 'source_active' } };
  const play: UiPreviewEvent = { kind: 'click', componentId: 'audio_button_play' };
  const sample = (events: UiPreviewEvent[]) => previewUiLogic(project, page.components, page.id, {}, events, { timed: true });
  for (const event of [{ kind: 'parameter', id: 'source_active', value: false }, { kind: 'key', key: 'K_ESCAPE' }] as UiPreviewEvent[]) {
    const stopped = sample([play, { kind: 'advance', seconds: .2 }, event]);
    assert.equal([...stopped.stage.audio].reverse().find(item => item.audioSource?.sourceId.endsWith(':audio_source_first') && !item.id)?.fade, 2000);
  }
});
