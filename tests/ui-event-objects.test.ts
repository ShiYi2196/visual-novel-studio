import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, type UiComponent } from '../src/core/model';
import { uiEventObjectDirectory } from '../src/core/ui-event-objects';
import { readUiObjectDrop, resolveUiEventObjectDrop, uiEventObjectDragReference, uiReferenceTargets } from '../src/core/ui-event-object-drag';
import { createUiEventGraph } from '../src/core/ui-logic';
import { addUiObjectComponent, insertUiObject } from '../src/core/ui-objects';

const component = (id: string, properties: Partial<UiComponent> = {}): UiComponent =>
  ({ id, kind: 'panel', page: 'main', text: '', x: 0, y: 0, width: 1, height: 1, ...properties });

test('引用字段匹配对象自身和直接成员，按字段能力过滤，不吞掉同类候选', () => {
  const peers = [component('parent', { objectRoot: true }), component('child', { objectRoot: true, parentId: 'parent' }),
    component('name', { name: '文字', kind: 'text', objectId: 'parent' }), component('title', { name: '文字', kind: 'text', objectId: 'parent' }),
    component('nested', { kind: 'text', objectId: 'child' }), component('image', { kind: 'image', objectId: 'parent' })];
  const text = new Set(['name', 'title', 'nested']);
  assert.deepEqual(uiReferenceTargets(peers, 'parent', new Set(['parent'])), ['parent']);
  assert.deepEqual(uiReferenceTargets(peers, 'parent', text), ['name', 'title']);
  assert.deepEqual(uiReferenceTargets(peers, 'child', text), ['nested']);
  assert.deepEqual(uiReferenceTargets(peers, 'parent', new Set(['nested'])), []);
  assert.deepEqual(uiReferenceTargets(peers, 'name', text), []);
  assert.deepEqual(uiReferenceTargets(peers, 'title', text, true), ['title']);
  assert.deepEqual(uiReferenceTargets(peers, 'image', new Set(['parent']), true), ['parent']);
  assert.deepEqual(uiReferenceTargets(peers, 'image', text, true), ['name', 'title']);
  assert.deepEqual(uiReferenceTargets(peers.filter(item => item.id !== 'parent'), 'title', text, true), []);
});

test('引用字段的拖入身份须与当前工程、页面和方案一致', () => {
  const project = createProject('对象字段'), page = 'ui:main';
  const owner = insertUiObject(project, page, undefined, { name: '标题区域' });
  const title = addUiObjectComponent(project, page, owner.id, 'text');
  const payload = uiEventObjectDragReference(project, page, owner.id);
  const read = (changes: object) => readUiObjectDrop(project, page, JSON.stringify({ ...payload, ...changes }));
  const objectId = read({});
  assert.equal(objectId, owner.id);
  assert.deepEqual(uiReferenceTargets(project.ui.components, objectId, new Set([owner.id])), [owner.id]);
  assert.deepEqual(uiReferenceTargets(project.ui.components, objectId, new Set([title.id])), [title.id]);
  assert.deepEqual(uiReferenceTargets(project.ui.components, title.id, new Set([owner.id, title.id]), true), [title.id]);
  assert.throws(() => read({ pageId: 'ui:say' }), /所属页面/);
  assert.throws(() => read({ instanceId: 'another' }), /当前方案/);
  assert.throws(() => read({ projectId: 'another' }), /其他作品/);
  assert.throws(() => read({ objectId: 1 }), /无效/);
});

test('事件目录按对象根分行，先出现的成员和子对象成员都能定位到各自的宿主', () => {
  const project = createProject('事件目录'), pageId = 'ui:main';
  const owner = insertUiObject(project, pageId, undefined, { name: '入口' });
  const icon = addUiObjectComponent(project, pageId, owner.id, 'image');
  const click = addUiObjectComponent(project, pageId, owner.id, 'button');
  const child = insertUiObject(project, pageId, undefined, { name: '标题', parentId: owner.id });
  const title = addUiObjectComponent(project, pageId, child.id, 'text');
  const empty = insertUiObject(project, pageId);
  const components = [icon, owner, title, child, click, empty];
  const snapshot = structuredClone(components), directory = uiEventObjectDirectory(components);
  assert.deepEqual([...directory.rows.keys()], [owner.id, child.id, empty.id]);
  assert.deepEqual(directory.rows.get(owner.id)?.members, [icon, click]);
  assert.deepEqual(directory.rows.get(child.id)?.members, [title]);
  assert.deepEqual(directory.rows.get(empty.id)?.members, []);
  for (const item of components) {
    assert.equal(directory.ownerByComponentId.get(item.id), directory.rows.get(item.objectId ?? item.id));
  }
  assert.deepEqual(directory.components, components);
  assert.deepEqual(components, snapshot);
});

test('事件目录拒绝独立控件、非对象宿主、跨页、循环和间接挂载', () => {
  const owner = component('owner', { objectRoot: true });
  const member = component('member', { kind: 'image', objectId: owner.id });
  const components = [
    owner, member,
    component('flat', { kind: 'button' }),
    component('flat_child', { kind: 'text', parentId: owner.id }),
    component('invalid_root', { kind: 'button', objectRoot: true }),
    component('ambiguous', { objectRoot: true, objectId: owner.id }),
    component('two_parents', { kind: 'text', objectId: owner.id, parentId: 'flat' }),
    component('wrong_host', { kind: 'text', objectId: 'flat' }),
    component('unattached', { kind: 'text', objectId: 'missing' }),
    component('foreign', { kind: 'text', objectId: owner.id, page: 'say' }),
    component('nested', { kind: 'text', objectId: member.id }),
    component('self', { kind: 'image', objectId: 'self' }),
    component('cycle_first', { kind: 'image', objectId: 'cycle_second' }),
    component('cycle_second', { kind: 'text', objectId: 'cycle_first' }),
  ];
  const directory = uiEventObjectDirectory(components);
  assert.deepEqual([...directory.rows.keys()], [owner.id]);
  assert.deepEqual(directory.rows.get(owner.id)?.members, [member]);
  assert.deepEqual([...directory.ownerByComponentId.keys()], [owner.id, member.id]);
  assert.deepEqual(directory.components, [owner, member]);
  const allowed = new Set(components.map(item => item.id));
  assert.deepEqual(uiReferenceTargets(components, owner.id, allowed), [owner.id, member.id]);
  for (const invalid of components.slice(2)) {
    assert.deepEqual(uiReferenceTargets(components, invalid.id, allowed), [], invalid.id);
    assert.deepEqual(uiReferenceTargets(components, invalid.id, allowed, true), [], invalid.id);
  }
});

test('重复编号的对象、其成员和重复编号的挂载都不能用于定位', () => {
  const owner = component('owner', { objectRoot: true });
  const components = [
    component('duplicate', { objectRoot: true }),
    component('duplicate', { objectRoot: true }),
    component('missing_owner', { kind: 'text', objectId: 'duplicate' }),
    owner,
    component('member', { kind: 'text', objectId: owner.id }),
    component('member', { kind: 'image', objectId: owner.id }),
  ];
  const directory = uiEventObjectDirectory(components);
  assert.deepEqual([...directory.rows.keys()], [owner.id]);
  assert.deepEqual(directory.rows.get(owner.id)?.members, []);
  assert.deepEqual([...directory.ownerByComponentId.keys()], [owner.id]);
  assert.deepEqual(directory.components, [owner]);
  const allowed = new Set(components.map(item => item.id));
  assert.deepEqual(uiReferenceTargets(components, 'duplicate', allowed), []);
  assert.deepEqual(uiReferenceTargets(components, 'missing_owner', allowed, true), []);
  assert.deepEqual(uiReferenceTargets(components, 'member', allowed, true), []);
  assert.deepEqual(uiReferenceTargets(components, owner.id, allowed), [owner.id]);
});

test('事件图按作品、页面和方案解析对象拖放，成员只能通过所属对象引用', () => {
  const project = createProject('事件图对象拖放'), pageId = 'ui:history';
  const owner = insertUiObject(project, pageId, undefined, { name: '记录区域' });
  const title = addUiObjectComponent(project, pageId, owner.id, 'text');
  const row = insertUiObject(project, pageId, undefined, { name: '记录行', parentId: owner.id });
  row.repeat = { source: 'history' };
  const nested = insertUiObject(project, pageId, undefined, { name: '行内标题', parentId: row.id });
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
  for (const objectId of [row.id, nested.id, title.id, 'missing']) assert.throws(() => resolve({ objectId }), /不能作为单一对象引用/);
  assert.throws(() => resolve({ version: 2 }), /版本或标识/);
  assert.throws(() => resolveUiEventObjectDrop(project, graph, pageId, '{'.repeat(513)), /无法读取/);
  assert.deepEqual(project, before);
  project.ui.instances = [{ id: 'skin', name: '备用方案', components: [], hiddenComponentIds: [] }];
  project.ui.activeInstanceId = 'skin';
  assert.throws(() => resolve({}), /当前方案/);
  const current = createUiEventGraph(project, pageId, '备用方案事件');
  const currentPayload = uiEventObjectDragReference(project, pageId, owner.id);
  assert.throws(() => resolve(currentPayload), /当前方案/);
  assert.equal(resolve(currentPayload, current).id, owner.id);
});

test('自定义页面可独立拖入子对象，重复编号或失效的对象引用被拒绝', () => {
  const project = createProject('子对象拖放'), pageId = 'tools';
  const components: UiComponent[] = [];
  project.ui.customPages.push({ id: pageId, name: '工具页', modal: false, components });
  const owner = insertUiObject(project, pageId);
  const child = insertUiObject(project, pageId, undefined, { name: '工具盒', parentId: owner.id });
  const member = addUiObjectComponent(project, pageId, child.id, 'text');
  const graph = createUiEventGraph(project, pageId, '工具页事件');
  const payload = uiEventObjectDragReference(project, pageId, child.id);
  assert.equal(payload.instanceId, 'custom');
  const resolve = () => resolveUiEventObjectDrop(project, graph, pageId, JSON.stringify(payload));
  assert.equal(resolve().id, child.id);
  assert.deepEqual(uiReferenceTargets(components, child.id, new Set([member.id])), [member.id]);
  components.push({ ...child });
  assert.throws(resolve, /不能作为单一对象引用/);
  components.pop();
  components.splice(components.indexOf(child), 1);
  assert.throws(resolve, /不能作为单一对象引用/);
  assert.deepEqual(uiReferenceTargets(components, member.id, new Set([member.id]), true), []);
});
