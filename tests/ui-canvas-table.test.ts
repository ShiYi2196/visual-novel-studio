import assert from 'node:assert/strict';
import test from 'node:test';
import { createItemTableResource } from '../src/core/content-browser';
import { createTableShop } from '../src/core/data-table-shop';
import { createAuthoringProject, type CustomUiPage, type Project } from '../src/core/model';
import { uiCanvasHitIds, uiCanvasMoveTarget, uiCanvasPartScope } from '../src/core/ui-canvas-selection';
import { uiCanvasTableRows } from '../src/core/ui-canvas-table';
import { resolveUiHierarchy } from '../src/core/ui-hierarchy';
import { uiMarqueeCandidates, uiMarqueeHits } from '../src/core/ui-marquee';
import { addUiObjectComponent, insertUiObject } from '../src/core/ui-objects';
import { uiTablePage } from '../src/core/ui-table-repeat';
import { compileCanvasPage } from '../src/runtime/godot-canvas-page';

function canvasRows(project: Project, page: CustomUiPage) {
  const rows = resolveUiHierarchy(page.components, { viewport: project, design: true });
  return uiCanvasTableRows(rows, uiTablePage(project, page).templates, project);
}

function fixture() {
  const project = createAuthoringProject();
  project.width = 1000;
  project.height = 500;
  const page: CustomUiPage = { id: 'items', name: '物品', components: [], modal: true };
  project.ui.customPages.push(page);
  const tableId = createItemTableResource(project);
  const owner = insertUiObject(project, page.id, undefined, { x: .1, y: .1, width: .6, height: .16 });
  owner.tableRepeat = { tableId, gap: 10 };
  const label = insertUiObject(project, page.id, 'text', { parentId: owner.id, x: .2, y: 0, width: .5, height: 1, tableFieldId: 'title' });
  const text = page.components.find(item => item.objectId === label.id)!;
  return { project, page, owner, label, text, table: project.dataTables![0] };
}

test('第二行命中原模板及其挂载部件，按原对象拖动、框选多行也只命中一次', () => {
  const { project, page, owner, label, text, table } = fixture();
  table.rows[1].enabled = false;
  const rows = canvasRows(project, page);
  const scope = uiCanvasPartScope(page.components);
  assert.equal(rows.length, page.components.length);
  const hits = uiCanvasHitIds(rows, { x: 300, y: 180 }, project);
  assert.deepEqual(hits, [text.id, label.id, owner.id]);
  assert.equal(scope.enter(hits), text.id);
  const targets = [...new Set(hits.map(id => scope.owners.get(id) ?? id))];
  assert.equal(uiCanvasMoveTarget(rows, targets, [label.id], project), label.id);
  assert.deepEqual(uiCanvasHitIds(rows, { x: 300, y: 135 }, project), []);
  assert.deepEqual(uiCanvasHitIds(rows, { x: 300, y: 270 }, project), []);
  const candidates = uiMarqueeCandidates(rows, project).filter(item => !scope.owners.has(item.id));
  assert.deepEqual(uiMarqueeHits(candidates, { x: 220, y: 140, width: 300, height: 80 }), [label.id]);
  assert.deepEqual(uiMarqueeHits(candidates, { x: 220, y: 50, width: 300, height: 170 }), [label.id]);
  label.x = .6;
  const moved = canvasRows(project, page);
  for (const y of [90, 180]) {
    assert.deepEqual(uiCanvasHitIds(moved, { x: 300, y }, project), [owner.id]);
    assert.equal(uiCanvasHitIds(moved, { x: 500, y }, project)[0], text.id);
  }
});

test('分页沿用 Godot 编译出的缩放行距和裁剪容量，直接挂载的组件继承锁定、显隐和裁剪', () => {
  const { project, page, owner } = fixture();
  const frame = insertUiObject(project, page.id, undefined, { x: .1, y: .1, width: .4, height: .46, layout: { version: 1, clip: true } });
  Object.assign(owner, { parentId: frame.id, x: .5, y: 0, width: 1, height: .2, layout: { version: 1, scaleY: 2 } });
  owner.tableRepeat!.pageSize = 10;
  const direct = addUiObjectComponent(project, page.id, owner.id, 'image', { imageMode: 'color' });
  const compiled = compileCanvasPage(project, { pageId: page.id, changes: [] });
  const repeat = compiled.layers.find(layer => layer.id === direct.id)!.tableRepeat!;
  assert.equal(repeat.list?.pageSize, 2);
  const rows = canvasRows(project, page);
  assert.deepEqual(rows.find(row => row.component.id === direct.id)?.tableOffsets, [repeat.stride]);
  const point = { x: 330, y: 170 };
  assert.equal(uiCanvasHitIds(rows, point, project)[0], direct.id);
  assert.deepEqual(uiCanvasHitIds(rows, { x: 520, y: 170 }, project), []);
  assert.deepEqual(uiCanvasHitIds(rows, { x: 330, y: 270 }, project), [frame.id]);
  owner.editor = { locked: true };
  const locked = canvasRows(project, page);
  assert.deepEqual(uiCanvasHitIds(locked, point, project), [frame.id]);
  assert.equal(uiCanvasHitIds(locked, point, project, true)[0], direct.id);
  owner.editor = { hidden: true };
  assert.deepEqual(uiCanvasHitIds(canvasRows(project, page), point, project, true), [frame.id]);
});

test('非分页行保留首行在画布上缘的裁剪，覆盖物仍按原图层优先命中', () => {
  const { project, page, owner, text } = fixture();
  owner.y = -.04;
  const overlay = insertUiObject(project, page.id, 'text', { x: .2, y: .2, width: .2, height: .1 });
  const rows = canvasRows(project, page);
  assert.deepEqual(uiCanvasHitIds(rows, { x: 300, y: 80 }, project), []);
  assert.equal(uiCanvasHitIds(rows, { x: 300, y: 95 }, project)[0], text.id);
  const hits = uiCanvasHitIds(rows, { x: 300, y: 120 }, project);
  assert.ok(hits.indexOf(overlay.id) >= 0 && hits.indexOf(overlay.id) < hits.indexOf(text.id));
});

test('商店有数据时隐藏缺货提示的命中区，无启用行时保留模板和空列表控件', () => {
  const project = createAuthoringProject();
  const tableId = createItemTableResource(project);
  const { pageId } = createTableShop(project, tableId);
  const page = project.ui.customPages.find(page => page.id === pageId)!;
  const owner = page.components.find(item => item.tableRepeat)!;
  const empty = page.components.find(item => item.tableControl?.role === 'empty')!;
  const title = page.components.find(item => item.tableFieldId === 'title')!;
  const second = { x: project.width * .16, y: project.height * .5 };
  const hits = uiCanvasHitIds(canvasRows(project, page), second, project);
  assert.equal(hits[0], title.id);
  assert.ok(!hits.includes(empty.id) && !hits.includes(empty.objectId!));
  for (const row of project.dataTables![0].rows) row.enabled = false;
  const rows = canvasRows(project, page);
  assert.ok(rows.find(row => row.component.id === owner.id)?.emptyTableTemplate);
  assert.equal(uiCanvasHitIds(rows, second, project)[0], empty.id);
  assert.equal(uiCanvasHitIds(rows, { ...second, y: project.height * .35 }, project)[0], title.id);
  assert.ok(rows.every(row => !row.tableOffsets));
});
