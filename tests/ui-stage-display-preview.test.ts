import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, type UiComponent } from '../src/core/model';
import { previewUiLogic } from '../src/core/ui-logic-preview';
import { withUiStageDisplayActive } from '../src/core/ui-stage-display';
import { createUiStageSampleCache, uiStagePlan, uiStagePreviewOutlet, uiStageStorySample } from '../src/core/ui-stage-preview';
import { createVisualObject } from '../src/core/visual-object';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { connectPageToButton, createCustomUiPage } from '../src/core/game-flow';
import { createUiEventGraph, ensureUiClickEvent } from '../src/core/ui-logic';
import { addUiObjectStageDisplay, insertUiObject } from '../src/core/ui-objects';
import { addUiSystemPresenter } from '../src/core/ui-system-presenter-authoring';

function fixture() {
  const project = createProject('接收舞台样例');
  const line = project.nodes.find(node => node.kind === 'passage')!.lines[0];
  line.text = '收到现场画面。';
  line.actions = [{ kind: 'background', assetId: 'green', transition: 'none' }, { kind: 'sound', assetId: 'chime' }];
  const frame: UiComponent = { id: 'frame', page: 'say', kind: 'panel', text: '', x: .25, y: .15, width: .5, height: .3, objectRoot: true };
  const target: UiComponent = { ...frame, id: 'out', objectRoot: undefined, objectId: frame.id, stageDisplay: { version: 1, fit: 'contain' } };
  const script: UiComponent = { ...frame, id: 'logic', controller: { version: 1, routes: [{ kind: 'stageDisplay', targetId: target.id }] } };
  project.ui.components = [frame, target, script];
  return { project, target, script };
}

test('uppermost wired page owns the preview even while its object is hidden; closing hands back without selecting a spare', () => {
  const { target } = fixture(), lower = withUiStageDisplayActive(target), upper = withUiStageDisplayActive({ ...target, id: 'other' });
  const layers = [
    { instance: 1, hidden: false, components: [{ component: lower, visible: true }] },
    { instance: 2, hidden: false, components: [{ component: upper, visible: false }] },
    { instance: 3, hidden: false, components: [{ component: target, visible: true }] },
  ];
  assert.deepEqual(uiStagePreviewOutlet(layers), { instance: 2, componentId: 'other' });
  layers[1].hidden = true;
  assert.deepEqual(uiStagePreviewOutlet(layers), { instance: 1, componentId: 'out' });
  layers[0].hidden = true;
  assert.equal(uiStagePreviewOutlet(layers), undefined);
});

test('story host shows one visual sample without repeating line audio; an explicit UI sound still runs', () => {
  const { project, target, script } = fixture();
  const preview = () => previewUiLogic(project, project.ui.components, 'ui:say');
  const connected = preview();
  assert.deepEqual(connected.stageOutlet, { instance: connected.layers[0].instance, componentId: target.id });
  assert.equal(connected.stage.sample.state.backgroundId, 'green');
  assert.deepEqual(connected.stage.audio, []);
  const before = uiStageStorySample(project);
  const events = uiStagePlan([{ at: 0, action: { kind: 'sound', assetId: 'click' } }, { at: 1, action: { kind: 'background', assetId: 'gold', transition: 'none' } }], 2, before);
  assert.deepEqual(events.audio.map(sound => sound.id), ['click']);
  assert.equal(events.sample.state.backgroundId, 'gold');
  assert.equal(before.backgroundId, 'green');
  const title = previewUiLogic(project, project.ui.components, 'ui:say', {}, [], { host: 'title' });
  assert.equal(title.stage.sample.state.backgroundId, undefined);
  assert.equal(title.stageOutletReady, false);
  assert.deepEqual(title.stage.audio, []);
  script.controller!.routes = [];
  assert.equal(preview().stageOutlet, undefined);
  assert.equal(preview().stage.sample.state.backgroundId, undefined);
});

test('the preview clock reuses the same visual seed; a new project revision gets its new first line', () => {
  const { project } = fixture(), cache = createUiStageSampleCache();
  const original = cache(project), edited = structuredClone(project);
  edited.nodes.find(node => node.kind === 'passage')!.lines[0].actions = [{ kind: 'background', assetId: 'new', transition: 'none' }];
  assert.equal(cache(project), original);
  assert.equal(cache(edited).backgroundId, 'new');
  assert.equal(cache(project).backgroundId, 'green');
});

test('a video nested inside a sampled story composition cannot replay its audio through the UI preview clock', () => {
  const { project } = fixture(), group = createVisualObject('group');
  const movie = createVisualObject('video', 'clip');
  group.children = [movie]; group.persistent = true;
  project.nodes.find(node => node.kind === 'passage')!.lines[0].actions.push(group);
  assert.equal(uiStageStorySample(project).visuals.get(group.instanceId)?.object.children?.[0].muted, true);
  assert.notEqual(movie.muted, true);
});

test('a title-host receiver renders only its own page-instance event and reopening cannot leak its previous image', () => {
  const project = createProject('测试标题宿主');
  const page = createCustomUiPage(project, '剧场'), close = page.components.find(component => component.kind === 'button')!;
  const button: UiComponent = { id: 'open', kind: 'button', page: 'main', text: '打开', x: 0, y: 0, width: .1, height: .1 };
  project.ui.components = [button];
  const play = { ...button, page: 'custom' as const, id: 'show' }; page.components.push(play);
  const host = insertUiObject(project, page.id);
  addUiSystemPresenter(project, page.id, host.id, 'say', false);
  const target = addUiObjectStageDisplay(project, page.id, host.id);
  assert.equal(target.stageDisplay?.source, 'story');
  project.assets.push({ id: 'curtain', name: '幕布', kind: 'image', path: 'curtain.png' });
  connectPageToButton(project, page.id, 'ui:main', button.id, 'replace', false, true);
  const graph = createUiEventGraph(project, page.id, '舞台事件'), event = ensureUiClickEvent(project, graph, play.id, page.id);
  const background = blueprintNodeDefaults('showBackground'); background.properties = { assetId: 'curtain', transition: 'none' };
  graph.nodes.push(background); synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, event.id, 'exec', background.id, 'exec_in'), undefined);
  const replay = (...ids: string[]) => previewUiLogic(project, project.ui.components, 'ui:main', {}, ids.map(componentId => ({ kind: 'click', componentId })), { host: 'title', timed: true });
  const first = replay(button.id);
  assert.equal(first.stageOutlet?.componentId, target.id);
  assert.equal(first.stageOutletReady, false);
  const shown = replay(button.id, play.id);
  assert.equal(shown.stageOutletReady, true);
  assert.equal(shown.stage.sample.state.backgroundId, 'curtain');
  const closed = replay(button.id, play.id, close.id);
  assert.equal(closed.pageId, 'ui:main');
  assert.equal(closed.stage.sample.state.backgroundId, undefined);
  const reopened = replay(button.id, play.id, close.id, button.id);
  assert.notEqual(reopened.stageOutlet?.instance, first.stageOutlet?.instance);
  assert.equal(reopened.stageOutlet?.componentId, target.id);
  assert.equal(reopened.stageOutletReady, false);
  assert.equal(reopened.stage.sample.state.backgroundId, undefined);
});
