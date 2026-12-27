import { previewTimelineDrag } from '../core/timeline-drag-preview';
import { projectGraphs } from '../core/project-resources';
import { editTimelineProject } from '../core/timeline-edit-validation';
import type { BlueprintSelection } from '../core/ai-selection';
import { audioClipFields, patchAudioClipNode, createAudioClip, syncAudioClipPins, type AudioClip } from '../core/audio-clip';
import { assertTimelineParticleDefault } from '../core/particle-variable-values';
import { readAudioDuration, readVideoDuration } from './audio-metadata';
import { TimelineAudioClipEditor } from './TimelineAudioClipEditor';
import { replaceChapterWithTimeline } from '../core/chapter-timeline';
import { ActionEditor } from './Inspector';
import { setAfterOffsetCurve, nodeAfterOffsets, afterOffsetDuration, moveOffsetTimelineFrames, setMoveOffsetTimelineFrames, supportsEntranceOffsets } from '../core/move-offsets';
import { EntranceOffsetsEditor, entranceOffsetFields } from './EntranceOffsetsEditor';
import { measureChapterText } from './chapter-text-layout';
import { timelineForNode, useTimelineDefault } from '../core/timeline-component';
import { visualInstancePath } from '../core/visual-selection';
import { PropertyFrameTimeline } from './PropertyFrameTimeline';
import { PerformanceKeyframeMarkers } from './PerformanceKeyframeMarkers';
import { editPerformanceKey } from './performance-keyframe-authoring';
import { movedFrameLast } from '../core/timeline-keyframe-edit';
import { LifetimeSpan } from './LifetimeSpan';
import { TimelineLifetimeHead } from './TimelineLifetimeHead';
import { timelineLifetimeLanes, toggleLifetimeLane, visibleLifetimeLanes, type TimelineLifetimeLane } from '../core/timeline-lifetime-lanes';
import { actorAnimationDuration, actorCurveProperties } from '../core/actor-animation';
import { timelinePreviewFilter } from '../core/timeline-preview-filter';
import { cameraAnimationDuration } from '../core/camera-animation';
import { createCharacterVisualObject, createVisualObject, syncVisualPins, patchVisualClipNode, visualCurveFields, visualKeyframeTimes, type VisualCurveProperty } from '../core/visual-object';
import { TimelineKeyframes } from './TimelineKeyframes';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type PointerEvent, type KeyboardEvent, type CSSProperties } from 'react';
import { ArrowUp, ArrowDown, GripVertical, Layers, ListPlus, ListTree, Magnet, Scissors, Settings2, Trash2, Workflow } from 'lucide-react';
import { makeId, effectiveCharacter, actionSchema, type BlueprintGraph, type BlueprintNode, type BlueprintValue, type Project, type VisualObject } from '../core/model';
import { blueprintNodeDefaults, blueprintCatalog, callablePins, connectBlueprintPins } from '../core/blueprint';
import { validBlueprintTaskValue } from '../core/blueprint-tasks';
import { blueprintFromPerformance, savedBlueprintAction, rawSavedBlueprintAction } from '../core/blueprint-authoring';
import { chapterCompositionBlueprint } from '../core/chapter-composition-blueprint';
import { timelineNodeActions, insertTimelineAction, addTimelineActorAnimation, arrangePerformanceTimeline, performanceTimeline, performanceLifetimes, setTimelineActorEnd, moveTimelineActorLifetime, editTimelineVisualLifetime, timelinePropertyObject, timelineCommandTypes, type TimelineCommandType, type TimelineClip } from '../core/performance-timeline';
import { appendTimelineActorMotion } from '../core/performance-timeline';
import { BlueprintNodeFields } from './BlueprintNodeFields';
import { TimelineNodeParameters, TimelinePublicParameters } from './TimelineNodeParameters';
import { BlueprintNameField } from './BlueprintNaming';
import { NumberInput } from './NumberInput';
import type { Commit } from './editor';
import type { AssetUrl } from './StageEditor';
import { PerformanceLibrary, type PerformanceLibraryActions } from './PerformanceLibrary';
import { PerformanceDock } from './PerformanceDock';
import { moveTimelineSelection, placeTimelineClip, trimTimelineClip, trimTimelineClipLeft } from '../core/timeline-editing';
import { splitTimelineMedia, timelineMediaSplitReason } from '../core/timeline-media-split';
import { CompositionWorkspace } from './CompositionWorkspace';
import { AudioWaveform } from './AudioWaveform';
import { CompositionEditingContext } from './CompositionEditingContext';
import type { VisualEditing } from './VisualObjectPreview';
import { useStableCallbacks } from './useStableCallbacks';
import { compositionObject, editCompositionEffects, patchCompositionObject, setCompositionCurve, setCompositionField, setCompositionParticleRegion, setCompositionPose, setCompositionVariableMode, toggleCompositionKeyframe } from '../core/composition-timeline';
import { addCompositionGlyphParticles, detachCompositionResource, duplicateTimelineSelection, groupTimelineSelection, insertCompositionResource, removeCompositionParameter, renameCompositionParameter, saveCompositionResource } from '../core/composition-authoring';
import { VisualClipInspector, useClipParticleRegion, useVisualClipVariableControls } from './VisualClipInspector';
import { TimelineVariableTarget } from './TimelineVariableLabel';
import { exposeTimelineVariable, exposeVisualClipVariable } from './timeline-variable-authoring';
import { timelineVariableActions } from '../core/timeline-parameter-browser';
import { ClipMenuItems, TimelineContextMenu, TimelineCreateMenu } from './TimelineCreateMenu';
import { TrackPreviewControls } from './TrackPreviewControls';
import { TimelineVideoThumbnail } from './TimelineVideoThumbnail';
import { LaneClipCaption, LaneDensityButton, TimelineToolToggle, laneClipSize, laneTypes, timelineLaneKind, useLaneDensity, visualLaneKind } from './TimelineLaneVisuals';
import { TimelineInspectorHeading, type TimelineInspectorKind } from './TimelineInspectorHeading';
import { releaseTimelinePointer, useTimelineGestureCancellation, type TimelinePointerCapture } from './useTimelineGestureCancellation';
import { TimelineReviewMarkers, TimelineReviewTools } from './TimelineReviewTools';
import { TimelinePlayhead, TimelinePlayheadLine, useTimelineScrub, type TimelineScrubCapture } from './TimelinePlayhead';
import type { TimelinePreviewClock } from '../core/timeline-preview-clock';
import { TimelineTimeOutput, useTimelineValue } from './TimelineClock';
import { TimelineRulerTicks } from './TimelineRulerTicks';
import { TimelineZoomTools } from './TimelineZoomTools';
import { timelineRulerScale } from '../core/timeline-ruler';
import { useTimelineReviewRange } from './useTimelineReviewRange';
import { useTimelineDragFrame } from './TimelineDragFrame';
import { timelineContextShortcut, timelineSpaceShortcut } from './TimelineKeyboard';

type TimelineDragMode = 'move' | 'left' | 'right' | 'fadeIn' | 'fadeOut';
type TimelinePosition = { at: number; duration: number; trackId: string; offset?: number; fadeIn?: number; fadeOut?: number; clips?: TimelineClip[]; laneTops?: ReadonlyMap<string, number> };
type TimelineCapture = TimelinePointerCapture;
type PropertyLaneOwner = { nodeId: string; instanceId?: string };
type LaneAnchor = TimelineCapture & { project: Project; graphId: string; keptOwner?: PropertyLaneOwner; deferredNodeId?: string };
const propertyKey = (owner: PropertyLaneOwner) => `${owner.nodeId}/${owner.instanceId ?? ''}`;

function rowsByTrack<Row>(rows: readonly Row[], getTrack: (row: Row) => string | undefined) {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const id = getTrack(row); if (!id) continue;
    const group = groups.get(id);
    if (group) group.push(row); else groups.set(id, [row]);
  }
  return groups;
}

function readLaneTops(surface: HTMLElement | null) {
  return new Map(Array.from(surface?.querySelectorAll<HTMLElement>('.timeline-track[data-track-id]') ?? [], row => [row.dataset.trackId!, row.getBoundingClientRect().top] as const));
}

function laneAtPointer(laneTops: ReadonlyMap<string, number>, clientY: number) {
  let target: string | undefined;
  for (const [id, top] of laneTops) {
    if (clientY < top) return target ?? id;
    target = id;
  }
  return target;
}

function patchMediaFade(graph: BlueprintGraph, node: BlueprintNode, key: 'fadeIn' | 'fadeOut', value: number) {
  const action = savedBlueprintAction(node);
  const pinId = (action?.kind === 'audioClip' ? 'clip_' : 'object_') + key;
  const link = graph.links.find(item => item.toNodeId === node.id && item.toPinId === pinId);
  const input = graph.nodes.find(item => item.id === link?.fromNodeId);
  if (link) {
    const pin = input?.type === 'getInput' ? graph.exposedInputs.find(item => item.id === input.properties.inputId) : undefined;
    if (!pin) throw new Error('淡入淡出由计算连线控制，请在蓝图中修改。');
    pin.defaultValue = value;
  } else if (action?.kind === 'audioClip') patchAudioClipNode(node, { [key]: value });
  else if (action?.kind === 'visual' && action.content === 'video') patchVisualClipNode(node, { [key]: value });
}

function TimelineSplitButton({ clock, reasonAt, busy, onSplit }: { clock: TimelinePreviewClock; reasonAt: (time: number) => string | undefined; busy: boolean; onSplit: () => void }) {
  const reason = useTimelineValue(clock, reasonAt);
  return <span title={reason ?? '在播放头处分割（Ctrl+B）'}><button type="button" className="small-button" aria-label="在播放头处分割" aria-description={reason} aria-keyshortcuts="Control+B Meta+B" disabled={!!reason || busy} onClick={onSplit}><Scissors size={14} aria-hidden="true" /></button></span>;
}

function TimelineFilteredPreview({ clock, filter, editing, children }: { clock: TimelinePreviewClock; filter: ReturnType<typeof timelinePreviewFilter>; editing: VisualEditing; children: ReactNode }) {
  const boundary = useTimelineValue(clock, time => filter?.boundary(time) ?? 0);
  const value = useMemo(() => filter ? { ...editing, ...filter.scene(boundary) } : editing, [filter, boundary, editing]);
  return <CompositionEditingContext.Provider value={value}>{children}</CompositionEditingContext.Provider>;
}

export function PerformanceTimeline({ project, graph, model, commit, assetUrl, clock, onBlueprint, onOpenTimeline, onNotice, preview, onActiveSelection, focus, onPreviewProject, onTogglePlayback }: {
  model: ReturnType<typeof performanceTimeline>;
  onTogglePlayback?: () => void;
  onPreviewProject?: (project?: Project) => void;
  focus?: {graphId:string;nodeId?:string;objectInstanceId?:string;request:number};
  onActiveSelection?: (selection?:BlueprintSelection)=>void;
  project: Project; graph: BlueprintGraph; commit: Commit; assetUrl: AssetUrl; clock: TimelinePreviewClock;
  onBlueprint: () => void; onOpenTimeline?: (id: string, callNodeId?: string) => void; onNotice: (text: string) => void; preview?: ReactNode;
}) {
  const { getTime, seek: onSeek } = clock;
  const laneDensity = useLaneDensity();
  const clipsByTrack = useMemo(() => rowsByTrack(model.clips, clip => clip.trackId), [model]);
  const nodesById = useMemo(() => new Map(graph.nodes.map(node => [node.id, node])), [graph.nodes]);
  const graphsById = useMemo(() => new Map(projectGraphs(project).map(item => [item.id, item])), [project]);
  const [showLifetimes, setShowLifetimes] = useState(false);
  const [expandedLifetimes, setExpandedLifetimes] = useState<ReadonlySet<string>>(() => new Set());
  const lifetimes = useMemo(() => showLifetimes ? performanceLifetimes(project, graph, model) : [], [showLifetimes, project, graph, model]);
  const lifetimeLanes = useMemo(() => timelineLifetimeLanes(lifetimes, new Set(graph.nodes.filter(node => node.type === 'callFunction').map(node => node.id))), [lifetimes, graph.nodes]);
  const lifetimesByTrack = useMemo(() => {
    const owners = new Map(model.clips.map(clip => [clip.nodeId, clip.trackId]));
    return rowsByTrack(visibleLifetimeLanes(lifetimeLanes, expandedLifetimes), lane => owners.get(lane.row.nodeId));
  }, [model, lifetimeLanes, expandedLifetimes]);
  const [composition, setComposition] = useState<{ projectId: string; graphId: string; nodeId: string; groupId: string; selectedId?: string }>();
  const activeComposition = composition?.projectId === project.id && composition.graphId === graph.id ? composition : undefined;
  const [selected, setSelected] = useState<string>();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const selectionIds = () => model.clips.filter(clip => selectedIds.length ? selectedIds.includes(clip.nodeId) : clip.nodeId === selected).map(clip => clip.nodeId);
  const [hiddenTracks, setHiddenTracks] = useState<string[]>([]);
  const [soloTracks, setSoloTracks] = useState<string[]>([]);
  const [hideEmptyTracks, setHideEmptyTracks] = useState(false);
  const emptyTrackCount = model.tracks.length - clipsByTrack.size;
  const emptyTracksCollapsed = hideEmptyTracks && emptyTrackCount > 0 && clipsByTrack.size > 0;
  useEffect(() => { setSelectedIds([]); setHiddenTracks([]); setSoloTracks([]); setHideEmptyTracks(false); }, [project.id, graph.id]);
  const trackVisible = (id: string) => !hiddenTracks.includes(id) && (!soloTracks.length || soloTracks.includes(id));
  const [nestedSelection, setNestedSelection] = useState<{ nodeId: string; instanceId: string }>();
  const [pinnedProperties, setPinnedProperties] = useState<PropertyLaneOwner[]>([]);
  const [laneAnchor, setLaneAnchor] = useState<LaneAnchor>();
  const pendingSelectionSeek = useRef<{ graphId: string; nodeId: string; model: typeof model } | undefined>(undefined);
  const selectObject = (id: string | undefined, instanceId?: string) => {
    pendingSelectionSeek.current = undefined;
    setSelected(id); setSelectedIds(id ? [id] : []); setNestedSelection(id && instanceId ? { nodeId: id, instanceId } : undefined);
    setParameters(false);
  };
  const selectRoot = (id: string | undefined) => {
    selectObject(id);
    const clip = model.clips.find(item => item.nodeId === id);
    if (id && !clip) pendingSelectionSeek.current = { graphId: graph.id, nodeId: id, model };
    else if (clip && clip.duration > 0 && (getTime() < clip.at || getTime() >= clip.at + clip.duration)) onSeek(clip.at + Math.min(.01, clip.duration / 2));
  };
  const selectMultiple = (id: string) => { pendingSelectionSeek.current = undefined; const next = selectedIds.includes(id) ? selectedIds.filter(item => item !== id) : [...selectedIds, id]; setSelectedIds(next); setSelected(next.at(-1)); setNestedSelection(undefined); setParameters(false); };
  useEffect(() => {
    const available = new Set(model.clips.map(clip => clip.nodeId)), pending = pendingSelectionSeek.current;
    if (pending) {
      if (pending.graphId !== graph.id || pending.nodeId !== selected) pendingSelectionSeek.current = undefined;
      else {
        const added = model.clips.find(clip => clip.nodeId === pending.nodeId);
        if (added) { pendingSelectionSeek.current = undefined; onSeek(added.at + Math.min(.01, added.duration / 2)); }
        else if (pending.model !== model) pendingSelectionSeek.current = undefined;
        else available.add(pending.nodeId);
      }
    }
    const valid = selectedIds.filter(id => available.has(id));
    if (valid.length !== selectedIds.length) setSelectedIds(valid);
    if (selected && !available.has(selected)) { setSelected(valid.at(-1)); setNestedSelection(undefined); }
    setPinnedProperties(items => items.some(item => !available.has(item.nodeId)) ? items.filter(item => available.has(item.nodeId)) : items);
    const tracks = new Set(model.tracks.map(track => track.id));
    setHiddenTracks(items => items.some(id => !tracks.has(id)) ? items.filter(id => tracks.has(id)) : items);
    setSoloTracks(items => items.some(id => !tracks.has(id)) ? items.filter(id => tracks.has(id)) : items);
  }, [model, selected, selectedIds]);
  const [zoom, setZoom] = useState(100);
  const rulerScale = useMemo(() => timelineRulerScale(zoom), [zoom]);
  const [autoFit, setAutoFit] = useState(true);
  const viewExtent = useRef({ graphId: graph.id, end: 5 });
  const [parameters, setParameters] = useState(false);
  const [detailRequest, setDetailRequest] = useState(0);
  const openDetails = (id: string, instanceId?: string) => {
    setComposition(undefined);
    selectObject(id, instanceId); setContext(undefined);
    setDetailRequest(request => request + 1);
  };
  const selectLifetime = (row: TimelineLifetimeLane['row'], details: boolean, afterEdit = false) => {
    const childId = row.objectPath?.length ? row.instanceId : undefined;
    (details ? openDetails : selectObject)(row.nodeId, childId);
    if (childId && !afterEdit && row.until > row.at && (getTime() < row.at || getTime() >= row.until)) onSeek(row.at + Math.min(.01, (row.until - row.at) / 2));
  };
  const openComposition = (id: string, instanceId?: string) => {
    const source = graph.nodes.find(item => item.id === id), root = source && rawSavedBlueprintAction(source);
    if (root?.kind !== 'visual' || root.content !== 'group') { openDetails(id, instanceId); return; }
    const path = instanceId ? visualInstancePath(root, instanceId) : [];
    if (!path) return;
    let object = root, parent = root;
    for (const index of path) { parent = object; object = object.children![index]; }
    const group = object.content === 'group' ? object : parent;
    if (group.compositionId) { onOpenTimeline?.(group.compositionId); return; }
    selectObject(id, instanceId); setContext(undefined);
    setComposition({ projectId: project.id, graphId: graph.id, nodeId: id, groupId: group.instanceId, selectedId: object.content === 'group' ? undefined : object.instanceId });
    const clip = model.clips.find(item => item.nodeId === id);
    const resolved = clip && timelinePropertyObject(project, graph, id, path, clip.at);
    if (resolved?.action.kind === 'visual' && (getTime() < resolved.at || getTime() >= resolved.at + resolved.action.duration)) onSeek(resolved.at + Math.min(.05, resolved.action.duration / 2));
  };
  const [context, setContext] = useState<{ x: number; y: number; trackId: string; nodeId?: string; focusTarget?: HTMLElement }>();
  useEffect(() => {
    if (!context) return;
    const close = (event: MouseEvent) => { if (!(event.target as Element).closest('.timeline-context-menu')) setContext(undefined); };
    const key = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); setContext(undefined); } };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', key); };
  }, [context]);
  const audioRequest = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => audioRequest.current?.abort(), [graph.id, project.id]);
  const [generatingChapter, setGeneratingChapter] = useState(false);
  const latestProject = useRef(project); latestProject.current = project;
  const openClipEditor = async (item: BlueprintNode) => {
    const existing = timelineForNode(project, item);
    if (existing) { onOpenTimeline?.(existing.id, item.id); return; }
    const action = rawSavedBlueprintAction(item);
    if (action?.kind === 'visual' && action.content === 'group') { openComposition(item.id); return; }
    if (item.type !== 'showChapter') { openDetails(item.id); return; }
    if (generatingChapter) return;
    setGeneratingChapter(true);
    try {
      const source = timelineNodeActions(project, graph, item).find(action => action.kind === 'chapter'); if (!source || source.kind !== 'chapter') throw new Error('无法解析当前标题参数。');
      const textLayout = await measureChapterText(project, source, assetUrl);
      if (latestProject.current !== project) throw new Error('测量期间工程已修改，请重试。');
      const opened = run('展开标题内部时间轴', (draft, target) => {
        const result = chapterCompositionBlueprint(draft, source, textLayout, { includeEmptySubtitle: target.links.some(link => link.toNodeId === item.id && link.toPinId === 'subtitle') });
        const child = replaceChapterWithTimeline(draft, target, item.id, result);
        return { id: child.id, warnings: result.warnings };
      });
      if (opened) { onNotice(opened.value.warnings.join(' ')); onOpenTimeline?.(opened.value.id, item.id); }
    } catch (error) { onNotice(error instanceof Error ? error.message : String(error)); }
    finally { setGeneratingChapter(false); }
  };
  const [drag, setDrag] = useState<TimelineCapture & { id: string; ids: string[]; clips: TimelineClip[]; project: Project; x: number; y: number; scrollLeft: number; at: number; duration: number; trackId: string; mode: TimelineDragMode; offset?: number; sourceDuration?: number; fadeIn?: number; fadeOut?: number; moved?: boolean; placement?: { delta: number; trackDelta: number } }>();
  const [position, setPosition] = useState<TimelinePosition>();
  const clipPositions = useMemo(() => position?.clips && new Map(position.clips.map(clip => [clip.nodeId, clip])), [position?.clips]);
  const [trackDrag, setTrackDrag] = useState<TimelineCapture & { id: string; index: number; project: Project; laneTops: ReadonlyMap<string, number>; scrollTop: number }>();
  const trackDragRef = useRef<typeof trackDrag>(undefined);
  const displayedTracks = useMemo(() => {
    if (!trackDrag) return model.tracks;
    const tracks = [...model.tracks], index = tracks.findIndex(track => track.id === trackDrag.id);
    if (index >= 0) { const [track] = tracks.splice(index, 1); tracks.splice(trackDrag.index, 0, track); }
    return tracks;
  }, [model.tracks, trackDrag]);
  useEffect(() => {
    if (composition) return;
    if (!onPreviewProject) return;
    const origin = drag?.project ?? trackDrag?.project;
    const movedTrack = trackDrag && model.tracks[trackDrag.index]?.id !== trackDrag.id;
    const movedClip = drag?.moved && position;
    if (!origin || origin !== project || (!movedTrack && !movedClip)) { onPreviewProject(undefined); return; }
    try {
      const clips = position?.clips ?? model.clips.map(clip => drag?.id === clip.nodeId && position ? { ...clip, ...position } : clip);
      onPreviewProject(previewTimelineDrag(origin, graph.id, (draft, target) => {
        if (drag && position && drag.mode !== 'move') {
          const source = target.nodes.find(node => node.id === drag.id)!;
          const action = savedBlueprintAction(source);
          if (drag.mode === 'fadeIn' || drag.mode === 'fadeOut') {
            patchMediaFade(target, source, drag.mode, position[drag.mode] ?? 0);
          } else if (action?.kind === 'visual') {
            source.properties.object_duration = position.duration;
            if (action.content === 'video') {
              patchVisualClipNode(source, { mediaOffset: position.offset, fadeIn: position.fadeIn, fadeOut: position.fadeOut });
            }
          } else if (action?.kind === 'audioClip') patchAudioClipNode(source, { duration: position.duration, offset: position.offset, fadeIn: position.fadeIn, fadeOut: position.fadeOut });
        }
        arrangePerformanceTimeline(draft, target, clips, displayedTracks);
      }));
    } catch { onPreviewProject(undefined); }
  }, [project, graph, drag?.id, drag?.mode, position, trackDrag?.id, trackDrag?.index, onPreviewProject, !!composition]);
  useEffect(() => () => onPreviewProject?.(undefined), [onPreviewProject, graph.id]);
  const [snapping, setSnapping] = useState(true);
  const dragRef = useRef<typeof drag>(undefined), positionRef = useRef<typeof position>(undefined);
  const pointer = useRef({ x: 0, y: 0, shift: false });
  const pan = useRef<(TimelineCapture & { x: number; y: number; left: number; top: number }) | undefined>(undefined);
  const scrubCapture = useRef<TimelineScrubCapture | undefined>(undefined);
  const surface = useRef<HTMLDivElement>(null);
  const otherGesture = () => !!(dragRef.current || trackDragRef.current || pan.current);
  const gestureActive = () => otherGesture() || !!scrubCapture.current;
  const activeAnchor = !activeComposition && laneAnchor?.project === project && laneAnchor.graphId === graph.id ? laneAnchor : undefined;
  useLayoutEffect(() => {
    if (!laneAnchor) return;
    const release = () => setLaneAnchor(current => current === laneAnchor ? undefined : current);
    const { element, pointerId } = laneAnchor;
    if (!activeAnchor || !element.isConnected) { release(); return; }
    const leave = (event: globalThis.PointerEvent) => {
      if (event.pointerId === pointerId && !gestureActive() && !element.contains(document.elementFromPoint(event.clientX, event.clientY))) release();
    };
    const cancel = (event: globalThis.PointerEvent) => { if (event.pointerId === pointerId) release(); };
    const outside = (event: Event) => { if (event.target instanceof Node && !element.contains(event.target)) release(); };
    const key = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape' || !gestureActive() && !['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) release(); };
    element.addEventListener('pointerleave', leave);
    window.addEventListener('pointercancel', cancel, true); window.addEventListener('pointerdown', outside, true); window.addEventListener('focusin', outside, true);
    window.addEventListener('keydown', key, true); window.addEventListener('blur', release);
    return () => {
      element.removeEventListener('pointerleave', leave);
      window.removeEventListener('pointercancel', cancel, true); window.removeEventListener('pointerdown', outside, true); window.removeEventListener('focusin', outside, true);
      window.removeEventListener('keydown', key, true); window.removeEventListener('blur', release);
    };
  }, [laneAnchor, activeAnchor]);
  const reviewScope = JSON.stringify([project.id, graph.id]);
  const reviewClips = useMemo(() => model.clips.map(clip => ({ id: clip.nodeId, at: clip.at, duration: clip.duration })), [model.clips]);
  const reviewSelection = useMemo(() => selectedIds.length ? selectedIds : selected ? [selected] : [], [selectedIds, selected]);
  const review = useTimelineReviewRange({ scope: reviewScope, active: !activeComposition && !model.reason, clock, limit: model.until, clips: reviewClips, selectedIds: reviewSelection, onSeek, gestureActive });
  const scrub = useTimelineScrub({ surface, capture: scrubCapture, labelWidth: 130, clock, zoom, extent: () => viewExtent.current.end, points: review.points, snapping, busy: otherGesture, onSeek });
  const cancelGestures = (keepClickTarget = false): void => {
    const captures = [dragRef.current, trackDragRef.current, pan.current];
    dragRef.current = undefined; positionRef.current = undefined; trackDragRef.current = undefined; pan.current = undefined; scrub.cancel(); dragFrame.cancel();
    if (!keepClickTarget) setLaneAnchor(undefined);
    setDrag(undefined); setPosition(undefined); setTrackDrag(undefined); onPreviewProject?.(undefined);
    captures.forEach(releaseTimelinePointer);
  };
  const cancelLatest = useRef(cancelGestures); cancelLatest.current = cancelGestures;
  useTimelineGestureCancellation(cancelGestures, () => [dragRef.current, trackDragRef.current, pan.current, scrubCapture.current], [project, graph.id, composition?.groupId]);
  const changeZoom = (next: number, clientX?: number) => {
    const element = surface.current;
    if (!element) return;
    const bounds = element.getBoundingClientRect();
    const playhead = 130 + getTime() * zoom - element.scrollLeft;
    const anchor = clientX === undefined
      ? (playhead >= 130 && playhead <= element.clientWidth ? playhead : (130 + element.clientWidth) / 2)
      : clientX - bounds.left;
    const at = (element.scrollLeft + anchor - 130) / zoom;
    setAutoFit(false); setZoom(next);
    requestAnimationFrame(() => { element.scrollLeft = 130 + at * next - anchor; });
  };
  const zoomAtPointer = useRef(changeZoom); zoomAtPointer.current = changeZoom;
  const inspectorElement = useRef<HTMLElement>(null);
  const objectDetails = useRef<HTMLDetailsElement>(null);
  useEffect(() => { inspectorElement.current?.scrollTo({ top: 0 }); }, [selected, nestedSelection?.instanceId, parameters]);
  useEffect(() => {
    if (!detailRequest) return;
    const details = objectDetails.current;
    if (details) details.open = true;
    const target = details?.querySelector('summary') ?? inspectorElement.current;
    target?.focus({ preventScroll: true });
    const inspector = inspectorElement.current;
    if (inspector && target) {
      const headerHeight = inspector.querySelector(':scope > header')?.getBoundingClientRect().height ?? 0;
      inspector.scrollTo({ top: inspector.scrollTop + target.getBoundingClientRect().top - inspector.getBoundingClientRect().top - headerHeight - 12 });
    }
  }, [detailRequest]);
  const node = selected ? nodesById.get(selected) : undefined;
  const clip = model.clips.find(clip => clip.nodeId === selected);
  const selectedAction = useMemo(() => node && savedBlueprintAction(node), [node]);
  const resolvedAudio = node && selectedAction?.kind === 'audioClip' ? model.actionsByNode.get(node.id)?.find(a=>a.kind==='audioClip') : undefined;
  const authoredVisual = useMemo(() => node && rawSavedBlueprintAction(node), [node]);
  const isNested = !!nestedSelection && nestedSelection.nodeId === selected;
  const resolvedPath = useMemo(() => isNested && authoredVisual?.kind === 'visual' ? visualInstancePath(authoredVisual, nestedSelection.instanceId) : undefined, [isNested, authoredVisual, nestedSelection]);
  const nestedPath = resolvedPath ?? [];
  const missingNested = isNested && !resolvedPath;
  let editedObject = authoredVisual?.kind === 'visual' && !missingNested ? authoredVisual : undefined;
  let editedObjectStart = clip?.at ?? 0;
  for (const index of nestedPath) { editedObject = editedObject?.children?.[index]; editedObjectStart += editedObject?.startAt ?? 0; }
  const propertyObject = useMemo(() => selected && clip && node?.type !== 'callFunction' && !missingNested ? timelinePropertyObject(project, graph, selected, nestedPath, clip.at) : undefined, [project, graph, selected, nestedSelection, clip?.at]);
  const propertyAction = propertyObject?.action;
  const groupSelected = propertyAction?.kind === 'visual' && propertyAction.content === 'group';
  const setLifetimeVisibility = (show: boolean) => {
    setShowLifetimes(show); setExpandedLifetimes(new Set());
    if (!show && isNested) selectObject(selected);
  };
  const toggleLifetime = (lane: TimelineLifetimeLane) => {
    setExpandedLifetimes(current => toggleLifetimeLane(current, lane));
    const parentPath = lane.row.objectPath ?? [];
    if (expandedLifetimes.has(lane.key) && selected === lane.row.nodeId && resolvedPath && parentPath.length < resolvedPath.length && parentPath.every((index, depth) => resolvedPath[depth] === index)) {
      selectObject(lane.row.nodeId, parentPath.length ? lane.row.instanceId : undefined);
    }
  };
  const visualView = useMemo(() => { try { return selected && clip && editedObject ? compositionObject(project, graph, selected, editedObject.instanceId, clip) : undefined; } catch { return undefined; } }, [project, graph, selected, clip, editedObject?.instanceId]);
  useEffect(() => { if (!composition) onActiveSelection?.({graphId:graph.id,nodeId:!missingNested ? node?.id : undefined,objectInstanceId:isNested && !missingNested ? nestedSelection?.instanceId : undefined}); }, [graph.id, node?.id, isNested, missingNested, nestedSelection?.instanceId, onActiveSelection, !!composition]);
  useEffect(() => () => onActiveSelection?.(undefined), [onActiveSelection]);
  const propertyIdentity = selected ? { nodeId: selected, instanceId: isNested ? nestedSelection?.instanceId : undefined } : undefined;
  const singleSelection = selectionIds().length === 1;
  const laneOwners = useMemo(() => {
    const owners = [...pinnedProperties];
    if (activeAnchor?.keptOwner) owners.push(activeAnchor.keptOwner);
    if (singleSelection && selected && !groupSelected && selected !== activeAnchor?.deferredNodeId) owners.push({ nodeId: selected, instanceId: isNested ? nestedSelection?.instanceId : undefined });
    return [...new Map(owners.map(owner => [propertyKey(owner), owner])).values()];
  }, [pinnedProperties, activeAnchor, selected, isNested, nestedSelection, singleSelection, groupSelected]);
  const propertyTargets = useMemo(() => laneOwners.flatMap(identity => {
      const source = graph.nodes.find(node => node.id === identity.nodeId), targetClip = model.clips.find(clip => clip.nodeId === identity.nodeId);
      const root = source && savedBlueprintAction(source);
      const path = identity.instanceId ? root?.kind === 'visual' ? visualInstancePath(root, identity.instanceId) : undefined : [];
      if (!source || source.type === 'callFunction' || !targetClip || !path) return [];
      const resolved = identity.nodeId === selected && identity.instanceId === (isNested ? nestedSelection?.instanceId : undefined) ? propertyObject : timelinePropertyObject(project, graph, identity.nodeId, path, targetClip.at);
      return resolved ? [{ identity, path, clip: targetClip, resolved, name: resolved.action.kind === 'visual' ? resolved.action.name : source.name }] : [];
    }), [project, graph, model, laneOwners, selected, isNested, nestedSelection, propertyObject]);
  const entranceSelected = singleSelection && !isNested && (node?.type === 'showCharacter' || authoredVisual?.kind === 'show');
  const entranceTargets = useMemo(() => laneOwners.filter(item => !item.instanceId)
    .flatMap(identity => {
      const source = graph.nodes.find(node => node.id === identity.nodeId), clip = model.clips.find(clip => clip.nodeId === identity.nodeId);
      if (!source || !clip || (clip.entranceDuration ?? clip.duration) <= 0 || !supportsEntranceOffsets(source)) return [];
      try { return actorCurveProperties.flatMap(key => { const frames = moveOffsetTimelineFrames(source, key, clip.entranceDuration ?? clip.duration); return frames?.length ? [{ identity, source, clip, key, frames }] : []; }); } catch { return []; }
    }), [laneOwners, graph, model]);
  const afterTargets = useMemo(() => laneOwners.filter(item => !item.instanceId)
    .flatMap(identity=>{
      const source=graph.nodes.find(node=>node.id===identity.nodeId),clip=model.clips.find(clip=>clip.nodeId===identity.nodeId);
      if(!source||!clip||!supportsEntranceOffsets(source))return [];
      try { const curves=nodeAfterOffsets(source), duration=afterOffsetDuration(curves);return actorCurveProperties.flatMap(key=>curves?.[key]?.length?[{identity,source,clip,key,frames:curves[key]!,duration}]:[]); } catch {return [];}
    }), [laneOwners, graph, model]);
  const propertyEnd = Math.max(0, ...propertyTargets.map(target => target.resolved.at + Math.max(0, ...Object.values(target.resolved.action.curves ?? {}).flatMap(frames => frames.map(frame => frame.at)))));

  const anchorPointerSelection = (event: PointerEvent<HTMLDivElement>) => {
    const target = (event.target as Element).closest<HTMLElement>('.timeline-clip, .lifetime-span, .timeline-lifetime-name');
    if (!target || activeAnchor?.element === target && activeAnchor.pointerId === event.pointerId) return;
    const canvas = event.currentTarget;
    const owner = singleSelection && propertyIdentity && !pinnedProperties.some(pin => propertyKey(pin) === propertyKey(propertyIdentity)) ? propertyIdentity : undefined;
    const keptOwner = owner && Array.from(canvas.querySelectorAll<HTMLElement>('[data-property-owner]')).some(row => row.dataset.propertyOwner === propertyKey(owner) && (row.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING)) ? owner : undefined;
    const toggling = event.ctrlKey || event.metaKey || event.shiftKey;
    const remaining = toggling && selectedIds.length === 2 && selectedIds.includes(target.dataset.nodeId ?? '') ? selectedIds.find(id => id !== target.dataset.nodeId) : undefined;
    const sibling = remaining && Array.from(canvas.querySelectorAll<HTMLElement>('.timeline-clip[data-node-id]')).find(element => element.dataset.nodeId === remaining);
    const deferredNodeId = sibling && sibling.parentElement !== target.parentElement && (sibling.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING) ? remaining : undefined;
    setLaneAnchor(keptOwner || deferredNodeId ? { project, graphId: graph.id, element: target, pointerId: event.pointerId, keptOwner, deferredNodeId } : undefined);
  };

  const run = <T,>(label: string, edit: (draft: Project, graph: BlueprintGraph) => T, separate = false): { value: T } | undefined => {
    let result: { value: T } | undefined, failure: unknown;
    try {
      if (commit(label, draft => {
        try { result = { value: editTimelineProject(draft, graph.id, edit) }; }
        catch (error) { failure = error; throw error; }
      }, { separate }) === false) return;
    } catch (error) { failure = error; }
    if (failure) { onNotice(failure instanceof Error ? failure.message : String(failure)); return; }
    return result;
  };
  const visualVariables = useVisualClipVariableControls(graph, visualView, (view, field, existingId) => {
    const label = existingId ? '关联已有组合变量' : timelineVariableActions[view.path.length ? 'composition' : 'timeline'];
    run(label, (draft, target) => exposeVisualClipVariable(draft, target, view.node.id, view.object.instanceId, field, existingId), true);
  });
  const { particleRegion, onRegionTabChange, onRegionChange } = useClipParticleRegion(visualView, visualVariables?.parameterIndex.computed, singleSelection && !parameters && !drag && !trackDrag && !activeComposition, (view, patch, separate) => {
    run('调整粒子发射区域', (draft, target) => setCompositionParticleRegion(draft, target, view.node.id, view.object.instanceId, patch), separate);
  });
  const exposeNodeVariable = (pinId: string) => {
    if (node) run(timelineVariableActions.timeline, (_, target) => {
      const current = target.nodes.find(item => item.id === node.id);
      if (current && !current.pins.some(pin => pin.id === pinId)) {
        const clip = rawSavedBlueprintAction(current);
        if (clip?.kind === 'audioClip' && audioClipFields(clip).some(field => 'clip_' + field.key === pinId)) syncAudioClipPins(current, clip);
      }
      exposeTimelineVariable(target, node.id, pinId);
    }, true);
  };
  const trackOperations = useRef({ run, model }); trackOperations.current = { run, model };
  useEffect(() => {
    if (!trackDrag) return;
    const move = (event: globalThis.PointerEvent) => {
      const current = trackDragRef.current; if (!current || current.pointerId !== event.pointerId) return;
      const target = laneAtPointer(current.laneTops, event.clientY + current.element.scrollTop - current.scrollTop);
      const index = trackOperations.current.model.tracks.findIndex(track => track.id === target);
      if (index >= 0 && index !== current.index) { trackDragRef.current = { ...current, index }; setTrackDrag(trackDragRef.current); }
    };
    const cancel = () => cancelLatest.current();
    const finish = (event: globalThis.PointerEvent) => {
      const current = trackDragRef.current, { run, model } = trackOperations.current;
      if (!current || current.pointerId !== event.pointerId) return;
      if (current.project !== latestProject.current) { cancel(); return; }
      cancel();
      if (current) {
        const tracks = [...model.tracks], index = tracks.findIndex(track => track.id === current.id);
        if (index >= 0 && index !== current.index) { const [track] = tracks.splice(index, 1); tracks.splice(current.index, 0, track); run('调整轨道上下顺序', (draft, target) => arrangePerformanceTimeline(draft, target, model.clips, tracks), true); }
      }
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', finish);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', finish); };
  }, [!!trackDrag]);
  const arrange = (clips: TimelineClip[]) => run('调整演出轨道', (draft, target) => arrangePerformanceTimeline(draft, target, clips.map(clip => {
    const previous = model.clips.find(item => item.nodeId === clip.nodeId);
    return previous && (previous.at !== clip.at || previous.trackId !== clip.trackId) ? placeTimelineClip(clip, clips) : clip;
  }), model.tracks));
  const arrangeSelection = (clips: TimelineClip[]) => {
    if (!clips.some((clip, index) => clip.at !== model.clips[index]?.at || clip.trackId !== model.clips[index]?.trackId)) return;
    return run('移动演出片段', (draft, target) => arrangePerformanceTimeline(draft, target, clips, model.tracks), true);
  };
  const editNode = (edit: (node: BlueprintNode, draft: Project, graph: BlueprintGraph) => void, targetId = selected, separate = false, keepTimingLinks = false) => run('编辑演出片段 ' + targetId, (draft, target) => {
    const changed = target.nodes.find(item => item.id === targetId); if (!changed) return;
    edit(changed, draft, target);
    const audio = rawSavedBlueprintAction(changed);
    if (audio?.kind === 'audioClip') syncAudioClipPins(changed, audio);
    if (audio?.kind === 'visual') syncVisualPins(changed, audio);
    const durations = performanceTimeline(draft, target);
    if (keepTimingLinks && target.timeline && durations.clips.length === model.clips.length && durations.clips.every((next, index) => next.nodeId === model.clips[index].nodeId && next.duration === model.clips[index].duration && next.at === model.clips[index].at)) return;
    arrangePerformanceTimeline(draft, target, model.clips.map(clip => ({ ...clip, duration: durations.clips.find(item => item.nodeId === clip.nodeId)?.duration ?? clip.duration })), model.tracks);
  }, separate);
  const editFrameNode = (edit: Parameters<typeof editNode>[0], targetId: string) => editNode(edit, targetId, true, true);
  const setInputDefault = (id: string, value: BlueprintValue) => run('时间轴变量默认值', (draft, target) => {
    const input = target.exposedInputs.find(pin => pin.id === id);
    if (!input) return;
    if (!validBlueprintTaskValue(input.dataType, value)) throw new Error(`时间轴变量「${input.name}」的默认值与其类型不匹配。`);
    assertTimelineParticleDefault(target, id, value);
    input.defaultValue = value;
    const durations = performanceTimeline(draft, target);
    arrangePerformanceTimeline(draft, target, model.clips.map(clip => ({ ...clip, duration: durations.clips.find(item => item.nodeId === clip.nodeId)?.duration ?? clip.duration })), model.tracks);
  });
  const renameInput = (id: string, name: string) => run('重命名时间轴变量', (_, target) => {
    const input = target.exposedInputs.find(item => item.id === id);
    if (input) input.name = name;
  }, true);
  const moveTrack = (id: string, direction: number) => run('调整轨道上下顺序', (draft, target) => {
    const tracks = [...model.tracks], index = tracks.findIndex(track => track.id === id), next = index + direction;
    if (index < 0 || next < 0 || next >= tracks.length) return;
    [tracks[index], tracks[next]] = [tracks[next], tracks[index]];
    arrangePerformanceTimeline(draft, target, model.clips, tracks);
  });
  const resize = (duration: number, clips: TimelineClip[], id = selected, mediaPatch: { offset?: number } = {}, separate = false) => run('调整片段收尾', (draft, target) => {
    const changed = target.nodes.find(item => item.id === id); if (!changed) return;
    if (supportsEntranceOffsets(changed)) { duration -= afterOffsetDuration(nodeAfterOffsets(changed)); if (duration < 0) throw new Error('片段不能短于后续关键帧时长，请先调整后续关键帧。'); }
    const actionBefore = savedBlueprintAction(changed);
    const durationPin = actionBefore?.kind === 'visual' ? 'object_duration' : actionBefore?.kind === 'audioClip' ? 'clip_duration' : 'duration';
    const link = target.links.find(link => link.toNodeId === changed.id && link.toPinId === durationPin);
    const input = target.nodes.find(item => item.id === link?.fromNodeId);
    if (link && input?.type !== 'getInput') throw new Error('时长由计算连线控制，请在蓝图中修改。');
    if (input?.type === 'getInput') { const pin = target.exposedInputs.find(pin => pin.id === input.properties.inputId); if (pin) pin.defaultValue = duration; }
    else if (changed.type === 'savedAction') {
      const action = savedBlueprintAction(changed);
      if (action?.kind === 'audioClip') { patchAudioClipNode(changed, { duration, ...mediaPatch }); }
      if (action?.kind === 'visual') { changed.properties.object_duration = duration; if (action.content === 'video' && mediaPatch.offset !== undefined) patchVisualClipNode(changed, { mediaOffset: mediaPatch.offset }); }
      if (action?.kind === 'show') { action.duration = duration; changed.properties.action = JSON.stringify(action); }
      if (action?.kind === 'animate') {
        const old = actorAnimationDuration(action);
        action.keyframes.forEach(frame => frame.duration = old ? frame.duration * duration / old : duration / action.keyframes.length);
        for (const frames of Object.values(action.curves ?? {})) frames.forEach(frame => { frame.at = old ? frame.at * duration / old : 0; });
        changed.properties.action = JSON.stringify(action);
      }
      if (action?.kind === 'camera') {
        const old = cameraAnimationDuration(action);
        action.duration = old ? action.duration * duration / old : duration;
        for (const frames of Object.values(action.curves ?? {})) frames.forEach(frame => { frame.at = old ? frame.at * duration / old : 0; });
        changed.properties.action = JSON.stringify(action);
      }
    } else changed.properties[['playMusic', 'stopMusic', 'setMusicVolume'].includes(changed.type) ? 'fade' : 'duration'] = duration;
    if (mediaPatch.offset !== undefined && actionBefore && (actionBefore.kind === 'audioClip' || actionBefore.kind === 'visual' && actionBefore.content === 'video')) {
      const pinId = actionBefore.kind === 'audioClip' ? 'clip_offset' : 'object_mediaOffset';
      const mediaLink = target.links.find(item => item.toNodeId === changed.id && item.toPinId === pinId);
      const mediaInput = target.nodes.find(item => item.id === mediaLink?.fromNodeId);
      if (mediaLink && mediaInput?.type !== 'getInput') throw new Error('素材入点由计算连线控制，请在蓝图中修改。');
      if (mediaInput?.type === 'getInput') {
        const pin = target.exposedInputs.find(item => item.id === mediaInput.properties.inputId); if (pin) pin.defaultValue = mediaPatch.offset;
      } else if (actionBefore.kind === 'audioClip') patchAudioClipNode(changed, { offset: mediaPatch.offset });
      else patchVisualClipNode(changed, { mediaOffset: mediaPatch.offset });
    }
    const durations = performanceTimeline(draft, target);
    arrangePerformanceTimeline(draft, target, clips.map(clip => ({ ...clip, duration: durations.clips.find(item => item.nodeId === clip.nodeId)?.duration ?? clip.duration })), model.tracks);
  }, separate);
  const addCharacter = (characterId: string | undefined, at = getTime(), trackId?: string) => {
    const character = effectiveCharacter(project, characterId ?? project.characters[0]?.id ?? '');
    if (!character?.expressions.length) { onNotice('先为角色添加至少一个表情图片。'); return; }
    const expression = character.expressions.find(item => item.id === character.defaultExpressionId) ?? character.expressions[0];
    const added = run('添加角色图片片段', (draft, target) => insertTimelineAction(draft, target, createCharacterVisualObject(draft, character.id, expression.id), at, trackId));
    if (added) { selectRoot(added.value); setParameters(false); }
  };
  const addVisual = (content: 'image' | 'text' | 'particles' | 'solid' | 'group', assetId?: string, at = getTime(), trackId = clip?.trackId ?? model.tracks[0]?.id) => {
    const added = run('添加素材片段', (draft, target) => {
      const object = createVisualObject(content, assetId);
      if (content === 'image') { object.name = draft.assets.find(asset => asset.id === assetId)?.name ?? '图片'; object.imageFit = 'contain'; }
      return insertTimelineAction(draft, target, object, at, trackId);
    });
    if (added) { selectRoot(added.value); setParameters(false); }
  };
  const addVideo = async (assetId: string | undefined, at: number, trackId?: string) => {
    const asset = project.assets.find(item => item.id === assetId && item.kind === 'video');
    if (!asset) { onNotice('先在素材库选择视频文件。'); return; }
    audioRequest.current?.abort(); const controller = new AbortController(); audioRequest.current = controller;
    onNotice('正在读取视频时长…');
    try {
      const sourceDuration = await readVideoDuration(assetUrl(asset.id) ?? '', controller.signal);
      if (latestProject.current !== project) { onNotice('读取期间工程已修改，请重新添加视频。'); return; }
      const added = run('添加视频片段', (draft, target) => { const object = createVisualObject('video', asset.id); object.name = asset.name; object.sourceDuration = sourceDuration; object.duration = sourceDuration; object.imageFit = 'contain'; return insertTimelineAction(draft, target, object, at, trackId); });
      if (added) { selectRoot(added.value); setParameters(false); onNotice(''); }
    } catch (error) { if (!controller.signal.aborted) onNotice(error instanceof Error ? error.message : String(error)); }
  };
  const addAudio = async (assetId: string | undefined, at: number, trackId?: string) => {
    const asset = project.assets.find(a => a.id === assetId && a.kind === 'audio');
    if (!asset) { onNotice('先在素材库选择音频文件。'); return; }
    audioRequest.current?.abort(); const controller = new AbortController(); audioRequest.current = controller;
    onNotice('正在读取音频时长…');
    try {
      const duration = await readAudioDuration(assetUrl(asset.id) ?? "", controller.signal);
      if (latestProject.current !== project) { onNotice('读取期间工程已修改，请重新添加音频。'); return; }
      const added = run('添加音频片段', (draft, target) => insertTimelineAction(draft, target, createAudioClip(asset.id, asset.name, duration, asset.category === 'bgm' ? 'music' : asset.category === 'voice' ? 'voice' : 'sound'), at, trackId));
      if (added) { selectRoot(added.value); setParameters(false); onNotice(''); }
    } catch (error) { if (!controller.signal.aborted) onNotice(error instanceof Error ? error.message : String(error)); }
  };
  const add = (type: TimelineCommandType | 'image' | 'audio' | 'video', assetId?: string, at = getTime(), trackId?: string, characterId?: string) => {
    if (type === 'hideInterface' || type === 'showInterface') {
      const added = run('添加界面指令', (draft, target) => insertTimelineAction(draft, target, { kind: type }, at, trackId));
      if (added) { selectRoot(added.value); setParameters(false); }
      return;
    }
    if (type === 'audio') { void addAudio(assetId, at, trackId); return; }
    if (type === 'video') { void addVideo(assetId, at, trackId); return; }
    if (type === 'image') { addVisual('image', assetId, at, trackId); return; }
    if (type === 'showCharacter') { addCharacter(characterId, at, trackId); return; }
    const created = blueprintNodeDefaults(type);
    const character = effectiveCharacter(project, characterId ?? project.characters[0]?.id ?? '');
    if (type === 'showBackground') created.properties.assetId = assetId ?? project.assets.find(asset => asset.kind === 'image' && asset.category === 'scene')?.id ?? project.assets.find(asset => asset.kind === 'image')?.id ?? '';
    if (type === 'hideCharacter') Object.assign(created.properties, { characterId: character?.id ?? '', expressionId: character?.defaultExpressionId ?? character?.expressions[0]?.id ?? '' });
    if (type === 'playMusic' || type === 'playSound') created.properties.assetId = assetId ?? project.assets.find(asset => asset.kind === 'audio' && asset.category === (type === 'playMusic' ? 'bgm' : 'sound'))?.id ?? project.assets.find(asset => asset.kind === 'audio')?.id ?? '';
    if (type === 'showChapter') created.properties.effect = project.ui.chapterTransition?.effect ?? 'fade';
    const added = run('添加演出片段', (draft, target) => {
      const previous = target.nodes.find(item => item.id === target.timeline?.tailNodeId) ?? target.nodes.find(item => item.id === model.clips.at(-1)?.nodeId) ?? target.nodes.find(item => item.type === 'event')!;
      const outgoing = target.links.find(link => link.fromNodeId === previous.id && link.fromPinId === (previous.type === 'event' ? 'exec' : 'exec_out'));
      if (outgoing) target.links = target.links.filter(link => link.id !== outgoing.id);
      target.nodes.push(created);
      connectBlueprintPins(target, previous.id, previous.type === 'event' ? 'exec' : 'exec_out', created.id, 'exec_in');
      if (outgoing) connectBlueprintPins(target, created.id, 'exec_out', outgoing.toNodeId, outgoing.toPinId);
      const updated = performanceTimeline(draft, target), added = updated.clips.find(clip => clip.nodeId === created.id)!;
      arrangePerformanceTimeline(draft, target, [...model.clips, placeTimelineClip({ ...added, at, trackId: trackId ?? added.trackId }, model.clips)], updated.tracks);
    });
    if (added) { setParameters(false); selectRoot(created.id); }
  };
  const focusSelection = (id?: string) => requestAnimationFrame(() => {
    const element = Array.from(surface.current?.querySelectorAll<HTMLElement>('.timeline-clip[data-node-id]') ?? []).find(item => item.dataset.nodeId === id);
    (element ?? surface.current)?.focus({ preventScroll: true });
  });
  const remove = () => {
    const ids = selectionIds();
    if (ids.length && run('删除演出片段', (draft, target) => arrangePerformanceTimeline(draft, target, model.clips.filter(item => !ids.includes(item.nodeId)), model.tracks), true)) { selectRoot(undefined); focusSelection(); }
  };
  const duplicate = () => { const ids = selectionIds(); if (!ids.length) return; const result = run('复制演出片段', (draft, target) => duplicateTimelineSelection(draft, target, ids), true); if (result) { selectRoot(result.value.at(-1)); setSelectedIds(result.value); setContext(undefined); focusSelection(result.value.at(-1)); } };
  const splitReasonAt = (time: number) => isNested ? '不能分割组合里的子片段。' : !singleSelection ? '请先选中一个音频或视频片段。' : timelineMediaSplitReason(project, graph, model, selected, time, authoredVisual);
  const splitMedia = () => {
    if (gestureActive()) return;
    const time = getTime(), splitReason = splitReasonAt(time);
    if (splitReason || !selected) { if (splitReason) onNotice(splitReason); return; }
    const result = run('在播放头处分割', (draft, target) => splitTimelineMedia(draft, target, selected, time), true);
    if (result) { selectObject(result.value); setContext(undefined); focusSelection(result.value); }
  };
  const splitKey = (event: KeyboardEvent<HTMLElement>) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'b' || event.nativeEvent.isComposing || (event.target as Element).closest('input, textarea, select, [contenteditable]:not([contenteditable=false]), [role=textbox]')) return false;
    event.preventDefault(); event.stopPropagation();
    if (!event.repeat) splitMedia();
    return true;
  };
  const selectionKey = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || (event.target as Element).closest('button, summary, input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role=textbox], [role=slider], .timeline-ruler')) return;
    if (dragRef.current || trackDragRef.current || pan.current || scrubCapture.current) return;
    const focused = (event.target as Element).closest<HTMLElement>('.timeline-clip')?.dataset.nodeId;
    if (focused && !selectedIds.includes(focused)) return;
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); event.stopPropagation(); remove(); }
    else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'd') { event.preventDefault(); event.stopPropagation(); duplicate(); }
    else if (!event.ctrlKey && !event.metaKey && !event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault(); event.stopPropagation();
      const ids = selectionIds(); if (!ids.length) return;
      try { arrangeSelection(moveTimelineSelection(model.clips, ids, model.tracks, (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 1 : .1), 0, false)); }
      catch (error) { onNotice(error instanceof Error ? error.message : String(error)); }
    }
  };
  const makeGroup = () => { const grouped = run('制作演出组合', (draft, target) => groupTimelineSelection(draft, target, selectedIds.length ? selectedIds : selected ? [selected] : [])); if (grouped) { selectRoot(grouped.value); setContext(undefined); } };
  const saveGroup = (nodeId = selected, instanceId = editedObject?.instanceId) => { if (!nodeId || !instanceId) return; const result = run('保存组合资源', (draft, target) => saveCompositionResource(draft, target, nodeId, instanceId)); if (result) { onNotice('已保存到素材库的“组合”和资源管理器。'); setContext(undefined); } };
  const addResource = (id: string, at = getTime(), trackId?: string) => { const result = run('添加演出资源', (draft, target) => insertCompositionResource(draft, target, id, at, trackId)); if (result) selectRoot(result.value); };
  const snap = (value: number, free = false, exclude: string[] = []) => {
    if (!snapping || free) return Math.max(0, Math.round(value * 1000) / 1000);
    const points = [0, getTime(), ...model.clips.filter(clip => !exclude.includes(clip.nodeId)).flatMap(clip => [clip.at, clip.at + clip.duration])];
    const nearest = points.reduce((best, point) => Math.abs(point - value) < Math.abs(best - value) ? point : best, Infinity);
    return Math.max(0, Math.abs(nearest - value) * zoom <= 7 ? nearest : Math.round(value * 20) / 20);
  };
  // Snap to the 0.01 s the ruler displays, so keyframes land on the shown time.
  const fromPointer = (clientX: number) => Math.max(0, Math.round((clientX - (surface.current?.getBoundingClientRect().left ?? 0) + (surface.current?.scrollLeft ?? 0) - 130) / zoom * 100) / 100);
  const updateDrag = () => {
    const current = dragRef.current; if (!current) return;
    if (current.project !== latestProject.current) { cancelGestures(); return; }
    if (Math.hypot(pointer.current.x - current.x, pointer.current.y - current.y) > 3) current.moved = true;
    if (!current.moved) return;
    const delta = (pointer.current.x - current.x + (surface.current?.scrollLeft ?? 0) - current.scrollLeft) / zoom;
    const base: TimelinePosition = { at: current.at, duration: current.duration, trackId: current.trackId, offset: current.offset, fadeIn: current.fadeIn, fadeOut: current.fadeOut };
    const present = (next: TimelinePosition) => {
      const previous = positionRef.current;
      if (previous && !next.clips && !previous.clips && next.at === previous.at && next.duration === previous.duration && next.trackId === previous.trackId && next.offset === previous.offset && next.fadeIn === previous.fadeIn && next.fadeOut === previous.fadeOut) return;
      positionRef.current = next; setPosition(next);
    };
    if (current.mode === 'fadeIn' || current.mode === 'fadeOut') {
      const key = current.mode === 'fadeIn' ? 'fadeIn' : 'fadeOut';
      const value = Math.max(0, Math.min(current.duration, Math.round(((current[key] ?? 0) + (key === 'fadeOut' ? -delta : delta)) * 1000) / 1000));
      base[key] = value;
      present(base); return;
    }
    if (current.mode === 'move') {
      const laneTops = readLaneTops(surface.current);
      const targetTrackId = laneAtPointer(laneTops, pointer.current.y) ?? current.trackId;
      const trackDelta = emptyTracksCollapsed ? 0 : model.tracks.findIndex(track => track.id === targetTrackId) - model.tracks.findIndex(track => track.id === current.trackId);
      const snappedDelta = snap(current.at + delta, pointer.current.shift, current.ids) - current.at;
      if (current.placement?.delta === snappedDelta && current.placement.trackDelta === trackDelta) return;
      current.placement = { delta: snappedDelta, trackDelta };
      try {
        const clips = moveTimelineSelection(current.clips, current.ids, model.tracks, snappedDelta, trackDelta);
        const moved = clips.find(clip => clip.nodeId === current.id)!;
        const next = { ...base, at: moved.at, trackId: moved.trackId, clips, laneTops };
        present(next);
      } catch { /* Keep the last valid placement while the pointer is between valid targets. */ }
      return;
    }
    const right = current.at + current.duration;
    if (current.mode === 'left') {
      const minimumSourceStart = current.offset === undefined ? 0 : current.at - current.offset;
      const previousEnd = Math.max(0, ...model.clips.filter(item => item.nodeId !== current.id && item.trackId === current.trackId && item.duration > 0 && item.at + item.duration <= current.at + .00001).map(item => item.at + item.duration));
      const requested = snap(current.at + delta, pointer.current.shift, [current.id]);
      const at = Math.max(previousEnd, minimumSourceStart, Math.min(right - .05, requested));
      const trimmed = trimTimelineClipLeft({ ...base, nodeId: current.id, at, duration: right - at }, model.clips, at, .05);
      base.at = trimmed.at; base.duration = Math.max(.05, trimmed.duration);
      if (current.offset !== undefined) base.offset = Math.max(0, current.offset + trimmed.at - current.at);
    } else {
      const requestedDuration = Math.max(.05, snap(right + delta, pointer.current.shift, [current.id]) - current.at);
      base.duration = requestedDuration;
      const clipped = trimTimelineClip({ ...base, nodeId: current.id }, model.clips);
      base.duration = clipped.duration;
      if (current.sourceDuration !== undefined && current.offset !== undefined) base.duration = Math.min(base.duration, Math.max(.05, current.sourceDuration - current.offset));
    }
    present(base);
  };
  const dragFrame = useTimelineDragFrame(updateDrag);
  useEffect(() => {
    if (!drag) return;
    let frame = 0;
    const tick = () => {
      const element = surface.current;
      if (element && dragRef.current?.moved) {
        const bounds = element.getBoundingClientRect(), x = pointer.current.x;
        const delta = x > bounds.right - 34 ? Math.min(22, (x - bounds.right + 34) / 3) : x < bounds.left + 152 ? -Math.min(22, (bounds.left + 152 - x) / 3) : 0;
        const before = element.scrollLeft; element.scrollLeft += delta;
        if (element.scrollLeft !== before) dragFrame.schedule();
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick); return () => cancelAnimationFrame(frame);
  }, [!!drag, dragFrame.schedule]);
  useEffect(() => {
    const element = surface.current; if (!element) return;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        zoomAtPointer.current(Math.max(.001, Math.min(500, zoom * Math.exp(-event.deltaY * .002))), event.clientX);
      } else if (event.shiftKey) { event.preventDefault(); element.scrollLeft += event.deltaY || event.deltaX; }
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => { element.removeEventListener('wheel', wheel); };
  }, [zoom, model.reason, !!composition]);
  useLayoutEffect(() => { setComposition(undefined); setContext(undefined); selectRoot(undefined); setPinnedProperties([]); setParameters(false); setAutoFit(true); setShowLifetimes(false); setExpandedLifetimes(new Set()); }, [graph.id, project.id]);
  useEffect(()=>{
    if(focus?.graphId!==graph.id||!focus.nodeId)return;
    setComposition(undefined);
    const target=model.clips.find(c=>c.nodeId===focus.nodeId);if(!target)return;
    let seekAt=target.at;
    if(focus.objectInstanceId){
      const source=graph.nodes.find(n=>n.id===target.nodeId),action=source&&savedBlueprintAction(source);
      const path=action?.kind==='visual'?visualInstancePath(action,focus.objectInstanceId):undefined;
      if(!path||action?.kind!=='visual')return;
      selectObject(target.nodeId,path.length?focus.objectInstanceId:undefined);
      if(action.content==='group')openComposition(target.nodeId,focus.objectInstanceId);
      const rows = showLifetimes ? lifetimes : performanceLifetimes(project, graph, model);
      const row=rows.find(row=>row.nodeId===target.nodeId&&row.instanceId===focus.objectInstanceId);
      if(row)seekAt=row.at;else{let object=action;for(const index of path){object=object.children![index];seekAt+=object.startAt??0;}}
    }else selectRoot(target.nodeId);
    setParameters(false);
    const frame = requestAnimationFrame(() => {
      onSeek(seekAt);
      const span = focus.objectInstanceId && Array.from(surface.current?.querySelectorAll<HTMLElement>('.lifetime-span') ?? []).find(el => el.closest<HTMLElement>('.lifetime-track')?.dataset.nodeId === target.nodeId && el.dataset.instanceId === focus.objectInstanceId);
      const element = span || Array.from(surface.current?.querySelectorAll<HTMLElement>('.timeline-clip') ?? []).find(el => el.dataset.nodeId === target.nodeId);
      element?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    return ()=>cancelAnimationFrame(frame);
  },[focus?.request, focus?.graphId, graph.id]);

  const contentEnd = Math.max(5, Math.ceil(propertyEnd + 1), Math.ceil(model.until + 2), Math.ceil((position?.at ?? 0) + (position?.duration ?? 0) + 2), ...(position?.clips ?? []).map(clip => Math.ceil(clip.at + clip.duration + 2)));
  const requiredEnd = useTimelineValue(clock, time => Math.max(contentEnd, Math.ceil(time + 1)));
  if (viewExtent.current.graphId !== graph.id) viewExtent.current = { graphId: graph.id, end: requiredEnd };
  // A shorter clip or collapsed property row must not shrink the scroll surface.
  viewExtent.current.end = Math.max(viewExtent.current.end, requiredEnd);
  const fitTimeline = () => {
    const element = surface.current;
    if (!element || element.clientWidth <= 160) return;
    viewExtent.current.end = requiredEnd;
    setZoom(Math.max(.001, Math.min(240, (element.clientWidth - 160) / requiredEnd)));
    element.scrollLeft = 0;
  };
  const fitCurrentTimeline = useRef(fitTimeline); fitCurrentTimeline.current = fitTimeline;
  useLayoutEffect(() => { fitCurrentTimeline.current(); }, [graph.id, model.reason, !!composition]);
  useEffect(() => {
    const element = surface.current;
    if (!autoFit || !element) return;
    let width = element.clientWidth;
    const observer = new ResizeObserver(() => {
      // Editing properties often changes height; only an actual width resize fits.
      if (element.clientWidth === width) return;
      width = element.clientWidth; fitCurrentTimeline.current();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [autoFit, graph.id, model.reason, !!composition]);
  const scrubKey = (event: KeyboardEvent<HTMLElement>) => {
    if (!onTogglePlayback || !timelineSpaceShortcut(event)) return;
    event.preventDefault(); event.stopPropagation();
    if (!event.repeat && !dragRef.current && !trackDragRef.current && !pan.current && !scrubCapture.current) onTogglePlayback?.();
  };
  const libraryActions = useStableCallbacks<Required<PerformanceLibraryActions>>({
    resourceAdd: addResource,
    compositionAdd: (content, assetId) => content === 'video' ? void addVideo(assetId ?? project.assets.find(asset => asset.kind === 'video')?.id, getTime()) : addVisual(content, assetId ?? (content === 'image' ? project.assets.find(asset => asset.kind === 'image')?.id : undefined)),
    add: (type, assetId, characterId) => add(type, assetId, getTime(), undefined, characterId),
  });
  const previewRoots = useMemo(() => {
    const clips = new Map<string, TimelineClip>();
    for (const clip of model.clips) for (const action of model.actionsByNode.get(clip.nodeId) ?? []) {
      if (action.kind === 'visual') clips.set(action.instanceId, clip);
    }
    const selectable = new Map<string, boolean>();
    const canSelect = (root: string, id: string) => {
      const clip = clips.get(root);
      if (root !== id || !clip) return false;
      if (!selectable.has(clip.nodeId)) {
        const source = nodesById.get(clip.nodeId);
        selectable.set(clip.nodeId, !!source && rawSavedBlueprintAction(source)?.kind === 'visual');
      }
      return selectable.get(clip.nodeId)!;
    };
    return { clips, canSelect };
  }, [model, nodesById]);
  const previewHandlers = useStableCallbacks<Required<Pick<VisualEditing, 'select' | 'open' | 'move' | 'transform'>>>({
    select: root => { const clip = previewRoots.clips.get(root); if (clip) selectRoot(clip.nodeId); },
    open: root => { const clip = previewRoots.clips.get(root); if (clip) openComposition(clip.nodeId); },
    move: (root, id, patch) => { const clip = previewRoots.clips.get(root); if (clip) run('拖动画面', (draft, target) => setCompositionPose(draft, target, clip.nodeId, id, getTime(), patch)); },
    transform: (root, id, patch) => { const clip = previewRoots.clips.get(root); if (clip) run('变换画面', (draft, target) => setCompositionPose(draft, target, clip.nodeId, id, getTime(), patch)); },
  });
  const previewFilter = useMemo(() => timelinePreviewFilter(model, hiddenTracks, soloTracks), [model, hiddenTracks, soloTracks]);
  const previewEditing = useMemo<VisualEditing>(() => ({
    ...previewHandlers, particleRegion, canSelect: previewRoots.canSelect,
    selected: (root, id) => {
      const nodeId = previewRoots.clips.get(root)?.nodeId;
      if (!nodeId || !selectedIds.includes(nodeId)) return false;
      return nestedSelection?.nodeId === nodeId ? !missingNested && nestedSelection.instanceId === id : root === id;
    },
    visible: root => { const clip = previewRoots.clips.get(root); return !previewFilter || (clip ? previewFilter.trackVisible(clip.trackId) : !previewFilter.isolated); },
    isolate: !!previewFilter?.isolated, audioEnabled: previewFilter?.audioEnabled,
  }), [previewHandlers, previewRoots, selectedIds, nestedSelection, missingNested, previewFilter, particleRegion]);
  if (activeComposition) return <CompositionWorkspace key={graph.id + '/' + activeComposition.nodeId} laneDensity={laneDensity} project={project} graph={graph} nodeId={activeComposition.nodeId} groupId={activeComposition.groupId} sourceClip={model.clips.find(item => item.nodeId === activeComposition.nodeId)} initialSelection={activeComposition.selectedId} commit={commit} assetUrl={assetUrl} clock={clock} preview={preview} onPreviewProject={onPreviewProject} onNotice={onNotice} onActiveSelection={onActiveSelection} onTogglePlayback={onTogglePlayback}
    onNavigate={(groupId, selectedId) => setComposition({ ...activeComposition, groupId, selectedId })}
    onExit={() => { setComposition(undefined); selectRoot(activeComposition.nodeId); }}
    onOpenResource={id => onOpenTimeline?.(id)} />;
  if (model.reason) return <div className="performance-empty"><p>{model.reason}</p><button onClick={onBlueprint}><Workflow size={14} />打开蓝图</button></div>;
  const end = viewExtent.current.end;
  const toolbar = <div className="timeline-toolbar">
      <div className="timeline-tool-group" role="group" aria-label="添加内容">
      <TimelineCreateMenu onCreate={content => content === 'video' ? void addVideo(project.assets.find(asset => asset.kind === 'video')?.id, getTime()) : addVisual(content, content === 'image' ? project.assets.find(asset => asset.kind === 'image')?.id : undefined)} onAudio={() => void addAudio(project.assets.find(asset => asset.kind === 'audio')?.id, getTime())} onCommand={add} />
      <button type="button" className="small-button" aria-label="轨道" title="添加空轨道" onClick={() => { setHideEmptyTracks(false); run('添加演出轨道', (draft, target) => arrangePerformanceTimeline(draft, target, model.clips, [...model.tracks, { id: makeId('track'), name: '轨道 ' + (model.tracks.length + 1) }])); }}><ListPlus size={17} aria-hidden="true" />轨道</button>
      </div><div className="timeline-tool-group" role="group" aria-label="编辑辅助">
      <TimelineSplitButton clock={clock} reasonAt={splitReasonAt} busy={gestureActive()} onSplit={splitMedia} />
      {!!selectedIds.length && <button className="small-button" onClick={makeGroup}><Layers size={14} aria-hidden="true" />制作组合{selectedIds.length > 1 ? `（${selectedIds.length}）` : ''}</button>}
      <TimelineToolToggle icon={Magnet} label="吸附" name="时间轴吸附" checked={snapping} onChange={setSnapping} title="播放头和片段靠近剪辑点时吸附；按住 Shift 暂时关闭" />
      <TimelineToolToggle icon={ListTree} label="显示区间" name="显示实例生命周期" checked={showLifetimes} onChange={setLifetimeVisibility} title="查看角色和对象的显示区间；通过组合旁的箭头逐层展开" />
      <LaneDensityButton {...laneDensity} />
      {emptyTracksCollapsed && <button type="button" className="small-button" title="恢复空轨道，也可重新上下拖动片段和轨道" onClick={() => setHideEmptyTracks(false)}>显示 {emptyTrackCount} 条空轨道</button>}
      {(hiddenTracks.length > 0 || soloTracks.length > 0) && <button className="small-button" onClick={() => { setHiddenTracks([]); setSoloTracks([]); }}>恢复全部预览</button>}
      </div><TimelineReviewTools key={reviewScope} review={review} /><div className="timeline-tool-group timeline-view-tools" role="group" aria-label="时间轴视图"><TimelineTimeOutput clock={clock} /><output className="timeline-until" aria-label="时间轴完成时间" title="按所有轨道中最晚片段的结束时间自动完成">完成 {model.until.toFixed(2)} 秒</output><TimelineZoomTools scope="root" zoom={zoom} autoFit={autoFit} onFit={() => { setAutoFit(true); fitTimeline(); }} onZoom={changeZoom} /></div>
    </div>;
    const publicInputs = parameters || !node ? <div id="timeline-component-properties" className="timeline-public-inputs" data-inspector-kind="timeline" role="region" aria-label="时间轴设置">
      <TimelineInspectorHeading kind="timeline" title="时间轴概览">{node && <button type="button" className="small-button" onClick={() => setParameters(false)}>返回片段属性</button>}</TimelineInspectorHeading>
      <div className="timeline-call-names">
        <BlueprintNameField project={project} graph={graph} mode="name" commit={commit} message={onNotice} />

      </div>
      <dl className="timeline-inspector-stats"><div title="按最后一个片段的结束时间计算"><dt>总时长</dt><dd><output aria-label="时间轴完成时间">{model.until.toFixed(2)} 秒</output></dd></div><div><dt>轨道</dt><dd>{model.tracks.length}</dd></div><div><dt>片段</dt><dd>{model.clips.length}</dd></div></dl>
      <p className="timeline-editing-hint">{node ? `当前片段：${editedObject?.name ?? resolvedAudio?.name ?? node.name}` : '未选择片段'}</p>
      <TimelinePublicParameters key={graph.id} project={project} graph={graph} assetUrl={assetUrl} onDefault={setInputDefault} onRename={renameInput} onRemove={id => run('移除时间轴变量', (_, target) => {
        const readers = new Set(target.nodes.filter(item => item.type === 'getInput' && item.properties.inputId === id).map(item => item.id));
        for (const link of target.links.filter(item => readers.has(item.fromNodeId))) useTimelineDefault(target, link.toNodeId, link.toPinId);
        target.nodes = target.nodes.filter(item => !readers.has(item.id)); target.exposedInputs = target.exposedInputs.filter(item => item.id !== id);
      }, true)} />
    </div> : null;
    const tracks = <div className="timeline-scroll" ref={surface} tabIndex={0} aria-label="时间轴画布" data-lane-density={laneDensity.compact ? 'compact' : 'standard'} data-zoom={zoom} onKeyDownCapture={event => { if (!splitKey(event)) scrubKey(event); }} onKeyDown={event => { if (!review.onKeyDown(event)) selectionKey(event); }}
      onScroll={event => { if (autoFit && event.currentTarget.scrollLeft > 0) setAutoFit(false); }}
      onDragOver={event => { if (['application/vns-asset', 'application/vns-character', 'application/vns-timeline-action', 'application/vnd.vns-composition-object', 'application/vns-blueprint', 'application/vns-timeline'].some(type => event.dataTransfer.types.includes(type))) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; } }}
      onDrop={event => {
        const lane = (event.target as Element).closest<HTMLElement>('[data-track-id], [data-lane-owner]') ?? Array.from(event.currentTarget.querySelectorAll<HTMLElement>('.timeline-track')).find(row => {
          const { top, bottom } = row.getBoundingClientRect(); return event.clientY >= top && event.clientY < bottom;
        });
        const trackId = lane?.dataset.trackId ?? lane?.dataset.laneOwner;
        const at = snap(fromPointer(event.clientX));
        const asset = project.assets.find(asset => asset.id === event.dataTransfer.getData('application/vns-asset'));
        const character = project.characters.find(character => character.id === event.dataTransfer.getData('application/vns-character'));
        const type = timelineCommandTypes.find(type => type === event.dataTransfer.getData('application/vns-timeline-action'));
        const content = event.dataTransfer.getData('application/vnd.vns-composition-object');
        const resourceId = (event.dataTransfer.getData('application/vns-blueprint') || event.dataTransfer.getData('application/vns-timeline'));
        if (asset && (asset.kind === 'image' || asset.kind === 'audio' || asset.kind === 'video')) { event.preventDefault(); add(asset.kind === 'image' ? 'image' : asset.kind === 'video' ? 'video' : 'audio', asset.id, at, trackId); }
        else if (character) { event.preventDefault(); add('showCharacter', undefined, at, trackId, character.id); }
        else if (type) { event.preventDefault(); add(type, undefined, at, trackId); }
        else if (projectGraphs(project).some(item => item.id === resourceId && (item.visualComposition || item.compositionContainer || item.timeline))) { event.preventDefault(); addResource(resourceId, at, trackId); }
        else if (['image', 'video', 'text', 'solid', 'group', 'particles'].includes(content)) { event.preventDefault(); if (content === 'video') void addVideo(project.assets.find(asset => asset.kind === 'video')?.id, at, trackId); else addVisual(content as 'image' | 'text' | 'particles' | 'solid' | 'group', content === 'image' ? project.assets.find(asset => asset.kind === 'image')?.id : undefined, at, trackId); }
      }}
      onPointerDownCapture={event => { if (gestureActive()) return; if (event.button === 0) { anchorPointerSelection(event); return; } if (event.button !== 1) return; event.preventDefault(); event.stopPropagation(); event.currentTarget.focus({ preventScroll: true }); pan.current = { element: event.currentTarget, pointerId: event.pointerId, x: event.clientX, y: event.clientY, left: event.currentTarget.scrollLeft, top: event.currentTarget.scrollTop }; event.currentTarget.setPointerCapture(event.pointerId); }}
      onPointerMoveCapture={event => { if (pan.current?.pointerId !== event.pointerId) return; event.stopPropagation(); event.currentTarget.scrollLeft = pan.current.left + pan.current.x - event.clientX; event.currentTarget.scrollTop = pan.current.top + pan.current.y - event.clientY; }}
      onPointerUpCapture={event => { if (pan.current?.pointerId === event.pointerId) { event.stopPropagation(); cancelGestures(); } }}>
      <div className="timeline-grid" style={{ width: Math.max(320, 130 + end * zoom), '--timeline-second': rulerScale.spacing + 'px' } as CSSProperties}>
        <div className="timeline-ruler" tabIndex={-1} aria-label="时间标尺" {...scrub.events}><span>轨道</span><TimelineReviewMarkers review={review} labelWidth={130} zoom={zoom} /><TimelineRulerTicks labelWidth={130} end={end} scale={rulerScale} /><TimelinePlayhead controller={scrub} label="时间轴播放头" labelWidth={130} clock={clock} zoom={zoom} extent={end} end={model.until} onSeek={onSeek} /></div>
        {displayedTracks.map((track, trackIndex) => emptyTracksCollapsed && !clipsByTrack.has(track.id) ? null : <Fragment key={track.id}><div className={'timeline-track' + (trackDrag?.id === track.id ? ' dragging-track' : '') + (!trackVisible(track.id) ? ' preview-hidden' : '')} data-track-id={track.id} data-lane-selected={clipsByTrack.get(track.id)?.some(clip => selectedIds.includes(clip.nodeId))} onContextMenu={event => { event.preventDefault(); setContext({ x: event.clientX, y: event.clientY, trackId: track.id }); }} onDoubleClick={event => { if (event.target === event.currentTarget) onSeek(snap(fromPointer(event.clientX))); }}>
          <div className="timeline-track-name"><button type="button" className="timeline-track-grip" disabled={emptyTracksCollapsed} aria-label={'拖动轨道 ' + track.name} title={emptyTracksCollapsed ? '显示空轨道后可调整顺序' : '拖动调整前后顺序'} onPointerDown={event => {
            if (event.button !== 0 || gestureActive()) return; event.preventDefault();
            event.currentTarget.focus({ preventScroll: true });
            // The row moves in the DOM while reordering; capture its stable scroll surface.
            const element = surface.current!; element.setPointerCapture(event.pointerId);
            trackDragRef.current = { id: track.id, index: trackIndex, element, pointerId: event.pointerId, project, laneTops: readLaneTops(element), scrollTop: element.scrollTop }; setTrackDrag(trackDragRef.current);
          }}><span className="lane-index" aria-hidden="true">{String(trackIndex + 1).padStart(2, '0')}</span><GripVertical size={14} /></button>
            <input aria-label={'轨道名称 ' + track.name} title={`${track.name} · ${clipsByTrack.get(track.id)?.length ?? 0} 个片段`} value={track.name} onChange={event => run('轨道名称', (draft, graph) => arrangePerformanceTimeline(draft, graph, model.clips, model.tracks.map(item => item.id === track.id ? { ...item, name: event.target.value || '轨道' } : item)))} />
            <TrackPreviewControls name={track.name} hidden={hiddenTracks.includes(track.id)} solo={soloTracks.includes(track.id)} onHidden={() => setHiddenTracks(items => items.includes(track.id) ? items.filter(id => id !== track.id) : [...items, track.id])} onSolo={() => setSoloTracks(items => items.includes(track.id) ? items.filter(id => id !== track.id) : [...items, track.id])} />
            <span className="timeline-track-order"><button aria-label={'上移轨道 ' + track.name} title="上移：显示在前面" disabled={emptyTracksCollapsed || track.id === model.tracks[0]?.id} onClick={() => moveTrack(track.id, -1)}><ArrowUp size={12} /></button><button aria-label={'下移轨道 ' + track.name} title="下移：显示在后面" disabled={emptyTracksCollapsed || track.id === model.tracks.at(-1)?.id} onClick={() => moveTrack(track.id, 1)}><ArrowDown size={12} /></button></span>
          </div>
          {clipsByTrack.get(track.id)?.map(clip => {
            const item = nodesById.get(clip.nodeId)!;
            const actual = clipPositions?.get(clip.nodeId) ?? (drag?.id === clip.nodeId && position ? { ...clip, ...position } : clip);
            const animation = item.type === 'callFunction' ? undefined : model.actionsByNode.get(item.id)?.find(a=>a.kind==='visual'||a.kind==='audioClip'||a.kind==='animate'||a.kind==='show'||a.kind==='background'||a.kind==='camera') ?? savedBlueprintAction(item);
            const called = item.type === 'callFunction' && typeof item.properties.graphId === 'string' ? graphsById.get(item.properties.graphId) : undefined;
            const clipTitle = item.type === 'callFunction' ? called?.name ?? item.name : animation?.kind === 'visual' || animation?.kind === 'audioClip' ? animation.name : animation?.kind === 'show' ? `${effectiveCharacter(project, animation.characterId)?.name ?? '角色'} · ${effectiveCharacter(project, animation.characterId)?.expressions.find(expression => expression.id === animation.expressionId)?.name ?? '表情'}` : animation?.kind === 'background' ? '背景 · ' + (project.assets.find(asset => asset.id === animation.assetId)?.name ?? item.name) : item.name;
            const thumbnailAssetId = animation?.kind === 'visual' && animation.content === 'image' || animation?.kind === 'background' ? animation.assetId : animation?.kind === 'show' ? effectiveCharacter(project, animation.characterId)?.expressions.find(expression => expression.id === animation.expressionId)?.assetId : undefined;
            const videoAssetId = animation?.kind === 'visual' && animation.content === 'video' ? animation.assetId : undefined;
            const audio = animation?.kind === 'audioClip' ? animation : undefined;
            const audioAssetId = audio?.assetId;
            const thumbnailSource = thumbnailAssetId ? assetUrl(thumbnailAssetId) : undefined;
            const mediaClass = animation?.kind === 'audioClip' ? 'timeline-audio-clip ' : animation?.kind === 'visual' && animation.content === 'video' ? 'timeline-video-clip ' : '';
            const kind = called?.compositionContainer ? 'group' : timelineLaneKind(item, animation), width = actual.duration > 0 ? Math.max(1, actual.duration * zoom - 2) : 12, size = laneClipSize(width);
            const members = called?.compositionContainer ? called.timeline?.tracks.length : animation?.kind === 'visual' && animation.content === 'group' ? animation.children?.length ?? 0 : undefined;
            const groupHint = members === undefined ? '' : ` · ${members} 层 · 双击进入组合`;
            const shift = (position?.laneTops?.get(actual.trackId) ?? 0) - (position?.laneTops?.get(clip.trackId) ?? 0);
            return <div key={clip.nodeId} className={'timeline-clip ' + mediaClass + (selectedIds.includes(clip.nodeId) ? 'selected' : '')} role="button" tabIndex={0} title={clipTitle + ' · ' + actual.at.toFixed(2) + '–' + (actual.at + actual.duration).toFixed(2) + ' 秒' + groupHint} aria-label={clipTitle + '，开始 ' + actual.at.toFixed(2) + ' 秒'} aria-description={members === undefined ? undefined : `${members} 层，双击或按回车进入组合`} aria-pressed={selectedIds.includes(clip.nodeId)} data-clip-kind={kind} data-clip-size={size} data-node-id={clip.nodeId} data-start={actual.at} data-duration={actual.duration} style={{ left: 130 + actual.at * zoom, width, transform: shift ? `translateY(${shift}px)` : undefined, zIndex: drag?.ids.includes(clip.nodeId) ? 5 : undefined }}
              onKeyDown={event => {
                if (event.target !== event.currentTarget || event.nativeEvent.isComposing || gestureActive()) return;
                if (timelineContextShortcut(event)) {
                  event.preventDefault(); event.stopPropagation();
                  const bounds = event.currentTarget.getBoundingClientRect();
                  if (!selectedIds.includes(clip.nodeId)) selectRoot(clip.nodeId);
                  setParameters(false); setContext({ x: bounds.left, y: bounds.bottom, trackId: track.id, nodeId: clip.nodeId, focusTarget: event.currentTarget });
                } else if (event.key === 'Enter' || event.code === 'Space') {
                  event.preventDefault(); event.stopPropagation(); if (event.repeat) return;
                  if (event.code === 'Space') (event.shiftKey || event.ctrlKey || event.metaKey ? selectMultiple : selectRoot)(clip.nodeId);
                  else void openClipEditor(item);
                }
              }}
              data-multiselected={selectedIds.includes(clip.nodeId)}
              onDoubleClick={event => { event.stopPropagation(); void openClipEditor(item); }}
              onContextMenu={event => { event.preventDefault(); event.stopPropagation(); if (gestureActive()) return; if (!selectedIds.includes(clip.nodeId)) selectRoot(clip.nodeId); setParameters(false); setContext({ x: event.clientX, y: event.clientY, trackId: track.id, nodeId: clip.nodeId, focusTarget: event.currentTarget }); }}
              onPointerDown={event => {
                if (event.button !== 0 || gestureActive()) return;
                event.preventDefault(); event.stopPropagation(); setContext(undefined); event.currentTarget.focus({ preventScroll: true });
                if (event.ctrlKey || event.metaKey || event.shiftKey) { selectMultiple(clip.nodeId); return; }
                const target = event.target as Element;
                const mode: TimelineDragMode = target.classList.contains('timeline-resize-left') ? 'left' : target.classList.contains('timeline-resize-right') ? 'right' : target.classList.contains('timeline-fade-in') ? 'fadeIn' : target.classList.contains('timeline-fade-out') ? 'fadeOut' : 'move';
                const ids = mode === 'move' && selectedIds.includes(clip.nodeId) ? selectionIds() : [clip.nodeId];
                if (ids.length > 1) { setSelected(clip.nodeId); setNestedSelection(undefined); setParameters(false); }
                else selectRoot(clip.nodeId);
                event.currentTarget.setPointerCapture(event.pointerId); pointer.current = { x: event.clientX, y: event.clientY, shift: event.shiftKey };
                const media = animation?.kind === 'audioClip' ? animation : animation?.kind === 'visual' && animation.content === 'video' ? animation : undefined;
                const offset = media?.kind === 'audioClip' ? media.offset : media?.mediaOffset;
                const initial = { at: clip.at, duration: clip.duration, trackId: clip.trackId, offset, fadeIn: media?.fadeIn, fadeOut: media?.fadeOut };
                dragRef.current = { id: clip.nodeId, ids, clips: model.clips, project, element: event.currentTarget, pointerId: event.pointerId, x: event.clientX, y: event.clientY, scrollLeft: surface.current?.scrollLeft ?? 0, ...initial, mode, sourceDuration: media?.sourceDuration };
                positionRef.current = initial; setDrag(dragRef.current); setPosition(initial);
              }}
              onPointerMove={event => { if (dragRef.current?.id !== clip.nodeId || dragRef.current.pointerId !== event.pointerId) return; pointer.current = { x: event.clientX, y: event.clientY, shift: event.shiftKey }; dragFrame.schedule(); }}
              onPointerUp={event => {
                const current = dragRef.current; if (current?.id !== clip.nodeId || current.pointerId !== event.pointerId) return;
                pointer.current = { x: event.clientX, y: event.clientY, shift: event.shiftKey }; dragFrame.flush();
                const next = positionRef.current; if (!next) return;
                cancelGestures(!current.moved);
                if (!current.moved) return;
                const clips = next.clips ?? model.clips.map(item => item.nodeId === clip.nodeId ? { ...item, at: next.at, duration: next.duration, trackId: next.trackId } : item);
                if (current.mode === 'move') arrangeSelection(clips);
                else if ((current.mode === 'left' || current.mode === 'right') && (next.at !== current.at || next.duration !== current.duration || next.offset !== current.offset)) resize(next.duration, clips, clip.nodeId, { offset: next.offset }, true);
                else if (current.mode === 'fadeIn' || current.mode === 'fadeOut') { const key = current.mode; if (next[key] !== current[key]) editNode((target, _, targetGraph) => patchMediaFade(targetGraph, target, key, next[key] ?? 0), clip.nodeId, true); }
              }}>
              {audioAssetId && <AudioWaveform url={assetUrl(audioAssetId)} offset={drag?.id === clip.nodeId ? position?.offset ?? audio.offset : audio.offset} duration={actual.duration} start={actual.at} />}
              {videoAssetId && <TimelineVideoThumbnail src={assetUrl(videoAssetId)} offset={(drag?.id === clip.nodeId ? position?.offset : undefined) ?? (animation?.kind === 'visual' ? animation.mediaOffset : 0)} duration={actual.duration} loop={animation?.kind === 'visual' && animation.loop} start={actual.at} />}
              {thumbnailSource && <span className="timeline-clip-thumbnails" aria-hidden="true" data-thumbnail-asset={thumbnailAssetId} style={{ backgroundImage: `url(${JSON.stringify(thumbnailSource)})` }} />}
              <LaneClipCaption kind={kind} name={clipTitle} duration={actual.duration} size={size} members={members} />{(() => {
                const media = animation?.kind === 'audioClip' || animation?.kind === 'visual' && animation.content === 'video';
                const fadeIn = Math.min(actual.duration, (drag?.id === clip.nodeId ? position?.fadeIn : undefined) ?? (media ? animation.fadeIn ?? 0 : 0));
                const fadeOut = Math.min(actual.duration, (drag?.id === clip.nodeId ? position?.fadeOut : undefined) ?? (media ? animation.fadeOut ?? 0 : 0));
                return !['playSound', 'callFunction'].includes(item.type) && <><i className={'timeline-resize timeline-resize-right' + (media ? ' media-edge' : '')} title="拖动调整出点" />{media && <i className="timeline-resize timeline-resize-left" title="拖动调整入点" />}{media && actual.duration * zoom > 80 && <>
                  {fadeIn > 0 && <span className="timeline-fade-region" aria-hidden="true" style={{ width: fadeIn * zoom, clipPath: 'polygon(0 0, 100% 0, 0 100%)' }} />}
                  {fadeOut > 0 && <span className="timeline-fade-region" aria-hidden="true" style={{ right: 0, left: 'auto', width: fadeOut * zoom, clipPath: 'polygon(0 0, 100% 0, 100% 100%)' }} />}
                  {(['fadeIn', 'fadeOut'] as const).map(key => {
                    const value = key === 'fadeIn' ? fadeIn : fadeOut;
                    return <i key={key} className={'timeline-fade-handle ' + (key === 'fadeIn' ? 'timeline-fade-in' : 'timeline-fade-out')} role="slider" tabIndex={0} aria-label={clipTitle + (key === 'fadeIn' ? '淡入' : '淡出')} aria-valuemin={0} aria-valuemax={actual.duration} aria-valuenow={Number(value.toFixed(3))} aria-valuetext={value.toFixed(2) + ' 秒'} style={{ [key === 'fadeIn' ? 'left' : 'right']: `clamp(12px, ${value * zoom}px, calc(100% - 12px))` }} title={(key === 'fadeIn' ? '淡入 ' : '淡出 ') + value.toFixed(2) + ' 秒'} onKeyDown={event => {
                      event.stopPropagation();
                      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                      event.preventDefault();
                      const direction = (event.key === 'ArrowRight' ? 1 : -1) * (key === 'fadeIn' ? 1 : -1);
                      const next = event.key === 'Home' ? 0 : event.key === 'End' ? actual.duration : Math.max(0, Math.min(actual.duration, value + direction * (event.shiftKey ? 1 : .1)));
                      editNode((target, _, targetGraph) => patchMediaFade(targetGraph, target, key, next), clip.nodeId);
                    }} />;
                  })}
                </>}</>;
              })()}
              {animation && (item.type === 'savedAction' || item.type === 'showCharacter') && (animation.kind === 'visual' || animation.kind === 'animate' || animation.kind === 'show' || animation.kind === 'camera') && <PerformanceKeyframeMarkers project={project} action={animation} entranceDuration={clip.entranceDuration ?? clip.duration} duration={clip.duration} displayDuration={actual.duration} start={actual.at} zoom={zoom} busy={gestureActive} select={() => { setContext(undefined); selectRoot(item.id); setParameters(false); }} seek={onSeek} edit={(key, operation) => {
                let at: number | undefined;
                const result = editFrameNode((source, draft, target) => { at = editPerformanceKey(draft, target, source, key, operation, clip.entranceDuration ?? clip.duration); }, item.id);
                return result ? { at } : undefined;
              }} />}
            </div>;
          })}
        </div>
        {showLifetimes && lifetimesByTrack.get(track.id)?.map(lane => { const { row } = lane; return <div className="timeline-track lifetime-track" data-lane-owner={track.id} data-node-id={row.nodeId} key={lane.key} aria-label={`实例生命周期 ${row.name}`}>
          <TimelineLifetimeHead lane={lane} expanded={expandedLifetimes.has(lane.key)} onToggle={() => toggleLifetime(lane)} onOpenDetails={() => selectLifetime(row, true)} />
          <LifetimeSpan context={project} row={row} zoom={zoom} onSelect={afterEdit => selectLifetime(row, false, afterEdit)} onOpen={() => openComposition(row.nodeId, row.objectPath?.length ? row.instanceId : undefined)} onEdit={row.objectPath?.length && !graph.links.some(link => link.toNodeId === row.nodeId && link.toPinId.startsWith('object_')) ? (delta, resizing) => run('调整子对象显示区间', (draft, target) => {
            editTimelineVisualLifetime(draft, target, row.nodeId, row.instanceId, delta, resizing);
          }) : row.kind === 'visual' && !row.objectPath?.length ? (delta, resizing) => {
            const duration = Math.max(.05, row.until - row.at + delta);
            const clips = model.clips.map(clip => clip.nodeId === row.nodeId ? { ...clip, ...(resizing ? { duration } : { at: Math.max(0, clip.at + delta) }) } : clip);
            if (resizing) resize(duration, clips, row.nodeId); else arrange(clips);
          } : row.kind === 'actor' ? (delta, resizing) => {
            if (resizing) run('调整角色结束时间', (draft, target) => { setTimelineActorEnd(draft, target, row.nodeId, Math.max(row.at, row.until + delta)); });
            else run('移动角色生命周期', (draft, target) => { moveTimelineActorLifetime(draft, target, row.nodeId, Math.max(0, row.at + delta)); });
          } : undefined} />
        </div>; })}
        {propertyTargets.filter(target => target.clip.trackId === track.id).flatMap(target => Object.entries(target.resolved.action.curves ?? {}).map(([key, frames]) => frames?.length ? <div key={`${propertyKey(target.identity)}/${key}`} data-lane-owner={track.id} data-property-owner={propertyKey(target.identity)} className="timeline-track property-curve-track" aria-label={`属性轨道 ${visualCurveFields[key as VisualCurveProperty][0]}`}>
          <span className="lifetime-label" title={`${target.name} · ${visualCurveFields[key as VisualCurveProperty][0]}`}>{target.name} · {visualCurveFields[key as VisualCurveProperty][0]}</span>
          <PropertyFrameTimeline context={project} frames={frames} duration={target.clip.duration} label={visualCurveFields[key as VisualCurveProperty][0]} start={target.resolved.at} zoom={zoom} onSeek={onSeek} onSelect={() => selectObject(target.identity.nodeId, target.identity.instanceId)} onChange={frames => !!editFrameNode((source, draft, graph) => {
            const action = actionSchema.parse(JSON.parse(String(source.properties.action)));
            if (action.kind !== 'visual' && action.kind !== 'animate') return;
            if (action.kind === 'visual') {
              let object = action; for (const index of target.path) object = object.children![index];
              setCompositionCurve(draft, graph, source.id, object.instanceId, key as VisualCurveProperty, frames);
              return;
            } else { action.curves = { ...action.curves }; if (frames.length) action.curves[key as keyof typeof action.curves] = frames; else delete action.curves[key as keyof typeof action.curves]; }
            source.properties.action = JSON.stringify(action);
          }, target.identity.nodeId)} />
        </div> : null))}
        {entranceTargets.filter(target => target.clip.trackId === track.id).map(target => <div key={propertyKey(target.identity) + '/entrance/' + target.key} data-lane-owner={track.id} data-property-owner={propertyKey(target.identity)} className="timeline-track property-curve-track entrance-offset-track" aria-label={'入场偏移轨道 ' + entranceOffsetFields[target.key][0]}>
          <span className="lifetime-label" title={target.source.name + ' · ' + entranceOffsetFields[target.key][0]}>{target.source.name} · {entranceOffsetFields[target.key][0]}</span>
          <PropertyFrameTimeline context={project} frames={target.frames} duration={target.clip.entranceDuration ?? target.clip.duration} maxTime={target.clip.entranceDuration ?? target.clip.duration} label={entranceOffsetFields[target.key][0]} start={target.clip.at} zoom={zoom} onSeek={onSeek} onSelect={() => selectRoot(target.identity.nodeId)} onChange={frames => !!editFrameNode(source => setMoveOffsetTimelineFrames(source, target.key, target.clip.entranceDuration ?? target.clip.duration, frames), target.identity.nodeId)} />
        </div>)}
        {afterTargets.filter(target => target.clip.trackId === track.id).map(target=><div key={propertyKey(target.identity)+'/after/'+target.key} data-lane-owner={track.id} data-property-owner={propertyKey(target.identity)} className="timeline-track property-curve-track after-offset-track" aria-label={'入场后轨道 '+entranceOffsetFields[target.key][0]}>
          <span className="lifetime-label">{target.source.name} · 入场后{entranceOffsetFields[target.key][0]}</span>
          <PropertyFrameTimeline context={project} frames={target.frames} duration={target.duration} label={'入场后'+entranceOffsetFields[target.key][0]} start={target.clip.at+(target.clip.entranceDuration ?? target.clip.duration)} zoom={zoom} onSeek={onSeek} onSelect={() => selectRoot(target.identity.nodeId)} onChange={(frames, operation) => !!editFrameNode(source => setAfterOffsetCurve(source, target.key, movedFrameLast(frames, operation)), target.identity.nodeId)} />
        </div>)}
        </Fragment>)}
        <TimelinePlayheadLine className="timeline-playhead" labelWidth={130} clock={clock} zoom={zoom} />
        <div key={reviewScope} ref={scrub.hoverRef} className="timeline-scrub-guide" aria-hidden="true" hidden />
      </div>
    </div>;
    const trackPlacement = node && clip && !isNested && <details className="timeline-clip-placement"><summary>所在轨道：{model.tracks.find(track => track.id === clip.trackId)?.name}</summary><label>移动到轨道<select aria-label="片段所在轨道" value={clip.trackId} onChange={event => arrange(model.clips.map(item => item.nodeId === node.id ? { ...item, trackId: event.target.value } : item))}>{model.tracks.map(track => <option key={track.id} value={track.id}>{track.name}</option>)}</select></label></details>;
    const contextNode = graph.nodes.find(item => item.id === context?.nodeId);
    const contextAction = contextNode && rawSavedBlueprintAction(contextNode);
    const contextGroup = contextAction?.kind === 'visual' && contextAction.content === 'group' ? contextAction : undefined;
    const inspectorKind: TimelineInspectorKind = selectedIds.length > 1 ? 'multiple' : editedObject ? visualLaneKind(editedObject) : isNested ? 'unavailable' : node ? timelineLaneKind(node, selectedAction) : 'timeline';
    const editAudio = (patch: Partial<AudioClip>) => {
      if (!clip) return;
      editNode((target, draft, targetGraph) => {
        patchAudioClipNode(target, patch);
        const resolved = timelineNodeActions(draft, targetGraph, target).find(action => action.kind === 'audioClip');
        if (resolved && !targetGraph.links.some(link => link.toNodeId === target.id && link.toPinId === 'clip_duration')) {
          const duration = trimTimelineClip({ ...clip, duration: resolved.duration }, model.clips).duration;
          if (duration < resolved.duration) patchAudioClipNode(target, { duration });
        }
      });
    };
    const inspectorTitle = inspectorKind === 'multiple' ? `已选择 ${selectedIds.length} 个片段` : inspectorKind === 'unavailable' ? '子对象不可用' : inspectorKind === 'timeline' ? '时间轴概览' : editedObject || resolvedAudio ? laneTypes[inspectorKind][0] + '片段' : node?.name ?? '';
    const inspector = <>{context && <TimelineContextMenu point={context} onClose={() => setContext(undefined)} label={context.nodeId ? '片段右键菜单' : '轨道右键菜单'}>
      {context.nodeId ? <ClipMenuItems onSeek={() => { const target = model.clips.find(c => c.nodeId === context.nodeId); if (target) onSeek(target.at); setContext(undefined); }} onProperties={() => openDetails(context.nodeId!)} onDuplicate={duplicate} onGroup={makeGroup} onEnter={contextNode && (contextGroup || timelineForNode(project, contextNode)) ? () => { void openClipEditor(contextNode); setContext(undefined); } : undefined} onSave={contextNode && contextGroup ? () => saveGroup(contextNode.id, contextGroup.instanceId) : undefined} onRemove={() => { remove(); setContext(undefined); }} /> : <>
        <button role="menuitem" autoFocus onClick={() => { const input = Array.from(surface.current?.querySelectorAll<HTMLInputElement>('.timeline-track-name input') ?? []).find(input => input.closest<HTMLElement>('[data-track-id]')?.dataset.trackId === context.trackId); setContext(undefined); input?.focus(); input?.select(); }}>重命名轨道</button>
        {emptyTrackCount > 0 && clipsByTrack.size > 0 && <button role="menuitem" onClick={() => { setHideEmptyTracks(!emptyTracksCollapsed); setContext(undefined); }}>{emptyTracksCollapsed ? '显示全部空轨道' : '暂时隐藏空轨道'}</button>}
        <button role="menuitem" disabled={!model.clips.some(c => c.trackId === context.trackId)} onClick={() => { if (arrange(model.clips.filter(c => c.trackId !== context.trackId))) selectRoot(undefined); setContext(undefined); }}>清空轨道片段</button>
        <button role="menuitem" disabled={model.tracks.length <= 1} className="danger-text" onClick={() => { if (run('删除轨道及片段', (draft, target) => arrangePerformanceTimeline(draft, target, model.clips.filter(c => c.trackId !== context.trackId), model.tracks.filter(t => t.id !== context.trackId)))) selectRoot(undefined); setContext(undefined); }}>删除轨道及其片段</button>
      </>}
    </TimelineContextMenu>}{publicInputs}
     {node && clip && !parameters && <section id="timeline-clip-properties" ref={inspectorElement} tabIndex={-1} className="timeline-inspector" data-inspector-kind={inspectorKind} role="region" aria-label="演出片段参数">
      <TimelineInspectorHeading kind={inspectorKind} title={inspectorTitle} name={selectedIds.length > 1 || isNested ? undefined : editedObject ? { label: '片段名称', value: editedObject.name, maxLength: 120, onChange: name => editNode(target => patchVisualClipNode(target, { name })) } : resolvedAudio ? { label: '音频片段名称', value: resolvedAudio.name, onChange: name => editAudio({ name }) } : undefined}>
        {!isNested && selectedIds.length <= 1 && <button className="icon-button danger-text" aria-label="删除片段" title="删除片段" onClick={remove}><Trash2 size={15} /></button>}
      </TimelineInspectorHeading>
      {selectedIds.length > 1 ? <div className="timeline-selection-summary" role="group" aria-label="多选片段操作"><div><button type="button" className="small-button" onClick={duplicate}>复制所选片段</button><button type="button" className="small-button" onClick={makeGroup}>制作组合</button><button type="button" className="small-button danger-text" onClick={remove}>删除所选片段</button><button type="button" className="small-button" onClick={() => selectRoot(node.id)}>只选当前片段</button></div></div> : <>
      {propertyIdentity && (Object.keys(propertyAction?.curves ?? {}).length > 0 || entranceSelected) && <button aria-pressed={pinnedProperties.some(item => propertyKey(item) === propertyKey(propertyIdentity))} onClick={() => setPinnedProperties(items => items.some(item => propertyKey(item) === propertyKey(propertyIdentity)) ? items.filter(item => propertyKey(item) !== propertyKey(propertyIdentity)) : [...items, propertyIdentity])}>保留属性轨道</button>}
      {!!pinnedProperties.length && <button onClick={() => setPinnedProperties([])}>取消保留所有属性轨道</button>}
      {!isNested && !resolvedAudio && <div className="timeline-timing-fields"><label>开始（秒）<NumberInput aria-label="片段开始秒数" min={0} value={clip.at} step={.05} onChange={event => arrange(model.clips.map(item => item.nodeId === node.id ? { ...item, at: Number(event.target.value) } : item))} /></label>{editedObject && <TimelineVariableTarget key={node.id} fieldKey="duration" action={visualVariables?.variableAction('duration')}><label><span>时长（秒）</span><NumberInput aria-label="片段显示时长" disabled={visualVariables?.parameterIndex.computed.has('object_duration')} min={.05} step={.1} value={clip.duration} onChange={event => { const next = trimTimelineClip({ ...clip, duration: Math.max(.05, Number(event.target.value)) }, model.clips); resize(next.duration, model.clips.map(item => item.nodeId === node.id ? next : item)); }} /></label></TimelineVariableTarget>}</div>}
      {!resolvedAudio && trackPlacement}
      {node.type === 'showCharacter' && <button className="small-button" onClick={() => { const added = run('添加实例关键帧', (draft, target) => addTimelineActorAnimation(draft, target, node.id)); if (added) selectRoot(added.value); }}>添加实例关键帧</button>}
      {(node.type === 'showCharacter' || selectedAction?.kind === 'show' || selectedAction?.kind === 'animate' || selectedAction?.kind === 'playActorMotion') && <button className="small-button" onClick={() => { const added = run('接续角色动画', (draft, target) => appendTimelineActorMotion(draft, target, node.id), true); if (added) selectRoot(added.value); }}>接续角色动画</button>}
      {selectedAction?.kind === 'playActorMotion' && <ActionEditor project={project} action={selectedAction} assetUrl={assetUrl} onChange={action => editNode(target => { target.properties.action = JSON.stringify(action); }, node.id, true, true)} />}
      {(node.type === 'showChapter' || timelineForNode(project, node)) && <button className="small-button" disabled={generatingChapter} onClick={() => void openClipEditor(node)}>编辑内部时间轴</button>}
      {selectedAction?.kind === "show" && <ActionEditor project={project} action={selectedAction} entranceOffsets={false} onChange={action => editNode(target => { target.properties.action = JSON.stringify(action); })} />}
      {entranceSelected && <EntranceOffsetsEditor node={node} context={project} edit={(change, separate) => !!editNode(change, node.id, separate, true)} start={clip.at} duration={clip.entranceDuration ?? clip.duration} onSeek={onSeek} />}
      {resolvedAudio && <TimelineAudioClipEditor key={node.id} project={project} clip={resolvedAudio} assetUrl={assetUrl} timelinePlacement={{ at: clip.at, onStartChange: at => arrange(model.clips.map(item => item.nodeId === node.id ? { ...item, at } : item)), trackControl: trackPlacement }} linked={new Set(graph.links.filter(link => link.toNodeId === node.id).map(link => link.toPinId))} onExpose={exposeNodeVariable} onChange={editAudio} />}
      {selectedAction?.kind === 'animate' && <TimelineKeyframes project={project} action={selectedAction} start={clip.at} onSeek={onSeek} onChange={(action, separate) => editNode(target => { target.properties.action = JSON.stringify(action); }, node.id, separate, true)} />}
      {isNested && <div className="field-row"><strong>子对象：{editedObject?.name ?? '已移除或标识重复'}</strong><button onClick={() => openDetails(node.id)}>返回外层组合</button></div>}
      {visualView && visualVariables && <VisualClipInspector key={node.id + '/' + visualView.object.instanceId} project={project} graph={graph} view={visualView} {...visualVariables} assetUrl={assetUrl} clock={clock} onSeek={onSeek}
        onRegionTabChange={onRegionTabChange} onRegionChange={onRegionChange}
        onChange={patch => run('编辑片段属性', (draft, target) => patchCompositionObject(draft, target, node.id, visualView.object.instanceId, patch))}
        onPose={(key, value) => run('编辑画面变换', (draft, target) => setCompositionPose(draft, target, node.id, visualView.object.instanceId, getTime(), { [key]: value }))}
        onKeyframe={key => run('切换属性关键帧', (draft, target) => toggleCompositionKeyframe(draft, target, node.id, visualView.object.instanceId, getTime(), key), true)}
        onVariableMode={(field, mode) => run('设置变量关键帧模式', (draft, target) => setCompositionVariableMode(draft, target, node.id, visualView.object.instanceId, field.path, mode), true)}
        onEditCurve={(key, frames) => !!run('编辑属性关键帧', (draft, target) => setCompositionCurve(draft, target, node.id, visualView.object.instanceId, key, frames), true)}
        onEffects={(next, separate) => run('编辑片段动画与效果', (draft, target) => editCompositionEffects(draft, target, node.id, visualView.object.instanceId, next), separate)}
        onParameterValue={(field, value) => run('编辑片段属性', (draft, target) => setCompositionField(draft, target, node.id, visualView.object.instanceId, field.path, value))}
        onRemoveParameter={id => run('移除组合变量', (draft, target) => removeCompositionParameter(draft, target, node.id, visualView.object.instanceId, id))}
        onRenameParameter={(id, name) => run('重命名组合变量', (draft, target) => renameCompositionParameter(draft, target, node.id, visualView.object.instanceId, id, name))}
        onOpen={() => visualView.object.compositionId ? onOpenTimeline?.(visualView.object.compositionId) : openComposition(node.id, visualView.object.instanceId)} onSave={() => saveGroup()}
        onResource={() => onOpenTimeline?.(visualView.object.compositionId!)} onDetach={() => run('转为本地组合', (draft, target) => detachCompositionResource(draft, target, node.id, visualView.object.instanceId))}
        onGlyphParticles={() => { const result = run('生成字形粒子', (draft, target) => { const groupedId = groupTimelineSelection(draft, target, [node.id]); const root = rawSavedBlueprintAction(target.nodes.find(item => item.id === groupedId)!) as VisualObject; const id = addCompositionGlyphParticles(draft, target, groupedId, root.instanceId, visualView.object.instanceId); return { groupedId, groupId: root.instanceId, id }; }); if (result) setComposition({ projectId: project.id, graphId: graph.id, nodeId: result.value.groupedId, groupId: result.value.groupId, selectedId: result.value.id }); }} />}
      {!isNested && !editedObject && !resolvedAudio && <BlueprintNodeFields project={project} graph={graph} node={node} edit={editNode} />}
      {!isNested && !editedObject && <TimelineNodeParameters key={'parameters:' + node.id} project={project} graph={graph} node={node} assetUrl={assetUrl} edit={editNode} onDefault={setInputDefault} onRename={renameInput} onBlueprint={onBlueprint}
        onDisconnect={pinId => run('解除时间轴变量关联', (_, target) => useTimelineDefault(target, node.id, pinId), true)} onExpose={exposeNodeVariable} />}
      </>}
    </section>}
  </>;
  return preview ? <PerformanceDock previewTitle={graph.name} panelActions={{ inspector: <button type="button" className="icon-button" aria-label="时间轴设置" title={parameters && node ? '返回片段属性' : '时间轴设置：名称、总时长与时间轴变量'} aria-pressed={parameters || !node} disabled={!node} onClick={() => setParameters(current => !current)}><Settings2 size={15} /></button> }} panels={{
    library: <PerformanceLibrary commit={commit} project={project} assetUrl={assetUrl} currentGraphId={graph.id} {...libraryActions} />,
    preview: <div className="timeline-preview"><TimelineFilteredPreview clock={clock} filter={previewFilter} editing={previewEditing}>{preview}</TimelineFilteredPreview></div>,
    timeline: <>{toolbar}{tracks}</>, inspector,
  }} /> : <div className="performance-timeline" aria-label="演出轨道编辑器">{toolbar}{tracks}{inspector}</div>;
}
