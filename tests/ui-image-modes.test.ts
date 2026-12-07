import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, projectSchema, uiComponentSchema, type UiComponent } from '../src/core/model';
import { createUiComponent } from '../src/core/ui-component-catalog';
import { setUiImageMode, uiImageAsset, uiImageAuthoringMode, uiImagePaintsFill, uiImagePaintsPicture, uiLegacyImageFill } from '../src/core/ui-image';
import { addUiObjectComponent, insertUiObject } from '../src/core/ui-objects';
import { insertUiObjectRecipe } from '../src/core/ui-object-recipes';
import { createScreens } from '../src/runtime/screens';

const image: UiComponent = { id: 'illustration', page: 'main', kind: 'image', text: '', x: .2, y: .2, width: .3, height: .3 };

test('空图像默认图片，旧色块和图片底色无需迁移', () => {
  assert.equal(uiImageAuthoringMode(image), 'image');
  assert.equal(uiImageAuthoringMode({ ...image, style: { background: '#56a29300' } }), 'image');
  assert.equal(uiImageAuthoringMode({ ...image, style: { background: '#56a293' } }), 'color');
  const legacy = { ...image, assetId: 'picture', style: { background: '#56a293' } };
  assert.equal(uiImageAuthoringMode(legacy), 'image');
  assert.equal(uiLegacyImageFill(legacy), true);
  assert.equal(uiImagePaintsFill(legacy), true);
  assert.equal(uiImageAsset(legacy), 'picture');
  assert.equal(uiComponentSchema.parse(legacy).imageMode, undefined);
  assert.equal(uiImageAuthoringMode({ ...image, style: { background: '#56a293' }, skin: { hover: 'hover' } }), 'image');
  assert.equal(uiImageAuthoringMode({ ...image, style: { background: '#56a293' }, recordImage: 'thumbnail' }), 'image');
});

test('按钮配方仅在存在实际状态底色回退时保留旧式绘制', () => {
  const project = createProject();
  const surface = (patch?: Partial<UiComponent>) => {
    const owner = insertUiObjectRecipe(project, 'ui:main', 'button', patch);
    return project.ui.components.find(component => component.objectId === owner.id && component.kind === 'image')!;
  };
  assert.equal(surface().imageMode, 'color');
  assert.equal(surface({ assetId: 'picture', style: { background: '#123456' } }).imageMode, 'image');
  const fallback = surface({ skin: { hover: 'hover' }, style: { background: '#123456' } });
  assert.equal(fallback.imageMode, undefined);
  assert.equal(uiLegacyImageFill(fallback), true);
  assert.equal(fallback.style?.background, '#123456');
  assert.equal(fallback.style?.hoverBackground, '#00000000');
});

test('切换模式保留图片、状态、染色和底色数据', () => {
  const component: UiComponent = { ...image, parentId: 'button', inheritState: true, assetId: 'picture',
    style: { background: '#56a293', imageFit: 'nineSlice', opacity: .8 }, skin: { hover: 'hover', pressed: 'pressed' }, imageEffects: { tint: '#abcdef' } };
  const before = structuredClone(component);
  setUiImageMode(component, 'color');
  assert.equal(uiImageAsset(component, 'pressed'), '');
  assert.equal(uiImagePaintsFill(component), true);
  assert.equal(uiImagePaintsPicture(component), false);
  assert.deepEqual(uiComponentSchema.parse(JSON.parse(JSON.stringify(component))), { ...before, imageMode: 'color' });
  setUiImageMode(component, 'image');
  assert.equal(uiImageAsset(component, 'pressed'), 'pressed');
  assert.equal(uiImagePaintsFill(component), false);
  assert.deepEqual(component, { ...before, imageMode: 'image' });
});

test('原生屏幕保留旧组合并按显式模式选择图层', () => {
  const project = createProject();
  const legacy: UiComponent = { ...image, assetId: 'picture', style: { background: '#56a293' } };
  const picture: UiComponent = { ...legacy, id: 'picture_mode', imageMode: 'image' };
  const color: UiComponent = { ...legacy, id: 'color_mode', imageMode: 'color', recordImage: 'thumbnail' };
  project.ui.components = [legacy, picture, color];
  const screens = createScreens(project);
  const screen = (id: string) => screens.split(`screen vn_components_main_component_${id}(`)[1].split('\nscreen ')[0];
  assert.match(screen(legacy.id), /background vn_ui_box\(/);
  assert.match(screen(legacy.id), /VnUiImageSurface\(/);
  assert.match(screen(picture.id), /background None/);
  assert.match(screen(picture.id), /VnUiImageSurface\(/);
  assert.match(screen(color.id), /background vn_ui_box\(/);
  assert.doesNotMatch(screen(color.id), /VnUiImageSurface\(/);
});
