import assert from 'node:assert/strict';
import test from 'node:test';
import { projectForExport } from '../src/core/export-assets';
import { addGameDataParameter, parameterSuits } from '../src/core/game-data';
import { createProject, projectSchema, uiComponentSchema, type Project, type UiComponent } from '../src/core/model';
import { managedUiListFormat, uiCaptionProjectFormat, uiControllerReuseProjectFormat } from '../src/core/project-format';
import { prepareUiComponentsForPaste } from '../src/core/ui-component-page';
import { uiHasSystemRepeat, uiRecordImageProblem, uiRepeatPageSize } from '../src/core/ui-repeat';
import { addUiRepeatContent } from '../src/core/ui-repeat-authoring';
import { uiRepeatRecordCanActivate, uiSystemRepeatPreviewRecords } from '../src/core/ui-repeat-preview';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { systemRowData, systemRowPageSizeLimit } from '../src/core/ui-system-list-schema';
import { compileProject } from '../src/runtime/compiler';

function addList(project: Project, page: 'save' | 'gallery', prefix: string, pageSize?: number) {
  const area: UiComponent = { id: prefix + '_area', kind: 'panel', page, text: '', x: .1, y: .2, width: .8, height: .7 };
  const row: UiComponent = { id: prefix + '_row', parentId: area.id, kind: 'panel', page, text: '', x: 0, y: 0, width: 1, height: .2,
    repeat: { source: page === 'save' ? 'saveSlots' : 'galleryEntries', ...(pageSize === undefined ? {} : { pageSize }) } };
  project.ui.components.push(area, row);
  const parts = addUiRepeatContent(project, row.id).map(id => project.ui.components.find(component => component.id === id)!);
  return { area, row, button: parts.find(part => part.recordAction)!, image: parts.find(part => part.recordImage)!, parts };
}

test('system row data stays at format 15, legacy caption rows at 17, and new explicit image modes require 32', () => {
  const project = createProject(), saves = addList(project, 'save', 'saves'), gallery = addList(project, 'gallery', 'gallery');
  assert.equal(project.schemaVersion, managedUiListFormat);
  assert.equal(projectSchema.safeParse({ ...project, schemaVersion: uiCaptionProjectFormat }).success, false);
  const legacy = structuredClone(project);
  legacy.schemaVersion = uiCaptionProjectFormat;
  for (const component of legacy.ui.components) delete component.imageMode;
  const reopened = projectSchema.parse(legacy);
  assert.equal(reopened.schemaVersion, uiCaptionProjectFormat);
  assert.ok(reopened.ui.components.every(component => component.imageMode === undefined));
  assert.equal(projectSchema.safeParse({ ...legacy, schemaVersion: 16 }).success, false);
  assert.equal(uiRepeatPageSize(saves.row), 6);
  assert.equal(uiRepeatPageSize(gallery.row), 9);
  for (const list of [saves, gallery]) {
    assert.deepEqual(list.parts.map(part => part.kind), ['image', 'button', 'text']);
    assert.ok(list.parts.every(part => project.ui.components.some(owner => owner.objectRoot && owner.id === part.objectId && owner.parentId === list.row.id)));
    assert.ok(project.ui.components.some(part => part.objectId === list.button.objectId && part.kind === 'text' && !!part.propertyControls?.text));
    assert.equal(uiRecordImageProblem(project.ui.components, list.image), undefined);
    assert.match(uiRecordImageProblem(project.ui.components, { ...list.image, assetParameterId: 'asset_value' })!, /不能同时绑定图片参数/);
  }
  assert.equal(projectSchema.safeParse(JSON.parse(JSON.stringify(project))).success, true);
  assert.equal(projectSchema.safeParse({ ...project, schemaVersion: 14 }).success, false);
  assert.equal(uiComponentSchema.safeParse({ ...saves.row, repeat: { ...saves.row.repeat, pageSize: systemRowPageSizeLimit + 1 } }).success, false);
  assert.ok(prepareUiComponentsForPaste([saves.area, saves.row, ...saves.parts], 'gallery').every(component => component.page === 'gallery'));
  assert.ok(prepareUiComponentsForPaste([gallery.area, gallery.row, ...gallery.parts], 'save').every(component => component.page === 'save'));
  for (const source of systemRowData) {
    const onlyData = createProject(), id = addGameDataParameter(onlyData, source);
    assert.equal(onlyData.schemaVersion, uiControllerReuseProjectFormat);
    assert.equal(addGameDataParameter(onlyData, source), id);
    assert.equal(parameterSuits(onlyData.variables.find(variable => variable.id === id)!), false);
    assert.equal(projectSchema.safeParse({ ...onlyData, schemaVersion: 14 }).success, false);
  }
});

test('a replacement must have an available action in the native save or load mode', () => {
  const project = createProject(), list = addList(project, 'save', 'save_mode'), components = project.ui.components;
  list.row.saveMode = 'save';
  assert.equal(uiHasSystemRepeat(components, 'saveSlots', 'save'), true);
  assert.equal(uiHasSystemRepeat(components, 'saveSlots', 'load'), false);
  const compiled = compileProject(project);
  assert.deepEqual(compiled.diagnostics.filter(issue => issue.severity === 'error'), []);
  const screens = compiled.files['game/screens.rpy'];
  assert.match(screens, /screen save\(\):[^]*?use vn_game_menu\("存档", page="save"\)/);
  assert.match(screens, /screen load\(\):[^]*?use vn_slots\("读档"\)/);
  assert.match(screens, /screen vn_components_save_component_save_mode_row\([^\n]*\):\n    default _vn_repeat_scroll = vn_ui_repeat_scroll\(\)\n    if _vn_context\["role"\] == "save" and _vn_context\["saveMode"\] == "save":/);
  assert.match(compiled.files['game/00-vn-game-data.rpy'], /FileSave\(slot, page=page\).*FileLoad\(slot, page=page\)/);
  assert.match(compiled.files['game/00-vn-ui.rpy'], /FileScreenshot\(slot, page=page\)/);
  list.area.disabled = true;
  assert.equal(uiHasSystemRepeat(components, 'saveSlots', 'save'), false);
  delete list.area.disabled;
  delete list.button.recordAction;
  assert.equal(uiHasSystemRepeat(components, 'saveSlots', 'save'), false);
});

test('save samples retain page and mode identity, and cannot activate a different list', () => {
  const project = createProject(), first = addList(project, 'save', 'first', 2), second = addList(project, 'save', 'second', 2);
  const load = uiSystemRepeatPreviewRecords(project, first.row, 0), save = uiSystemRepeatPreviewRecords(project, first.row, 1, { saveMode: 'save', filled: false });
  const auto = uiSystemRepeatPreviewRecords(project, first.row, 'auto', { saveMode: 'save', filled: false });
  assert.deepEqual(load.map(record => [record.key, record.enabled, record.saveSample]), [['load:0:1', true, true], ['load:0:2', false, false]]);
  assert.deepEqual(save.map(record => [record.key, record.enabled, record.values.saveSlotTime]), [['save:1:1', true, '空存档'], ['save:1:2', true, '空存档']]);
  assert.ok(auto.every(record => record.values.saveSlotEmpty && !record.enabled));
  assert.equal(uiRepeatRecordCanActivate(project, project.ui.components, first.button.id, load[0], {}, 'saveSlots'), true);
  assert.equal(uiRepeatRecordCanActivate(project, project.ui.components, first.button.id, load[1], {}, 'saveSlots'), false);
  assert.equal(uiRepeatRecordCanActivate(project, project.ui.components, second.button.id, load[0], {}, 'saveSlots'), false);
  assert.equal(uiRepeatRecordCanActivate(project, project.ui.components, first.button.id, save[0], {}, 'galleryEntries'), false);
});

test('gallery pages expose only unlocked variants and never use a still-locked variant as cover', () => {
  const project = createProject(), { row, button } = addList(project, 'gallery', 'illustrations', 1);
  project.assets = ['revealed', 'hidden', 'next', 'lock_cover'].map(id => ({ id, name: id, kind: 'image', path: `assets/${id}.png` }));
  row.list = { lockedAssetId: 'lock_cover', galleryGroups: [
    { id: 'first_group', name: '同组分镜', thumbnailAssetId: 'hidden', assetIds: ['hidden', 'revealed'] },
    { id: 'next_group', name: '下一页', assetIds: ['next'] },
  ] };
  const [partial] = uiSystemRepeatPreviewRecords(project, row, 0, { unlocks: ['revealed'] });
  const [locked] = uiSystemRepeatPreviewRecords(project, row, 1, { unlocks: ['revealed'] });
  assert.deepEqual([partial.thumbnailAssetId, partial.assetIds, partial.values.galleryVariantCount], ['revealed', ['revealed'], 1]);
  assert.deepEqual([locked.key, locked.thumbnailAssetId, locked.assetIds, locked.values.galleryTitle], ['next_group', 'lock_cover', [], '未解锁']);
  assert.equal(uiRepeatRecordCanActivate(project, project.ui.components, button.id, partial, {}, 'galleryEntries'), true);
  assert.equal(uiRepeatRecordCanActivate(project, project.ui.components, button.id, locked, {}, 'galleryEntries'), false);
  project.ui.pages = { gallery: { layout: 'custom' } };
  delete row.list.galleryGroups;
  assert.deepEqual(projectForExport(project).assets.map(asset => asset.id), project.assets.map(asset => asset.id));
  row.list.assetIds = ['next'];
  assert.deepEqual(projectForExport(project).assets.map(asset => asset.id), ['next', 'lock_cover']);
});

test('save and load preview callbacks belong to one row, page generation and live instance', () => {
  const project = createProject();
  const first = addList(project, 'save', 'first', 2), other = addList(project, 'save', 'other', 2), saveOnly = addList(project, 'save', 'save_only', 2);
  saveOnly.row.saveMode = 'save';
  project.ui.components.push(
    { id: 'open_load', kind: 'button', page: 'main', action: 'load', text: '读取', x: 0, y: 0, width: .2, height: .1 },
    { id: 'open_save', kind: 'button', page: 'main', action: 'save', text: '保存', x: .2, y: 0, width: .2, height: .1 },
    { id: 'return_saves', kind: 'button', page: 'save', action: 'return', text: '返回', x: 0, y: 0, width: .2, height: .1 },
  );
  const clean = structuredClone(project);
  const simulate = (events: UiPreviewEvent[], host: 'title' | 'story' = 'title') => previewUiLogic(project, project.ui.components.filter(component => component.page === 'main'), 'ui:main', {}, events, { host });
  const click = (componentId: string): UiPreviewEvent => ({ kind: 'click', componentId });
  const load = [click('open_load')], pageInstance = simulate(load).layers.at(-1)!.instance;
  const target = { pageInstance, rowId: first.row.id, generation: 0 };
  const page = (number: number | 'auto' | 'quick', generation = 0): UiPreviewEvent => ({ kind: 'repeatPage', ...target, generation, page: number });
  const record = (recordKey: string, generation: number, componentId = first.button.id): UiPreviewEvent => ({ kind: 'repeatRecord', ...target, generation, componentId, recordKey });
  const view = (events: UiPreviewEvent[], host: 'title' | 'story' = 'title') => simulate(events, host).layers.at(-1)!;
  for (const forged of [record('load:0:1', 0), record('load:1:1', 0), record('load:1:1', 1, other.button.id), record('load:1:2', 1), page(2)]) {
    const layer = view([...load, page(1), forged]);
    assert.equal(layer.repeatNotice, undefined);
    assert.equal(layer.systemRepeats.get(first.row.id)?.page, 1);
    assert.equal(layer.systemRepeats.get(other.row.id)?.page, 0);
  }
  const loaded = simulate([...load, page(1), record('load:1:1', 1)]);
  assert.equal(loaded.pageId, 'ui:save');
  assert.equal(loaded.incomplete, false);
  assert.match(loaded.layers.at(-1)!.repeatNotice!, /读取示例槽位 01.*试玩.*真实进度/);
  assert.equal(loaded.pageResults.length, 1);
  const manual = view([...load, page(1), page('quick', 1)]).systemRepeats.get(first.row.id)!;
  assert.deepEqual([manual.page, manual.manualPage, manual.generation], ['quick', 1, 2]);
  const reentered = view([...load, page(1), click('return_saves'), click('open_load'), page('auto'), record('load:0:1', 0)]);
  assert.notEqual(reentered.instance, pageInstance);
  assert.equal(reentered.systemRepeats.get(first.row.id)?.page, 0);
  assert.equal(reentered.repeatNotice, undefined);
  assert.equal(reentered.components.find(part => part.component.id === saveOnly.row.id)?.visible, false);
  const save = [click('open_save')], saveLayer = view(save, 'story'), saveTarget = { pageInstance: saveLayer.instance, rowId: saveOnly.row.id, generation: 0 };
  const saveRecord: UiPreviewEvent = { kind: 'repeatRecord', ...saveTarget, componentId: saveOnly.button.id, recordKey: 'save:0:2' };
  assert.match(view([...save, saveRecord], 'story').repeatNotice!, /保存示例槽位 02/);
  const automatic = view([...save, { kind: 'repeatPage', ...saveTarget, page: 'auto' }, { ...saveRecord, generation: 1, recordKey: 'save:auto:2' }], 'story');
  assert.equal(automatic.repeatNotice, undefined);
  assert.equal(automatic.systemRepeats.get(saveOnly.row.id)?.records[1].enabled, false);
  assert.deepEqual(project, clean);
});

test('repeated gallery preview protects modal callbacks and drops newly locked images', () => {
  const project = createProject(), gallery = addList(project, 'gallery', 'stories', 2);
  project.assets = ['first', 'second', 'locked', 'next'].map(id => ({ id, name: id, kind: 'image', path: `assets/${id}.png` }));
  project.variables.push({ id: 'second_unlocked', name: '第二张已解锁', type: 'boolean', initial: true, persistent: false });
  gallery.row.list = { galleryGroups: [
    { id: 'mixed', name: '第一组', thumbnailAssetId: 'locked', assetIds: ['locked', 'first', 'second'], variantUnlockWhen: { second: { kind: 'compare', variableId: 'second_unlocked', operator: 'eq', value: true } } },
    { id: 'secret', name: '秘密', assetIds: ['locked'] }, { id: 'next_group', name: '第二页', assetIds: ['next'] },
  ] };
  const simulate = (events: UiPreviewEvent[]) => previewUiLogic(project, project.ui.components, 'ui:gallery', {}, events, { galleryUnlocks: ['first', 'next'] });
  const target = { pageInstance: simulate([]).layers.at(-1)!.instance, rowId: gallery.row.id };
  const group = (recordKey: string, generation = 0): UiPreviewEvent => ({ kind: 'repeatRecord', ...target, componentId: gallery.button.id, recordKey, generation });
  const flip: UiPreviewEvent = { kind: 'repeatPage', ...target, generation: 1, page: 1 };
  const close: UiPreviewEvent = { kind: 'repeatGalleryDetail', ...target, generation: 1, action: 'close' };
  assert.equal(simulate([group('secret')]).gallery.detail, undefined);
  assert.deepEqual(simulate([group('mixed'), flip]).gallery.detail?.assetIds, ['first', 'second']);
  assert.equal(simulate([group('mixed'), flip]).layers.at(-1)!.systemRepeats.get(gallery.row.id)?.page, 0);
  const second = simulate([group('mixed'), { ...close, action: 'next' }]);
  assert.equal(second.gallery.detail?.index, 1);
  const relocked = simulate([group('mixed'), { ...close, action: 'next' }, { kind: 'parameter', id: 'second_unlocked', value: false }]);
  assert.deepEqual(relocked.gallery.detail?.assetIds, ['first']);
  assert.equal(relocked.gallery.detail?.index, 0);
  assert.equal(simulate([group('mixed'), close, group('mixed', 1), close]).gallery.detail?.groupId, 'mixed');
  assert.equal(simulate([group('mixed'), close, flip, group('mixed', 2)]).gallery.detail, undefined);
  assert.deepEqual(simulate([group('mixed'), close, flip, group('next_group', 2)]).gallery.detail?.assetIds, ['next']);
  assert.equal(simulate([group('mixed'), { kind: 'galleryData', ids: [] }, group('mixed')]).gallery.detail, undefined);
});
