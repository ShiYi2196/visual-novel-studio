import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { sampleActorAnimation } from '../../src/core/actor-animation';
import { combinedActorMotionDuration, type ActorMotionPose, type ResolvedActorMotion } from '../../src/core/actor-motion';
import { animationEasingIds } from '../../src/core/animation-easing';
import { defaultShowCharacter } from '../../src/core/character-presets';
import { actorCurvesSchema, actorTransitionRuleSchema, cameraCurvesSchema, keyframeSchema, moveOffsetsSchema } from '../../src/core/model';
import { actorMotionPayloadSchema, retainedStageShape, serializeResolvedActorMotion } from '../../src/core/stage-playback';
import type { GodotSession } from '../../src/desktop/godot-session';
import { sampleActorTransition, sampleCameraPose, sampleShake } from './godot-motion-reference';

const seconds = z.number().finite().nonnegative();
const clock = { id: z.int().min(0).max(999_999_999), elapsed: seconds, duration: seconds };
const actorClock = { ...clock, actorId: z.string().min(1).max(240) };
const pose = keyframeSchema.pick({ x: true, y: true, rotation: true, scale: true, opacity: true }).strict();
const cameraPose = pose.pick({ x: true, y: true, rotation: true }).extend({ zoom: z.number().positive() });
const offsetFields = { moveOffsets: moveOffsetsSchema.optional(), afterOffsets: actorCurvesSchema.optional(), afterDuration: seconds.optional() };
const actorClip = z.discriminatedUnion('kind', [
  z.strictObject({ ...actorClock, kind: z.literal('animate'), initial: pose, repeat: z.boolean(),
    keyframes: z.array(keyframeSchema.strict()).min(1).max(32), curves: actorCurvesSchema.optional() }),
  z.strictObject({ ...actorClock, kind: z.literal('hideMove'), from: pose }),
  z.strictObject({ ...actorClock, kind: z.literal('moveOffsets'), from: pose, to: pose, transitionMode: actorTransitionRuleSchema.shape.mode,
    ...offsetFields, afterDuration: seconds }),
  z.strictObject({ ...actorClock, kind: z.literal('motion'), base: pose, from: pose.optional(), rule: actorTransitionRuleSchema.strict(),
    motion: actorMotionPayloadSchema, exit: z.boolean(), ...offsetFields }),
]);
const cameraClip = z.strictObject({ ...clock, transitionDuration: seconds, easing: z.enum(animationEasingIds),
  initial: cameraPose, target: cameraPose, curves: cameraCurvesSchema.optional() })
  .refine(clip => clip.elapsed <= clip.duration && clip.transitionDuration <= clip.duration && !clip.curves?.zoom?.some(frame => frame.value <= 0));

type SampleCase = { kind: 'actor' | 'camera' | 'shake'; clip: object; frames: { elapsed: number; expected: Record<string, number> }[] };

const initial = { x: .28, y: .92, rotation: -6, scale: .75, opacity: .9 };
const target = { x: .56, y: .8, rotation: 15, scale: 1.2, opacity: .6 };
const base = { id: 1, actorId: 'actor', elapsed: 0 };
const offsets = {
  moveOffsets: { x: [{ at: 1, value: .01, easing: 'easeout' as const }, { at: 0, value: -.1, easing: 'linear' as const }] },
  afterOffsets: { rotation: [{ at: .5, value: 10, easing: 'easein' as const }, { at: 0, value: 2, easing: 'step' as const }] },
  afterDuration: .5,
};

function times(duration: number) {
  return [...new Set([0, .0625, .25, .5, .625, .75, .875, 1, 1.125, 1.375, duration].filter(time => time <= duration))];
}

function actorCase(source: z.infer<typeof actorClip>, sample: (elapsed: number) => ActorMotionPose): SampleCase {
  const clip = actorClip.parse(source);
  assert.ok(retainedStageShape(source, clip), '角色采样片段存在未识别的字段');
  const duration = clip.duration + (clip.kind === 'motion' || clip.kind === 'moveOffsets' ? clip.afterDuration ?? 0 : 0);
  assert.ok(clip.elapsed <= duration);
  return { kind: 'actor', clip, frames: times(duration).map(elapsed => ({ elapsed, expected: sample(elapsed) })) };
}

function samples() {
  const result: SampleCase[] = [];
  for (const easing of animationEasingIds) {
    const animation = { kind: 'animate' as const, repeat: false,
      keyframes: [{ ...target, duration: .75, easing }, { ...initial, duration: 0, easing }, { ...target, duration: .25, easing }],
      curves: { rotation: [{ at: 1.25, value: 7, easing }, { at: .25, value: 1, easing }, { at: .25, value: 2, easing }],
        opacity: [{ at: 0, value: -2, easing }, { at: .8, value: 1.5, easing }] } };
    const action = { ...animation, characterId: base.actorId, wait: false };
    result.push(actorCase({ ...base, ...animation, initial, duration: 1.25 }, elapsed => sampleActorAnimation(action, elapsed, initial)));
  }
  const hide = { ...base, kind: 'hideMove' as const, from: initial, duration: .7 };
  result.push(actorCase(hide, elapsed => {
    const progress = elapsed / hide.duration;
    return { ...initial, x: initial.x + .15 * progress, opacity: initial.opacity * (1 - progress) };
  }));
  const show = defaultShowCharacter({ moveOffsets: offsets.moveOffsets, afterOffsets: offsets.afterOffsets });
  for (const transitionMode of ['move', 'none', 'dissolve'] as const) {
    const rule = { mode: transitionMode, duration: transitionMode === 'none' ? 0 : .75 };
    result.push(actorCase({ ...base, kind: 'moveOffsets', duration: rule.duration, from: initial, to: target, transitionMode, ...offsets },
      elapsed => sampleActorTransition(show, { from: initial, base: target, rule }, elapsed)));
  }
  const curves: ResolvedActorMotion['curves'] = {
    x: [{ at: 1, value: .8, mode: 'fixed', easing: 'outquad' }, { at: 0, value: -.04, mode: 'add', easing: 'step' }],
    opacity: [{ at: 0, value: .2, easing: 'linear' }, { at: .75, value: -.3, easing: 'easein' }],
    y: [{ at: 0, value: 0, easing: 'linear' }, { at: 1, value: .1, easing: 'ease' }],
  };
  const composition: ResolvedActorMotion['ownerClips'] = [
    { at: 0, clip: { source: 'inline', duration: .8, amount: .7, curves } },
    { at: .25, clip: { source: 'inline', duration: .5, amount: 0, curves: { x: curves.x } } },
    { at: .75, clip: { source: 'inline', duration: 0, curves: { scale: [{ at: 1, value: 1.25, easing: 'step', mode: 'fixed' }] } } },
    { at: .875, clip: { source: 'inline', duration: .125, amount: 1.25, curves: { y: curves.y, opacity: curves.opacity } } },
  ];
  for (const blend of ['skip', 'after', 'parallel'] as const) for (const exit of [false, true]) {
    for (const authored of [{ duration: 0, amount: 0 }, { duration: .5, amount: 1.5 }, { duration: 1, amount: .7, ownerClips: composition }]) {
      const rule = { mode: 'move' as const, duration: .75 };
      const motion = { id: 'motion', blend, curves, ...authored };
      const duration = combinedActorMotionDuration(motion, rule.duration);
      const transition = { base: target, motion, rule, exit, from: exit ? undefined : initial };
      const source = exit ? defaultShowCharacter() : show;
      result.push(actorCase({ ...base, kind: 'motion', base: target, motion: serializeResolvedActorMotion(motion), rule, duration, exit,
        ...(!exit ? { ...offsets, from: initial } : {}) }, elapsed => sampleActorTransition(source, transition, elapsed)));
    }
  }
  for (const easing of animationEasingIds) for (const transitionDuration of [0, .75]) {
    const clip = cameraClip.parse({ id: 2, elapsed: 0, duration: 1.25, transitionDuration, easing,
      initial: { x: .05, y: .13, rotation: 6, zoom: 1.5 }, target: { x: -.1, y: -.01, rotation: 0, zoom: 1 },
      curves: { zoom: [{ at: 1.25, value: .25, easing }, { at: .25, value: 1.2, easing }, { at: .25, value: 1.35, easing }] } });
    const action = { kind: 'camera' as const, ...clip.target, duration: transitionDuration, easing, curves: clip.curves, wait: false };
    result.push({ kind: 'camera', clip, frames: times(clip.duration).map(elapsed => ({ elapsed, expected: sampleCameraPose(clip.initial, action, elapsed) })) });
  }
  for (const direction of ['horizontal', 'vertical'] as const) {
    const clip = { id: 3, elapsed: 0, duration: .5, amplitude: 32, direction };
    result.push({ kind: 'shake', clip, frames: [0, 1 / 64, 7 / 64, 17 / 64, .5].map(elapsed => ({ elapsed, expected: sampleShake(clip, elapsed) })) });
  }
  return result;
}

export async function checkMotionParity(executable: string, session: GodotSession, env: NodeJS.ProcessEnv) {
  const cases = samples();
  const count = cases.reduce((total, item) => total + item.frames.length, 0);
  assert.ok(cases.length >= 39 && count >= 336, `演出对照覆盖不足，当前 ${cases.length} 个片段、${count} 个时刻`);
  const source = path.join(session.root, 'motion-parity.json');
  await fs.writeFile(source, JSON.stringify(cases), { flag: 'wx' });
  const { stdout, stderr } = await promisify(execFile)(executable, [
    '--headless', '--path', session.player, '--log-file', path.join(session.root, 'motion.log'),
    '--script', path.resolve('tests/godot/motion_parity.gd'), '--', source,
  ], { cwd: session.root, env, timeout: 30000, windowsHide: true, maxBuffer: 4000000 });
  assert.doesNotMatch(stdout + stderr, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)/i);
  assert.ok(stdout.includes(`VNS_MOTION_PARITY ${cases.length} ${count} OK`), stdout + stderr);
  console.log(`Godot 角色、镜头和震屏与核心参考采样一致，${cases.length} 个片段、${count} 个时刻。`);
}
