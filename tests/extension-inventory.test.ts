import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { inventoryArt, inventoryAuthor, inventoryPackage, inventorySelection } from '../scripts/lib/inventory';
import { createBlueprintIrVm } from '../src/core/blueprints/ir-vm';
import { createTableRow } from '../src/core/data-table';
import { dataTablePreview } from '../src/core/data-table-preview';
import { createInventoryShop, findTableShop, inventoryPricing, isInventoryTable } from '../src/core/data-table-shop';
import { extensionEditImpacts } from '../src/core/extension-edit-guard';
import { mutateProject } from '../src/core/project-mutation';
import { editorPagePresets } from '../src/core/editor-pages';
import { buildExtension } from '../src/core/extension-authoring';
import { planExtension } from '../src/core/extensions';
import { createProject, newNode } from '../src/core/model';
import { validateProject } from '../src/core/validate';
import { readExtensionFolder } from '../src/desktop/extension-library';
import { compileGodotStory } from '../src/runtime/godot-story';
import { expectCandidate, install, sha256 } from './helpers/extension-packages';

const directory = fileURLToPath(new URL('../resources/extensions/studio.inventory-1.0.0', import.meta.url));
const packageId = inventoryPackage.id;

test('背包随附包可重建，免绑定安装，移除时一并清理物品表和图标', async () => {
  const source = await readExtensionFolder(directory);
  const hashes = Object.fromEntries(Object.entries(inventoryArt).map(([path, draw]) => [path, sha256(draw())]));
  const built = buildExtension(inventoryAuthor(), inventorySelection, inventoryPackage, hashes, { assetPath: (_, path) => path });
  assert.ok(built.project, built.problems.join());
  assert.equal(sha256(JSON.stringify(built.project, null, 2) + '\n'), source.manifest.project);
  assert.deepEqual(source.manifest.bindings, []);
  const installed = expectCandidate(install(createProject('背包验收'), source));
  const table = installed.dataTables![0];
  assert.notEqual(table.id, 'inventory_items');
  assert.deepEqual(table.structure.columns.filter(column => column.state).map(column => column.id), ['quantity']);
  assert.ok(table.rows.every(row => installed.assets.some(asset => asset.id === row.cells.art)));
  const removed = expectCandidate(planExtension(installed, { kind: 'remove', packageId }));
  for (const group of [removed.editorPages, removed.gamePresets, removed.dataTables, removed.ui.customPages, removed.assets]) {
    assert.equal(group?.length ?? 0, 0);
  }
});

test('背包的使用事件读取点击行，新增行沿用默认数量，用尽后再次点击只更新提示', async () => {
  const installed = expectCandidate(install(createProject('旅途'), await readExtensionFolder(directory)));
  const [preset] = editorPagePresets(installed, installed.editorPages![0].id);
  const start = installed.nodes.find(node => node.kind === 'start')!;
  const call = newNode('minigame', start.sceneId);
  assert.ok(call.kind === 'minigame');
  installed.nodes.push({ ...call, template: 'preset', presetId: preset.id, success: start.next, failure: start.next, cancel: start.next });
  start.next = call.id;
  assert.equal(planExtension(installed, { kind: 'remove', packageId }).canApply, false);
  const project = expectCandidate(planExtension(installed, { kind: 'detach', packageId }));
  const page = project.ui.customPages.find(item => item.id === preset.pageId)!;
  const notice = page.components.find(item => item.kind === 'text' && item.name === '使用提示')!;
  const table = project.dataTables![0];
  const extra = createTableRow(table);
  extra.cells.title = '清泉水';
  table.rows.push(extra);
  const original = structuredClone(table.rows);
  assert.deepEqual(validateProject(project).filter(item => item.severity === 'error' || item.code === 'ui.button.unbound'), []);
  const { book, diagnostics, warnings } = compileGodotStory(project, {}, 'inventory');
  assert.deepEqual([...diagnostics, ...warnings], []);
  const game = Object.values(book.nodes).find(node => node?.kind === 'gamePage');
  assert.ok(game?.kind === 'gamePage');
  const list = game.page.layers.find(layer => layer.tableRepeat?.tableId === table.id)?.tableRepeat?.list;
  assert.ok(list);
  assert.deepEqual([list.pageSize, list.filterFieldId], [3, 'category']);
  const controls = game.page.layers.filter(layer => layer.tableControl?.ownerId === list.ownerId);
  assert.deepEqual(controls.map(layer => layer.tableControl!.role).sort(), ['empty', 'filter', 'filterLabel', 'next', 'previous', 'range']);
  assert.deepEqual(book.dataTables![table.id].order, table.rows.map(row => row.id));
  const event = book.uiEvents?.entries.find(graph => graph.blocks.some(block => block.statements.some(statement =>
    statement.kind === 'effect' && statement.effectId === 'writeTable')));
  assert.ok(event);
  const current = { tableId: table.id, rowId: '' };
  const state = dataTablePreview(project.dataTables!, new Map(), current);
  const messages: unknown[] = [];
  const vm = createBlueprintIrVm(event, {
    readState: (scope, id, request) => scope === 'table' ? state.read(id, request) : undefined,
    writeTable: state.write,
    effect: (name, args) => { messages.push([name, ...args]); },
  });
  function use(rowId: string, quantity: number, message: string) {
    current.rowId = rowId;
    const result = vm.start(event!.graphId, {});
    assert.equal(result.status, 'completed', result.error?.message);
    assert.deepEqual(messages.splice(0), [['writeUiProperties', page.id, { ['text:' + notice.id]: message }]]);
    assert.equal(state.read(table.id, { operation: 'value', row: { ...current }, columnId: 'quantity' }), quantity);
  }
  use('salve', 0, '草药膏 · 数量不足');
  assert.equal(state.changes.size, 0);
  use('bread', 2, '蜂蜜面包 · 已使用 1 件');
  use('tea', 0, '薄荷茶 · 已使用 1 件');
  use('tea', 0, '薄荷茶 · 数量不足');
  use(extra.id, 0, '清泉水 · 已使用 1 件');
  use(extra.id, 0, '清泉水 · 数量不足');
  use('bread', 1, '蜂蜜面包 · 已使用 1 件');
  assert.equal(state.changes.size, 3);
  assert.deepEqual(table.rows, original);
});

test('选装背包按实际表生成商店，购买、余额不足和使用共用点击行与存档状态', async () => {
  const installed = expectCandidate(install(createProject('山谷集市'), await readExtensionFolder(directory)));
  const editorPageId = installed.editorPages![0].id;
  const inventory = installed.gamePresets![0];
  const source = installed.dataTables![0];
  assert.ok(isInventoryTable(source));
  assert.equal(findTableShop(installed, source.id), undefined);
  let shop!: ReturnType<typeof createInventoryShop>;
  const project = mutateProject(installed, draft => {
    shop = createInventoryShop(draft, source.id, { editorPageId, initialBalance: 25, defaultPrice: 10 });
  });
  assert.equal(project.dataTables?.length, 1);
  const table = project.dataTables![0];
  assert.equal(table.version, source.version + 1);
  assert.deepEqual(table.rows, source.rows);
  assert.deepEqual(table.structure.columns.at(-1), { id: 'price', name: '单价', type: 'number', state: false, defaultValue: 10 });
  assert.equal(findTableShop(project, source.id)?.id, shop.pageId);
  assert.deepEqual(editorPagePresets(project, editorPageId).map(item => item.id), [inventory.id, shop.presetId]);
  assert.deepEqual(project.editorPages, installed.editorPages);
  assert.deepEqual(project.nodes, installed.nodes);
  assert.deepEqual(project.variables.slice(installed.variables.length).map(item => item.id), [shop.balance]);
  assert.deepEqual(extensionEditImpacts(installed, project).map(item => item.resourceKind), ['dataTable']);
  assert.equal(planExtension(project, { kind: 'remove', packageId }).canApply, false);
  const detached = expectCandidate(planExtension(project, { kind: 'detach', packageId }));
  assert.equal(findTableShop(detached, source.id)?.id, shop.pageId);
  assert.throws(() => createInventoryShop(project, source.id, { initialBalance: 99 }), /已有商店/);
  assert.equal(project.gamePresets?.length, 2);

  const start = project.nodes.find(node => node.kind === 'start')!;
  for (const presetId of [inventory.id, shop.presetId]) {
    const call = newNode('minigame', start.sceneId);
    assert.ok(call.kind === 'minigame');
    project.nodes.push({ ...call, template: 'preset', presetId, success: start.next, failure: start.next, cancel: start.next });
    start.next = call.id;
  }
  table.rows[0].cells.price = 15;
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  const { book, diagnostics, warnings } = compileGodotStory(project, {}, 'inventory-shop');
  assert.deepEqual([...diagnostics, ...warnings], []);
  assert.deepEqual(Object.keys(book.dataTables!), [table.id]);
  const events = book.uiEvents!.entries.filter(graph => graph.blocks.some(block => block.statements.some(statement =>
    statement.kind === 'effect' && statement.effectId === 'writeTable')));
  assert.equal(events.length, 2);
  const current = { tableId: table.id, rowId: 'salve' };
  const variables = new Map(project.variables.map(variable => [variable.id, variable.initial]));
  const state = dataTablePreview(project.dataTables!, variables, current);
  function click(pageId: string, rowId: string, money: number, quantity: number, feedback: RegExp) {
    current.rowId = rowId;
    const graph = project.blueprints.find(item => item.uiPageId === pageId)!;
    const event = events.find(item => item.graphId === graph.id);
    assert.ok(event, events.map(item => item.graphId).join());
    const messages: unknown[] = [];
    const vm = createBlueprintIrVm(event, {
      readState: (scope, id, request) => scope === 'table' ? state.read(id, request) : variables.get(id),
      writeTable: state.write,
      effect: (name, args) => { assert.equal(name, 'writeUiProperties'); messages.push(args[1]); },
    });
    const result = vm.start(event.graphId, {});
    assert.equal(result.status, 'completed', result.error?.message);
    assert.match(JSON.stringify(messages), feedback);
    assert.equal(variables.get(shop.balance), money);
    assert.equal(state.read(table.id, { operation: 'value', row: { ...current }, columnId: 'quantity' }), quantity);
  }
  click(shop.pageId, 'salve', 15, 1, /购买成功/);
  click(shop.pageId, 'tea', 0, 2, /购买成功/);
  click(shop.pageId, 'tea', 0, 2, /金币不足/);
  click(inventory.pageId, 'salve', 0, 0, /已使用/);
  click(inventory.pageId, 'tea', 0, 1, /已使用/);
  assert.equal(state.changes.size, 0);
});

test('沿用自建价格列及其逐行定价，错误配置原子回滚', async () => {
  const project = expectCandidate(install(createProject(), await readExtensionFolder(directory)));
  const table = project.dataTables![0];
  const options = { initialBalance: 0, defaultPrice: 20 };
  function rejects(pattern: RegExp, args = options) {
    const before = structuredClone(project);
    assert.throws(() => createInventoryShop(project, table.id, args), pattern);
    assert.deepEqual(project, before);
  }
  rejects(/初始金币/, { ...options, initialBalance: -1 });
  rejects(/默认单价/, { ...options, defaultPrice: Number.NaN });
  table.rows[0].cells.quantity = 0.5;
  rejects(/非负整数/);
  table.rows[0].cells.quantity = Number.MAX_SAFE_INTEGER;
  rejects(/已达上限/);
  table.rows[0].cells.quantity = 1;
  const column = { id: 'custom_cost', name: '价格', type: 'number' as const, state: true, defaultValue: 3 };
  table.structure.columns.push(column);
  rejects(/随存档/);
  column.state = false;
  table.rows[0].cells.custom_cost = -1;
  rejects(/必须非负/);
  table.rows[0].cells.custom_cost = 7;
  assert.equal(inventoryPricing(table).column?.id, column.id);
  const before = structuredClone(table);
  const wallet = { id: 'purse', name: '旅行费用', type: 'number' as const, initial: 31, persistent: false };
  project.variables.push(wallet);
  assert.throws(() => createInventoryShop(project, table.id, { balanceId: 'missing' }), /余额/);
  const shop = createInventoryShop(project, table.id, { balanceId: wallet.id });
  assert.equal(shop.balance, wallet.id);
  assert.deepEqual(project.variables, [wallet]);
  assert.deepEqual(project.dataTables, [before]);
  const page = findTableShop(project, table.id)!;
  assert.ok(page.components.some(item => item.tableFieldId === column.id));
  const graph = project.blueprints.find(item => item.id === shop.graphId)!;
  assert.equal(graph.nodes.find(item => item.type === 'purchaseItem')!.properties.priceId, column.id);
});
