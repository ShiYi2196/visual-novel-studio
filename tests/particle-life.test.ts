import test from 'node:test';
import assert from 'node:assert/strict';
import { createVisualObject, particleForceOffset, retimeVisualObject, visualParticles } from '../src/core/visual-object';
import { visualObjectSchema } from '../src/core/model';
import { editedParticleNumber, particleEmissionRect, particleSource, withParticleSource } from '../src/core/particle-authoring';

test('emitter source changes retain independent ordinary settings and compatible glyph curves', () => {
  const plain = createVisualObject('particles');
  plain.particles!.count = 117;
  plain.particles!.lifeCurves = { speed: [{ at: 0, value: .4, easing: 'linear' }] };
  const text = withParticleSource(plain, 'text');
  assert.equal(particleSource(text), 'text');
  text.glyphParticles!.lifeCurves = { size: [{ at: 1, value: .2, easing: 'linear' }] };
  const image = withParticleSource(text, 'image', 'picture');
  assert.equal(particleSource(image), 'image');
  assert.equal(image.glyphParticles!.assetId, 'picture');
  assert.deepEqual(image.glyphParticles!.lifeCurves, text.glyphParticles!.lifeCurves);
  assert.deepEqual(image.particles, plain.particles);
  const restored = withParticleSource(image, 'plain');
  assert.equal(particleSource(restored), 'plain');
  assert.deepEqual(restored.particles, plain.particles);
  assert.equal(restored.glyphParticles, undefined);
  assert.equal(restored.text, text.text);
  assert.equal(particleSource({ ...image, glyphParticles: { ...image.glyphParticles!, source: undefined } }), 'image');
  visualObjectSchema.parse(image);
});

test('old ordinary emitters retain an implicit unit rectangle until a region field is edited', () => {
  const object = visualObjectSchema.parse(JSON.parse(JSON.stringify(createVisualObject('particles'))));
  const unit = { x: 0, y: 0, width: 1, height: 1 };
  assert.equal(Object.hasOwn(object.particles!, 'rect'), false);
  assert.deepEqual(particleEmissionRect(object), unit);
  assert.deepEqual(visualParticles(object, .7), visualParticles({ ...object, particles: { ...object.particles!, rect: unit } }, .7));
  const edited = editedParticleNumber(object, 'particleRectX', -.21);
  assert.deepEqual(edited.particles, { ...object.particles, rect: { ...unit, x: -.21 } });
  const wider = editedParticleNumber(edited, 'particleRectHeight', 1.75);
  const restored = visualObjectSchema.parse(JSON.parse(JSON.stringify(wider)));
  assert.deepEqual(restored.particles?.rect, { ...unit, x: -.21, height: 1.75 });
  for (const width of [0, -1, Infinity, NaN]) {
    assert.equal(editedParticleNumber(object, 'particleRectWidth', width), object);
    assert.equal(visualObjectSchema.safeParse({ ...object, particles: { ...object.particles, rect: { ...unit, width } } }).success, false);
  }
  assert.equal(Object.hasOwn(object.particles!, 'rect'), false);
});

test('source changes inherit the visible rectangle without inheriting motion properties', () => {
  const ordinary = createVisualObject('particles');
  const first = { x: -.23, y: .12, width: .36, height: 1.15 };
  ordinary.particles = { ...ordinary.particles!, rect: first, direction: 42, speed: .31 };
  const text = withParticleSource(ordinary, 'text');
  assert.deepEqual(text.glyphParticles?.rect, first);
  assert.notEqual(text.glyphParticles?.rect, ordinary.particles.rect);
  const image = withParticleSource(editedParticleNumber(text, 'glyphRectY', -.55), 'image', 'picture');
  const second = { ...first, y: -.55 };
  assert.deepEqual(particleEmissionRect(image), second);
  assert.deepEqual(image.particles?.rect, first);
  const restored = withParticleSource(image, 'plain');
  assert.deepEqual(restored.particles, { ...ordinary.particles, rect: second });
  assert.deepEqual(particleEmissionRect(withParticleSource(restored, 'text')), second);
  assert.deepEqual(ordinary.particles.rect, first);
});

test('ordinary rectangles transform birth positions only, not size or trajectory', () => {
  const object = createVisualObject('particles');
  const rect = { x: -.15, y: .4, width: .32, height: .6 };
  const stationary = { ...object, particles: { ...object.particles!, speed: 0 } };
  const birth = visualParticles(stationary, 0);
  const withRect = visualParticles({ ...stationary, particles: { ...stationary.particles, rect } }, 0);
  for (const [index, particle] of withRect.entries()) {
    assert.equal(particle.x, rect.x + birth[index].x * rect.width);
    assert.equal(particle.y, rect.y + birth[index].y * rect.height);
    assert.ok(particle.x >= rect.x && particle.x < rect.x + rect.width && particle.y >= rect.y && particle.y < rect.y + rect.height);
  }
  Object.assign(object.particles!, { speed: .65, direction: 30, lifeCurves: {
    forceX: [{ at: 0, value: .45, easing: 'linear' }], forceY: [{ at: 0, value: -.32, easing: 'linear' }],
  } });
  for (const time of [0, .7, 1.25, 3]) {
    const base = visualParticles(object, time);
    const transformed = visualParticles({ ...object, particles: { ...object.particles!, rect } }, time);
    for (const [index, particle] of transformed.entries()) {
      assert.ok(Math.abs((particle.x - withRect[index].x) - (base[index].x - birth[index].x)) < 1e-12);
      assert.ok(Math.abs((particle.y - withRect[index].y) - (base[index].y - birth[index].y)) < 1e-12);
      for (const key of ['size', 'opacity', 'color'] as const) assert.equal(particle[key], base[index][key]);
    }
    assert.ok(transformed.some(particle => particle.x > rect.x + rect.width));
  }
});

test('particle acceleration integrates constant, linear and discontinuous forces from birth', () => {
  for (const age of [0, .1, .3, .5, .9, 1]) {
    assert.ok(Math.abs(particleForceOffset([{ at: 0, value: 2, easing: 'linear' }], age) - age * age) < 1e-12);
    assert.ok(Math.abs(particleForceOffset([{ at: 0, value: 0, easing: 'linear' }, { at: 1, value: 1, easing: 'linear' }], age) - age ** 3 / 6) < 1e-12);
    assert.ok(Math.abs(particleForceOffset([{ at: 0, value: 0, easing: 'linear' }, { at: .5, value: 0, easing: 'linear' }, { at: .5, value: 2, easing: 'linear' }], age) - Math.max(0, age - .5) ** 2) < 1e-12);
  }
});

test('particle life curves persist and retime without changing relative-time samples', () => {
  const object = createVisualObject('particles');
  object.particles!.rect = { x: .42, y: -.12, width: .83, height: .34 };
  object.particles!.lifeCurves = {
    size: [{ at: 0, value: 2, easing: 'linear' }, { at: .4, value: 12, easing: 'easeout' }, { at: 1, value: 0, easing: 'easein' }],
    opacity: [{ at: 0, value: .8, easing: 'linear' }, { at: 1, value: .2, easing: 'outquad' }],
    forceX: [{ at: 0, value: .4, easing: 'linear' }, { at: .3, value: -.2, easing: 'ease' }, { at: 1, value: .1, easing: 'outquad' }],
    forceY: [{ at: 0, value: -.1, easing: 'linear' }, { at: 1, value: .2, easing: 'easein' }],
    speed: [{ at: 0, value: .1, easing: 'linear' }, { at: .5, value: .4, easing: 'easeout' }, { at: 1, value: -.1, easing: 'linear' }],
    red: [{ at: 0, value: 255, easing: 'linear' }, { at: 1, value: 20, easing: 'ease' }],
    green: [{ at: 0, value: 10, easing: 'linear' }, { at: 1, value: 200, easing: 'outquad' }],
  };
  const restored = visualObjectSchema.parse(JSON.parse(JSON.stringify(object)));
  assert.deepEqual(restored.particles!.rect, object.particles!.rect);
  for (const ratio of [.5, 2, 3]) for (const time of [0, .2, 1.3, 4.2]) {
    const a = visualParticles(restored, time), b = visualParticles(retimeVisualObject(restored, restored.duration * ratio), time * ratio);
    for (let i = 0; i < a.length; i++) for (const key of ['x', 'y', 'size', 'opacity'] as const) assert.ok(Math.abs(a[i][key] - b[i][key]) < 1e-9, `${ratio}/${time}/${i}/${key}`);
    assert.deepEqual(a.map(p => p.color), b.map(p => p.color));
  }
  assert.deepEqual(visualParticles(restored, 2), visualParticles(object, 2));
  assert.equal(visualObjectSchema.safeParse({ ...object, particles: { ...object.particles, lifeCurves: { size: [{ at: 2, value: 1, easing: 'linear' }] } } }).success, false);
});

test('constant speed curve matches base motion and color channels round and clamp independently', () => {
  const object = createVisualObject('particles'); object.color = '#123456';
  const prior = visualParticles(object, .7);
  object.particles!.lifeCurves = { speed: [{ at: 0, value: object.particles!.speed, easing: 'linear' }], red: [{ at: 0, value: 127.5, easing: 'linear' }], blue: [{ at: 0, value: 300, easing: 'linear' }] };
  const changed = visualParticles(object, .7);
  for (let i = 0; i < prior.length; i++) {
    assert.ok(Math.abs(changed[i].x - prior[i].x) < 1e-12); assert.ok(Math.abs(changed[i].y - prior[i].y) < 1e-12);
    assert.equal(changed[i].color, '#8034ff'); assert.equal(prior[i].color, '#123456');
  }
});
