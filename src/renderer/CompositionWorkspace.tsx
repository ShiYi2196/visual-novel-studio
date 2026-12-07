import { previewTimelineDrag } from '../core/timeline-drag-preview';
import { projectGraphs } from '../core/project-resources';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { ArrowDown, ArrowLeft, ArrowUp, ChevronRight, Copy, CornerLeftUp, Diamond, GripVertical, Layers, ListFilter, Magnet, Plus, ScanEye, Trash2 } from 'lucide-react';
import type { BlueprintGraph, Project, VisualObject } from '../core/model';
import type { BlueprintSelection } from '../core/ai-selection';
import type { TimelineClip } from '../core/performance-timeline';
import { addCompositionChild, compositionBindingResolver, compositionTimeline, duplicateCompositionSelection, editCompositionEffects, moveCompositionSelection, patchCompositionObject, placeCompositionSelection, removeCompositionChild, reorderCompositionChild, setCompositionCurve, setCompositionField, setCompositionParticleRegion, setCompositionPose, setCompositionTiming, setCompositionVariableMode, toggleCompositionKeyframe, type CompositionObjectView } from '../core/composition-timeline';
import { editTimelineProject } from '../core/timeline-edit-validation';
import { createCharacterVisualObject, createVisualObject, updateVisualNodeObject, visualCurveFields, type VisualCurveProperty } from '../core/visual-object';
import type { Commit } from './editor';
import type { AssetUrl } from './StageEditor';
import { CompositionEditingContext } from './CompositionEditingContext';
import type { VisualEditing } from './VisualObjectPreview';
import { useStableCallbacks } from './useStableCallbacks';
import { NumberInput } from './NumberInput';
import { PerformanceDock } from './PerformanceDock';
import { PerformanceLibrary, type PerformanceLibraryActions } from './PerformanceLibrary';
import { PropertyFrameTimeline } from './PropertyFrameTimeline';
import { VisualClipInspector, useClipParticleRegion, useVisualClipVariableControls } from './VisualClipInspector';
import { TimelineVariableTarget } from './TimelineVariableLabel';
import { exposeVisualClipVariable } from './timeline-variable-authoring';
import { timelineVariableActions } from '../core/timeline-parameter-browser';
import { ClipMenuItems, TimelineContextMenu, TimelineCreateMenu } from './TimelineCreateMenu';
import { TrackPreviewControls } from './TrackPreviewControls';
import { LaneClipCaption, LaneDensityButton, TimelineToolToggle, laneClipSize, laneTypes, visualLaneKind, type useLaneDensity } from './TimelineLaneVisuals';
import { TimelineInspectorHeading } from './TimelineInspectorHeading';
import { TimelineVideoThumbnail } from './TimelineVideoThumbnail';
import { addCompositionGlyphParticles, detachCompositionResource, groupCompositionSelection, removeCompositionParameter, renameCompositionParameter, saveCompositionResource } from '../core/composition-authoring';
import { instantiateVisualComposition, materializeVisualCompositions } from '../core/visual-composition';
import { makeId } from '../core/model';
import { readVideoDuration } from './audio-metadata';
import { releaseTimelinePointer, useTimelineGestureCancellation, type TimelinePointerCapture } from './useTimelineGestureCancellation';
import { TimelinePlayhead, TimelinePlayheadLine, useTimelineScrub, type TimelineScrubCapture } from './TimelinePlayhead';
import type { TimelinePreviewClock } from '../core/timeline-preview-clock';
import { TimelineTimeOutput, useTimelineValue } from './TimelineClock';
import { TimelineReviewMarkers, TimelineReviewTools } from './TimelineReviewTools';
import { TimelineRulerTicks } from './TimelineRulerTicks';
import { TimelineZoomTools } from './TimelineZoomTools';
import { timelineRulerScale } from '../core/timeline-ruler';
import { useTimelineReviewRange } from './useTimelineReviewRange';
import { useTimelineDragFrame } from './TimelineDragFrame';
import { timelineContextShortcut, timelineSpaceShortcut } from './TimelineKeyboard';
import './composition-workspace.css';

const labelWidth = 200;
const contentNames = { image: '图片', video: '视频', text: '文字', solid: '色块', group: '组合', particles: '粒子' };
const seconds = (value: number) => Math.round(value * 1000) / 1000;
type Timing = { startAt: number; duration: number };
type Gesture = TimelinePointerCapture & {
  id: string; ids: string[]; mode: 'move' | 'start' | 'end'; x: number; y: number; scroll: number; scrollTop: number; zoom: number;
  model: ReturnType<typeof compositionTimeline>; rowCenters: number[]; row: number; rowDelta: number; edges: number[]; targets: number[];
  initial: Timing; current: Timing; project: Project; scope: object; moved: boolean; changed: boolean; error?: string;
};

export function CompositionWorkspace({ project, graph, nodeId, groupId, sourceClip, initialSelection, commit, assetUrl, clock, preview, onPreviewProject, onNavigate, onExit, onOpenResource, onNotice, onActiveSelection, onTogglePlayback, laneDensity }: {
  laneDensity: ReturnType<typeof useLaneDensity>;
  project: Project; graph: BlueprintGraph; nodeId: string; groupId: string; sourceClip?: TimelineClip; initialSelection?: string;
  commit: Commit; assetUrl: AssetUrl; clock: TimelinePreviewClock; preview?: ReactNode;
  onPreviewProject?: (project?: Project) => void;
  onNavigate: (groupId: string, selectedId?: string) => void; onExit: () => void; onOpenResource: (id: string) => void;
  onNotice: (text: string) => void; onActiveSelection?: (selection?: BlueprintSelection) => void;
  onTogglePlayback?: () => void;
}) {
  const { getTime, seek: onSeek } = clock;
  const [selectedId, setSelectedId] = useState(initialSelection);
  const [selectedIds, setSelectedIds] = useState<string[]>(initialSelection ? [initialSelection] : []);
  const [hiddenIds, setHiddenIds] = useState<string[]>([]);
  const [soloIds, setSoloIds] = useState<string[]>([]);
  const [hideUnrelated, setHideUnrelated] = useState(false);
  const [context, setContext] = useState<{ x: number; y: number; id: string; focusTarget: HTMLElement }>();
  const childVisible = (id: string) => !hiddenIds.includes(id) && (!soloIds.length || soloIds.includes(id));
  const [previewDraft, setPreviewDraft] = useState<Project>();
  const [zoom, setZoom] = useState(70);
  const rulerScale = useMemo(() => timelineRulerScale(zoom), [zoom]);
  const [autoFit, setAutoFit] = useState(true);
  const [snapping, setSnapping] = useState(true);
  const [showFrames, setShowFrames] = useState(false);
  const [dropId, setDropId] = useState<string>();
  const [dragging, setDragging] = useState(false);
  const navigationScope = useMemo(() => ({}), [project.id, graph.id, nodeId, groupId]);
  const [filterScope, setFilterScope] = useState<object>();
  const currentNavigation = useRef(navigationScope); currentNavigation.current = navigationScope;
  const editScope = useMemo(() => ({}), [project, navigationScope]);
  const currentScope = useRef(editScope); currentScope.current = editScope;
  const mediaRequest = useRef<{ controller: AbortController; scope: object } | undefined>(undefined);
  const surface = useRef<HTMLDivElement>(null);
  const inspector = useRef<HTMLElement>(null);
  const gesture = useRef<Gesture | undefined>(undefined);
  const scrub = useRef<TimelineScrubCapture | undefined>(undefined);
  const pointer = useRef({ x: 0, y: 0, shift: false });
  const extent = useRef(1);
  const read = useMemo(() => {
    try {
      const draft = previewDraft ?? project, target = projectGraphs(draft).find(item => item.id === graph.id)!;
      return { model: compositionTimeline(draft, target, nodeId, groupId, previewDraft ? undefined : sourceClip) };
    } catch (error) { return { error: error instanceof Error ? error.message : String(error) }; }
  }, [project, previewDraft, graph.id, nodeId, groupId, sourceClip]);
  const model = read.model;
  const lockedDurations = useMemo(() => {
    if (!model) return new Set<string>();
    const resolve = compositionBindingResolver(graph, model.group);
    return new Set([model.group, ...model.children].filter(item => resolve(['duration'], item.path).computed).map(item => item.object.instanceId));
  }, [graph, model]);
  const childIds = useMemo(() => new Set(model?.children.map(child => child.object.instanceId) ?? []), [model?.children]);
  const selectionIds = useMemo(() => selectedIds.filter(id => childIds.has(id)), [selectedIds, childIds]);
  const selectedLayersOnly = filterScope === navigationScope && selectionIds.length > 0;
  useEffect(() => { if (filterScope && !selectedLayersOnly) setFilterScope(undefined); }, [filterScope, selectedLayersOnly]);
  const activeId = selectedId && selectionIds.includes(selectedId) ? selectedId : selectionIds.at(-1);
  const selected = model?.children.find(child => child.object.instanceId === activeId);
  const target = selected ?? model?.group;
  const groupAt = model?.group.at ?? 0, duration = model?.group.action.duration ?? 0;
  const localTime = () => Math.max(0, getTime() - groupAt);
  const visible = useTimelineValue(clock, time => !!target && time >= target.at && time < target.until);
  const visibleEnd = Math.max(0, (model?.group.until ?? 0) - groupAt);
  const reviewScope = JSON.stringify([project.id, graph.id, nodeId, groupId]);
  const reviewClips = useMemo(() => (model?.children ?? []).filter(child => child.until > child.at).map(child => ({
    id: child.object.instanceId, at: child.at - groupAt, duration: child.until - child.at,
  })), [model?.children, groupAt]);
  const review = useTimelineReviewRange({ scope: reviewScope, active: !!model, clock, limit: visibleEnd, offset: groupAt, clips: reviewClips, selectedIds: selectionIds, onSeek, gestureActive: () => !!(gesture.current || scrub.current) });
  const frameRows = useMemo(() => showFrames && selectionIds.length <= 1 && target ? (Object.keys(visualCurveFields) as VisualCurveProperty[]).flatMap(key => {
    const frames = target.action.curves?.[key]; return frames?.length ? [{ key, frames }] : [];
  }) : [], [showFrames, selectionIds.length, target]);
  const requiredEnd = useMemo(() => Math.max(1, duration, ...(model?.children ?? []).map(child => child.at - groupAt + child.action.duration), ...frameRows.flatMap(row => row.frames.map(frame => frame.at + (target?.at ?? groupAt) - groupAt))) + .4, [model, duration, groupAt, frameRows, target]);
  extent.current = Math.max(extent.current, requiredEnd);
  const seekLocal = (local: number) => onSeek(groupAt + local);
  const controller = useTimelineScrub({ surface, capture: scrub, labelWidth, zoom, clock, offset: groupAt, extent: () => extent.current, points: review.points, snapping, busy: () => !!gesture.current, onSeek: seekLocal });

  const run = <T,>(label: string, edit: (draft: Project, target: BlueprintGraph) => T, separate = false): { value: T } | undefined => {
    let result: { value: T } | undefined;
    try { if (commit(label, draft => { result = { value: editTimelineProject(draft, graph.id, edit) }; }, { separate }) === false) return; return result; }
    catch (error) { onNotice(error instanceof Error ? error.message : String(error)); return; }
  };
  const visualVariables = useVisualClipVariableControls(graph, target, (view, field, existingId) => {
    const label = existingId ? '关联已有组合变量' : timelineVariableActions[view.path.length ? 'composition' : 'timeline'];
    run(label, (draft, targetGraph) => exposeVisualClipVariable(draft, targetGraph, nodeId, view.object.instanceId, field, existingId), true);
  });
  const { particleRegion, onRegionTabChange, onRegionChange } = useClipParticleRegion(target, visualVariables?.parameterIndex.computed, selectionIds.length === 1 && !previewDraft && !dragging, (view, patch, separate) => {
    run('调整粒子发射区域', (draft, targetGraph) => setCompositionParticleRegion(draft, targetGraph, nodeId, view.object.instanceId, patch), separate);
  });
  const cancelGestures = (): void => {
    const current = gesture.current;
    gesture.current = undefined; controller.cancel(); dragFrame.cancel();
    setDragging(false); setPreviewDraft(undefined); onPreviewProject?.(undefined);
    releaseTimelinePointer(current);
  };
  useTimelineGestureCancellation(cancelGestures, () => [gesture.current, scrub.current], [editScope]);
  useLayoutEffect(() => () => {
    const request = mediaRequest.current;
    if (request?.scope === editScope) { mediaRequest.current = undefined; request.controller.abort(); }
  }, [editScope]);
  useEffect(() => () => onPreviewProject?.(undefined), [onPreviewProject]);
  useEffect(() => {
    onActiveSelection?.(model ? { graphId: graph.id, nodeId, objectInstanceId: selected?.object.instanceId ?? groupId } : undefined);
  }, [graph.id, nodeId, groupId, selected?.object.instanceId, !!model, onActiveSelection]);
  useEffect(() => { inspector.current?.scrollTo({ top: 0 }); }, [selected?.object.instanceId]);
  useEffect(() => {
    const row = Array.from(surface.current?.querySelectorAll<HTMLElement>('.composition-track-row') ?? []).find(row => row.dataset.instanceId === selected?.object.instanceId);
    row?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selected?.object.instanceId, selectedLayersOnly]);
  useEffect(() => {
    if (selectionIds.length !== selectedIds.length) setSelectedIds(selectionIds);
    if (activeId !== selectedId) setSelectedId(activeId);
    setHiddenIds(current => current.every(id => childIds.has(id)) ? current : current.filter(id => childIds.has(id)));
    setSoloIds(current => current.every(id => childIds.has(id)) ? current : current.filter(id => childIds.has(id)));
    if (context && !childIds.has(context.id)) setContext(undefined);
    if (dropId && !childIds.has(dropId)) setDropId(undefined);
  }, [childIds, selectedIds, selectedId, context, dropId]);
  useEffect(() => { setSelectedId(initialSelection); setSelectedIds(initialSelection ? [initialSelection] : []); setShowFrames(false); setHiddenIds([]); setSoloIds([]); setContext(undefined); }, [project.id, graph.id, nodeId, groupId, initialSelection]);
  useEffect(() => {
    if (!context) return;
    const close = (event: Event) => { if (!(event.target as Element).closest('.timeline-context-menu')) setContext(undefined); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setContext(undefined); };
    document.addEventListener('pointerdown', close); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', key); };
  }, [context]);

  const fit = () => {
    const element = surface.current; if (!element) return;
    extent.current = requiredEnd; setZoom(Math.max(.001, Math.min(240, (element.clientWidth - labelWidth - 24) / requiredEnd)));
    element.scrollLeft = 0; setAutoFit(true);
    requestAnimationFrame(() => surface.current?.querySelector('.composition-track-row.selected')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
  };
  const fitRef = useRef(fit); fitRef.current = fit;
  useLayoutEffect(() => { fitRef.current(); }, [groupId]);
  useEffect(() => {
    const element = surface.current; if (!element || !autoFit) return;
    let width = element.clientWidth;
    const observer = new ResizeObserver(() => { if (element.clientWidth !== width) { width = element.clientWidth; fitRef.current(); } });
    observer.observe(element); return () => observer.disconnect();
  }, [autoFit]);
  const changeZoom = (next: number, x?: number) => {
    const element = surface.current; if (!element) return;
    const anchor = x === undefined ? Math.min(element.clientWidth - 20, Math.max(labelWidth + 20, labelWidth + localTime() * zoom - element.scrollLeft)) : x - element.getBoundingClientRect().left;
    const at = (element.scrollLeft + anchor - labelWidth) / zoom;
    setZoom(Math.max(.001, Math.min(500, next))); setAutoFit(false);
    requestAnimationFrame(() => { element.scrollLeft = labelWidth + at * Math.max(.001, Math.min(500, next)) - anchor; });
  };
  const zoomRef = useRef(changeZoom); zoomRef.current = changeZoom;
  useEffect(() => {
    const element = surface.current; if (!element) return;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) { event.preventDefault(); zoomRef.current(zoom * Math.exp(-event.deltaY * .002), event.clientX); }
      else if (event.shiftKey) { event.preventDefault(); element.scrollLeft += event.deltaY || event.deltaX; }
    };
    element.addEventListener('wheel', wheel, { passive: false }); return () => element.removeEventListener('wheel', wheel);
  }, [zoom]);
  const atPointer = (x: number) => {
    const element = surface.current; return element ? Math.max(0, (x - element.getBoundingClientRect().left + element.scrollLeft - labelWidth) / zoom) : 0;
  };
  const select = (child: CompositionObjectView, multiple = false) => {
    const id = child.object.instanceId;
    if (multiple) { const next = selectionIds.includes(id) ? selectionIds.filter(item => item !== id) : [...selectionIds, id]; setSelectedIds(next); setSelectedId(next.at(-1)); return; }
    setSelectedId(id); setSelectedIds([id]);
    if (getTime() < child.at || getTime() >= child.until) onSeek(child.at + Math.min(.05, Math.max(0, child.until - child.at) / 2));
  };
  const timing = (id: string, next: Partial<Timing>, separate = false) => run('调整组合片段时间', (draft, graph) => setCompositionTiming(draft, graph, nodeId, id, next), separate);
  const focusSelection = (id?: string) => {
    const scope = navigationScope;
    requestAnimationFrame(() => {
      if (currentNavigation.current !== scope) return;
      const element = Array.from(surface.current?.querySelectorAll<HTMLElement>('.composition-track-clip[data-instance-id]') ?? []).find(item => item.dataset.instanceId === id);
      (element ?? surface.current)?.focus({ preventScroll: true });
    });
  };
  const remove = () => {
    const ids = selectionIds;
    if (!ids.length) return;
    if (run('删除组合片段', (draft, graph) => { for (const id of ids) removeCompositionChild(draft, graph, nodeId, groupId, id); }, true)) { setSelectedId(undefined); setSelectedIds([]); focusSelection(); }
  };
  const duplicate = () => {
    if (!selectionIds.length) return;
    const result = run('复制组合片段', (draft, graph) => duplicateCompositionSelection(draft, graph, nodeId, groupId, selectionIds), true);
    if (result) { setSelectedId(result.value[0]); setSelectedIds(result.value); focusSelection(result.value[0]); }
  };
  const makeGroup = () => { if (!selectionIds.length) return; const result = run('制作演出组合', (draft, graph) => groupCompositionSelection(draft, graph, nodeId, groupId, selectionIds), true); if (result) { setSelectedId(result.value); setSelectedIds([result.value]); setContext(undefined); focusSelection(result.value); } };
  const saveGroup = (id = target?.object.instanceId) => { if (!id) return; const result = run('保存组合资源', (draft, graph) => saveCompositionResource(draft, graph, nodeId, id), true); if (result) { onNotice('已保存到素材库的“组合”和资源管理器。'); setContext(undefined); } };
  const addResource = (id: string, at = localTime()) => {
    const result = run('添加组合资源', (draft, graph) => { const object = instantiateVisualComposition(draft, id, makeId('object')); materializeVisualCompositions(draft, object, [graph.id]); return addCompositionChild(draft, graph, nodeId, groupId, object, at); }, true);
    if (result) { setSelectedId(result.value); setSelectedIds([result.value]); onSeek(groupAt + at + .01); }
  };
  const add = async (content: VisualObject['content'], assetId?: string, at = localTime(), characterId?: string) => {
    let request: { controller: AbortController; scope: object } | undefined;
    try {
      let sourceDuration: number | undefined;
      const resolvedAssetId = assetId ?? (content === 'image' ? project.assets.find(asset => asset.kind === 'image')?.id : content === 'video' ? project.assets.find(asset => asset.kind === 'video')?.id : undefined);
      if (content === 'video') {
        const asset = project.assets.find(item => item.id === resolvedAssetId && item.kind === 'video');
        if (!asset) { onNotice('先在素材库导入视频。'); return; }
        mediaRequest.current?.controller.abort(); request = { controller: new AbortController(), scope: editScope }; mediaRequest.current = request;
        sourceDuration = await readVideoDuration(assetUrl(asset.id) ?? '', request.controller.signal);
        if (request.controller.signal.aborted || mediaRequest.current !== request || currentScope.current !== request.scope) return;
      }
      const object = characterId ? createCharacterVisualObject(project, characterId) : createVisualObject(content, resolvedAssetId);
      if (assetId) object.name = project.assets.find(asset => asset.id === assetId)?.name ?? object.name;
      if (sourceDuration !== undefined) { object.sourceDuration = sourceDuration; object.duration = sourceDuration; object.imageFit = 'contain'; }
      const result = run('添加组合片段', (draft, graph) => addCompositionChild(draft, graph, nodeId, groupId, object, seconds(at)), true);
      if (result) { setSelectedId(result.value); setSelectedIds([result.value]); onSeek(groupAt + at + .01); }
    } catch (error) { if ((!request || !request.controller.signal.aborted && currentScope.current === request.scope) && !(error instanceof DOMException && error.name === 'AbortError')) onNotice(error instanceof Error ? error.message : String(error)); }
    finally { if (request && mediaRequest.current === request) mediaRequest.current = undefined; }
  };
  const updateDrag = () => {
    const { x, y, shift } = pointer.current;
    const current = gesture.current; if (!current) return;
    if (current.scope !== editScope) { cancelGestures(); return; }
    const horizontal = x - current.x + (surface.current?.scrollLeft ?? 0) - current.scroll;
    const vertical = y - current.y + (surface.current?.scrollTop ?? 0) - current.scrollTop;
    if (!current.moved && Math.abs(horizontal) < 3 && (!current.rowCenters.length || Math.abs(vertical) < 3)) return;
    let delta = seconds(horizontal / current.zoom), rowDelta = 0;
    if (delta && snapping && !shift) {
      let correction = 0, distance = 8 / current.zoom;
      for (const point of current.targets) for (const edge of current.edges) {
        const gap = point - edge - delta;
        if (Math.abs(gap) < distance) { distance = Math.abs(gap); correction = gap; }
      }
      delta += correction;
    }
    if (current.mode === 'move' && current.rowCenters.length) {
      const destination = current.rowCenters[current.row] + vertical;
      rowDelta = current.rowCenters.reduce((nearest, center, index, centers) => Math.abs(center - destination) < Math.abs(centers[nearest] - destination) ? index : nearest, current.row) - current.row;
    }
    const initial = current.initial, end = initial.startAt + initial.duration;
    let next: Timing;
    if (current.mode === 'move') next = { startAt: initial.startAt + delta, duration: initial.duration };
    else if (current.mode === 'end') next = { startAt: initial.startAt, duration: Math.max(.05, seconds(initial.duration + delta)) };
    else { const startAt = Math.max(0, Math.min(end - .05, seconds(initial.startAt + delta))); next = { startAt, duration: seconds(end - startAt) }; }
    if (current.moved && current.rowDelta === rowDelta && current.current.startAt === next.startAt && current.current.duration === next.duration) return;
    current.current = next; current.rowDelta = rowDelta; current.moved = true; current.changed = false; current.error = undefined; setDragging(true);
    try {
      const group = current.mode === 'move' ? placeCompositionSelection(current.model, current.ids, delta, rowDelta) : undefined;
      current.changed = group ? group !== current.model.group.object : next.startAt !== initial.startAt || next.duration !== initial.duration;
      if (!current.changed) { setPreviewDraft(undefined); onPreviewProject?.(undefined); return; }
      const host = surface.current;
      if (rowDelta && host && current.element !== host) { host.setPointerCapture(current.pointerId); current.element = host; }
      const frame = previewTimelineDrag(current.project, graph.id, (draft, target) => {
        if (group) updateVisualNodeObject(target.nodes.find(item => item.id === nodeId)!, group);
        else setCompositionTiming(draft, target, nodeId, current.id, next);
      });
      setPreviewDraft(frame); onPreviewProject?.(frame);
    } catch (error) { current.error = error instanceof Error ? error.message : String(error); setPreviewDraft(undefined); onPreviewProject?.(undefined); }
  };
  const dragFrame = useTimelineDragFrame(updateDrag);
  useEffect(() => {
    if (!dragging) return;
    let frame: number;
    const scroll = () => {
      const element = surface.current;
      if (element && gesture.current) {
        const rect = element.getBoundingClientRect(), { x, y } = pointer.current;
        const delta = x > rect.right - 28 ? Math.min(16, (x - rect.right + 28) / 2) : x < rect.left + labelWidth + 20 ? -Math.min(16, (rect.left + labelWidth + 20 - x) / 2) : 0;
        const previous = element.scrollLeft, previousTop = element.scrollTop; element.scrollLeft += delta;
        if (gesture.current.rowCenters.length) element.scrollTop += y > rect.bottom - 16 ? 8 : y < rect.top + 16 ? -8 : 0;
        if (element.scrollLeft !== previous || element.scrollTop !== previousTop) dragFrame.schedule();
      }
      frame = requestAnimationFrame(scroll);
    };
    frame = requestAnimationFrame(scroll); return () => cancelAnimationFrame(frame);
  }, [dragging, dragFrame.schedule]);
  const begin = (event: PointerEvent<HTMLDivElement>, child: CompositionObjectView) => {
    if (event.button !== 0 || gesture.current || scrub.current || !model || !surface.current) return;
    event.preventDefault(); event.stopPropagation(); event.currentTarget.focus({ preventScroll: true });
    if (event.ctrlKey || event.metaKey || event.shiftKey) { select(child, true); return; }
    const id = child.object.instanceId, trim = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-trim]')?.dataset.trim : undefined;
    const mode = trim === 'start' || trim === 'end' ? trim : 'move';
    const ids = mode === 'move' && selectionIds.includes(id) && selectionIds.length > 1 ? selectionIds : [id];
    if (ids.length === 1) select(child);
    event.currentTarget.setPointerCapture(event.pointerId);
    pointer.current = { x: event.clientX, y: event.clientY, shift: event.shiftKey };
    const initial = { startAt: child.at - groupAt, duration: child.action.duration };
    const bounds = (item: CompositionObjectView) => [item.at - groupAt, item.at - groupAt + item.action.duration];
    const edges = mode === 'move' ? model.children.filter(item => ids.includes(item.object.instanceId)).flatMap(bounds) : [initial.startAt + (mode === 'end' ? initial.duration : 0)];
    const targets = [0, visibleEnd, duration, localTime(), ...model.children.filter(item => !ids.includes(item.object.instanceId)).flatMap(bounds)];
    const rowCenters = mode === 'move' && !selectedLayersOnly ? Array.from(surface.current.querySelectorAll('.composition-track-row'), row => { const box = row.getBoundingClientRect(); return box.top + box.height / 2; }) : [];
    const row = model.children.findIndex(item => item.object.instanceId === id);
    gesture.current = { id, ids, mode, model, row, rowCenters, rowDelta: 0, edges, targets, x: event.clientX, y: event.clientY, scroll: surface.current.scrollLeft, scrollTop: surface.current.scrollTop, zoom, initial, current: initial, project, scope: editScope, moved: false, changed: false, element: event.currentTarget, pointerId: event.pointerId };
  };
  const finish = (event: PointerEvent<HTMLDivElement>) => {
    const current = gesture.current; if (!current || current.pointerId !== event.pointerId) return;
    const box = surface.current?.getBoundingClientRect();
    if (!box || event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) { cancelGestures(); return; }
    pointer.current = { x: event.clientX, y: event.clientY, shift: event.shiftKey }; dragFrame.flush();
    if (gesture.current !== current) return;
    const next = current.current;
    cancelGestures();
    if (current.error) { onNotice(current.error); return; }
    if (!current.moved && current.ids.length > 1) select(current.model.children[current.row]);
    if (!current.changed) return;
    if (current.mode === 'move') {
      run('移动组合片段', (draft, graph) => moveCompositionSelection(draft, graph, nodeId, groupId, current.ids, next.startAt - current.initial.startAt, current.rowDelta), true);
      focusSelection(current.id);
    }
    else timing(current.id, next, true);
  };
  const open = (child: CompositionObjectView) => { select(child); if (child.object.compositionId) onOpenResource(child.object.compositionId); else if (child.object.content === 'group') onNavigate(child.object.instanceId); };
  const libraryActions = useStableCallbacks<Required<PerformanceLibraryActions>>({
    resourceAdd: addResource,
    compositionAdd: (content, assetId) => void add(content, assetId),
    add: (type, assetId, characterId) => { if (type === 'image' || type === 'video' || type === 'showCharacter') void add(type === 'showCharacter' ? 'image' : type, assetId, localTime(), characterId); },
  });
  const previewHandlers = useStableCallbacks<Required<Pick<VisualEditing, 'select' | 'open' | 'move' | 'transform'>>>({
    select: (_, id) => { setSelectedId(id === groupId ? undefined : id); setSelectedIds(id === groupId ? [] : [id]); },
    open: (_, id) => { const child = model?.children.find(item => item.object.instanceId === id); if (child) open(child); },
    move: (_, id, patch) => { run('拖动组合画面', (draft, graph) => setCompositionPose(draft, graph, nodeId, id, getTime(), patch), true); },
    transform: (_, id, patch) => { run('变换组合画面', (draft, graph) => setCompositionPose(draft, graph, nodeId, id, getTime(), patch), true); },
  });
  const isolating = hideUnrelated || !!soloIds.length;
  const previewEditing = useMemo<VisualEditing | undefined>(() => {
    if (!model || !target) return;
    const rootId = model.group.root.instanceId, hidden = new Set(hiddenIds), allowed = new Set<string>();
    if (isolating) {
      const solo = new Set(soloIds);
      const allow = (object: VisualObject) => { allowed.add(object.instanceId); object.children?.forEach(allow); };
      model.group.trail.forEach(item => allowed.add(item.instanceId));
      for (const child of model.children) if (!hidden.has(child.object.instanceId) && (!solo.size || solo.has(child.object.instanceId))) allow(child.action);
    }
    return {
      ...previewHandlers, particleRegion,
      canSelect: (root, id) => root === rootId && (childIds.has(id) || id === groupId && !selected),
      selected: (root, id) => root === rootId && id === target.object.instanceId,
      visible: (root, id) => root === rootId ? !hidden.has(id) && (!isolating || allowed.has(id)) : !isolating,
      isolate: isolating, backgroundVisible: !isolating, actorVisible: () => !isolating, audioEnabled: () => !isolating,
    };
  }, [model, target, childIds, groupId, selected, hiddenIds, soloIds, isolating, previewHandlers, particleRegion]);
  if (!model || !target) return <div className="performance-empty"><p>{read.error}</p><button onClick={onExit}>返回外层时间轴</button></div>;
  const back = () => model.group.trail.length > 1 ? onNavigate(model.group.trail.at(-2)!.instanceId, groupId) : onExit();
  const frames = (view: CompositionObjectView) => view === target && frameRows.map(({ key, frames }) => <div key={key} className="composition-property-row">
    <span>{visualCurveFields[key][0]}</span><PropertyFrameTimeline context={editScope} frames={frames} duration={view.action.duration} label={visualCurveFields[key][0]} start={view.at - groupAt} zoom={zoom} labelWidth={labelWidth} onSeek={at => onSeek(groupAt + at)} onChange={next => !!run('编辑组合关键帧', (draft, graph) => setCompositionCurve(draft, graph, nodeId, view.object.instanceId, key, next), true)} />
  </div>);
  const toolbar = <div className="timeline-toolbar composition-tools">
    <TimelineCreateMenu onCreate={content => void add(content)} />
    {!!selectionIds.length && <button className="small-button" onClick={makeGroup}><Layers size={14} aria-hidden="true" />制作组合{selectionIds.length > 1 ? `（${selectionIds.length}）` : ''}</button>}
    <button className="icon-button" aria-label="复制组合片段" title={`复制${selectionIds.length > 1 ? ` ${selectionIds.length} 个` : ''}片段 · Ctrl+D`} disabled={!selectionIds.length || model.children.length + selectionIds.length > 128} onClick={duplicate}><Copy size={15} /></button>
    <button className="icon-button" aria-label="删除组合片段" title="删除片段 · Delete" disabled={!selected} onClick={remove}><Trash2 size={15} /></button>
    <TimelineToolToggle icon={Magnet} label="吸附" name="组合时间轴吸附" checked={snapping} onChange={setSnapping} title="播放头和片段靠近剪辑点时吸附；按住 Shift 暂时关闭" />
    <TimelineToolToggle icon={Diamond} label="关键帧" name="显示组合关键帧" checked={showFrames} onChange={setShowFrames} title="显示当前对象的关键帧轨道" />
    <TimelineToolToggle icon={ScanEye} label="隔离预览" name="隐藏不相关内容" checked={hideUnrelated} onChange={setHideUnrelated} title="预览时隐藏当前组合以外的内容" />
    <LaneDensityButton {...laneDensity} />
    {(hiddenIds.length > 0 || soloIds.length > 0) && <button className="small-button" onClick={() => { setHiddenIds([]); setSoloIds([]); }}>恢复全部预览</button>}
    <TimelineReviewTools key={reviewScope} review={review} />
    <div className="composition-view-tools"><TimelineTimeOutput clock={clock} offset={groupAt} duration={duration} /><TimelineZoomTools scope="composition" zoom={zoom} autoFit={autoFit} onFit={fit} onZoom={changeZoom} /></div>
  </div>;
  const tracks = <div className="timeline-scroll composition-scroll" ref={surface} tabIndex={0} aria-label="组合轨道画布" data-lane-density={laneDensity.compact ? 'compact' : 'standard'} data-zoom={zoom}
    onPointerMove={event => { if (gesture.current?.pointerId === event.pointerId) { pointer.current = { x: event.clientX, y: event.clientY, shift: event.shiftKey }; dragFrame.schedule(); } }} onPointerUp={finish}
    onKeyDownCapture={event => {
      if (!onTogglePlayback || !timelineSpaceShortcut(event)) return;
      event.preventDefault(); event.stopPropagation();
      if (!event.repeat && !gesture.current && !scrub.current) onTogglePlayback?.();
    }}
    onKeyDown={event => {
      if (review.onKeyDown(event)) return;
      if (event.defaultPrevented || event.nativeEvent.isComposing || (event.target as Element).closest('button, summary, input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="slider"]')) return;
      if (gesture.current || scrub.current) return;
      const focused = (event.target as Element).closest<HTMLElement>('.composition-track-clip')?.dataset.instanceId;
      if (focused && !selectionIds.includes(focused)) return;
      if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); event.stopPropagation(); remove(); }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'd') { event.preventDefault(); event.stopPropagation(); duplicate(); }
    }}
    onDragOver={event => { if (['application/vns-asset', 'application/vns-character', 'application/vnd.vns-composition-object', 'application/vns-blueprint', 'application/vns-timeline'].some(type => event.dataTransfer.types.includes(type))) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; } }}
    onDrop={event => {
      const assetId = event.dataTransfer.getData('application/vns-asset'), characterId = event.dataTransfer.getData('application/vns-character'), content = event.dataTransfer.getData('application/vnd.vns-composition-object'), resourceId = (event.dataTransfer.getData('application/vns-blueprint') || event.dataTransfer.getData('application/vns-timeline'));
      if (!assetId && !characterId && !content && !resourceId) return;
      event.preventDefault(); event.stopPropagation();
      const at = seconds(atPointer(event.clientX));
      if (characterId) add('image', undefined, at, characterId);
       else if (assetId) { const asset = project.assets.find(item => item.id === assetId); if (asset?.kind === 'image' || asset?.kind === 'video') void add(asset.kind, assetId, at); else onNotice('声音请添加到外层时间轴的音频轨道。'); }
      else if (['image', 'video', 'text', 'solid', 'group', 'particles'].includes(content)) add(content as VisualObject['content'], undefined, at);
      else if (projectGraphs(project).some(item => item.id === resourceId && item.visualComposition)) addResource(resourceId, at);
    }}>
    <div className="composition-grid" style={{ width: Math.max(labelWidth + extent.current * zoom + 20, labelWidth + 100), '--composition-label-width': labelWidth + 'px', '--composition-tick': rulerScale.spacing + 'px' } as CSSProperties} {...controller.events} onPointerDown={event => {
      if ((event.target as Element).closest('.composition-track-head, .composition-track-clip, .composition-property-row, .composition-layer-heading')) return;
      controller.events.onPointerDown(event);
    }}>
      <div className="composition-ruler-main"><span className="composition-layer-heading"><strong title="上方图层在前">图层</strong><small>{selectedLayersOnly ? `${selectionIds.length} / ${model.children.length}` : model.children.length}</small>
        <button type="button" className="composition-layer-filter" aria-label="只看所选图层" aria-pressed={selectedLayersOnly} disabled={!selectionIds.length} title={selectedLayersOnly ? '显示全部图层' : selectionIds.length ? '只在轨道列表显示所选图层，不影响预览' : '先选择要查看的图层'} onClick={() => { if (!gesture.current && !scrub.current) setFilterScope(selectedLayersOnly ? undefined : navigationScope); }}><ListFilter size={13} aria-hidden="true" />{selectedLayersOnly ? '显示全部' : '只看所选'}</button>
      </span><TimelineReviewMarkers review={review} labelWidth={labelWidth} zoom={zoom} /><TimelineRulerTicks labelWidth={labelWidth} end={extent.current} scale={rulerScale} />
        <TimelinePlayhead controller={controller} label="组合播放头" labelWidth={labelWidth} clock={clock} offset={groupAt} zoom={zoom} extent={extent.current} end={visibleEnd} onSeek={seekLocal} />
      </div>
      <div className="composition-visible-end" style={{ left: labelWidth + visibleEnd * zoom }} title="组合可见区间结束" />
      {!selected && frames(model.group)}
      {model.children.map((child, index) => {
        const id = child.object.instanceId, startAt = child.at - groupAt, duration = child.action.duration, active = selectionIds.includes(id);
        if (selectedLayersOnly && !active) return null;
        const locked = lockedDurations.has(id);
        const kind = visualLaneKind(child.action), width = Math.max(1, duration * zoom), size = laneClipSize(width);
        const imageSource = child.action.content === 'image' && child.action.assetId ? assetUrl(child.action.assetId) : undefined;
        return <Fragment key={id}><div className={'composition-track-row' + (active ? ' selected' : '') + (dropId === id ? ' drop-target' : '') + (!childVisible(id) ? ' preview-hidden' : '')} data-instance-id={id}
          onDragOver={event => { if (!selectedLayersOnly && event.dataTransfer.types.includes('application/vns-composition-track')) { event.preventDefault(); event.stopPropagation(); setDropId(id); } }}
          onDrop={event => {
            const from = event.dataTransfer.getData('application/vns-composition-track'); if (!from || selectedLayersOnly) return;
            event.preventDefault(); event.stopPropagation(); setDropId(undefined);
            if (from !== id) run('调整组合图层顺序', (draft, graph) => reorderCompositionChild(draft, graph, nodeId, groupId, from, index), true);
          }}>
          <div className="composition-track-head">
            <button className="composition-track-grip" disabled={selectedLayersOnly} draggable={!selectedLayersOnly} aria-label={'拖动图层 ' + child.object.name} title={selectedLayersOnly ? '显示全部图层后可调整顺序' : '上下拖动调整图层顺序'} onDragStart={event => { if (selectedLayersOnly) { event.preventDefault(); return; } event.dataTransfer.setData('application/vns-composition-track', id); event.dataTransfer.effectAllowed = 'move'; }} onDragEnd={() => setDropId(undefined)}><span className="lane-index" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span><GripVertical size={14} /></button>
            <button className="composition-track-label" title={`${child.object.name} · ${contentNames[child.object.content]}`} aria-label={'选择片段 ' + child.object.name} onClick={event => select(child, event.ctrlKey || event.metaKey || event.shiftKey)} onDoubleClick={() => open(child)}><strong>{child.object.name}</strong></button>
            <TrackPreviewControls name={child.object.name} hidden={hiddenIds.includes(id)} solo={soloIds.includes(id)} onHidden={() => setHiddenIds(items => items.includes(id) ? items.filter(item => item !== id) : [...items, id])} onSolo={() => setSoloIds(items => items.includes(id) ? items.filter(item => item !== id) : [...items, id])} />
            {child.object.content === 'group' ? <button className="composition-enter" aria-label={'进入组合 ' + child.object.name} onClick={() => open(child)}>进入</button> : <div className="composition-order">{([-1, 1] as const).map(direction => <button key={direction} aria-label={(direction < 0 ? '上移图层 ' : '下移图层 ') + child.object.name} disabled={selectedLayersOnly || index + direction < 0 || index + direction >= model.children.length} onClick={() => run('调整组合图层顺序', (draft, graph) => reorderCompositionChild(draft, graph, nodeId, groupId, id, index + direction))}>{direction < 0 ? <ArrowUp size={11} /> : <ArrowDown size={11} />}</button>)}</div>}
          </div>
          <div role="button" tabIndex={0} className={'composition-track-clip content-' + child.object.content + (active ? ' selected' : '') + (child.until <= child.at ? ' outside' : '')} aria-label={'组合片段 ' + child.object.name} aria-pressed={active} data-instance-id={id} data-clip-kind={kind} data-clip-size={size} data-start={startAt} data-duration={duration} style={{ left: labelWidth + startAt * zoom, width }} title={`${child.object.name} · ${startAt.toFixed(2)}–${(startAt + duration).toFixed(2)} 秒；拖动移动，两端调整时长${child.object.content === 'group' ? '，双击进入组合' : ''}`}
            onPointerDown={event => begin(event, child)}
            onDoubleClick={event => { event.stopPropagation(); open(child); }}
            onContextMenu={event => { event.preventDefault(); event.stopPropagation(); if (gesture.current || scrub.current) return; if (!selectionIds.includes(id)) select(child); setContext({ x: event.clientX, y: event.clientY, id, focusTarget: event.currentTarget }); }}
            onKeyDown={event => {
              if (event.target !== event.currentTarget || gesture.current || scrub.current || event.nativeEvent.isComposing) return;
              if (timelineContextShortcut(event)) {
                event.preventDefault(); event.stopPropagation();
                const bounds = event.currentTarget.getBoundingClientRect();
                if (!selectionIds.includes(id)) select(child);
                setContext({ x: bounds.left, y: bounds.bottom, id, focusTarget: event.currentTarget });
              } else if (event.key === 'Enter' || event.code === 'Space') {
                event.preventDefault(); event.stopPropagation(); if (event.repeat) return;
                if (event.code === 'Space') select(child, event.ctrlKey || event.metaKey || event.shiftKey);
                else open(child);
              } else if (active && !event.ctrlKey && !event.metaKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
                event.preventDefault(); event.stopPropagation();
                // Copy can replace the selection before the next animation frame
                // moves focus. Never edit the old DOM row in that interval.
                const delta = (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 1 : .1);
                if (!event.altKey) run('移动组合片段', (draft, graph) => moveCompositionSelection(draft, graph, nodeId, groupId, selectionIds, delta), true);
                else if (selectionIds.length === 1 && !locked) timing(id, { duration: Math.max(.05, seconds(child.action.duration + delta)) });
              }
            }}>
            {!locked && <i className="composition-trim start" data-trim="start" aria-label={'调整片段起点 ' + child.object.name} title="调整开始时间" />}
            {imageSource && <span className="timeline-clip-thumbnails" aria-hidden="true" data-thumbnail-asset={child.action.assetId} style={{ backgroundImage: `url(${JSON.stringify(imageSource)})` }} />}
            {child.object.content === 'video' && child.action.assetId && <TimelineVideoThumbnail src={assetUrl(child.action.assetId)} offset={child.action.mediaOffset} duration={duration} loop={child.action.loop} start={startAt} />}
            {size === 'full' && child.object.content === 'solid' && <span className="composition-swatch" style={{ background: child.action.color }} />}
            <LaneClipCaption kind={kind} name={child.action.content === 'text' ? child.action.text || child.object.name : child.object.name} duration={duration} size={size} outside={child.until <= child.at} members={child.action.content === 'group' ? child.action.children?.length ?? 0 : undefined} />
            {!locked && <i className="composition-trim end" data-trim="end" aria-label={'调整片段终点 ' + child.object.name} title="调整结束时间" />}
          </div>
        </div>{active && frames(child)}</Fragment>;
      })}
      {!model.children.length && <div className="composition-empty">从左侧拖入图片或角色，或添加文字。</div>}
      <div className="composition-tail" />
      <TimelinePlayheadLine className="composition-playhead" labelWidth={labelWidth} clock={clock} offset={groupAt} zoom={zoom} />
      <div key={reviewScope} ref={controller.hoverRef} className="timeline-scrub-guide" aria-hidden="true" hidden />
    </div>
  </div>;
  const inspectorKind = selectionIds.length > 1 ? 'multiple' : visualLaneKind(target.object);
  const properties = <section ref={inspector} tabIndex={-1} className="timeline-inspector composition-inspector" data-inspector-kind={inspectorKind} aria-label="组合片段属性">
    <TimelineInspectorHeading kind={inspectorKind} title={inspectorKind === 'multiple' ? `已选择 ${selectionIds.length} 个片段` : selected ? laneTypes[inspectorKind][0] + '片段' : '当前组合'} name={selectionIds.length > 1 ? undefined : { label: '组合片段名称', value: target.object.name, maxLength: 120, onChange: name => run('重命名组合片段', (draft, graph) => patchCompositionObject(draft, graph, nodeId, target.object.instanceId, { name })) }}>
      {selected && <button type="button" className="icon-button" aria-label="选择当前组合" title="选择当前组合" onClick={() => { setSelectedId(undefined); setSelectedIds([]); }}><CornerLeftUp size={15} /></button>}
    </TimelineInspectorHeading>
    {selectionIds.length > 1 ? <div className="timeline-selection-summary" role="group" aria-label="组合多选操作">
      <div className="field-row"><button className="small-button" disabled={model.children.length + selectionIds.length > 128} onClick={duplicate}><Copy size={15} />复制 {selectionIds.length} 个片段</button><button className="small-button" onClick={makeGroup}><Layers size={15} />制作组合</button><button className="small-button danger-text" onClick={remove}><Trash2 size={15} />删除所选</button></div>
    </div> : <>
    <div className="timeline-timing-fields">{selected && <label>开始（秒）<NumberInput aria-label="组合片段开始时间" value={seconds(target.at - groupAt)} step={.1} onChange={event => timing(target.object.instanceId, { startAt: Math.max(0, Number(event.target.value)) })} /></label>}
    <TimelineVariableTarget key={target.object.instanceId} fieldKey="duration" action={visualVariables?.variableAction('duration')}><label><span>时长（秒）</span><NumberInput aria-label="组合片段时长" disabled={lockedDurations.has(target.object.instanceId)} value={seconds(target.action.duration)} step={.1} onChange={event => timing(target.object.instanceId, { duration: Math.max(.05, Number(event.target.value)) })} /></label></TimelineVariableTarget></div>
    {!visible && <div className="composition-visibility-note">{target.until <= target.at ? <><span>片段超出组合可见范围</span>{selected && <button onClick={() => { timing(selected.object.instanceId, { startAt: 0 }); onSeek(groupAt + .01); }}>移到开头</button>}</> : <button onClick={() => onSeek(target.at + Math.min(.05, (target.until - target.at) / 2))}>定位到片段</button>}</div>}
    {visualVariables && <VisualClipInspector key={target.object.instanceId} project={project} graph={graph} view={target} {...visualVariables} assetUrl={assetUrl} clock={clock} showLocate={false} onSeek={onSeek}
      onRegionTabChange={onRegionTabChange} onRegionChange={onRegionChange}
      onChange={patch => run('编辑组合片段属性', (draft, graph) => patchCompositionObject(draft, graph, nodeId, target.object.instanceId, patch))}
      onPose={(key, value) => run('调整组合画面', (draft, graph) => setCompositionPose(draft, graph, nodeId, target.object.instanceId, getTime(), { [key]: value }))}
      onKeyframe={key => { if (run('切换组合关键帧', (draft, graph) => toggleCompositionKeyframe(draft, graph, nodeId, target.object.instanceId, getTime(), key), true)) setShowFrames(true); }}
      onVariableMode={(field, mode) => run('设置变量关键帧模式', (draft, graph) => setCompositionVariableMode(draft, graph, nodeId, target.object.instanceId, field.path, mode), true)}
      onEditCurve={(key, frames) => !!run('编辑组合关键帧', (draft, graph) => setCompositionCurve(draft, graph, nodeId, target.object.instanceId, key, frames), true)}
      onEffects={(next, separate) => run('编辑组合动画与效果', (draft, graph) => editCompositionEffects(draft, graph, nodeId, target.object.instanceId, next), separate)}
      onParameterValue={(field, value) => run('编辑组合片段属性', (draft, graph) => setCompositionField(draft, graph, nodeId, target.object.instanceId, field.path, value))}
      onRemoveParameter={target.object.compositionId ? undefined : id => run('移除组合变量', (draft, graph) => removeCompositionParameter(draft, graph, nodeId, target.object.instanceId, id))}
      onRenameParameter={target.object.compositionId ? undefined : (id, name) => run('重命名组合变量', (draft, graph) => renameCompositionParameter(draft, graph, nodeId, target.object.instanceId, id, name))}
      onOpen={target.object.compositionId ? () => onOpenResource(target.object.compositionId!) : selected ? () => open(selected) : undefined} onSave={() => saveGroup()} onResource={() => onOpenResource(target.object.compositionId!)} onDetach={() => run('转为本地组合', (draft, graph) => detachCompositionResource(draft, graph, nodeId, target.object.instanceId))}
      onGlyphParticles={() => { const result = run('生成字形粒子', (draft, graph) => addCompositionGlyphParticles(draft, graph, nodeId, groupId, target.object.instanceId), true); if (result) { setSelectedId(result.value); setSelectedIds([result.value]); } }} />}
    </>}
  </section>;
  const contextChild = model.children.find(child => child.object.instanceId === context?.id);
  return <div className="composition-workspace" aria-label="组合剪辑工作区" data-group-id={groupId}>
    <nav className="composition-breadcrumbs" aria-label="组合编辑路径"><button onClick={back}><ArrowLeft size={15} />返回上层</button><button onClick={onExit}>{graph.name}</button>{model.group.trail.map((item, index) => <Fragment key={item.instanceId}><ChevronRight size={13} /><button aria-current={index === model.group.trail.length - 1 ? 'location' : undefined} onClick={() => { if (index === model.group.trail.length - 1) { setSelectedId(undefined); setSelectedIds([]); } else onNavigate(item.instanceId); }}>{item.name}</button></Fragment>)}</nav>
    {context && contextChild && <TimelineContextMenu point={context} onClose={() => setContext(undefined)} label="片段右键菜单"><ClipMenuItems onSeek={() => { onSeek(contextChild.at + .01); setContext(undefined); }} onProperties={() => { select(contextChild); setContext(undefined); inspector.current?.focus(); }} onDuplicate={() => { duplicate(); setContext(undefined); }} onGroup={makeGroup} onEnter={contextChild.object.content === 'group' ? () => { open(contextChild); setContext(undefined); } : undefined} onSave={contextChild.object.content === 'group' ? () => saveGroup(contextChild.object.instanceId) : undefined} onRemove={() => { remove(); setContext(undefined); }} /></TimelineContextMenu>}
    <CompositionEditingContext.Provider value={previewEditing}>
      <PerformanceDock previewTitle={graph.name} minimumTimelineHeight={300} panels={{ library: <PerformanceLibrary project={project} commit={commit} assetUrl={assetUrl} insideComposition currentGraphId={graph.id} {...libraryActions} />, preview: <div className="timeline-preview">{preview}</div>, timeline: <>{toolbar}{tracks}</>, inspector: properties }} />
    </CompositionEditingContext.Provider>
  </div>;
}
