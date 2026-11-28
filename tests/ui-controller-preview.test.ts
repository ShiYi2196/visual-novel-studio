import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, effectiveUiComponents, type UiComponent } from '../src/core/model';
import type { UiControllerRoute } from '../src/core/ui-controller-schema';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { dialoguePreviewBody, resolveDialogueUi } from '../src/core/dialogue-ui-preview';
import { projectUiControllersForPlayback } from '../src/core/ui-controller-project';
import { uiPropertyControlSnapshot } from '../src/core/ui-property-control-snapshot';
import { uiPreviewGameValues } from '../src/core/ui-preview-game-data';
import { addGameDataParameter } from '../src/core/game-data';
import { nativeConfirmationSlots } from '../src/core/ui-native-confirmation';
import { createUiConfirmPreviewFixture } from '../scripts/lib/ui-confirm-preview-fixture';

function component(id: string, kind: UiComponent['kind'], page: UiComponent['page'], fields: Partial<UiComponent> = {}): UiComponent {
  return { id, kind, page, x: .1, y: .1, width: .4, height: .2, text: '', ...fields };
}

function controller(id: string, page: UiComponent['page'], routes: UiControllerRoute[]): UiComponent {
  return component(id, 'panel', page, { objectRoot: true, controller: { version: 1, routes } });
}

test('preview clicks the effective scheme action and preserves authored controls', () => {
  const project = createProject();
  const button = component('menu_button', 'button', 'main', { text: '打开', action: 'start' });
  const base = controller('main_controller', 'main', [{ kind: 'action', targetId: button.id, action: 'preferences' }]);
  project.ui.components = [button, base];
  project.ui.instances = [{ id: 'alternative', name: '另一套', components: [controller(base.id, 'main', [{ kind: 'action', targetId: button.id, action: 'load' }])] }];
  const click: UiPreviewEvent = { kind: 'click', componentId: button.id };
  const sample = () => previewUiLogic(project, effectiveUiComponents(project.ui), 'ui:main', {}, [click]);
  const before = structuredClone(project);
  assert.equal(sample().pageId, 'ui:preferences');
  assert.deepEqual(project, before);
  project.ui.activeInstanceId = 'alternative';
  assert.equal(sample().pageId, 'ui:save');
  assert.equal(sample().saveMode, 'load');
  assert.equal(button.action, 'start');
});

test('preview input and display share the projected source without replacing page arguments', () => {
  const project = createProject();
  project.variables.push({ id: 'written', name: '编辑值', type: 'string', initial: '默认', persistent: false }, { id: 'completion', name: '进度', type: 'number', initial: .25, persistent: false }, { id: 'cover', name: '封面', type: 'asset', assetKind: 'image', initial: 'cover_first', persistent: false });
  project.assets.push({ id: 'cover_first', name: '旧', kind: 'image', path: 'images/first.png' }, { id: 'cover_second', name: '新', kind: 'image', path: 'images/second.png' });
  const pageId = 'edit_page';
  const input = component('entry', 'preference', 'custom', { text: '输入' });
  const text = component('echo', 'text', 'custom');
  const progress = component('progress', 'progress', 'custom');
  const image = component('image', 'image', 'custom');
  const components = [input, text, progress, image, controller('edit_controller', 'custom', [
    { kind: 'input', targetId: input.id, parameterId: 'written' },
    { kind: 'display', targetId: text.id, property: 'text', parameterId: 'written' },
    { kind: 'display', targetId: progress.id, property: 'value', parameterId: 'completion' },
    { kind: 'display', targetId: image.id, property: 'asset', parameterId: 'cover' },
  ])];
  project.ui.customPages = [{ id: pageId, name: '输入页', modal: true, components }];
  project.ui.pageInterfaces = { [pageId]: { version: 1, inputs: [{ id: 'argument', name: '实参', dataType: 'string', direction: 'input', required: false }], outputs: [] } };
  const before = structuredClone(project);
  const preview = previewUiLogic(project, components, pageId, {}, [
    { kind: 'control', componentId: input.id, value: '刚输入' },
    { kind: 'parameter', id: 'completion', value: .75 },
    { kind: 'parameter', id: 'cover', value: 'cover_second' },
  ], { pageInputs: { argument: '' } });
  const row = (id: string) => preview.components.find(row => row.component.id === id)?.component;
  assert.deepEqual(preview.layers[0].inputs, { argument: '' });
  assert.equal(preview.variables.written, '刚输入');
  assert.equal(preview.controlValues.entry, '刚输入');
  assert.equal(row(text.id)?.text, '刚输入');
  assert.equal(row(progress.id)?.value, .75);
  assert.equal(row(image.id)?.assetId, 'cover_second');
  assert.equal(preview.imageRequests[image.id]?.assetId, 'cover_second');
  assert.equal(preview.incomplete, false);
  assert.deepEqual(project, before);
});

test('choice list takeover renders once and accepts only the current real record', () => {
  const project = createProject();
  const target = project.nodes.find(node => node.kind === 'end')!;
  project.nodes.push({ kind: 'choice', id: 'story_choice', sceneId: target.sceneId, name: '选项', x: 0, y: 0, prompt: '', choices: [{ id: 'leave', text: '离开', target: target.id }] });
  const area = component('choice_region', 'panel', 'choice');
  project.ui.components = [area, controller('choice_controller', 'choice', [{ kind: 'view', targetId: area.id, view: 'choiceList' }])];
  const before = structuredClone(project);
  const sample = (events: UiPreviewEvent[] = []) => previewUiLogic(project, project.ui.components, 'ui:choice', {}, events);
  const initial = sample(), record = initial.repeatPreview.choices[0];
  assert.deepEqual(initial.components.filter(row => row.component.kind === 'choiceList').map(row => row.component.id), [area.id]);
  const click = { kind: 'record', componentId: area.id, pageInstance: initial.layers[0].instance, generation: initial.repeatPreview.choiceGeneration, recordKey: record.key } as const;
  assert.equal(sample([click]).repeatPreview.choiceSelection?.targetId, target.id);
  assert.equal(sample([{ ...click, recordKey: 'unknown' }]).repeatPreview.choiceSelection, undefined);
  assert.equal(sample([{ ...click, generation: click.generation + 1 }]).repeatPreview.choiceSelection, undefined);
  assert.deepEqual(project, before);
});

test('story dialogue samples native text and the current line game data without changing design samples', () => {
  const authored = createProject();
  const source = addGameDataParameter(authored, 'speaker');
  const words = component('words', 'text', 'say');
  const label = component('speaker_label', 'text', 'say');
  const previous = component('old_dialogue', 'text', 'say', { binding: 'dialogue' });
  authored.ui.components = [words, label, previous, controller('say_controller', 'say', [
    { kind: 'text', targetId: words.id, binding: 'dialogue' },
    { kind: 'display', targetId: label.id, property: 'text', parameterId: source },
  ])];
  const before = structuredClone(authored), project = projectUiControllersForPlayback(authored);
  const components = effectiveUiComponents(project.ui).filter(component => component.page === 'say');
  const values = uiPreviewGameValues(project, { speaker: '旅行者', dialogue: '继续走吧。' });
  const snapshots = components.map(component => uiPropertyControlSnapshot(project, component, values));
  const { rows } = resolveDialogueUi(project, snapshots, values);
  assert.deepEqual(rows.filter(row => row.component.binding === 'dialogue').map(row => row.component.id), [words.id]);
  assert.equal(rows.find(row => row.component.id === label.id)?.component.text, '旅行者');
  assert.equal(authored.variables.find(variable => variable.id === source)?.initial, '说话人');
  assert.deepEqual(authored, before);
});

test('text presentation uses the connected body typography in the active scheme and falls back to legacy text', () => {
  const project = createProject();
  const original = component('old_body', 'text', 'say', { binding: 'dialogue', style: { fontSize: 25 } });
  const body = component('new_body', 'text', 'say', { style: { fontSize: 36 } });
  const owner = controller('say_controller', 'say', [{ kind: 'text', binding: 'dialogue', targetId: body.id }]);
  const style = { fontSize: 52, fontAssetId: 'typeface', textColor: '#8fdfff', align: 'right' } as const;
  project.ui.components = [original, body, owner];
  project.ui.instances = [{ id: 'skin', name: '其他外观', components: [{ ...body, style }] }];
  assert.equal(dialoguePreviewBody(project)?.style?.fontSize, 36);
  project.ui.activeInstanceId = 'skin';
  const before = structuredClone(project);
  assert.equal(dialoguePreviewBody(project)?.id, body.id);
  assert.deepEqual(dialoguePreviewBody(project)?.style, style);
  assert.deepEqual(project, before);
  owner.controller!.routes = [];
  assert.equal(dialoguePreviewBody(project)?.id, original.id);
});

test('preview does not resolve controller targets from a different custom page', () => {
  const project = createProject();
  const owner = controller('owner', 'custom', [{ kind: 'action', targetId: 'foreign_button', action: 'return' }]);
  const target = component('foreign_button', 'button', 'custom');
  project.ui.customPages = [{ id: 'current', name: '当前页', modal: true, components: [owner] }, { id: 'other', name: '其他页', modal: true, components: [target] }];
  const sample = previewUiLogic(project, [owner, target], 'current', {}, [{ kind: 'click', componentId: target.id }]);
  assert.equal(sample.pageId, 'current');
  assert.match(sample.controllerProblems[0]?.message, /当前页面/);
  assert.equal(sample.components.some(row => row.component.id === target.id), false);
});

test('confirmation controller replaces only its assigned native slots and keeps the actual response', () => {
  const { project } = createUiConfirmPreviewFixture();
  delete project.ui.pages!.messageBox;
  const accept = project.ui.components.find(component => component.id === 'yes')!;
  delete accept.action;
  project.ui.components.push(controller('confirmation_controller', 'messageBox', [
    { kind: 'text', targetId: 'prompt_text', binding: 'confirmation' },
    { kind: 'action', targetId: accept.id, action: 'confirmYes' },
  ]));
  const before = structuredClone(project);
  const events: UiPreviewEvent[] = [{ kind: 'click', componentId: 'ask' }];
  const sample = (input: UiPreviewEvent[]) => previewUiLogic(project, project.ui.components.filter(component => component.page === 'main'), 'ui:main', {}, input);
  const open = sample(events), layer = open.layers.at(-1)!;
  assert.equal(layer.nativeConfirm, true);
  assert.deepEqual(nativeConfirmationSlots(layer.components.map(row => row.component)), { message: false, yes: false, no: true });
  assert.equal(sample([...events, { kind: 'click', componentId: accept.id, pageInstance: layer.instance }]).variables.result, '已确认');
  assert.equal(sample([...events, { kind: 'confirm', requestId: layer.instance, value: false }]).variables.result, '已取消');
  assert.deepEqual(project, before);
});
