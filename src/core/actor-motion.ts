import { actorMotionCallSchema, effectiveCharacter, type ActorMotionCall, type ActorMotionDefinition, type Project, type StageAction } from './model';
import { actorCurveProperties } from './actor-animation';
import { visualCurve } from './visual-object';

export type ActorMotionPhase = ActorMotionDefinition['phase'];
export type ActorMotionSelection = ActorMotionCall | false | undefined;
export type ResolvedActorMotion = Pick<ActorMotionDefinition, 'id' | 'duration' | 'amount' | 'curves'>;
export const actorMotionPhaseLabels = { enter: '入场动画', exit: '离场动画' } as const;
export const actorMotionProperties = { x: '横向偏移（%）', y: '纵向偏移（%）', scale: '缩放偏移（%）', rotation: '旋转（°）', opacity: '透明度偏移（%）' } as const;
export const actorMotionEasings = { linear: '匀速', ease: '缓入缓出', easein: '缓入', easeout: '缓出', outquad: '减速' } as const;

export function parseActorMotionSelection(raw: unknown): ActorMotionSelection {
  if (raw === false || raw === 'false') return false;
  if (raw === undefined || raw === '' || raw === null) return undefined;
  return actorMotionCallSchema.parse(typeof raw === 'string' ? JSON.parse(raw) : raw);
}

export function characterActorMotions(project: Project, characterId: string, phase?: ActorMotionPhase) {
  const motions = effectiveCharacter(project, characterId)?.actorMotions ?? [];
  return phase ? motions.filter(motion => motion.phase === phase) : motions;
}

export function resolveActorMotion(project: Project, characterId: string, phase: ActorMotionPhase, selection?: ActorMotionSelection, inherit = true): ResolvedActorMotion | undefined {
  const character = effectiveCharacter(project, characterId);
  const call = selection ?? (inherit ? character?.defaultActorMotions?.[phase] : undefined);
  if (!call) return undefined;
  const definition = character?.actorMotions?.find(motion => motion.id === call.id && motion.phase === phase);
  if (!definition) throw new Error(`角色“${character?.name ?? characterId}”的${actorMotionPhaseLabels[phase]}不存在或类型不符，请重新选择。`);
  const amount = call.amount ?? definition.amount;
  if (Object.values(definition.curves).some(frames => frames?.some(frame => !Number.isFinite(frame.value * amount)))) throw new Error('角色动画的偏移与幅度相乘后超出可用范围。');
  return { id: definition.id, duration: call.duration ?? definition.duration, amount, curves: definition.curves };
}

type Pose = Record<typeof actorCurveProperties[number], number>;
export function sampleActorMotion<T extends Pose>(pose: T, motion: ResolvedActorMotion, progress: number): T {
  const result = { ...pose };
  for (const property of actorCurveProperties) result[property] += visualCurve(motion, property, progress, 0) * motion.amount;
  result.opacity = Math.max(0, Math.min(1, result.opacity));
  return result;
}

type ShowOrHide = Extract<StageAction, { kind: 'show' | 'hide' }>;
export type ResolvedActorMotions = { motion?: ResolvedActorMotion; exit?: ResolvedActorMotion };
const previewMotions = new WeakMap<StageAction, ResolvedActorMotions>();
export function resolvePreviewActorMotions(project: Project, action: ShowOrHide) {
  const phase = action.kind === 'show' ? 'enter' : 'exit';
  const motion = resolveActorMotion(project, action.characterId, phase, action.actorMotion);
  const exit = action.kind === 'show' ? resolveActorMotion(project, action.characterId, 'exit', action.actorExitMotion) : undefined;
  if (motion || exit) previewMotions.set(action, { motion, exit });
  return { motion, exit };
}
export const previewActorMotions = (action: StageAction) => previewMotions.get(action);
