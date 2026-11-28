import { glyphGradientNoise } from './glyph-particle-motion';
import { legacyGlyphParticle, legacyGlyphParticleMotion, legacyGlyphParticleProfile, legacyGlyphParticleProjection, legacyGlyphParticleTime } from './legacy-glyph-particle-profile';
import type { VisualObject } from './model';
import { particleForceSampler, particleLifeColor, visualCurve } from './visual-object';

export interface GlyphParticle { x: number; y: number; size: number; opacity: number; color: string }

export function glyphEmissionPreviewTime(config: NonNullable<VisualObject['glyphParticles']>, visibleDuration: number) {
  const remaining = visibleDuration - config.emissionStart;
  if (remaining <= 0) return;
  const simulationRate = legacyGlyphParticleProfile.simulationSpeed * config.timeScale;
  return config.emissionStart + Math.min(remaining / 2, legacyGlyphParticleProfile.emissionDuration / (2 * simulationRate));
}

export function prepareVisualGlyphParticles(config: VisualObject['glyphParticles'], color: string, points: [number, number][], sourceWidth: number, sourceHeight: number, width: number, height: number) {
  if (!config || !points.length) return (): GlyphParticle[] => [];
  const rect = config.rect;
  const factor = Math.min(rect.width * width / sourceWidth, rect.height * height / sourceHeight);
  const iw = sourceWidth * factor / width, ih = sourceHeight * factor / height;
  const curves = config.lifeCurves, forceX = particleForceSampler(curves?.forceX), forceY = particleForceSampler(curves?.forceY);
  const fixedColor = curves?.red?.length || curves?.green?.length || curves?.blue?.length ? undefined : particleLifeColor(color, undefined, 0);
  const pixelsPerUnit = height / legacyGlyphParticleProjection.worldHeight, seed = config.seed ?? 0;
  const particles = Array.from({ length: config.count }, (_, index) => {
    const particle = legacyGlyphParticle(index, seed, config.emissionStart * config.timeScale), [horizontal, vertical] = points[(index * 7919 + seed * 104729) % points.length];
    return { particle, x: rect.x + (rect.width - iw) / 2 + horizontal * iw, y: rect.y + (rect.height - ih) / 2 + vertical * ih,
      size: particle.size * factor * legacyGlyphParticleProjection.spritePixelsPerUnit * config.sizeScale,
      lifeSquared: (particle.life / (legacyGlyphParticleProfile.simulationSpeed * config.timeScale)) ** 2,
      originNoise: [glyphGradientNoise(particle.noiseX, particle.noiseY), glyphGradientNoise(particle.noiseY + 19, particle.noiseX + 31)] as const };
  });
  return (time: number, visibleOnly = false) => {
    const result: GlyphParticle[] = [], clock = time * config.timeScale;
    const simulationTime = legacyGlyphParticleTime(clock), last = particles.at(-1)?.particle;
    if (visibleOnly && (!last || simulationTime < particles[0].particle.delay || (simulationTime - last.delay) * legacyGlyphParticleProfile.simulationSpeed >= last.life)) return result;
    for (const origin of particles) {
      const { particle } = origin;
      if (visibleOnly && simulationTime < particle.delay) break;
      const motion = legacyGlyphParticleMotion.frame(particle, simulationTime, origin.originNoise);
      if (visibleOnly && !motion.alpha) continue;
      const age = Math.max(0, Math.min(1, (clock - particle.delay) * legacyGlyphParticleProfile.simulationSpeed / particle.life));
      const size = origin.size * (curves?.size?.length ? Math.max(0, visualCurve({ curves: { x: curves.size } }, 'x', age, 1)) : 1);
      const opacity = motion.alpha * (curves?.opacity?.length ? Math.max(0, Math.min(1, visualCurve({ curves: { x: curves.opacity } }, 'x', age, 1))) : 1);
      if (visibleOnly && (opacity <= 0 || size <= 0)) continue;
      const dx = curves?.forceX?.length ? forceX(age) * origin.lifeSquared : motion.dx * pixelsPerUnit / width * config.motionScale;
      const dy = curves?.forceY?.length ? forceY(age) * origin.lifeSquared : motion.dy * pixelsPerUnit / height * config.motionScale;
      result.push({ x: origin.x + dx, y: origin.y + dy, size, opacity, color: fixedColor ?? particleLifeColor(color, curves, age) });
    }
    return result;
  };
}

export function visualGlyphParticles(object: VisualObject, time: number, points: [number, number][], sourceWidth: number, sourceHeight: number, width: number, height: number) {
  return prepareVisualGlyphParticles(object.glyphParticles, object.color, points, sourceWidth, sourceHeight, width, height)(time);
}
