import { actorMotionCompositionSchema, effectiveCharacter, makeId, type ActorMotionDefinition, type LineCueAction, type LinePerformance, type Project } from './model';
import { cloneData } from './project-mutation';
import { lineCueDuration } from './line-performance';
import { actorAnimationDuration, actorCurveProperties, type ActorAnimation } from './actor-animation';
import { retimeVisualObject } from './visual-object';
import { resolveShowAction } from './character-presets';
import { resolveActorTransitions } from './actor-transitions';

export const motionOwnerTrack = 'motion_owner';
export const motionOwnerCue = 'motion_owner_curve';

export function characterMotionSheet(project: Project, characterId: string, motion: ActorMotionDefinition): LinePerformance {
  const ownerTrackId = motion.composition?.ownerTrackId ?? motionOwnerTrack;
  const name = effectiveCharacter(project, characterId)?.name || '当前角色';
  if (!motion.composition) return { kind: 'linePerformance', id: motion.id, name: motion.name, waitForEnd: true,
    tracks: [{ id: ownerTrackId, kind: 'actor', characterId, name }], cues: [{ id: motionOwnerCue, trackId: ownerTrackId, at: 0,
      action: { kind: 'playActorMotion', characterId, motion: { source: 'inline', duration: motion.duration, curves: cloneData(motion.curves), amount: 1 }, wait: false } }] };
  const sheet = cloneData(motion.composition.sheet);
  sheet.id = motion.id; sheet.name = motion.name;
  const owner = sheet.tracks.find(track => track.id === ownerTrackId);
  if (owner) { owner.characterId = characterId; delete owner.instanceId; }
  for (const cue of sheet.cues) if (cue.trackId === ownerTrackId && 'characterId' in cue.action) { cue.action.characterId = characterId; if ('instanceId' in cue.action) delete cue.action.instanceId; }
  if (motion.composition.timingBasis && motion.duration !== motion.composition.timingBasis) {
    const ratio = motion.duration / motion.composition.timingBasis;
    for (const cue of sheet.cues) {
      const source = cue.action as ActorStageCue;
      const action = source.kind === 'show' || source.kind === 'hide' ? normalizedActorCue(project, source, 1) : source.kind === 'playActorMotion' && source.motion.source === 'preset' && source.motion.duration === undefined
        ? { ...source, motion: { ...source.motion, duration: findDefinition(project, source.characterId, source.motion.id).duration } } : source;
      cue.at *= ratio; cue.action = retimeStageCue(action, ratio);
    }
  }
  return sheet;
}

export function updateCharacterMotionSheet(project: Project, characterId: string, motion: ActorMotionDefinition, sheet: LinePerformance): ActorMotionDefinition {
  const ownerTrackId = motion.composition?.ownerTrackId ?? motionOwnerTrack;
  const composition = actorMotionCompositionSchema.parse({ ownerTrackId, sheet });
  const first = sheet.cues.find(cue => cue.trackId === ownerTrackId && cue.at === 0)?.action;
  const inline = first?.kind === 'playActorMotion' && first.motion.source === 'inline' ? first.motion : undefined;
  if (sheet.tracks.length === 1 && sheet.cues.length === 1 && inline) {
    const result = { ...motion, curves: inline.curves, duration: inline.duration, amount: motion.amount * (inline.amount ?? 1) };
    delete result.composition;
    return result;
  }
  const owner = composition.sheet.tracks.find(track => track.id === ownerTrackId)!;
  owner.characterId = characterId;
  const duration = composition.sheet.cues.reduce((end, cue) => Math.max(end, cue.at + lineCueDuration(project, cue.action)), 0);
  return { ...motion, duration: Math.max(motion.duration, duration), curves: inline?.curves ?? {}, composition };
}

export type ActorStageCue = Extract<LineCueAction, { kind: 'show' | 'hide' | 'animate' | 'playActorMotion' | 'visual' | 'hideVisual' | 'sound' | 'audioClip' }>;
export type ActorMotionProgram = { at: number; action: ActorStageCue; owner: boolean }[];

export function localActorMotionMedia(action: ActorStageCue, run: number, identities: Map<string, string>): ActorStageCue {
  if (action.kind !== 'visual' && action.kind !== 'hideVisual' && action.kind !== 'audioClip') return action;
  const key = (action.kind === 'audioClip' ? 'audio:' : 'visual:') + action.instanceId;
  const instanceId = identities.get(key) ?? `vn_motion_${run}_${identities.size}`;
  identities.set(key, instanceId);
  return { ...action, instanceId };
}

type Play = Extract<ActorStageCue, { kind: 'playActorMotion' }>;
export type InlineActorClip = Extract<Play['motion'], { source: 'inline' }>;

function inlineAnimation(action: ActorAnimation): InlineActorClip {
  const duration = actorAnimationDuration(action), curves: ActorMotionDefinition['curves'] = {};
  for (const property of actorCurveProperties) {
    const explicit = action.curves?.[property];
    if (explicit?.length) { curves[property] = explicit.map(frame => ({ ...frame, at: duration ? frame.at / duration : 0, mode: 'fixed' })); continue; }
    let elapsed = 0;
    const frames: NonNullable<typeof curves.x> = [{ at: 0, value: 0, mode: 'add', easing: 'linear' }];
    for (const key of action.keyframes) {
      elapsed += key.duration;
      const at = duration ? elapsed / duration : 0, frame = { at, value: key[property], mode: 'fixed' as const, easing: key.easing };
      if (frames.at(-1)?.at === at) frames[frames.length - 1] = frame; else frames.push(frame);
    }
    curves[property] = frames;
  }
  return { source: 'inline', duration, curves };
}

export function resizeCharacterMotion(motion: ActorMotionDefinition, duration: number): ActorMotionDefinition {
  if (!Number.isFinite(duration) || duration < 0) throw new Error('动画时长必须是有限的非负数。');
  if (!motion.composition || duration === motion.duration) return { ...motion, duration };
  const composition = { ...motion.composition }, basis = composition.timingBasis ?? motion.duration;
  if (basis && basis !== duration) composition.timingBasis = basis;
  else delete composition.timingBasis;
  return { ...motion, duration, composition };
}

function retimeStageCue(action: ActorStageCue, ratio: number): ActorStageCue {
  if (ratio === 1 || action.kind === 'sound' || action.kind === 'audioClip') return action;
  if (action.kind === 'visual') return retimeVisualObject(action, action.duration * ratio);
  if (action.kind === 'playActorMotion') return { ...action, motion: { ...action.motion, ...(action.motion.duration === undefined ? {} : { duration: action.motion.duration * ratio }) } };
  if (action.kind === 'animate') {
    const result = cloneData(action);
    for (const frame of result.keyframes) frame.duration *= ratio;
    for (const frames of Object.values(result.curves ?? {})) for (const frame of frames ?? []) frame.at *= ratio;
    return result;
  }
  if (action.kind === 'hideVisual') return action.exitTransition ? { ...action, exitTransition: { ...action.exitTransition, duration: action.exitTransition.duration * ratio } } : action;
  const result = cloneData(action);
  result.duration = (result.duration ?? (result.transition === 'fade' ? 1 : .5)) * ratio;
  for (const call of [result.actorMotion, result.kind === 'show' && result.actorExitMotion]) if (call && call.duration !== undefined) call.duration *= ratio;
  if (result.kind === 'show') {
    for (const rule of Object.values(result.actorTransitions ?? {})) if (rule) rule.duration *= ratio;
    for (const frames of Object.values(result.afterOffsets ?? {})) for (const frame of frames ?? []) frame.at *= ratio;
  }
  return result;
}

function normalizedActorCue(project: Project, action: ActorStageCue, amount: number): ActorStageCue {
  if (action.kind === 'animate') return { kind: 'playActorMotion', characterId: action.characterId, instanceId: action.instanceId, motion: inlineAnimation(action), wait: false };
  if (action.kind === 'playActorMotion') {
    const clip = action.motion;
    if (clip.source === 'inline') return { ...action, wait: false, motion: { ...clip, amount: (clip.amount ?? 1) * amount } };
    const definition = findDefinition(project, action.characterId, clip.id);
    return { ...action, wait: false, motion: { ...clip, duration: clip.duration ?? definition.duration, amount: (clip.amount ?? definition.amount) * amount } };
  }
  if (action.kind !== 'show' && action.kind !== 'hide') return 'wait' in action ? { ...action, wait: false } : action;
  const character = effectiveCharacter(project, action.characterId);
  const resolve = (phase: 'enter' | 'exit', selection: typeof action.actorMotion) => {
    const call = selection ?? character?.defaultActorMotions?.[phase];
    if (!call) return false as const;
    const definition = findDefinition(project, action.characterId, call.id);
    return { ...call, duration: call.duration ?? definition.duration, amount: (call.amount ?? definition.amount) * amount };
  };
  if (action.kind === 'hide') return { ...action, wait: false, actorMotion: resolve('exit', action.actorMotion) };
  const placed = resolveShowAction(project, { ...action, expressionId: action.expressionId || character?.defaultExpressionId || character?.expressions[0]?.id || '' });
  return { ...placed, wait: false, actorTransitions: resolveActorTransitions(project, placed.characterId, placed, undefined, true), actorMotion: resolve('enter', action.actorMotion), actorExitMotion: resolve('exit', action.actorExitMotion) };
}

export function characterMotionPreviewSheet(project: Project, motion: ActorMotionDefinition, sheet: LinePerformance): LinePerformance {
  return { ...sheet, cues: sheet.cues.map(cue => ({ ...cue, action: normalizedActorCue(project, cue.action as ActorStageCue, motion.amount) })) };
}

function findDefinition(project: Project, characterId: string, motionId: string) {
  const character = effectiveCharacter(project, characterId), definition = character?.actorMotions?.find(item => item.id === motionId);
  if (!definition) throw new Error(`角色“${character?.name ?? characterId}”的动画不存在：${motionId}。`);
  return definition;
}

export function characterMotionProgram(project: Project, characterId: string, definition: ActorMotionDefinition, call: { duration?: number; amount?: number } = {}, instanceId?: string): ActorMotionProgram {
  const rows: ActorMotionProgram = [];
  let scope = 0;
  const visit = (ownerId: string, ownerInstance: string | undefined, item: ActorMotionDefinition, start: number, duration: number, amount: number, stack: string[], emit: boolean) => {
    const token = ownerId + ':' + item.id;
    if (stack.includes(token)) throw new Error(`角色动画循环调用：${[...stack, token].join(' → ')}。`);
    if (stack.length >= 12) throw new Error('角色动画调用超过 12 层，请拆分编排。');
    const path = [...stack, token];
    if (!item.composition) {
      if (emit) rows.push({ at: start, owner: true, action: { kind: 'playActorMotion', characterId: ownerId, instanceId: ownerInstance, wait: false, motion: { source: 'inline', curves: item.curves, duration, amount } } });
      return;
    }
    const basis = item.composition.timingBasis ?? item.duration;
    const ratio = basis ? duration / basis : 1;
    const frame = ++scope, media = new Map<string, string>();
    for (const cue of item.composition.sheet.cues) {
      if (--budget < 0) throw new Error('角色动画展开超过 4096 个触发点，请拆分编排。');
      const owner = cue.trackId === item.composition.ownerTrackId;
      const bound = owner ? { ...cue.action, characterId: ownerId, instanceId: ownerInstance } as ActorStageCue : cue.action as ActorStageCue;
      const action = retimeStageCue(normalizedActorCue(project, bound, amount), ratio), at = start + cue.at * ratio;
      if (action.kind === 'playActorMotion' && action.motion.source === 'preset') {
        const nested = findDefinition(project, action.characterId, action.motion.id);
        visit(action.characterId, action.instanceId, nested, at, action.motion.duration ?? nested.duration, action.motion.amount ?? nested.amount, path, emit && owner);
        if (owner) continue;
      } else if (action.kind === 'show' || action.kind === 'hide') for (const selected of [action.actorMotion, action.kind === 'show' && action.actorExitMotion]) if (selected) {
        const nested = findDefinition(project, action.characterId, selected.id);
        visit(action.characterId, action.instanceId, nested, at, selected.duration ?? nested.duration, selected.amount ?? nested.amount, path, false);
      }
      if (emit) rows.push({ at, owner, action: localActorMotionMedia(action, frame, media) });
    }
  };
  let budget = 4096;
  visit(characterId, instanceId, definition, 0, call.duration ?? definition.duration, call.amount ?? definition.amount, [], true);
  return rows.sort((left, right) => left.at - right.at);
}

export function unpackActorMotionCue(project: Project, sheet: LinePerformance, cueId: string): boolean {
  const index = sheet.cues.findIndex(cue => cue.id === cueId), cue = sheet.cues[index];
  if (!cue || cue.action.kind !== 'playActorMotion' || cue.action.motion.source !== 'preset') return false;
  const call = cue.action.motion, owner = cue.action;
  const definition = effectiveCharacter(project, owner.characterId)?.actorMotions?.find(item => item.id === call.id);
  if (!definition?.composition) return false;
  const rows = characterMotionProgram(project, owner.characterId, definition, { duration: call.duration, amount: call.amount }, owner.instanceId);
  const identities = new Map<string, string>();
  const tracks = [...sheet.tracks], added = rows.map(row => {
    let action = row.action;
    if (action.kind === 'visual' || action.kind === 'hideVisual' || action.kind === 'audioClip') {
      const key = (action.kind === 'audioClip' ? 'audio:' : 'visual:') + action.instanceId;
      const instanceId = identities.get(key) ?? makeId(action.kind === 'audioClip' ? 'audio' : 'object');
      identities.set(key, instanceId); action = { ...action, instanceId };
    }
    const kind = action.kind === 'visual' || action.kind === 'hideVisual' ? 'image' : action.kind === 'sound' || action.kind === 'audioClip' ? 'sound' : 'actor';
    let track = row.owner ? tracks.find(item => item.id === cue.trackId) : tracks.find(item => item.kind === kind && (kind !== 'actor' || 'characterId' in action && item.characterId === action.characterId && item.instanceId === action.instanceId));
    if (!track) { track = { id: makeId('track'), kind, name: kind === 'actor' && 'characterId' in action ? effectiveCharacter(project, action.characterId ?? '')?.name ?? '角色' : kind === 'sound' ? '音效' : '图像／视频', ...(kind === 'actor' && 'characterId' in action ? { characterId: action.characterId, instanceId: action.instanceId } : {}) }; tracks.push(track); }
    return { id: makeId('cue'), trackId: track.id, at: cue.at + row.at, action };
  });
  if (tracks.length > 128 || sheet.cues.length - 1 + added.length > 1024) throw new Error('展开后的内容超出单张演出的轨道或触发点上限。');
  sheet.tracks = tracks;
  sheet.cues.splice(index, 1, ...added);
  return true;
}
