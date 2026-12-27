import assert from 'node:assert/strict';
import test from 'node:test';
import { chapterSource } from '../src/core/chapter';
import { glyphCurveDisplacement, glyphParticleSeed, prepareGlyphParticleMotion, type GlyphParticleMotionProfile } from '../src/core/glyph-particle-motion';
import { legacyGlyphParticleClock, legacyGlyphParticleCount, legacyGlyphParticleProfile, legacyGlyphParticleProjection } from '../src/core/legacy-glyph-particle-profile';
import { prepareVisualGlyphParticles } from '../src/core/visual-glyph-particles';

test('独立兼容参数完整保留原字形粒子实际使用的数值', () => {
  const { particle, timing, projection } = chapterSource;
  assert.deepEqual(legacyGlyphParticleProfile, {
    rate: particle.rate, emissionDuration: particle.emissionDuration, lifetime: particle.lifetime, simulationSpeed: timing.simulationSpeed,
    size: particle.size, forceSampleRate: 120,
    force: Object.fromEntries((['x', 'y'] as const).map(axis => [axis, {
      multiplier: particle.force[axis].multiplier,
      ...Object.fromEntries((['min', 'max'] as const).map(bound => [bound, particle.force[axis][bound].map(({ time, value, inSlope, outSlope }) => ({ time, value, inSlope, outSlope }))])),
    }])),
    noise: { strength: particle.noise.strength, frequency: particle.noise.frequency, damping: particle.noise.damping },
  });
  assert.deepEqual(legacyGlyphParticleProjection, { worldHeight: projection.cameraOrthographicSize * 2, spritePixelsPerUnit: projection.spritePixelsPerUnit });
  assert.deepEqual(legacyGlyphParticleClock, { span: timing.duration, preRoll: [timing.move, timing.holdTitle] });
  assert.equal(legacyGlyphParticleCount, particle.rate * particle.emissionDuration);
});

test('通用内核接受独立寿命、模拟速度和力曲线，不读取章节效果', () => {
  const force = (value: number) => [{ time: 0, value, inSlope: 0, outSlope: 0 }, { time: 1, value, inSlope: 0, outSlope: 0 }];
  const profile: GlyphParticleMotionProfile = {
    rate: 3, emissionDuration: 2, lifetime: 2, simulationSpeed: 4, size: [2, 3], forceSampleRate: 120,
    force: { x: { multiplier: 1, min: force(2), max: force(2) }, y: { multiplier: 1, min: force(-1), max: force(-1) } },
    noise: { strength: 0, frequency: 1, damping: false },
  };
  const particle = glyphParticleSeed(profile, 3, 41, 1.25), motion = prepareGlyphParticleMotion(profile);
  assert.equal(particle.delay, 1.5);
  assert.equal(particle.life, 2);
  assert.ok(particle.size >= 2 && particle.size <= 3);
  assert.deepEqual(motion.frame(particle, 1.25), { dx: 0, dy: 0, alpha: 0 });
  assert.deepEqual(motion.frame(particle, 1.75), { dx: 1, dy: .5, alpha: 1 });
  assert.deepEqual(motion.frame(particle, 2), { dx: 0, dy: 0, alpha: 0 });
  assert.equal(glyphCurveDisplacement(force(2), 1, 2), 1);
});

test('通用字形采样与章节配置修改相互独立', () => {
  const config = { count: 20, seed: 71, emissionStart: .375, timeScale: 3.5, sizeScale: .8, motionScale: .7, rect: { x: .12, y: .2, width: .7, height: .4 } };
  const sample = () => prepareVisualGlyphParticles(config, '#aabbcc', [[.3, .4]], 64, 32, 1920, 1080)(1.125);
  const expected = sample(), saved = structuredClone(chapterSource);
  try {
    chapterSource.timing.move = 17;
    chapterSource.timing.duration = 300;
    chapterSource.timing.simulationSpeed = .03;
    chapterSource.particle.rate = 1;
    chapterSource.particle.lifetime = 22;
    chapterSource.particle.noise.strength = .95;
    chapterSource.projection.cameraOrthographicSize = 30;
    assert.deepEqual(sample(), expected);
  } finally {
    Object.assign(chapterSource, saved);
  }
});
