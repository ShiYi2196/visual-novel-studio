import { memo, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { useUiDesignerMotionSlots } from './UiDesignerMotionSlots';
import type { Project, UiAnimationClip, UiComponent } from '../core/model';
import { uiAnimationProperties, type UiAnimationProperty } from '../core/ui-animation';
import { uiAnimationInitial } from '../core/ui-animation-clips';
import { prepareUiMotionSampler } from '../core/ui-animation-timeline';
import { prepareUiPageMotion, type UiMotionPose, type UiMotionPoseOverride } from '../core/ui-animation-page-sampler';
import type { UiHierarchyRow } from '../core/ui-hierarchy';
import { uiLayoutValues } from '../core/ui-layout';
import { motionDragPose, motionHandleProperties, motionViewportPoint, type UiMotionDrag, type UiMotionHandle } from '../core/ui-motion-gizmo';
import { uiPropertyApplies } from '../core/ui-properties';
import { isUiStageDisplayActive } from '../core/ui-stage-display';
import { previewUiMotionKeys, type UiMotionCanvasPoseHandle } from '../core/ui-motion-drag-preview';
import type { TimelinePreviewClock } from '../core/timeline-preview-clock';
import { useTimelineValue } from './TimelineClock';
import { releaseTimelinePointer, useTimelineGestureCancellation, type TimelinePointerCapture } from './useTimelineGestureCancellation';
import { renderUiComponentRows, uiComponentHitStyle, uiComponentPreviewStyle } from './UiComponentVisual';
import { useGodotCanvas } from './useGodotCanvas';
import { UiMotionComponentContent, prepareUiMotionPageContent, type UiMotionContentBindings } from './UiMotionComponentContent';
import { UiMotionGizmo } from './UiMotionGizmo';
import { useUiMotionDragPreview, useUiMotionDragSession } from './UiMotionDragPreview';
import { uiFontFamily } from './UiAppearance';
import { componentName } from './UiNames';
import type { AssetUrl } from './StageEditor';
import './ui-motion-canvas.css';

interface MotionEditing {
  enabled: boolean; pose?: Readonly<UiMotionPose>; properties?: readonly UiAnimationProperty[];
  onPose(id: string, values: UiMotionPose, time: number): void; onPause(): void;
}
type Drag = UiMotionDrag & TimelinePointerCapture & { id: string; time: number; clientX: number; clientY: number; feedback?: UiMotionCanvasPoseHandle };
const noRectChanges = [] as const;
const HitRow = memo(function HitRow({ project, row: { component, geometry }, scale }: { project: Project; row: UiHierarchyRow; scale: number }) {
  return <div className="ui-motion-hit" data-animation-preview={component.id} style={uiComponentHitStyle(project, component, scale, geometry)} title={componentName(component)}>
    {component.stageDisplay && !isUiStageDisplayActive(component) && <div className="ui-stage-display-guide" data-connected="false"><span>演出显示 · 未连接</span></div>}
  </div>;
});
const PaintRow = memo(function PaintRow({ project, row: { component, geometry, state }, scale, assetUrl, bindings, behindMenu, selectedTooltip, deferBadge }: { project: Project; row: UiHierarchyRow; scale: number; assetUrl: AssetUrl; bindings: UiMotionContentBindings; behindMenu?: boolean; selectedTooltip: boolean; deferBadge: boolean }) {
  const style = uiComponentPreviewStyle(project, component, scale, state, component, geometry, project.ui);
  const contentBindings = useMemo(() => selectedTooltip && bindings.tooltip === undefined ? { ...bindings, tooltip: '按钮悬停提示' } : bindings, [bindings, selectedTooltip]);
  return <div className={`ui-component ${component.kind} ui-animation-component ui-logic-component kind-${component.kind}`} data-animation-preview={component.id} style={behindMenu ? { ...style, zIndex: -1 } : style} title={componentName(component)}>
    <div inert className="ui-motion-content"><UiMotionComponentContent project={project} component={component} geometry={geometry} assetUrl={assetUrl} scale={scale} state={state} deferBadge={deferBadge} bindings={contentBindings} theme={project.ui}/></div>
  </div>;
});

export function UiMotionPageCanvas({ project, components, clip, clock, assetUrl, bindings, prepared, selected, onSelect, editing }: { project: Project; components: readonly UiComponent[]; clip: UiAnimationClip; clock: TimelinePreviewClock; assetUrl: AssetUrl; bindings?: UiMotionContentBindings; prepared?: ReturnType<typeof prepareUiMotionPageContent>; selected?: string; onSelect(id: string): void; editing?: MotionEditing }) {
  const slots = useUiDesignerMotionSlots();
  const surface = slots?.surface, markPainted = slots?.markPainted;
  bindings ??= slots?.bindings;
  const frame = useRef<HTMLDivElement>(null), [width, setWidth] = useState(320);
  const gesture = useRef<Drag | undefined>(undefined), [dragPose, setDragPose] = useState<UiMotionPoseOverride>();
  const page = useMemo(() => prepared ?? prepareUiMotionPageContent(project, clip.pageId, clip.uiInstanceId, components, bindings), [prepared, project, clip.pageId, clip.uiInstanceId, components, bindings]);
  const retime = useUiMotionDragPreview(), session = useUiMotionDragSession();
  const plan = useMemo(() => prepareUiPageMotion(page.components, clip.tracks, page.options, selected), [page, clip.tracks, selected]);
  const time = useTimelineValue(clock, value => value);
  const retimed = useMemo(() => {
    const track = retime && clip.tracks.find(item => item.id === retime.trackId);
    if (!retime || !track) return;
    const keys = previewUiMotionKeys(track.id, track.keys, retime);
    const original = page.snapshots.get(track.componentId)?.component;
    if (original && keys !== track.keys) return { componentId: track.componentId, property: track.property, sample: prepareUiMotionSampler(keys, uiAnimationInitial(original, track.property)) };
  }, [clip.tracks, retime, page]);
  const overlay = dragPose ? { componentId: dragPose.componentId, values: { ...(dragPose.componentId === selected && editing?.pose), ...dragPose.values } } : retimed ? { componentId: retimed.componentId, values: { [retimed.property]: retimed.sample(time) } } : selected && editing?.pose ? { componentId: selected, values: editing.pose } : undefined;
  const { rows, motion: poses } = plan.sampleFrame(time, overlay);
  const selectedRow = rows.find(row => row.component.id === selected);
  const tooltipId = useMemo(() => page.bindings.tooltip === undefined ? page.components.find(component =>
    component.binding === 'tooltip' && selected === (component.objectId ?? component.id))?.id : undefined, [page, selected]);
  const preview = useMemo(() => ({
    ...(slots?.preview ?? { saveMode: page.bindings.saveMode, filled: page.bindings.saveFilled }),
    message: page.bindings.confirmation,
    tooltipId: tooltipId ?? slots?.preview?.tooltipId,
    motion: { time, poses },
  }), [slots?.preview, page.bindings, tooltipId, time, poses]);
  const godot = useGodotCanvas(page.scoped, slots && !surface ? undefined : clip.pageId, rows, noRectChanges, preview);
  useLayoutEffect(() => {
    if (!surface || !markPainted) return;
    markPainted(surface, godot.ready);
    return () => markPainted(null);
  }, [surface, markPainted, godot.ready]);
  const scale = slots?.scale ?? width / project.width, theme = page.theme;
  const custom = project.ui.customPages.find(item => item.id === clip.pageId), settings = clip.pageId.startsWith('ui:') ? theme.pages?.[clip.pageId.slice(3) as keyof NonNullable<typeof theme.pages>] : undefined;
  const transparent = clip.pageId === 'ui:messageBox' || custom?.opening?.presentation === 'overlay';
  const background = !transparent && (custom?.backgroundId ?? settings?.backgroundId ?? (['ui:main', 'ui:say', 'ui:choice'].includes(clip.pageId) ? theme.menuBackgroundId : undefined));
  const allowed = (row: UiHierarchyRow): readonly UiAnimationProperty[] => !editing?.enabled || row.component.editor?.locked || row.component.objectId ? [] : (editing.properties ?? uiAnimationProperties).filter(property => uiPropertyApplies(row.component, property));
  const cancel = () => { const active = gesture.current; gesture.current = undefined; active?.feedback?.finish(); setDragPose(undefined); releaseTimelinePointer(active); };
  useTimelineGestureCancellation(cancel, () => [gesture.current], [project, clip.id, clip.tracks, clip.duration, clock, scale, editing?.enabled, time]);
  useLayoutEffect(() => { if (gesture.current && selected !== gesture.current.id) cancel(); }, [selected]);
  useLayoutEffect(() => {
    const element = frame.current; if (!element) return;
    const measure = () => setWidth(Math.max(1, Math.min(element.clientWidth - 12, (element.clientHeight - 12) * project.width / project.height)));
    measure(); const observer = new ResizeObserver(measure); observer.observe(element); return () => observer.disconnect();
  }, [project.width, project.height]);
  const pointer = (event: PointerEvent<HTMLDivElement>) => motionViewportPoint({ x: event.clientX, y: event.clientY }, event.currentTarget.getBoundingClientRect(), project);
  const begin = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !event.isPrimary || gesture.current || !(event.target instanceof Element)) return;
    const handleElement = event.target.closest<HTMLElement>('[data-motion-handle]'), paintedId = event.target.closest<HTMLElement>('[data-animation-preview]')?.dataset.animationPreview;
    const painted = paintedId && plan.baseline.get(paintedId), id = handleElement ? selected : painted && (painted.objectId ?? painted.id);
    if (!id) return;
    const row = rows.find(item => item.component.id === id), start = pointer(event);
    if (!row?.visible || !row.geometry || row.geometry.clippedOut || !start) return;
    event.preventDefault(); editing?.onPause(); if (selected !== id) onSelect(id);
    const handle = (handleElement?.dataset.motionHandle ?? 'move') as UiMotionHandle, properties = allowed(row);
    if (!motionHandleProperties[handle].some(property => properties.includes(property))) return;
    const layout = uiLayoutValues(row.component);
    const active: Drag = { id, time: clock.getTime(), element: event.currentTarget, pointerId: event.pointerId, handle, start, clientX: event.clientX, clientY: event.clientY, geometry: row.geometry, properties, pivot: { x: layout.pivotX, y: layout.pivotY }, pose: { ...plan.localPose(id, clock.getTime()), ...(id === selected && editing?.pose) } };
    event.currentTarget.setPointerCapture(event.pointerId); active.feedback = session?.beginPose(id, active.time); gesture.current = active;
  };
  const change = (event: PointerEvent<HTMLDivElement>, finish: boolean) => {
    const active = gesture.current; if (!active || active.pointerId !== event.pointerId) return;
    const point = pointer(event), moved = Math.hypot(event.clientX - active.clientX, event.clientY - active.clientY) >= 2;
    const values = point && moved ? motionDragPose(active, point) : {};
    if (!finish) { active.feedback?.move(values); setDragPose({ componentId: active.id, values }); return; }
    cancel();
    if (Object.keys(values).length && editing?.enabled && active.time === clock.getTime()) editing.onPose(active.id, values, active.time);
  };
  const layout = selectedRow && uiLayoutValues(selectedRow.component);
  const layer = <div className={'ui-animation-preview ui-motion-viewport' + (!slots && transparent ? ' transparent' : '')} aria-label="控件动画画布" style={slots ? { position: 'absolute', inset: 0 } : { width, height: width * project.height / project.width, backgroundColor: transparent ? undefined : custom?.background ?? settings?.background ?? theme.background, color: theme.textColor, fontFamily: uiFontFamily(theme.fontAssetId) }} onPointerDown={begin} onPointerMove={event => change(event, false)} onPointerUp={event => change(event, true)} onDragStart={event => event.preventDefault()}>
    {!slots && !godot.ready && background && <img className="stage-background" src={assetUrl(background)} alt="界面背景" draggable={false} style={{ opacity: settings?.backgroundOpacity ?? 1 }}/>}
    {godot.surface}
    {renderUiComponentRows(rows.filter(row => row.visible), { project: page.pageProject, assetUrl, scale, nativeBackgroundOwner: slots?.nativeBackgroundOwner, interactionOnly: godot.ready }, (row, deferBadge) => godot.ready
      ? <HitRow key={row.component.id} row={row} project={page.pageProject} scale={scale}/>
      : <PaintRow key={row.component.id} row={row} project={page.pageProject} scale={scale} assetUrl={assetUrl} deferBadge={deferBadge} bindings={page.bindings} selectedTooltip={row.component.binding === 'tooltip' && selected === (row.component.objectId ?? row.component.id)} behindMenu={!!slots?.nativeBackgroundOwner && (row.component.id === slots.nativeBackgroundOwner || row.component.objectId === slots.nativeBackgroundOwner)}/>)}
    {selectedRow?.visible && selectedRow.geometry && layout && <UiMotionGizmo id={selectedRow.component.id} transparent={selectedRow.component.style?.opacity === 0} geometry={selectedRow.geometry} scale={scale} pivot={{ x: layout.pivotX, y: layout.pivotY }} enabled={allowed(selectedRow)} viewport={project}/>}
  </div>;
  return <>{slots ? surface && createPortal(layer, surface) : <div ref={frame} className="ui-motion-stage">{layer}</div>}{godot.retry}</>;
}
