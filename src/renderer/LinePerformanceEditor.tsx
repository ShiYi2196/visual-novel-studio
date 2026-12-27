import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type MutableRefObject, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, Clapperboard, Diamond, Flag, Image, ListMusic, Plus, Trash2, Type, UserRound, Volume2, X } from 'lucide-react';
import { actorInstanceLabel, actorKey, actorReference, type ActorReference } from '../core/actor-instance';
import { characterActorMotions, resolveActorClip, type ActorMotionPose } from '../core/actor-motion';
import { displayPresetPlacement } from '../core/character-presets';
import { unpackActorMotionCue } from '../core/character-motion-authoring';
import { addLineTrack, lineCueDuration, lineCueTime, linePerformanceDuration, linePerformanceProblems, lineTrackLabels, orderedLineCues, putLineCue, shiftLineCueOrder } from '../core/line-performance';
import { lineActorClipAt, lineActorLabels, putLineActorKeys, type LineActorPatch, type LineActorProperty } from '../core/line-actor-keys';
import { lineCueKeyframeLanes } from '../core/line-keyframe-lanes';
import { createLineStoryCue } from '../core/line-story-cue';
import { effectiveCharacter, makeId, type LineCueAction, type LinePerformance, type LinePerformanceCue, type LinePerformanceTrack, type Project, type StoryLine } from '../core/model';
import { createFloatingText, createMediaVisual } from '../core/media-command';
import { cloneData } from '../core/project-mutation';
import { projectGraphs } from '../core/project-resources';
import { objectEventBlueprintCandidate } from '../core/story-event-blueprint';
import { stageActionCatalog } from './ExtensionAuthoringChoices';
import { expandStageActions } from '../core/stage-action-expansion';
import { textCommandAction } from '../core/text-script';
import { timelineRulerScale } from '../core/timeline-ruler';
import type { PreviewActor, PreviewStage } from '../core/line-preview';
import { actionNames } from './editor';
import { ActionEditor, NumberField } from './Inspector';
import { ChapterFields } from './ChapterFields';
import type { AssetUrl } from './StageEditor';
import { Field, IconButton } from './components';
import { TimelineRulerTicks } from './TimelineRulerTicks';
import { LineStoryCueFields } from './LineStoryCueFields';
import { LineInlineMotionLanes } from './LineInlineMotionLanes';
import { TimelineObjectHeading } from './TimelineObjectHeading';
import { CharacterStationImport } from './CharacterStationImport';
import { LineCueSummaryKeys } from './LineCueSummaryKeys';
import { LineVisualPoseFields, type LineVisualWrite } from './LineVisualPoseFields';
import { readAudioDuration } from './audio-metadata';
import { isStoryAssetDrag, readStoryAssetDrag, useStoryAssetSession } from './story-asset-transfer';
import './line-performance-editor.css';

const trackIcons = { actor: UserRound, image: Image, sound: ListMusic, command: Flag, dialogue: Type, voice: Volume2 };
const markerTracks = ['dialogue', 'voice'] as const;
type MarkerTrack = typeof markerTracks[number];
const markerTime = (at: number) => `${at.toFixed(3)} 秒`;
const properties = Object.keys(lineActorLabels) as LineActorProperty[];
export type LineStageWrite = (actor: PreviewActor, patch: LineActorPatch) => void;
type Change = (label: string, update: (sheet: LinePerformance) => void) => void;
const nonEmptyMedia = (project: Project, id?: string) => project.assets.find(asset => asset.id === id)?.name;
function LineParameterHost({ target, children }: { target?: HTMLElement | null; children: ReactNode }) { return target ? createPortal(children, target) : children; }

function lineMarker(sheets: LinePerformance[], sheet: LinePerformance, track: MarkerTrack) {
  const action = { kind: track === 'dialogue' ? 'lineText' : 'lineVoice' } as const;
  const point = sheet.cues.find(item => item.action.kind === action.kind);
  if (!point) {
    for (const [index, other] of sheets.entries()) {
      if (other.id === sheet.id) continue;
      const existing = other.cues.find(item => item.action.kind === action.kind);
      if (existing) return { action, owner: { number: index + 1, name: other.name, at: existing.at } };
    }
  }
  return { action, point };
}

function cueName(project: Project, action: LineCueAction, graphNames?: ReadonlyMap<string, string>): string {
  if (action.kind === 'playActorMotion') { const motion = action.motion; return motion.source === 'inline' ? '本句关键帧' : characterActorMotions(project, action.characterId).find(item => item.id === motion.id)?.name ?? '缺失的角色动画'; }
  if (action.kind === 'lineText') return '显示本句台词';
  if (action.kind === 'lineVoice') return '播放本句配音';
  if (action.kind === 'chapter') return action.title ? '章节标题 · ' + action.title : '章节标题';
  if (action.kind === 'blueprint') return graphNames?.get(action.blueprintId) ?? '演出蓝图';
  if (action.kind === 'storyCue') {
    const { command } = action;
    return command.operation === 'route' ? `转入：${project.nodes.find(item => item.id === command.targetId)?.name ?? '缺失的节点'}` : `修改：${project.variables.find(item => item.id === command.variableId)?.name ?? '缺失的参数'}`;
  }
  if ('assetId' in action && action.assetId) return nonEmptyMedia(project, action.assetId) ?? actionNames[action.kind];
  return actionNames[action.kind];
}

export default function LinePerformanceEditor({ project, sheet, line, assetUrl, state, local, edit: commit, seek, poseBefore, stageWrite, onClose, scope = 'line', readOnly = false, ownerTrackId, currentMotionId, visualWrite, onSelectTrack, selectedTrackRequest, inspectorHost, amountMultiplier = 1 }: {
  project: Project; sheet: LinePerformance; line: StoryLine; assetUrl: AssetUrl; state: PreviewStage; local?: number;
  edit: Change; seek: (seconds: number) => void; poseBefore: (cueId: string, actor: ActorReference) => ActorMotionPose | undefined;
  stageWrite: MutableRefObject<LineStageWrite | undefined>; onClose?: () => void;
  scope?: 'line' | 'animation'; readOnly?: boolean; ownerTrackId?: string; currentMotionId?: string;
  visualWrite?: MutableRefObject<LineVisualWrite | undefined>; onSelectTrack?: (track: LinePerformanceTrack | undefined) => void;
  selectedTrackRequest?: { id: string; serial: number }; inspectorHost?: HTMLElement | null; amountMultiplier?: number;
}) {
  const edit: Change = (label, update) => { if (!readOnly) commit(label, update); };
  const [trackId, selectTrack] = useState(sheet.tracks[0]?.id), [cueId, selectCue] = useState<string>();
  const [adding, setAdding] = useState(false), [command, setCommand] = useState(''), [error, setError] = useState('');
  const [loadingMedia, setLoadingMedia] = useState(false);
  const [zoom, setZoom] = useState(90), [mode, setMode] = useState<'add' | 'fixed'>('add');
  const [expandedTracks, setExpandedTracks] = useState<Set<string>>(() => new Set());
  useLayoutEffect(() => { if (selectedTrackRequest) { selectTrack(selectedTrackRequest.id); selectCue(undefined); } }, [selectedTrackRequest]);
  const [draftAt, setDraftAt] = useState<{id: string; time: number}>(), drag = useRef<{id: string; x: number; at: number; moved: boolean} | undefined>(undefined);
  const axis = useRef<HTMLDivElement>(null);
  const pendingMedia = useRef<AbortController | undefined>(undefined);
  useEffect(() => { setLoadingMedia(false); return () => { pendingMedia.current?.abort(); pendingMedia.current = undefined; }; }, [project, sheet, readOnly]);
  const session = useStoryAssetSession(project);
  const track = sheet.tracks.find(item => item.id === trackId), cue = sheet.cues.find(item => item.id === cueId);
  const clock = local === undefined ? undefined : lineCueTime(local), duration = useMemo(() => linePerformanceDuration(project, sheet), [project, sheet]);
  const extent = Math.max(3, Math.ceil(duration + .5), Math.ceil((clock ?? 0) + .5), Math.ceil(draftAt?.time ?? 0));
  const labelWidth = 152, startInset = 8;
  const scale = useMemo(() => timelineRulerScale(zoom), [zoom]);
  const problems = useMemo(() => linePerformanceProblems(project, sheet), [sheet, project]);
  const catalogue = useMemo(() => stageActionCatalog(project, track?.characterId), [project, track?.characterId]);
  const cues = useMemo(() => orderedLineCues(sheet), [sheet]);
  const markers = useMemo(() => {
    if (scope !== 'line') return;
    const sheets = line.actions.filter(action => action.kind === 'linePerformance');
    return { dialogue: lineMarker(sheets, sheet, 'dialogue'), voice: lineMarker(sheets, sheet, 'voice') };
  }, [scope, line.actions, sheet]);
  const voice = useMemo(() => scope === 'line' && line.voiceId ? project.assets.find(asset => asset.id === line.voiceId && asset.kind === 'audio') : undefined, [scope, project.assets, line.voiceId]);
  const voiceHint = voice ? '' : line.voiceId ? '配音素材缺失，请回到剧本重新选择。' : '本句尚无配音，可先定时，再到剧本添加配音。';
  const markerAt = !readOnly && local !== undefined && Number.isFinite(local) && local >= 0 ? clock : undefined;
  const markerHint = markerAt !== undefined ? `在本句播放头 ${markerTime(markerAt)} 添加${markerAt > duration ? '（将延长演出）' : ''}`
    : readOnly ? '只读，不能添加触发点。'
    : local === undefined ? '起点取决于前方交互，暂不能按播放头添加。'
    : '播放头不在本句演出内，请先点击下方标尺。';
  const markerDisabled = (kind: MarkerTrack) => !markers || !!markers[kind].owner || (!markers[kind].point && markerAt === undefined);
  const hasDefaultMarker = markers && markerTracks.some(kind => !markers[kind].point && !markers[kind].owner);
  const hasOtherMarker = markers && markerTracks.some(kind => markers[kind].owner);
  const hasGraph = useMemo(() => cues.some(item => item.action.kind === 'blueprint'), [cues]);
  const graphs = useMemo(() => hasGraph || adding ? projectGraphs(project) : [], [hasGraph, adding, project]);
  const cueGraphs = useMemo(() => scope === 'line' ? graphs.filter(objectEventBlueprintCandidate) : [], [scope, graphs]);
  const graphNames = useMemo(() => new Map(graphs.map(graph => [graph.id, graph.name])), [graphs]);
  const rows = useMemo(() => {
    const byTrack = new Map<string, {point: LinePerformanceCue; name: string; duration: number}[]>();
    for (const point of cues) {
      const entries = byTrack.get(point.trackId) ?? [];
      entries.push({point, name: cueName(project, point.action, graphNames), duration: lineCueDuration(project, point.action)});
      byTrack.set(point.trackId, entries);
    }
    return byTrack;
  }, [cues, project, graphNames]);
  const keyCounts = useMemo(() => new Map([...rows].map(([id, entries]) => [id, new Set(entries.flatMap(({point}) => lineCueKeyframeLanes(project, point).map(lane => lane.key))).size])), [rows, project]);
  const storyCommands = useMemo(() => adding ? {set: createLineStoryCue(project, 'set'), route: createLineStoryCue(project, 'route')} : undefined, [adding, project]);
  const actor = track?.kind === 'actor' && track.characterId ? state.actors.get(actorKey({ characterId: track.characterId, instanceId: track.instanceId })) : undefined;
  const actorOptions = useMemo(() => {
    const found = new Map<string, ActorReference>();
    for (const visible of state.actors.values()) found.set(actorKey(visible), actorReference(visible));
    for (const character of project.characters) if (!found.has(character.id)) found.set(character.id, { characterId: character.id });
    for (const item of sheet.tracks) if (item.characterId) found.set(actorKey({characterId:item.characterId,instanceId:item.instanceId}), {characterId:item.characterId,instanceId:item.instanceId});
    return [...found.values()];
  }, [state.actors, project.characters, sheet.tracks]);
  const describeActor = (ref: ActorReference) => `${project.characters.find(character => character.id === ref.characterId)?.name ?? '角色'} · ${actorInstanceLabel(ref.instanceId)}`;
  const safe = (run: () => void) => { try { if (readOnly) return; run(); setError(''); } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); } };
  useLayoutEffect(() => { onSelectTrack?.(track); }, [track, onSelectTrack]);
  const updateCue = (id: string, label: string, update: (next: LinePerformanceCue) => void) => safe(() => edit(label, next => { const found = next.cues.find(item => item.id === id); if (found) update(found); }));
  const selectPoint = (point: LinePerformanceCue) => { selectTrack(point.trackId); selectCue(point.id); setAdding(false); seek(point.at); };
  const revealMarker = (id: string) => requestAnimationFrame(() => {
    axis.current?.querySelector(`.line-cue-clip[data-cue-id="${CSS.escape(id)}"][aria-pressed="true"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  const add = (kind: LinePerformanceTrack['kind'], action: LineCueAction, at = clock ?? 0, preferred = track?.id) => {
    const channel = action.kind === 'lineText' ? 'dialogue' : action.kind === 'lineVoice' ? 'voice' : undefined;
    if (channel) {
      if (!markers || markerDisabled(channel)) return;
      const { point } = markers[channel];
      if (point) {
        selectPoint(point);
        revealMarker(point.id);
        return;
      }
    }
    safe(() => {
      const nested = expandStageActions(project, [action], 'Godot');
      if (nested.problems.length) throw new Error(nested.problems[0]);
      for (const item of nested.actions) {
        if (item.kind === 'linePerformance') throw new Error('时间轴中不能再放一份本句演出。');
        if (item.kind === 'blueprint' && !cueGraphs.some(graph => graph.id === item.blueprintId)) {
          throw new Error(scope === 'animation' ? '角色动画不能调用剧情蓝图。' : '请选择能独立执行的剧情蓝图。');
        }
      }
      edit(`添加${cueName(project, action, graphNames)}`, next => {
        const ref = kind === 'actor' && 'characterId' in action && action.characterId ? { characterId: action.characterId, instanceId: 'instanceId' in action ? action.instanceId : undefined } : undefined;
        const target = next.tracks.find(item => item.id === preferred && item.kind === kind && (!ref || item.characterId === ref.characterId && actorKey(ref) === actorKey({characterId:item.characterId, instanceId:item.instanceId})))
          ?? (ref && next.tracks.find(item => item.kind === 'actor' && item.characterId && actorKey({ characterId:item.characterId,instanceId:item.instanceId }) === actorKey(ref)))
          ?? addLineTrack(next, kind, ref ? {...ref, name:describeActor(ref)} : {});
        const inserted = putLineCue(next, target.id, at, action);
        selectTrack(target.id); selectCue(inserted.id);
        if (channel) revealMarker(inserted.id);
      });
      setAdding(false);
    });
  };
  const addAsset = (id: string, at: number, target?: string) => {
    if (readOnly || !id) return;
    const asset = project.assets.find(item => item.id === id); if (!asset) throw new Error('素材不在当前作品中。');
    if (asset.kind === 'image' || asset.kind === 'video') add('image', { ...createMediaVisual(asset.kind, id, { instanceId: makeId('visual'), ...(scope === 'animation' ? { duration: Math.max(1, duration - at) } : { lifetime: 'line' }) }), name: asset.name }, at, target);
    else if (asset.kind === 'audio' && scope === 'animation') {
      const source = assetUrl(id); if (!source) throw new Error('无法读取音频素材，请检查文件。');
      pendingMedia.current?.abort();
      const controller = new AbortController(); pendingMedia.current = controller; setLoadingMedia(true);
      void readAudioDuration(source, controller.signal).then(seconds => {
        if (controller.signal.aborted) return;
        pendingMedia.current = undefined; setLoadingMedia(false);
        add('sound', { kind: 'audioClip', instanceId: makeId('audio'), name: asset.name, assetId: id, duration: seconds, sourceDuration: seconds, offset: 0, volume: 1, fadeIn: 0, fadeOut: 0, bus: 'sound', wait: false }, at, target);
      }).catch(failure => { if (!controller.signal.aborted) { setLoadingMedia(false); setError(failure instanceof Error ? failure.message : String(failure)); } });
    }
    else if (asset.kind === 'audio') add('sound', { kind: 'sound', assetId: id }, at, target);
    else throw new Error('此轨道接受图片、GIF、视频或音频。');
  };
  const writeActor: LineStageWrite = (who, patch) => safe(() => {
    if (local === undefined || local < 0) throw new Error('请先将播放头移到本句演出中。');
    const changes: LineActorPatch = {}; for (const property of properties) if (patch[property] !== undefined && Math.abs(patch[property]! - who[property]) > .000001) changes[property] = patch[property];
    if (!Object.keys(changes).length) return;
    const activeClip = lineActorClipAt(sheet, who, local, cueId);
    for (const candidate of cues) if (candidate.action.kind === 'playActorMotion' && candidate.action.motion.source === 'preset' && actorKey(candidate.action) === actorKey(who) && candidate.at <= local && candidate.at + lineCueDuration(project, candidate.action) > local && Object.keys(changes).some(property => resolveActorClip(project,candidate.action as Extract<LineCueAction,{kind:'playActorMotion'}>).curves[property as LineActorProperty]?.length)) throw new Error('当前属性由共享动画控制。请选中该片段并选择“仅改本次”，或在片段末尾继续打帧。');
    const base = activeClip && poseBefore(activeClip.id, who) || who;
    edit('角色关键帧', next => { const result = putLineActorKeys(next, actorReference(who), describeActor(who), local, base, changes, mode, cueId, amountMultiplier); if (result) { selectCue(result.id); selectTrack(result.trackId); } });
  });
  useLayoutEffect(() => { stageWrite.current = writeActor; return () => { stageWrite.current = undefined; }; });
  const secondsAt = (x: number) => lineCueTime((x - (axis.current?.getBoundingClientRect().left ?? x) - labelWidth - startInset) / zoom);
  const dropAsset = (event: DragEvent<HTMLDivElement>) => {
    if (!isStoryAssetDrag(event.dataTransfer)) return;
    event.preventDefault(); event.stopPropagation();
    try {
      const id = readStoryAssetDrag(event.dataTransfer, session);
      const row = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-track-id]') : null;
      addAsset(id, secondsAt(event.clientX), row?.dataset.trackId);
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
  };
  const pointer = (event: PointerEvent<HTMLButtonElement>, point: LinePerformanceCue) => {
    if (event.button !== 0) return; event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId);
    if (!readOnly) drag.current = {id:point.id,x:event.clientX,at:point.at,moved:false}; selectPoint(point);
  };
  const newTrack = (kind: LinePerformanceTrack['kind'], ref?: ActorReference) => safe(() => edit(`添加${lineTrackLabels[kind]}轨道`, next => {
    if (scope === 'animation' && ref) {
      const existing = next.tracks.find(item => item.kind === 'actor' && item.characterId === ref.characterId && (item.instanceId ?? '') === (ref.instanceId ?? ''));
      if (existing) { selectTrack(existing.id); selectCue(undefined); return; }
    }
    const result = addLineTrack(next, kind, ref ? {...ref, name:describeActor(ref)} : {}); selectTrack(result.id); selectCue(undefined);
    if (scope === 'animation' && ref) {
      const character = effectiveCharacter(project, ref.characterId), expression = character?.defaultExpressionId ?? character?.expressions[0]?.id ?? '';
      const inserted = putLineCue(next, result.id, clock ?? 0, { kind: 'show', ...ref, expressionId: expression, ...displayPresetPlacement(project, ref.characterId, expression, 'default'), layer: 10 + next.tracks.length, transition: 'none', actorMotion: false, lifetime: 'persistent', wait: false });
      selectCue(inserted.id);
    }
  }));
  const inline = cue?.action.kind === 'playActorMotion' && cue.action.motion.source === 'inline' ? cue.action.motion : undefined;
  return <section className="line-performance-sheet" aria-label={scope === 'animation' ? '角色动画编排时间轴' : '本句演出时间轴'} data-scope={scope}>
    <header><Clapperboard size={16}/><strong>{sheet.name}</strong><small>{sheet.tracks.length} 轨 · {duration.toFixed(2)} 秒</small><span className="spacer"/>{onClose && <IconButton title="收起本句演出" onClick={onClose}><X size={15}/></IconButton>}</header>
    <div className="line-sheet-tools"><select aria-label="添加角色轨道" disabled={readOnly} value="" onChange={event=>{ const ref=actorOptions.find(item=>actorKey(item)===event.target.value); if(ref)newTrack('actor',ref); }}><option value="">＋ 角色轨道</option>{actorOptions.map(item=><option key={actorKey(item)} value={actorKey(item)}>{describeActor(item)}</option>)}</select>
      <select aria-label="添加演出轨道" disabled={readOnly} value="" onChange={event => {
        const kind = event.target.value as LinePerformanceTrack['kind'];
        if (kind === 'dialogue' || kind === 'voice') {
          if (markers) add(kind, markers[kind].action);
        } else if (kind) newTrack(kind);
      }}>
        <option value="">＋ 其他轨道</option>
        {(scope === 'animation' ? ['image','sound'] as const : ['image','sound','command'] as const).map(kind=><option key={kind} value={kind}>{lineTrackLabels[kind]}</option>)}
        {markers && markerTracks.map(kind => <option key={kind} value={kind} disabled={markerDisabled(kind)}>{lineTrackLabels[kind]}</option>)}
      </select>
      {markers && <>
        <button type="button" aria-expanded={adding} onClick={()=>setAdding(!adding)}><Plus size={13}/>触发点</button>
        {markerTracks.map(kind => {
          const { point, owner, action } = markers[kind];
          const label = lineTrackLabels[kind], name = cueName(project, action);
          const Icon = point || owner ? trackIcons[kind] : Plus;
          const at = point && draftAt?.id === point.id ? draftAt.time : point?.at ?? owner?.at;
          const title = owner ? `本句${label}已在“${owner.number} · ${owner.name}”中设置，请切换到该演出调整。`
            : point ? `定位并选中“${name}”。${readOnly ? '' : '拖动触发点或修改“触发时刻”可调整时间。'}`
            : `当前沿用剧本默认时机。${markerHint}`;
          return <button type="button" className="small-button line-marker-button" key={kind} disabled={markerDisabled(kind)}
            aria-label={point || owner ? undefined : name} aria-current={point && cueId === point.id ? 'true' : undefined} title={title} onClick={() => add(kind, action)}>
            <Icon size={13} aria-hidden="true"/>{owner ? `${label}已在演出 ${owner.number}` : point ? `定位${label}` : name}
            <span>{at === undefined ? '默认时机' : markerTime(at)}</span>
          </button>;
        })}
        {hasDefaultMarker && <small>{markerHint}</small>}
        {!hasDefaultMarker && local === undefined && <small>起点取决于前方交互，暂不能同步预览。</small>}
        {!readOnly && (cue?.action.kind === 'lineText' || cue?.action.kind === 'lineVoice') && <small>拖动触发点或修改“触发时刻”</small>}
      </>}
      <label title="时间轴缩放"><input type="range" aria-label="本句时间轴缩放" min="30" max="240" step="10" value={zoom} onChange={event=>setZoom(+event.target.value)}/></label>
      {hasOtherMarker && <small>请在上方切换到对应演出调整。</small>}
      {markers && voiceHint && <small role="status">{voiceHint}</small>}
    </div>
    {adding && <div className="line-cue-picker"><input aria-label="输入剧本指令" placeholder="@ 指令" value={command} onChange={event=>setCommand(event.target.value)} onKeyDown={event => {
      if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
      event.preventDefault();
      const action = textCommandAction(project, command);
      if (!action || action.kind === 'linePerformance') setError('请输入有效的舞台指令或蓝图名称。');
      else add('command', action);
    }}/>
      <select aria-label="选择指令触发点" value="" onChange={event => {
        const value = event.target.value;
        if (value === 'text') add('image', createFloatingText());
        else if (value.startsWith('graph:')) add('command', { kind: 'blueprint', blueprintId: value.slice(6) });
        else if (value === 'chapter') add('command', { kind: 'chapter', title: '第一章', subtitle: '', duration: 2.5, wait: false });
        else {
          const action = catalogue.get(value as LineCueAction['kind'])?.();
          if (action && action.kind !== 'linePerformance') add('command', action);
        }
      }}><option value="">选择指令…</option><optgroup label="剧本指令">{[...catalogue.keys()].filter(kind => kind !== 'linePerformance' && kind !== 'chapter' && kind !== 'blueprint').map(kind => <option value={kind} key={kind}>{actionNames[kind]}</option>)}<option value="text">显示文字</option><option value="chapter">章节标题</option></optgroup>
        {cueGraphs.length > 0 && <optgroup label="调用蓝图">{cueGraphs.map(graph => <option key={graph.id} value={'graph:' + graph.id}>{graph.name}</option>)}</optgroup>}
      </select>
      <button type="button" disabled={!storyCommands?.set} title={storyCommands?.set ? undefined : '请先创建可写的作品参数'} onClick={()=>{if(storyCommands?.set)add('command',storyCommands.set);}}>修改作品参数</button><button type="button" disabled={!storyCommands?.route} onClick={()=>{if(storyCommands?.route)add('command',storyCommands.route);}}>转入剧情</button>
    </div>}
    <div className="line-sheet-scroll timeline-scroll"><div className="line-sheet-grid" ref={axis} style={{minWidth:labelWidth+startInset+extent*zoom+24}} onDragOver={event=>{if(isStoryAssetDrag(event.dataTransfer)){event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect='copy';}}} onDrop={dropAsset}>
      <div className="line-sheet-ruler" onPointerDown={event=>{if(event.button!==0)return;event.currentTarget.setPointerCapture(event.pointerId);seek(secondsAt(event.clientX));}} onPointerMove={event=>{if(event.currentTarget.hasPointerCapture(event.pointerId))seek(secondsAt(event.clientX));}}><TimelineRulerTicks labelWidth={labelWidth+startInset} end={extent} scale={scale}/><b>轨道</b></div>
      {sheet.tracks.map(row=>{const Icon=trackIcons[row.kind];return <Fragment key={row.id}><div className={'line-sheet-row'+(row.id===trackId?' selected':'')} data-track-kind={row.kind} data-track-id={row.id}>
        <div className="line-track-name"><TimelineObjectHeading name={row.name} icon={Icon} expanded={expandedTracks.has(row.id)} expandable={(keyCounts.get(row.id) ?? 0) > 0} count={keyCounts.get(row.id)} selected={row.id===trackId} onToggle={()=>setExpandedTracks(current=>{const next=new Set(current);if(next.has(row.id))next.delete(row.id);else next.add(row.id);return next;})} onSelect={()=>{selectTrack(row.id);selectCue(undefined);}}/></div><div className="line-sheet-lane" onPointerDown={event=>{if(event.target===event.currentTarget){selectTrack(row.id);seek(secondsAt(event.clientX));}}}>
        {rows.get(row.id)?.map(({point,name,duration:clipDuration})=>{const time=draftAt?.id===point.id?draftAt.time:point.at;return <div key={point.id} className="line-cue-container" style={{left:startInset+time*zoom,width:Math.max(17,clipDuration*zoom)}}>
          <button type="button" aria-label={`${name}，${point.at} 秒`} aria-pressed={point.id===cueId} title={`${point.at} 秒 · ${name}`} data-cue-id={point.id} className="line-cue-clip" onPointerDown={event=>pointer(event,point)} onPointerMove={event=>{const origin=drag.current;if(origin?.id!==point.id)return;if(Math.abs(event.clientX-origin.x)>2) origin.moved=true;if(origin.moved){const time=lineCueTime(origin.at+(event.clientX-origin.x)/zoom);setDraftAt({id:point.id,time});seek(time);}}} onPointerUp={event=>{const origin=drag.current;drag.current=undefined;setDraftAt(undefined);if(origin?.id===point.id && origin.moved)updateCue(point.id,'移动演出触发点',draft=>{draft.at=lineCueTime(origin.at+(event.clientX-origin.x)/zoom);});}} onLostPointerCapture={()=>{drag.current=undefined;setDraftAt(undefined);}} onKeyDown={event=>{if(event.key==='Escape' && drag.current?.id===point.id){drag.current=undefined;setDraftAt(undefined);seek(point.at);}}} onClick={event=>{if(event.detail===0)selectPoint(point);}}><span>{scope === 'animation' && point.action.kind === 'playActorMotion' && point.action.motion.source === 'inline' ? '关键帧' : name}</span></button>
          <LineCueSummaryKeys project={project} cue={point} zoom={zoom} select={selectPoint} seek={seek} edit={updateCue} base={point.action.kind === 'playActorMotion' ? poseBefore(point.id, point.action) : undefined} readOnly={readOnly} amountMultiplier={amountMultiplier}/>
        </div>;})}</div></div>
        {expandedTracks.has(row.id) && (keyCounts.get(row.id) ?? 0)>0 && <LineInlineMotionLanes project={project} readOnly={readOnly} amountMultiplier={amountMultiplier} cues={(rows.get(row.id)??[]).map(entry=>entry.point)} zoom={zoom} labelWidth={labelWidth} startInset={startInset} seek={seek} base={point=>point.action.kind==='playActorMotion'?poseBefore(point.id,point.action):undefined} select={point=>{selectTrack(point.trackId);selectCue(point.id);setAdding(false);}} edit={updateCue}/>}
      </Fragment>;})}
      {local!==undefined && local>=0 && <i className="line-sheet-playhead" style={{left:labelWidth+startInset+local*zoom}}/>}
    </div></div>
    {scope === 'line' && <div className="line-sheet-clock"><NumberField label="本句播放头（秒）" value={clock??0} min={0} step={.01} disabled={local===undefined} onChange={seek}/><output>{local===undefined?'起点取决于前方交互':local<0?'尚未开始':local>duration?'已结束':''}</output><label><input type="checkbox" checked={sheet.waitForEnd} onChange={event=>edit('设置本句等待',next=>{next.waitForEnd=event.target.checked;})}/>等演出结束再继续</label></div>}
    <LineParameterHost target={inspectorHost}><fieldset className="line-sheet-parameters" disabled={readOnly}>
    {track && <div className="line-track-controls"><strong>{track.name}</strong>{track.kind==='actor'&&track.characterId && <><select aria-label="添加角色动画预设" value="" onChange={event=>{ if(event.target.value) add('actor',{kind:'playActorMotion',characterId:track.characterId!,instanceId:track.instanceId,wait:false,motion:{source:'preset',id:event.target.value}}); }}><option value="">＋ 动画预设</option>{characterActorMotions(project,track.characterId).filter(motion => track.id !== ownerTrackId || motion.id !== currentMotionId).map(motion=><option key={motion.id} value={motion.id}>{motion.name}</option>)}</select><button type="button" onClick={()=>add('actor',{kind:'playActorMotion',characterId:track.characterId!,instanceId:track.instanceId,wait:false,motion:{source:'inline',duration:1,curves:{}}})}><Diamond size={13}/>{scope === 'animation' ? '关键帧片段' : '本句关键帧'}</button></>}
      {(track.kind==='image'||track.kind==='sound')&&<select aria-label="添加轨道素材" value="" onChange={event=>safe(()=>addAsset(event.target.value,clock??0,track.id))}><option value="">＋ 素材</option>{project.assets.filter(asset=>track.kind==='sound'?asset.kind==='audio':asset.kind==='image'||asset.kind==='video').map(asset=><option key={asset.id} value={asset.id}>{asset.name}</option>)}</select>}
      {track.kind==='command' && <button onClick={()=>setAdding(true)}><Plus size={13}/>指令</button>}
      {track.kind==='dialogue' && <small>{line.text}</small>}
      {track.kind==='voice' && voice && <small>{voice.name}</small>}
      <span className="spacer"/>{track.id !== ownerTrackId && <IconButton title="删除轨道与其中的触发点" onClick={()=>edit('删除本句轨道',next=>{next.tracks=next.tracks.filter(item=>item.id!==track.id);next.cues=next.cues.filter(item=>item.trackId!==track.id);})}><Trash2 size={13}/></IconButton>}</div>}
    {track && rows.has(track.id) && <select aria-label="选择轨道触发点" value={cue?.id??''} onChange={event=>{const selected=cues.find(item=>item.id===event.target.value);if(selected)selectPoint(selected);}}><option value="">选择触发点…</option>{rows.get(track.id)!.map(({point,name})=><option key={point.id} value={point.id}>{point.at.toFixed(2)} 秒 · {name}</option>)}</select>}
    {cue && <div className="line-cue-detail"><strong>{cueName(project,cue.action,graphNames)}</strong><NumberField label="触发时刻（秒）" value={cue.at} min={0} step={.01} onChange={at=>{updateCue(cue.id,'设置触发时刻',next=>{next.at=lineCueTime(at);});seek(at);}}/>
      {[-1,1].map(direction=><IconButton key={direction} disabled={!cues.some((item,index)=>item.at===cue.at && (index-cues.indexOf(cue))*direction>0)} title={direction<0?'同刻先执行':'同刻后执行'} onClick={()=>edit('同刻执行顺序',next=>{shiftLineCueOrder(next,cue.id,direction as -1|1);})}>{direction<0?<ArrowUp size={13}/>:<ArrowDown size={13}/>}</IconButton>)}<IconButton title="删除触发点" onClick={()=>edit('删除触发点',next=>{next.cues=next.cues.filter(item=>item.id!==cue.id);})}><Trash2 size={14}/></IconButton>
      {cue.action.kind==='playActorMotion'&&cue.action.motion.source==='preset' && <button type="button" onClick={()=>safe(() => edit('动画预设转为本次关键帧', next => {
        if (unpackActorMotionCue(project, next, cue.id)) { selectCue(undefined); return; }
        const target = next.cues.find(item => item.id === cue.id);
        if (target?.action.kind === 'playActorMotion') { const clip = resolveActorClip(project, target.action); target.action.motion = { source: 'inline', duration: clip.duration, amount: clip.amount, curves: cloneData(clip.curves) }; }
      }))}>仅改本次</button>}
      {cue.action.kind === 'playActorMotion' && <><NumberField label="片段时长（秒）" min={0} step={.1} value={lineCueDuration(project, cue.action)} onChange={duration => updateCue(cue.id, '设置片段时长', next => { if (next.action.kind === 'playActorMotion') next.action.motion.duration = duration; })}/><NumberField label="片段幅度" step={.1} value={cue.action.motion.amount ?? resolveActorClip(project, cue.action).amount} onChange={amount => updateCue(cue.id, '设置片段幅度', next => { if (next.action.kind === 'playActorMotion') next.action.motion.amount = amount; })}/></>}
      {cue.action.kind==='storyCue' ? <LineStoryCueFields project={project} action={cue.action} onChange={action=>updateCue(cue.id,'修改剧情触发点',next=>{next.action=action;})}/> : !['lineText','lineVoice','playActorMotion'].includes(cue.action.kind) && <details><summary>指令参数</summary>
        {cue.action.kind === 'chapter' ? <ChapterFields project={project} action={cue.action} assetUrl={assetUrl} timedCue onChange={action => updateCue(cue.id, '修改章节标题', next => { next.action = action; })} />
          : <ActionEditor project={project} action={cue.action} blueprintChoices={cueGraphs} speakerId={line.speakerId} assetUrl={assetUrl} onChange={action=>{if(action.kind!=='linePerformance')updateCue(cue.id,'修改指令参数',next=>{next.action=action;});}}/>}
      </details>}</div>}
    {track?.kind==='actor' && <details className="line-sheet-actor-fields" open={scope === 'animation' || !!inline || undefined}><summary>角色属性与关键帧</summary><Field label="新关键帧"><select value={mode} onChange={event=>setMode(event.target.value as typeof mode)}><option value="add">叠加</option><option value="fixed">固定</option></select></Field>
      <CharacterStationImport project={project} characterId={track.characterId ?? ''} expressionId={actor?.expressionId} framingId={actor?.framingId} scale={actor?.scale ?? 1} disabled={!actor || local === undefined || local < 0} onImport={target => { if (actor) writeActor(actor, target); }} />
      {properties.map(property=><NumberField key={property} label={lineActorLabels[property]+(property==='rotation'?'（°）':'（%）')} value={(actor?.[property]??0)*(property==='rotation'?1:100)} disabled={!actor||local===undefined||local<0} step={.1} onChange={value=>{if(actor)writeActor(actor,{[property]:value/(property==='rotation'?1:100)});}}/>)}
    </details>}
    <LineVisualPoseFields cues={track?.kind === 'image' ? (rows.get(track.id) ?? []).map(entry => entry.point) : []} cueId={cueId} local={local} edit={updateCue} visualWrite={visualWrite} readOnly={readOnly} onError={setError}/>
    </fieldset></LineParameterHost>
    {loadingMedia && <p role="status">正在读取音频时长…</p>}
    {cue?.action.kind === 'blueprint' && <p role="status">蓝图从触发点开始执行，其他轨道继续播放。{sheet.waitForEnd || line.silent ? '等蓝图结束后继续剧情。' : '提前换句会取消尚未执行的步骤。'}</p>}
    {error && <p role="alert">{error}</p>}{problems.map(problem=><p role="status" key={problem}>{problem}</p>)}
  </section>;
}
