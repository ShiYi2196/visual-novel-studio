import assert from 'node:assert/strict';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { configureTableNode } from '../../src/core/data-table-blueprint';
import { createItemTableResource } from '../../src/core/content-browser';
import type { createTableShop } from '../../src/core/data-table-shop';
import { insertUiObject } from '../../src/core/ui-objects';
import type { DataTable } from '../../src/core/data-table';
import type { BlueprintNode, Project } from '../../src/core/model';

export function addRewardLookup(project: Project, cards: DataTable, items: DataTable) {
  const graph = createBlueprintGraph('function', '读取奖励');
  project.blueprints.push(graph);
  graph.exposedOutputs.push(blueprintPin('content', '奖励名称', 'output', 'string', ''));
  const row = blueprintNodeDefaults('tableRow'), ref = blueprintNodeDefaults('tableField'), title = blueprintNodeDefaults('tableField');
  configureTableNode(row, cards);
  configureTableNode(ref, cards, cards.structure.columns.find(column => column.id === 'reward'));
  configureTableNode(title, items, items.structure.columns[0]);
  const choose = blueprintNodeDefaults('select'), output = blueprintNodeDefaults('setOutput');
  choose.properties.false_value = '无奖励';
  output.properties.outputId = 'content';
  graph.nodes.push(row, ref, title, choose, output);
  synchronizeBlueprintSignatures(project);
  const start = graph.nodes.find(node => node.type === 'event')!;
  const link = (source: BlueprintNode, from: string, target: BlueprintNode, to: string) =>
    assert.equal(connectBlueprintPins(graph, source.id, from, target.id, to), undefined);
  link(start, 'exec', output, 'exec_in');
  link(row, 'row', ref, 'row');
  link(ref, 'value', title, 'row');
  link(ref, 'hasRow', choose, 'condition');
  link(title, 'value', choose, 'true_value');
  link(choose, 'result', output, 'value');
  for (const [node, x, y] of [[start, 60, 50], [row, 60, 440], [ref, 460, 440], [title, 860, 730], [choose, 1260, 440], [output, 1680, 50]] as const) {
    node.x = x;
    node.y = y;
  }
  return { graph, row, title, link, start, output };
}

/** 用正常页面和蓝图接线做关联行验收，商店的按钮、购买事务和存读档沿用原流程。 */
export function addRewards(project: Project, shop: ReturnType<typeof createTableShop>) {
  createItemTableResource(project);
  const [items, rewards] = project.dataTables!;
  rewards.name = '任务奖励';
  rewards.rows[1].cells.title = '星辉卡';
  const source = { id: 'bonus', name: '可得奖励', type: 'tableRow' as const, state: false, targetTableId: rewards.id, defaultValue: '' };
  const earned = { ...source, id: 'earned', name: '已获奖励', state: true };
  items.structure.columns.push(source, earned);
  items.rows[1].cells.bonus = rewards.rows[1].id;
  const page = project.ui.customPages.find(item => item.id === shop.pageId)!;
  const row = page.components.find(item => item.tableRepeat)!;
  for (const object of page.components.filter(item => item.objectRoot)) {
    if (object.parentId === row.id && object.width < 1 && object.x < .8) {
      object.x *= .8;
      object.width *= .8;
    } else if (object.name?.endsWith('表头')) {
      object.x = row.x + (object.x - row.x) * .8;
      object.width *= .8;
    }
  }
  const style = { fontSize: 22, textColor: '#c2d3e0', align: 'center' as const };
  insertUiObject(project, page.id, 'text', { name: '奖励表头', x: row.x + row.width * .62, y: .205, width: row.width * .17, height: .08, text: earned.name, style });
  insertUiObject(project, page.id, 'text', { name: '领取结果', parentId: row.id, x: .62, y: 0, width: .17, height: 1, text: '', tableFieldId: earned.id, style });
  const graph = project.blueprints.find(item => item.id === shop.graphId)!;
  const current = graph.nodes.find(item => item.type === 'tableRow')!;
  const buy = graph.nodes.find(item => item.type === 'purchaseItem')!;
  const branch = graph.nodes.find(item => item.type === 'branch')!;
  const hint = graph.nodes.find(item => item.type === 'setVariable' && item.properties.variableId === shop.hint && item.properties.value === '任务完成 · 已获得任务物品')!;
  graph.links = graph.links.filter(link => link.fromNodeId !== buy.id || link.fromPinId !== 'exec_out');
  const pending = blueprintNodeDefaults('tableField'), grant = blueprintNodeDefaults('setTableField');
  const reward = blueprintNodeDefaults('tableField'), name = blueprintNodeDefaults('tableField'), choose = blueprintNodeDefaults('select');
  configureTableNode(pending, items, source);
  configureTableNode(grant, items, earned);
  configureTableNode(reward, items, earned);
  configureTableNode(name, rewards, rewards.structure.columns[0]);
  choose.properties.false_value = '未获得奖励';
  graph.nodes.push(pending, grant, reward, name, choose);
  function wire(from: BlueprintNode, output: string, to: BlueprintNode, input: string) {
    assert.equal(connectBlueprintPins(graph, from.id, output, to.id, input), undefined);
  }
  wire(current, 'row', pending, 'row');
  wire(current, 'row', grant, 'row');
  wire(pending, 'value', grant, 'value');
  wire(buy, 'exec_out', grant, 'exec_in');
  wire(grant, 'exec_out', branch, 'exec_in');
  wire(current, 'row', reward, 'row');
  wire(reward, 'value', name, 'row');
  wire(reward, 'hasRow', choose, 'condition');
  wire(name, 'value', choose, 'true_value');
  wire(choose, 'result', hint, 'value');
}
