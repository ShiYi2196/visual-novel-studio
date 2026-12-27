import { resolveUiHierarchy } from '../core/ui-hierarchy';
import { emissionMeshPoints } from '../core/emission-mesh';
import { cloneElement, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { effectiveUiComponents, type Project, type VariableValue } from '../core/model';
import { uiPageTheme } from '../core/ui-page-settings';
import { projectUiControllersForPlayback } from '../core/ui-controller-project';
import { uiPropertyControlSnapshot } from '../core/ui-property-control-snapshot';
import { matches } from '../core/preview-route';
import { uiFontFamily } from './UiAppearance';
import { chapterFrame, chapterGlyphPoints, chapterGradientNoise, chapterParticle, chapterParticleCount, chapterParticleFrame, chapterPresentation, chapterSource, chapterTitleRect, type ChapterContent } from '../core/chapter';
import { renderUiComponentRows, UiComponentContent, uiComponentPreviewStyle } from './UiComponentVisual';
import type { AssetUrl } from './StageEditor';
import { ChapterRipple } from './ChapterRipple';
import { chapterTitleMask } from './chapter-title-mask';

type Presentation = ReturnType<typeof chapterPresentation>;
type PreviewChapterContent = ChapterContent & { wait?: boolean };

export function ChapterBackdrop({ presentation, assetUrl, seconds = 0, playing = false, overlay = false }: { presentation: Presentation; assetUrl: AssetUrl; animate?: boolean; seconds?: number; playing?: boolean; overlay?: boolean }) {
  const background = assetUrl(presentation.backgroundId);
  return <div className="chapter-backdrop" style={overlay ? { background: 'transparent' } : undefined}>
    {background && <div data-chapter-background-offset style={{ position: 'absolute', inset: 0, transform: `translate(${presentation.backgroundOffsetX * 100}%, ${presentation.backgroundOffsetY * 100}%)` }}>{presentation.effect === 'ink' && presentation.ripple ? <ChapterRipple source={background} seconds={seconds} playing={playing} strength={presentation.rippleStrength} speed={presentation.rippleSpeed} /> : <img className="chapter-backdrop-scene" src={background} alt="章节背景" />}</div>}
    {presentation.effect === 'ink' && presentation.overlayId && <img className="chapter-backdrop-card" src={assetUrl(presentation.overlayId)} alt="" style={presentation.maskId ? { maskImage: `url("${assetUrl(presentation.maskId)}")`, maskSize: '100% 100%' } : undefined} />}
    {overlay && <div style={{ position: 'absolute', inset: 0, background: background ? '#090f2054' : '#0a1120ce' }} />}
  </div>;
}

export function ChapterPreview({ project: authoredProject, node, assetUrl, scale, onComplete, playing = true, elapsed, values }: {
  project: Project; node?: PreviewChapterContent; assetUrl: AssetUrl; scale: number; onComplete?: () => void; playing?: boolean; elapsed?: number; values?: Record<string, VariableValue>;
}) {
  const project = useMemo(() => projectUiControllersForPlayback(authoredProject), [authoredProject]);
  const overlay = node?.wait === false;
  const presentation = useMemo(() => {
    const base = chapterPresentation(project, node);
    return node?.wait === false ? { ...base, backgroundId: node.backgroundId, effect: node.effect ?? 'none' } : base;
  }, [project, node]);
  const theme = useMemo(() => uiPageTheme(project, 'ui:chapterTitle'), [project]), rect = useMemo(() => chapterTitleRect(project), [project]);
  const maskId = useId().replaceAll(':', '');
  const [clock, setClock] = useState(0);
  const [glyph, setGlyph] = useState<{ points: [number, number][]; width: number; height: number }>();
  const mesh = project.assets.find(asset => asset.id === presentation.titleImageId)?.emissionMesh;
  const titleSource = assetUrl(presentation.titleImageId), title = node?.title ?? '第一章';
  const needsParticles = !overlay && presentation.effect === 'ink' && presentation.particles;
  useEffect(() => {
    if (!needsParticles) { setGlyph(undefined); return; }
    let active = true;
    const read = (source: HTMLImageElement | undefined) => {
      if (!active) return;
      if (source && mesh) { setGlyph({ points: emissionMeshPoints(mesh), width: source.naturalWidth, height: source.naturalHeight }); return; }
      const canvas = document.createElement('canvas');
      canvas.width = source?.naturalWidth ?? 800; canvas.height = source?.naturalHeight ?? 100;
      const context = canvas.getContext('2d'); if (!context) return;
      if (source) context.drawImage(source, 0, 0);
      else { context.font = '54px serif'; context.fillStyle = '#fff'; context.fillText(title, 0, 70); }
      try { if (active) setGlyph({ points: mesh ? emissionMeshPoints(mesh) : chapterGlyphPoints(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height), width: canvas.width, height: canvas.height }); } catch { if (active) setGlyph(undefined); }
    };
    if (titleSource) { const image = new Image(); image.crossOrigin = 'anonymous'; image.onload = () => read(image); image.onerror = () => { if (active) setGlyph(undefined); }; image.src = titleSource; }
    else read(undefined);
    return () => { active = false; };
  }, [titleSource, title, mesh, needsParticles]);
  useEffect(() => {
    if (!playing || elapsed !== undefined) return;
    const started = performance.now(); let frame = 0;
    const update = () => { const value = (performance.now() - started) / 1000; setClock(value); if (value < presentation.duration) frame = requestAnimationFrame(update); else onComplete?.(); };
    frame = requestAnimationFrame(update); return () => cancelAnimationFrame(frame);
  }, [playing, elapsed, presentation.duration, title, onComplete]);
  const time = elapsed !== undefined ? elapsed / presentation.duration : playing ? clock / presentation.duration : .35;
  const entrance = Math.min(presentation.duration * .45, presentation.effect === 'ink' ? .85 : .4);
  const progress = elapsed === undefined || presentation.effect === 'none' ? 1 : Math.min(1, elapsed / entrance);
  const frame = overlay ? { surface: Math.sin(progress * Math.PI / 2), alpha: 1, shift: 0, strength: 1 } : chapterFrame(time, presentation.effect);
  const letters: CSSProperties = { animation: 'none', opacity: frame.alpha, transform: `translateX(${frame.shift * project.width * scale * .5}px)`, filter: presentation.effect === 'ink' ? `url(#${maskId})` : undefined };
  const origins = useMemo(() => {
    if (!needsParticles || !glyph?.points.length) return [];
    const factor = Math.min(rect.width * project.width / glyph.width, rect.height * project.height / glyph.height);
    const iw = glyph.width * factor / project.width, ih = glyph.height * factor / project.height;
    return Array.from({ length: chapterParticleCount }, (_, index) => {
      const particle = chapterParticle(index), [horizontal, vertical] = glyph.points[(index * 7919) % glyph.points.length];
      const originNoise = [chapterGradientNoise(particle.noiseX, particle.noiseY), chapterGradientNoise(particle.noiseY + 19, particle.noiseX + 31)] as const;
      return { particle, originNoise, x: rect.x + (rect.width - iw) / 2 + horizontal * iw, y: rect.y + (rect.height - ih) / 2 + vertical * ih, size: particle.size * factor * chapterSource.projection.spritePixelsPerUnit * scale };
    });
  }, [needsParticles, glyph, rect, project.width, project.height, scale]);
  const enabled = !theme.disabledPages?.includes('chapterTitle');
  const pageComponents = useMemo(() => enabled ? effectiveUiComponents(project.ui).filter(component => component.page === 'chapterTitle') : [], [project.ui, enabled]);
  const custom = enabled && (theme.pages?.chapterTitle?.layout === 'custom' || pageComponents.some(component => component.kind === 'chapterTitle'));
  const components = useMemo(() => {
    const snapshots = new Map(pageComponents.map(component => [component.id, uiPropertyControlSnapshot(project, component, values)]));
    const variables = values ?? Object.fromEntries(project.variables.map(variable => [variable.id, variable.initial]));
    return resolveUiHierarchy([...snapshots.values()].map(snapshot => snapshot.component), { viewport: project,
      visible: component => (snapshots.get(component.id)?.values.visible ?? (!component.visibleWhen || matches(component.visibleWhen, variables))) !== false,
    }).filter(row => row.visible).map(row => ({
      ...row, style: uiComponentPreviewStyle(project, row.component, scale, 'idle', row.component, row.geometry),
      content: <UiComponentContent project={project} component={row.component} assetUrl={assetUrl} scale={scale} bindings={{ chapterTitle: title, chapterSubtitle: node?.subtitle, chapterTitleImageId: presentation.titleImageId }} />,
    }));
  }, [pageComponents, project, values, scale, assetUrl, title, node?.subtitle, presentation.titleImageId]);
  const pixelsPerUnit = project.height / (chapterSource.projection.cameraOrthographicSize * 2);
  return <div className={`chapter-preview effect-${presentation.effect} ${playing || elapsed !== undefined ? 'is-playing' : 'is-static'}`} data-elapsed={elapsed ?? clock} aria-label="章节进场预览">
    {presentation.effect === 'ink' && <svg width="0" height="0" aria-hidden="true" style={{ position: 'absolute' }}><defs><filter id={maskId} filterUnits="objectBoundingBox" primitiveUnits="objectBoundingBox" x="0" y="0" width="1" height="1" colorInterpolationFilters="sRGB">
      <feImage href={chapterTitleMask()} x="0" y="0" width="1" height="1" preserveAspectRatio="none" result="noise" />
      <feComponentTransfer in="noise" result="mask"><feFuncA type="linear" slope="1" intercept={frame.strength} /></feComponentTransfer>
      <feComposite in="SourceGraphic" in2="mask" operator="in" />
    </filter></defs></svg>}
    <div className="chapter-preview-presence" style={{ animation: 'none', opacity: frame.surface, background: overlay ? 'transparent' : '#000' }}>
      <ChapterBackdrop presentation={presentation} assetUrl={assetUrl} playing={playing} seconds={time * chapterSource.timing.duration} overlay={overlay} />
      {!custom && <div className="chapter-preview-default chapter-preview-letters" style={{ gap: 12 * scale, fontSize: Math.min(56, Math.max(28, theme.fontSize + 12)) * scale, color: theme.accent, fontFamily: uiFontFamily(theme.fontAssetId), ...letters }}>
        {presentation.titleImageId ? <img src={titleSource} alt={title} style={{ maxWidth: '100%', height: project.height * scale * .16, objectFit: 'contain' }} /> : <><span>{title}</span>{node?.subtitle && <span style={{ fontSize: Math.min(24, theme.fontSize) * scale, color: theme.textColor }}>{node.subtitle}</span>}</>}
      </div>}
      {renderUiComponentRows(components, { project, assetUrl, scale }, ({ component, style, content }, deferBadge) => <div key={component.id} className={`ui-component ${component.kind}`} style={style}>
        <div className={component.kind === 'chapterTitle' ? 'chapter-preview-letters' : undefined} style={{ width: '100%', height: '100%', ...(component.kind === 'chapterTitle' ? letters : {}) }}>
          {deferBadge ? cloneElement(content, { deferBadge }) : content}
        </div>
      </div>)}
      {origins.map(({ particle, originNoise, x, y, size }, index) => {
        const motion = chapterParticleFrame(particle, time, originNoise); if (!motion.alpha) return null;
        return <i key={index} className="chapter-preview-particle" data-origin-x={x} data-origin-y={y} data-particle-index={index} style={{ animation: 'none', opacity: motion.alpha, left: `${(x + motion.dx * pixelsPerUnit / project.width) * 100}%`, top: `${(y + motion.dy * pixelsPerUnit / project.height) * 100}%`, width: size, height: size, transform: 'translate(-50%, -50%)', background: `radial-gradient(closest-side, ${presentation.particleColor}, ${presentation.particleColor}00)` }} />;
      })}
    </div>
  </div>;
}

export function ChapterStage({ project, node, assetUrl, playing, onComplete, elapsed, values }: { project: Project; node: PreviewChapterContent; assetUrl: AssetUrl; playing: boolean; onComplete?: () => void; elapsed?: number; values?: Record<string, VariableValue> }) {
  const surface = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!surface.current) return;
    const measure = () => setWidth(surface.current?.clientWidth ?? 0);
    const observer = new ResizeObserver(measure); observer.observe(surface.current); measure();
    return () => observer.disconnect();
  }, []);
  return <div className="text-stage chapter-story-stage" ref={surface} style={{ aspectRatio: `${project.width} / ${project.height}` }}><ChapterPreview project={project} node={node} assetUrl={assetUrl} scale={width / project.width} playing={playing} onComplete={onComplete} elapsed={elapsed} values={values} /></div>;
}

export function ChapterStageLayer({ project, chapter, assetUrl, playing = false, values }: { project: Project; chapter: { action: import('../core/model').StageAction & { kind: 'chapter' }; elapsed?: number }; assetUrl: AssetUrl; playing?: boolean; values?: Record<string, VariableValue> }) {
  const layer = chapter.action.wait === false ? 130 : chapter.action.layer ?? 80;
  return <div data-stage-chapter-layer={layer} style={{ position: 'absolute', inset: 0, zIndex: layer, pointerEvents: 'none' }}>
    <ChapterStage project={project} node={chapter.action} assetUrl={assetUrl} playing={playing && chapter.elapsed !== undefined} elapsed={chapter.elapsed} values={values} />
  </div>;
}
