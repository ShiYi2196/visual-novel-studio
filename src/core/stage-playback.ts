import { z } from 'zod';
import { actorCurveProperties } from './actor-animation';
import type { ResolvedActorMotion } from './actor-motion';
import { visualEasingIds } from './animation-easing';
import { lineCueActionSchema, type LineCueAction } from './model';

export const maxScheduledStageCues = 1024;

export function retainedStageShape(source: unknown, parsed: unknown): boolean {
  if (source === null || typeof source !== 'object') return Object.is(source, parsed);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(source) !== Array.isArray(parsed)) return false;
  if (Array.isArray(source)) return source.length === (parsed as unknown[]).length && source.every((value, index) => retainedStageShape(value, (parsed as unknown[])[index]));
  const entries = Object.entries(source), parsedKeys = Object.keys(parsed).filter(key => (parsed as Record<string, unknown>)[key] !== undefined);
  return entries.length === parsedKeys.length && entries.every(([key, value]) => Object.hasOwn(parsed, key) && retainedStageShape(value, (parsed as Record<string, unknown>)[key]));
}

export const playbackCueSchema = z.custom<LineCueAction>(raw => {
  const parsed = lineCueActionSchema.safeParse(raw);
  return parsed.success && retainedStageShape(raw, parsed.data);
}, '舞台触发动作损坏或包含未知字段。');

const finite = z.number().finite(), seconds = finite.nonnegative();
const motionFrame = z.strictObject({ at: seconds.max(1), value: finite, easing: z.enum(visualEasingIds), mode: z.enum(['add', 'fixed']).optional() });
const motionCurves = z.partialRecord(z.enum(actorCurveProperties), z.array(motionFrame).min(1).max(64));
export const actorMotionPayloadSchema = z.strictObject({
  id: z.string().max(240), duration: seconds, amount: finite, curves: motionCurves, blend: z.enum(['skip', 'after', 'parallel']).optional(),
  ownerClips: z.array(z.strictObject({ at: seconds, clip: z.strictObject({ duration: seconds, amount: finite.optional(), curves: motionCurves }) })).max(4096).optional(),
  stageCues: z.array(z.strictObject({ at: seconds, action: playbackCueSchema })).max(maxScheduledStageCues).optional(),
});
export type ActorMotionPayload = z.infer<typeof actorMotionPayloadSchema>;

export function serializeResolvedActorMotion(motion: ResolvedActorMotion): ActorMotionPayload {
  return actorMotionPayloadSchema.parse({ id: motion.id, duration: motion.duration, amount: motion.amount, curves: motion.curves,
    ...(motion.blend ? { blend: motion.blend } : {}),
    ...(motion.ownerClips ? { ownerClips: motion.ownerClips.map(({ at, clip }) => ({ at, clip: { duration: clip.duration, curves: clip.curves, ...(clip.amount !== undefined ? { amount: clip.amount } : {}) } })) } : {}),
    ...(motion.stageCues?.length ? { stageCues: motion.stageCues.map(({ at, action }) => ({ at, action: lineCueActionSchema.parse(JSON.parse(JSON.stringify(action))) })) } : {}),
  });
}
