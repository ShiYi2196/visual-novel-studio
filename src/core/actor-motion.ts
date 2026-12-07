import { actorMotionCallSchema, effectiveCharacter, type ActorMotionCall, type ActorMotionDefinition, type Project, type StageAction } from './model';
import { actorCurveProperties } from './actor-animation';
import { animationEasingLabels, animationProgress, interpolateAnimationValue } from './animation-easing';
import { visualCurve } from './visual-object';
import { characterMotionProgram, type ActorMotionProgram, type InlineActorClip } from './actor-motion-composition';

export type ActorMotionPhase = 'enter' | 'exit';
export type ActorMotionSelection = ActorMotionCall | false | undefined;
export type ResolvedActorMotion = Pick<ActorMotionDefinition, 'id' | 'duration' | 'amount' | 'curves'> & { blend?: ActorMotionCall['blend']; replay?: boolean; ownerClips?: { at: number; clip: InlineActorClip }[]; stageCues?: ActorMotionProgram };
export type PlayActorMotion = Extract<StageAction, { kind: 'playActorMotion' }>;
export const motionBlendLabels = { skip: '跳过角色过渡，只播动画', after: '先播角色过渡，再播动画', parallel: '过渡与动画同时播放' } as const;
export const actorMotionPhaseLabels = { enter: '入场动画', exit: '离场动画' } as const;
export const actorMotionProperties = { x: '横向偏移（%）', y: '纵向偏移（%）', scale: '缩放偏移（%）', rotation: '旋转（°）', opacity: '透明度偏移（%）' } as const;
export const actorMotionEasings = { ...animationEasingLabels, outquad: '减速' } as const;

export function parseActorMotionSelection(raw: unknown): ActorMotionSelection {
  if (raw === false || raw === 'false') return false;
  if (raw === undefined || raw === '' || raw === null) return undefined;
  return actorMotionCallSchema.parse(typeof raw === 'string' ? JSON.parse(raw) : raw);
}

export function characterActorMotions(project: Project, characterId: string, _phase?: ActorMotionPhase) {
  return effectiveCharacter(project, characterId)?.actorMotions ?? [];
}

export function resolveActorMotion(project: Project, characterId: string, phase: ActorMotionPhase, selection?: ActorMotionSelection, inherit = true): ResolvedActorMotion | undefined {
  const character = effectiveCharacter(project, characterId);
  const call = selection ?? (inherit ? character?.defaultActorMotions?.[phase] : undefined);
  if (!call) return undefined;
  const definition = character?.actorMotions?.find(motion => motion.id === call.id);
  if (!definition) throw new Error(`角色“${character?.name ?? characterId}”的${actorMotionPhaseLabels[phase]}不存在或类型不符，请重新选择。`);
  const amount = call.amount ?? definition.amount;
  if (Object.values(definition.curves).some(frames => frames?.some(frame => !Number.isFinite(frame.value * amount)))) throw new Error('角色动画的偏移与幅度相乘后超出可用范围。');
  const program = definition.composition ? characterMotionProgram(project, characterId, definition, call) : undefined;
  return { id: definition.id, duration: call.duration ?? definition.duration, amount, curves: definition.curves, ...(call.blend ? { blend: call.blend } : {}), ...(selection && (definition.phase === 'any' || definition.phase !== phase || call.blend) ? { replay: true } : {}), ...(program ? { ownerClips: program.flatMap(row => row.owner && row.action.kind === 'playActorMotion' && row.action.motion.source === 'inline' ? [{ at: row.at, clip: row.action.motion }] : []), stageCues: program.filter(row => !row.owner) } : {}) };
}

export function resolveActorClip(project: Project, action: PlayActorMotion): ResolvedActorMotion {
  const clip = action.motion;
  return clip.source === 'preset' ? resolveActorMotion(project, action.characterId, 'enter', clip, false)! : { id: '', curves: clip.curves, duration: clip.duration, amount: clip.amount ?? 1 };
}
export type ActorMotionPose = Record<typeof actorCurveProperties[number], number>;
type Pose = ActorMotionPose;
export function recordActorMotionPose(curves: ResolvedActorMotion['curves'], progress: number, base: Pose, patch: Partial<Pose>, mode: 'add' | 'fixed', amount = 1) {
  const result = { ...curves }, at = Math.min(1, Math.max(0, progress));
  for (const property of actorCurveProperties) {
    const target = patch[property];
    if (target === undefined || !Number.isFinite(target) || mode === 'add' && amount === 0) continue;
    const frames = [...(result[property] ?? [])];
    const index = frames.findIndex(frame => Math.abs(frame.at - at) < 1e-7);
    if (index < 0 && frames.length >= 64) continue;
    const frame = { at, value: mode === 'fixed' ? target : (target - base[property]) / amount, mode, easing: frames[index]?.easing ?? 'linear' as const };
    if (index >= 0) frames[index] = frame;
    else { if (!frames.length && at > 0) frames.push({ at: 0, mode: 'add', value: 0, easing: 'linear' }); frames.push(frame); }
    result[property] = frames.sort((left, right) => left.at - right.at);
  }
  return result;
}
export function sampleActorMotion<T extends Pose>(pose: T, motion: ResolvedActorMotion, progress: number): T {
  const result = { ...pose };
  if (motion.ownerClips) {
    const time = Math.max(0, progress) * motion.duration;
    for (const property of actorCurveProperties) {
      let previous: NonNullable<ResolvedActorMotion['ownerClips']>[number] | undefined;
      const sample = (base: number, at: number) => {
        if (!previous) return base;
        const clip = previous.clip, curves = { [property]: clip.curves[property] };
        return sampleActorMotion({ ...pose, [property]: base }, { ...clip, id: '', curves, amount: clip.amount ?? 1 }, clip.duration ? Math.min(1, Math.max(0, (at - previous.at) / clip.duration)) : 1)[property];
      };
      let base = pose[property];
      for (const segment of motion.ownerClips) {
        if (segment.at > time + 1e-9) break;
        if (!segment.clip.curves[property]?.length) continue;
        base = sample(base, segment.at); previous = segment;
      }
      result[property] = sample(base, time);
    }
    return result;
  }
  for (const property of actorCurveProperties) {
    const frames = motion.curves[property];
    if (!frames?.length) continue;
    if (!frames.some(frame => frame.mode === 'fixed')) { result[property] += visualCurve(motion, property, progress, 0) * motion.amount; continue; }
    const sorted = [...frames].sort((left, right) => left.at - right.at);
    const target = (frame: typeof sorted[number]) => frame.mode === 'fixed' ? frame.value : pose[property] + frame.value * motion.amount;
    let previous = sorted[0];
    result[property] = target(previous);
    for (const frame of sorted.slice(1)) {
      if (progress < frame.at && frame.at > previous.at) {
        result[property] = interpolateAnimationValue(target(previous), target(frame), animationProgress(frame.easing, (progress - previous.at) / (frame.at - previous.at)));
        break;
      }
      previous = frame; result[property] = target(frame);
    }
  }
  result.opacity = Math.max(0, Math.min(1, result.opacity));
  return result;
}

export function combinedActorMotionDuration(motion: ResolvedActorMotion, transition: number) {
  return motion.blend === 'after' ? transition + motion.duration : motion.blend === 'parallel' ? Math.max(transition, motion.duration) : motion.duration;
}

export function sampleBlendedActorMotion<T extends Pose>(pose: T, motion: ResolvedActorMotion, elapsed: number, rule: { mode: string; duration: number }, exit = false) {
  const seconds = rule.mode === 'none' || !motion.blend || motion.blend === 'skip' ? 0 : rule.duration;
  const transition = seconds ? Math.min(1, Math.max(0, elapsed / seconds)) : 1;
  const base = { ...pose };
  if (seconds) {
    base.opacity *= exit ? 1 - transition : transition;
    if (rule.mode === 'move') base.x += .15 * (exit ? transition : transition - 1);
  }
  const local = elapsed - (motion.blend === 'after' ? seconds : 0);
  const result = local < 0 ? base : sampleActorMotion(base, motion, motion.duration ? Math.min(1, local / motion.duration) : 1);
  if (exit && seconds && motion.blend === 'after' && local >= 0) result.opacity = 0;
  return result;
}

type ShowOrHide = Extract<StageAction, { kind: 'show' | 'hide' }>;
export type ResolvedActorMotions = { motion?: ResolvedActorMotion; exit?: ResolvedActorMotion };
const previewMotions = new WeakMap<StageAction, ResolvedActorMotions>();
export function resolvePreviewActorMotions(project: Project, action: ShowOrHide | PlayActorMotion): ResolvedActorMotions {
  if (action.kind === 'playActorMotion') { const resolved = { motion: resolveActorClip(project, action) }; previewMotions.set(action, resolved); return resolved; }
  const phase = action.kind === 'show' ? 'enter' : 'exit';
  const motion = resolveActorMotion(project, action.characterId, phase, action.actorMotion);
  const exit = action.kind === 'show' ? resolveActorMotion(project, action.characterId, 'exit', action.actorExitMotion) : undefined;
  if (motion || exit) previewMotions.set(action, { motion, exit });
  return { motion, exit };
}
export const previewActorMotions = (action: StageAction) => previewMotions.get(action);
