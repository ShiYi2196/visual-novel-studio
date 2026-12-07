import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, projectSchema, uiComponentSchema } from '../src/core/model';
import { uiBuiltinAdapters } from '../src/core/ui-builtin-components';
import { uiComponentKinds, uiPaletteKinds, createUiComponent } from '../src/core/ui-component-catalog';
import { addUiObjectComponent, addUiObjectPageMedia, insertUiObject } from '../src/core/ui-objects';
import { uiPageFeatureAddProblem } from '../src/core/ui-page-settings-authoring';
import { pageAndBindingFormat } from '../src/core/project-format';
import { placeSystemUiPrefab, systemPrefabPlacementProblem } from '../src/core/ui-system-prefab-placement';
import { systemUiPrefabs } from '../src/core/ui-system-prefabs';
import { pageSystemRoles } from '../src/core/ui-system-presenters';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';

for (const destination of ['ui:main', 'ordinary'] as const) test(`官方预制体可放入${destination}而不赋予系统用途`, () => {
  for (const prefab of systemUiPrefabs) {
    const project = createProject();
    project.ui.components = [];
    project.ui.customPages = [{ id: 'ordinary', name: '普通容器', modal: false, opening: { presentation: 'overlay', wait: false, input: 'none' }, components: [] }];
    const before = structuredClone(project);
    assert.equal(systemPrefabPlacementProblem(project, prefab.id, destination), undefined, prefab.id);
    assert.deepEqual(project, before, '预检不写作品');
    const rootId = placeSystemUiPrefab(project, prefab.id, destination);
    const components = destination === 'ordinary' ? project.ui.customPages[0].components : project.ui.components;
    assert.ok(components.some(component => component.id === rootId), prefab.id);
    assert.ok(components.every(component => !component.scriptBehaviors?.some(mount => mount.builtin?.type === 'systemPresenter')), prefab.id);
    assert.deepEqual(project.ui.systemPageDefaults, before.ui.systemPageDefaults);
    assert.deepEqual(project.ui.pageInterfaces?.[destination], before.ui.pageInterfaces?.[destination]);
    assert.deepEqual(project.ui.customPages[0].opening, before.ui.customPages[0].opening);
    assert.deepEqual(resolveUiControllerPage(project, components, destination).problems, [], prefab.id);
    project.schemaVersion = pageAndBindingFormat(project);
    assert.doesNotThrow(() => projectSchema.parse(project), prefab.id);
  }
});

test('全部组件目录使用通用放置权限，原生用途映射不再过滤添加菜单', () => {
  const project = createProject();
  for (const kind of uiComponentKinds) {
    assert.ok(uiBuiltinAdapters[kind].allowedPages.includes('main'), kind);
    assert.ok(uiBuiltinAdapters[kind].allowedPages.includes('custom'), kind);
    assert.ok(uiComponentSchema.safeParse(createUiComponent(project, 'main', kind, `sample_${kind.toLowerCase()}`)).success, kind);
  }
  for (const kind of ['choiceList', 'saveSlots', 'historyList', 'keyboard', 'chapterTitle'] as const) assert.ok(uiPaletteKinds('main').includes(kind));
});

test('普通页面中的组件保留结构和输入互斥校验，拒绝时没有半次挂载', () => {
  const project = createProject();
  project.ui.customPages = [{ id: 'ordinary', name: '普通页面', modal: false, components: [] }];
  const root = insertUiObject(project, 'ordinary');
  const first = addUiObjectComponent(project, 'ordinary', root.id, 'choiceList');
  assert.equal(first.objectId, root.id);
  const before = structuredClone(project);
  assert.throws(() => addUiObjectComponent(project, 'ordinary', root.id, 'button'), /只能有一个接收输入/);
  assert.deepEqual(project, before);
  assert.equal(uiComponentSchema.safeParse({ ...first, binding: 'dialogue' }).success, false);
  assert.equal(uiComponentSchema.safeParse({ ...first, kind: 'panel', dialogueIndicator: { version: 1 }, objectId: undefined }).success, false);
  const mediaRoot = insertUiObject(project, 'ordinary');
  addUiObjectPageMedia(project, 'ordinary', mediaRoot.id, 'indicator');
  assert.deepEqual(pageSystemRoles(project, 'ordinary'), []);
  assert.match(uiPageFeatureAddProblem(project, 'ordinary', 'dialogueIndicator')!, /已有/);
});

test('对白布局可放入普通页面的空对象，已有内容和锁定对象仍不被覆盖', () => {
  const project = createProject();
  project.ui.customPages = [{ id: 'ordinary', name: '自由对白', components: [], modal: false }];
  const host = insertUiObject(project, 'ordinary', undefined, { x: 0, y: 0, width: 1, height: 1 });
  const sibling = insertUiObject(project, 'ordinary', 'text', { name: '页内原文字' });
  host.editor = { locked: true };
  const before = structuredClone(project);
  assert.throws(() => placeSystemUiPrefab(project, 'say', 'ordinary', { parentId: host.id }), /解锁/);
  assert.deepEqual(project, before);
  delete host.editor;
  const oldSibling = structuredClone(sibling);
  const rootId = placeSystemUiPrefab(project, 'say', 'ordinary', { parentId: host.id });
  const parts = project.ui.customPages[0].components;
  assert.equal(parts.find(component => component.id === rootId)?.parentId, host.id);
  assert.deepEqual(parts.find(component => component.id === sibling.id), oldSibling);
  assert.ok(resolveUiControllerPage(project, parts, 'ordinary').components.some(component => component.binding === 'dialogue'));
  assert.deepEqual(pageSystemRoles(project, 'ordinary'), []);
  const placed = structuredClone(project);
  assert.throws(() => placeSystemUiPrefab(project, 'say', 'ordinary', { parentId: host.id }), /空对象/);
  assert.deepEqual(project, placed);
});
