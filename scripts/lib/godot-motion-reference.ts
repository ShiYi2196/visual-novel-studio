import { actorCurveProperties } from '../../src/core/actor-animation';
import { combinedActorMotionDuration, sampleBlendedActorMotion, type ActorMotionPose, type ResolvedActorMotion } from '../../src/core/actor-motion';
import { actorTransitionSeconds } from '../../src/core/actor-transitions';
import { interpolateAnimationValue } from '../../src/core/animation-easing';
import { sampleCamera, type CameraAction, type CameraPose } from '../../src/core/camera-animation';
import { initialPreviewStage, linePlaybackPlan, sampleLinePlaybackFrame } from '../../src/core/line-preview';
import type { ActorTransitionRule, StageAction } from '../../src/core/model';
import { applyAfterOffsets, applyMoveOffsets } from '../../src/core/move-offsets';

type Show = Extract<StageAction, { kind: 'show' }>;
type Shake = Extract<StageAction, { kind: 'shake' }>;
type Transition = {
  base: ActorMotionPose;
  from?: ActorMotionPose;
  rule: ActorTransitionRule;
  motion?: ResolvedActorMotion;
  exit?: boolean;
};

export function sampleActorTransition(show: Show, { base, from, rule, motion, exit }: Transition, elapsed: number) {
  const seconds = actorTransitionSeconds(rule);
  const progress = seconds > 0 ? Math.min(1, elapsed / seconds) : 1;
  const pose = { ...base };
  if (rule.mode === 'move' && from) {
    for (const key of actorCurveProperties) pose[key] = interpolateAnimationValue(from[key], base[key], progress);
  }
  const entering = applyMoveOffsets(pose, show, progress);
  const blended = motion ? sampleBlendedActorMotion(entering, motion, elapsed, rule, exit) : entering;
  const duration = motion ? combinedActorMotionDuration(motion, seconds) : seconds;
  return applyAfterOffsets(blended, show, elapsed - duration);
}

export function sampleCameraPose(initial: CameraPose, action: CameraAction, elapsed: number): CameraPose {
  const { x, y, zoom, rotation } = sampleCamera({ kind: 'camera', ...initial, duration: 0, easing: 'linear', wait: false }, action, elapsed);
  return { x, y, zoom: Math.max(1e-4, zoom), rotation };
}

export function sampleShake({ direction, amplitude, duration }: Pick<Shake, 'direction' | 'amplitude' | 'duration'>, elapsed: number) {
  const stage = initialPreviewStage();
  const plan = linePlaybackPlan(stage, [{ kind: 'shake', direction, amplitude, duration, wait: false }]);
  return sampleLinePlaybackFrame(stage, plan, elapsed * 1000).shake;
}
