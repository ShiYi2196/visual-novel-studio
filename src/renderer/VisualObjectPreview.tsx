import { uiFontFamily } from './UiAppearance';
import { uiTextShadow, textClipCss } from '../core/ui-text-effects';
import { isStaticVisualLeaf, visualPhasePose } from '../core/visual-transitions';
import { createContext, memo, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { chapterTitleMask } from './chapter-title-mask';
import { ChapterRipple } from './ChapterRipple';
import type { Project, TextMotion, VisualObject } from '../core/model';
import { textExitPlan, textRevealPlan } from '../core/text-presentation';
import { playerTextSpeed, StyledText } from './StyledText';
import { videoFadeGain, videoPlaybackState, visualCurve, visualDissolve, visualParticles, visualPose } from '../core/visual-object';
import { particleEmissionRect } from '../core/particle-authoring';
import { particleRegionBounds } from '../core/particle-region-drag';
import type { AssetUrl } from './StageEditor';
import { GlyphParticlesPreview } from './GlyphParticlesPreview';
import { ParticleEmissionGuide, useParticleRegionDrag, type ParticleRegionEditing } from './ParticleEmissionGuide';
import { useTimedGif } from './useTimedGif';
import { useStoryCanvasDraft } from './useStoryCanvasDraft';

export interface VisualEditing {
  canSelect?: (rootId: string, instanceId: string) => boolean;
  open?: (rootId: string, instanceId: string) => void;
  selected: (rootId: string, instanceId: string) => boolean;
  select: (rootId: string, instanceId: string) => void;
  move: (rootId: string, instanceId: string, patch: { x: number; y: number }) => void;
  transform?: (rootId: string, instanceId: string, patch: { x?: number; y?: number; scale?: number; scaleX?: number; scaleY?: number; rotation?: number }) => void;
  visible?: (rootId: string, instanceId: string) => boolean;
  isolate?: boolean;
  backgroundVisible?: boolean;
  actorVisible?: (characterId: string, instanceId?: string) => boolean;
  audioEnabled?: (key: string, assetId?: string) => boolean;
  particleRegion?: ParticleRegionEditing;
}
const VisualGuideContext = createContext<{ visual: SVGGElement | null; particle: SVGGElement | null } | null>(null);
/** Keep editing guides above every visual layer and outside content masks and fades. */
export function VisualEditingSurface({ children }: { children: ReactNode }) {
  const [visual, setVisual] = useState<SVGGElement | null>(null), [particle, setParticle] = useState<SVGGElement | null>(null);
  const layers = useMemo(() => ({ visual, particle }), [visual, particle]);
  return <VisualGuideContext.Provider value={layers}>{children}<svg className="visual-editing-surface" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', overflow: 'visible', pointerEvents: 'none', zIndex: 10000 }}><g ref={setVisual} /><g ref={setParticle} /></svg></VisualGuideContext.Provider>;
}
type VisualPreviewProps = { object: VisualObject; elapsed: number; project: Project; assetUrl: AssetUrl; editing?: VisualEditing; playing?: boolean; rootId?: string; skipEnter?: boolean; mediaAdvance?: number; timedImage?: boolean; interactionOnly?: boolean };
export function VisualObjectPreview({ frame, ...props }: VisualPreviewProps & { frame?: import('../core/preview-visuals').PreviewVisual }) {
  const blend = frame?.blend;
  const { object, editing, interactionOnly, playing, rootId = object.instanceId } = props;
  const timedImage = useMemo(() => !interactionOnly && object.content === 'image' && /\.gif$/i.test(props.project.assets.find(asset => asset.id === object.assetId)?.path ?? ''), [interactionOnly, object.content, object.assetId, props.project.assets]);
  // Godot 只传画面。保留正在发声的视频、可编辑的命中框，以及承载它们的组。
  const renderVideo = object.content === 'video' && (!interactionOnly || !!playing && !object.muted && object.volume !== 0);
  const needsLayer = !interactionOnly || renderVideo || object.content === 'group' && (!!editing || playing)
    || editing && (editing.selected(rootId, object.instanceId) || (editing.canSelect?.(rootId, object.instanceId) ?? true));
  if (!needsLayer && (!blend || !playing)) return null;
  const elapsed = playing && !timedImage && isStaticVisualLeaf(object) ? 0 : props.elapsed;
  const layer = needsLayer && <BaseVisualObjectPreview {...props} renderVideo={renderVideo} timedImage={timedImage} elapsed={elapsed} skipEnter={blend ? true : frame?.skipEnter ?? props.skipEnter} />;
  if (!blend) return layer;
  const progress = Math.min(1, blend.elapsed / blend.rule.duration), split = blend.rule.mode === 'fade' && !blend.exiting;
  const incoming = split ? Math.max(0, progress * 2 - 1) : progress, outgoing = split ? Math.max(0, 1 - progress * 2) : 1 - progress;
  const position = { position: 'absolute' as const, inset: 0, pointerEvents: 'none' as const };
  return <div data-visual-transition={props.object.instanceId} style={{ ...position, isolation: 'isolate', zIndex: props.object.layer }}>
    <div style={{ ...position, opacity: outgoing, mixBlendMode: blend.rule.mode === 'dissolve' ? 'plus-lighter' : undefined, transform: blend.rule.mode === 'move' ? `translateX(${progress * 15}%)` : undefined }}><VisualObjectPreview {...props} object={blend.previous.object} elapsed={blend.previous.elapsed} mediaAdvance={(props.mediaAdvance ?? 0) + blend.elapsed} frame={blend.previous} editing={undefined} /></div>
    {!blend.exiting && layer && <div style={{ ...position, opacity: incoming, mixBlendMode: blend.rule.mode === 'dissolve' ? 'plus-lighter' : undefined, transform: blend.rule.mode === 'move' ? `translateX(${(progress - 1) * 15}%)` : undefined }}>{layer}</div>}
  </div>;
}
/** A timeline text clip's words on the same animator as dialogue, clocked by the clip. */
function ClipText({ motion, text, elapsed, clipEnd, playerCps }: { motion: TextMotion; text: string; elapsed: number; clipEnd?: number; playerCps: number }) {
  const plan = useMemo(() => textRevealPlan(motion, text, playerCps), [motion, text, playerCps]);
  const leaving = useMemo(() => textExitPlan(motion, text), [motion, text]);
  const exitAt = leaving && clipEnd !== undefined ? clipEnd - leaving.total : undefined;
  return <StyledText style={motion} text={text} plan={plan} scale={1} clipElapsed={elapsed} exit={exitAt !== undefined && elapsed >= exitAt ? elapsed - exitAt : undefined} />;
}

const BaseVisualObjectPreview = memo(function BaseVisualObjectPreview({ object, elapsed, project, assetUrl, editing, playing = false, rootId = object.instanceId, skipEnter = false, mediaAdvance = 0, timedImage = false, interactionOnly = false, renderVideo }: VisualPreviewProps & { renderVideo: boolean }) {
  const sampledPose = visualPose(object, elapsed);
  const visible = editing?.visible?.(rootId, object.instanceId) !== false;
  const selected = editing?.selected(rootId, object.instanceId);
  const showEmissionGuide = selected && !playing && object.content === 'particles' && (object.glyphParticles || object.particles);
  const capability = editing?.particleRegion;
  const regionEditing = visible && showEmissionGuide && capability?.rootId === rootId && capability.instanceId === object.instanceId ? capability : undefined;
  const width = object.width * project.width, height = object.height * project.height;
  const region = particleEmissionRect(object);
  const regionAnchor = useRef<SVGGElement>(null);
  const { draft, bind } = useParticleRegionDrag({ anchor: regionAnchor, region, width, height, elapsed, editing: regionEditing });
  const regionDraft = regionEditing ? draft : undefined;
  const previewRegion = regionDraft ? { ...region, ...regionDraft } : region;
  const liveResize = object.glyphParticles?.source !== 'text' && (previewRegion.width !== region.width || previewRegion.height !== region.height);
  const particleObject = !liveResize ? object : object.glyphParticles ? { ...object, glyphParticles: { ...object.glyphParticles, rect: previewRegion } } : object.particles ? { ...object, particles: { ...object.particles, rect: previewRegion } } : object;
  const particleShift = regionDraft && !liveResize ? `translate(${(previewRegion.x - region.x + (previewRegion.width - region.width) / 2) * width} ${(previewRegion.y - region.y + (previewRegion.height - region.height) / 2) * height})` : undefined;
  const [point, setPoint] = useState<Partial<typeof sampledPose>>();
  const drag = useRef<{ inverse: DOMMatrix; start: DOMPoint; pose: typeof sampledPose; mode: 'move' | 'scale' | 'rotate'; next: Partial<typeof sampledPose>; element: SVGElement; pointerId: number } | undefined>(undefined);
  const videoRef = useRef<HTMLVideoElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const guideLayers = useContext(VisualGuideContext);
  const guideSurface = guideLayers?.visual?.ownerSVGElement;
  const [guideMatrix, setGuideMatrix] = useState('');
  const [handleUnit, setHandleUnit] = useState(1);
  const cancel = () => {
    const current = drag.current; drag.current = undefined; setPoint(undefined);
    if (current?.element.hasPointerCapture(current.pointerId)) current.element.releasePointerCapture(current.pointerId);
  };
  useEffect(() => { if (drag.current) cancel(); }, [object, elapsed, !!editing, !!regionEditing]);
  useEffect(() => () => { const current = drag.current; if (current?.element.hasPointerCapture(current.pointerId)) current.element.releasePointerCapture(current.pointerId); }, []);
  useEffect(() => { const video = videoRef.current; return () => video?.pause(); }, [renderVideo, object.assetId, visible]);
  useEffect(() => { window.addEventListener('blur', cancel); return () => window.removeEventListener('blur', cancel); }, []);
  useEffect(() => {
    const video = videoRef.current;
    if (!renderVideo || !video) return;
    const sync = () => {
      const { position: target, active } = videoPlaybackState(object, elapsed + mediaAdvance, video.duration);
      if (video.readyState >= 1 && Number.isFinite(target) && Math.abs(video.currentTime - target) > .04) video.currentTime = target;
      video.style.visibility = active ? 'visible' : 'hidden';
      video.muted = object.muted ?? false;
      video.volume = Math.max(0, Math.min(1, (object.volume ?? 1) * videoFadeGain(object, elapsed)));
      if (editing?.visible?.(rootId, object.instanceId) === false) { video.pause(); return; }
      if (playing && active && !(editing?.canSelect?.(rootId, object.instanceId) ?? !!editing)) {
        if (video.paused) void video.play().catch(() => undefined);
      } else video.pause();
    };
    sync();
    video.addEventListener('loadedmetadata', sync);
    return () => video.removeEventListener('loadedmetadata', sync);
  }, [renderVideo, visible, object.content, object.assetId, object.mediaOffset, object.muted, object.volume, object.duration, object.persistent, object.loop, object.fadeIn, object.fadeOut, elapsed, mediaAdvance, editing, playing]);
  const phase = visualPhasePose(object, elapsed, skipEnter);
  const posePoint = regionEditing ? undefined : point;
  const pose = { ...sampledPose, ...posePoint, x: (posePoint?.x ?? sampledPose.x) + phase.x, opacity: sampledPose.opacity * phase.opacity };
  useStoryCanvasDraft(regionDraft ? { kind: 'emission', rootId, instanceId: object.instanceId, ...previewRegion }
    : posePoint ? { kind: 'visual', rootId, instanceId: object.instanceId, x: pose.x, y: pose.y, rotation: pose.rotation,
      scaleX: pose.scale * (pose.scaleX ?? 1), scaleY: pose.scale * (pose.scaleY ?? 1) } : undefined);
  useLayoutEffect(() => {
    if (!selected) return;
    const measure = () => {
      const matrix = svgRef.current?.getScreenCTM();
      if (matrix) { const unit = 1 / Math.max(.001, Math.hypot(matrix.a, matrix.b) * Math.abs(pose.scale)); setHandleUnit(before => Math.abs(before - unit) < .001 ? before : unit); }
      const surfaceMatrix = guideSurface?.getScreenCTM();
      if (matrix && surfaceMatrix && Math.abs(surfaceMatrix.a * surfaceMatrix.d - surfaceMatrix.b * surfaceMatrix.c) > 1e-12) {
        const relative = surfaceMatrix.inverse().multiply(matrix);
        const value = `matrix(${relative.a} ${relative.b} ${relative.c} ${relative.d} ${relative.e} ${relative.f})`;
        setGuideMatrix(before => before === value ? before : value);
      }
    };
    measure();
    const observer = new ResizeObserver(measure); if (svgRef.current) observer.observe(svgRef.current); if (guideSurface) observer.observe(guideSurface);
    return () => observer.disconnect();
  });
  const id = useId().replaceAll(':', '');
  const hasDissolve = !interactionOnly && !!(object.dissolve || object.curves?.dissolveStrength);
  const dissolve = hasDissolve ? visualDissolve(object, elapsed) : undefined;
  const boundedInk = playing && (object.content === 'image' || object.content === 'text');
  const drawInkFilter = dissolve !== undefined && (!boundedInk || dissolve > -1 && dissolve < 1);
  const hasRipple = !interactionOnly && !!(object.ripple || object.curves?.rippleStrength || object.curves?.rippleSpeed);
  const needsMedia = renderVideo || !interactionOnly && object.content === 'image';
  const mediaSource = useMemo(() => needsMedia ? assetUrl(object.assetId) : undefined, [needsMedia, object.assetId, assetUrl]);
  const imageAlignment = object.imageAlign === 'top' ? 'xMidYMin' : object.imageAlign === 'bottom' ? 'xMidYMax' : 'xMidYMid';
  const fontId = object.fontAssetId ?? project.ui.fontAssetId;
  const usesFont = !interactionOnly && (object.content === 'text' || object.glyphParticles?.source === 'text');
  const fontSource = useMemo(() => usesFont && fontId ? assetUrl(fontId) : undefined, [usesFont, fontId, assetUrl]);
  const fontFamily = fontId ? `vns_${fontId}` : undefined;
  const childProject = useMemo(() => object.content === 'group' ? { ...project, width: object.width * project.width, height: object.height * project.height } : project, [project, object.content, object.width, object.height]);
  const particles = useMemo(() => {
    if (interactionOnly || particleObject.content !== 'particles') return;
    const glyph = particleObject.glyphParticles;
    if (glyph) return <GlyphParticlesPreview playing={playing && !hasDissolve && !particleObject.maskAssetId} fontSource={fontSource} mesh={project.assets.find(asset => asset.id === glyph.assetId)?.emissionMesh} object={particleObject} elapsed={elapsed} width={width} height={height} source={assetUrl(glyph.assetId)} />;
    return visualParticles(particleObject, elapsed).map((particle, index) => <rect key={index} x={(particle.x - .5) * width - particle.size / 2} y={(particle.y - .5) * height - particle.size / 2} width={particle.size} height={particle.size} fill={particle.color} opacity={particle.opacity} />);
  }, [interactionOnly, particleObject, elapsed, width, height, playing, hasDissolve, fontSource, project.assets, assetUrl]);
  const begin = (event: PointerEvent<SVGElement>, mode: 'move' | 'scale' | 'rotate') => {
    if (event.button !== 0 || !editing) return;
    const matrix = svgRef.current?.getScreenCTM(); if (!matrix || Math.abs(matrix.a * matrix.d - matrix.b * matrix.c) < 1e-12) return;
    event.preventDefault(); event.stopPropagation(); editing.select(rootId, object.instanceId);
    event.currentTarget.focus({ preventScroll: true });
    const inverse = matrix.inverse(); event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { inverse, start: new DOMPoint(event.clientX, event.clientY).matrixTransform(inverse), pose: sampledPose, next: {}, mode, element: event.currentTarget, pointerId: event.pointerId };
  };
  const move = (event: PointerEvent<SVGElement>) => {
    const current = drag.current; if (!current) return;
    const local = new DOMPoint(event.clientX, event.clientY).matrixTransform(current.inverse), initial = current.pose;
    const cx = initial.x * project.width, cy = initial.y * project.height;
    if (current.mode === 'move') current.next = { x: initial.x + (local.x - current.start.x) / project.width, y: initial.y + (local.y - current.start.y) / project.height };
    else if (current.mode === 'scale') {
      const radians = initial.rotation * Math.PI / 180, cosine = Math.cos(radians), sine = Math.sin(radians);
      const startX = (current.start.x - cx) * cosine + (current.start.y - cy) * sine;
      const startY = -(current.start.x - cx) * sine + (current.start.y - cy) * cosine;
      const nextX = (local.x - cx) * cosine + (local.y - cy) * sine;
      const nextY = -(local.x - cx) * sine + (local.y - cy) * cosine;
      const ratio = Math.hypot(local.x - cx, local.y - cy) / Math.max(.01, Math.hypot(current.start.x - cx, current.start.y - cy));
      const nonzero = (value: number) => Math.abs(value) < .01 ? value < 0 ? -.01 : .01 : value;
      current.next = { scaleX: nonzero((initial.scaleX ?? 1) * (event.shiftKey ? ratio : Math.abs(startX) > .01 ? nextX / startX : 1)), scaleY: nonzero((initial.scaleY ?? 1) * (event.shiftKey ? ratio : Math.abs(startY) > .01 ? nextY / startY : 1)) };
    } else {
      let delta = (Math.atan2(local.y - cy, local.x - cx) - Math.atan2(current.start.y - cy, current.start.x - cx)) * 180 / Math.PI;
      if (delta > 180) delta -= 360; if (delta < -180) delta += 360;
      let rotation = initial.rotation + delta; if (event.shiftKey) rotation = Math.round(rotation / 15) * 15;
      current.next = { rotation };
    }
    setPoint(current.next);
  };
  const finish = (event: PointerEvent<SVGElement>) => {
    event.stopPropagation(); move(event); const current = drag.current;
    if (current && Object.entries(current.next).some(([key, value]) => current.pose[key as keyof typeof sampledPose] !== value)) {
      if (editing?.transform) editing.transform(rootId, object.instanceId, current.next);
      else if (current.next.x !== undefined && current.next.y !== undefined) editing?.move(rootId, object.instanceId, { x: current.next.x, y: current.next.y });
    }
    cancel();
  };
  const gestureEvents = { onPointerMove: move, onPointerUp: finish, onPointerCancel: cancel, onLostPointerCapture: cancel, onKeyDown: (event: React.KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel(); } } };
  const canSelect = editing && (editing.canSelect?.(rootId, object.instanceId) ?? true);
  const bounds = { x: -width / 2, y: -height / 2, width, height };
  const selectionRect = canSelect && !regionEditing ? <rect data-visual-handle={object.instanceId} {...bounds} fill="transparent" stroke={selected ? '#67c8ff' : 'none'} strokeWidth={2} vectorEffect="non-scaling-stroke" style={{ pointerEvents: 'all', cursor: 'move', touchAction: 'none' }} role="button" tabIndex={0} aria-label={`选择对象 ${object.name}`} aria-pressed={!!selected}
      onFocus={() => editing.select(rootId, object.instanceId)}
      onClick={event => event.stopPropagation()}
      onDoubleClick={event => { event.stopPropagation(); editing.open?.(rootId, object.instanceId); }}
      onPointerDown={event => begin(event, 'move')} onPointerMove={move} onPointerUp={finish}
      onPointerCancel={cancel} onLostPointerCapture={cancel}
      onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel(); return; }
        const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
        if (!delta) return; event.preventDefault(); event.stopPropagation();
        const step = event.shiftKey ? .05 : .01;
        editing.move(rootId, object.instanceId, { x: sampledPose.x + delta[0] * step, y: sampledPose.y + delta[1] * step });
      }} /> : selected && <rect {...bounds} fill="none" stroke="#67c8ff" strokeWidth={2} vectorEffect="non-scaling-stroke" pointerEvents="none" aria-hidden="true" />;
  const poseTransform = `translate(${pose.x * project.width},${pose.y * project.height}) rotate(${pose.rotation}) scale(${pose.scale * (pose.scaleX ?? 1)},${pose.scale * (pose.scaleY ?? 1)})`;
  const emissionGuide = showEmissionGuide && <ParticleEmissionGuide instanceId={object.instanceId} bounds={particleRegionBounds(previewRegion, width, height)} basis={guideMatrix + poseTransform} editing={regionEditing} bind={bind} />;
  const transformHandles = selected && canSelect && !regionEditing && editing.transform && <g className="visual-transform-handles" fill="#ffffff" stroke="#67c8ff" strokeWidth={2}>
      {([-1, 1] as const).flatMap(x => ([-1, 1] as const).map(y => <circle key={x + '/' + y} data-visual-scale={object.instanceId} cx={x * object.width * project.width / 2} cy={y * object.height * project.height / 2} r={7 * handleUnit} vectorEffect="non-scaling-stroke" role="button" tabIndex={0} aria-label={'缩放对象 ' + object.name} style={{ pointerEvents: 'all', cursor: 'nwse-resize', touchAction: 'none' }} onPointerDown={event => begin(event, 'scale')} {...gestureEvents} />))}
      <line x1={0} x2={0} y1={-object.height * project.height / 2} y2={-object.height * project.height / 2 - 28 * handleUnit} vectorEffect="non-scaling-stroke" />
      <circle data-visual-rotate={object.instanceId} cx={0} cy={-object.height * project.height / 2 - 28 * handleUnit} r={7 * handleUnit} vectorEffect="non-scaling-stroke" role="button" tabIndex={0} aria-label={'旋转对象 ' + object.name} style={{ pointerEvents: 'all', cursor: 'grab', touchAction: 'none' }} onPointerDown={event => begin(event, 'rotate')} {...gestureEvents} />
    </g>;
  const portalGuides = selected && guideMatrix ? guideLayers?.visual : null;
  const portalEmission = regionEditing && portalGuides ? guideLayers?.particle : null;
  if (!visible) return null;
  return <><svg ref={svgRef} data-visual-instance={object.instanceId} viewBox={`0 0 ${project.width} ${project.height}`} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', zIndex: object.layer, pointerEvents: 'none', overflow: 'visible' }}>
    {!interactionOnly && (hasDissolve || object.maskAssetId) && <defs>{hasDissolve && <filter id={id + '_dissolve'} x="0" y="0" width="1" height="1" filterUnits="objectBoundingBox" primitiveUnits="objectBoundingBox" colorInterpolationFilters="sRGB"><feImage href={chapterTitleMask()} width="1" height="1" preserveAspectRatio="none" result="noise" /><feComponentTransfer in="noise" result="mask"><feFuncA type="linear" slope="1" intercept={dissolve} /></feComponentTransfer><feComposite in="SourceGraphic" in2="mask" operator="in" /></filter>}{object.maskAssetId && <mask id={id + '_mask'} maskContentUnits="objectBoundingBox" style={{ maskType: 'alpha' }}><image href={assetUrl(object.maskAssetId)} width="1" height="1" preserveAspectRatio="none" /></mask>}</defs>}
    <g ref={regionEditing ? regionAnchor : undefined} transform={poseTransform}>
    {!portalGuides && selectionRect}
    <g style={interactionOnly && object.content === 'video' ? { opacity: 0 } : undefined} opacity={boundedInk && dissolve !== undefined && dissolve <= -1 ? 0 : pose.opacity * (object.content === 'video' ? videoFadeGain(object, elapsed) : 1)} filter={!interactionOnly && drawInkFilter ? `url(#${id}_dissolve)` : undefined} mask={!interactionOnly && object.maskAssetId ? `url(#${id}_mask)` : undefined}>
      {!interactionOnly && object.content === 'solid' && <rect x={-object.width * project.width / 2} y={-object.height * project.height / 2} width={object.width * project.width} height={object.height * project.height} fill={object.color} />}
      {object.content === 'group' && <foreignObject x={-object.width * project.width / 2} y={-object.height * project.height / 2} width={object.width * project.width} height={object.height * project.height}>
        <div style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden', isolation: 'isolate' }}>{(object.children ?? []).filter(child => elapsed >= (child.startAt ?? 0) && (child.persistent || elapsed < (child.startAt ?? 0) + child.duration)).map(child => <VisualObjectPreview key={child.instanceId} object={child} elapsed={elapsed - (child.startAt ?? 0)} project={childProject} assetUrl={assetUrl} editing={editing} playing={playing} rootId={rootId} interactionOnly={interactionOnly} />)}</div>
      </foreignObject>}
      {!interactionOnly && timedImage && <TimedImage key={mediaSource} source={mediaSource} elapsed={elapsed} playing={playing} ripple={hasRipple} object={object} bounds={bounds} />}
      {!interactionOnly && object.content === 'image' && !timedImage && !hasRipple && <image href={mediaSource} {...bounds} preserveAspectRatio={object.imageFit === 'contain' ? imageAlignment + ' meet' : object.imageFit === 'cover' ? imageAlignment + ' slice' : 'none'} style={{ overflow: 'hidden' }} />}
      {!interactionOnly && object.content === 'image' && !timedImage && hasRipple && <foreignObject {...bounds}><ChapterRipple source={mediaSource ?? ''} seconds={elapsed} playing={playing} strength={visualCurve(object, 'rippleStrength', elapsed, object.ripple?.strength ?? .01)} speed={visualCurve(object, 'rippleSpeed', elapsed, object.ripple?.speed ?? 1)} fit={object.imageFit ?? 'stretch'} fitBeforeRipple alignY={object.imageAlign === 'top' ? 0 : object.imageAlign === 'bottom' ? 1 : .5} /></foreignObject>}
      {renderVideo && <foreignObject x={-object.width * project.width / 2} y={-object.height * project.height / 2} width={object.width * project.width} height={object.height * project.height} style={{ overflow: 'hidden' }}><video ref={videoRef} loop={object.loop ?? false} src={mediaSource} preload="auto" playsInline controls={false} style={{ width: '100%', height: '100%', objectFit: object.imageFit === 'contain' ? 'contain' : object.imageFit === 'cover' ? 'cover' : 'fill', pointerEvents: 'none' }} /></foreignObject>}
      {!interactionOnly && object.content === 'text' && <foreignObject x={-object.width * project.width / 2} y={-object.height * project.height / 2} width={object.width * project.width} height={object.height * project.height}>
        {fontSource && <style>{`@font-face { font-family: ${JSON.stringify(fontFamily)}; src: url(${JSON.stringify(fontSource)}); }`}</style>}
        <div data-visual-text style={{ width: '100%', height: '100%', display: 'flex', alignItems: object.textVerticalAlign === 'top' ? 'flex-start' : object.textVerticalAlign === 'bottom' ? 'flex-end' : 'center', justifyContent: object.textAlign === 'left' ? 'flex-start' : object.textAlign === 'right' ? 'flex-end' : 'center', overflow: 'hidden', color: object.color, textShadow: uiTextShadow({ style: object.textEffects }, 1), clipPath: textClipCss(object.textClip), fontSize: object.fontSize, fontFamily: uiFontFamily(fontId), fontStyle: object.textItalic ? 'italic' : 'normal', fontSynthesis: 'style', lineHeight: 'normal', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', textAlign: object.textAlign ?? 'center' }}><span>{object.textMotion ? <ClipText motion={object.textMotion} text={object.text} elapsed={elapsed} clipEnd={object.persistent ? undefined : object.duration} playerCps={playerTextSpeed(project)} /> : object.text}</span></div>
      </foreignObject>}
      {particles && <g transform={particleShift}>{particles}</g>}
    </g>
    {!portalGuides && <>{emissionGuide}{transformHandles}</>}</g>
  </svg>{portalGuides && createPortal(<g transform={guideMatrix}><g transform={poseTransform}>{selectionRect}{!portalEmission && emissionGuide}{transformHandles}</g></g>, portalGuides)}
    {portalEmission && createPortal(<g transform={guideMatrix}><g transform={poseTransform}>{emissionGuide}</g></g>, portalEmission)}</>;
});

function TimedImage({ object, source, elapsed, playing, ripple, bounds }: { object: VisualObject; source?: string; elapsed: number; playing: boolean; ripple: boolean; bounds: { x: number; y: number; width: number; height: number } }) {
  const gif = useTimedGif(source, elapsed, ripple, playing), align = object.imageAlign === 'top' ? 0 : object.imageAlign === 'bottom' ? 1 : .5;
  if (gif.error) return <text textAnchor="middle" fill="#fff" role="alert">{gif.error}</text>;
  return <foreignObject {...bounds} data-gif-frame={gif.frame?.index}>
    {ripple ? gif.frame?.url && <ChapterRipple source={gif.frame.url} seconds={elapsed} playing={playing} strength={visualCurve(object, 'rippleStrength', elapsed, object.ripple?.strength ?? .01)} speed={visualCurve(object, 'rippleSpeed', elapsed, object.ripple?.speed ?? 1)} fit={object.imageFit ?? 'stretch'} fitBeforeRipple alignY={align} /> : <canvas ref={gif.canvas} style={{ display: 'block', width: '100%', height: '100%', objectFit: object.imageFit === 'contain' || object.imageFit === 'cover' ? object.imageFit : 'fill', objectPosition: `50% ${align * 100}%` }} />}
  </foreignObject>;
}
