import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, projectSchema, uiComponentLimit, type Project } from '../src/core/model';
import { extraPreferenceSlot, replacesPreferenceSlider } from '../src/core/preferences';
import { mutateProject } from '../src/core/project-mutation';
import { addUiAnimationTrack, createUiAnimationClip, uiAnimationClipProblems } from '../src/core/ui-animation-clips';
import { editTarget, setUiObjectSliderSlot, templatePage, uiSharedTemplateFontSize, uiSliderSlotProblem } from '../src/core/ui-object-authoring';
import { changeUiControlBinding } from '../src/core/ui-control-authoring';
import { applyUiDesignProperty, readUiDesignProperty, resetUiDesignProperty } from '../src/core/ui-design-properties';
import { applyUiMultiEdit } from '../src/core/ui-multi-edit';
import { insertUiObjectRecipe, uiObjectRecipeProblem } from '../src/core/ui-object-recipes';
import { addUiObjectComponent, insertUiObject, uiObjectMembers } from '../src/core/ui-objects';
import { uiPropertyControlSnapshot } from '../src/core/ui-property-control-snapshot';
import { validateProject } from '../src/core/validate';

const settings = 'ui:preferences';

function row(project: Project) {
  const root = insertUiObjectRecipe(project, settings, 'volumeRow');
  const { components } = templatePage(project, settings)!;
  const members = components.filter(item => item.parentId === root.id).flatMap(child => uiObjectMembers(components, child.id));
  const title = members.find(item => item.kind === 'text');
  const slider = members.find(item => item.kind === 'preference');
  assert.ok(title?.objectId && slider?.objectId);
  return { root, title, slider };
}

function current(project: Project, id: string) {
  const member = templatePage(project, settings)!.components.find(item => item.id === id);
  assert.ok(member);
  return member;
}

test('音量滑条独立选择系统槽位，同页重复占用会原子拒绝', () => {
  const project = createProject(), reserved = row(project).slider, slider = row(project).slider;
  setUiObjectSliderSlot(project, reserved.id, 'voiceVolume');
  const channel = slider.preference!;
  assert.ok(!replacesPreferenceSlider(slider, channel));
  const before = structuredClone(project);
  assert.match(uiSliderSlotProblem(project, settings, slider.id, 'voiceVolume')!, /其他控件/);
  assert.throws(() => setUiObjectSliderSlot(project, slider.id, 'voiceVolume'), /其他控件/);
  assert.deepEqual(project, before);
  setUiObjectSliderSlot(project, slider.id, 'masterVolume');
  assert.ok(replacesPreferenceSlider(slider, 'masterVolume'));
  assert.equal(slider.preference, channel);
  setUiObjectSliderSlot(project, slider.id);
  assert.equal(slider.nativeSlot, extraPreferenceSlot);
  assert.ok(!replacesPreferenceSlider(slider, channel) && !replacesPreferenceSlider(slider, 'masterVolume'));
});

test('两行可共用声道，清空或修改文字只影响指定成员，保存后保留对象名称', () => {
  const project = createProject(), first = row(project), second = row(project);
  assert.deepEqual([first.slider.preference, second.slider.preference], ['musicVolume', 'soundVolume']);
  assert.equal(new Set(project.ui.components.map(item => item.id)).size, 10);
  changeUiControlBinding(project, second.slider, 'musicVolume');
  assert.equal(second.slider.preference, first.slider.preference);
  assert.equal(first.title.text, '音乐音量');
  applyUiDesignProperty(project, first.title, 'text', '');
  assert.equal(first.title.text, '');
  assert.equal(first.root.name, '音乐音量');
  first.root.name = '设置页第一行';
  applyUiDesignProperty(project, first.title, 'text', '背景音乐');
  const opened = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  assert.equal(current(opened, first.root.id).name, '设置页第一行');
  assert.equal(current(opened, first.title.id).text, '背景音乐');
  assert.equal(current(opened, second.title.id).text, '音效音量');
  assert.equal(current(opened, second.slider.id).preference, 'musicVolume');
});

test('预设字号只用于创建，批量编辑标题对象可撤销并可重置到页面默认', () => {
  const project = createProject(), first = row(project);
  assert.equal(first.title.style?.fontSize, 24);
  project.ui.componentTemplates = { volumeRow: { fontSize: 33 } };
  const second = row(project);
  assert.equal(second.title.style?.fontSize, uiSharedTemplateFontSize(project, 'volumeRow'));
  const scope = { projectId: project.id, page: 'preferences' as const };
  const owners = [first.title.objectId!, second.title.objectId!];
  const titles = [first.title.id, second.title.id];
  const changed = mutateProject(project, draft => {
    assert.deepEqual(applyUiMultiEdit(draft, scope, owners, [{ property: 'fontSize', mode: 'set', value: 32 }]), titles);
  });
  assert.deepEqual(titles.map(id => current(project, id).style?.fontSize), [24, 33]);
  assert.deepEqual(titles.map(id => current(changed, id).style?.fontSize), [32, 32]);
  applyUiMultiEdit(changed, scope, owners, [{ property: 'fontSize', mode: 'reset' }]);
  for (const id of titles) {
    const font = readUiDesignProperty(changed, current(changed, id), 'fontSize');
    assert.equal(font.localValue, undefined);
    assert.equal(font.value, changed.ui.fontSize);
    assert.equal(font.source, '页面默认');
  }
});

test('标题覆盖归属活动方案，隐藏行和自定义页面的文字保持独立', () => {
  const project = createProject(), first = row(project);
  project.ui.instances = [{ id: 'red', name: '红', components: [] }, { id: 'blue', name: '蓝', components: [] }];
  project.ui.activeInstanceId = 'red';
  const red = editTarget(project, templatePage(project, settings)!, first.title);
  applyUiDesignProperty(project, red, 'fontSize', 48);
  assert.equal(project.ui.instances[0].components.length, 1);
  const second = row(project);
  project.ui.instances[0].hiddenComponentIds = [second.root.id];
  assert.ok(!templatePage(project, settings)!.components.some(item => item.id === second.title.id));
  project.ui.activeInstanceId = 'blue';
  const blue = editTarget(project, templatePage(project, settings)!, first.title);
  applyUiDesignProperty(project, blue, 'text', '自订标题');
  assert.equal(blue.style?.fontSize, 24);
  assert.equal(first.title.text, '音乐音量');
  project.ui.customPages.push({ id: 'popup', name: '弹窗', modal: true, components: [] });
  const button = insertUiObjectRecipe(project, 'popup', 'imageButton', { style: { fontSize: 20 } });
  const saved = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  assert.equal(current(saved, first.title.id).text, '自订标题');
  saved.ui.activeInstanceId = 'red';
  assert.equal(current(saved, first.title.id).style?.fontSize, 48);
  assert.equal(current(saved, first.title.id).text, '音乐音量');
  saved.ui.instances![0].hiddenComponentIds = [];
  assert.equal(current(saved, second.title.id).style?.fontSize, 24);
  const popup = uiObjectMembers(templatePage(saved, 'popup')!.components, button.id);
  assert.equal(popup.find(item => item.kind === 'text')?.style?.fontSize, 20);
});

test('清空图标素材保留动画目标，纯色底图无需素材', () => {
  const project = createProject(), root = insertUiObjectRecipe(project, 'ui:main', 'imageButton');
  const components = project.ui.components;
  const iconOwner = components.find(item => item.parentId === root.id)!;
  const [icon] = uiObjectMembers(components, iconOwner.id);
  assert.equal(uiObjectMembers(components, root.id).find(item => item.kind === 'image')?.imageMode, 'color');
  assert.equal(icon.imageMode, 'image');
  const clip = createUiAnimationClip(project, 'ui:main');
  addUiAnimationTrack(clip, icon, 'opacity');
  project.assets = [{ id: 'button_icon', kind: 'image', name: '图标', path: 'assets/icon.png' }];
  applyUiDesignProperty(project, icon, 'image', 'button_icon');
  assert.equal(icon.assetId, 'button_icon');
  assert.throws(() => applyUiDesignProperty(project, icon, 'image', 'missing'), /素材/);
  assert.equal(icon.assetId, 'button_icon');
  resetUiDesignProperty(icon, 'image');
  const saved = projectSchema.parse(project);
  const [cleared] = uiObjectMembers(saved.ui.components, iconOwner.id);
  assert.equal(cleared.assetId, undefined);
  assert.equal(cleared.id, clip.tracks[0].componentId);
  assert.deepEqual(uiAnimationClipProblems(saved, clip), []);
  assert.deepEqual(validateProject(saved).filter(issue => issue.severity === 'error'), []);
});

test('切换滑条声道和系统槽位时，单向跟随的参数仍控制当前值', () => {
  const project = createProject(), { slider } = row(project);
  project.variables.push({ id: 'level', name: '指定音量', type: 'number', initial: .25, persistent: false });
  slider.propertyControls = { numberValue: { mode: 'follow', parameterId: 'level' } };
  changeUiControlBinding(project, slider, 'soundVolume');
  setUiObjectSliderSlot(project, slider.id, 'voiceVolume');
  const saved = projectSchema.parse(project), restored = current(saved, slider.id);
  assert.equal(restored.preference, 'soundVolume');
  assert.ok(replacesPreferenceSlider(restored, 'voiceVolume'));
  const snapshot = uiPropertyControlSnapshot(saved, restored, { level: .5 });
  assert.equal(snapshot.values.numberValue, .5);
  assert.equal(snapshot.component.readOnly, true);
  assert.equal(saved.variables[0].initial, .25);
});

test('批量编辑保护受控、锁定和包含多个文字成员的标题对象', () => {
  const project = createProject(), first = row(project), second = row(project);
  const scope = { projectId: project.id, page: 'preferences' as const };
  const owners = [first.title.objectId!, second.title.objectId!];
  const edit = () => applyUiMultiEdit(project, scope, owners, [{ property: 'fontSize', mode: 'set', value: 40 }]);
  project.variables.push({ id: 'size', name: '字号', type: 'number', initial: 22, persistent: false });
  first.title.propertyControls = { fontSize: { mode: 'sync', parameterId: 'size' } };
  assert.equal(uiPropertyControlSnapshot(project, first.title).component.style?.fontSize, 22);
  assert.throws(edit, /字号.*来源/);
  assert.equal(second.title.style?.fontSize, 24);
  delete first.title.propertyControls;
  second.root.editor = { locked: true };
  assert.throws(edit, /锁/);
  assert.throws(() => setUiObjectSliderSlot(project, second.slider.id, 'voiceVolume'), /锁/);
  delete second.root.editor;
  addUiObjectComponent(project, settings, owners[0], 'text');
  const before = structuredClone(project);
  assert.throws(edit, /多个可显示文字/);
  assert.deepEqual(project, before);
});

test('基础方案的系统槽位须避开派生方案已有占用和隐藏设置', () => {
  const project = createProject(), first = row(project).slider, second = row(project).slider;
  project.ui.instances = [{ id: 'night', name: '夜间', components: [] }];
  project.ui.activeInstanceId = 'night';
  setUiObjectSliderSlot(project, second.id, 'musicVolume');
  assert.ok(replacesPreferenceSlider(current(project, second.id), 'musicVolume'));
  delete project.ui.activeInstanceId;
  assert.equal(second.nativeSlot, extraPreferenceSlot);
  assert.match(uiSliderSlotProblem(project, settings, first.id, 'musicVolume')!, /夜间/);
  assert.throws(() => setUiObjectSliderSlot(project, first.id, 'musicVolume'), /夜间/);
  setUiObjectSliderSlot(project, first.id, 'soundVolume');
  changeUiControlBinding(project, first, 'voiceVolume');
  assert.ok(replacesPreferenceSlider(first, 'soundVolume'));
  assert.equal(first.preference, 'voiceVolume');
  setUiObjectSliderSlot(project, first.id);
  assert.equal(first.nativeSlot, extraPreferenceSlot);
  project.playerPreferenceSettings = { musicVolume: { visible: false } };
  assert.match(uiSliderSlotProblem(project, settings, first.id, 'musicVolume')!, /隐藏/);
});

test('音量行预检包含两个子对象及其成员，容量不足时保留整个工程', () => {
  const project = createProject(), sample = insertUiObject(project, settings);
  project.ui.components = Array.from({ length: uiComponentLimit - 4 }, (_, index) => ({ ...sample, id: `sample_${index}` }));
  const before = structuredClone(project);
  assert.match(uiObjectRecipeProblem(project, settings, 'volumeRow')!, /需要 5 .*仅剩 4/);
  assert.throws(() => insertUiObjectRecipe(project, settings, 'volumeRow'), /仅剩 4/);
  assert.deepEqual(project, before);
});
