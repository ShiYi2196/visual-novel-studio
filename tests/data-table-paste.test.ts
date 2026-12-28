import assert from 'node:assert/strict';
import test from 'node:test';
import { createItemTable, dataTableRowLimit } from '../src/core/data-table';
import { prepareTablePaste, tableValueNames } from '../src/core/data-table-paste';
import { createProject } from '../src/core/model';

function fixture() {
  const project = createProject();
  const table = createItemTable('卡牌');
  const items = createItemTable();
  table.structure.columns.push({ id: 'reward', name: '奖励', type: 'tableRow', targetTableId: items.id, state: false, defaultValue: items.rows[1].id });
  project.dataTables = [table, items];
  project.assets.push({ id: 'moon', name: '月亮', path: 'moon.png', kind: 'image' });
  const paste = (text: string, header = true) => prepareTablePaste(table, tableValueNames(project, table), text, header);
  return { table, items, paste };
}

test('粘贴按列名、标识或位置解析，保留引号内的制表符、换行和双引号', () => {
  const { paste, table, items } = fixture();
  const initial = structuredClone(table);
  const { fields, rows } = paste('\uFEFF奖励\t任务物品\t图标\t类别\t物品名称\tprice\r\n铜钥匙\t是\t月亮\t关键道具\t"星\t""河""\r\n牌"\t1.25e2\r\n\t否\t\t补给\t雾\t\r\n');
  assert.deepEqual(fields.map(column => column.id), ['reward', 'quest', 'icon', 'category', 'title', 'price']);
  assert.deepEqual(rows, [{ reward: items.rows[1].id, quest: true, icon: 'moon', category: 'key', title: '星\t"河"\n牌', price: 125 }, { title: '雾' }]);
  assert.deepEqual(paste('白银\t-3.5\tkey\r\n 月影 \t0\t', false).rows, [{ title: '白银', price: -3.5, category: 'key' }, { title: ' 月影 ', price: 0 }]);
  assert.deepEqual(table, initial);
});

test('名称冲突拒绝猜测，可按目标表稳定标识消歧，停用行不可选', () => {
  const { table, items, paste } = fixture();
  items.rows[2].cells.title = '面包';
  assert.throws(() => paste('奖励\n面包'), /重名/);
  assert.deepEqual(paste('奖励\n' + items.rows[0].id).rows, [{ reward: items.rows[0].id }]);
  items.rows[0].enabled = false;
  assert.throws(() => paste('奖励\n' + items.rows[0].id), /找不到/);
  table.structure.columns[0].name = '奖励';
  assert.throws(() => paste('奖励\n铜钥匙'), /重名/);
  assert.throws(() => paste('title\ttitle\n甲\t乙'), /多次指定/);
});

test('无效单元格、错列、超长及超出行限均在追加前拒绝', () => {
  const { table, paste } = fixture();
  const initial = structuredClone(table);
  assert.throws(() => paste('价格\n20\nNaN'), /第 3 行「价格」/);
  assert.throws(() => paste('价格\n1e999'), /有效数值/);
  assert.throws(() => paste('任务物品\n有'), /开关/);
  assert.throws(() => paste('类别\n未分类'), /第 2 行「类别」/);
  assert.throws(() => paste('图标\n未导入'), /找不到/);
  assert.throws(() => paste('物品名称\n"开头'), /引号/);
  assert.throws(() => paste('物品名称\n"一"二'), /引号/);
  assert.throws(() => paste('物品名称\t价格\n过短'), /第 2 行有 1 列/);
  assert.throws(() => paste('物品名称\n' + '星'.repeat(8193)), /8192/);
  const free = dataTableRowLimit - table.rows.length;
  assert.equal(paste('雪\n'.repeat(free), false).rows.length, free);
  assert.throws(() => paste('雪\n'.repeat(free + 1), false), /还能添加/);
  assert.deepEqual(table, initial);
});
