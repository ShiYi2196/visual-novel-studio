export interface GlyphForceKey { time: number; value: number; inSlope: number; outSlope: number }
export interface GlyphParticleMotionProfile {
  rate: number;
  emissionDuration: number;
  lifetime: number;
  simulationSpeed: number;
  size: readonly [number, number];
  forceSampleRate: number;
  force: Record<'x' | 'y', { multiplier: number; min: readonly GlyphForceKey[]; max: readonly GlyphForceKey[] }>;
  noise: { strength: number; frequency: number; damping: boolean };
}
export interface GlyphParticleSeed { delay: number; life: number; size: number; forceX: number; forceY: number; noiseX: number; noiseY: number }

const clamp = (value: number) => Math.max(0, Math.min(1, value));
const mix = (start: number, end: number, time: number) => start + (end - start) * time;

export function glyphParticleSeed(profile: GlyphParticleMotionProfile, index: number, userSeed = 0, emissionStart = 0): GlyphParticleSeed {
  let seed = (index + 1729) ^ Math.imul(userSeed, 0x9e3779b9);
  seed = Math.imul(seed ^ (seed >>> 16), 0x21f0aaad);
  seed = Math.imul(seed ^ (seed >>> 15), 0x735a2d97);
  seed = (seed ^ (seed >>> 15)) >>> 0;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  return { delay: emissionStart + index / profile.rate / profile.simulationSpeed,
    life: profile.lifetime, size: mix(profile.size[0], profile.size[1], random()), forceX: random(), forceY: random(), noiseX: random() * 10, noiseY: random() * 10 };
}

export function glyphCurveDisplacement(keys: readonly GlyphForceKey[], age: number, lifetime: number) {
  const time = clamp(age / lifetime);
  let force = 0, moment = 0;
  for (let index = 0; index < keys.length; index++) {
    const start = keys[index], end = keys[index + 1] ?? { ...start, time: 1 };
    const width = end.time - start.time;
    if (time <= start.time || width <= 0) break;
    const progress = Math.min(1, (time - start.time) / width), slopeStart = keys[index + 1] ? start.outSlope * width : 0, slopeEnd = keys[index + 1] ? end.inSlope * width : 0;
    const coefficients = [start.value, slopeStart, -3 * start.value + 3 * end.value - 2 * slopeStart - slopeEnd, 2 * start.value - 2 * end.value + slopeStart + slopeEnd];
    const integral = width * coefficients.reduce((sum, value, power) => sum + value * progress ** (power + 1) / (power + 1), 0);
    force += integral;
    moment += start.time * integral + width ** 2 * coefficients.reduce((sum, value, power) => sum + value * progress ** (power + 2) / (power + 2), 0);
  }
  return (time * force - moment) * lifetime ** 2;
}

const mod289 = (value: number) => value - Math.floor(value / 289) * 289;
const gradientDirections = Array.from({ length: 289 }, (_, hash) => {
  const fraction = hash / 41, value = (fraction - Math.floor(fraction)) * 2 - 1;
  const horizontal = value - Math.floor(value + .5), vertical = Math.abs(value) - .5, length = Math.hypot(horizontal, vertical);
  return [horizontal / length, vertical / length];
});

export function glyphGradientNoise(horizontal: number, vertical: number) {
  const cellX = Math.floor(horizontal), cellY = Math.floor(vertical), fractionX = horizontal - cellX, fractionY = vertical - cellY;
  const dot = (offsetX: number, offsetY: number) => {
    const wrappedX = mod289(cellX + offsetX), hash = mod289((34 * wrappedX + 1) * wrappedX) + mod289(cellY + offsetY);
    const direction = gradientDirections[mod289((34 * hash + 1) * hash)];
    return direction[0] * (fractionX - offsetX) + direction[1] * (fractionY - offsetY);
  };
  const fade = (value: number) => value ** 3 * (value * (value * 6 - 15) + 10);
  const weightY = fade(fractionY);
  return mix(mix(dot(0, 0), dot(0, 1), weightY), mix(dot(1, 0), dot(1, 1), weightY), fade(fractionX));
}

export function prepareGlyphParticleMotion(profile: GlyphParticleMotionProfile) {
  const forceSamples = Array.from({ length: profile.lifetime * profile.forceSampleRate + 1 }, (_, index) =>
    (['x', 'y'] as const).flatMap(axis => (['min', 'max'] as const).map(kind => glyphCurveDisplacement(profile.force[axis][kind], index / profile.forceSampleRate, profile.lifetime) * profile.force[axis].multiplier)));
  const frame = (particle: GlyphParticleSeed, seconds: number, originNoise?: readonly [number, number]) => {
    const age = (seconds - particle.delay) * profile.simulationSpeed;
    if (age < 0 || age >= particle.life) return { dx: 0, dy: 0, alpha: 0 };
    const cursor = age * profile.forceSampleRate, index = Math.min(forceSamples.length - 2, Math.floor(cursor));
    const start = forceSamples[index], end = forceSamples[index + 1], fraction = cursor - index;
    const displacementX = mix(mix(start[0], end[0], fraction), mix(start[1], end[1], fraction), particle.forceX);
    const displacementY = mix(mix(start[2], end[2], fraction), mix(start[3], end[3], fraction), particle.forceY);
    const noise = profile.noise, amount = noise.strength / (noise.damping ? noise.frequency : 1);
    const perturb = (horizontal: number, vertical: number, origin?: number) => (glyphGradientNoise(horizontal + displacementX * noise.frequency, vertical + displacementY * noise.frequency) - (origin ?? glyphGradientNoise(horizontal, vertical))) * amount;
    return { dx: displacementX + perturb(particle.noiseX, particle.noiseY, originNoise?.[0]), dy: -displacementY - perturb(particle.noiseY + 19, particle.noiseX + 31, originNoise?.[1]), alpha: 1 };
  };
  return { forceSamples, frame };
}

export function glyphPoints(data: ArrayLike<number>, width: number, height: number) {
  const points: [number, number][] = [], step = Math.max(1, Math.floor(Math.min(width, height) / 80));
  for (let pixelY = 0; pixelY < height; pixelY += step) for (let pixelX = 0; pixelX < width; pixelX += step) if (data[(pixelY * width + pixelX) * 4 + 3] > 80) points.push([(pixelX + .5) / width, (pixelY + .5) / height]);
  return points;
}
