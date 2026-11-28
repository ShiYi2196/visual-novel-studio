import type { ParticleEmissionRect, VisualObject } from './model';

export type { ParticleEmissionRect } from './model';
export type ParticleSource = 'plain' | 'image' | 'text';
export type EmitterSettings = NonNullable<VisualObject['particles']>;
export type ParticleRegionAxis = keyof ParticleEmissionRect;

export const defaultParticleEmissionRect: Readonly<ParticleEmissionRect> = Object.freeze({ x: 0, y: 0, width: 1, height: 1 });
const plainRegionKeys = { x: 'particleRectX', y: 'particleRectY', width: 'particleRectWidth', height: 'particleRectHeight' } as const;
const glyphRegionKeys = { x: 'glyphRectX', y: 'glyphRectY', width: 'glyphRectWidth', height: 'glyphRectHeight' } as const;
const regionNames: Record<ParticleRegionAxis, string> = { x: '区域横向位置 %', y: '区域纵向位置 %', width: '区域宽度 %', height: '区域高度 %' };

export function particleEmissionRect(object: VisualObject): ParticleEmissionRect {
  return object.glyphParticles?.rect ?? object.particles?.rect ?? defaultParticleEmissionRect;
}

export function particleRegionKeys(object: VisualObject) {
  return object.glyphParticles ? glyphRegionKeys : plainRegionKeys;
}

interface ParticleNumberSpec {
  name: string; path: string[]; min?: number; max?: number; positive?: boolean; integer?: boolean; step: number; factor?: number;
}
const emitterNumber = (name: string, property: keyof EmitterSettings, options: Partial<Omit<ParticleNumberSpec, 'name' | 'path'>> = {}): ParticleNumberSpec => ({ name, path: ['particles', property], step: 1, ...options });
const glyphNumber = (name: string, property: keyof NonNullable<VisualObject['glyphParticles']>, options: Partial<Omit<ParticleNumberSpec, 'name' | 'path'>> = {}): ParticleNumberSpec => ({ name, path: ['glyphParticles', property], step: .1, ...options });
const rectNumber = (source: 'particles' | 'glyphParticles', axis: ParticleRegionAxis): ParticleNumberSpec => ({
  name: regionNames[axis], path: [source, 'rect', axis], factor: 100, step: 1, ...(axis === 'width' || axis === 'height' ? { min: 0, positive: true } : {}),
});
export const particleNumberSpecs = {
  particleCount: emitterNumber('粒子数量', 'count', { min: 1, integer: true }), particleSeed: emitterNumber('随机种子', 'seed', { min: 0, max: 1000000, integer: true }),
  particleLifetime: emitterNumber('粒子寿命 秒', 'lifetime', { min: 0, positive: true, step: .1 }), particleSpeed: emitterNumber('粒子速度', 'speed', { min: 0, step: .05 }),
  particleDirection: emitterNumber('发射方向 度', 'direction'), particleSpread: emitterNumber('方向散布 度', 'spread', { min: 0, max: 360 }),
  particleSize: emitterNumber('初始大小', 'size', { min: 0, positive: true, step: .1 }), particleEndSize: emitterNumber('结束大小', 'endSize', { min: 0, step: .1 }),
  particleRectX: rectNumber('particles', 'x'), particleRectY: rectNumber('particles', 'y'), particleRectWidth: rectNumber('particles', 'width'), particleRectHeight: rectNumber('particles', 'height'),
  glyphCount: glyphNumber('字形粒子数量', 'count', { min: 1, integer: true, step: 1 }), glyphSeed: glyphNumber('字形随机种子', 'seed', { min: 0, max: 1000000, integer: true, step: 1 }),
  glyphEmissionStart: glyphNumber('字形发射开始 秒', 'emissionStart', { min: 0 }), glyphTimeScale: glyphNumber('字形模拟速度', 'timeScale', { min: 0, positive: true }),
  glyphMotionScale: glyphNumber('字形运动倍率', 'motionScale', { min: 0 }), glyphSizeScale: glyphNumber('字形粒子大小倍率', 'sizeScale', { min: 0, positive: true }),
  glyphRectX: rectNumber('glyphParticles', 'x'), glyphRectY: rectNumber('glyphParticles', 'y'), glyphRectWidth: rectNumber('glyphParticles', 'width'), glyphRectHeight: rectNumber('glyphParticles', 'height'),
};
export type ParticleNumberKey = keyof typeof particleNumberSpecs;
const particleNumbers = Object.entries(particleNumberSpecs) as [ParticleNumberKey, ParticleNumberSpec][];
const particleNumbersByPath = new Map(particleNumbers.map(([, spec]) => [spec.path.join('/'), spec]));

export function particleNumberSettings(path: readonly (string | number)[]) {
  let index = 0;
  while (path[index] === 'children') index += 2;
  if (path[index] === 'particles' || path[index] === 'glyphParticles') return particleNumbersByPath.get(path.slice(index).join('/'));
}

export function particleNumberValue(object: VisualObject, key: ParticleNumberKey): number | undefined {
  const { path } = particleNumberSpecs[key], [group, property, axis] = path;
  if (group === 'particles' && property === 'rect' && object.particles) return (object.particles.rect ?? defaultParticleEmissionRect)[axis as ParticleRegionAxis];
  let value: unknown = object;
  for (const part of path) value = (value as Record<string, unknown> | undefined)?.[part];
  return typeof value === 'number' ? value : key === 'glyphSeed' && object.glyphParticles ? 0 : undefined;
}

export function particleNumberFieldValues(object: VisualObject) {
  if (object.content !== 'particles') return [];
  const source = object.glyphParticles ? 'glyphParticles' : 'particles';
  return particleNumbers.flatMap(([key, spec]) => {
    if (spec.path[0] !== source) return [];
    const value = particleNumberValue(object, key);
    return value === undefined ? [] : [{ key, name: spec.name, path: spec.path, value }];
  });
}

export function particleNumberValid(spec: ParticleNumberSpec, value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && (!spec.integer || Number.isSafeInteger(value)) && (!spec.positive || value > 0)
    && (spec.min === undefined || value >= spec.min) && (spec.max === undefined || value <= spec.max);
}

export function editedParticleNumber(object: VisualObject, key: ParticleNumberKey, value: number): VisualObject {
  const { path } = particleNumberSpecs[key];
  if (particleNumberValue(object, key) === undefined || !particleNumberValid(particleNumberSpecs[key], value)) return object;
  if (path[0] === 'particles') {
    const particles = object.particles!;
    return { ...object, particles: path[1] === 'rect' ? { ...particles, rect: { ...particles.rect ?? defaultParticleEmissionRect, [path[2]]: value } } : { ...particles, [path[1]]: value } };
  }
  if (path[1] === 'rect') return { ...object, glyphParticles: { ...object.glyphParticles!, rect: { ...object.glyphParticles!.rect, [path[2]]: value } } };
  return { ...object, glyphParticles: { ...object.glyphParticles!, [path[1]]: value } };
}

export function particleSourceClockValue(key: string, displayed: number, scale: number) {
  if (key === 'particleLifetime' || key === 'glyphEmissionStart') return displayed / scale;
  if (key === 'particleSpeed' || key === 'glyphTimeScale') return displayed * scale;
  return displayed;
}

export function particleVariableBlockReason(object: VisualObject, key: string) {
  if (object.content !== 'particles') return;
  const glyph = object.glyphParticles, curves = glyph ? glyph.lifeCurves : object.particles?.lifeCurves;
  if (!glyph && (key === 'particleSize' || key === 'particleEndSize') && curves?.size?.length) return '大小由寿命曲线控制。';
  if (!glyph && key === 'particleSpeed' && object.particles?.lifeCurves?.speed?.length) return '速度由寿命曲线控制。';
  if (glyph && key === 'glyphMotionScale' && curves?.forceX?.length && curves.forceY?.length) return '两个轴均由加速度曲线控制。';
  if (key === 'color' && curves?.red?.length && curves.green?.length && curves.blue?.length) return '颜色由寿命曲线控制。';
}

export function defaultParticleEmitter(): EmitterSettings {
  return { count: 80, seed: 1, lifetime: 2, speed: .15, direction: -90, spread: 60, size: 6, endSize: 1 };
}

export function particleSource(object: VisualObject): ParticleSource {
  return object.glyphParticles ? object.glyphParticles.source ?? 'image' : 'plain';
}

export function withParticleSource(object: VisualObject, mode: ParticleSource, imageId?: string): VisualObject {
  const glyph = object.glyphParticles, rect = particleEmissionRect(object);
  if (mode === 'plain') {
    const particles = object.particles ?? defaultParticleEmitter(), oldRect = particles.rect ?? defaultParticleEmissionRect;
    const changed = rect.x !== oldRect.x || rect.y !== oldRect.y || rect.width !== oldRect.width || rect.height !== oldRect.height;
    return { ...object, particles: changed ? { ...particles, rect: { ...rect } } : particles, glyphParticles: undefined };
  }
  return { ...object, text: mode === 'text' && !object.text ? '新的文字' : object.text, glyphParticles: {
    count: 200, emissionStart: 0, timeScale: 1, sizeScale: 1, motionScale: 1,
    ...glyph, rect: { ...rect }, source: mode, assetId: mode === 'image' ? imageId ?? glyph?.assetId : glyph?.assetId,
  } };
}
