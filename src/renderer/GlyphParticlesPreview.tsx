import { emissionMeshPoints, type EmissionMesh } from '../core/emission-mesh';
import { useEffect, useId, useMemo, useState } from 'react';
import { glyphPoints } from '../core/glyph-particle-motion';
import { prepareVisualGlyphParticles, type GlyphParticle } from '../core/visual-glyph-particles';
import type { VisualObject } from '../core/model';
import { GlyphParticleBatch } from './GlyphParticleBatch';
import { textGlyph } from './text-glyph';

export function GlyphParticlesPreview({ object, elapsed, width, height, source, mesh, fontSource, playing }: { object: VisualObject; elapsed: number; width: number; height: number; source?: string; mesh?: EmissionMesh; fontSource?: string; playing: boolean }) {
  const [glyph, setGlyph] = useState<{ points: [number, number][]; width: number; height: number }>();
  const [error, setError] = useState('');
  const gradientId = useId().replaceAll(':', '');
  const textMode = object.glyphParticles?.source === 'text';
  const textWidth = textMode ? width * (object.glyphParticles?.rect.width ?? 1) : 0;
  const textHeight = textMode ? height * (object.glyphParticles?.rect.height ?? 1) : 0;
  useEffect(() => {
    let active = true; setGlyph(undefined); setError('');
    if (textMode) {
      void textGlyph(object.text, object.fontSize, textWidth, textHeight, fontSource, object.textAlign, object.textVerticalAlign, object.textEffects, object.textClip, object.textItalic).then(result => { if (active) setGlyph(result); }).catch(reason => { if (active) setError(String(reason)); });
      return () => { active = false; };
    }
    if (!source) return;
    const image = new Image(); image.crossOrigin = 'anonymous';
    image.onload = () => {
      if (!active) return;
      if (mesh) { setGlyph({ points: emissionMeshPoints(mesh), width: image.naturalWidth, height: image.naturalHeight }); return; }
      const canvas = document.createElement('canvas'); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d'); if (!context) return;
      context.drawImage(image, 0, 0);
      try { setGlyph({ points: glyphPoints(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height), width: canvas.width, height: canvas.height }); } catch { setGlyph(undefined); }
    };
    image.src = source;
    return () => { active = false; };
  }, [source, mesh, textMode, object.text, object.fontSize, object.textAlign, object.textVerticalAlign, object.textEffects, object.textClip, object.textItalic, textWidth, textHeight, fontSource]);
  const sample = useMemo(() => glyph && prepareVisualGlyphParticles(object.glyphParticles, object.color, glyph.points, glyph.width, glyph.height, width, height), [object.glyphParticles, object.color, glyph, width, height]);
  if (error) return <g data-glyph-error={error}><title>{error}</title></g>;
  if (!sample) return null;
  const particles = sample(elapsed, true);
  const circles = <GlyphParticleCircles particles={particles} width={width} height={height} gradientId={gradientId} />;
  return playing && particles.length >= 64 ? <GlyphParticleBatch particles={particles} width={width} height={height} fallback={circles} /> : circles;
}

function GlyphParticleCircles({ particles, width, height, gradientId }: { particles: GlyphParticle[]; width: number; height: number; gradientId: string }) {
  const colors = [...new Set(particles.map(p => p.color))];
  const gradients = new Map(colors.map((color, index) => [color, `${gradientId}_${index}`]));
  return <><defs>{colors.map(color => <radialGradient key={color} id={gradients.get(color)}><stop offset="0" stopColor={color} /><stop offset="1" stopColor={color} stopOpacity="0" /></radialGradient>)}</defs>{particles.map((p, i) => <circle data-glyph-particle={i} key={i} cx={(p.x - .5) * width} cy={(p.y - .5) * height} r={p.size / 2} fill={`url(#${gradients.get(p.color)})`} opacity={p.opacity} />)}</>;
}
