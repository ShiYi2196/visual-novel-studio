import { glyphParticleSeed, prepareGlyphParticleMotion, type GlyphParticleMotionProfile } from './glyph-particle-motion';

export const legacyGlyphParticleProfile: GlyphParticleMotionProfile = {
  rate: 200,
  emissionDuration: 1,
  lifetime: 5,
  simulationSpeed: 1.5,
  size: [0.10000000149011612, 0.30000001192092896],
  forceSampleRate: 120,
  force: {
    x: {
      multiplier: 10,
      min: [
        { time: 0, value: 0, inSlope: 0, outSlope: 0 },
        { time: 0.2362963855266571, value: -0.51810222864151, inSlope: -0.9256036281585693, outSlope: -0.9256036281585693 },
        { time: 1, value: -0.762237548828125, inSlope: 0, outSlope: 0 },
      ],
      max: [
        { time: 0, value: 0, inSlope: 0, outSlope: 0 },
        { time: 0.12942630052566528, value: -0.7705795764923096, inSlope: -1.140694499015808, outSlope: -1.140694499015808 },
        { time: 0.6632993221282959, value: -0.9367022514343262, inSlope: 0, outSlope: 0 },
      ],
    },
    y: {
      multiplier: 2,
      min: [
        { time: 0, value: 0, inSlope: 0, outSlope: 0 },
        { time: 0.25911077857017517, value: -0.4077256917953491, inSlope: -0.8911032676696777, outSlope: -0.8911032676696777 },
        { time: 0.95751953125, value: -0.615386962890625, inSlope: 0, outSlope: 0 },
      ],
      max: [
        { time: 0, value: 0, inSlope: 0, outSlope: 0 },
        { time: 0.0930166244506836, value: -0.7908463478088379, inSlope: -1.7980360984802246, outSlope: -1.7980360984802246 },
        { time: 0.5722897052764893, value: -0.9904883503913879, inSlope: 0, outSlope: 0 },
      ],
    },
  },
  noise: { strength: 0.10000000149011612, frequency: 0.5, damping: true },
};

export const legacyGlyphParticleProjection = { worldHeight: 5.400000095367432 * 2, spritePixelsPerUnit: 100 };
export const legacyGlyphParticleClock = { span: 7, preRoll: [2, .5] as const };
export const legacyGlyphParticleCount = Math.round(legacyGlyphParticleProfile.rate * legacyGlyphParticleProfile.emissionDuration);
export const legacyGlyphParticleMotion = prepareGlyphParticleMotion(legacyGlyphParticleProfile);
export const legacyGlyphParticleTime = (seconds: number) => seconds / legacyGlyphParticleClock.span * legacyGlyphParticleClock.span;

export function legacyGlyphParticle(index: number, userSeed = 0, emissionStart = 0) {
  const [move, hold] = legacyGlyphParticleClock.preRoll;
  const particle = glyphParticleSeed(legacyGlyphParticleProfile, index, userSeed, move + hold);
  particle.delay += emissionStart - move - hold;
  return particle;
}
