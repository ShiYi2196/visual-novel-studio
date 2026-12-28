import { useCallback, useMemo, useRef, useState } from 'react';
import { ChevronFirst, ChevronLast, Pause, Play } from 'lucide-react';
import { actorKey, type ActorReference } from '../core/actor-instance';
import { displayPresetPlacement } from '../core/character-presets';
import { characterMotionSheet, updateCharacterMotionSheet } from '../core/character-motion-authoring';
import { characterMotionPreviewSheet } from '../core/actor-motion-composition';
import { initialPreviewStage, linePlaybackAudio, linePlaybackPlan, sampleLinePlaybackFrame, type PreviewActor } from '../core/line-preview';
import { expandPreviewActions, previewActionContext } from '../core/preview-actions';
import { effectiveCharacter, type ActorMotionDefinition, type LinePerformanceTrack, type Project, type StageAction, type StoryLine } from '../core/model';
import { characterDisplayPresets, characterFramingPresets } from '../core/character-presets';
import { portraitGeometry } from '../core/portrait';
import { previewPortrait, useActorMotionCanvas } from './actor-motion-canvas';
import { StoryCanvasDraftContext, useStoryCanvasDraft } from './useStoryCanvasDraft';
import { CompositionEditingContext } from './CompositionEditingContext';
import LinePerformanceEditor, { type LineStageWrite } from './LinePerformanceEditor';
import type { LineVisualWrite } from './LineVisualPoseFields';
import { PlaybackStage } from './UiStagePreview';
import type { AssetUrl } from './StageEditor';
import { IconButton } from './components';
import { NumberInput } from './NumberInput';
import { useAnimationPreviewPlayer } from './useAnimationPreviewPlayer';
import { releaseTimelinePointer, useTimelineGestureCancellation, type TimelinePointerCapture } from './useTimelineGestureCancellation';
import './character-animation-composition.css';

export function CharacterAnimationComposition({ project, characterId, motion, assetUrl, readOnly, onChange }: {
  project: Project; characterId: string; motion: ActorMotionDefinition; assetUrl: AssetUrl; readOnly: boolean;
  onChange: (motion: ActorMotionDefinition) => void;
}) {
  const sheet = useMemo(() => characterMotionSheet(project, characterId, motion), [project, characterId, motion]);
  const ownerTrackId = motion.composition?.ownerTrackId ?? 'motion_owner';
  const [selectedTrack, setSelectedTrack] = useState<LinePerformanceTrack | undefined>(sheet.tracks[0]);
  const [externalSelection, setExternalSelection] = useState<{ id: string; serial: number }>();
  const selectTrack = useCallback((track: LinePerformanceTrack | undefined) => { setSelectedTrack(track); }, []);
  const selectStageTrack = (id: string) => setExternalSelection(previous => ({ id, serial: (previous?.serial ?? 0) + 1 }));
  const [inspectorHost, setInspectorHost] = useState<HTMLElement | null>(null);
  const [slot, setSlot] = useState('default'), [framing, setFraming] = useState('default');
  const [draft, setDraft] = useState<{ id: string; x: number; y: number }>();
  const actorWrite = useRef<LineStageWrite | undefined>(undefined), visualWrite = useRef<LineVisualWrite | undefined>(undefined);
  const drag = useRef<(TimelinePointerCapture & { actor: PreviewActor; x: number; y: number; width: number; height: number }) | undefined>(undefined);
  const character = effectiveCharacter(project, characterId);
  const expressionId = character?.defaultExpressionId ?? character?.expressions[0]?.id ?? '';
  const preview = useMemo(() => {
    const before = initialPreviewStage();
    const seed = previewPortrait(characterId, expressionId, displayPresetPlacement(project, characterId, expressionId, slot, framing));
    const context = previewActionContext(project);
    try {
      const canvasActions: StageAction[] = [seed, characterMotionPreviewSheet(project, motion, sheet)];
      const actions = expandPreviewActions(project, canvasActions, context);
      const plan = linePlaybackPlan(before, actions, project);
      return { before, plan, audio: linePlaybackAudio(before, plan), canvasActions, incomplete: context.incomplete, error: '' };
    } catch (failure) {
      const plan = linePlaybackPlan(before, [seed], project);
      return { before, plan, audio: [], incomplete: true, error: failure instanceof Error ? failure.message : String(failure) };
    }
  }, [project, sheet, motion, characterId, expressionId, slot, framing]);
  const duration = Math.max(motion.duration, preview.plan.until / 1000);
  const player = useAnimationPreviewPlayer(duration, preview.audio, assetUrl, motion);
  const godot = useActorMotionCanvas(project, expressionId ? preview.canvasActions : undefined, player.time, player.playing);
  useStoryCanvasDraft(draft && { kind: 'actor', ...draft }, godot.preview);
  const sample = useMemo(() => sampleLinePlaybackFrame(preview.before, preview.plan, player.time * 1000), [preview, player.time]);
  const shown = useMemo(() => {
    if (!draft) return sample;
    const actor = sample.state.actors.get(draft.id);
    if (!actor) return sample;
    const actors = new Map(sample.state.actors); actors.set(draft.id, { ...actor, x: draft.x, y: draft.y });
    return { ...sample, state: { ...sample.state, actors } };
  }, [sample, draft]);
  const line = useMemo<StoryLine>(() => ({ id: 'animation_preview', speakerId: characterId, text: '', actions: [sheet] }), [characterId, sheet]);
  const cancel = () => { const gesture = drag.current; drag.current = undefined; setDraft(undefined); releaseTimelinePointer(gesture); };
  useTimelineGestureCancellation(cancel, () => [drag.current], [motion, player.time, player.playing, slot, framing]);
  const selectVisual = (_root: string, instanceId: string) => {
    const cue = sheet.cues.find(item => item.action.kind === 'visual' && item.action.instanceId === instanceId);
    if (cue && selectedTrack?.id !== cue.trackId) selectStageTrack(cue.trackId);
  };
  const editing = {
    canSelect: () => !readOnly && !player.playing,
    selected: (_root: string, instanceId: string) => sheet.cues.some(cue => cue.trackId === selectedTrack?.id && cue.action.kind === 'visual' && cue.action.instanceId === instanceId),
    select: selectVisual,
    move: (_root: string, instanceId: string, patch: { x: number; y: number }) => visualWrite.current?.(instanceId, patch),
    transform: (_root: string, instanceId: string, patch: { x?: number; y?: number; scale?: number; scaleX?: number; scaleY?: number; rotation?: number }) => visualWrite.current?.(instanceId, patch),
  };
  const poseBefore = (cueId: string, actor: ActorReference) => {
    const step = preview.plan.steps.find(item => item.lineCue?.sheetId === sheet.id && item.lineCue.cueId === cueId);
    return step?.before.actors.get(actorKey(actor));
  };
  return <div className="character-animation-composition" aria-label="角色动画编排">
    <div className="character-animation-top">
      <section className="character-animation-monitor">
        <header><strong>实时预览</strong>{godot.retry}<label>站位<select aria-label="预览站位" value={slot} onChange={event => { player.seek(player.time); setSlot(event.target.value); }}><option value="default">角色默认</option>{characterDisplayPresets(project, characterId).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label>构图<select aria-label="预览构图" value={framing} onChange={event => { player.seek(player.time); setFraming(event.target.value); }}><option value="default">角色默认</option>{characterFramingPresets(project, characterId).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label></header>
        <div className="character-animation-stage-surround"><div className="character-animation-stage" aria-label="角色动画实时画面" style={{ aspectRatio: `${project.width}/${project.height}`, width: `min(100%, calc(100cqh * ${project.width / project.height}))` }}>
          {godot.surface}
          <CompositionEditingContext.Provider value={editing}>
            <StoryCanvasDraftContext.Provider value={godot.preview}>
              <PlaybackStage project={project} sample={shown} assetUrl={assetUrl} playing={player.playing} mapStage={false} editCurrent interactionOnly={godot.ready} />
            </StoryCanvasDraftContext.Provider>
          </CompositionEditingContext.Provider>
          {!player.playing && [...shown.state.actors.values()].map(actor => {
            const target = effectiveCharacter(project, actor.characterId), expression = target?.expressions.find(item => item.id === actor.expressionId);
            const image = portraitGeometry(project.assets.find(asset => asset.id === expression?.assetId), project.width, project.height);
            const selected = selectedTrack?.kind === 'actor' && actorKey({ characterId: selectedTrack.characterId!, instanceId: selectedTrack.instanceId }) === actorKey(actor);
            return <button key={actorKey(actor)} type="button" className="character-animation-actor-handle" data-selected={selected} data-character-id={actor.characterId} aria-label={`调整角色 ${target?.name ?? '角色'}`} style={{ left: actor.x * 100 + '%', top: actor.y * 100 + '%', width: image.width * Math.abs(actor.scale) / project.width * 100 + '%', height: image.height * Math.abs(actor.scale) / project.height * 100 + '%', transform: `translate(-50%, -100%) rotate(${actor.rotation}deg)`, zIndex: actor.layer + 1 }}
              onPointerDown={event => {
                if (event.button || readOnly) return;
                const track = sheet.tracks.find(item => item.kind === 'actor' && item.characterId && actorKey({ characterId: item.characterId, instanceId: item.instanceId }) === actorKey(actor));
                if (track && selectedTrack?.id !== track.id) selectStageTrack(track.id);
                const box = event.currentTarget.parentElement!.getBoundingClientRect();
                event.preventDefault(); event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId);
                drag.current = { actor, element: event.currentTarget, pointerId: event.pointerId, x: event.clientX, y: event.clientY, width: box.width, height: box.height };
              }}
              onPointerMove={event => { const gesture = drag.current; if (gesture) setDraft({ id: actorKey(gesture.actor), x: gesture.actor.x + (event.clientX - gesture.x) / gesture.width, y: gesture.actor.y + (event.clientY - gesture.y) / gesture.height }); }}
              onPointerUp={event => { const gesture = drag.current; if (!gesture) return; const patch = { x: gesture.actor.x + (event.clientX - gesture.x) / gesture.width, y: gesture.actor.y + (event.clientY - gesture.y) / gesture.height }; cancel(); actorWrite.current?.(gesture.actor, patch); }} onLostPointerCapture={cancel} onPointerCancel={cancel}/>
          })}
        </div></div>
        <footer><IconButton title="跳到动画开头" onClick={() => player.seek(0)}><ChevronFirst size={15}/></IconButton><IconButton title={player.playing ? '暂停角色动画' : '播放角色动画'} disabled={duration <= 0} onClick={player.toggle}>{player.playing ? <Pause size={16}/> : <Play size={16}/>}</IconButton><IconButton title="跳到动画结尾" onClick={() => player.seek(duration)}><ChevronLast size={15}/></IconButton><label><NumberInput type="number" aria-label="播放头（秒）" min={0} max={duration} step={.01} value={Number(player.time.toFixed(3))} onChange={event => { if (Number.isFinite(event.target.valueAsNumber)) player.seek(event.target.valueAsNumber); }}/><span>/ {Number(duration.toFixed(3))} 秒</span></label></footer>
      </section>
      <aside className="character-animation-inspector" aria-label="所选动画对象参数" ref={setInspectorHost}/>
    </div>
    <LinePerformanceEditor project={project} sheet={sheet} line={line} assetUrl={assetUrl} state={sample.state} local={player.time} scope="animation" amountMultiplier={motion.amount} readOnly={readOnly || player.playing} ownerTrackId={ownerTrackId} currentMotionId={motion.id} stageWrite={actorWrite} visualWrite={visualWrite} selectedTrackRequest={externalSelection} onSelectTrack={selectTrack} inspectorHost={inspectorHost} seek={player.seek} poseBefore={poseBefore} edit={(_label, update) => { const next = structuredClone(sheet); update(next); onChange(updateCharacterMotionSheet(project, characterId, motion, next)); }}/>
    {(player.error || preview.incomplete) && <p role="status">{player.error || preview.error || '部分动画引用无法预演，请检查缺失的角色或片段。'}</p>}
  </div>;
}
