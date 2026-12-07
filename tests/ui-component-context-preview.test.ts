import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, type UiComponent } from '../src/core/model';
import { uiComponentContextProjectFormat } from '../src/core/project-format';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { baseConfirmationInterface } from '../src/core/ui-confirmation-schema';
import { createUiConfirmPreviewFixture } from '../scripts/lib/ui-confirm-preview-fixture';
import { uiStoryPlaybackFixture } from './fixtures/ui-story-playback';

const component = (id: string, kind: UiComponent['kind'], fields: Partial<UiComponent> = {}): UiComponent => ({ id, kind, page: 'custom', text: '', x: .1, y: .1, width: .3, height: .1, ...fields });
const click = (componentId: string, pageInstance?: number): UiPreviewEvent => ({ kind: 'click', componentId, pageInstance });

test('ordinary pages render global components without declaring system purposes or inventing a request', () => {
  const project = createProject('自由组合'); project.schemaVersion = uiComponentContextProjectFormat;
  project.ui.components = [];
  const components: UiComponent[] = [
    ...(['historyList', 'galleryGrid', 'musicTrackList', 'voiceCollection', 'flowchart', 'chapterList', 'staffRoll'] as const).map(kind => component(kind.toLowerCase(), kind)),
    component('title', 'text', { binding: 'title' }),
    component('volume', 'preference', { preference: 'musicVolume' }),
  ];
  project.ui.customPages = [{ id: 'library', name: '资料室', modal: false, components }];
  const before = structuredClone(project), state = previewUiLogic(project, components, 'library');
  assert.equal(state.incomplete, false);
  assert.equal(state.layers[0].systemRole, undefined);
  assert.equal(state.storyPlayback, undefined);
  assert.ok(state.layers[0].components.every(row => row.visible));
  assert.deepEqual(project, before);
});

test('context-only controls stay empty on ordinary and unrelated builtin pages instead of borrowing another host', () => {
  for (const page of ['custom', 'main', 'preferences'] as const) {
    const project = createProject('没有请求'); project.schemaVersion = uiComponentContextProjectFormat;
    const components: UiComponent[] = [
      ...(['choiceList', 'saveSlots', 'chapterTitle', 'keyboard'] as const).map(kind => component(kind.toLowerCase(), kind, { page })),
      component('speaker', 'text', { page, binding: 'speaker' }), component('dialogue', 'text', { page, binding: 'dialogue' }),
      component('advance', 'button', { page, action: 'advanceDialogue' }), component('accept', 'button', { page, action: 'confirmYes' }), component('reject', 'button', { page, action: 'confirmNo' }),
    ];
    const pageId = page === 'custom' ? 'ordinary' : 'ui:' + page;
    project.ui.components = page === 'custom' ? [] : components;
    project.ui.customPages = page === 'custom' ? [{ id: pageId, name: '普通页面', modal: false, components }] : [];
    const state = previewUiLogic(project, components, pageId, {}, [click('advance'), click('accept'), click('reject')], { host: 'story' });
    for (const id of ['choicelist', 'saveslots', 'chaptertitle', 'keyboard', 'speaker', 'dialogue']) assert.equal(state.components.find(row => row.component.id === id)?.visible, false, page + ':' + id);
    for (const id of ['advance', 'accept', 'reject']) assert.equal(state.components.find(row => row.component.id === id)?.state, 'disabled', page + ':' + id);
    assert.equal(state.closed, false); assert.deepEqual(state.clickFeedback, []); assert.deepEqual(state.pageResults, []);
    assert.equal(state.storyPlayback, undefined); assert.equal(state.incomplete, false);
  }
});

test('explicit story playback supplies the real dialogue request to an ordinary page without a presenter', () => {
  const project = uiStoryPlaybackFixture(); project.schemaVersion = uiComponentContextProjectFormat;
  const desk = project.ui.customPages[0], dialogue = project.ui.customPages.find(page => page.id === 'testimony_skin')!;
  delete dialogue.components[0].scriptBehaviors;
  dialogue.components.push(component('next_line', 'button', { action: 'advanceDialogue', y: .25 }));
  const ordinary = previewUiLogic(project, dialogue.components, dialogue.id, {}, [click('next_line')], { host: 'story' });
  assert.equal(ordinary.components.find(row => row.component.id === 'spoken')?.visible, false);
  assert.equal(ordinary.components.find(row => row.component.id === 'next_line')?.state, 'disabled');
  assert.equal(ordinary.storyPlayback, undefined);
  const events = [click('recall')];
  const opened = previewUiLogic(project, desk.components, desk.id, {}, events, { host: 'story' });
  const owner = opened.storyPlayback!.pageInstance;
  assert.equal(opened.storyData.dialogue, '锁芯有一道刮痕。');
  assert.equal(opened.layers.at(-1)?.systemRole, 'say');
  assert.equal(opened.components.find(row => row.component.id === 'spoken')?.visible, true);
  assert.notEqual(opened.components.find(row => row.component.id === 'next_line')?.state, 'disabled');
  const advanced = previewUiLogic(project, desk.components, desk.id, {}, [...events, click('next_line', owner)], { host: 'story' });
  assert.equal(advanced.storyData.dialogue, '窗边还有水渍。');
  const stale = previewUiLogic(project, desk.components, desk.id, {}, [...events, click('next_line', owner + 1)], { host: 'story' });
  assert.equal(stale.storyData.dialogue, '锁芯有一道刮痕。');
  assert.equal(opened.incomplete, false); assert.equal(advanced.incomplete, false);
});

test('same-template ordinary and confirmation instances do not share answer capability or stale tokens', () => {
  const { project, graph, prompt } = createUiConfirmPreviewFixture(); project.schemaVersion = uiComponentContextProjectFormat;
  const pageId = 'shared_dialog';
  const components = [component('ask_shared', 'button', { action: 'blueprint', blueprintId: graph.id }), component('shared_yes', 'button', { action: 'confirmYes', y: .3 })];
  project.ui.customPages = [{ id: pageId, name: '可复用布局', modal: true, opening: { presentation: 'overlay', wait: true, input: 'block' }, components }];
  (project.ui.pageInterfaces ??= {})[pageId] = baseConfirmationInterface(); prompt.properties.pageId = pageId;
  const sample = (events: UiPreviewEvent[] = []) => previewUiLogic(project, components, pageId, {}, events);
  const original = sample(), originalInstance = original.layers[0].instance;
  assert.equal(original.components.find(row => row.component.id === 'shared_yes')?.state, 'disabled');
  assert.equal(sample([click('shared_yes', originalInstance)]).closed, false);
  const openedEvents = [click('ask_shared')], opened = sample(openedEvents), requestedInstance = opened.layers.at(-1)!.instance;
  assert.notEqual(requestedInstance, originalInstance);
  assert.equal(opened.layers[0].components.find(row => row.component.id === 'shared_yes')?.state, 'disabled');
  assert.notEqual(opened.layers.at(-1)!.components.find(row => row.component.id === 'shared_yes')?.state, 'disabled');
  assert.equal(sample([...openedEvents, click('shared_yes', originalInstance)]).pageResults.length, 0);
  const acceptedEvents = [...openedEvents, click('shared_yes', requestedInstance)];
  const accepted = sample(acceptedEvents);
  assert.equal(accepted.closed, false); assert.equal(accepted.variables.result, '已确认');
  assert.equal(accepted.pageResults.length, 1); assert.equal(accepted.pageResults[0].instance, requestedInstance);
  assert.equal(accepted.components.find(row => row.component.id === 'shared_yes')?.state, 'disabled');
  const reopened = sample([...acceptedEvents, click('ask_shared'), click('shared_yes', requestedInstance)]);
  assert.equal(reopened.pageResults.length, 1); assert.notEqual(reopened.layers.at(-1)!.instance, requestedInstance);
  assert.equal(reopened.incomplete, false);
});

test('confirmation panels require a real request regardless of the feature format marker', () => {
  const project = createProject('旧弹窗'), components = [component('answer', 'button', { action: 'confirmYes' })];
  project.ui.customPages = [{ id: 'panel', name: '旧弹窗', modal: true, opening: { presentation: 'overlay', wait: true, input: 'block' }, components }];
  assert.equal(previewUiLogic(project, components, 'panel', {}, [click('answer')]).closed, false);
  project.schemaVersion = uiComponentContextProjectFormat;
  assert.equal(previewUiLogic(project, components, 'panel', {}, [click('answer')]).closed, false);
  const request = previewUiLogic(project, components, 'panel', {}, [click('answer')], { confirmationCanCancel: true });
  assert.equal(request.closed, true); assert.equal(request.pageResults.length, 1);
});
