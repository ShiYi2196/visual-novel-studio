import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createProject, uiComponentSchema, type UiComponent } from '../src/core/model';
import { collectionInspectorParts, collectionInspectorPartScope } from '../src/core/ui-collection-inspector';
import { setCollectionOption } from '../src/core/ui-collection-edit';
import { collectionPartDefaultRect } from '../src/core/ui-collection-layout';
import { collectionTextStyle, editCollectionTextStyle } from '../src/core/ui-collection-text';

function fixture() {
  const project = createProject();
  const slots: UiComponent = { id: 'slots', kind: 'saveSlots', page: 'save', x: 0, y: 0, width: 1, height: 1, text: '', list: { rows: 1, columns: 2, fixedAutoSlot: true } };
  project.ui.components = [slots];
  return { project, slots };
}

test('存档日期可独立开关和编辑，未使用时不改变旧工程，关闭位置后保留外观', () => {
  const { project, slots } = fixture();
  assert.equal(uiComponentSchema.parse(slots).list?.date, undefined);
  assert.ok(collectionInspectorParts(slots).includes('date'));
  assert.equal(collectionInspectorParts({ ...slots, kind: 'galleryGrid' }).includes('date'), false);
  assert.match(collectionInspectorPartScope(slots, 'date'), /空存档不显示/);
  const rect = { x: .1, y: .12, width: .7, height: .08 };
  setCollectionOption(slots, 'date', rect);
  editCollectionTextStyle(slots, 'date', style => { style.fontSize = 16; style.align = 'right'; });
  assert.deepEqual(collectionPartDefaultRect(project, slots, 'date'), rect);
  assert.equal(collectionTextStyle(project, slots, 'date').align, 'right');
  assert.deepEqual(uiComponentSchema.parse(slots).list, slots.list);
  setCollectionOption(slots, 'date', undefined);
  assert.equal(Object.hasOwn(slots.list!, 'date'), false);
  assert.deepEqual(slots.list?.textStyles, { date: { fontSize: 16, align: 'right' } });
});

test('画布的日期只在已存样本出现，空档仍有占位，旧时间底栏不会重复', async () => {
  const result = await build({ entryPoints: [fileURLToPath(new URL('../src/renderer/UiCollectionPreview.tsx', import.meta.url))], bundle: true, write: false,
    platform: 'node', format: 'cjs', external: ['react', 'react/*', 'react-dom', 'react-dom/*'], loader: { '.css': 'empty' }, logLevel: 'silent' });
  const module = { exports: {} as typeof import('../src/renderer/UiCollectionPreview') };
  new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
  const { project, slots } = fixture();
  const render = (filled: boolean) => renderToStaticMarkup(createElement(module.exports.UiCollectionPreview, { project, component: slots, assetUrl: () => undefined, scale: 1, state: 'idle', filled }));
  const date = /data-collection-part="date"[^>]*>\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2}<\/span>/g;
  assert.doesNotMatch(render(true), /data-collection-part="date"/);
  assert.match(render(true), /2026-09-10 12:00/);
  setCollectionOption(slots, 'date', collectionPartDefaultRect(project, slots, 'date'));
  const filled = render(true), empty = render(false);
  assert.equal([...filled.matchAll(date)].length, 2);
  assert.doesNotMatch(filled, /2026-09-10 12:00/);
  assert.doesNotMatch(empty, /data-collection-part="date"/);
  assert.match(empty, /空存档/);
  setCollectionOption(slots, 'emptyAssetId', 'empty_art');
  assert.doesNotMatch(render(false), /data-collection-part="date"/);
  setCollectionOption(slots, 'showLabels', false);
  assert.doesNotMatch(render(true), /data-collection-part="date"/);
});
