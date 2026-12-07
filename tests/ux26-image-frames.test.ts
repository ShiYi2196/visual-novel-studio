import assert from 'node:assert/strict';
import test from 'node:test';
import { PNG } from 'pngjs';
import { projectSchema } from '../src/core/model';
import { uiImageAsset } from '../src/core/ui-image';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { uiSkinAsset } from '../src/core/ui';
import { createImageFrameFixture, imageFrameAsset, imageFrameBackdrop, imageFrameBorder, imageFrameIds, imageFrameModes, imageFramePage, imageFramePng, imageFrameSize, type ImageFrameState } from '../scripts/lib/ux26-image-frame-fixture';
import { inspectImageFrame, type ImageFrameLayout } from '../scripts/lib/ux26-image-frames';

const picture = { x: 26, y: 26, width: 128, height: 64 };
const layout: ImageFrameLayout = { viewport: [360, 210], dpr: 2, plane: { x: 8, y: 10, width: 320, height: 180 }, button: picture, picture,
  hit: { x: 90, y: 58 }, outside: { x: 180, y: 100 }, backdrop: { x: 180, y: 150 } };

function samplePng(state?: ImageFrameState, nine = false) {
  const image = new PNG({ width: layout.viewport[0] * 2, height: layout.viewport[1] * 2 });
  const background = Buffer.from(imageFrameBackdrop.slice(1) + 'ff', 'hex');
  image.data.fill(background);
  if (state) {
    const source = PNG.sync.read(imageFramePng(state));
    const border = imageFrameBorder * layout.plane.width / 1280;
    const projectPixel = (pixel: number, targetSize: number, sourceSize: number) => {
      if (!nine) return Math.floor(pixel * sourceSize / targetSize);
      if (pixel < border) return Math.floor(pixel * imageFrameBorder / border);
      if (pixel >= targetSize - border) return sourceSize - Math.ceil((targetSize - pixel) * imageFrameBorder / border);
      return imageFrameBorder + Math.floor((pixel - border) * (sourceSize - imageFrameBorder * 2) / (targetSize - border * 2));
    };
    for (let row = 0; row < picture.height * 2; row++) for (let column = 0; column < picture.width * 2; column++) {
      const sourceX = projectPixel(column / 2, picture.width, source.width), sourceY = projectPixel(row / 2, picture.height, source.height);
      const input = (sourceY * source.width + sourceX) * 4, output = ((picture.y * 2 + row) * image.width + picture.x * 2 + column) * 4;
      source.data.copy(image.data, output, input, input + 4);
    }
  }
  return PNG.sync.write(image);
}

test('状态帧判断来自实际的不透明像素，不接受露底和缺失的角块', () => {
  const idle = inspectImageFrame(samplePng('idle'), layout, 'button');
  assert.equal(idle.state, 'idle');
  assert.equal(idle.backdropMatches, true);
  assert.deepEqual(idle.dimensions, [720, 420]);
  assert.equal(inspectImageFrame(samplePng('selected'), layout, 'image').state, 'selected');
  assert.equal(inspectImageFrame(samplePng(), layout, 'button').state, 'blank');
  const damaged = PNG.sync.read(samplePng('pressed'));
  const corner = idle.probes[0].sample, offset = (corner.y * damaged.width + corner.x) * 4;
  damaged.data.set(Buffer.from(imageFrameBackdrop.slice(1) + 'ff', 'hex'), offset);
  assert.equal(inspectImageFrame(PNG.sync.write(damaged), layout, 'image').state, 'incomplete');
});

test('九宫格中靠边的中片采样拒绝把源图直接拉伸', () => {
  assert.equal(inspectImageFrame(samplePng('hover', true), layout, 'button-nine').state, 'hover');
  assert.equal(inspectImageFrame(samplePng('hover', true), layout, 'image-nine').state, 'hover');
  assert.equal(inspectImageFrame(samplePng('hover'), layout, 'button-nine').state, 'incomplete');
});

test('四色夹具用真实按钮状态和图像事件，反转只接收当前请求的回报', () => {
  const project = projectSchema.parse(createImageFrameFixture('状态样区'));
  for (const mode of imageFrameModes) {
    const ids = imageFrameIds(mode), events: UiPreviewEvent[] = [];
    const run = () => previewUiLogic(project, project.ui.components, imageFramePage, {}, events, { host: 'title' });
    const member = ids.picture !== ids.button;
    assert.equal(run().layers.at(-1)?.components.find(item => item.component.id === ids.picture)?.visible, false);
    events.push({ kind: 'parameter', id: ids.visible, value: true });
    const check = (state: ImageFrameState) => {
      const result = run(), row = result.layers.at(-1)?.components.find(item => item.component.id === ids.picture);
      assert.ok(row?.visible);
      assert.equal(row.state, state);
      assert.equal(member ? uiImageAsset(row.component, row.state) : uiSkinAsset(row.component.skin, row.state), imageFrameAsset(mode, state));
      return result;
    };
    const report = (state: ImageFrameState): UiPreviewEvent => {
      const request = check(state).imageRequests[ids.picture];
      assert.ok(request && request.status === 'loading' && request.assetId === imageFrameAsset(mode, state));
      return { kind: 'image', componentId: ids.picture, pageInstance: request.pageInstance, sequence: request.sequence,
        assetId: request.assetId, status: 'loaded', ...imageFrameSize(state) };
    };
    const pointer = (trigger: 'hover' | 'unhover' | 'press' | 'release', inside?: boolean) => events.push({ kind: 'button', componentId: ids.button, trigger, inside });
    check('idle'); if (member) events.push(report('idle'));
    pointer('hover'); check('hover'); if (member) events.push(report('hover'));
    pointer('press'); check('pressed'); const stale = member ? report('pressed') : undefined;
    pointer('unhover'); pointer('release', false); check('idle');
    if (member && stale) {
      events.push(report('idle'), stale);
      assert.equal(run().variables[ids.count], 3);
      assert.equal(run().variables[ids.width], imageFrameSize('idle').width);
    }
    pointer('hover'); pointer('press'); pointer('release', true);
    assert.equal(check('selected').variables[ids.selected], true);
  }
});
