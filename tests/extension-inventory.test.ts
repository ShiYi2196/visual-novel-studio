import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { inventoryArt, inventoryAuthor, inventoryPackage, inventorySelection } from '../scripts/lib/inventory';
import { createBlueprintIrVm } from '../src/core/blueprints/ir-vm';
import { createTableRow } from '../src/core/data-table';
import { dataTablePreview } from '../src/core/data-table-preview';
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
