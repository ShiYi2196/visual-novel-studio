import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createBlueprintIrVm } from '../src/core/blueprints/ir-vm';
import { dataTablePreview } from '../src/core/data-table-preview';
import { editorPagePresets } from '../src/core/editor-pages';
import { planExtension } from '../src/core/extensions';
import { createProject, newNode, projectSchema } from '../src/core/model';
import { validateProject } from '../src/core/validate';
import { readExtensionFolder } from '../src/desktop/extension-library';
import { compileGodotStory } from '../src/runtime/godot-story';
import { expectCandidate, install } from './helpers/extension-packages';

const folder = fileURLToPath(new URL('../resources/extensions/studio.growth-1.0.0', import.meta.url));

test('角色养成按需安装，头像、页面和蓝图随表一起映射，未调用时可完整移除', async () => {
  const source = await readExtensionFolder(folder);
  assert.deepEqual(source.manifest.bindings, []);
  const project = expectCandidate(install(createProject(), source));
  const table = project.dataTables![0];
  assert.notEqual(table.id, source.project.dataTables![0].id);
  assert.ok(table.rows.every(row => project.assets.some(item => item.id === row.cells.avatar)));
  const [preset] = editorPagePresets(project, project.editorPages![0].id);
  const page = project.ui.customPages.find(item => item.id === preset.pageId)!;
  assert.equal(page.components.find(item => item.tableRepeat)?.tableRepeat?.tableId, table.id);
  const events = project.blueprints.find(item => item.uiPageId === page.id)!;
  for (const node of events.nodes.filter(item => item.properties.tableId)) assert.equal(node.properties.tableId, table.id);
  const removed = expectCandidate(planExtension(project, { kind: 'remove', packageId: source.manifest.id }));
  for (const group of [removed.editorPages, removed.gamePresets, removed.dataTables, removed.ui.customPages, removed.assets]) {
    assert.equal(group?.length ?? 0, 0);
  }
  assert.ok(!removed.blueprints.some(item => item.id === events.id));
});

test('用编译后的按钮事件训练与休息，体力不足时保护数值，各行独立并读取各自上限', async () => {
  const source = await readExtensionFolder(folder);
  const project = expectCandidate(install(createProject(), source));
  const start = project.nodes.find(item => item.kind === 'start')!;
  const call = newNode('minigame', start.sceneId);
  assert.ok(call.kind === 'minigame');
  project.nodes.push({ ...call, template: 'preset', presetId: project.gamePresets![0].id,
    success: start.next, failure: start.next, cancel: start.next });
  start.next = call.id;
  const table = project.dataTables![0];
  table.rows[1].cells.limit = 5;
  const defaults = structuredClone(table.rows);
  projectSchema.parse(project);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error' || issue.code === 'ui.button.unbound'), []);
  const { book, diagnostics, warnings } = compileGodotStory(project, {}, 'growth');
  assert.deepEqual([...diagnostics, ...warnings], []);
  const callPage = Object.values(book.nodes).find(node => node?.kind === 'gamePage');
  assert.ok(callPage?.kind === 'gamePage');
  const layers = callPage.page.layers;
  const exit = layers.find(layer => layer.button?.events && !layer.tableRepeat)?.button?.events?.[0];
  assert.ok(exit !== undefined);
  const close = book.uiEvents!.entries[exit].blocks.flatMap(block => block.statements);
  assert.ok(close.some(item => item.kind === 'effect' && item.effectId === 'writePageOutputs' && item.args.length === 4));
  const current = { tableId: table.id, rowId: 'lin' };
  const state = dataTablePreview([table], new Map(), current);
  function click(text: string) {
    const layer = layers.find(item => item.button && item.text === text);
    assert.equal(layer?.tableRepeat?.tableId, table.id);
    const entry = layer?.button?.events?.[0];
    assert.ok(entry !== undefined);
    const event = book.uiEvents!.entries[entry];
    const vm = createBlueprintIrVm(event, {
      readState: (scope, id, input) => scope === 'table' ? state.read(id, input) : undefined,
      writeTable: state.write,
    });
    const result = vm.start(event.graphId, {});
    assert.equal(result.status, 'completed', result.error?.message);
  }
  function values() {
    return ['skill', 'energy', 'hint'].map(columnId => state.read(table.id, { operation: 'value', row: current, columnId }));
  }
  assert.deepEqual(values(), [10, 2, '准备就绪']);
  click('训练');
  assert.deepEqual(values(), [11, 1, '训练完成']);
  click('训练');
  assert.deepEqual(values(), [12, 0, '训练完成']);
  click('训练');
  assert.deepEqual(values(), [12, 0, '体力不足，请休息']);
  current.rowId = 'yu';
  assert.deepEqual(values(), [8, 3, '准备就绪']);
  click('休息');
  assert.deepEqual(values(), [8, 5, '体力已恢复']);
  current.rowId = 'lin';
  assert.deepEqual(values(), [12, 0, '体力不足，请休息']);
  click('休息');
  assert.deepEqual(values(), [12, 2, '体力已恢复']);
  click('训练');
  assert.deepEqual(values(), [13, 1, '训练完成']);
  assert.deepEqual(table.rows, defaults);
});
