import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, type UiComponent } from '../src/core/model';
import { uiEventObjectDirectory } from '../src/core/ui-event-objects';
import { readUiObjectDrop, resolveUiEventObjectDrop, uiEventObjectDragReference, uiReferenceTargets } from '../src/core/ui-event-object-drag';
import { createUiEventGraph } from '../src/core/ui-logic';

const component = (id: string, properties: Partial<UiComponent> = {}): UiComponent =>
  ({ id, kind: 'panel', page: 'main', text: '', x: 0, y: 0, width: 100, height: 100, ...properties });

test('引用字段匹配对象自身和直接成员，按字段能力过滤，不吞掉同类候选', () => {
  const peers = [component('parent', { objectRoot: true }), component('child', { objectRoot: true, parentId: 'parent' }),
    component('name', { name: '文字', kind: 'text', objectId: 'parent' }), component('title', { name: '文字', kind: 'text', objectId: 'parent' }),
    component('nested', { kind: 'text', objectId: 'child' }), component('image', { kind: 'image', objectId: 'parent' }), component('legacy', { kind: 'text' })];
  const text = new Set(['name', 'title', 'nested', 'legacy']);
  assert.deepEqual(uiReferenceTargets(peers, 'parent', text), ['name', 'title']);
  assert.deepEqual(uiReferenceTargets(peers, 'child', text), ['nested']);
  assert.deepEqual(uiReferenceTargets(peers, 'legacy', text), ['legacy']);
  assert.deepEqual(uiReferenceTargets(peers, 'parent', new Set(['nested'])), []);
  assert.deepEqual(uiReferenceTargets(peers, 'name', text), []);
  assert.deepEqual(uiReferenceTargets(peers, 'title', text, true), ['title']);
  assert.deepEqual(uiReferenceTargets(peers, 'image', new Set(['parent']), true), ['parent']);
  assert.deepEqual(uiReferenceTargets(peers, 'image', text, true), ['name', 'title']);
  assert.deepEqual(uiReferenceTargets(peers.filter(item => item.id !== 'parent'), 'title', text, true), []);
});

test('引用字段的拖入身份须与当前工程、页面和方案一致', () => {
  const project = createProject('对象字段'), page = 'ui:main';
  const payload = uiEventObjectDragReference(project, page, 'title');
  const read = (changes: object) => readUiObjectDrop(project, page, JSON.stringify({ ...payload, ...changes }));
  assert.equal(read({}), 'title');
  assert.throws(() => read({ pageId: 'ui:say' }), /所属页面/);
  assert.throws(() => read({ instanceId: 'another' }), /当前方案/);
  assert.throws(() => read({ projectId: 'another' }), /其他作品/);
  assert.throws(() => read({ objectId: 1 }), /无效/);
});

test('事件图只列创作者对象与独立旧控件，成员与旧模板部件回到各自对象', () => {
  const components = [
    component('icon', { kind: 'image', objectId: 'modern' }),
    component('legacy_title', { kind: 'text', templatePart: 'title', parentId: 'legacy' }),
    component('modern', { objectRoot: true }),
    component('child', { objectRoot: true, parentId: 'modern' }),
    component('click', { kind: 'button', objectId: 'modern' }),
    component('legacy', { kind: 'button', template: { kind: 'imageButton' } }),
    component('nested_legacy', { kind: 'text', parentId: 'legacy' }),
  ];
  const snapshot = structuredClone(components), directory = uiEventObjectDirectory(components);
  assert.deepEqual([...directory.rows.keys()], ['modern', 'child', 'legacy', 'nested_legacy']);
  assert.deepEqual(directory.rows.get('modern')?.members.map(member => member.id), ['icon', 'click']);
  assert.deepEqual(directory.rows.get('legacy')?.members.map(member => member.id), ['legacy_title']);
  assert.equal(directory.ownerByComponentId.get('click')?.object.id, 'modern');
  assert.equal(directory.ownerByComponentId.get('legacy_title')?.object.id, 'legacy');
  assert.equal(directory.ownerByComponentId.get('child')?.object.id, 'child');
  assert.deepEqual(components, snapshot);
});

test('事件图不会把悬空或跨页的挂载成员当成独立对象，也不会误用成环的宿主', () => {
  const directory = uiEventObjectDirectory([
    component('modern', { objectRoot: true }),
    component('unattached', { kind: 'text', objectId: 'missing' }),
    component('foreign', { kind: 'text', objectId: 'modern', page: 'say' }),
    component('orphan_legacy', { kind: 'image', templatePart: 'icon', parentId: 'missing' }),
    component('cycle_first', { kind: 'image', templatePart: 'icon', parentId: 'cycle_second' }),
    component('cycle_second', { kind: 'text', templatePart: 'title', parentId: 'cycle_first' }),
  ]);
  assert.deepEqual([...directory.rows.keys()], ['modern', 'orphan_legacy']);
  assert.equal(directory.rows.get('modern')?.members.length, 0);
  assert.equal(directory.ownerByComponentId.has('unattached'), false);
  assert.equal(directory.ownerByComponentId.has('foreign'), false);
  assert.equal(directory.ownerByComponentId.has('cycle_first'), false);
});

test('对象拖放按实际作品、页面、方案和根对象身份解析，不接纳重复行或挂载成员', () => {
  const project = createProject('事件图对象拖放'), pageId = 'ui:messageBox';
  const owner = component('reference_object', { page: 'messageBox', objectRoot: true });
  project.ui.components.push(owner,
    component('reference_text', { page: 'messageBox', kind: 'text', objectId: owner.id }),
    component('reference_old', { page: 'messageBox', kind: 'text' }),
    component('reference_row', { page: 'messageBox', objectRoot: true, parentId: owner.id, repeat: { source: 'history' } }));
  const graph = createUiEventGraph(project, pageId, '对象拖放');
  const payload = uiEventObjectDragReference(project, pageId, owner.id), before = structuredClone(project);
  assert.equal(payload.instanceId, 'base');
  assert.equal(resolveUiEventObjectDrop(project, graph, pageId, JSON.stringify(payload)).id, owner.id);
  const resolve = (patch: object, candidate = graph) => resolveUiEventObjectDrop(project, candidate, pageId, JSON.stringify({ ...payload, ...patch }));
  assert.throws(() => resolve({ projectId: 'other_project' }), /其他作品/);
  assert.throws(() => resolve({ pageId: 'ui:main' }), /所属页面/);
  assert.throws(() => resolve({}, { ...graph, uiPageId: 'ui:say' }), /所属页面/);
  assert.throws(() => resolve({ instanceId: 'other_instance' }), /当前方案/);
  assert.throws(() => resolve({}, { ...graph, uiInstanceId: 'other_instance' }), /当前方案/);
  assert.throws(() => resolve({}, { ...graph, uiInstanceId: undefined }), /当前方案/);
  for (const objectId of ['reference_row', 'reference_text', 'reference_old', 'missing']) assert.throws(() => resolve({ objectId }), /不能作为单一对象引用/);
  assert.throws(() => resolve({ version: 2 }), /版本或标识/);
  assert.throws(() => resolveUiEventObjectDrop(project, graph, pageId, '{'.repeat(513)), /无法读取/);
  assert.deepEqual(project, before);
});
