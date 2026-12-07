import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, editableUiComponent, projectSchema, uiComponentLimit, type Project, type UiComponent } from '../src/core/model';
import { mutateProject } from '../src/core/project-mutation';
import { validateProject } from '../src/core/validate';
import { applyUiMultiEdit } from '../src/core/ui-multi-edit';
import { readUiDesignProperty } from '../src/core/ui-design-properties';
import { insertUiObjectRecipe } from '../src/core/ui-object-recipes';
import { replacesPreferenceSlider } from '../src/core/preferences';
import { insertUiTemplate, readUiTemplate, refreshUiTemplateFontSizes, setUiSharedTemplateFontSize, setUiTemplateChannel, setUiTemplateFontSize,
  setUiObjectSliderSlot, setUiTemplateIcon, setUiTemplateSlot, setUiTemplateTitle, uiSliderSlotProblem, uiTemplateFontFollowers, uiTemplateInsertProblem, uiTemplateSlotProblem } from '../src/core/ui-component-templates';

const settings = 'ui:preferences';
const row = (project: Project) => insertUiTemplate(project, settings, 'volumeRow').id;
const view = (project: Project, root: string) => readUiTemplate(project, settings, root)!;

test('installed volume sliders choose a system row independently of their channel and respect legacy claims', () => {
  const project = createProject(), reserved = row(project);
  setUiTemplateSlot(project, settings, reserved, 'voiceVolume');
  const owner = insertUiObjectRecipe(project, settings, 'volumeRow');
  const slider = project.ui.components.find(item => item.objectId && item.kind === 'preference')!;
  assert.ok(owner.objectRoot && slider.preference);
  const channel = slider.preference;
  assert.ok(!replacesPreferenceSlider(slider, channel));
  assert.match(uiSliderSlotProblem(project, settings, slider.id, 'voiceVolume')!, /其他控件/);
  assert.throws(() => setUiObjectSliderSlot(project, slider.id, 'voiceVolume'), /其他控件/);
  setUiObjectSliderSlot(project, slider.id, 'masterVolume');
  assert.ok(replacesPreferenceSlider(slider, 'masterVolume'));
  assert.equal(slider.preference, channel);
  setUiObjectSliderSlot(project, slider.id);
  assert.ok(!replacesPreferenceSlider(slider, channel) && !replacesPreferenceSlider(slider, 'masterVolume'));
});

test('two volume rows are independent until their source is explicitly shared; titles can be empty and local names survive', () => {
  const project = createProject(), a = row(project), b = row(project);
  assert.deepEqual([view(project, a).channel, view(project, b).channel], ['musicVolume', 'soundVolume']);
  assert.equal(view(project, a).slot, undefined);
  assert.notEqual(view(project, a).slider!.id, view(project, b).slider!.id);
  assert.equal(new Set(project.ui.components.map(item => item.id)).size, 6);
  setUiTemplateChannel(project, settings, b, 'musicVolume');
  assert.equal(view(project, b).channel, 'musicVolume');
  assert.equal(view(project, a).title!.text, '音乐音量');
  setUiTemplateTitle(project, settings, a, '');
  assert.equal(view(project, a).title!.text, '');
  assert.equal(view(project, a).root.name, '音量设置行');
  view(project, a).root.name = '设置页第一行';
  setUiTemplateTitle(project, settings, a, '背景音乐');
  assert.equal(view(project, a).root.name, '设置页第一行');
  const opened = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  assert.equal(view(opened, a).title!.text, '背景音乐');
  assert.equal(view(opened, b).title!.text, '音效音量');
  assert.equal(opened.schemaVersion, 2);
});

test('shared size updates following titles only, undo restores the entire operation and advanced edits also set and reset overrides', () => {
  const project = createProject(), a = row(project), b = row(project);
  setUiTemplateFontSize(project, settings, a, 24); // Explicit even when equal.
  assert.equal(uiTemplateFontFollowers(project, 'volumeRow'), 1);
  const changed = mutateProject(project, draft => setUiSharedTemplateFontSize(draft, 'volumeRow', 32));
  assert.deepEqual([view(changed, a).fontSize, view(changed, b).fontSize], [24, 32]);
  assert.equal(view(project, b).fontSize, 24);
  setUiTemplateFontSize(changed, settings, a);
  assert.deepEqual([view(changed, a).fontMode, view(changed, a).fontSize], ['shared', 32]);
  const scope = { projectId: project.id, page: 'preferences' as const };
  const titles = [view(changed, a).title!.id, view(changed, b).title!.id];
  applyUiMultiEdit(changed, scope, titles, [{ property: 'fontSize', mode: 'set', value: 32 }]);
  assert.equal(uiTemplateFontFollowers(changed, 'volumeRow'), 0);
  setUiSharedTemplateFontSize(changed, 'volumeRow', 36);
  applyUiMultiEdit(changed, scope, titles, [{ property: 'fontSize', mode: 'reset' }]);
  assert.equal(uiTemplateFontFollowers(changed, 'volumeRow'), 2);
  assert.equal(readUiDesignProperty(changed, view(changed, a).title!, 'fontSize').source, '沿用模板字号');
  assert.equal(view(changed, b).fontSize, 36);
});

test('scheme overrides, hidden followers, and custom pages retain their own objects', () => {
  const project = createProject(), a = row(project);
  project.ui.instances = [{ id: 'red', name: '红', components: [] }, { id: 'blue', name: '蓝', components: [] }];
  project.ui.activeInstanceId = 'red';
  setUiTemplateFontSize(project, settings, a, 48);
  assert.equal(project.ui.instances[0].components.length, 1);
  const b = row(project);
  project.ui.instances[0].hiddenComponentIds = [b];
  project.ui.activeInstanceId = 'blue';
  const separateTitle = editableUiComponent(project.ui, view(project, a).title!.id)!;
  separateTitle.text = '自订标题';
  assert.equal(uiTemplateFontFollowers(project, 'volumeRow'), 1);
  setUiSharedTemplateFontSize(project, 'volumeRow', 40);
  assert.equal(view(project, a).fontSize, 40);
  assert.equal(view(project, a).title!.text, '自订标题');
  project.ui.activeInstanceId = 'red';
  assert.equal(view(project, a).fontSize, 48);
  project.ui.instances[0].hiddenComponentIds = [];
  assert.equal(view(project, b).fontSize, 40);
  project.ui.customPages.push({ id: 'popup', name: '弹窗', modal: true, components: [] });
  const button = insertUiTemplate(project, 'popup', 'imageButton');
  setUiSharedTemplateFontSize(project, 'imageButton', 20);
  assert.equal(readUiTemplate(project, 'popup', button.id)!.fontSize, 20);
  assert.equal(view(project, b).fontSize, 40);
});

test('clearing an image preserves its animation target and a color-only image needs no asset', () => {
  const project = createProject(), root = insertUiTemplate(project, 'ui:main', 'imageButton');
  const get = () => readUiTemplate(project, 'ui:main', root.id)!;
  const iconId = get().icon!.id;
  assert.equal(get().problems.length, 0);
  assert.ok(!validateProject(project).some(issue => issue.message.includes('界面图片组件尚未选择素材')));
  project.assets = [{ id: 'button_icon', kind: 'image', name: '图标', path: 'assets/icon.png' }];
  setUiTemplateIcon(project, 'ui:main', root.id, 'button_icon');
  assert.equal(get().icon!.assetId, 'button_icon');
  setUiTemplateIcon(project, 'ui:main', root.id);
  assert.equal(get().icon!.id, iconId);
  assert.equal(get().icon!.assetId, undefined);
  project.ui.components.push({ ...get().icon!, id: 'regular_image', templatePart: undefined });
  assert.equal(validateProject(project).filter(issue => issue.message.includes('界面图片组件尚未选择素材')).length, 0);
  assert.throws(() => setUiTemplateIcon(project, 'ui:main', root.id, 'missing'), /图片素材/);
});

test('declines ambiguous or locked parts and preserves explicit parameter authority when changing the underlying channel', () => {
  const project = createProject(), a = row(project), b = row(project);
  const title = view(project, a).title!, slider = view(project, a).slider!;
  project.variables.push({ id: 'size', name: '字号', type: 'number', initial: 22, persistent: false });
  title.propertyControls = { fontSize: { mode: 'sync', parameterId: 'size' } };
  assert.deepEqual([view(project, a).fontMode, view(project, a).fontSize], ['controlled', 22]);
  assert.equal(uiTemplateFontFollowers(project, 'volumeRow'), 1);
  setUiSharedTemplateFontSize(project, 'volumeRow', 40);
  assert.equal(view(project, a).fontSize, 22);
  delete title.propertyControls;
  assert.equal(view(project, a).fontSize, 40);
  slider.propertyControls = { numberValue: { mode: 'follow', parameterId: 'size' } };
  assert.equal(view(project, a).channel, undefined);
  assert.throws(() => setUiTemplateChannel(project, settings, a, 'soundVolume'), /参数/);
  view(project, b).root.editor = { locked: true };
  assert.throws(() => setUiTemplateTitle(project, settings, b, '不能修改'), /锁/);
  project.ui.components.push({ ...title, id: 'another_title' });
  assert.match(view(project, a).problems.join(''), /多个/);
  assert.throws(() => setUiTemplateTitle(project, settings, a, '不能误改'), /只有一个/);
  setUiSharedTemplateFontSize(project, 'volumeRow', 45);
  assert.equal(title.style?.fontSize, 40);
});

test('system replacement is explicit and unique across affected schemes, even if the source channel changes', () => {
  const project = createProject(), a = row(project), b = row(project);
  project.ui.instances = [{ id: 'night', name: '夜间', components: [] }];
  project.ui.activeInstanceId = 'night';
  setUiTemplateSlot(project, settings, b, 'musicVolume');
  delete project.ui.activeInstanceId;
  assert.match(uiTemplateSlotProblem(project, settings, a, 'musicVolume')!, /夜间/);
  assert.throws(() => setUiTemplateSlot(project, settings, a, 'musicVolume'), /夜间/);
  setUiTemplateChannel(project, settings, a, 'voiceVolume');
  setUiTemplateSlot(project, settings, a, 'soundVolume');
  assert.equal(view(project, a).slot, 'soundVolume');
  assert.equal(view(project, a).channel, 'voiceVolume');
  setUiTemplateSlot(project, settings, a);
  assert.equal(view(project, a).slot, undefined);
  project.playerPreferenceSettings = { musicVolume: { visible: false } };
  assert.match(uiTemplateSlotProblem(project, settings, a, 'musicVolume')!, /隐藏/);
});

test('rejected insertions are atomic and keep version 1; merged additions refresh followers without changing either input snapshot', () => {
  const project = createProject(), sample: UiComponent = { id: 'sample', page: 'main', kind: 'text', text: '', x: 0, y: 0, width: 1, height: 1 };
  assert.equal(uiTemplateInsertProblem(project, 'ui:main', 'volumeRow'), undefined);
  const original = project.ui.components;
  project.ui.components = Array(uiComponentLimit - 1).fill(sample);
  assert.throws(() => row(project), /位置/);
  assert.equal(project.schemaVersion, 1);
  assert.equal(project.ui.components.length, uiComponentLimit - 1);
  project.ui.components = original;
  const a = row(project), b = row(project);
  setUiTemplateFontSize(project, settings, b, 24);
  const merged = { ...project, ui: { ...project.ui, componentTemplates: { volumeRow: { fontSize: 33 } } } };
  const refreshed = refreshUiTemplateFontSizes(merged);
  assert.deepEqual([view(refreshed, a).fontSize, view(refreshed, b).fontSize], [33, 24]);
  assert.equal(view(project, a).fontSize, 24);
  assert.equal(view(merged, a).fontSize, 24);
  assert.equal(refreshUiTemplateFontSizes(refreshed), refreshed);
});
