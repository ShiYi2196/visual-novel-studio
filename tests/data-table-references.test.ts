import assert from 'node:assert/strict';
import test from 'node:test';
import { addRewardLookup as lookup, addRewards } from '../scripts/lib/data-table-reference-fixture';
import { createBlueprintIrVm } from '../src/core/blueprints/ir-vm';
import { blueprintNodeDefaults } from '../src/core/blueprint';
import { runBlueprintTrial } from '../src/core/blueprint-trial';
import { prepareBlueprintTrial } from '../src/core/blueprint-trial-contract';
import { copyAssetSelection, createContentFolder, createItemTableResource, createTableFromStructure, removeContentSelection } from '../src/core/content-browser';
import { copyEnumColumn, dataRowUsage, dataTableProblems, dataTableSchema, referencedDataTables, type DataTable } from '../src/core/data-table';
import { configureTableNode } from '../src/core/data-table-blueprint';
import { dataTablePreview } from '../src/core/data-table-preview';
import { createTableShop } from '../src/core/data-table-shop';
import { buildExtension } from '../src/core/extension-authoring';
import { createProject, projectSchema } from '../src/core/model';
import { mutateProject } from '../src/core/project-mutation';
import { pageAndBindingFormat, withAuthorWorkflowFormat } from '../src/core/project-format';
import { mergeResourceShare, planResourceShare } from '../src/core/resource-share';
import { validateProject } from '../src/core/validate';
import { compileCanvasPage } from '../src/runtime/godot-canvas-page';
import { compileGodotStory } from '../src/runtime/godot-story';
import { expectCandidate, install, sha256 } from './helpers/extension-packages';

test('按结构新建表保留同目录的外部依赖，重定向自身引用，枚举可独立修改', () => {
  const project = createProject();
  const folder = createContentFolder(project, '制作配方');
  const source = createItemTableResource(project, folder);
  const other = createItemTableResource(project);
  const [base, lookup] = project.dataTables!;
  base.structure.columns.push(
    { id: 'parent', name: '上级', type: 'tableRow', state: false, targetTableId: source, defaultValue: base.rows[0].id },
    { id: 'cost', name: '消耗', type: 'tableRow', state: true, targetTableId: other, defaultValue: lookup.rows[1].id },
  );
  const result = mutateProject(project, draft => { createTableFromStructure(draft, source); });
  const next = result.dataTables![2];
  assert.notEqual(next.id, source);
  assert.notEqual(next.structure.id, base.structure.id);
  assert.deepEqual(next.rows, []);
  assert.equal(result.contentBrowser?.assignments['dataTable:' + next.id], folder);
  assert.equal(next.structure.columns.at(-2)?.targetTableId, next.id);
  assert.equal(next.structure.columns.at(-2)?.defaultValue, '');
  assert.deepEqual(next.structure.columns.at(-1), base.structure.columns.at(-1));
  const copy = copyEnumColumn(next.structure.columns[2]);
  next.structure.columns.push(copy);
  copy.enumeration!.options[0].name = '素材';
  assert.equal(next.structure.columns[2].enumeration!.options[0].name, '补给');
  assert.equal(base.structure.columns[2].enumeration!.options[0].name, '补给');
  assert.deepEqual(dataTableProblems(result), []);
  assert.equal(projectSchema.parse(result).dataTables!.length, 3);
  assert.throws(() => createTableFromStructure(project, 'missing'), /已移除/);
  assert.equal(project.dataTables?.length, 2);
});

function fixture() {
  const project = createProject('配置引用');
  createItemTableResource(project);
  createItemTableResource(project);
  const [cards, items] = project.dataTables!;
  cards.name = '卡牌';
  items.name = '奖励';
  // 两张表可以拥有相同行标识，避免误用全局查找恰好读对值。
  cards.rows[0].id = items.rows[0].id;
  cards.rows[0].cells.title = items.id;
  cards.structure.columns.push({ id: 'reward', name: '奖励物品', type: 'tableRow', state: true, targetTableId: items.id, defaultValue: items.rows[1].id });
  cards.rows[1].cells.reward = '';
  cards.rows[2].cells.reward = items.rows[0].id;
  items.structure.columns.push({ id: 'origin', name: '来源卡牌', type: 'tableRow', state: false, targetTableId: cards.id, defaultValue: cards.rows[0].id });
  items.structure.columns.push({ id: 'next', name: '下一奖励', type: 'tableRow', state: false, targetTableId: items.id, defaultValue: '' });
  items.rows[2].cells.next = items.rows[2].id;
  return { project: withAuthorWorkflowFormat(project), cards, items };
}

test('行引用选择性启用格式 62，默认值、显式空值与改名沿用稳定行标识', () => {
  const plain = createProject();
  createItemTableResource(plain);
  assert.equal(pageAndBindingFormat(plain), 60);
  const { project, cards, items } = fixture();
  assert.equal(project.schemaVersion, 62);
  assert.equal(projectSchema.safeParse({ ...project, schemaVersion: 61 }).success, false);
  assert.deepEqual(projectSchema.parse(project).dataTables, project.dataTables);
  const { graph, row } = lookup(project, cards, items);
  const run = () => runBlueprintTrial(prepareBlueprintTrial(project, graph.id, {})).outputs.content;
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  assert.equal(run(), '铜钥匙');
  items.name = '物品图鉴';
  items.rows[1].cells.title = '黄铜钥匙';
  items.rows.reverse();
  assert.equal(run(), '黄铜钥匙');
  row.properties.rowId = cards.rows[1].id;
  assert.equal(run(), '无奖励');
  row.properties.rowId = cards.rows[2].id;
  assert.equal(run(), '面包');
});

test('写入关联行支持指定、清空和接线，试算隔离并拦截同名异表行', () => {
  const { project, cards, items } = fixture();
  const { graph, row, start, output, link } = lookup(project, cards, items);
  graph.links = graph.links.filter(link => link.fromNodeId !== start.id);
  const write = blueprintNodeDefaults('setTableField');
  configureTableNode(write, cards, cards.structure.columns.at(-1));
  write.properties.value = items.rows[2].id;
  graph.nodes.push(write);
  link(start, 'exec', write, 'exec_in');
  link(write, 'exec_out', output, 'exec_in');
  link(row, 'row', write, 'row');
  const run = () => runBlueprintTrial(prepareBlueprintTrial(project, graph.id, {}));
  assert.equal(run().outputs.content, '药水');
  assert.equal(cards.rows[0].cells.reward, undefined);
  write.properties.value = '';
  assert.equal(run().outputs.content, '无奖励');
  const source = blueprintNodeDefaults('tableRow');
  configureTableNode(source, items);
  graph.nodes.push(source);
  link(source, 'row', write, 'value');
  assert.equal(run().outputs.content, '面包');
  configureTableNode(source, cards);
  assert.throws(run, /另一张表/);
  const tables = dataTablePreview(project.dataTables!, new Map());
  const ref = { tableId: cards.id, rowId: cards.rows[0].id };
  assert.throws(() => tables.write({ operation: 'setTableField', tableId: cards.id, row: ref, columnId: 'reward', value: ref }), /另一张表/);
  assert.equal(tables.changes.size, 0);
  assert.throws(() => tables.read(items.id, { operation: 'value', row: { tableId: items.id, rowId: '' }, columnId: 'title' }), /引用为空/);
});

test('目标缺失、禁用和删除均可定位，允许整组移除及只由本行引用的自环删除', () => {
  const { project, cards, items } = fixture();
  assert.match(dataRowUsage(project, items.id, items.rows[1].id, true)!, /默认值/);
  assert.match(dataRowUsage(project, items.id, items.rows[0].id, false)!, /第 3 行/);
  assert.equal(dataRowUsage(project, items.id, items.rows[2].id, true), undefined);
  assert.match(dataRowUsage(project, items.id, items.rows[2].id, false)!, /下一奖励/);
  assert.throws(() => removeContentSelection(project, ['dataTable:' + items.id]), /引用/);
  items.rows[0].enabled = false;
  assert.deepEqual(dataTableProblems(project)[0].dataTable, { tableId: cards.id, rowId: cards.rows[2].id, columnId: 'reward' });
  assert.match(planResourceShare(project, ['dataTable:' + cards.id]).problems.join(), /已停用/);
  items.rows[0].enabled = true;
  const column = cards.structure.columns.at(-1)!;
  column.targetTableId = 'missing';
  assert.match(dataTableProblems(project)[0].message, /目标表 missing/);
  delete column.targetTableId;
  assert.equal(dataTableSchema.safeParse(cards).success, false);
  column.targetTableId = items.id;
  removeContentSelection(project, ['dataTable:' + cards.id, 'dataTable:' + items.id]);
  assert.equal(project.dataTables, undefined);
});

test('跨工程复制、同工程成组粘贴和扩展安装都能重映射循环依赖，行与字面量保留原值', () => {
  const { project, cards, items } = fixture();
  const check = ([a, b]: DataTable[]) => {
    assert.notEqual(a.id, cards.id);
    assert.notEqual(b.id, items.id);
    assert.equal(a.structure.columns.at(-1)?.targetTableId, b.id);
    assert.equal(b.structure.columns.at(-2)?.targetTableId, a.id);
    assert.equal(b.structure.columns.at(-1)?.targetTableId, b.id);
    assert.deepEqual(a.rows, cards.rows);
    assert.deepEqual(b.rows, items.rows);
  };
  const plan = planResourceShare(project, ['dataTable:' + cards.id]);
  assert.ok(plan.data, plan.problems.join());
  const merged = mergeResourceShare(structuredClone(project), plan.data).project;
  check(merged.dataTables!.slice(2));
  const local = structuredClone(project);
  copyAssetSelection(local, project, ['dataTable:' + cards.id, 'dataTable:' + items.id]);
  check(local.dataTables!.slice(2));
  const built = buildExtension(project, { pages: [], blueprints: [], dataTables: [cards.id] },
    { id: 'author.rewards', name: '奖励表', version: '1.0.0', author: '测试', license: '可自由使用', description: '奖励' }, {});
  assert.ok(built.project && built.manifest, built.problems.join());
  const installed = expectCandidate(install(createProject(), { manifest: { ...built.manifest, project: sha256('rewards') }, project: built.project }));
  check(installed.dataTables!);
  assert.deepEqual(dataTableProblems(installed), []);
});

test('设计画布只扩展依赖闭包，运行时和试算能识别相同目标，拒绝跨表误接', () => {
  const { project, cards, items } = fixture();
  const { pageId } = createTableShop(project, cards.id, true);
  createItemTableResource(project);
  const page = project.ui.customPages.find(item => item.id === pageId)!;
  page.components.find(component => component.tableFieldId === 'category')!.tableFieldId = 'reward';
  assert.deepEqual(referencedDataTables(project.dataTables, [cards.id]), [cards, items]);
  const compiled = compileCanvasPage(project, { pageId, changes: [] });
  assert.deepEqual(Object.keys(compiled.scene.dataTables!), [cards.id, items.id]);
  const { book, diagnostics } = compileGodotStory(project, {}, 'shop');
  assert.deepEqual(diagnostics, []);
  assert.equal(book.dataTables![cards.id].columns.reward.targetTableId, items.id);
  const { graph, title } = lookup(project, cards, items);
  configureTableNode(title, cards, cards.structure.columns[0]);
  assert.throws(() => runBlueprintTrial(prepareBlueprintTrial(project, graph.id, {})), /另一张表/);
});

test('商店点击事件读取本行的关联奖励，写入后在同次事务解引用，再跨工程重映射', () => {
  const project = createProject();
  const shop = createTableShop(project, createItemTableResource(project), true);
  addRewards(project, shop);
  const plan = planResourceShare(project, ['gamePreset:' + shop.presetId]);
  assert.ok(plan.data, plan.problems.join());
  const copy = mergeResourceShare(createProject(), plan.data).project;
  const [goods, rewards] = copy.dataTables!;
  const write = copy.blueprints.flatMap(graph => graph.nodes).find(node => node.type === 'setTableField')!;
  assert.equal(write.properties.targetTableId, rewards.id);
  assert.equal(write.properties.tableId, goods.id);
  const { book, diagnostics } = compileGodotStory(project, {}, 'shop');
  assert.deepEqual(diagnostics, []);
  const event = book.uiEvents?.entries.find(graph => graph.blocks.some(block => block.statements.some(statement =>
    statement.kind === 'effect' && statement.effectId === 'writeTable')));
  assert.ok(event);
  const values = new Map(project.variables.map(variable => [variable.id, variable.initial]));
  const [table, bonuses] = project.dataTables!;
  const state = dataTablePreview(project.dataTables!, values, { tableId: table.id, rowId: table.rows[1].id });
  const vm = createBlueprintIrVm(event, {
    readState: (scope, id, input) => scope === 'table' ? state.read(id, input) : values.get(id),
    writeState: (_, id, value) => { assert.ok(typeof value === 'boolean' || typeof value === 'string'); values.set(id, value); },
    writeTable: state.write,
  });
  const result = vm.start(event.graphId, {});
  assert.equal(result.status, 'completed', result.error?.message);
  assert.equal(values.get(shop.hint), '星辉卡');
  assert.equal(state.changes.get([table.id, table.rows[1].id, 'earned'].join('/')), bonuses.rows[1].id);
});
