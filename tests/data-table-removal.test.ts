import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, createBlueprintGraph } from '../src/core/blueprint';
import { createItemTableResource } from '../src/core/content-browser';
import { dataTableRemovalImpact, removeDataTableMember } from '../src/core/data-table-removal';
import { createCustomUiPage } from '../src/core/game-flow';
import { createProject } from '../src/core/model';
import { addUiObjectComponent, insertUiObject } from '../src/core/ui-objects';

function fixture() {
  const project = createProject();
  createItemTableResource(project);
  createItemTableResource(project);
  const [table, other] = project.dataTables!;
  return { project, table, other };
}

test('删除列清理显式单元格并保护最后一列', () => {
  const { project, table } = fixture();
  assert.equal(dataTableRemovalImpact(project, table, { columnId: 'price' }).explicitCells, 2);
  removeDataTableMember(project, table, { columnId: 'price' });
  assert.ok(table.rows.every(row => !Object.hasOwn(row.cells, 'price')));
  assert.ok(table.structure.columns.every(column => column.id !== 'price'));
  table.structure.columns = table.structure.columns.slice(0, 1);
  assert.throws(() => removeDataTableMember(project, table, { columnId: 'title' }), /至少保留一列/);
});

test('蓝图列和购买引用按所属表检查', () => {
  const { project, table, other } = fixture();
  const graph = createBlueprintGraph('function', '购买');
  project.blueprints.push(graph);
  const buy = blueprintNodeDefaults('purchaseItem');
  Object.assign(buy.properties, { tableId: other.id, priceId: 'price', quantityId: 'quantity' });
  graph.nodes.push(buy);
  assert.equal(dataTableRemovalImpact(project, table, { columnId: 'price' }).problem, undefined);
  buy.properties.tableId = table.id;
  assert.match(dataTableRemovalImpact(project, table, { columnId: 'price' }).problem!, /购买/);
  assert.match(dataTableRemovalImpact(project, table, { columnId: 'quantity' }).problem!, /购买/);
  graph.nodes.pop();
  const field = blueprintNodeDefaults('tableField');
  Object.assign(field.properties, { tableId: table.id, columnId: 'title' });
  graph.nodes.push(field);
  assert.match(dataTableRemovalImpact(project, table, { columnId: 'title' }).problem!, /蓝图/);
});

test('枚举项保护默认值、行和蓝图固定写入，保留至少一项', () => {
  const { project, table, other } = fixture();
  const category = table.structure.columns.find(column => column.id === 'category')!;
  const optionId = category.enumeration!.options[1].id;
  assert.match(dataTableRemovalImpact(project, table, { columnId: 'category', optionId: String(category.defaultValue) }).problem!, /默认值/);
  assert.match(dataTableRemovalImpact(project, table, { columnId: 'category', optionId }).problem!, /数据行/);
  delete table.rows[1].cells.category;
  const graph = createBlueprintGraph('function', '写入类别');
  project.blueprints.push(graph);
  const write = blueprintNodeDefaults('setTableField');
  Object.assign(write.properties, { tableId: other.id, columnId: 'category', value: optionId });
  graph.nodes.push(write);
  assert.equal(dataTableRemovalImpact(project, table, { columnId: 'category', optionId }).problem, undefined);
  write.properties.tableId = table.id;
  assert.match(dataTableRemovalImpact(project, table, { columnId: 'category', optionId }).problem!, /写入类别/);
  graph.nodes.pop();
  removeDataTableMember(project, table, { columnId: 'category', optionId });
  assert.throws(() => removeDataTableMember(project, table, { columnId: 'category', optionId: String(category.defaultValue) }), /至少保留一个/);
});

test('列表筛选和字段绑定按所属表检查', () => {
  const { project, table, other } = fixture();
  const page = createCustomUiPage(project, '商品页');
  const row = insertUiObject(project, page.id, undefined, { name: '商品行' });
  row.tableRepeat = { tableId: other.id, pageSize: 3, filterFieldId: 'category' };
  const text = addUiObjectComponent(project, page.id, row.id, 'text', { tableFieldId: 'title' });
  assert.equal(dataTableRemovalImpact(project, table, { columnId: 'category' }).problem, undefined);
  assert.equal(dataTableRemovalImpact(project, table, { columnId: 'title' }).problem, undefined);
  row.tableRepeat!.tableId = table.id;
  assert.match(dataTableRemovalImpact(project, table, { columnId: 'category' }).problem!, /筛选/);
  assert.match(dataTableRemovalImpact(project, table, { columnId: 'title' }).problem!, /绑定/);
  assert.equal(text.tableFieldId, 'title');
});
