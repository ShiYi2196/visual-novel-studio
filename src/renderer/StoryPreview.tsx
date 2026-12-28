import { renderActorLayers } from './ActorLayers';
import { previewActorLook } from '../core/character-appearance';
import { performancePreviewAudio, previewAudioKey, previewClipGain, previewMusicGain } from '../core/preview-audio';
import { musicTrackLabel } from '../core/music-tracks';
import { previewAudioAt, previewAudioGain, type PreviewAudioEvent } from '../core/preview-audio';
import { gameRuntimePreviewSettings } from '../core/game-runtime-preview';
import { resolveStoryHudPreview } from '../core/story-hud';
import { StoryPreviewScrubber } from './StoryPreviewScrubber';
import { TimelinePlayerTransport } from './TimelinePlayerTransport';
import { NumericEditContext, useLiveParameterEdit } from './NumericEditContext';
import { VisualEditingSurface, VisualObjectPreview } from './VisualObjectPreview';
import { actorInstanceLabel, actorKey } from '../core/actor-instance';
import { lazy, Suspense, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type CSSProperties, type ComponentProps } from 'react';
import { addLineTrack, createLinePerformance, putLineCue } from '../core/line-performance';
import { sampleLineStoryCues } from '../core/line-story-cue';
import { LinePerformanceContext } from './LinePerformanceContext';
import type { LineStageWrite } from './LinePerformanceEditor';
import type { TimelinePreviewClock } from '../core/timeline-preview-clock';
import { CompositionEditingContext } from './CompositionEditingContext';
import { Clapperboard, GitBranch, Image, Music2, Play, Pause, Square, Volume2 } from 'lucide-react';
import { effectiveCharacter, type Asset, type Project, type StageAction, type StoryLine } from '../core/model';
import type { TextSourceLocation } from '../core/text-script';
import { initialPreviewStage, linePlaybackAudio, sampleLinePlaybackFrame, linePlaybackPlan, type PreviewCamera, type PreviewSelection } from '../core/line-preview';
import { createLinePreviewReader } from '../core/line-preview-cache';
import { previewFrameSlot } from '../core/preview-clock';
import { persistentVideoPreviewEnd, persistentVideoSpans } from '../core/preview-video';
import { readVideoDuration } from './audio-metadata';
import { storyCanvasVisibility, useGodotStoryCanvas } from './useGodotStoryCanvas';
import { StoryCanvasDraftContext, useStoryCanvasDraft } from './useStoryCanvasDraft';
import { DialoguePreview } from './DialoguePreview';
import { ChoicePreview } from './UiChoicePreview';
import { uiChoicePreviewRecords } from '../core/ui-repeat-preview';
import { InteractionStage, useInteractionReference } from './StageEditor';
import { SceneObjectPreview } from './SceneObjectPreview';
import { StageTools, useStageEditing } from './StageTools';
import { ModuleStageActions, type ModuleStageOptions } from './ModuleStageActions';
import { PassageAudioButton } from './PassageAudioButton';
import type { Commit } from './editor';
import { ChapterStage, ChapterStageLayer } from './ChapterPreview';
import type { PreviewRouteChoices } from '../core/preview-route';
import { performancePlayback } from '../core/standalone-performance';
import { followingPerformancePreview, performanceTransitionDuration, samplePerformanceTransitionFrame } from '../core/performance-preview';
import { PlaybackStage } from './UiStagePreview';
import { StageViewportPreview } from './StageViewportPreview';
import { StoryHudPreview } from './StoryHudPreview';
import { usePreviewPerformanceSplit } from './usePreviewPerformanceSplit';
import { CharacterActorImage } from './CharacterActorImage';
import { useUiImageDimensions } from './UiImageFrames';
import { findLine } from './editor';
import { effectiveTextStyle, textExitPlan, textRevealPlan } from '../core/text-presentation';
import { lineMarks } from '../core/text-spans';
import { wrapTimelinePlayback, type TimelineRange } from '../core/timeline-review-range';
import { UiToolbarPopover } from './UiToolbarPopover';
import './story-authoring-controls.css';
import './ui-layout-toolbar.css';
const LinePerformanceEditor = lazy(() => import('./LinePerformanceEditor'));

export type TextPreviewSelection = PreviewSelection;
export interface TextPreviewProps {
  project: Project; source: string; sourceMap: TextSourceLocation[]; cursorOffset?: number;
  selection?: TextPreviewSelection; assetUrl: (id?: string) => string | undefined;
  headerActions?: ReactNode; alternateContent?: ReactNode; suspended?: boolean;
  commit?: Commit; editDisabled?: string; nodeSelection?: string;
  performanceContent?: (selection: { nodeId?: string; lineId?: string }, select: (selection: PreviewSelection) => void, following: boolean, project: Project, commit?: Commit) => ReactNode;
  onNotice?: (message: string) => void;
  clock?: TimelinePreviewClock;
  minimumDuration?: number;
  playbackRequest?: number;
  playbackRange?: TimelineRange;
  embeddedTimeline?: boolean;
  allowSuspend?: boolean;
  moduleStage?: ModuleStageOptions;
  openLineSheet?: string;
}
interface LocatedLine extends PreviewSelection { line: StoryLine }
interface ActiveLine { selected?: LocatedLine; nodeId?: string; sourceLine?: number; actionCount?: number }
const cameraTransform = (camera: PreviewCamera) => `translate(${camera.x * 100}%, ${camera.y * 100}%) scale(${camera.zoom}) rotate(${camera.rotation}deg)`;
const actorTransform = (actor: { scale: number; rotation: number }) => `translate(-50%, -100%) scale(${actor.scale}) rotate(${actor.rotation}deg)`;
const easing = (value: string) => ({ linear: 'linear', ease: 'ease-in-out', easein: 'ease-in', easeout: 'ease-out' })[value] ?? 'ease-in-out';

function StoryActorBox({ project, asset, measure, style, ...props }: ComponentProps<'div'> & { project: Project; asset?: Asset; measure?: string }) {
  // 旧素材可能没有尺寸。仅在需要命中框时读取原图尺寸，和 Godot 的立绘矩形对齐。
  const decoded = useUiImageDimensions(measure ?? '');
  const width = asset?.width ?? decoded?.width;
  const height = asset?.height ?? decoded?.height ?? project.height * .88;
  return <div {...props} style={{ ...style, height: height / project.height * 100 + '%', width: width ? width / project.width * 100 + '%' : undefined }} />;
}

function PreviewAudioPlayer({ gain = 1, ...props }: ComponentProps<'audio'> & { gain?: number }) {
  const player = useRef<HTMLAudioElement>(null);
  useEffect(() => { if (player.current) player.current.volume = gain; }, [gain]);
  useEffect(() => {
    const audio = player.current;
    // Restore the source after a development StrictMode cleanup, and when React
    // reuses this player for a changed asset URL.
    if (audio && props.src && audio.getAttribute('src') !== props.src) audio.src = props.src;
    // Removing a native player does not stop a retained media element. Suspending
    // the preview or replacing this source must also stop manual auditions.
    return () => { if (audio) { audio.pause(); audio.removeAttribute('src'); audio.load(); } };
  }, [props.src]);
  return <audio {...props} ref={player} />;
}

export function TextPreview(props: TextPreviewProps) {
  const [paused, setPaused] = useState(() => {
    try { return localStorage.getItem('vns:text-preview-paused') === 'true'; } catch { return false; }
  });
  useEffect(() => {
    if (props.moduleStage?.revealInteraction) setPaused(false);
  }, [props.moduleStage?.revealInteraction]);
  const suspendLabel = paused ? '恢复实时预览' : '暂停实时预览';
  const suspendControl = props.allowSuspend ? <button type="button" className={`small-button preview-suspend-toggle${props.moduleStage ? ' module-suspend' : ''}`} aria-label={suspendLabel} aria-pressed={paused} title={paused ? '按当前台词恢复实时预览' : '暂停画面、演出和音频预览，专注文本编辑'} onClick={() => {
    const next = !paused; setPaused(next);
    try { localStorage.setItem('vns:text-preview-paused', String(next)); } catch { /* Optional view preference. */ }
  }}>{paused ? <Play size={13} /> : <Pause size={13} />}<span>{suspendLabel}</span></button> : undefined;
  if (props.alternateContent != null) return <div className="story-preview-content" data-preview-phase="structure">
    <div className="text-panel-heading preview-panel-heading story-author-preview-heading"><strong>剧情结构</strong><div className="spacer" />{props.headerActions}</div>
    {props.alternateContent}
  </div>;
  if (props.allowSuspend && paused) return <div className="story-preview-content" data-preview-phase="suspended">
    <div className="text-panel-heading preview-panel-heading story-author-preview-heading"><strong>实时预览</strong><div className="spacer" />{suspendControl}{props.headerActions}</div>
    <div className="preview-suspended" role="status"><Pause size={26} /><strong>实时预览已暂停</strong><p>可继续编辑剧本。恢复后显示当前台词。</p></div>
  </div>;
  return <EditableTextPreview {...props} suspendControl={suspendControl} />;
}

function EditableTextPreview(props: TextPreviewProps & { suspendControl?: ReactNode }) {
  const live = useLiveParameterEdit(props.project, props.commit);
  return <NumericEditContext.Provider value={live.controls}><LiveTextPreview {...props} project={live.project} commit={live.commit} /></NumericEditContext.Provider>;
}

function LiveTextPreview({ project, source, sourceMap, cursorOffset, selection, assetUrl, headerActions, suspended = false, commit, editDisabled, nodeSelection, performanceContent, onNotice, clock, minimumDuration = 0, playbackRequest, playbackRange, embeddedTimeline = false, suspendControl, openLineSheet, moduleStage }: Omit<TextPreviewProps, 'alternateContent'> & { suspendControl?: ReactNode }) {
  const compositionEditing = useContext(CompositionEditingContext);
  const readOnlyEditing = useMemo(() => compositionEditing && { ...compositionEditing, canSelect: () => false, selected: () => false, transform: undefined }, [compositionEditing]);
  const compositionRef = useRef(compositionEditing); compositionRef.current = compositionEditing;
  const loop = useRef<TimelineRange | undefined>(undefined);
  loop.current = embeddedTimeline && playbackRange ? { start: playbackRange.start * 1000, end: playbackRange.end * 1000 } : undefined;
  const nodesById = useMemo(() => new Map(project.nodes.map(node => [node.id, node])), [project.nodes]);
  const offsets = useMemo(() => { const result = [0]; for (let index = 0; index < source.length; index++) if (source[index] === '\n') result.push(index + 1); return result; }, [source]);
  const [followCursor, setFollowCursor] = useState(true);
  const [hudFilter, setHudFilter] = useState<'all' | 'hidden'>();
  const [editing, setEditing] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(openLineSheet !== undefined), [sheetId, setSheetId] = useState(openLineSheet);
  const [previewOrigin, setPreviewOrigin] = useState(0);
  const stageWrite = useRef<LineStageWrite | undefined>(undefined);
  const [detailSelection, setDetailSelection] = useState<PreviewSelection>();
  useEffect(() => setDetailSelection(undefined), [cursorOffset, selection?.nodeId, selection?.lineId]);
  const [pinned, setPinned] = useState<{ nodeId?: string; lineId?: string; sourceLine?: number; actionCount?: number }>();
  const active = useMemo<ActiveLine>(() => {
    const locateLine = (nodeId?: string, lineId?: string, first = false): LocatedLine | undefined => {
      const node = nodeId ? nodesById.get(nodeId) : undefined;
      const line = node?.kind === 'passage' ? first ? node.lines[0] : node.lines.find(item => item.id === lineId) : undefined;
      return node && line ? { nodeId: node.id, lineId: line.id, line } : undefined;
    };
    if (!followCursor && pinned) return { ...pinned, selected: locateLine(pinned.nodeId, pinned.lineId) };
    if (detailSelection) return { nodeId: detailSelection.nodeId, selected: locateLine(detailSelection.nodeId, detailSelection.lineId) };
    if (selection?.nodeId) return { nodeId: selection.nodeId, selected: locateLine(selection.nodeId, selection.lineId, !selection.lineId) };
    if (cursorOffset === undefined) return nodeSelection ? { nodeId: nodeSelection, selected: locateLine(nodeSelection, undefined, true) }
      : { selected: locateLine(project.nodes.find(node => node.kind === 'passage' && node.lines.length > 0)?.id, undefined, true) };
    let low = 0, high = offsets.length;
    while (low < high) { const mid = (low + high) >>> 1; if (offsets[mid] <= cursorOffset) low = mid + 1; else high = mid; }
    const sourceLine = Math.max(1, low);
    low = 0; high = sourceMap.length;
    while (low < high) { const mid = (low + high) >>> 1; if (sourceMap[mid].sourceLine <= sourceLine) low = mid + 1; else high = mid; }
    const location = sourceMap[low - 1];
    const node = nodeSelection ? nodesById.get(nodeSelection) : undefined;
    if (node && node.kind !== 'passage') return { nodeId: node.id, sourceLine };
    return { nodeId: nodeSelection ?? location?.nodeId, selected: node && node.id !== location?.nodeId ? locateLine(node.id, undefined, true) : locateLine(location?.nodeId, location?.lineId), sourceLine, actionCount: node && node.id !== location?.nodeId ? undefined : location?.actionCount };
  }, [followCursor, pinned, selection, detailSelection, cursorOffset, offsets, sourceMap, nodesById, nodeSelection, project.nodes]);
  const activeNodeId = active.nodeId ?? active.selected?.nodeId;
  const activeNode = activeNodeId ? nodesById.get(activeNodeId) : undefined;
  const interaction = activeNode?.kind === 'interaction' ? activeNode : undefined;
  const choice = activeNode?.kind === 'choice' ? activeNode : undefined;
  const decision = interaction ?? choice ?? (activeNode?.kind === 'exploration' ? activeNode : undefined);
  const initialRoute = selection?.nodeId === activeNodeId ? selection?.routeChoices : undefined;
  const [routeChoices, setRouteChoices] = useState<PreviewRouteChoices>(initialRoute ?? {});
  useEffect(() => { setRouteChoices(initialRoute ?? {}); setEditing(false); }, [project.id, activeNodeId, initialRoute]);
  const previewSelection = useMemo(() => active.selected ? { ...active.selected, routeChoices } : undefined, [active.selected, routeChoices]);
  const details = useMemo(() => !suspended ? performanceContent?.({ nodeId: active.nodeId ?? active.selected?.nodeId, lineId: active.selected?.lineId }, next => { if (followCursor) setDetailSelection(next); else setPinned({ nodeId: next.nodeId, lineId: next.lineId }); }, followCursor, project, commit) : undefined, [suspended, performanceContent, active.nodeId, active.selected?.nodeId, active.selected?.lineId, followCursor, project, commit]);
  const [readPreview] = useState(createLinePreviewReader);
  const full = useMemo(() => readPreview(project, decision ? { nodeId: decision.id, routeChoices } : previewSelection), [readPreview, project, decision, routeChoices, previewSelection]);
  const snapshot = useMemo(() => !previewSelection || active.actionCount === undefined ? full : readPreview(project, previewSelection, active.actionCount), [readPreview, project, previewSelection, active.actionCount, full]);
  const interactionPreview = useInteractionReference(project, interaction, snapshot);
  const routeDecisions = snapshot.routeDecisions.map((decision, index) => ({ decision, index })).filter(({ decision }) => {
    if (decision.options.length < 2) return false;
    const node = nodesById.get(decision.nodeId);
    return node?.kind !== 'minigame' || node.template !== 'preset' || node.success !== node.failure || node.success !== node.cancel
      || !project.gamePresets?.some(preset => preset.id === node.presetId && preset.scene);
  });
  const routeOverride = Object.keys(routeChoices).length > 0;
  const routePicker = (!interaction || interactionPreview.automatic) && (routeDecisions.length > 0 || routeOverride) && <UiToolbarPopover key={`${project.id}/${activeNodeId ?? ''}`} label="预览分支" title="选择当前画面沿用的示例剧情路径" icon={<GitBranch size={13} />} triggerText="预览分支">
    {snapshot.routeNote && <p className="text-preview-note">{snapshot.routeNote}</p>}
    {routeDecisions.map(({ decision, index }, visibleIndex) => <label key={decision.key}><span>第 {visibleIndex + 1} 步 · {decision.name}</span><select aria-label={`预览分支 ${visibleIndex + 1}：${decision.name}`} value={decision.selected} onChange={event => {
      stop(); setEditing(false);
      setRouteChoices(Object.fromEntries([...snapshot.routeDecisions.slice(0, index).map(item => [item.key, item.selected]), [decision.key, event.target.value]]));
    }}>{decision.options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}</select></label>)}
    {routeOverride && <button type="button" className="small-button" onClick={() => { stop(); setEditing(false); setRouteChoices({}); }}>恢复自动预览路径</button>}
  </UiToolbarPopover>;
  // Timeline authoring starts at its playhead; a story line's idle preview shows
  // the state after its actions. Sampling a timeline's end hides finished clips.
  const [elapsed, setElapsed] = useState<number | undefined>(embeddedTimeline ? 0 : undefined);
  const [phase, setPhase] = useState<'idle' | 'actions' | 'dialogue' | 'paused' | 'finished'>('idle');
  const [audioError, setAudioError] = useState('');
  const [auditionMusic, setAuditionMusic] = useState(false);
  const [audioUntil, setAudioUntil] = useState(0);
  const [seekExtent, setSeekExtent] = useState(0);
  const cancel = useRef<(() => void) | undefined>(undefined);
  const split = usePreviewPerformanceSplit(openLineSheet !== undefined ? 'vns:line-preview-height' : 'vns:story-preview-height', openLineSheet !== undefined ? 48 : 52);
  const bodyRef = split.root;
  const monitorRef = useRef<HTMLDivElement>(null);
  const chapter = activeNode?.kind === 'chapterTitle' ? activeNode : undefined;
  const playbackBefore = useMemo(() => chapter ? initialPreviewStage() : full.before, [full.before, chapter]);
  const plan = useMemo(() => linePlaybackPlan(playbackBefore, chapter ? [{ ...chapter, kind: 'chapter', wait: true }] : full.actions, project), [playbackBefore, full.actions, chapter, project]);
  const performanceSettings = useMemo(() => full.line?.silent ? performancePlayback(project, full.line) : chapter ? performancePlayback(project, { actions: [{ ...chapter, kind: 'chapter' }], playback: chapter.playback }) : undefined, [project, full.line, chapter]);
  const videoSpans = useMemo(() => performanceSettings ? [] : persistentVideoSpans(playbackBefore, plan), [performanceSettings, playbackBefore, plan]);
  const videoSources = useMemo(() => {
    const missing = videoSpans.filter(span => span.object.sourceDuration === undefined).map(span => span.object.assetId).filter((id): id is string => !!id);
    return JSON.stringify([...new Set(missing)].map(id => ({ id, url: assetUrl(id) })));
  }, [videoSpans, assetUrl]);
  const [videoDurations, setVideoDurations] = useState<{ key: string; values: Record<string, number> }>({ key: '', values: {} });
  useEffect(() => {
    const controller = new AbortController();
    setVideoDurations({ key: videoSources, values: {} });
    const sources: { id: string; url?: string }[] = JSON.parse(videoSources);
    sources.forEach(({ id, url }) => {
      const update = (duration: number) => { if (!controller.signal.aborted) setVideoDurations(previous => ({ key: videoSources, values: { ...previous.values, [id]: duration } })); };
      void readVideoDuration(url ?? '', controller.signal).then(update).catch(error => {
        if (!controller.signal.aborted) { update(0); setAudioError(error instanceof Error ? error.message : String(error)); }
      });
    });
    return () => controller.abort();
  }, [videoSources]);
  const transitionDuration = performanceTransitionDuration(performanceSettings);
  const completedTime = Math.max(plan.until, plan.dialogueAt);
  const storySteps = useMemo(() => plan.steps.filter(step => step.action.kind === 'storyCue'), [plan]);
  const storyStepAt = storySteps.reduce((last, step) => step.at <= (elapsed ?? completedTime) ? step.at : last, -1);
  const objectPreview = snapshot.context.storyObjects;
  const objectStep = objectPreview?.sampleIndex(elapsed ?? completedTime) ?? -1;
  const shownVariables = useMemo(() => {
    if (objectPreview && objectStep >= 0) return objectPreview.sampleVariables(objectStep, snapshot.context.variables);
    return storyStepAt >= 0 ? sampleLineStoryCues(project, storySteps, storyStepAt, snapshot.context.variables).variables : snapshot.context.variables;
  }, [objectPreview, objectStep, project, storySteps, storyStepAt, snapshot.context.variables]);
  const settings = useMemo(() => gameRuntimePreviewSettings(project), [project]);
  const story = useMemo(() => settings.story(shownVariables, snapshot.context), [settings, shownVariables, snapshot.context]);
  const currentMix = useRef(story); currentMix.current = story;
  const speed = Number(story.project.playerDefaults?.textSpeed ?? 35);
  // The line's own reveal speed (duration, characters per second or instant) decides how long its words take.
  const lineLook = useMemo(() => full.line ? effectiveTextStyle(project, full.line) : {}, [project, full.line]);
  const lineTextMarks = useMemo(() => full.line ? lineMarks(full.line) : undefined, [full.line]);
  const revealPlan = useMemo(() => textRevealPlan(lineLook, full.line?.text ?? '', speed, lineTextMarks), [lineLook, full.line?.text, speed, lineTextMarks]);
  // The player reads for a moment and advances; then the words leave, as in the game.
  const readingHold = .7, lineExit = useMemo(() => textExitPlan(lineLook, full.line?.text ?? ''), [lineLook, full.line?.text]);
  const textDuration = chapter || full.line?.silent || plan.dialogueDeferred ? 0 : (revealPlan.seconds + readingHold + (lineExit?.total ?? 0)) * 1000;
  const baseTotal = Math.max(10, minimumDuration * 1000, plan.until + transitionDuration, plan.dialogueAt + textDuration + transitionDuration, performanceSettings ? 0 : plan.chapterUntil ?? 0);
  const performanceEnd = Math.max(10, plan.until, plan.dialogueAt) + transitionDuration;
  const videoUntil = performanceSettings ? 0 : persistentVideoPreviewEnd(videoSpans, videoDurations.key === videoSources ? videoDurations.values : {});
  const videoUntilRef = useRef(videoUntil); videoUntilRef.current = videoUntil;
  const total = Math.max(baseTotal, performanceSettings ? 0 : audioUntil, seekExtent, Number.isFinite(videoUntil) ? videoUntil : Math.max(10000, Math.ceil((elapsed ?? 0) / 1000) * 1000));
  const playing = phase === 'actions' || phase === 'dialogue';
  const stop = useCallback(() => { cancel.current?.(); cancel.current = undefined; setElapsed(embeddedTimeline ? 0 : undefined); setPhase('idle'); }, [embeddedTimeline]);
  const linePerformance = useMemo(() => ({ stop, selection: previewSelection }), [stop, previewSelection]);
  useEffect(() => { cancel.current?.(); cancel.current = undefined; if (elapsed !== undefined) setPhase('paused'); setAudioError(''); setAudioUntil(0); return () => cancel.current?.(); }, [snapshot]);
  useEffect(() => { stop(); setSeekExtent(0); setPreviewOrigin(0); }, [active.selected?.nodeId, active.selected?.lineId, active.nodeId, suspended, stop]);
  const seekTo = useCallback((time: number) => { if (!Number.isFinite(time)) return; const next = Math.max(0, time); cancel.current?.(); cancel.current = undefined; setEditing(false); setSeekExtent(value => Math.max(value, next)); setElapsed(next); setPhase('paused'); }, []);
  useLayoutEffect(() => clock?.onSeek(seconds => seekTo(seconds * 1000)), [clock, seekTo]);
  useLayoutEffect(() => { if (!playing) clock?.publish((elapsed ?? completedTime) / 1000); }, [playing, elapsed, completedTime, clock]);
  const performanceSample = useMemo(() => elapsed === undefined || !performanceSettings || editing ? undefined : samplePerformanceTransitionFrame(playbackBefore, plan, performanceSettings, elapsed), [elapsed, plan, playbackBefore, performanceSettings, editing]);
  const sampled = useMemo(() => elapsed === undefined ? undefined : performanceSample?.sample ?? sampleLinePlaybackFrame(playbackBefore, plan, elapsed), [elapsed, plan, playbackBefore, performanceSample]);
  const visualSample = useMemo(() => {
    if (decision) {
      const stage = interaction ? interactionPreview.stage : snapshot.after;
      return { state: stage, visuals: [...stage.visuals.values()] };
    }
    return sampled ?? sampleLinePlaybackFrame(playbackBefore, plan, completedTime);
  }, [decision, interaction, interactionPreview.stage, snapshot.after, sampled, playbackBefore, plan, completedTime]);
  const state = visualSample.state;
  const currentKey = active.selected ? active.selected.nodeId + '/' + active.selected.lineId : active.nodeId ? active.nodeId + '/' : '';
  const line = snapshot.line;
  const staticChapter = elapsed === undefined && (active.actionCount !== undefined || line?.silent) ? [...snapshot.actions].reverse().find(action => action.kind === 'chapter') as Extract<StageAction, { kind: 'chapter' }> | undefined : undefined;
  const idleChapter = snapshot.after.chapter;
  const stageChapter = sampled ? sampled.chapter : idleChapter ? { action: idleChapter.action, elapsed: idleChapter.elapsed || undefined }
    : staticChapter && staticChapter.wait !== false ? { action: staticChapter } : undefined;
  const chapterTime = elapsed === undefined ? undefined : elapsed / 1000;
  const canEdit = !!commit && !!(line || interaction) && !editDisabled && !suspended;
  const sheets = line?.actions.filter(action => action.kind === 'linePerformance') ?? [];
  const sheet = sheets.find(item => item.id === sheetId) ?? sheets[0];
  const range = sheet && plan.performances?.find(item => item.id === sheet.id);
  const sheetStart = range?.start;
  const localTime = sheetStart === undefined ? undefined : ((elapsed ?? completedTime) - sheetStart) / 1000;
  const sheetWorkspace = openLineSheet !== undefined;
  const splitPreview = !embeddedTimeline && (!!performanceContent || sheetWorkspace);
  const sheetActive = sheetWorkspace && sheetOpen && canEdit && !!line && !embeddedTimeline && !interaction;
  const quickLine = moduleStage && followCursor && canEdit && !editing && !interaction && !line?.silent && selection?.lineId && selection.lineId === line?.id && selection.nodeId === activeNodeId ? line : undefined;
  const directActors = !!quickLine && elapsed === undefined && !playing && !moduleStage?.busy;
  const actorEdit = (editing || directActors || sheetActive && !!sheet && localTime !== undefined && localTime >= 0 && !playing) && canEdit;
  const insertSheet = (legacyIndex?: number) => {
    if (!line || !activeNodeId || !commit) return;
    const next = createLinePerformance();
    commit('新建本句演出', draft => { const target = findLine(draft, activeNodeId, line.id); if (target?.id !== line.id) return;
      const old = legacyIndex === undefined ? undefined : target.actions[legacyIndex];
      if (old?.kind === 'animate' && legacyIndex !== undefined) { const track = addLineTrack(next, 'actor', {characterId:old.characterId,instanceId:old.instanceId,name:effectiveCharacter(draft,old.characterId)?.name ?? '角色'}); next.waitForEnd = old.wait && !old.repeat; putLineCue(next,track.id,0,old); target.actions.splice(legacyIndex,1,next); }
      else target.actions.push(next);
    });
    setSheetId(next.id); setSheetOpen(true);
  };
  useEffect(() => { if (!canEdit) setEditing(false); }, [canEdit]);
  const revealInteraction = moduleStage?.revealInteraction;
  useEffect(() => {
    if (!revealInteraction || suspended) return;
    setFollowCursor(true);
    setPinned(undefined);
    setDetailSelection(undefined);
    if (canEdit && interaction?.id === revealInteraction.nodeId) setEditing(true);
  }, [revealInteraction, suspended, canEdit, interaction?.id]);
  const stageEdit = useStageEditing({ project, selection: previewSelection, state, commit, enabled: actorEdit, milliseconds: elapsed, onMoveActor: sheetActive ? (id, patch) => { const actor = state.actors.get(id); if (actor) stageWrite.current?.(actor, patch); } : undefined });
  const waitingForText = !!plan.dialogueDeferred || elapsed !== undefined && elapsed < plan.dialogueAt;
  const previousDialogue = line?.silent || waitingForText ? state.dialogue : undefined;
  const textLook = useMemo(() => previousDialogue ? effectiveTextStyle(project, previousDialogue) : lineLook, [project, previousDialogue, lineLook]);
  const previousText = useMemo(() => previousDialogue && (textExitPlan(textLook, previousDialogue.text) ? '' : previousDialogue.text), [previousDialogue, textLook]);
  const leftLine = plan.storyExitAt !== undefined && (elapsed ?? completedTime) >= plan.storyExitAt;
  const text = leftLine ? '' : previousText ?? (waitingForText ? '' : line?.text ?? '');
  // Seconds since this line's words began; undefined draws them complete.
  const reveal = previousDialogue || elapsed === undefined || waitingForText ? undefined : (elapsed - plan.dialogueAt) / 1000;
  const shownMarks = useMemo(() => previousDialogue ? lineMarks(previousDialogue) : line ? lineMarks(line) : undefined, [previousDialogue, line]);
  const speakerId = (previousDialogue ?? (waitingForText ? undefined : line))?.speakerId;
  const speaker = useMemo(() => project.characters.find(character => character.id === speakerId), [project.characters, speakerId]);
  const background = useMemo(() => project.assets.find(asset => asset.id === state.backgroundId), [project.assets, state.backgroundId]);
  const playbackAudio = useMemo(() => linePlaybackAudio(playbackBefore, plan), [playbackBefore, plan]);
  const canAuditionMusic = playbackAudio.some(event => event.channel === 'music' && !event.key) && (embeddedTimeline || playbackAudio.some(event => (event.musicTrack ?? 1) > 1 || !!event.volumeChange));
  const playMusicWithPreview = canAuditionMusic && auditionMusic;
  const musicStage = interaction ? interactionPreview.stage : snapshot.after;
  const music = useMemo(() => {
    const events = musicStage.audio ?? (musicStage.musicId ? [{ id: musicStage.musicId, channel: 'music' as const, at: 0, loop: musicStage.musicLoop }] : []);
    return previewAudioAt(events, 0).flatMap(({ source, stop }) => {
      const asset = source.channel === 'music' && !source.key && !stop && project.assets.find(asset => asset.id === source.id);
      return asset ? [{ asset, key: previewAudioKey(source), track: source.musicTrack ?? 1, loop: source.loop, gain: previewMusicGain(events, 0, source) * story.audioGain(source.mixer ?? 'music', source.volume) }] : [];
    }).sort((left, right) => left.track - right.track);
  }, [project.assets, musicStage, story]);
  const voice = useMemo(() => project.assets.find(asset => asset.id === line?.voiceId), [project.assets, line?.voiceId]);
  const sound = useMemo(() => {
    const lastSound = [...snapshot.actions].reverse().find(action => action.kind === 'sound');
    return lastSound && project.assets.find(asset => asset.id === lastSound.assetId);
  }, [project.assets, snapshot.actions]);
  useEffect(() => { if (audioError) onNotice?.(audioError); }, [audioError, onNotice]);
  useEffect(() => { if (snapshot.context.incomplete) onNotice?.('此演出包含交互逻辑，完整交互效果可在实时试玩中查看。'); }, [snapshot.context.incomplete, onNotice]);

  const play = () => {
    if ((!active.selected && !chapter) || suspended) return;
    cancel.current?.(); setEditing(false); setAudioError(''); onNotice?.('');
    bodyRef.current?.querySelectorAll<HTMLAudioElement>('audio:not([data-preview-bgm])').forEach(audio => audio.pause());
    let startAt = Math.max(previewOrigin, phase === 'finished' ? previewOrigin : elapsed ?? previewOrigin);
    if (loop.current && (startAt < loop.current.start || startAt >= loop.current.end)) startAt = loop.current.start;
    if (plan.storyExitAt !== undefined && startAt >= plan.storyExitAt) { setElapsed(plan.storyExitAt); setPhase('finished'); return; }
    const tracks = new Map<string, { audio: HTMLAudioElement; at: number; fade: number; stopAt?: number; stopFade?: number; stopGain?: number; event: PreviewAudioEvent }>();
    type AudioEvent = PreviewAudioEvent;
    const gain = (event: AudioEvent) => currentMix.current.audioGain(event.mixer ?? event.channel, event.volume, event.key ? null : full.line?.speakerId);
    if (playMusicWithPreview) bodyRef.current?.querySelectorAll<HTMLAudioElement>('audio[data-preview-bgm]').forEach(audio => audio.pause());
    const events: AudioEvent[] = performancePreviewAudio(playbackAudio, playMusicWithPreview);
    const voiceStart = plan.voiceDeferred ? undefined : plan.voiceAt ?? plan.dialogueAt;
    if (full.line?.voiceId && !chapter && voiceStart !== undefined && (plan.storyExitAt === undefined || voiceStart < plan.storyExitAt)) events.push({ id: full.line.voiceId, channel: 'voice', at: voiceStart });
    events.sort((a, b) => a.at - b.at);
    let cancelled = false, frame = 0, audioEnd = audioUntil, lastSlot = -1;
    let started = performance.now();
    const clockTime = () => startAt + performance.now() - started;
    const launch = (event: AudioEvent, time: number, stopGain?: number) => {
      const key = previewAudioKey(event), previous = tracks.get(key);
      if (event.volumeChange) return;
      if (event.duration !== undefined && time >= event.at + event.duration) return;
      if (!event.id) { if (previous) { previous.stopGain = stopGain ?? previewAudioGain(event.at, previous.at, previous.fade, previous.stopAt, previous.stopFade, previous.stopGain); previous.stopAt = event.at; previous.stopFade = event.fade ?? 0; } return; }
      if (previous) { previous.audio.onloadedmetadata = null; previous.audio.onerror = null; previous.audio.pause(); previous.audio.removeAttribute('src'); previous.audio.load(); }
      const url = assetUrl(event.id); if (!url) return;
      const asset = project.assets.find(asset => asset.id === event.id);
      if (event.duration !== undefined) { audioEnd = Math.max(audioEnd, event.at + event.duration); setAudioUntil(audioEnd); }
      const audio = new Audio(url);
      audio.loop = event.loop ?? false; audio.volume = gain(event) * previewAudioGain(time, event.at, event.fade ?? 0) * previewClipGain(time, event) * previewMusicGain(events, time, event) * (compositionRef.current?.audioEnabled?.(key, event.id) === false ? 0 : 1);
      tracks.set(key, { audio, at: event.at, fade: event.fade ?? 0, event });
      const active = () => !cancelled && tracks.get(key)?.audio === audio;
      const failed = () => { if (active()) setAudioError('无法播放音频：' + (asset?.name ?? event.channel)); };
      audio.onloadedmetadata = () => {
        if (!active()) return;
        const now = clockTime(), track = tracks.get(key)!;
        const amount = previewAudioGain(now,track.at,track.fade,track.stopAt,track.stopFade,track.stopGain) * previewClipGain(now, event);
        if (amount <= 0 && (track.stopAt !== undefined || event.duration !== undefined && now >= event.at + event.duration)) return;
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          const position = Math.max(0, (now - event.at + (event.offset ?? 0)) / 1000);
          if (!audio.loop && event.duration === undefined && event.channel !== 'music') { audioEnd = Math.max(audioEnd, event.at + audio.duration * 1000); setAudioUntil(audioEnd); }
          if (!audio.loop && position >= audio.duration) return;
          audio.currentTime = audio.loop ? position % audio.duration : position;
        }
        audio.volume = gain(event) * amount * previewMusicGain(events, now, event) * (compositionRef.current?.audioEnabled?.(key, event.id) === false ? 0 : 1);
        void audio.play().then(() => { if (!active()) audio.pause(); }).catch(error => { if (error?.name !== 'AbortError') failed(); });
      };
      audio.onerror = failed;
    };
    const releaseTracks = () => {
      tracks.forEach(({ audio }) => { audio.onerror = null; audio.onloadedmetadata = null; audio.pause(); audio.removeAttribute('src'); audio.load(); });
      tracks.clear();
    };
    const resumeTracks = (at: number) => {
      for (const { source, stop, stopGain } of previewAudioAt(events, at)) { launch(source, at); if (stop) launch(stop, at, stopGain); }
      const next = events.findIndex(event => event.at > at);
      return next < 0 ? events.length : next;
    };
    let nextEvent = resumeTracks(startAt);
    cancel.current = () => {
      cancelled = true; cancelAnimationFrame(frame);
      releaseTracks();
    };
    const displayTime = (milliseconds: number) => {
      setElapsed(milliseconds);
      clock?.publish(milliseconds / 1000);
    };
    const playbackPhase = (time: number) => plan.dialogueDeferred || time < plan.dialogueAt || chapter || full.line?.silent ? 'actions' : 'dialogue';
    displayTime(startAt); setPhase(playbackPhase(startAt));
    const tick = (now: number) => {
      if (cancelled) return;
      let time = startAt + Math.max(0, now - started);
      const range = loop.current, end = performanceSettings ? performanceEnd : Math.max(baseTotal, audioEnd, videoUntilRef.current);
      if (plan.storyExitAt !== undefined && time >= plan.storyExitAt && (!range || range.end > plan.storyExitAt)) { cancel.current?.(); cancel.current = undefined; displayTime(plan.storyExitAt); setPhase('finished'); return; }
      if (range && (time < range.start || time >= range.end)) {
        time = wrapTimelinePlayback(time, range); startAt = time; started = now;
        releaseTracks(); nextEvent = resumeTracks(time); lastSlot = -1;
      }
      while (nextEvent < events.length && events[nextEvent].at <= time) launch(events[nextEvent++], time);
      tracks.forEach(track => {
        const amount = previewAudioGain(time,track.at,track.fade,track.stopAt,track.stopFade,track.stopGain) * previewClipGain(time, track.event);
        track.audio.volume = Math.max(0, Math.min(1, gain(track.event) * amount * previewMusicGain(events, time, track.event))) * (compositionRef.current?.audioEnabled?.(previewAudioKey(track.event), track.event.id) === false ? 0 : 1);
        if (amount <= 0 && (track.stopAt !== undefined || track.event.duration !== undefined && time >= track.at + track.event.duration)) track.audio.pause();
      });
      if (!range && time >= end) { cancel.current?.(); cancel.current = undefined; setElapsed(end); setPhase('finished'); return; }
      const slot = previewFrameSlot(now - started);
      if (slot !== lastSlot) { lastSlot = slot; displayTime(time); setPhase(playbackPhase(time)); }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
  };
  const pause = () => { cancel.current?.(); cancel.current = undefined; setPhase('paused'); };
  const lastPlaybackRequest = useRef(playbackRequest);
  useEffect(() => {
    if (lastPlaybackRequest.current === playbackRequest) return;
    lastPlaybackRequest.current = playbackRequest;
    if (!suspended && (line || chapter)) (playing ? pause : play)();
  }, [playbackRequest]);
  const skip = () => {
    if (!playing || !performanceSettings?.clickSkip || editing) return;
    cancel.current?.(); cancel.current = undefined; setElapsed(performanceEnd); setPhase('finished');
  };
  const ghost = sampled?.transition;
  const canvasVisibility = useMemo(() => storyCanvasVisibility(compositionEditing, state, ghost?.before), [compositionEditing, state, ghost?.before]);
  const canvasTarget = !suspended && (active.selected || decision || chapter) ? activeNodeId : undefined;
  const reference = interactionPreview.reference;
  const referenceId = interaction && interactionPreview.stage !== snapshot.after
    ? reference?.lines.length ? reference.id : '' : undefined;
  const hasFollowing = performanceSettings?.onComplete === 'title' || chapter?.next
    || activeNode?.kind === 'passage' && (activeNode.next || activeNode.lines.at(-1)?.id !== line?.id);
  const godot = useGodotStoryCanvas(canvasTarget ? {
    project, targetId: canvasTarget, lineId: active.selected?.lineId, routeChoices, playing,
    actionCount: elapsed === undefined && active.selected ? active.actionCount : undefined,
    time: (elapsed ?? completedTime) / 1000, completed: elapsed === undefined,
    transitionAt: performanceSample && hasFollowing && !embeddedTimeline ? performanceSample.end / 1000 : undefined,
    visibility: interaction && commit ? { ...canvasVisibility, interactionHints: false } : canvasVisibility, referenceId,
  } : undefined);
  useStoryCanvasDraft(stageEdit.point && { kind: 'actor', ...stageEdit.point }, godot.preview);
  const localTransition = !godot.ready && !!performanceSample?.outgoing;
  const following = useMemo(() => localTransition && performanceSettings && previewSelection ? followingPerformancePreview(project, previewSelection, performanceSettings, full) : undefined, [localTransition, project, previewSelection, performanceSettings, full]);
  const nextNode = following && !('line' in following) && !('title' in following) && activeNode?.kind === 'passage' && activeNode.next ? nodesById.get(activeNode.next) : undefined;
  const nextChoice = nextNode?.kind === 'choice' ? nextNode : undefined;
  const nextChoicePreview = useMemo(() => nextChoice && readPreview(project, { nodeId: nextChoice.id, routeChoices }), [nextChoice, readPreview, project, routeChoices]);
  const followingProject = useMemo(() => following?.values ? settings.story(following.values, following).project : story.project, [settings, following, story.project]);
  const followingState = nextChoicePreview?.after ?? following?.sample.state;
  const followingLine = following && 'line' in following ? following.line : undefined;
  const performanceRevealed = performanceSample && (elapsed ?? 0) >= performanceSample.end + performanceSample.duration;
  const transitionDialogue = performanceRevealed && !followingLine?.silent ? followingLine : previousDialogue;
  const cursorStage = elapsed === undefined && active.actionCount !== undefined ? snapshot.after : undefined;
  const outgoingStage = useMemo(() => localTransition ? sampleLinePlaybackFrame(playbackBefore, plan, completedTime).state : undefined, [localTransition, playbackBefore, plan, completedTime]);
  const interfaceStage = performanceRevealed && followingState ? followingState : cursorStage ?? outgoingStage ?? state;
  const interfaceVisible = interfaceStage.interfaceVisible !== false && !compositionEditing?.isolate && !(performanceSample?.showingNext && following && 'title' in following);
  const interfaceValues = performanceRevealed ? nextChoicePreview?.context.variables ?? following?.values ?? shownVariables : shownVariables;
  const showHud = !!project.gameRuntime?.pageId && !chapter && (!godot.ready && interfaceVisible || !!quickLine);
  const hud = useMemo(() => showHud ? resolveStoryHudPreview(project, interfaceValues) : undefined, [project, interfaceValues, showHud]);
  const visibleChoice = godot.ready ? undefined : performanceRevealed ? nextChoice : choice;
  const options = useMemo(() => visibleChoice && uiChoicePreviewRecords(project, interfaceValues, visibleChoice.id), [visibleChoice, project, interfaceValues]);
  const renderStage = (routed: boolean) => {
    const chapterLayer = !godot.ready && stageChapter && !compositionEditing?.isolate && <ChapterStageLayer project={project} chapter={stageChapter} assetUrl={assetUrl} playing={playing} values={snapshot.context.variables} />;
    const scene = <VisualEditingSurface><div className="preview-scene-layers"><div className="text-stage-shake" style={{ opacity: ghost ? ghost.type === 'fade' ? ghost.progress < .5 ? 0 : 1 : ghost.progress : 1, mixBlendMode: ghost?.type === 'dissolve' ? 'plus-lighter' : undefined, transform: 'translate(' + (sampled?.shake.x ?? 0) / project.width * 100 + '%, ' + (sampled?.shake.y ?? 0) / project.height * 100 + '%)' }}><div className="text-stage-world" style={{ transform: cameraTransform(state.camera) }}>
          {actorEdit && <svg ref={stageEdit.worldRef} aria-hidden="true" viewBox={`0 0 ${project.width} ${project.height}`} preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }} />}
          {!godot.ready && compositionEditing?.backgroundVisible !== false && (background ? <img className="text-stage-background" src={assetUrl(background.id)} alt={`背景：${background.name}`} draggable={false} /> : !compositionEditing && !performanceSettings && <div className="text-stage-empty"><Image size={24} /><span>未设置背景</span></div>)}
          {!godot.ready && !compositionEditing?.isolate && <SceneObjectPreview project={project} sceneId={activeNode?.sceneId} assetUrl={assetUrl} />}
          {stageChapter?.action.wait !== false && chapterLayer}
          {visualSample.visuals.map(frame => <VisualObjectPreview key={frame.object.instanceId} object={frame.object} elapsed={frame.elapsed} frame={frame} project={project} assetUrl={assetUrl} interactionOnly={godot.ready} playing={playing && !suspended} editing={compositionEditing ? playing || suspended ? readOnlyEditing : compositionEditing : editing && canEdit ? {
            selected: (rootId, instanceId) => stageEdit.visual?.rootId === rootId && stageEdit.visual?.object.instanceId === instanceId,
            select: (rootId, instanceId) => stageEdit.setVisualId(JSON.stringify([rootId, instanceId])),
            move: stageEdit.moveVisualTarget,
            transform: stageEdit.moveVisualTarget,
          } : undefined} />)}
          {renderActorLayers([...(godot.ready ? [] : state.actorGhosts ?? []), ...state.actors.values()].filter(actor => compositionEditing?.actorVisible?.(actor.characterId, actor.instanceId) !== false), actor => {
            const look = previewActorLook(actor, state.lineActorAppearance);
            const character = effectiveCharacter(project, actor.characterId);
            const expression = character?.expressions.find(item => item.id === look.expressionId);
            const asset = project.assets.find(item => item.id === expression?.assetId);
            const point = stageEdit.point?.id === actorKey(actor) ? stageEdit.point : actor;
            const selected = !!stageEdit.actor && actorKey(stageEdit.actor) === actorKey(actor);
            return <StoryActorBox key={actorKey(actor)} project={project} asset={asset}
              measure={godot.ready && actorEdit && expression && (!asset?.width || !asset.height) ? assetUrl(expression.assetId) : undefined}
              className={actorEdit && selected ? 'text-stage-actor selected' : 'text-stage-actor'} data-character-id={actor.characterId} data-instance-id={actor.instanceId ?? ''}
              role={actorEdit ? 'button' : 'img'} tabIndex={actorEdit ? 0 : undefined} aria-pressed={actorEdit ? selected : undefined}
              aria-label={actorEdit ? `选择角色 ${character?.name ?? ''} · ${actorInstanceLabel(actor.instanceId)}` : character?.name} aria-description={expression?.name}
              {...actorEdit && stageEdit.actorEvents(actor)} style={{ left: point.x * 100 + '%', top: point.y * 100 + '%', transform: actorTransform(actor), opacity: look.opacity, zIndex: actor.layer }}>
              {!godot.ready && expression && <CharacterActorImage src={assetUrl(expression.assetId)} alt={(character?.name ?? '角色') + '：' + expression.name} tint={look.tint} />}
            </StoryActorBox>;
          })}
        </div></div>
        {!godot.ready && ghost && <div className="preview-transition-ghost" aria-hidden="true" style={{ opacity: ghost.type === 'fade' ? ghost.progress < .5 ? 1 : 0 : 1 - ghost.progress, mixBlendMode: ghost.type === 'dissolve' ? 'plus-lighter' : undefined, transform: cameraTransform(ghost.before.camera) }}>
          {ghost.before.backgroundId && compositionEditing?.backgroundVisible !== false && <img className="text-stage-background" src={assetUrl(ghost.before.backgroundId)} alt="" />}
          {!compositionEditing?.isolate && <SceneObjectPreview project={project} sceneId={activeNode?.sceneId} assetUrl={assetUrl} />}
          {[...ghost.before.visuals.values()].map(frame=><VisualObjectPreview key={frame.object.instanceId} object={frame.object} elapsed={frame.elapsed} frame={frame} project={project} assetUrl={assetUrl} editing={readOnlyEditing} />)}
          {[...ghost.before.actors.values()].filter(actor => compositionEditing?.actorVisible?.(actor.characterId, actor.instanceId) !== false).map(actor => { const look = previewActorLook(actor, ghost.before.lineActorAppearance), expression = effectiveCharacter(project, actor.characterId)?.expressions.find(item => item.id === look.expressionId); const asset = project.assets.find(item => item.id === expression?.assetId); return expression && <div key={actorKey(actor)} className="text-stage-actor" style={{ left: actor.x * 100 + '%', top: actor.y * 100 + '%', height: (asset?.height ?? project.height * .88) / project.height * 100 + '%', width: asset?.width ? asset.width / project.width * 100 + '%' : undefined, transform: actorTransform(actor), opacity: look.opacity, zIndex: actor.layer }}><CharacterActorImage src={assetUrl(expression.assetId)} alt="" tint={look.tint} /></div>; })}
        </div>}
        {!godot.ready && ghost?.type === 'fade' && <div className="preview-transition-black" aria-hidden="true" style={{ opacity: 1 - Math.abs(ghost.progress * 2 - 1) }} />}
        {stageChapter?.action.wait === false && chapterLayer}
      </div></VisualEditingSurface>;
    return routed ? scene : <StageViewportPreview project={project}>{scene}</StageViewportPreview>;
  };
  const renderTransitionStage = (routed: boolean) => performanceSample && <div style={{ position: 'absolute', inset: 0, isolation: 'isolate' }}>
    {performanceSample.showingNext && following && <><PlaybackStage project={project} sample={nextChoicePreview ? { ...following.sample, state: nextChoicePreview.after } : following.sample} assetUrl={assetUrl} playing={playing && !suspended} mapStage={!routed && !('title' in following)} values={following.values ?? snapshot.context.variables} />{'title' in following && following.title && <div className="preview-performance-title">{project.name}</div>}</>}
    {(!performanceSample.showingNext || performanceSettings?.transition?.mode === 'dissolve' && performanceSample.previousOpacity > 0) && <div style={{ position: 'absolute', inset: 0, opacity: performanceSample.previousOpacity }}><PlaybackStage project={project} sample={performanceSample.sample} assetUrl={assetUrl} mapStage={!routed} values={snapshot.context.variables} /></div>}
    {performanceSample.coverOpacity > 0 && <StageViewportPreview project={project} enabled={!routed && (!following || !('title' in following))}><div className="preview-performance-cover" style={{ position: 'absolute', inset: 0, background: performanceSettings?.transition?.color, opacity: performanceSample.coverOpacity }} /></StageViewportPreview>}
  </div>;
  return <LinePerformanceContext.Provider value={linePerformance}><div className={'story-preview-content' + (embeddedTimeline ? ' timeline-player' : '')} ref={monitorRef} data-preview-key={currentKey} data-preview-phase={phase} data-preview-editing={actorEdit && !directActors} data-direct-actors={directActors || undefined} data-line-sheet-workspace={sheetWorkspace || undefined}>
    {!embeddedTimeline && <div className="text-panel-heading preview-panel-heading story-author-preview-heading"><strong>{sheetWorkspace ? '演出预览' : '实时预览'}</strong>{!sheetWorkspace && <label className="text-follow-cursor" title="关闭后固定当前画面，仍可继续编辑其他台词"><input type="checkbox" checked={followCursor} onChange={event => { if (!event.target.checked) setPinned({ nodeId: active.selected?.nodeId ?? active.nodeId, lineId: active.selected?.lineId, sourceLine: active.sourceLine, actionCount: active.actionCount }); setFollowCursor(event.target.checked); }} />跟随光标</label>}<div className="spacer" />
      {godot.retry}{routePicker}<button type="button" className={`small-button preview-stage-toggle ${editing ? 'active' : ''}`} aria-pressed={editing} disabled={!canEdit} title={editDisabled ?? '直接调整当前台词的角色、镜头或互动区域'} onClick={() => { cancel.current?.(); cancel.current = undefined; if (elapsed !== undefined) setPhase('paused'); setSheetOpen(false); setEditing(value => !value); }}><Clapperboard size={13} />编辑舞台</button>
      <button type="button" className={`small-button line-preview-play ${playing ? 'active' : ''}`} disabled={(!line && !chapter) || suspended} onClick={playing ? pause : play}>{playing ? <Pause size={13} /> : <Play size={13} />}{playing ? '暂停预览' : '播放预览'}</button>{elapsed !== undefined && <button type="button" className="icon-button" title="停止预览" aria-label="停止预览" onClick={stop}><Square size={13} /></button>}{headerActions}{suspendControl}
    </div>}
    <div className={'text-live-preview' + (splitPreview ? ' preview-performance-split' : '')} ref={bodyRef} style={splitPreview ? split.style : undefined}>
      <div className="preview-playback-pane">
      <StoryCanvasDraftContext.Provider value={godot.preview}>
      <div className="preview-stage-frame" onClick={skip} style={{ '--preview-aspect': project.width / project.height } as CSSProperties}><div className="preview-stage-viewport" style={{ aspectRatio: `${project.width} / ${project.height}` }}>
      {!(interaction && commit) && godot.surface}
      {performanceSample?.outgoing ? !godot.ready && <div className="preview-performance-transition" data-performance-transition={performanceSettings?.transition?.mode ?? 'none'} style={{ position: 'absolute', inset: 0, zIndex: 100, pointerEvents: 'none', background: '#000000' }}>
        {interfaceVisible && transitionDialogue ? <DialoguePreview project={performanceRevealed && followingLine ? followingProject : story.project} assetUrl={assetUrl} nodeId={performanceRevealed && followingLine ? following?.selection?.nodeId : activeNodeId} speaker={project.characters.find(character => character.id === transitionDialogue.speakerId)?.name} text={transitionDialogue.text} values={performanceRevealed && followingLine ? following?.values ?? shownVariables : shownVariables} look={effectiveTextStyle(project, transitionDialogue)} marks={lineMarks(transitionDialogue)} stagePageActive={!!performanceRevealed && !!followingLine && !followingLine.silent} renderStage={renderTransitionStage} /> : renderTransitionStage(false)}
      </div> : chapter ? !godot.ready && <StageViewportPreview project={project}><ChapterStage project={project} node={chapter} assetUrl={assetUrl} playing={playing} elapsed={chapterTime} values={snapshot.context.variables} /></StageViewportPreview> : interaction && commit ? <InteractionStage key={interaction.id} project={project} node={interaction} preview={interactionPreview} canvas={godot} commit={commit} assetUrl={assetUrl} moduleStage={moduleStage} editable={editing && canEdit} /> : <div className={`text-stage ${actorEdit ? 'editing' : ''}`} style={{ aspectRatio: `${project.width} / ${project.height}`, backgroundColor: godot.ready ? 'transparent' : '#000000' }} onDragOver={event => { if (editing && (event.dataTransfer.types.includes('application/vns-asset') || event.dataTransfer.types.includes('application/vns-character'))) event.preventDefault(); }} onDrop={sheetActive ? undefined : stageEdit.drop}>
        {interfaceVisible && !leftLine && line && ((!line.silent && !waitingForText) || previousDialogue) ? <DialoguePreview interactionOnly={godot.ready} project={story.project} assetUrl={assetUrl} nodeId={activeNodeId} speaker={speaker?.name} text={text} values={shownVariables} revealing={playing && reveal !== undefined && reveal < revealPlan.seconds} look={textLook} marks={shownMarks} exit={lineExit && reveal !== undefined && reveal >= revealPlan.seconds + readingHold ? reveal - revealPlan.seconds - readingHold : undefined} reveal={reveal !== undefined && reveal < revealPlan.seconds ? reveal : undefined} stagePageActive={!line.silent} renderStage={renderStage} onPlaceText={canEdit && !playing && !waitingForText && !previousDialogue && active.selected ? placement => { const { nodeId, lineId } = active.selected!; commit!('画面文字位置', draft => { const target = findLine(draft, nodeId, lineId); if (target) target.textPresentation = { ...target.textPresentation, ...placement }; }); } : undefined} /> : renderStage(false)}
      </div>}
      {visibleChoice && options && !compositionEditing?.isolate && <div className="ui-choice-native story-choice-preview" role="group" aria-label="玩家选择">
        {visibleChoice.prompt && <strong>{visibleChoice.prompt}</strong>}
        <ChoicePreview project={story.project} records={options} />
      </div>}
      {!godot.ready && hud && interfaceVisible && <StoryHudPreview project={project} scene={hud} assetUrl={assetUrl} />}
      </div></div>
      </StoryCanvasDraftContext.Provider>
      {embeddedTimeline ? <TimelinePlayerTransport monitor={monitorRef} current={(elapsed ?? completedTime) / 1000} duration={(performanceSettings ? performanceEnd : Math.max(baseTotal, audioUntil, videoUntil)) / 1000} width={project.width} height={project.height} playing={playing} disabled={(!line && !chapter) || suspended}
        onPlayback={playing ? pause : play} onStop={stop} onSeek={seconds => seekTo(seconds * 1000)} onNotice={onNotice} actions={<>{godot.retry}{routePicker}{suspendControl}{headerActions}</>} /> : <div className="preview-control-strip" onKeyDown={event=>{if(event.code!=='Space'||!(event.target instanceof HTMLInputElement)||event.target.type!=='range')return;event.preventDefault();event.stopPropagation();if(!event.repeat)(playing?pause:play)();}}>
      <div className="preview-playback-status" aria-live="polite"><span>{chapter ? playing ? '章节演出中' : phase === 'finished' ? '章节预览结束' : '章节演出' : editing ? interaction ? '编辑互动区域' : '编辑舞台' : interaction ? '互动预览' : phase === 'actions' ? '演出中' : phase === 'dialogue' ? '台词中' : phase === 'finished' ? '预览结束' : ''}</span>{active.sourceLine && <span className="preview-source-position">第 {active.sourceLine} 行</span>}</div>
      {(line || chapter) && <StoryPreviewScrubber key={`${project.id}/${currentKey}/${active.sourceLine ?? ''}`} value={Math.max(0,(elapsed ?? completedTime)-previewOrigin) / 1000} duration={Math.max(10,total-previewOrigin) / 1000} continuous={!Number.isFinite(videoUntil)} onSeek={seconds => seekTo(previewOrigin + seconds * 1000)} onGrab={playing ? pause : undefined} />}
      </div>}
      {(!embeddedTimeline || canAuditionMusic) && <div className="text-preview-music" style={{ maxHeight: 92, overflowY: 'auto' }}>
        {quickLine && moduleStage && previewSelection && elapsed === undefined && !playing && <PassageAudioButton key={quickLine.id} project={project}
          selection={previewSelection} line={quickLine} assetUrl={assetUrl} commit={moduleStage.commit} busy={moduleStage.busy} stage={full.after} />}
        {canAuditionMusic && <label className="check-field"><input type="checkbox" checked={auditionMusic} onChange={event => { if (playing) pause(); setAuditionMusic(event.target.checked); }} />随预览播放背景音乐</label>}
        {!embeddedTimeline && !(playMusicWithPreview && playing) && (music.length ? music.map(({ asset, key, track, loop, gain }) => <div className="text-audio-row" key={`${key}-${asset.id}`}><span title={`${musicTrackLabel(track)} · ${asset.name}（手动试听）`}><Music2 size={14} />{(music.length > 1 || track > 1) && `${track} · `}{asset.name}</span><PreviewAudioPlayer data-preview-bgm data-music-track={track} aria-label={track === 1 ? `试听音乐：${asset.name}` : `试听${musicTrackLabel(track)}：${asset.name}`} controls preload="metadata" loop={loop} gain={gain} src={assetUrl(asset.id)} /></div>) : <div className="text-audio-empty"><Music2 size={14} />未设置 BGM</div>)}
      </div>}
      </div>
      {splitPreview && split.divider}
      <div className="preview-detail-scroll">
      {quickLine && moduleStage && previewSelection && <ModuleStageActions key={quickLine.id} {...moduleStage} project={project} line={quickLine} selection={previewSelection}
        hud={{ scene: hud, interfaceVisible, filter: hudFilter, setFilter: setHudFilter }}
        assetUrl={assetUrl} stage={full.after} stopped={elapsed === undefined && !playing} stop={stop} />}
      {sheetWorkspace && !embeddedTimeline && canEdit && line && !interaction && <div className="line-sheet-switcher"><button type="button" className="small-button" aria-expanded={sheetOpen} onClick={()=>{setSheetOpen(!sheetOpen);setEditing(false);}}><Clapperboard size={13}/>本句演出</button>{sheetOpen && <><select aria-label="选择本句演出" value={sheet?.id ?? ''} hidden={!sheets.length} onChange={event=>setSheetId(event.target.value)}>{sheets.map((item,index)=><option key={item.id} value={item.id}>{index+1} · {item.name}</option>)}</select><button className="small-button" onClick={()=>insertSheet()}>＋ 新建本句演出</button>{line.actions.some(item=>item.kind==='animate') && <select aria-label="将旧角色动画放入本句演出" value="" onChange={event=>insertSheet(+event.target.value)}><option value="">从已有角色动画开始…</option>{line.actions.map((item,index)=>item.kind==='animate'&&<option key={index} value={index}>{index+1} · {effectiveCharacter(project,item.characterId)?.name??'角色动画'}</option>)}</select>}
        <button type="button" className="small-button" disabled={elapsed===undefined||playing} onClick={()=>setPreviewOrigin(elapsed??0)}>从此处预览</button>{previewOrigin>0 && <button className="small-button" onClick={()=>setPreviewOrigin(0)}>恢复整句预览</button>}
        {sheet && <small className="line-sheet-origins" title="两项均从本句预览范围的原始起点计算">预览起点 {(previewOrigin/1000).toFixed(2)} 秒 · 指令起点 {sheetStart===undefined?'待前方交互结束':`${(sheetStart/1000).toFixed(2)} 秒`}</small>}</>}</div>}
      {sheetActive && sheet && commit && activeNodeId && line && <Suspense fallback={<p role="status">正在打开本句演出…</p>}><LinePerformanceEditor key={`${currentKey}/${sheet.id}`} project={project} sheet={sheet} line={line} assetUrl={assetUrl} state={state} local={localTime} stageWrite={stageWrite} onClose={()=>setSheetOpen(false)} seek={seconds=>{if(sheetStart!==undefined)seekTo(sheetStart+seconds*1000);}} poseBefore={(cueId,ref)=>plan.steps.find(step=>step.lineCue?.sheetId===sheet.id&&step.lineCue.cueId===cueId)?.before.actors.get(actorKey(ref))} edit={(label,update)=>commit(label,draft=>{const current=findLine(draft,activeNodeId,line.id);const target=current?.id===line.id && current.actions.find(action=>action.kind==='linePerformance'&&action.id===sheet.id);if(target && target.kind==='linePerformance')update(target);},{separate:true})}/></Suspense>}
      {snapshot.routeNote && !routeOverride && snapshot.routeDecisions.length === 0 && <p className="text-preview-note">{snapshot.routeNote}</p>}
      {(playbackBefore.visuals.size > 0 || playbackBefore.motions.size > 0 || playbackBefore.cameraMotion || playbackBefore.chapter) && <p className="text-preview-note">延续前文尚未结束的对象、角色、镜头动画和章节标题。按立即推进台词预览，不计玩家阅读停留时间。</p>}
      {editing && canEdit && previewSelection && <StageTools project={project} selection={previewSelection} state={state} controls={stageEdit} assetUrl={assetUrl} />}
      {directActors && !editing && stageEdit.editError && <p role="status" className="text-preview-note">{stageEdit.editError}</p>}
      {!sheetActive && details}
      {!onNotice && editDisabled && <p className="text-preview-note">{editDisabled}</p>}
      {!onNotice && audioError && <p className="text-preview-note" role="status">{audioError}</p>}
      {!embeddedTimeline && <div className="text-live-audio">
        {voice && <div className="text-audio-row"><span><Volume2 size={14} />配音 · {voice.name}</span><PreviewAudioPlayer key={`voice-${voice.id}`} aria-label={`试听配音：${voice.name}`} controls preload="metadata" gain={story.audioGain('voice', 1, line?.speakerId)} src={assetUrl(voice.id)} /></div>}
        {sound && <div className="text-audio-row"><span><Volume2 size={14} />{sound.name}</span><PreviewAudioPlayer key={`sound-${sound.id}`} aria-label={`试听音效：${sound.name}`} controls preload="metadata" gain={story.audioGain('sound')} src={assetUrl(sound.id)} /></div>}
      </div>}
      </div>
    </div>
  </div></LinePerformanceContext.Provider>;
}
