import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { GlyphParticle } from '../core/visual-glyph-particles';
import { glyphBatchFrame, paintGlyphBatch, queueGlyphBatch } from './glyph-particle-batch';

export function GlyphParticleBatch({ particles, width, height, fallback }: { particles: GlyphParticle[]; width: number; height: number; fallback: ReactNode }) {
  const group = useRef<SVGGElement>(null), surface = useRef<SVGForeignObjectElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const [vector, setVector] = useState(false);
  useLayoutEffect(() => {
    const element = group.current, host = surface.current, target = canvas.current;
    if (!element || !host || !target) return;
    return queueGlyphBatch(clipFor => {
      let frame: ReturnType<typeof glyphBatchFrame>;
      try {
        const matrix = element.getScreenCTM(), viewport = element.closest('.preview-stage-viewport');
        const clip = viewport ? clipFor(viewport) : { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
        if (matrix) frame = glyphBatchFrame(particles, width, height, matrix, window.devicePixelRatio, clip, target);
      } catch { frame = undefined; }
      return () => {
        let drawn = false;
        try {
          if (frame) {
            if (target.width !== frame.pixelWidth) target.width = frame.pixelWidth;
            if (target.height !== frame.pixelHeight) target.height = frame.pixelHeight;
            const context = target.getContext('2d');
            if (context && !context.isContextLost()) {
              for (const name of ['x', 'y', 'width', 'height'] as const) {
                const value = String(frame[name]); if (host.getAttribute(name) !== value) host.setAttribute(name, value);
              }
              paintGlyphBatch(context, frame, particles, width, height); drawn = true;
            }
          }
        } catch { drawn = false; }
        if (drawn === vector) setVector(!drawn);
      };
    });
  }, [particles, width, height, vector]);
  return <g ref={group}>
    <foreignObject ref={surface} width={1} height={1} display={vector ? 'none' : undefined}>
      <canvas ref={canvas} width={1} height={1} data-glyph-batch={vector ? undefined : '2d'} data-glyph-count={vector ? undefined : particles.length} style={{ display: 'block', width: '100%', height: '100%' }} />
    </foreignObject>
    {vector && fallback}
  </g>;
}
