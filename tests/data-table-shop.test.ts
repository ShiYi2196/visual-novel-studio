import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, newNode, projectSchema, type Project } from '../src/core/model';
import { createItemTableResource, removeContentSelection } from '../src/core/content-browser';
import { createTableShop } from '../src/core/data-table-shop';
import { dataTableProblems } from '../src/core/data-table';
import { dataTablePreview } from '../src/core/data-table-preview';
import { createBlueprintIrVm } from '../src/core/blueprints/ir-vm';
import { buildExtension } from '../src/core/extension-authoring';
import { mergeResourceShare, planResourceShare } from '../src/core/resource-share';
import { validateProject } from '../src/core/validate';
import { compileGodotStory } from '../src/runtime/godot-story';
import { expectCandidate, install, sha256 } from './helpers/extension-packages';

function fixture() {
  const project = createProject('物品定义');
  const id = createItemTableResource(project);
  const shop = createTableShop(project, id, true);
  const table = project.dataTables![0];
  table.name = '行囊';
  table.rows[1].cells.title = '旧钥匙';
  table.structure.columns[2].enumeration!.options[1].name = '任务道具';
  return { project, table, shop };
}

function checkPurchase(project: Project, funds = 60) {
  projectSchema.parse(project);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  const { book, diagnostics, warnings } = compileGodotStory(project, {}, 'shop');
  assert.deepEqual([...diagnostics, ...warnings], []);
  const table = project.dataTables!.at(-1)!;
  const row = table.rows[1];
  assert.deepEqual(book.dataTables![table.id].order, table.rows.map(item => item.id));
  const event = book.uiEvents?.entries.find(graph => graph.blocks.some(block => block.statements.some(statement =>
    statement.kind === 'effect' && statement.effectId === 'writeTable')));
  assert.ok(event);
  const initial = structuredClone(row.cells);
  const values = new Map(project.variables.map(variable => [variable.id, variable.initial]));
  const balance = project.variables.find(variable => variable.type === 'number')!.id;
  const quest = project.variables.find(variable => variable.type === 'boolean')!.id;
  values.set(balance, funds);
  const state = dataTablePreview(project.dataTables!, values, { tableId: table.id, rowId: row.id });
  const rows = state.read(table.id, { operation: 'rows' });
  assert.ok(Array.isArray(rows));
  const key = state.read(table.id, { operation: 'row', mode: 'index', rows, index: 1 });
  const field = (columnId: string) => state.read(table.id, { operation: 'value', row: key, columnId });
  assert.deepEqual([field('title'), field('category'), field('price'), field('quantity')], ['旧钥匙', 'key', 30, 0]);
  const vm = createBlueprintIrVm(event, {
    readState: (scope, id, input) => scope === 'table' ? state.read(id, input) : values.get(id),
    writeState: (_, id, value) => { assert.ok(typeof value === 'boolean' || typeof value === 'string'); values.set(id, value); },
    writeTable: state.write,
  });
  const result = vm.start(event.graphId, {});
  assert.equal(result.status, 'completed', result.error?.message);
  assert.deepEqual([values.get(balance), values.get(quest), field('quantity'), state.changes.size],
    funds >= 30 ? [funds - 30, true, 1, 1] : [funds, false, 0, 0]);
  assert.deepEqual(row.cells, initial);
}

function startShop(project: Project) {
  const start = project.nodes.find(node => node.kind === 'start')!;
  const call = newNode('minigame', start.sceneId);
  assert.ok(call.kind === 'minigame');
  project.nodes.push({ ...call, template: 'preset', presetId: project.gamePresets![0].id,
    success: start.next, failure: start.next, cancel: start.next });
  start.next = call.id;
}

test('按当前行执行购买和任务分支，余额不足时无部分写入', () => {
  const { project } = fixture();
  checkPurchase(project);
  checkPurchase(project, 29);
});

test('跨工程复制玩法闭包：重映射冲突表，保留行、列、枚举身份和文字字面量', () => {
  const { project, table, shop } = fixture();
  table.rows[0].cells.title = table.id;
  const plan = planResourceShare(project, ['gamePreset:' + shop.presetId]);
  assert.ok(plan.data, plan.problems.join());
  const target = createProject('目标工程');
  target.dataTables = [structuredClone(table)];
  const merged = mergeResourceShare(target, plan.data).project;
  const copy = merged.dataTables![1];
  assert.notEqual(copy.id, table.id);
  assert.deepEqual(copy.rows, table.rows);
  assert.deepEqual(copy.structure, table.structure);
  startShop(merged);
  checkPurchase(merged);
});

test('内容包自动携带物品表，安装后页面与购买蓝图引用同一新表并写入本地参数', () => {
  const { project, shop, table } = fixture();
  const built = buildExtension(project, { pages: [], blueprints: [], gamePresets: [shop.presetId] },
    { id: 'author.shop-page', name: '商店', version: '1.0.0', author: '作者', license: '可自由使用', description: '示例' }, {});
  assert.ok(built.project && built.manifest, built.problems.join());
  const target = createProject('安装目标');
  target.variables = project.variables.map((variable, index) => ({ ...variable, id: 'local_' + index }));
  const bindings = Object.fromEntries(project.variables.map((variable, index) => [variable.id, target.variables[index].id]));
  const installed = expectCandidate(install(target, { manifest: { ...built.manifest, project: sha256('shop') }, project: built.project }, { bindings }));
  const mapped = installed.extensions!.installed[0].idMap[table.id];
  assert.notEqual(mapped, table.id);
  assert.equal(installed.dataTables![0].id, mapped);
  assert.deepEqual(installed.dataTables![0].rows, table.rows);
  assert.equal(installed.ui.customPages[0].components.find(component => component.tableRepeat)?.tableRepeat?.tableId, mapped);
  startShop(installed);
  checkPurchase(installed);
});

test('无效枚举、素材和列类型可定位，阻止删除被引用的表', () => {
  const { project, table } = fixture();
  const row = table.rows[1];
  row.cells.category = '不存在';
  assert.deepEqual(dataTableProblems(project)[0].dataTable, { tableId: table.id, rowId: row.id, columnId: 'category' });
  row.cells.category = 'key';
  row.cells.icon = 'missing';
  assert.deepEqual(dataTableProblems(project)[0].dataTable, { tableId: table.id, rowId: row.id, columnId: 'icon' });
  row.cells.icon = '';
  assert.throws(() => removeContentSelection(project, ['dataTable:' + table.id]), /引用|使用/);
  assert.equal(project.dataTables!.length, 1);
  const quantity = table.structure.columns.find(column => column.id === 'quantity')!;
  quantity.type = 'string'; quantity.defaultValue = '';
  for (const item of table.rows) item.cells.quantity = '';
  assert.ok(validateProject(project).some(issue => issue.message.includes('quantity') && issue.severity === 'error'));
});
