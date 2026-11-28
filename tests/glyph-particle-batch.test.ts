import assert from 'node:assert/strict';
import test from 'node:test';
import type { GlyphParticle } from '../src/core/visual-glyph-particles';
import { glyphBatchFrame, paintGlyphBatch, queueGlyphBatch } from '../src/renderer/glyph-particle-batch';

const particle: GlyphParticle = { x: .5, y: .5, size: 10, opacity: .75, color: '#ff2200' };
const viewport = { left: 0, top: 0, right: 1000, bottom: 750 };
const camera = { is2D: true, a: 1.5, b: 0, c: 0, d: 1.25, e: 300.25, f: 210.75 };

test('glyph batch covers particles outside the emitter and the backing matches physical pixels after camera zoom', () => {
  const cloud = [{ ...particle, x: -.25 }, { ...particle, x: 1.75, y: 1.5 }];
  const frame = glyphBatchFrame(cloud, 100, 80, camera, 2, viewport)!;
  assert.ok(!frame.empty && frame.x < -75 && frame.y + frame.height > 80 && frame.x + frame.width > 125);
  assert.equal(frame.scaleX, 3); assert.equal(frame.scaleY, 2.5);
  const screenLeft = (camera.a * frame.x + camera.e) * 2, screenTop = (camera.d * frame.y + camera.f) * 2;
  assert.equal(screenLeft % 64, 0); assert.equal(screenTop % 64, 0);
  assert.equal(frame.pixelWidth, frame.width * frame.scaleX); assert.equal(frame.pixelHeight, frame.height * frame.scaleY);
  for (const item of cloud) {
    const centerX = (item.x - .5) * 100, centerY = (item.y - .5) * 80;
    assert.equal(centerX * frame.scaleX + frame.offsetX + screenLeft, (centerX * camera.a + camera.e) * 2);
    assert.equal(centerY * frame.scaleY + frame.offsetY + screenTop, (centerY * camera.d + camera.f) * 2);
  }
  const smaller = glyphBatchFrame([particle], 100, 80, camera, 2, viewport, { width: frame.pixelWidth, height: frame.pixelHeight })!;
  assert.equal(smaller.pixelWidth, frame.pixelWidth); assert.equal(smaller.pixelHeight, frame.pixelHeight);
});

test('offscreen clouds use no large backing; unrepresentable frames fall back without lowering resolution', () => {
  const offscreen = glyphBatchFrame([{ ...particle, x: -100 }], 100, 100, camera, 2, viewport)!;
  assert.ok(offscreen.empty); assert.equal(offscreen.pixelWidth * offscreen.pixelHeight, 1);
  const edge = glyphBatchFrame([{ ...particle, x: .5 - (camera.e + 1) / (100 * camera.a) }], 100, 100, camera, 2, viewport)!;
  assert.ok(!edge.empty, 'the visible rim must survive even when the center is outside');
  for (const unsupported of [{ b: .1 }, { c: 1 }, { a: 0 }, { d: -1 }, { is2D: false }, { e: NaN }]) {
    assert.equal(glyphBatchFrame([particle], 100, 100, { ...camera, ...unsupported }, 2, viewport), undefined);
  }
  assert.equal(glyphBatchFrame([{ ...particle, size: 100000 }], 100, 100, camera, 8, viewport), undefined);
});

test('Electron six-component SVGMatrix and DOMMatrix produce the same glyph frame', () => {
  const { a, b, c, d, e, f } = camera;
  assert.deepEqual(glyphBatchFrame([particle], 100, 80, { a, b, c, d, e, f }, 1.25, viewport), glyphBatchFrame([particle], 100, 80, camera, 1.25, viewport));
});

test('glyph batch paints native radial stops and overlapping emitters in the original sample order', () => {
  const cloud = [particle, { ...particle, color: '#22ddff', size: 11, opacity: .31 }];
  const frame = glyphBatchFrame(cloud, 100, 100, camera, 1, viewport)!;
  const gradients: { shape: number[]; stops: [number, string][] }[] = [], fills: number[] = [];
  const context = {
    globalAlpha: 1, resetTransform() {}, clearRect() {}, setTransform() {}, beginPath() {}, arc() {},
    createRadialGradient(...shape: number[]) {
      const stops: [number, string][] = []; gradients.push({ shape, stops });
      return { addColorStop(offset: number, color: string) { stops.push([offset, color]); } };
    },
    fill() { fills.push(this.globalAlpha); },
  };
  paintGlyphBatch(context as unknown as CanvasRenderingContext2D, frame, cloud, 100, 100);
  assert.deepEqual(fills, [.75, .31]);
  assert.deepEqual(gradients, cloud.map(item => ({ shape: [0, 0, 0, 0, 0, item.size / 2], stops: [[0, item.color], [1, item.color + '00']] })));
});
test('emitters read their current viewport once before any canvas writes and discard replaced frames', async () => {
  const events: string[] = [];
  const viewport = { getBoundingClientRect() { events.push('bounds'); return { width: 10 }; } } as unknown as Element;
  const cancel = queueGlyphBatch(() => { throw new Error('stale emitter'); });
  queueGlyphBatch(clipFor => { events.push('measure A'); assert.equal(clipFor(viewport).width, 10); return () => events.push('paint A'); });
  cancel();
  queueGlyphBatch(clipFor => { events.push('measure B'); clipFor(viewport); return () => events.push('paint B'); });
  await Promise.resolve();
  assert.deepEqual(events, ['measure A', 'bounds', 'measure B', 'paint A', 'paint B']);
  queueGlyphBatch(clipFor => { clipFor(viewport); return () => events.push('new frame'); });
  await Promise.resolve();
  assert.deepEqual(events.slice(-2), ['bounds', 'new frame']);
});
