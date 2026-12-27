import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { migrateBundledUiObjects } from '../scripts/lib/bundled-ui-objects';
import { createProject, type Project, type UiComponent, type UiPrefab } from '../src/core/model';
import { latestProjectFormat, UnsupportedProjectFormatError } from '../src/core/project-format';
import { assertAuthoredUiObjects } from '../src/core/ui-authored-objects';
import { requireUiSelectionObjectOwners } from '../src/core/ui-component-clipboard';
import { insertUiObjectRecipe } from '../src/core/ui-object-recipes';
import { loadProject, parseProject, prepareProjectRecovery, PROJECT_FILENAME, saveProject } from '../src/desktop/project-store';
import { ProjectEditHistory } from '../src/renderer/project-edit-history';

const button: UiComponent = { id: 'enter_game', page: 'main', kind: 'button', text: '开始游戏', action: 'start', x: .1, y: .2, width: .5, height: .3 };
const fixture = (): Project => ({ ...createProject('控件归属'), schemaVersion: latestProjectFormat });

test('独立控件不能通过打开、保存、恢复、粘贴或编辑事务重新进入作品', async context => {
  const directory = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'vns-ui-objects-'));
  context.after(() => fs.rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, PROJECT_FILENAME), original = fixture();
  original.ui.components.push(button);
  const bytes = JSON.stringify(original), previous = JSON.stringify(fixture());
  await fs.writeFile(file, bytes);
  await fs.writeFile(file + '.previous', previous);
  await assert.rejects(loadProject(file), UnsupportedProjectFormatError);
  await assert.rejects(saveProject(file, original), /开始游戏.*enter_game.*独立控件/);
  assert.throws(() => prepareProjectRecovery(original), UnsupportedProjectFormatError);
  assert.throws(() => requireUiSelectionObjectOwners([button]), UnsupportedProjectFormatError);
  const history = new ProjectEditHistory(fixture(), { allow: () => true, reset() {} }, () => assert.fail('不应提交'));
  assert.throws(() => history.commitUi('导入页面', draft => { draft.ui.components.push(button); }), /独立控件/);
  assert.equal(history.project.ui.components.length, 0);
  assert.equal(await fs.readFile(file, 'utf8'), bytes);
  assert.equal(await fs.readFile(file + '.previous', 'utf8'), previous);
});

test('已归属的组件也不能带入旧模板、部件标记和联动字号', () => {
  const project = fixture();
  insertUiObjectRecipe(project, 'ui:main', 'imageButton');
  for (const field of [{ template: { kind: 'imageButton' } }, { templatePart: 'icon' }, { templateFontSize: 24 }]) {
    const source = structuredClone(project);
    Object.assign(source.ui.components[0], field);
    assert.throws(() => parseProject(source), UnsupportedProjectFormatError);
    assert.throws(() => prepareProjectRecovery(source), UnsupportedProjectFormatError);
  }
});

test('继承方案只覆盖成员仍可读写，未启用方案、页面、预制体及实例基准也要检查', () => {
  const project = fixture(), { ui } = project;
  const root = insertUiObjectRecipe(project, 'ui:main', 'button');
  const text = ui.components.find(item => item.objectId === root.id && item.kind === 'text')!;
  ui.instances = [{ id: 'second', name: '第二方案', components: [{ ...text, text: '新的标题' }] }];
  assert.equal(parseProject(project).project.ui.instances?.[0].components[0].objectId, root.id);
  assert.throws(() => assertAuthoredUiObjects({ ...ui, instances: [{ ...ui.instances![0], components: [button] }] }), /第二方案/);
  assert.throws(() => assertAuthoredUiObjects({ ...ui, customPages: [{ id: 'bag', name: '物品栏', modal: true, components: [{ ...button, page: 'custom' }] }] }), /物品栏/);
  const prefab: UiPrefab = { version: 1, id: 'prefab', name: '旧组合', revision: 1, rootId: button.id, components: [button], graphs: [], animations: [], bindings: [], exposed: [] };
  assert.throws(() => assertAuthoredUiObjects({ ...ui, prefabs: [prefab] }), /旧组合/);
  assert.throws(() => assertAuthoredUiObjects({ ...ui, prefabInstances: [{ id: 'copy', prefabId: prefab.id, pageId: 'ui:main', rootId: 'placed', ids: { enter_game: 'placed' }, bindings: {}, baseline: prefab }] }), /实例基准/);
});

test('离线拆分后的按钮保留布局、文字和点击操作，再次执行不会生成重复对象', async context => {
  const original = fixture();
  original.ui.components.push(button);
  const before = structuredClone(original), converted = migrateBundledUiObjects(original);
  assert.deepEqual(original, before);
  assert.deepEqual(migrateBundledUiObjects(converted), converted);
  const directory = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'vns-ui-copy-'));
  context.after(() => fs.rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, PROJECT_FILENAME);
  await saveProject(file, converted);
  const { project } = await loadProject(file), { components } = project.ui;
  const click = components.find(item => item.kind === 'button')!;
  const owner = components.find(item => item.objectRoot && item.id === click.objectId)!;
  assert.deepEqual([owner.x, owner.y, owner.width, owner.height], [button.x, button.y, button.width, button.height]);
  assert.ok(components.some(item => item.objectId === owner.id && item.kind === 'text' && item.text === button.text));
  assert.ok(click.action === 'start' || components.some(item => item.controller?.routes.some(route => route.kind === 'action' && route.targetId === click.id && route.action === 'start')));
});
