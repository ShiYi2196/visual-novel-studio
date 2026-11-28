import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, type Asset, type Project, type UiComponent } from '../src/core/model';
import { collectionPixelRect, saveSlotLayout } from '../src/core/ui-collection-layout';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';
import { migrateBundledUiObjects } from '../scripts/lib/bundled-ui-objects';
import { applyHungryLambSaves } from '../scripts/lib/hungry-lamb-saves';
import type { HungryLambAssetLoader } from '../scripts/lib/hungry-lamb-source';

function sourceFixture(project: Project) {
  const sources = new Map<string, Asset>();
  const load: HungryLambAssetLoader = async (root, relative, category) => {
    const key = `${root}/${relative}`, previous = sources.get(key);
    if (previous) return previous;
    const kind = category === 'sound' ? 'audio' : category === 'font' ? 'font' : 'image';
    const asset: Asset = { id: `source_${sources.size}`, name: relative, kind, category, path: `assets/${relative.split('/').at(-1)}` };
    sources.set(key, asset); project.assets.push(asset);
    return asset;
  };
  const sprite = (relative: string) => {
    const asset = sources.get(`sprites/${relative}.png`);
    assert.ok(asset, relative);
    return asset.id;
  };
  return { load, sprite };
}

test('存读档共用四格书签、同一套原生页码和返回，不给空槽画覆盖存档', async () => {
  const project = createProject(); project.width = 1920; project.height = 1080;
  const { load, sprite } = sourceFixture(project);
  const unrelated: UiComponent = { id: 'keep_me', page: 'main', kind: 'text', text: '保留', x: 0, y: 0, width: 1, height: 1 };
  project.ui.components.push(unrelated);
  await applyHungryLambSaves(project, load);
  const controls = project.ui.components.filter(part => part.page === 'save');
  const [slots] = controls.filter(part => part.kind === 'saveSlots');
  assert.equal(controls.filter(part => part.kind === 'saveSlots').length, 1);
  assert.equal(slots.saveMode, undefined);
  const geometry = saveSlotLayout(project, slots);
  assert.deepEqual([geometry.columns, geometry.rows, Math.round(slots.x * project.width) + geometry.gridLeft, Math.round(slots.y * project.height) + geometry.gridTop,
    geometry.cellWidth, geometry.cellHeight, geometry.captionHeight], [4, 1, 268, 174, 346, 717, 0]);
  assert.equal(geometry.fixedAuto, true);
  assert.deepEqual(geometry.navigationLabels, ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']);
  assert.deepEqual(geometry.navigation, { x: 503, y: 836, width: 378, height: 32 });
  assert.equal(saveSlotLayout({ width: 1280, height: 720 }, slots).cellWidth, 230);
  const list = slots.list!;
  assert.deepEqual(collectionPixelRect(list.date!, geometry.cellWidth, geometry.bodyHeight), { x: 103, y: 9, width: 160, height: 18 });
  assert.deepEqual(list.textStyles?.date, { fontSize: 14, textColor: '#e5dcc8', align: 'left' });
  assert.deepEqual(collectionPixelRect(list.thumbnail!, geometry.cellWidth, geometry.bodyHeight), { x: 63, y: 62, width: 183, height: 103 });
  assert.deepEqual(collectionPixelRect(list.slotAction!, geometry.cellWidth, geometry.bodyHeight), { x: 169, y: 645, width: 137, height: 42 });
  assert.equal(list.captionMode, 'story'); assert.equal(list.showDelete, false);
  assert.equal(list.emptyAssetId, sprite('SaveLoad/sl_data_sub_nodata'));
  assert.equal(list.numberSkin?.idle, sprite('SaveLoad/sl_data_sub_number_bg'));
  assert.equal(list.slotActionSkin?.idle, sprite('SaveLoad/sl_data_sub_load_1'));
  assert.equal(list.slotSaveSkin?.hideText, false);
  assert.equal(list.pageSkin?.selected, sprite('Gallery/extra_button_allbg_confirm'));
  assert.deepEqual(controls.filter(part => !!part.saveMode).map(part => [part.id, part.saveMode, part.text, part.assetId]), [
    ['hl_save_title', 'save', '存档', sprite('SaveLoad/sl_title_save_1')], ['hl_load_title', 'load', '读档', sprite('SaveLoad/sl_title_load_1')],
  ]);
  const back = controls.find(part => part.action === 'return')!;
  assert.deepEqual([back.x, back.y, back.width, back.height], [1676 / 1920, 925 / 1080, 202 / 1920, 82 / 1080]);
  assert.equal(back.skin?.idle, sprite('Settings/sys_button_back_normal_1'));
  assert.ok(project.ui.components.includes(unrelated));
  const snapshot = structuredClone(project.ui);
  await applyHungryLambSaves(project, load);
  assert.deepEqual(project.ui, snapshot);
});

test('迁移后由同页控制器把真实槽位和返回动作接回对象，并保留两种模式各自的题字', async () => {
  const source = createProject(); source.width = 1920; source.height = 1080;
  await applyHungryLambSaves(source, sourceFixture(source).load);
  const project = migrateBundledUiObjects(source), parts = project.ui.components.filter(part => part.page === 'save');
  const page = resolveUiControllerPage(project, parts, 'ui:save');
  assert.deepEqual(page.problems, []);
  const routes = parts.flatMap(part => part.controller?.routes ?? []);
  assert.ok(routes.some(route => route.kind === 'view' && route.view === 'saveSlots' && route.targetId === 'hl_save_slots'));
  assert.ok(routes.some(route => route.kind === 'action' && route.action === 'return' && route.targetId === 'hl_save_back'));
  const grid = page.components.find(part => part.kind === 'saveSlots')!;
  assert.equal(grid.id, 'hl_save_slots'); assert.equal(grid.list?.fixedAutoSlot, true);
  assert.deepEqual(grid.list?.date, { x: 128.92 / 432, y: 11.5 / 896, width: 200 / 432, height: 22 / 896 });
  for (const mode of ['save', 'load'] as const) {
    const image = parts.find(part => part.id === `hl_${mode}_title`)!;
    assert.equal(parts.find(part => part.id === image.objectId)?.saveMode, mode);
  }
});

test('原作卡片状态素材缺失时保留原来的存读档页面', async () => {
  const project = createProject(), { load } = sourceFixture(project);
  project.ui.pages = { save: { layout: 'native' } };
  const before = structuredClone(project.ui);
  await assert.rejects(applyHungryLambSaves(project, (root, relative, category) => {
    if (relative === 'SaveLoad/sl_data_sub_nodata.png') throw new Error('空槽素材缺失');
    return load(root, relative, category);
  }), /空槽素材缺失/);
  assert.deepEqual(project.ui, before);
});

test('记录卡保留存档和读档的可编辑按钮文字', async () => {
  const project = createProject();
  await applyHungryLambSaves(project, async () => ({ id: 'omit', kind: 'image', name: '', path: '' }));
  const slots = project.ui.components.find(part => part.kind === 'saveSlots')!;
  assert.equal(slots.list?.slotActionSkin?.hideText, false);
  assert.equal(slots.list?.slotSaveSkin?.hideText, false);
});
