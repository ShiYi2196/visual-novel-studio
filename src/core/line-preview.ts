import { actorTransitionSeconds, actorTransitionDefaults, sameActorPose } from './actor-transitions';
import { combinedActorMotionDuration, previewActorMotions, previewFocusDuration, resolvePreviewActorMotions, sampleActorMotion, sampleBlendedActorMotion, type ResolvedActorMotion } from './actor-motion';
import { advancePreviewVisual, previewVisualAction, type PreviewVisual } from './preview-visuals';
export type { PreviewVisual } from './preview-visuals';
import type { ActorTransitionRule } from './model';
import { localActorMotionMedia, type ActorStageCue } from './actor-motion-composition';
import { carryPreviewAudio, type PreviewAudioEvent } from './preview-audio';
import { applyMoveOffsets, applyAfterOffsets, afterOffsetDuration } from './move-offsets';
import { effectiveScene, type Project, type StageAction, type StoryLine } from './model';
import { createPreviewActionExpander, storyPreviewContext, previewLineCueExpansion, previewLineSheetDeferred, previewSequenceInterrupted, previewTimelineWaitActions } from './preview-actions';
import { previewLineActionTiming } from './line-cue-preview';
import { actionTiming } from './performance-timing';
import { actorKey, actorReference } from './actor-instance';
import { actorAnimationDuration, actorCurvePose, sampleActorAnimation, type ActorAnimation } from './actor-animation';
import { cameraAnimationDuration, sampleCamera } from './camera-animation';
import { enterPreviewScene, matches, previewRoute, takePreviewExit, type PreviewRouteChoices } from './preview-route';
import { hasStorySceneLifecycle, sceneEntryActions } from './story-scene';
import { lineCueGroup, orderedLineCues } from './line-performance';
import { expandStageAction } from './text-script';
import { sampleLineStoryCues } from './line-story-cue';
import { characterNonSpeakerAppearance, explicitlyShowsExpression, type LineActorAppearance } from './character-appearance';
import { updatePreviewGameData } from './ui-preview-game-data';
import { StoryObjectTraceRecorder, type StoryObjectTrace } from './story-object-trace';

export interface PreviewSelection { nodeId: string; lineId: string; routeChoices?: PreviewRouteChoices }
export type PreviewTarget = Pick<PreviewSelection, 'nodeId' | 'routeChoices'> & { lineId?: string };
export type PreviewActor = Extract<StageAction, { kind: 'show' }> & { rotation: number; opacity: number; appearanceKey?: string; blendGroup?: string; exitMotion?: ResolvedActorMotion };
export type PreviewCamera = Extract<StageAction, { kind: 'camera' }>;
export interface PreviewChapter { action: Extract<StageAction, { kind: 'chapter' }>; elapsed: number }
function chapterAt(action: PreviewChapter['action'], elapsed: number, duration = action.duration * 1000): PreviewChapter | undefined {
  const tolerance = action.wait === false ? 1e-9 : 0;
  return elapsed + tolerance < duration ? { action, elapsed: elapsed / 1000 } : undefined;
}
export interface PreviewActorMotion { action: ActorAnimation; initial: PreviewActor; elapsed: number; sourceShow?: Extract<StageAction, { kind: 'show' }>; namedMotion?: ResolvedActorMotion; rule?: ActorTransitionRule }
export interface PreviewTransitionMotion { before: PreviewStage; elapsed: number; duration: number; type: string }
type PendingMotionCue = { at: number; registeredAt: number; action: ActorStageCue; run: number; owner: string; cancelledAt?: number };
export interface PreviewActorBlend { previous?: PreviewActor; current?: PreviewActor; rule: ActorTransitionRule; elapsed: number; initialOpacity?: number; departureMotion?: ResolvedActorMotion }
export interface PreviewStage { lineActorAppearance?: LineActorAppearance; actorBlends?: Map<string, PreviewActorBlend>; actorGhosts?: PreviewActor[]; pendingActorExits?: Set<string>; interfaceVisible?: boolean; dialogue?: StoryLine; dialogueNodeId?: string; audio?: PreviewAudioEvent[]; settledShows: Map<string, PreviewActorMotion>; transitionMotion?: PreviewTransitionMotion; cameraMotion?: { action: PreviewCamera; initial: PreviewCamera; elapsed: number }; motions: Map<string, PreviewActorMotion>; visuals: Map<string, PreviewVisual>; backgroundId?: string; actors: Map<string, PreviewActor>; camera: PreviewCamera; musicId?: string; musicLoop: boolean }
export interface PreviewStage { motionCues?: PendingMotionCue[]; motionSerial?: number; chapter?: PreviewChapter }
export const initialPreviewStage = (): PreviewStage => ({ settledShows: new Map(), motions: new Map(), visuals: new Map(), actors: new Map(), camera: { kind: 'camera', x: 0, y: 0, zoom: 1, rotation: 0, duration: 0, easing: 'ease', wait: false }, musicLoop: true });
export const clonePreviewStage = (state: PreviewStage): PreviewStage => ({ ...state, actorBlends: new Map(state.actorBlends), pendingActorExits: new Set(state.pendingActorExits), settledShows: new Map(state.settledShows), motions: new Map(state.motions), visuals: new Map(state.visuals), actors: new Map(state.actors), camera: { ...state.camera } });
function noteLineExpression(state: PreviewStage, action: Extract<StageAction, { kind: 'show' }>) {
  const previous = state.lineActorAppearance;
  if (!previous?.settings.has(action.characterId)) return;
  const key = actorKey(action), explicit = new Map(previous.explicit);
  if (explicitlyShowsExpression(action)) explicit.set(key, action.characterId);
  else explicit.delete(key);
  state.lineActorAppearance = { ...previous, explicit };
}
export function applyPreviewAction(state: PreviewStage, action: StageAction) {
  if (action.kind === 'show' && previewFocusDuration(action) !== undefined) {
    const keep = actorKey(action);
    for (const [id, actor] of state.actors) if (id !== keep && actor.lifetime !== 'persistent') {
      state.actors.delete(id); state.motions.delete(id); state.settledShows.delete(id); state.pendingActorExits?.delete(id);
    }
  }
  switch (action.kind) {
    case 'hideInterface': state.interfaceVisible = false; break;
    case 'showInterface': state.interfaceVisible = true; break;
    case 'chapter':
      if (action.wait === false && action.duration > 0) state.chapter = { action, elapsed: 0 };
      else delete state.chapter;
      break;
    case 'visual': case 'hideVisual': {
      const { item } = previewVisualAction(state.visuals.get(action.instanceId), action);
      if (item) state.visuals.set(action.instanceId, item); else state.visuals.delete(action.instanceId);
      break;
    }
    case 'background': state.visuals.clear(); state.backgroundId = action.assetId; state.pendingActorExits?.clear(); for (const [id, blend] of state.actorBlends ?? []) if (!blend.current || blend.current.lifetime !== 'persistent') state.actorBlends!.delete(id); for (const [id, actor] of state.actors) if (actor.lifetime !== 'persistent') { state.actors.delete(id); state.motions.delete(id); state.settledShows.delete(id); } break;
    case 'show': { const key = actorKey(action), exitMotion = previewActorMotions(action)?.exit; noteLineExpression(state, action); state.motions.delete(key); state.settledShows.delete(key); state.actors.set(key, { ...action, ...(exitMotion ? { exitMotion } : {}), lifetime: action.lifetime ?? state.actors.get(key)?.lifetime, rotation: action.rotation ?? 0, opacity: 1 }); break; }
    case 'hide': state.settledShows.delete(actorKey(action)); state.actors.delete(actorKey(action)); state.motions.delete(actorKey(action)); break;
    case 'music': if ((action.track ?? 1) === 1) { state.musicId = action.assetId; state.musicLoop = action.loop; } break;
    case 'stopMusic': if ((action.track ?? 1) === 1) state.musicId = undefined; break;

    case 'camera': state.camera = action; delete state.cameraMotion; break;
    case 'playActorMotion': { const key = actorKey(action), actor = state.actors.get(key), motion = previewActorMotions(action)?.motion; if (actor?.characterId === action.characterId && motion) { state.actorBlends?.delete(key); state.motions.delete(key); state.settledShows.delete(key); state.actors.set(key, sampleActorMotion(actor, motion, 1)); } break; }
    case 'animate': { const key = actorKey(action); state.settledShows.delete(key); const actor = state.actors.get(key), frame = action.keyframes.at(-1); if (actor && frame) { state.actorBlends?.delete(key); state.actors.set(key, actorCurvePose(action, actorAnimationDuration(action), { ...actor, presetId: undefined, x: frame.x, y: frame.y, scale: frame.scale, rotation: frame.rotation, opacity: frame.opacity })); } break; }
  }
}
export function finishPreviewLine(state: PreviewStage) {
  for (const [id, actor] of state.actors) if (actor.lifetime === 'line') { if (actor.actorTransitions) { (state.pendingActorExits ??= new Set()).add(id); } else { state.actors.delete(id); state.motions.delete(id); state.settledShows.delete(id); } }
  for (const [id, visual] of state.visuals) if (visual.object.lifetime === 'line' && !visual.blend?.exiting) {
    const { item } = previewVisualAction(visual, { kind: 'hideVisual', instanceId: id, wait: false });
    if (item) state.visuals.set(id, item); else state.visuals.delete(id);
  }
}
export function finishPreviewPerformance(state: PreviewStage, actions: StageAction[]) {
  const visualIds = new Set(actions.flatMap(action => action.kind === 'visual' ? [action.instanceId] : []));
  const audioIds = new Set(actions.flatMap(action => action.kind === 'audioClip' ? ['clip:' + action.instanceId] : []));
  for (const id of visualIds) if (!state.visuals.get(id)?.object.persistent || state.visuals.get(id)?.object.lifetime === 'line') state.visuals.delete(id);
  state.audio = state.audio?.filter(event => { const key = event.key; return !key || ![...audioIds].some(id => key === id || key.startsWith(id + ':next')); });
}
export function interactionPreviewStage(project: Project, before: PreviewStage, entry: StageAction[], actors: ReadonlyMap<string, unknown>) {
  const plan = entry.length ? linePlaybackPlan(before, entry, project) : undefined;
  const state = plan ? sampleLinePlayback(before, plan, plan.actionsEnd ?? plan.dialogueAt).state : clonePreviewStage(before);
  for (const [id, actor] of state.actors) if (actor.lifetime === 'line' && (state.pendingActorExits?.has(id) || !actors.has(id))) {
    state.actors.delete(id);
    state.motions.delete(id);
    state.settledShows.delete(id);
    state.pendingActorExits?.delete(id);
    state.actorBlends?.delete(id);
  }
  for (const [id, visual] of state.visuals) if (visual.object.lifetime === 'line') state.visuals.delete(id);
  delete state.dialogue;
  delete state.dialogueNodeId;
  return state;
}
export function storyObjectTrace(project: Project, selected: PreviewSelection, hostId: string): StoryObjectTrace | undefined {
  const object = project.storyObjects?.find(owner => owner.id === hostId);
  const node = project.nodes.find(candidate => candidate.id === selected.nodeId);
  if (!object || node?.kind !== 'passage' || !node.lines.some(line => line.id === selected.lineId)) return;
  const recorder = new StoryObjectTraceRecorder(project, object);
  const { context, routeNote } = linePreviewSnapshot(project, selected, undefined, false, recorder);
  return context.storyObjects?.traceResult(context.incomplete, routeNote) ?? recorder.finish(undefined, context.incomplete, routeNote);
}

export function linePreviewSnapshot(project: Project, selected?: PreviewTarget, actionCount?: number, reuseDisplayedLayout = false, trace?: StoryObjectTraceRecorder) {
  let state = initialPreviewStage();
  const context = storyPreviewContext(project);
  const appearanceSettings = new Map(project.characters.map(character => [character.id, characterNonSpeakerAppearance(project, character.id)] as const).filter(([, appearance]) => appearance.mode !== 'none'));
  const expandActions = createPreviewActionExpander(project, reuseDisplayedLayout);
  context.actionOrigins = new Map();
  let sceneId: string | undefined;
  let before = initialPreviewStage();
  let actions: StageAction[] = [], selectedLine: StoryLine | undefined;
  const route = selected ? previewRoute(project, selected.nodeId, selected.routeChoices, expandActions, context) : undefined;
  if (trace) context.storyObjects?.observe(trace);
  const routeNote = !selected ? '' : !route ? `未找到${Object.keys(selected.routeChoices ?? {}).length ? '符合所选分支的' : '从故事入口到此处的'}可用路径；仅预览当前段落，不继承其他段落状态。` : route.choices.length ? `按${Object.keys(selected.routeChoices ?? {}).length ? '所选' : '一条可达'}示例路径预览（并非玩家历史）：${route.choices.join(' → ')}` : '';
  const routeDecisions = route?.decisions ?? [];
  if (!selected) return { before, after: state, actions, line: selectedLine, context, routeNote, routeDecisions };
  context.incomplete = !route || route.incomplete;
  const routeNodes = route?.nodes ?? project.nodes.filter(node => node.id === selected.nodeId);
  const sceneLifecycle = hasStorySceneLifecycle(project);
  const explorationDecisions = new Map<string, string[]>();
  for (const decision of routeDecisions) {
    const selectedExits = explorationDecisions.get(decision.nodeId) ?? [];
    selectedExits.push(decision.selected);
    explorationDecisions.set(decision.nodeId, selectedExits);
  }
  for (const [nodeIndex, node] of routeNodes.entries()) {
    trace?.locate(node.id);
    updatePreviewGameData(project, context, node.id);
    const entered = enterPreviewScene(project, node, sceneId, sceneLifecycle, context, expandActions);
    if (entered) sceneId = node.sceneId;
    const decision = node.kind === 'choice' || node.kind === 'interaction' || node.kind === 'exploration';
    if (decision || entered?.length) state = interactionPreviewStage(project, state, entered ?? [], context.actors);
    if (node.kind === 'exploration') {
      const selectedExit = explorationDecisions.get(node.id)?.shift();
      const exit = node.exits.find(item => item.id === selectedExit);
      if (exit) takePreviewExit(project, node.sceneId, exit.objectId, context, expandActions);
    }
    if (node.kind === 'jump' && node.sceneTransition) sceneId = undefined;
    if (node.kind === 'set' && (!node.when || matches(node.when, context.variables))) context.variables[node.variableId] = node.operation === 'add' ? Number(context.variables[node.variableId]) + Number(node.value) : node.value;
    if (node.kind === 'chapterTitle') {
      const chapterPlan=linePlaybackPlan(state,[{...node,kind:'chapter',wait:true}], project);
      const chapterState=sampleLinePlayback(state,chapterPlan,chapterPlan.dialogueAt).state;
      context.storyObjects?.finishLine(context, true, chapterPlan.dialogueAt / 1000);
      state.audio=chapterState.audio; state.musicId=chapterState.musicId; state.musicLoop=chapterState.musicLoop;
      delete state.chapter;
    }
    if (node.kind !== 'passage') continue;
    const scene = effectiveScene(project, node.sceneId);
    for (const line of node.lines) {
      trace?.locate(node.id, line.id);
      const selectedHere = node.id === selected.nodeId && line.id === selected.lineId;
      const entry = sceneId !== node.sceneId ? sceneEntryActions(scene) : [];
      sceneId = node.sceneId;
      context.speakerId = line.speakerId;
      if (line.silent) updatePreviewGameData(project, context, node.id, line);
      if (appearanceSettings.size) state.lineActorAppearance = { speakerId: line.speakerId, settings: appearanceSettings, explicit: new Map() };
      if (!selectedHere && !line.silent && !entry.length && !line.actions.length && !context.actors.size && !state.actors.size && !state.motions.size && !state.motionCues?.length && !state.settledShows.size && !state.visuals.size && !state.actorBlends?.size && !state.pendingActorExits?.size && !state.actorGhosts?.length && !state.audio?.length && !state.musicId && !state.backgroundId && !state.cameraMotion && !state.transitionMotion) {
        state.actorBlends ??= new Map(); state.pendingActorExits ??= new Set();
        state.actorGhosts ??= []; state.audio ??= [];
        state.cameraMotion = undefined; state.transitionMotion = undefined;
        state.dialogue = line; state.dialogueNodeId = node.id;
        updatePreviewGameData(project, context, node.id, line);
        continue;
      }
      const authored = selectedHere ? line.actions.slice(0, actionCount) : line.actions;
      if (selectedHere) context.storyObjects?.beginCapture(context);
      // effectiveScene retains the authored entry array, including through inheritance.
      // Record its owner rather than writing an override onto the scene instance.
      const entryOwner = entry.length && scene?.entryActions ? project.scenes.find(item => item.entryActions === scene.entryActions) : undefined;
      const current = entry.length || authored.length ? expandActions([...entry, ...authored], context, [
        ...entry.map((_, actionIndex) => ({ nodeId: node.id, lineId: line.id, sceneId: entryOwner?.id ?? node.sceneId, actionIndex })),
        ...authored.map((_, actionIndex) => ({ nodeId: node.id, lineId: line.id, actionIndex })),
      ], { nodeId: node.id, line, visuals: state.visuals, selected: selectedHere }) : [];
      if (selectedHere) before = clonePreviewStage(state);
      const prior = clonePreviewStage(state);
      current.forEach(action => applyPreviewAction(state, action));
      const plan = linePlaybackPlan(prior, current, project);
      if (plan.dialogueDeferred && plan.storyExitAt === undefined && !line.silent) context.incomplete = true;
      const boundary = linePreviewBoundary(plan, !!line.silent && !selectedHere);
      const story = !selectedHere && route?.cueExits?.get(nodeIndex) === line.id ? linePreviewExit(plan) : undefined;
      // Standalone performances finish before the next line. Dialogue advances
      // only explicit waits because player reading time is unknown.
      const duration = story?.routeAt ?? boundary;
      const sampled = sampleLinePlayback(prior, plan, duration).state;
      state.actorBlends = sampled.actorBlends; state.actorGhosts = sampled.actorGhosts; state.pendingActorExits = sampled.pendingActorExits;
      state.actors = sampled.actors; state.motions = sampled.motions; state.settledShows = sampled.settledShows; state.visuals = sampled.visuals;
      if (sampled.motionCues?.length) state.motionCues = sampled.motionCues; else delete state.motionCues;
      if (sampled.motionSerial !== undefined) state.motionSerial = sampled.motionSerial;
      if (sampled.lineActorAppearance === undefined) delete state.lineActorAppearance;
      else state.lineActorAppearance = sampled.lineActorAppearance;
      state.audio = sampled.audio;
      if (sampled.chapter) state.chapter = sampled.chapter;
      else delete state.chapter;
      if (sampled.backgroundId === undefined) delete state.backgroundId;
      else state.backgroundId = sampled.backgroundId;
      if (sampled.musicId === undefined) delete state.musicId;
      else state.musicId = sampled.musicId;
      state.musicLoop = sampled.musicLoop;
      if (sampled.interfaceVisible === undefined) delete state.interfaceVisible;
      else state.interfaceVisible = sampled.interfaceVisible;
      state.camera = sampled.camera; state.cameraMotion = sampled.cameraMotion; state.transitionMotion = sampled.transitionMotion;
      const spoken = !line.silent && (!story || story.dialogueVisible);
      if (spoken) { state.dialogue = line; state.dialogueNodeId = node.id; }
      if (selectedHere) {
        context.storyObjects?.prepareSample(context, Math.max(plan.until, plan.dialogueAt, line.silent ? 0 : plan.chapterUntil ?? 0) / 1000);
        if (spoken) updatePreviewGameData(project, context, node.id, line);
        selectedLine = line; actions = current;
        return { before, after: state, actions, line: selectedLine, context, routeNote, routeDecisions };
      }
      context.storyObjects?.finishLine(context, !!line.silent, duration / 1000, true);
      if (spoken) updatePreviewGameData(project, context, node.id, line);
      if (line.silent) finishPreviewPerformance(state, current);
      else { finishPreviewLine(state); for (const [id, actor] of context.actors) if (actor.lifetime === 'line' && !actor.actorTransitions) context.actors.delete(id); }
      if (!context.storyObjects && plan.steps.some(step => step.action.kind === 'storyCue')) context.variables = sampleLineStoryCues(project, plan.steps, duration, context.variables).variables;
      if (story) { delete state.dialogue; delete state.dialogueNodeId; break; }
    }
  }
  return { before, after: state, actions, line: selectedLine, context, routeNote, routeDecisions };
}
export interface PreviewStep { at: number; duration: number; action: StageAction; before: PreviewStage; after: PreviewStage; actorTransition?: ActorTransitionRule; actorUnchanged?: boolean; namedMotion?: ResolvedActorMotion; lineCue?: { sheetId: string; cueId: string } }
export interface LinePerformanceRange {
  id: string;
  action: Extract<StageAction, { kind: 'linePerformance' }>;
  start?: number;
  end?: number;
  textAt?: number;
  voiceAt?: number;
  waitForEnd: boolean;
}
export interface LinePlaybackPlan { steps: PreviewStep[]; dialogueAt: number; dialogueDeferred?: boolean; voiceAt?: number; voiceDeferred?: boolean; storyExitAt?: number; until: number; actionsEnd?: number; performances?: LinePerformanceRange[] }
export interface LinePlaybackPlan { motionCues?: PendingMotionCue[]; chapterUntil?: number }
export function linePreviewBoundary(plan: LinePlaybackPlan, silent: boolean) {
  return Math.max(plan.dialogueAt, plan.actionsEnd ?? 0, silent ? plan.until : 0);
}
export function linePreviewExit(plan: LinePlaybackPlan) {
  if (plan.storyExitAt === undefined) return;
  let dialogueVisible = !plan.dialogueDeferred && plan.dialogueAt < plan.storyExitAt;
  for (const { action } of plan.steps) {
    if (!plan.dialogueDeferred && (action.kind === 'lineText' || action.kind === 'startDialogue')) dialogueVisible = true;
    if (action.kind === 'storyCue' && action.command.operation === 'route') return { targetId: action.command.targetId, routeAt: plan.storyExitAt, dialogueVisible };
  }
}
function castLeadIn(actions: readonly StageAction[]) {
  for (const [index, action] of actions.entries()) {
    if (['sound', 'music', 'stopMusic', 'musicVolume', 'unlock'].includes(action.kind) || action.kind === 'audioClip' && !action.wait) continue;
    return action.kind === 'show' || action.kind === 'hide' ? index : 0;
  }
  return 0;
}

const preparedVisualSteps = new WeakMap<PreviewStep, ReturnType<typeof previewVisualAction>>();
/** All timings are milliseconds. Nonblocking motion overlaps the following actions/dialogue. */
export function linePlaybackPlan(before: PreviewStage, actions: StageAction[], project?: Project): LinePlaybackPlan {
  const steps: PreviewStep[] = [];
  const motionCues = (before.motionCues ?? []).map(cue => ({ ...cue })), pending = [...motionCues];
  let motionSerial = before.motionSerial ?? 0;
  const linePerformances: LinePerformanceRange[] = [];
  const state = clonePreviewStage(before);
  let at = 0, until = 0, actorWaitUntil = 0, dialogueAt: number | undefined, defaultVoiceAt: number | undefined;
  let chapterUntil = before.chapter ? before.chapter.action.duration * 1000 - before.chapter.elapsed * 1000 : 0;
  const ownsChannel = (kind: 'lineText' | 'lineVoice') => actions.some(action => action.kind === 'linePerformance' && action.cues.some(cue => cue.action.kind === kind || (previewLineCueExpansion(cue)?.actions ?? (project ? expandStageAction(project, cue.action) : [])).some(entry => entry.kind === kind)));
  const timedText = ownsChannel('lineText'), timedVoice = ownsChannel('lineVoice');
  for (const item of before.visuals.values()) if (item.blend) until = Math.max(until, (item.blend.rule.duration - item.blend.elapsed) * 1000);
  const visualEnds = new Map([...before.visuals].filter(([, item]) => !item.object.persistent).map(([id, item]) => [id, Math.max(0, (actionTiming(item.object).duration - item.elapsed) * 1000)]));
  const finishVisual = (id: string, timestamp = at) => {
    const end = visualEnds.get(id);
    if (end !== undefined) until = Math.max(until, Math.min(timestamp, end));
    visualEnds.delete(id);
  };
  const drainMotionCues = (deadline: number) => {
    while (pending.length && pending[0].at <= deadline) {
      const cue = pending.shift()!;
      if (cue.cancelledAt === undefined) addStep(cue.action, undefined, undefined, cue.at, undefined, true);
    }
  };
  const addStep = (action: StageAction, durationOverride?: number, automaticExit?: ResolvedActorMotion, scheduledAt?: number, lineCue?: { sheetId: string; cueId: string }, composing = false) => {
    const stepAt = scheduledAt ?? at;
    if (!composing) drainMotionCues(stepAt);
    if ((action.kind === 'startDialogue' && !timedText || action.kind === 'lineText') && dialogueAt === undefined) dialogueAt = stepAt;
    if (action.kind === 'startDialogue' && !timedVoice && defaultVoiceAt === undefined) defaultVoiceAt = stepAt;
    const prior = sampleLinePlayback(before, { steps, dialogueAt: stepAt, until: stepAt, performances: [] }, stepAt).state;
    if (action.kind === 'show' && previewFocusDuration(action) !== undefined) {
      const keep = actorKey(action);
      for (const [id, actor] of prior.actors) {
        if (id === keep || actor.lifetime === 'persistent') continue;
        const exit = actor.actorTransitions?.exit;
        addStep({ kind: 'hide', ...actorReference(actor), transition: exit?.mode ?? 'none', duration: exit?.duration ?? 0,
          actorMotion: actor.actorExitMotion, wait: action.wait !== false }, undefined, actor.exitMotion, stepAt, lineCue, true);
      }
    }
    if (prior.chapter) state.chapter = prior.chapter;
    else delete state.chapter;
    const previousActor = action.kind === 'show' || action.kind === 'hide' || action.kind === 'playActorMotion' ? prior.actors.get(actorKey(action)) : undefined;
    const previous = action.kind === 'playActorMotion' && previousActor?.characterId !== action.characterId ? undefined : previousActor;
    const retained = action.kind === 'show' && previous?.characterId === action.characterId;
    let requestedMotion = previewActorMotions(action)?.motion;
    if (!requestedMotion && project && (action.kind === 'playActorMotion' || action.kind === 'show' || action.kind === 'hide')) {
      try { requestedMotion = resolvePreviewActorMotions(project, action).motion; } catch { requestedMotion = undefined; }
    }
    const namedMotion = action.kind === 'show' && (!retained || requestedMotion?.replay) || action.kind === 'playActorMotion' ? requestedMotion : action.kind === 'hide' ? automaticExit ?? requestedMotion : undefined;
    const modern = action.kind !== 'playActorMotion' && (!!namedMotion || (action.kind === 'show' ? !!action.actorTransitions : action.kind === 'hide' && !!previous?.actorTransitions));
    const previousMotion = action.kind === 'show' ? prior.motions.get(actorKey(action)) ?? prior.settledShows.get(actorKey(action)) : undefined;
    const oldPose = previousMotion?.namedMotion && !previousMotion.sourceShow?.moveOffsets && !previousMotion.sourceShow?.afterOffsets ? { ...previousMotion.initial, rotation: previousMotion.sourceShow?.rotation ?? previousMotion.initial.rotation } : previous;
    const unchanged = action.kind === 'show' && modern && !namedMotion?.replay && !!oldPose && sameActorPose(oldPose, action);
    const rule = modern ? action.kind === 'show' ? unchanged ? { mode: 'none' as const, duration: 0 } : (action.actorTransitions?.[retained ? 'expression' : 'enter'] ?? actorTransitionDefaults(action.transition, action.duration).enter) : action.kind === 'hide' ? { mode: action.transition, duration: action.duration ?? (action.transition === 'fade' ? 1 : .5) } : undefined : undefined;
    const visual = action.kind === 'visual' || action.kind === 'hideVisual' ? previewVisualAction(prior.visuals.get(action.instanceId), action) : undefined;
    const timing = actionTiming(action), duration = durationOverride ?? (namedMotion ? previous || action.kind === 'show' ? combinedActorMotionDuration(namedMotion, rule ? actorTransitionSeconds(rule) : 0) : 0 : rule ? actorTransitionSeconds(rule) : action.kind === 'hideVisual' ? visual!.seconds : timing.duration) * 1000, wait = action.kind === 'hideVisual' ? action.wait !== false : timing.wait;
    applyPreviewAction(state, action);
    if (action.kind === 'show' || action.kind === 'hide') state.pendingActorExits?.delete(actorKey(action));
    const step = { at: stepAt, duration, action, before: prior, after: clonePreviewStage(state), actorTransition: rule, actorUnchanged: unchanged, namedMotion, ...(lineCue ? { lineCue } : {}) };
    if (visual) preparedVisualSteps.set(step, visual);
    steps.push(step);
    if (!unchanged && (action.kind === 'show' || action.kind === 'hide' || action.kind === 'playActorMotion' || action.kind === 'animate' || action.kind === 'background')) {
      for (const cue of pending) if (cue.cancelledAt === undefined && (action.kind === 'background' ? prior.actors.get(cue.owner)?.lifetime !== 'persistent' : cue.owner === actorKey(action))) cue.cancelledAt = stepAt;
    }
    if (namedMotion?.stageCues?.length && !unchanged && (previous || action.kind === 'show')) {
      const offset = namedMotion.blend === 'after' && rule ? actorTransitionSeconds(rule) * 1000 : 0;
      const run = ++motionSerial, identities = new Map<string, string>(), owner = actorKey(action as Extract<StageAction, { kind: 'show' | 'hide' | 'playActorMotion' }>);
      for (const row of namedMotion.stageCues) {
        const item = { at: stepAt + offset + row.at * 1000, registeredAt: stepAt, action: localActorMotionMedia(row.action, run, identities), run, owner };
        motionCues.push(item); pending.push(item);
      }
      pending.sort((left, right) => left.at - right.at);
    }
    if (composing) until = Math.max(until, stepAt + duration);
    if (action.kind === 'background') for (const id of visualEnds.keys()) finishVisual(id, stepAt);
    if (action.kind === 'chapter') {
      chapterUntil = wait ? 0 : stepAt + duration;
      until = Math.max(until, wait ? stepAt + duration : stepAt);
    } else if (action.kind === 'visual') {
      finishVisual(action.instanceId, stepAt);
      if (!action.persistent) visualEnds.set(action.instanceId, stepAt + duration);
      until = Math.max(until, stepAt + visual!.seconds * 1000);
    } else if (action.kind === 'hideVisual') { finishVisual(action.instanceId, stepAt);
      until = Math.max(until, stepAt + duration);
    } else if (!modern && action.kind !== 'camera' && action.kind !== 'animate' && action.kind !== 'playActorMotion') until = Math.max(until, stepAt + duration + (action.kind === 'show' ? afterOffsetDuration(action.afterOffsets) * 1000 : 0));
    if (wait && modern && !lineCue) actorWaitUntil = Math.max(actorWaitUntil, stepAt + duration);
    return { modern, duration, wait, visual };
  };
  const retirePendingActors = () => {
    for (const id of [...(state.pendingActorExits ?? [])]) {
      const actor = state.actors.get(id), rule = actor?.actorTransitions?.exit;
      if (actor && rule) addStep({ kind: 'hide', ...actorReference(actor), transition: rule.mode, duration: rule.duration, wait: actor.wait !== false }, undefined, actor.exitMotion);
    }
  };
  const flushActors = () => {
    // Consume only this contiguous display batch. Looking ahead through a pause
    // or other stage action would keep actors that the game has already retired.
    retirePendingActors();
    at = Math.max(at, actorWaitUntil);
  };
  const hasLinePerformance = actions.some(action => action.kind === 'linePerformance');
  const leadIn = hasLinePerformance ? 0 : castLeadIn(actions);
  let routeAt: number | undefined, unknownAt: number | undefined;
  if (hasLinePerformance) {
    type Scheduled = { action: StageAction; at: number; order: number; lineCue?: { sheetId: string; cueId: string }; unknownAfter?: boolean };
    const scheduled: Scheduled[] = [];
    let cursor = 0, order = 0;
    const rangeOrders = new Map<LinePerformanceRange, number>();
    for (const action of actions) {
      const recorded = previewLineActionTiming(action);
      if (action.kind === 'linePerformance') {
        if (previewLineSheetDeferred(action)) {
          linePerformances.push({ id: action.id, action, waitForEnd: action.waitForEnd });
          continue;
        }
        const start = cursor;
        const range: LinePerformanceRange = { id: action.id, action, start, end: start, waitForEnd: action.waitForEnd };
        linePerformances.push(range);
        rangeOrders.set(range, recorded?.order ?? order++);
        for (const cue of orderedLineCues(action)) {
          const prepared = previewLineCueExpansion(cue);
          const expanded = prepared?.actions ?? (project ? expandStageAction(project, cue.action) : [cue.action]);
          const group = prepared?.timing ?? lineCueGroup(project, cue, action.waitForEnd, expanded);
          if (prepared?.timing) until = Math.max(until, start + group.cursor * 1000);
          range.end = Math.max(range.end ?? start, start + group.end * 1000);
          cursor = Math.max(cursor, start + group.hold * 1000);
          const lineCue = { sheetId: action.id, cueId: cue.id };
          for (const [index, step] of group.steps.entries()) {
            const at = start + step.at * 1000;
            if (step.action.kind === 'lineText') range.textAt ??= at;
            if (step.action.kind === 'lineVoice') range.voiceAt ??= at;
            scheduled.push({ action: step.action, at, order: prepared?.timing?.steps[index].order ?? order++, lineCue });
          }
          if (prepared?.unknown) scheduled.push({ action: cue.action, at: start + group.cursor * 1000, order: prepared.timing?.unknownOrder ?? order++, lineCue, unknownAfter: true });
        }
        continue;
      }
      scheduled.push({ action, at: cursor, order: recorded?.order ?? order++ });
      const timing = actionTiming(action);
      cursor += (recorded?.wait ?? (timing.wait ? previewFocusDuration(action) ?? timing.duration : 0)) * 1000;
    }
    if (previewSequenceInterrupted(actions)) scheduled.push({ action: { kind: 'pause', seconds: 0 }, at: cursor, order: Number.MAX_SAFE_INTEGER, unknownAfter: true });
    scheduled.sort((left, right) => Math.abs(left.at - right.at) < 1e-9 ? left.order - right.order : left.at - right.at);
    const timedLeadIn = castLeadIn(scheduled.filter(item => item.at === 0).map(item => item.action));
    for (const [index, item] of scheduled.entries()) {
      if (item.unknownAfter) {
        unknownAt = item.at;
        for (const [range, registration] of rangeOrders) {
          if (range.start !== undefined && (range.start > item.at || range.start === item.at && registration > item.order)) delete range.start;
          if (range.end !== undefined && range.end >= item.at) delete range.end;
          if (range.textAt !== undefined && range.textAt >= item.at && !steps.some(step => step.action.kind === 'lineText' && step.lineCue?.sheetId === range.id)) delete range.textAt;
          if (range.voiceAt !== undefined && range.voiceAt >= item.at && !steps.some(step => step.action.kind === 'lineVoice' && step.lineCue?.sheetId === range.id)) delete range.voiceAt;
        }
        cursor = Math.min(cursor, item.at);
        break;
      }
      // Cues are absolute offsets from their sheet's start. Do not move the
      // sequential cursor to a future non-blocking cue: doing so delayed the
      // ordinary dialogue marker and made an unedited channel affect timing.
      const flushScheduledActors = () => {
        for (const id of [...(state.pendingActorExits ?? [])]) {
          const actor = state.actors.get(id), rule = actor?.actorTransitions?.exit;
          if (actor && rule) addStep({ kind: 'hide', ...actorReference(actor), transition: rule.mode, duration: rule.duration, wait: actor.wait !== false }, undefined, actor.exitMotion, item.at);
        }
      };
      if (index >= timedLeadIn && !['show', 'hide', 'background', 'blueprint', 'effect', 'characterFeature'].includes(item.action.kind)) flushScheduledActors();
      const { modern, duration, wait, visual } = addStep(item.action, undefined, undefined, item.at, item.lineCue);
      if (item.action.kind === 'storyCue' && item.action.command.operation === 'route') {
        routeAt = item.at;
        for (const [range, order] of rangeOrders) if (range.start === routeAt && order > item.order) { delete range.start; delete range.end; }
        break;
      }
      if (!item.lineCue && item.action.kind === 'background') actorWaitUntil = item.at;
      if (!item.lineCue && wait && modern) actorWaitUntil = Math.max(actorWaitUntil, item.at + duration);
      if (!wait && item.action.kind === 'visual' && item.action.transitionWait) until = Math.max(until, item.at + visual!.seconds * 1000);
    }
    // `cursor` is the only source for the end of the sequential action list;
    // future sheet cues contribute steps/`until`, never `actionsEnd`.
    at = cursor;
  } else for (const [index, action] of actions.entries()) {
    if (action.kind === 'linePerformance') continue;
    const timelineActions = previewTimelineWaitActions(action);
    let timelineEnd: number | undefined;
    if (timelineActions) {
      const members = new Set(timelineActions);
      timelineEnd = at;
      for (const step of steps) if (members.has(step.action) && step.action.kind !== 'pause') {
        const motion = step.namedMotion ?? previewActorMotions(step.action)?.motion;
        const seconds = (step.actorUnchanged ? 0 : motion ? step.duration / 1000 : actionTiming(step.action).duration) + (step.action.kind === 'show' && !step.actorUnchanged ? afterOffsetDuration(step.action.afterOffsets) : 0);
        timelineEnd = Math.max(timelineEnd, step.at + Math.max(seconds, previewFocusDuration(step.action) ?? 0) * 1000);
      }
    }
    // Match compiler.stage: nested performances expand into their own actions;
    // showing/hiding an actor consumes only that actor's pending departure.
    if (index >= leadIn && !['show', 'hide', 'background', 'blueprint', 'effect', 'characterFeature'].includes(action.kind)) flushActors();
    // A timeline join uses the clips' original deadlines, so an actor flush
    // contributes elapsed time instead of postponing the entire tail again.
    const { modern, duration, wait, visual } = addStep(action, timelineEnd === undefined ? undefined : Math.max(0, timelineEnd - at));
    if (action.kind === 'background') actorWaitUntil = at;
    if (wait && previewFocusDuration(action) !== undefined) at = Math.max(at + duration, actorWaitUntil);
    else if (wait && !modern) {
      if (action.kind === 'show' && action.transition === 'move' && duration > 0) flushActors();
      else if ((action.kind === 'show' || action.kind === 'hide') && duration > 0) {
        // Legacy blocking stage transitions start departures alongside their
        // own animation. The next flush waits only the remaining actor time.
        retirePendingActors();
      }
      at += duration;
    } else if (!wait && action.kind === 'visual' && action.transitionWait) at += visual!.seconds * 1000;
  }
  flushActors();
  drainMotionCues(Math.min(routeAt ?? Infinity, unknownAt ?? Infinity));
  until = Math.max(until, at, ...visualEnds.values());
  for (let index = 0; index < steps.length; index++) {
    const step = steps[index], action = step.action;
    if (step.actorTransition && (action.kind === 'show' || action.kind === 'hide')) {
      let end = step.at + step.duration + (action.kind === 'show' ? afterOffsetDuration(action.afterOffsets) * 1000 : 0);
      for (let next = index + 1; next < steps.length; next++) {
        const replacement = steps[next], candidate = replacement.action;
        if (replacement.at >= end) break;
        const replacesActor = !replacement.actorUnchanged && (candidate.kind === 'show' || candidate.kind === 'hide' || (candidate.kind === 'animate' || candidate.kind === 'playActorMotion') && replacement.before.actors.has(actorKey(candidate))) && actorKey(candidate) === actorKey(action);
        const clearsActor = candidate.kind === 'background' && step.after.actors.get(actorKey(action))?.lifetime !== 'persistent';
        if (replacesActor || clearsActor) { end = replacement.at; break; }
      }
      until = Math.max(until, end);
      continue;
    }
    if (action.kind !== 'camera' && action.kind !== 'animate' && action.kind !== 'playActorMotion') continue;
    let end = step.at + step.duration;
    for (let next = index + 1; next < steps.length; next++) {
      const replacement = steps[next];
      if (replacement.at >= end) break;
      const candidate = replacement.action;
      const replaces = action.kind === 'camera' ? candidate.kind === 'camera' :
        (candidate.kind === 'show' || candidate.kind === 'hide' || candidate.kind === 'animate' || candidate.kind === 'playActorMotion') && actorKey(candidate) === actorKey(action) ||
        candidate.kind === 'background' && step.before.actors.get(actorKey(action))?.lifetime !== 'persistent';
      if (replaces) { end = replacement.at; break; }
    }
    until = Math.max(until, end);
  }
  if (before.cameraMotion) {
    const remaining = Math.max(0, cameraAnimationDuration(before.cameraMotion.action) - before.cameraMotion.elapsed) * 1000;
    until = Math.max(until, Math.min(remaining, steps.find(step => step.action.kind === 'camera')?.at ?? remaining));
  }
  for (const [id, motion] of before.motions) {
    const duration = actorAnimationDuration(motion.action) + (motion.sourceShow ? afterOffsetDuration(motion.sourceShow.afterOffsets) : 0);
    let end = Math.max(0, duration - (motion.action.repeat && duration > 0 ? motion.elapsed % duration : motion.elapsed)) * 1000;
    for (const step of steps) {
      const action = step.action;
      if ((!motion.namedMotion || !step.actorUnchanged) && (action.kind === 'show' || action.kind === 'hide' || action.kind === 'animate' || action.kind === 'playActorMotion') && actorKey(action) === id || action.kind === 'background' && before.actors.get(id)?.lifetime !== 'persistent') { end = Math.min(end, step.at); break; }
    }
    until = Math.max(until, end);
  }
  if (before.transitionMotion) {
    const remaining = Math.max(0, before.transitionMotion.duration - before.transitionMotion.elapsed) * 1000;
    const next = steps.find(step => 'transition' in step.action && !['none', 'move'].includes(step.action.transition));
    until = Math.max(until, Math.min(remaining, next?.at ?? remaining));
  }
  for (const [id, blend] of before.actorBlends ?? []) {
    const remaining = Math.max(0, (blend.departureMotion ? combinedActorMotionDuration(blend.departureMotion, actorTransitionSeconds(blend.rule)) : actorTransitionSeconds(blend.rule)) - blend.elapsed) * 1000;
    const replacement = steps.find(step => !step.actorUnchanged && ((step.action.kind === 'show' || step.action.kind === 'hide' || step.action.kind === 'animate' && step.before.actors.has(id)) && actorKey(step.action) === id || step.action.kind === 'background' && blend.current?.lifetime !== 'persistent'));
    until = Math.max(until, Math.min(remaining, replacement?.at ?? remaining));
  }
  if (unknownAt !== undefined) {
    until = Math.min(until, unknownAt);
    chapterUntil = Math.min(chapterUntil, unknownAt);
    at = Math.min(at, unknownAt);
  }
  if (routeAt !== undefined) {
    until = Math.min(until, routeAt);
    chapterUntil = Math.min(chapterUntil, routeAt);
    at = Math.min(at, routeAt);
    for (const range of linePerformances) {
      if (range.start !== undefined && range.start > routeAt) { delete range.start; delete range.end; }
      if (range.end !== undefined) range.end = Math.min(range.end, routeAt);
      if (range.textAt !== undefined && !steps.some(step => step.lineCue?.sheetId === range.id && step.action.kind === 'lineText')) delete range.textAt;
      if (range.voiceAt !== undefined && !steps.some(step => step.lineCue?.sheetId === range.id && step.action.kind === 'lineVoice')) delete range.voiceAt;
    }
  }
  const interrupted = unknownAt !== undefined && unknownAt <= at;
  const voiceAt = timedVoice ? steps.find(step => step.action.kind === 'lineVoice')?.at : linePerformances.length ? defaultVoiceAt ?? (interrupted ? undefined : at) : undefined;
  return { steps, dialogueAt: dialogueAt ?? at, ...(dialogueAt === undefined && (timedText || interrupted) ? { dialogueDeferred: true } : {}), ...(voiceAt === undefined ? (timedVoice || interrupted ? { voiceDeferred: true } : {}) : { voiceAt }), ...(routeAt === undefined ? {} : { storyExitAt: routeAt }), until, ...(chapterUntil > 0 ? { chapterUntil } : {}), actionsEnd: at, performances: linePerformances, ...(motionCues.length ? { motionCues } : {}) };
}

function sampleShowOffsets(pose: PreviewActor, source: Extract<StageAction, { kind: 'show' }>, elapsed: number, duration: number, namedMotion?: ResolvedActorMotion, rule?: ActorTransitionRule) {
  const progress = duration > 0 ? Math.min(1, elapsed / duration) : 1;
  const local = applyMoveOffsets(pose, source, progress);
  return applyAfterOffsets(namedMotion ? sampleBlendedActorMotion(local, namedMotion, elapsed, rule ?? { mode: 'none', duration: 0 }) : local, source, elapsed - duration);
}

/** Sound events use the same millisecond clock as stage actions. */
export function linePlaybackAudio(before:PreviewStage,plan:LinePlaybackPlan):PreviewAudioEvent[] {
 const events:PreviewAudioEvent[]=[...(before.audio??(before.musicId?[{id:before.musicId,channel:'music' as const,at:0,loop:before.musicLoop}]:[]))];
 for(const step of plan.steps) {
  const action=step.action;
  if(action.kind==='music')events.push({id:action.assetId,channel:'music',at:step.at,loop:action.loop,fade:step.duration,...(action.track !== undefined ? { musicTrack: action.track } : {})});
  if (action.kind === 'chapter' && action.soundId && (action.wait !== false || action.duration > 0)) events.push({ id: action.soundId, channel: 'sound', at: step.at });
  if(action.kind==='audioClip'){let key='clip:'+action.instanceId;while(events.some(e=>e.key===key))key+=':next';events.push({id:action.assetId,key,channel:action.bus,at:step.at,duration:step.duration,offset:action.offset*1000,volume:action.volume,fade:Math.min(action.fadeIn*1000,step.duration),fadeOut:Math.min(action.fadeOut*1000,step.duration)});}
  if(action.kind==='sound')events.push({id:action.assetId,channel:'sound',at:step.at});
  if(action.kind==='stopMusic')events.push({channel:'music',at:step.at,fade:step.duration,...(action.track !== undefined ? { musicTrack: action.track } : {})});
  if(action.kind==='musicVolume')events.push({channel:'music',at:step.at,fade:step.duration,musicTrack:action.track,volumeChange:{to:action.volume}});
 }
 return events.sort((a,b)=>a.at-b.at);
}

interface LinePlaybackSample { state: PreviewStage; chapter?: PreviewChapter; transition?: { before: PreviewStage; progress: number; type: string }; shake: { x: number; y: number }; visuals: PreviewVisual[] }

/** Sample an actual time, including overlapping motion, chapter masks and carried audio. */
export function sampleLinePlayback(before: PreviewStage, plan: LinePlaybackPlan, milliseconds: number): LinePlaybackSample {
  return samplePlayback(before, plan, milliseconds, true);
}

export function sampleLinePlaybackFrame(before: PreviewStage, plan: LinePlaybackPlan, milliseconds: number): LinePlaybackSample {
  return samplePlayback(before, plan, milliseconds, false);
}

function actorBlend(step: PreviewStep, id: string, rule: ActorTransitionRule, elapsed: number): PreviewActorBlend {
  const previous = step.before.actors.get(id);
  const current = step.action.kind === 'show' ? step.after.actors.get(id) : undefined;
  const blend: PreviewActorBlend = { previous, current, rule, elapsed };
  if (step.namedMotion) blend.departureMotion = step.namedMotion;
  if (rule.mode !== 'dissolve' || !previous || !current || previous.characterId !== current.characterId || current.moveOffsets || current.afterOffsets) return blend;
  const interrupted = step.before.actorBlends?.get(id);
  if (interrupted?.rule.mode !== 'dissolve' || !interrupted.previous || !interrupted.current || interrupted.rule.duration <= 0) return blend;
  const older = interrupted.previous;
  const opacity = older.opacity * (1 - interrupted.elapsed / interrupted.rule.duration);
  if (sameActorPose(older, current)) blend.initialOpacity = opacity;
  else blend.previous = { ...(opacity > previous.opacity ? older : previous), opacity: Math.min(1, opacity + previous.opacity) };
  return blend;
}

function samplePlayback(before: PreviewStage, plan: LinePlaybackPlan, milliseconds: number, carryAudio: boolean): LinePlaybackSample {
  const state = clonePreviewStage(before);
  if (plan.motionCues?.length) {
    const registered = plan.motionCues.filter(cue => cue.registeredAt <= milliseconds);
    state.motionSerial = Math.max(state.motionSerial ?? 0, ...registered.map(cue => cue.run));
    const remaining = registered.filter(cue => (cue.cancelledAt === undefined || cue.cancelledAt > milliseconds) && cue.at > milliseconds).map(cue => ({ ...cue, at: cue.at - milliseconds, registeredAt: 0, cancelledAt: undefined }));
    if (remaining.length) state.motionCues = remaining.sort((left, right) => left.at - right.at); else delete state.motionCues;
  }
  let chapter = before.chapter && chapterAt(before.chapter.action, before.chapter.elapsed * 1000 + Math.max(0, milliseconds));
  let transition: { before: PreviewStage; progress: number; type: string } | undefined;
  let shake = { x: 0, y: 0 };
  if (state.transitionMotion) {
    const motion = state.transitionMotion, elapsed = motion.elapsed + Math.max(0, milliseconds) / 1000;
    if (elapsed < motion.duration) {
      state.transitionMotion = { ...motion, elapsed };
      transition = { before: samplePlayback(motion.before, { steps: [], dialogueAt: 0, until: 0, performances: [] }, elapsed * 1000, carryAudio).state, progress: elapsed / motion.duration, type: motion.type };
    } else delete state.transitionMotion;
  }
  if (state.cameraMotion) {
    const motion = state.cameraMotion, elapsed = motion.elapsed + Math.max(0, milliseconds) / 1000;
    state.camera = sampleCamera(motion.initial, motion.action, elapsed);
    state.cameraMotion = elapsed < cameraAnimationDuration(motion.action) ? { ...motion, elapsed } : undefined;
  }
  for (const [id, motion] of state.settledShows) state.settledShows.set(id, { ...motion, elapsed: motion.elapsed + Math.max(0, milliseconds) / 1000 });
  for (const [id, motion] of state.motions) {
    const elapsed = motion.elapsed + Math.max(0, milliseconds) / 1000;
    if (state.actors.has(id)) {
      const actor = state.actors.get(id)!;
      const pose = sampleActorAnimation(motion.action, elapsed, motion.namedMotion ? { ...motion.initial, exitMotion: actor.exitMotion, actorTransitions: actor.actorTransitions, wait: actor.wait, lifetime: actor.lifetime } : motion.initial);
      const duration = actorAnimationDuration(motion.action);
      state.actors.set(id, motion.sourceShow ? sampleShowOffsets(pose, motion.sourceShow, elapsed, duration, motion.namedMotion, motion.rule) : motion.namedMotion ? sampleActorMotion(motion.initial, motion.namedMotion, duration ? Math.min(1, elapsed / duration) : 1) : pose);
    }
    if (!motion.action.repeat && elapsed >= actorAnimationDuration(motion.action) + (motion.sourceShow ? afterOffsetDuration(motion.sourceShow.afterOffsets) : 0)) { state.motions.delete(id); if (motion.sourceShow) state.settledShows.set(id, {...motion,elapsed}); }
    else state.motions.set(id, { ...motion, elapsed });
  }
  for (const [id, blend] of state.actorBlends ?? []) state.actorBlends!.set(id, { ...blend, elapsed: blend.elapsed + Math.max(0, milliseconds) / 1000 });
  const visuals = state.visuals;
  for (const [id, item] of visuals) {
    const next = advancePreviewVisual(item, Math.max(0, milliseconds) / 1000);
    if (next) visuals.set(id, next); else visuals.delete(id);
  }
  for (const step of plan.steps) {
    if (step.at > milliseconds) break;
    const { action, duration } = step, elapsed = Math.max(0, milliseconds - step.at);
    if (action.kind === 'visual' || action.kind === 'hideVisual') {
      if (action.kind === 'hideVisual') applyPreviewAction(state, action);
      const created = (preparedVisualSteps.get(step) ?? previewVisualAction(step.before.visuals.get(action.instanceId), action)).item;
      const next = created && advancePreviewVisual(created, elapsed / 1000);
      if (next) visuals.set(action.instanceId, next); else visuals.delete(action.instanceId);
      continue;
    }
    const progress = duration > 0 ? Math.min(1, elapsed / duration) : 1;
    if (action.kind === 'show' && step.actorUnchanged && (state.motions.get(actorKey(action))?.namedMotion || state.settledShows.get(actorKey(action))?.namedMotion)) {
      noteLineExpression(state, action);
      const id = actorKey(action), actor = state.actors.get(id);
      if (actor) state.actors.set(id, { ...actor, exitMotion: step.after.actors.get(id)?.exitMotion, actorTransitions: action.actorTransitions, wait: action.wait, lifetime: action.lifetime ?? actor.lifetime });
      state.pendingActorExits?.delete(id);
      continue;
    }
    applyPreviewAction(state, action);
    if (action.kind === 'show' || action.kind === 'hide') state.pendingActorExits?.delete(actorKey(action));
    if (action.kind === 'playActorMotion' && step.namedMotion) {
      const id = actorKey(action), initial = step.before.actors.get(id);
      if (initial?.characterId === action.characterId) {
        state.actors.set(id, sampleActorMotion(initial, step.namedMotion, progress));
        if (elapsed < duration) state.motions.set(id, { action: { kind: 'animate', ...actorReference(initial), repeat: false, wait: false, keyframes: [{ x: initial.x, y: initial.y, scale: initial.scale, rotation: initial.rotation, opacity: initial.opacity, duration: duration / 1000, easing: 'linear' }] }, initial, elapsed: elapsed / 1000, namedMotion: step.namedMotion });
      }
      continue;
    }
    if (step.actorTransition && (action.kind === 'show' || action.kind === 'hide')) {
      const id = actorKey(action);
      if (action.kind === 'show' && (action.moveOffsets || action.afterOffsets || step.namedMotion)) {
        const shown = step.after.actors.get(id)!, existing = step.before.actors.get(id);
        const actor = existing && step.namedMotion?.replay ? { ...shown, x: existing.x, y: existing.y, scale: existing.scale, rotation: action.rotation ?? existing.rotation, opacity: existing.opacity } : shown;
        const motion: ActorAnimation = { kind: 'animate', ...actorReference(actor), wait: false, repeat: false, keyframes: [{ x: actor.x, y: actor.y, scale: actor.scale, rotation: actor.rotation, opacity: actor.opacity, duration: duration / 1000, easing: 'linear' }] };
        state.actors.set(id, sampleShowOffsets(actor, action, elapsed / 1000, duration / 1000, step.namedMotion, step.actorTransition));
        const ongoing = elapsed < duration + afterOffsetDuration(action.afterOffsets) * 1000;
        (ongoing ? state.motions : state.settledShows).set(id, { action: motion, initial: actor, elapsed: elapsed / 1000, sourceShow: action, namedMotion: step.namedMotion, rule: step.actorTransition });
      }
      if (!step.actorUnchanged) {
        if (elapsed < duration && (!step.namedMotion || action.kind === 'hide')) (state.actorBlends ??= new Map()).set(id, actorBlend(step, id, step.actorTransition, elapsed / 1000));
        else state.actorBlends?.delete(id);
      }
      continue;
    }
    if ('transition' in action && action.transition !== 'none' && progress < 1 && !(action.kind === 'show' && action.transition === 'move')) {
      const prior = { ...step.before, transitionMotion: undefined };
      transition = { before: samplePlayback(prior, { steps: [], dialogueAt: 0, until: 0, performances: [] }, elapsed, carryAudio).state, progress, type: action.transition };
      state.transitionMotion = { before: prior, elapsed: elapsed / 1000, duration: duration / 1000, type: action.transition };
    }
    if ('transition' in action && !['none', 'move'].includes(action.transition) && progress === 1) { transition = undefined; delete state.transitionMotion; }
    if (action.kind === 'show') {
      const key = actorKey(action), actor = step.after.actors.get(key)!;
      const previous = step.before.actors.get(key), moving = action.transition === 'move';
      const initial = moving ? { ...actor, x: previous?.x ?? actor.x - .15, y: previous?.y ?? actor.y, scale: previous?.scale ?? actor.scale, rotation: action.rotation === undefined ? actor.rotation : previous?.rotation ?? actor.rotation, opacity: previous?.opacity ?? 0 } : actor;
      const motion: ActorAnimation = { kind: 'animate', ...actorReference(actor), wait: false, repeat: false, keyframes: [{ x: actor.x, y: actor.y, scale: actor.scale, rotation: actor.rotation, opacity: 1, duration: duration / 1000, easing: moving ? 'easeout' : 'linear' }] };
      const pose = sampleActorAnimation(motion, elapsed / 1000, initial);
      state.actors.set(key, applyAfterOffsets(applyMoveOffsets(pose, action, progress), action, (elapsed - duration) / 1000));
      const ongoing = elapsed < duration + afterOffsetDuration(action.afterOffsets) * 1000;
      if (!ongoing) state.motions.delete(key);
      (ongoing ? state.motions : state.settledShows).set(key, { action: motion, initial, elapsed: elapsed / 1000, sourceShow: action });
    }
    if (action.kind === 'camera') {
      state.camera = sampleCamera(step.before.camera, action, elapsed / 1000);
      state.cameraMotion = elapsed < duration ? { action, initial: step.before.camera, elapsed: elapsed / 1000 } : undefined;
    }
    if (action.kind === 'animate') {
      const key = actorKey(action), initial = step.before.actors.get(key);
      if (initial) {
        state.actors.set(key, sampleActorAnimation(action, elapsed / 1000, initial));
        if (action.repeat || elapsed < duration) state.motions.set(key, { action, initial, elapsed: elapsed / 1000 });
        else state.motions.delete(key);
      }
    }
    if (action.kind === 'shake' && progress < 1) {
      const offset = Math.sin(elapsed / 1000 * 16 * Math.PI * 2) * (action.amplitude ?? 20) * (1 - progress);
      shake = action.direction === 'horizontal' ? { x: offset, y: 0 } : { x: 0, y: offset };
    }
    if (action.kind === 'chapter') chapter = chapterAt(action, elapsed, duration);
  }
  if (chapter?.action.wait === false) state.chapter = chapter;
  else delete state.chapter;
  state.actorGhosts = [];
  for (const [id, blend] of state.actorBlends ?? []) {
    if (blend.departureMotion) {
      if (blend.previous && blend.elapsed < combinedActorMotionDuration(blend.departureMotion, actorTransitionSeconds(blend.rule))) state.actorGhosts.push({ ...sampleBlendedActorMotion(blend.previous, blend.departureMotion, blend.elapsed, blend.rule, true), appearanceKey: id, instanceId: 'transition_' + id.replaceAll(':', '_') });
      else state.actorBlends!.delete(id);
      continue;
    }
    const seconds = actorTransitionSeconds(blend.rule), progress = seconds ? Math.min(1, blend.elapsed / seconds) : 1;
    const split = blend.rule.mode === 'fade' && blend.previous && blend.current;
    const blendGroup = blend.rule.mode === 'dissolve' && blend.previous && blend.current && progress < 1 ? id : undefined;
    const incoming = split ? Math.max(0, progress * 2 - 1) : progress + (blend.initialOpacity ?? 0) * (1 - progress);
    const outgoing = split ? Math.max(0, 1 - progress * 2) : 1 - progress;
    if (blend.current && state.actors.has(id)) { const actor = state.motions.has(id) || state.settledShows.has(id) ? state.actors.get(id)! : blend.current; state.actors.set(id, { ...actor, blendGroup, opacity: actor.opacity * incoming, x: actor.x + (blend.rule.mode === 'move' ? (progress - 1) * .15 : 0) }); }
    if (blend.previous && outgoing > 0) state.actorGhosts.push({ ...blend.previous, appearanceKey: id, blendGroup, instanceId: 'transition_' + id.replaceAll(':', '_'), opacity: blend.previous.opacity * outgoing, x: blend.previous.x + (blend.rule.mode === 'move' ? progress * .15 : 0) });
    if (progress >= 1) state.actorBlends!.delete(id);
  }
  if (carryAudio) state.audio = carryPreviewAudio(linePlaybackAudio(before, plan), milliseconds);
  else delete state.audio;
  return { state, chapter, transition, shake, visuals: [...visuals.values()] };
}
