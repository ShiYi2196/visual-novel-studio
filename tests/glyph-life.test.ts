import test from 'node:test';
import assert from 'node:assert/strict';
import { createVisualObject, retimeVisualObject } from '../src/core/visual-object';
import { glyphEmissionPreviewTime, prepareVisualGlyphParticles, visualGlyphParticles } from '../src/core/visual-glyph-particles';
import { chapterGradientNoise, chapterParticle, chapterParticleFrame, chapterSource } from '../src/core/chapter';
import { visualObjectSchema } from '../src/core/model';

test('发射定位跟随已求值的模拟速度，并始终落在组合可见时段内', () => {
  for (const scale of [.125, 1, 17]) {
    const config = { count: 1, emissionStart: 2.5 / scale, timeScale: scale, sizeScale: 1, motionScale: 1, rect: { x: -.15, y: .78, width: .9, height: .34 } };
    const sample = prepareVisualGlyphParticles(config, '#ffffff', [[.1, .2]], 100, 50, 800, 450);
    for (const duration of [config.emissionStart + .01, config.emissionStart + 1, 22]) {
      const time = glyphEmissionPreviewTime(config, duration);
      assert.ok(time !== undefined && time > config.emissionStart && time < duration);
      assert.equal(sample(time, true).length, 1);
    }
    assert.equal(glyphEmissionPreviewTime(config, config.emissionStart), undefined);
    assert.equal(glyphEmissionPreviewTime(config, 0), undefined);
  }
});

test('glyph curves preserve seeded sizes and untouched axes while replacing chosen motion', () => {
  const object = createVisualObject('particles'); object.duration = 10;
  object.glyphParticles = { assetId: 'glyph', count: 20, seed: 17, emissionStart: 0, timeScale: 1, sizeScale: 1, motionScale: 1, rect: { x: 0, y: 0, width: 1, height: 1 } };
  const life = chapterSource.particle.lifetime / chapterSource.timing.simulationSpeed;
  const sample = (o: typeof object, time: number) => visualGlyphParticles(o, time, [[.3, .4]], 100, 100, 100, 100);
  const prior = sample(object, life / 2);
  object.glyphParticles.lifeCurves = {
    size: [{ at: 0, value: .5, easing: 'linear' }], opacity: [{ at: 0, value: .4, easing: 'linear' }],
    forceX: [{ at: 0, value: .2, easing: 'linear' }], red: [{ at: 0, value: 200, easing: 'linear' }],
  };
  const restored = visualObjectSchema.parse(JSON.parse(JSON.stringify(object))), changed = sample(restored, life / 2);
  assert.ok(Math.abs(changed[0].x - (.3 + .025 * life * life)) < 1e-10);
  changed.forEach((p, i) => { assert.equal(p.y, prior[i].y); assert.equal(p.size, prior[i].size * .5); assert.equal(p.color, '#c8ffff'); });
  assert.equal(changed[0].opacity, .4);
  assert.equal(sample(restored, -.1)[0].opacity, 0);
  assert.equal(sample(restored, life + .1)[0].opacity, 0);
  for (const ratio of [.5, 2, 3]) {
    const scaled = sample(retimeVisualObject(restored, restored.duration * ratio), life / 2 * ratio);
    scaled.forEach((p, i) => { for (const key of ['x', 'y', 'size', 'opacity'] as const) assert.ok(Math.abs(p[key] - changed[i][key]) < 1e-9); assert.equal(p.color, changed[i].color); });
  }
});

test('prepared glyph preview keeps exact birth and death edges and original positions when seeking backwards', () => {
  const object = createVisualObject('particles');
  object.glyphParticles = { count: 200, seed: 17, emissionStart: 2.5, timeScale: 1, sizeScale: .5, motionScale: .85, rect: { x: .12, y: .2, width: .5, height: .3 },
    lifeCurves: { opacity: [{ at: .06, value: 0, easing: 'linear' }, { at: .1, value: .5, easing: 'linear' }], blue: [{ at: 0, value: 226, easing: 'linear' }] } };
  const points: [number, number][] = [[.3, .4], [.8, .2]], config = object.glyphParticles;
  const sample = prepareVisualGlyphParticles(config, '#aabbcc', points, 64, 64, 1920, 1080);
  const lifetime = chapterSource.particle.lifetime / chapterSource.timing.simulationSpeed;
  for (const time of [0, 2.499999, 2.5, 2.81, 4.2345, 2.5 + lifetime, 7, 2.5 + lifetime - .000001, 3.02]) {
    const expected = Array.from({ length: config.count }, (_, index) => {
      const particle = chapterParticle(index, 17), point = points[(index * 7919 + 17 * 104729) % points.length];
      const frame = chapterParticleFrame(particle, time / chapterSource.timing.duration);
      const age = (time - particle.delay) / lifetime, opacity = Math.max(0, Math.min(.5, .5 * (age - .06) / (.1 - .06)));
      const factor = Math.min(config.rect.width * 1920 / 64, config.rect.height * 1080 / 64);
      const pixels = 1080 / (chapterSource.projection.cameraOrthographicSize * 2);
      return { size: particle.size * factor * chapterSource.projection.spritePixelsPerUnit * .5, opacity: frame.alpha * opacity, color: '#aabbe2',
        x: config.rect.x + (config.rect.width - 64 * factor / 1920) / 2 + point[0] * (64 * factor / 1920) + frame.dx * pixels / 1920 * .85,
        y: config.rect.y + (config.rect.height - 64 * factor / 1080) / 2 + point[1] * (64 * factor / 1080) + frame.dy * pixels / 1080 * .85 };
    }).filter(particle => particle.opacity > 0);
    const visible = sample(time, true);
    assert.equal(visible.length, expected.length); assert.deepEqual(sample(time).filter(particle => particle.opacity > 0), visible);
    visible.forEach((particle, index) => {
      assert.equal(particle.color, expected[index].color);
      for (const key of ['x', 'y', 'size', 'opacity'] as const) assert.ok(Math.abs(particle[key] - expected[index][key]) < 1e-12, `${time}/${index}/${key}`);
    });
  }
});

test('cached lattice gradients match the original chapter noise at seams and negative coordinates', () => {
  const fraction = (value: number) => value - Math.floor(value), mod = (value: number) => value - Math.floor(value / 289) * 289;
  const blend = (start: number, end: number, time: number) => start + (end - start) * time;
  const ease = (value: number) => value ** 3 * (value * (value * 6 - 15) + 10);
  for (const horizontal of [-590.5, -289, -1.2, 0, .777, 288.99999, 289, 521.121]) for (const vertical of [-290.21, -.1, 0, 18.73, 289.5]) {
    const dot = (offsetX: number, offsetY: number) => {
      const cell = mod(Math.floor(horizontal) + offsetX), hash = mod((34 * cell + 1) * cell) + mod(Math.floor(vertical) + offsetY);
      const value = fraction(mod((34 * hash + 1) * hash) / 41) * 2 - 1;
      const dx = value - Math.floor(value + .5), dy = Math.abs(value) - .5, length = Math.hypot(dx, dy);
      return dx / length * (fraction(horizontal) - offsetX) + dy / length * (fraction(vertical) - offsetY);
    };
    const weight = ease(fraction(vertical));
    assert.equal(chapterGradientNoise(horizontal, vertical), blend(blend(dot(0, 0), dot(0, 1), weight), blend(dot(1, 0), dot(1, 1), weight), ease(fraction(horizontal))));
  }
});
