import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, uiComponentLimit, type Project, type UiComponent } from '../src/core/model';
import { mutateProject } from '../src/core/project-mutation';
import { applyUiMultiEdit, planUiMultiEdit, readUiMultiSelection, type UiMultiEdit, type UiMultiEditScope, type UiMultiProperty } from '../src/core/ui-multi-edit';
import { insertUiObject } from '../src/core/ui-objects';

const component = (id: string, patch: Partial<UiComponent> = {}): UiComponent => (
  { id, name: id, page: 'main', kind: 'text', text: '标题', x: .1, y: .2, width: .3, height: .1, ...patch }
);
const scopeOf = (project: Project): UiMultiEditScope => ({ projectId: project.id, page: 'main', ownerId: project.ui.activeInstanceId });
const set = (property: UiMultiProperty, value: string | number): UiMultiEdit => ({ property, mode: 'set', value });
const reset = (property: UiMultiProperty): UiMultiEdit => ({ property, mode: 'reset' });

function fixture() {
  const project = createProject('对象共同属性');
  const object = component('object', { kind: 'panel', objectRoot: true, text: '', style: { opacity: .8 } });
  const sharedRect = { objectId: object.id, x: 0, y: 0, width: 1, height: 1 };
  const caption = component('caption', { ...sharedRect, style: { fontSize: 24, opacity: .5, shadowX: 4 } });
  const input = component('input', { ...sharedRect, kind: 'button', skin: { hideText: true } });
  const legacy = component('legacy', { style: { fontSize: 40, opacity: .4 } });
  project.ui.components = [object, caption, input, legacy];
  project.assets = [{ id: 'font_asset', kind: 'font', name: '项目字体', path: 'assets/font.ttf' }];
  project.variables = [{ id: 'size', name: '阅读字号', type: 'number', initial: 51, persistent: false }];
  return { project, object, caption, input, legacy, selected: [object.id, legacy.id] };
}

test('new text objects and buttons with visible captions expose all common text properties', () => {
  const project = createProject('新建共同文字');
  const title = insertUiObject(project, 'ui:main', 'text');
  const button = insertUiObject(project, 'ui:main', 'button', { text: '继续', skin: { hideText: false } });
  const selected = [title.id, button.id], scope = scopeOf(project);
  const members = selected.map(id => project.ui.components.find(item => item.objectId === id)!);
  const selection = readUiMultiSelection(project, scope, selected);
  assert.deepEqual(selection.fields.map(field => field.property), ['opacity', 'font', 'fontSize', 'textColor']);
  assert.deepEqual(selection.textProblems, []);
  for (const field of selection.fields.filter(field => field.property !== 'opacity')) {
    assert.deepEqual(field.targets.map(target => target.id), members.map(member => member.id));
  }
  assert.deepEqual(applyUiMultiEdit(project, scope, selected, [set('fontSize', 39)]), members.map(member => member.id));
  assert.ok(project.ui.components.filter(item => item.objectId).every(item => item.style?.fontSize === 39));
});

test('mixed object and legacy selection writes only the authored records for each property', () => {
  const { project, caption, input, legacy, object, selected } = fixture();
  const before = structuredClone(project), scope = scopeOf(project);
  const selection = readUiMultiSelection(project, scope, selected);
  const opacity = selection.fields.find(field => field.property === 'opacity')!;
  const size = selection.fields.find(field => field.property === 'fontSize')!;
  assert.deepEqual(opacity.targets.map(target => [target.id, target.value]), [[object.id, .8], [legacy.id, .4]]);
  assert.deepEqual(size.targets.map(target => [target.id, target.value]), [[caption.id, 24], [legacy.id, 40]]);
  assert.match(size.targets[0].name, /object.*caption/);
  assert.deepEqual(project, before);

  const edits = [set('opacity', .65), set('font', 'font_asset'), set('fontSize', 36), set('textColor', '#12345680')];
  const appearance = { fontAssetId: 'font_asset', fontSize: 36, textColor: '#12345680' };
  const next = mutateProject(project, draft => {
    assert.deepEqual(new Set(applyUiMultiEdit(draft, scope, selected, edits)), new Set([object.id, caption.id, legacy.id]));
  });
  assert.deepEqual(next.ui.components[0], { ...object, style: { opacity: .65 } });
  assert.deepEqual(next.ui.components[1], { ...caption, style: { ...caption.style, ...appearance } });
  assert.equal(next.ui.components[2], input);
  assert.deepEqual(next.ui.components[3].style, { opacity: .65, ...appearance });
  assert.deepEqual(project, before);
  assert.equal(mutateProject(next, draft => { applyUiMultiEdit(draft, scope, selected, edits); }), next);

  const restored = mutateProject(next, draft => {
    assert.deepEqual(applyUiMultiEdit(draft, scope, selected, [reset('font'), reset('fontSize'), reset('textColor')]), [caption.id, legacy.id]);
  });
  assert.equal(restored.ui.components[0], next.ui.components[0]);
  assert.deepEqual(restored.ui.components[1], { ...caption, style: { opacity: .5, shadowX: 4 } });
  assert.deepEqual(restored.ui.components[3].style, { opacity: .65 });
});

test('only unambiguous attached text qualifies and an unsupported text edit does not block standalone opacity', () => {
  for (const mode of ['several captions', 'no caption'] as const) {
    const { project, object, caption, input, selected } = fixture();
    const scope = scopeOf(project);
    if (mode === 'several captions') input.skin = { hideText: false };
    else { delete caption.objectId; caption.parentId = object.id; }
    const before = structuredClone(project), selection = readUiMultiSelection(project, scope, selected);
    const problem = mode === 'several captions' ? /多个.*单独编辑组件/ : /没有可显示文字的组件/;
    assert.deepEqual(selection.fields.map(field => field.property), ['opacity']);
    assert.deepEqual(selection.problems, []);
    assert.equal(selection.textUnavailable, true);
    assert.deepEqual(selection.textProblems.map(item => item.id), [object.id]);
    assert.match(selection.textProblems[0].message, problem);
    assert.throws(() => applyUiMultiEdit(project, scope, selected, [set('opacity', .55), set('fontSize', 38)]), problem);
    assert.deepEqual(project, before);
    assert.deepEqual(applyUiMultiEdit(project, scope, selected, [set('opacity', .55)]), selected);
    assert.equal(project.ui.components[1], caption);
  }
});

test('direct and routed attachment edits honor the attachment, object, and ancestor locks', () => {
  for (const locked of ['attachment', 'object', 'ancestor'] as const) {
    const { project, object, caption, legacy, selected } = fixture();
    const ancestor = component('ancestor', { kind: 'panel', text: '' });
    project.ui.components.push(ancestor);
    object.parentId = ancestor.id;
    const lockedTarget = locked === 'attachment' ? caption : locked === 'object' ? object : ancestor;
    lockedTarget.editor = { locked: true };
    const before = structuredClone(project), scope = scopeOf(project);
    const selection = readUiMultiSelection(project, scope, selected);
    const size = selection.fields.find(field => field.property === 'fontSize')!;
    const opacity = selection.fields.find(field => field.property === 'opacity')!;
    assert.equal(size.problems[0].id, caption.id);
    assert.equal(opacity.problems.length, locked === 'attachment' ? 0 : 1);
    assert.throws(() => applyUiMultiEdit(project, scope, selected, [set('fontSize', 38), set('opacity', .55)]), /锁定/);
    assert.throws(() => applyUiMultiEdit(project, scope, [caption.id, legacy.id], [set('opacity', .55)]), /锁定/);
    assert.deepEqual(project, before);
  }
});

test('resolved text retains its own property source; apply rechecks changed attachments', () => {
  const { project, object, caption, input, selected } = fixture();
  const scope = scopeOf(project), edits = [set('opacity', .55), set('fontSize', 38)];
  assert.deepEqual(planUiMultiEdit(project, scope, selected, edits).problems, []);
  caption.propertyControls = { fontSize: { mode: 'follow', parameterId: 'size' } };
  const before = structuredClone(project), selection = readUiMultiSelection(project, scope, selected);
  const size = selection.fields.find(field => field.property === 'fontSize')!;
  assert.equal(size.targets[0].value, 51);
  assert.equal(size.targets[0].designValue, 24);
  assert.match(size.targets[0].source, /阅读字号/);
  assert.throws(() => applyUiMultiEdit(project, scope, selected, edits), /阅读字号/);
  assert.deepEqual(project, before);

  delete caption.propertyControls;
  input.skin = { hideText: false };
  const ambiguous = structuredClone(project);
  assert.equal(planUiMultiEdit(project, scope, selected, edits).problems[0].id, object.id);
  assert.throws(() => applyUiMultiEdit(project, scope, selected, edits), /多个/);
  assert.deepEqual(project, ambiguous);
});

test('capacity counts distinct authored object and attachment overrides and skips unchanged records', () => {
  const { project, object, caption, legacy, selected } = fixture();
  const upstreamCaption = { ...caption, style: { ...caption.style, fontSize: 29 } };
  const local = [structuredClone(legacy), ...Array.from({ length: uiComponentLimit - 2 }, (_, index) => component('filler_' + index, { page: 'choice' }))];
  project.ui.instances = [{ id: 'parent', name: '上级方案', components: [upstreamCaption] },
    { id: 'child', name: '当前方案', baseUiId: 'parent', components: local }];
  project.ui.activeInstanceId = 'child';
  const scope = scopeOf(project), before = structuredClone(project), selection = readUiMultiSelection(project, scope, selected);
  const size = selection.fields.find(field => field.property === 'fontSize')!;
  assert.equal(selection.inheritedCount, 2);
  assert.equal(size.targets[0].value, 29);
  assert.match(size.targets[0].source, /上级方案/);
  const both = [set('opacity', .55), set('fontSize', 38)];
  assert.throws(() => applyUiMultiEdit(project, scope, selected, both), /还可建立 1.*需要 2/);
  assert.deepEqual(project, before);

  const textOnly = [set('opacity', .8), set('fontSize', 38)];
  assert.deepEqual(planUiMultiEdit(project, scope, selected, textOnly).inheritedIds, [caption.id]);
  const next = mutateProject(project, draft => { applyUiMultiEdit(draft, scope, selected, textOnly); });
  assert.equal(next.ui.instances![1].components.length, uiComponentLimit);
  assert.deepEqual(next.ui.instances![1].components.at(-1), { ...upstreamCaption, style: { ...upstreamCaption.style, fontSize: 38 } });
  assert.equal(next.ui.instances![0], project.ui.instances[0]);
  assert.equal(next.ui.components[0], object);
  assert.deepEqual(project, before);
});
