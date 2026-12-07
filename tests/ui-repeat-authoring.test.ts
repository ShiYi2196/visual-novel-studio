import assert from 'node:assert/strict';
import test from 'node:test';
import { createInteractiveListsFixture } from '../scripts/lib/interactive-lists-fixture';
import { createProject, effectiveUiComponents, projectSchema, uiComponentLimit, type GameListKey, type UiComponent } from '../src/core/model';
import { mutateProject } from '../src/core/project-mutation';
import { managedUiListFormat } from '../src/core/project-format';
import { previewUiLogic } from '../src/core/ui-logic-preview';
import { removeUiObjectComponent } from '../src/core/ui-objects';
import { uiHasSystemRepeat, uiRepeatProblem } from '../src/core/ui-repeat';
import { addUiRepeatContent } from '../src/core/ui-repeat-authoring';
import { indexUiRepeatPreviewRecord, uiChoicePreviewRecords, uiRepeatPreviewRows, uiRepeatRecordCanActivate } from '../src/core/ui-repeat-preview';
import { validateProject } from '../src/core/validate';
import { uiRepeatSpec } from '../src/runtime/ui-repeat-runtime';

function list(page: 'gallery' | 'history' | 'save', source: GameListKey) {
  const project = createProject(), area: UiComponent = { id: 'area', kind: 'panel', page, text: '', x: .1, y: .1, width: .8, height: .8 };
  const row: UiComponent = { ...area, id: 'row', parentId: area.id, x: 0, y: 0, width: 1, height: .2, repeat: { source } };
  project.ui.components.push(area, row);
  return { project, area, row };
}

test('choice captions belong to text, actions to click; equal captions keep separate routes', () => {
  const project = createInteractiveListsFixture();
  project.ui.components = project.ui.components.filter(component => component.id !== 'qa_choice_button' && component.parentId !== 'qa_choice_button');
  const parts = project.ui.components, row = parts.find(component => component.id === 'qa_choice_row')!, rowBefore = structuredClone(row);
  const [clickId] = addUiRepeatContent(project, row.id), click = parts.find(component => component.id === clickId)!;
  const owner = parts.find(component => component.id === click.objectId)!, members = parts.filter(component => component.objectId === owner.id);
  const label = members.find(component => component.kind === 'text')!, surface = members.find(component => component.kind === 'image')!;
  assert.ok(owner.objectRoot && owner.parentId === row.id);
  assert.deepEqual(members.map(member => member.kind).sort(), ['button', 'image', 'text']);
  assert.ok(members.every(member => !member.parentId && !member.template && !member.templatePart));
  assert.deepEqual([click.text, click.skin?.hideText, click.recordAction, click.action, click.propertyControls?.text, label.recordAction], ['', true, 'activate', undefined, undefined, undefined]);
  assert.deepEqual([label.propertyControls?.text?.stack?.base, click.propertyControls?.enabled?.stack?.base], [{ kind: 'row', field: 'choiceText' }, { kind: 'row', field: 'choiceEnabled' }]);
  assert.equal(surface.imageMode, 'color');
  assert.equal(project.schemaVersion, managedUiListFormat);
  assert.equal(projectSchema.safeParse(project).success, true);
  assert.equal(uiRepeatProblem(parts, row), undefined);
  assert.deepEqual(row, rowBefore);
  const spec = uiRepeatSpec(project, parts, row);
  assert.equal(spec.grow, label.id);
  assert.deepEqual(spec.growChain, [owner.id]);
  const records = uiChoicePreviewRecords(project, {}, 'qa_choice').slice(0, 3);
  const plan = uiRepeatPreviewRows(project, parts, row, records, {}, 800, 800, 100, part => part.text.length > 40 ? 220 : 20);
  assert.ok(plan.rows[2].height > plan.rows[0].height);
  for (const item of plan.rows) {
    const { byId, buttonLabels } = indexUiRepeatPreviewRecord(item.components);
    assert.equal(byId.get(label.id)?.component.text, item.record.values.choiceText);
    assert.equal(buttonLabels.get(click.id), item.record.values.choiceText);
  }
  assert.equal(records[0].values.choiceText, records[1].values.choiceText);
  const choices = parts.filter(component => component.page === row.page), initial = previewUiLogic(project, choices, 'ui:choice');
  for (const record of records.slice(0, 2)) {
    const chosen = previewUiLogic(project, choices, 'ui:choice', {}, [{ kind: 'record', componentId: click.id, pageInstance: initial.layers[0].instance, generation: initial.repeatPreview.choiceGeneration, recordKey: record.key }]);
    assert.equal(chosen.repeatPreview.choiceSelection?.targetId, record.targetId);
  }
  removeUiObjectComponent(project, 'ui:choice', click.id);
  assert.ok(parts.includes(owner) && parts.includes(label) && parts.includes(surface));
  assert.equal(uiRepeatRecordCanActivate(project, parts, click.id, records[0], {}), false);
  assert.ok(validateProject(project).some(issue => issue.severity === 'error' && /完整“当前选项”重复列表/.test(issue.message)));
});

test('system-row images never pick the first project image; removing the click restores the native list', () => {
  const { project, row } = list('gallery', 'galleryEntries');
  project.assets.push({ id: 'secret', name: '尚未解锁', kind: 'image', path: 'secret.png' });
  const parts = project.ui.components, [image, click, status] = addUiRepeatContent(project, row.id).map(id => parts.find(part => part.id === id)!);
  assert.deepEqual([image.recordImage, image.imageMode, image.assetId, click.recordAction, project.schemaVersion], ['thumbnail', 'image', undefined, 'activate', managedUiListFormat]);
  assert.ok(parts.some(part => part.objectId === click.objectId && part.kind === 'text' && !!part.propertyControls?.text));
  const lockedOwner = parts.find(part => part.id === status.objectId)!;
  assert.deepEqual(lockedOwner.propertyControls?.visible?.stack?.base, { kind: 'row', field: 'galleryLocked' });
  assert.equal(status.propertyControls?.visible, undefined);
  assert.equal(uiHasSystemRepeat(parts, 'galleryEntries'), true);
  removeUiObjectComponent(project, 'ui:gallery', click.id);
  assert.equal(uiHasSystemRepeat(parts, 'galleryEntries'), false);
  assert.equal(project.ui.components.find(part => part.id === image.id)?.recordImage, 'thumbnail');
});

test('adding history objects in a derived scheme keeps the original row and project intact', () => {
  const { project, row } = list('history', 'history');
  project.ui.instances = [{ id: 'derived', name: '另一套外观', components: [] }];
  project.ui.activeInstanceId = 'derived';
  const before = structuredClone(project);
  const edited = mutateProject(project, draft => { addUiRepeatContent(draft, row.id); });
  assert.deepEqual(project, before);
  assert.deepEqual(edited.ui.components, before.ui.components);
  const local = edited.ui.instances![0].components, visible = effectiveUiComponents(edited.ui);
  assert.equal(local.filter(part => part.objectRoot && part.parentId === row.id).length, 2);
  assert.equal(local.filter(part => part.objectId && part.kind === 'text').length, 2);
  assert.deepEqual(edited.variables, before.variables);
  assert.deepEqual(local.filter(part => part.objectId && part.kind === 'text').map(part => part.propertyControls?.text?.stack?.base), [{ kind: 'row', field: 'historySpeaker' }, { kind: 'row', field: 'historyDialogue' }]);
  assert.equal(edited.schemaVersion, 25);
  assert.ok(uiRepeatSpec(edited, visible, row).grow);
});

test('incomplete row creation rolls back components, variables and format together', () => {
  const { project, area, row } = list('save', 'saveSlots');
  area.editor = { locked: true };
  const locked = structuredClone(project);
  assert.throws(() => addUiRepeatContent(project, row.id), /解锁/);
  assert.deepEqual(project, locked);
  delete area.editor;
  while (project.ui.components.length < uiComponentLimit - 3) project.ui.components.push({ ...area, page: 'main', id: `filler_${project.ui.components.length}` });
  const before = structuredClone(project);
  assert.throws(() => addUiRepeatContent(project, row.id), /上限|仅剩/);
  assert.deepEqual(project, before);
});
