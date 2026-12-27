import assert from 'node:assert/strict';
import test from 'node:test';
import { createItemTableResource } from '../src/core/content-browser';
import { createCustomUiPage } from '../src/core/game-flow';
import { createProject } from '../src/core/model';
import { uiControllerTargetMatches } from '../src/core/ui-controller-routes';
import { addUiObjectComponent, insertUiObject } from '../src/core/ui-objects';
import { setUiPropertyControl, uiPropertyControlChange } from '../src/core/ui-property-control';
import { setUiTableField, setUiTableRepeat, uiTableSystemRepeatProblem } from '../src/core/ui-table-authoring';
import { uiTablePage } from '../src/core/ui-table-repeat';

function fixture() {
  const project = createProject('自定义列表');
  const first = createItemTableResource(project), second = createItemTableResource(project);
  const page = createCustomUiPage(project, '陈列');
  const group = insertUiObject(project, page.id);
  const row = insertUiObject(project, page.id, undefined, { parentId: group.id });
  const text = addUiObjectComponent(project, page.id, row.id, 'text');
  const child = insertUiObject(project, page.id, undefined, { parentId: row.id });
  const image = addUiObjectComponent(project, page.id, child.id, 'image', { imageMode: 'image' });
  return { project, page, group, row, child, text, image, first, second };
}

test('换表和取消重复只清理本行的失效字段，锁住后代时整笔拒绝', () => {
  const { project, page, row, child, text, image, first, second } = fixture();
  const sibling = insertUiObject(project, page.id);
  const other = addUiObjectComponent(project, page.id, sibling.id, 'text');
  setUiTableRepeat(project, page.id, sibling.id, first);
  setUiTableField(project, page.id, other.id, 'quantity');
  setUiTableRepeat(project, page.id, row.id, first);
  setUiTableField(project, page.id, text.id, 'title');
  setUiTableField(project, page.id, image.id, 'icon');
  const columns = project.dataTables![1].structure.columns;
  columns.find(column => column.id === 'icon')!.id = 'picture';
  child.editor = { locked: true };
  const before = structuredClone(project);
  for (const target of ['', second, 'missing']) {
    assert.throws(() => setUiTableRepeat(project, page.id, row.id, target), /解锁|重新选择数据表/);
    assert.deepEqual(project, before);
  }
  delete child.editor;
  setUiTableRepeat(project, page.id, row.id, second);
  assert.deepEqual([text.tableFieldId, image.tableFieldId, other.tableFieldId], ['title', undefined, 'quantity']);
  assert.throws(() => setUiTableField(project, page.id, image.id, 'title'), /重复行字段/);
  setUiTableField(project, page.id, image.id, 'picture');
  setUiTableRepeat(project, page.id, row.id, '');
  assert.deepEqual([row.tableRepeat, text.tableFieldId, image.tableFieldId, other.tableFieldId], [undefined, undefined, undefined, 'quantity']);
  assert.deepEqual(uiTablePage(project, page).problems, []);
});

test('内容来源和字段互斥，涵盖活动及停用的接线，也允许解除原来源和调整其他属性', () => {
  const { project, page, group, row, text, image, first } = fixture();
  setUiTableRepeat(project, page.id, row.id, first);
  const route = { kind: 'text', binding: 'title', targetId: text.id } as const;
  for (const enabled of [true, false]) {
    group.controller = { version: 1, enabled, routes: [route] };
    assert.throws(() => setUiTableField(project, page.id, text.id, 'title'), /内容来源|内容接线/);
  }
  delete group.controller;
  const source = { mode: 'follow', parameterId: 'name' } as const;
  project.variables.push({ id: source.parameterId, name: '名称', type: 'string', initial: '标题', persistent: false });
  setUiPropertyControl(project, text.id, page.id, 'text', source);
  assert.throws(() => setUiTableField(project, page.id, text.id, 'title'), /内容来源/);
  setUiPropertyControl(project, text.id, page.id, 'text');
  setUiTableField(project, page.id, text.id, 'title');
  assert.equal(uiControllerTargetMatches(project, route, text, page.components, page.id), false);
  assert.throws(() => setUiPropertyControl(project, text.id, page.id, 'text', source), /重复行字段/);
  setUiTableField(project, page.id, image.id, 'icon');
  assert.match(uiPropertyControlChange(project, image, 'image', source).problem!, /重复行字段/);
  project.variables.push({ id: 'shown', name: '显示', type: 'boolean', initial: true, persistent: false });
  setUiPropertyControl(project, image.id, page.id, 'visible', { mode: 'follow', parameterId: 'shown' });
  assert.deepEqual(uiTablePage(project, page).problems, []);
});

test('禁止系统用途页面、嵌套列表和不可重复的后代，允许修复已经失效的来源', () => {
  const { project, page, group, row, child, text, image, first } = fixture();
  const repeat = (ownerId: string) => setUiTableRepeat(project, page.id, ownerId, first);
  page.components.push({ ...image, id: 'unsupported', kind: 'progress' });
  assert.throws(() => repeat(row.id), /只支持面板/);
  page.components.pop();
  group.repeat = { source: 'history' };
  assert.throws(() => repeat(row.id), /不能嵌套/);
  delete group.repeat;
  group.scriptBehaviors = [{ id: 'role', graphId: 'role', event: 'show', inputs: {}, builtin: { type: 'systemPresenter', version: 1, fields: { role: 'main' } } }];
  assert.throws(() => repeat(row.id), /自定义普通游戏页/);
  delete group.scriptBehaviors;
  repeat(row.id);
  assert.throws(() => repeat(child.id), /不能嵌套/);
  assert.throws(() => repeat(group.id), /不能嵌套/);
  assert.match(uiTableSystemRepeatProblem(page.components, group)!, /子对象/);
  assert.match(uiTableSystemRepeatProblem(page.components, child)!, /重复行/);
  setUiTableField(project, page.id, text.id, 'price');
  delete project.dataTables;
  setUiTableRepeat(project, page.id, row.id, '');
  assert.deepEqual([row.tableRepeat, text.tableFieldId], [undefined, undefined]);
});
