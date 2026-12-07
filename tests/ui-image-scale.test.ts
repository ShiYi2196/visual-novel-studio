import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, projectSchema, type UiComponent } from '../src/core/model';
import { insertUiObject, addUiObjectComponent } from '../src/core/ui-objects';
import { resolveUiLayout } from '../src/core/ui-layout';
import { uiImageScaleProblem, uiImageScale, setUiImageScale } from '../src/core/ui-image-scale';
import { pageAndBindingFormat } from '../src/core/project-format';

const size = { width: 640, height: 320 };
function fixture() {
  const project = createProject('图片原尺寸');
  const owner = insertUiObject(project, 'ui:main', undefined, { x: .1, y: .2, width: .5, height: .5 });
  const image = addUiObjectComponent(project, 'ui:main', owner.id, 'image', { assetId: 'picture', style: { imageFit: 'contain' } });
  const button = addUiObjectComponent(project, 'ui:main', owner.id, 'button', { action: 'preferences' });
  project.assets.push({ id: 'picture', name: '图', kind: 'image', path: 'assets/picture.png', ...size });
  const geometry = () => resolveUiLayout(project.ui.components.filter(item => item.page === 'main'), project).get(image.id)!;
  return { project, owner, image, button, geometry };
}
function close(actual: number, expected: number) { assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`); }

test('缩放按原像素和适应规则计算，包含父级旋转、镜像和非等比缩放', () => {
  const { image, owner, geometry } = fixture();
  assert.equal(uiImageScale(image, size, geometry())?.x, 1);
  image.style!.imageFit = 'cover';
  close(uiImageScale(image, size, geometry())!.x, 1.125);
  image.style!.imageFit = 'stretch';
  owner.layout = { version: 1, rotation: 35, scaleX: -2, scaleY: .5 };
  const scale = uiImageScale(image, size, geometry())!;
  close(scale.x, 2); close(scale.y, .5625);
});

test('跟随对象恢复只改图像自身区域，裁剪与其他组件和对象不变', () => {
  const { project, owner, image, button, geometry } = fixture();
  owner.layout = { version: 1, rotation: 22, scaleX: 2, scaleY: .5 };
  image.imageEffects = { cropX: .25, cropWidth: .5, tint: '#88ffffff' };
  const ownerBefore = structuredClone(owner), buttonBefore = structuredClone(button), effects = structuredClone(image.imageEffects);
  setUiImageScale(image, size, geometry(), { x: 1, y: 1 });
  assert.equal(image.region?.mode, 'custom');
  close(image.region!.width, .25); close(image.region!.height, 320 / 180);
  assert.deepEqual(owner, ownerBefore); assert.deepEqual(button, buttonBefore); assert.deepEqual(image.imageEffects, effects);
  const scale = uiImageScale(image, size, geometry())!;
  close(scale.x, 1); close(scale.y, 1);
  assert.equal(pageAndBindingFormat(project), 33);
  project.schemaVersion = pageAndBindingFormat(project);
  assert.ok(projectSchema.safeParse(project).success);
});

test('自定义区域保留原点，九宫格报告不同分区且可整体恢复原尺寸', () => {
  const { image, geometry } = fixture();
  image.region = { mode: 'custom', x: -.1, y: .25, width: .5, height: .5 };
  image.style!.imageFit = 'nineSlice';
  assert.equal(uiImageScale(image, size, geometry())!.uniform, false);
  const sliced = uiImageScale(image, size, geometry())!;
  close(sliced.x, .5); close(sliced.y, .5625);
  setUiImageScale(image, size, geometry(), { x: 1, y: 1 });
  assert.equal(image.region.x, -.1); assert.equal(image.region.y, .25);
  assert.equal(image.style!.imageFit, 'stretch');
  close(uiImageScale(image, size, geometry())!.x, 1); close(uiImageScale(image, size, geometry())!.y, 1);
});

test('旧独立图像按内容区和自身变换恢复，不重置位置及父级', () => {
  const { project, owner, image, geometry } = fixture();
  delete image.objectId;
  image.parentId = owner.id; image.x = .2; image.y = .3;
  image.layout = { version: 1, scaleX: 2, scaleY: .5 };
  owner.layout = { version: 1, paddingLeft: 40, paddingRight: 40, paddingTop: 30, paddingBottom: 30 };
  setUiImageScale(image, size, geometry(), { x: 1, y: 1 });
  close(image.width, 320 / 560); close(image.height, 640 / 300);
  close(uiImageScale(image, size, geometry())!.x, 1); close(uiImageScale(image, size, geometry())!.y, 1);
  assert.equal(image.x, .2); assert.equal(image.y, .3); assert.equal(image.parentId, owner.id);
  assert.equal(image.region, undefined); assert.ok(project);
});

test('动态裁剪恢复以当前显示范围计算，不覆盖动态来源', () => {
  const { image, geometry } = fixture();
  const displayed = { ...image, imageEffects: { cropWidth: .25 } };
  setUiImageScale(image, size, geometry(), { x: 1, y: 1 }, displayed);
  assert.equal(image.imageEffects, undefined);
  close(image.region!.width, .25);
});

test('受控尺寸、空图、零缩放、斜切拒绝恢复且无任何部分修改', () => {
  const { image, geometry } = fixture();
  const initial = geometry();
  const control = { parameterId: 'width', mode: 'follow' } as NonNullable<UiComponent['propertyControls']>[string];
  for (const field of ['regionWidth', 'imageFit', 'regionX']) {
    image.propertyControls = { [field]: control };
    const before = structuredClone(image);
    assert.match(uiImageScaleProblem(image, size, initial)!, /关联/);
    assert.throws(() => setUiImageScale(image, size, initial, { x: 1, y: 1 }), /关联/);
    assert.deepEqual(image, before);
  }
  delete image.propertyControls;
  assert.match(uiImageScaleProblem(image, size, { ...initial, matrix: [0, 0, 0, 1, 0, 0] })!, /零/);
  assert.match(uiImageScaleProblem(image, size, { ...initial, matrix: [1, 0, 1, 1, 0, 0] })!, /斜切/);
  image.imageEffects = { cropWidth: 0 };
  assert.equal(uiImageScale(image, size, initial), undefined);
  assert.match(uiImageScaleProblem(image, size, initial)!, /取图范围为空/);
});

test('倍率单轴输入保留另一轴的实际缩放，连续修改不累乘', () => {
  for (const fit of ['contain', 'cover', 'stretch', 'nineSlice'] as const) {
    const { image, owner, geometry } = fixture();
    owner.layout = { version: 1, scaleX: 2, scaleY: .5 };
    image.style!.imageFit = fit;
    const vertical = uiImageScale(image, size, geometry())!.y;
    setUiImageScale(image, size, geometry(), { x: .5 });
    close(uiImageScale(image, size, geometry())!.x, .5);
    close(uiImageScale(image, size, geometry())!.y, vertical);
    setUiImageScale(image, size, geometry(), { x: 2 });
    close(uiImageScale(image, size, geometry())!.x, 2);
    close(uiImageScale(image, size, geometry())!.y, vertical);
    setUiImageScale(image, size, geometry(), { y: 1.25 });
    close(uiImageScale(image, size, geometry())!.x, 2);
    close(uiImageScale(image, size, geometry())!.y, 1.25);
  }
});

test('图像倍率为零后仍能按单轴恢复，不把父对象零缩放当作可编辑范围', () => {
  const { image, geometry } = fixture();
  setUiImageScale(image, size, geometry(), { x: 0, y: .5 });
  close(uiImageScale(image, size, geometry())!.x, 0);
  close(uiImageScale(image, size, geometry())!.y, .5);
  setUiImageScale(image, size, geometry(), { x: 1 });
  close(uiImageScale(image, size, geometry())!.x, 1);
  close(uiImageScale(image, size, geometry())!.y, .5);
  setUiImageScale(image, size, geometry(), { y: 0 });
  setUiImageScale(image, size, geometry(), { y: 1 });
  close(uiImageScale(image, size, geometry())!.x, 1);
  close(uiImageScale(image, size, geometry())!.y, 1);
});

test('非法或溢出倍率原子拒绝，不留下半项区域及适应方式改写', () => {
  const { image, geometry } = fixture();
  const before = structuredClone(image);
  for (const value of [-1, NaN, Infinity, Number.MAX_VALUE]) {
    assert.throws(() => setUiImageScale(image, size, geometry(), { x: .5, y: value }));
    assert.deepEqual(image, before);
  }
});
