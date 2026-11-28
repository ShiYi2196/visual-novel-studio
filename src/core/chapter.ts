import { effectiveUiComponents, effectiveUiTheme, type Project, type StoryNode } from './model';
import { resolveUiLayout } from './ui-layout';
import chapterSource from './chapter-source.json';
import { glyphCurveDisplacement, glyphGradientNoise, glyphParticleSeed, type GlyphForceKey, type GlyphParticleSeed } from './glyph-particle-motion';
import { legacyGlyphParticleCount, legacyGlyphParticleMotion, legacyGlyphParticleProfile } from './legacy-glyph-particle-profile';
export { chapterSource };
export { glyphGradientNoise as chapterGradientNoise, glyphPoints as chapterGlyphPoints } from './glyph-particle-motion';

export type ChapterTitleNode = Extract<StoryNode, { kind: 'chapterTitle' }>;
export type ChapterContent = Pick<ChapterTitleNode, 'title' | 'subtitle' | 'duration' | 'effect' | 'backgroundId' | 'titleImageId' | 'soundId'>;
export const chapterEffectNames = { none: '无动画', fade: '淡入淡出', ink: '笔触消散' };
export function chapterPresentation(project: Project, node?: ChapterContent) {
  const theme = effectiveUiTheme(project.ui);
  return { effect: node?.effect ?? theme.chapterTransition?.effect ?? 'fade', duration: Math.max(0.01, node?.duration ?? 4.2),
    backgroundId: node?.backgroundId ?? theme.pages?.chapterTitle?.backgroundId, titleImageId: node?.titleImageId,
    backgroundOffsetX: theme.chapterTransition?.backgroundOffsetX ?? 0, backgroundOffsetY: theme.chapterTransition?.backgroundOffsetY ?? 0,
    overlayId: theme.chapterTransition?.overlayId, maskId: theme.chapterTransition?.maskId,
    dissolveId: theme.chapterTransition?.dissolveId, particles: theme.chapterTransition?.particles !== false, particleColor: theme.chapterTransition?.particleColor ?? '#ffffff',
    ripple: theme.chapterTransition?.ripple !== false, rippleStrength: theme.chapterTransition?.rippleStrength ?? chapterSource.shaders.ripple.strength, rippleSpeed: theme.chapterTransition?.rippleSpeed ?? chapterSource.shaders.ripple.speed };
}
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const outQuad = (v: number) => 1 - (1 - clamp(v)) ** 2;
export const chapterParticleCount = legacyGlyphParticleCount;
export function chapterParticle(index: number, userSeed = 0) {
  return glyphParticleSeed(legacyGlyphParticleProfile, index, userSeed, chapterSource.timing.move + chapterSource.timing.holdTitle);
}

export function chapterCurveDisplacement(keys: GlyphForceKey[], age: number) {
  return glyphCurveDisplacement(keys, age, legacyGlyphParticleProfile.lifetime);
}
export const chapterForceSampleRate = legacyGlyphParticleProfile.forceSampleRate;
export const chapterForceSamples = legacyGlyphParticleMotion.forceSamples;

export const chapterTitleNoise = (u: number, v: number) => clamp(glyphGradientNoise(u * chapterSource.shaders.title.scale, (1 - v) * chapterSource.shaders.title.scale) + .5);
export const chapterTitleOpacity = (u: number, v: number, strength: number) => clamp(chapterTitleNoise(u, v) + strength);

/** Sample in source world units; callers project into their own screen dimensions. */
export function chapterParticleFrame(particle: GlyphParticleSeed, time: number, originNoise?: readonly [number, number]) {
  return legacyGlyphParticleMotion.frame(particle, time * chapterSource.timing.duration, originNoise);
}

export function chapterTitleRect(project: Project) {
  const fallback = { x: .1, y: .4, width: .8, height: .16 };
  if (project.ui.disabledPages?.includes('chapterTitle')) return fallback;
  const components = effectiveUiComponents(project.ui).filter(c => c.page === 'chapterTitle');
  const host = components.find(c => c.kind === 'chapterTitle');
  if (!host) return fallback;
  if (!host.parentId && !host.objectId && !host.layout) return { x: host.x, y: host.y, width: host.width, height: host.height };
  const bounds = resolveUiLayout(components, project).get(host.id)?.bounds;
  return bounds ? { x: bounds.x / project.width, y: bounds.y / project.height, width: bounds.width / project.width, height: bounds.height / project.height } : fallback;
}

export function chapterFrame(time: number, effect: string) {
  const ramp = (a: number, b: number) => Math.max(0, Math.min(1, (time - a) / (b - a)));
  if (effect === 'ink') {
    const t = chapterSource.timing, seconds = time * t.duration;
    const erase = outQuad((seconds - t.move - t.holdTitle) / t.disappear);
    return { surface: outQuad(seconds / t.fadeIn) * clamp(1 - t.fadeTarget * outQuad((seconds - t.fadeIn - t.holdBackground) / t.fadeOut)),
      alpha: 1, shift: outQuad(seconds / t.move) - 1, erase, strength: mix(1, -1, erase) };
  }
  return { surface: effect === 'none' ? 1 : ramp(0, .22) * (1 - ramp(.83, 1)),
    alpha: effect === 'none' ? 1 : ramp(.12, .2) * (1 - ramp(.73, .95)), shift: 0, erase: 0, strength: 1 };
}
