import { resolveActorClip, resolveActorMotion, resolveShowPlayback, type ResolvedActorMotion } from '../core/actor-motion';
import { characterDisplayPreset, characterFramingPreset, resolveShowAction, resolveShowTarget } from '../core/character-presets';
import { actionSchema, actorMotionCompositionSchema, actorTransitionsSchema, effectiveCharacter,
  type Character, type Project, type StageAction } from '../core/model';
import { afterOffsetDuration } from '../core/move-offsets';
import { actionTiming } from '../core/performance-timing';
import { stageObjectId } from '../core/stage-object-schema';
import { maxScheduledStageCues, serializeResolvedActorMotion, type ActorMotionPayload } from '../core/stage-playback';
import { prepareGodotAudio } from './godot-audio';
import { GodotMediaError, prepareGodotVisual, type GodotStageSources } from './godot-visuals';

const labels = { show: '显示角色', hide: '隐藏角色', animate: '角色关键帧动画', playActorMotion: '播放角色动画', camera: '镜头', shake: '震屏' };
type StageMotion = Extract<StageAction, { kind: keyof typeof labels }>;
type MotionContext = GodotStageSources & { project: Project; remaining: number };
type MotionCueAction = Exclude<ReturnType<typeof prepareMotionCue>, { kind: 'skip' }>;
type PreparedMotion = Omit<ActorMotionPayload, 'stageCues'> & { stageCues?: { at: number; action: MotionCueAction }[] };

function prepareMotionCue(context: MotionContext, action: StageAction) {
  switch (action.kind) {
    case 'show': case 'hide': case 'animate': case 'playActorMotion': return compileStageMotion(context, action);
    case 'sound': case 'audioClip': return prepareGodotAudio(action, context.requireMedia);
    case 'visual': return prepareGodotVisual(context.project, action, context);
    case 'hideVisual': return action;
    default: throw new Error('此指令不适用于角色动画。');
  }
}

function motionData(context: MotionContext, character: Character, motion: ResolvedActorMotion): PreparedMotion {
  const label = `角色「${character.name}」的动画「${motion.id || '内联'}」`;
  if (motion.ownerClips) {
    const definition = character.actorMotions?.find(item => item.id === motion.id);
    if (!actorMotionCompositionSchema.safeParse(definition?.composition).success) throw new Error(`${label}的轨道或触发点无效。`);
  }
  if ((motion.stageCues?.length ?? 0) > maxScheduledStageCues) throw new Error(`${label}的舞台触发点超过 ${maxScheduledStageCues} 个，请拆分动画。`);
  let data: ActorMotionPayload;
  try { data = serializeResolvedActorMotion(motion); }
  catch { throw new Error(`${label}的曲线、时长或幅度无效。`); }
  for (const clip of [data, ...(data.ownerClips ?? []).map(row => row.clip)]) {
    if (Object.values(clip.curves).some(frames => frames?.some(frame => !Number.isFinite(frame.value * (clip.amount ?? 1))))) {
      throw new Error(`${label}的曲线偏移与幅度相乘后超出可用范围。`);
    }
  }
  const { stageCues, ...pose } = data;
  if (!stageCues) return pose;
  context.remaining -= stageCues.length;
  if (context.remaining < 0) throw new Error(`${label}展开的舞台触发点超过 4096 个，请拆分动画。`);
  const preparedCues = stageCues.flatMap(({ at, action }) => {
    try {
      const prepared = prepareMotionCue(context, action);
      return prepared.kind === 'skip' ? [] : [{ at, action: prepared }];
    } catch (error) {
      const message = `${label}在 ${at} 秒处：${error instanceof Error ? error.message : String(error)}`;
      if (error instanceof GodotMediaError) throw new GodotMediaError(message, error.assetId);
      throw new Error(message);
    }
  });
  return { ...pose, ...(preparedCues.length ? { stageCues: preparedCues } : {}) };
}

function prepareShow(context: MotionContext, action: Extract<StageMotion, { kind: 'show' }>, speakerId?: string) {
  const { project, requireMedia } = context;
  const target = resolveShowTarget(project, action, speakerId);
  if (!target && !action.characterId && (!speakerId || !effectiveCharacter(project, speakerId)?.expressions.length)) {
    return { kind: 'skip' as const };
  }
  if (!target) throw new Error('找不到要显示的角色或表情。');
  if ((target.presetId || target.framingId) && !characterDisplayPreset(project, target.characterId, target.presetId)) throw new Error('角色站位预设已不存在。');
  if (target.framingId && !characterFramingPreset(project, target.characterId, target.framingId)) throw new Error('立绘构图预设已不存在。');
  const resolved = resolveShowAction(project, target);
  const { characterId, expressionId, instanceId, layer, rotation, scale, lifetime, transition, moveOffsets, afterOffsets } = resolved;
  const character = effectiveCharacter(project, characterId)!;
  const expression = character.expressions.find(item => item.id === expressionId)!;
  const { motion: enter, exit, rules } = resolveShowPlayback(project, resolved);
  if (rules && !actorTransitionsSchema.safeParse(rules).success) throw new Error(`角色「${character.name}」的过渡设置无效。`);
  const exitRule = resolved.actorTransitions?.exit ?? character.actorTransitions?.exit;
  requireMedia(expression.assetId, 'image');
  const bounds = project.assets.find(asset => asset.id === expression.assetId)?.visibleBounds;
  return { kind: action.kind, id: stageObjectId({ kind: 'actor', characterId, instanceId }), transition, ...actionTiming(resolved), rules,
    ...(!action.characterId ? { followSpeaker: true } : {}),
    actor: { characterId, expressionId, assetId: expression.assetId, x: resolved.x, y: resolved.y, layer, rotation, scale, lifetime, bounds },
    ...(enter?.replay ? { replayMotion: true } : {}),
    ...(enter ? { motion: motionData(context, character, enter) } : {}), ...(exit ? { exitMotion: motionData(context, character, exit) } : {}),
    ...(exitRule ? { exitRule } : {}), ...(moveOffsets ? { moveOffsets } : {}), ...(afterOffsets ? { afterOffsets } : {}),
    afterDuration: afterOffsetDuration(afterOffsets) };
}

export function prepareGodotStageMotion(project: Project, source: StageMotion, sources: GodotStageSources, speakerId?: string) {
  return compileStageMotion({ project, ...sources, remaining: 4096 }, source, speakerId);
}

function compileStageMotion(context: MotionContext, source: StageMotion, speakerId?: string) {
  const { project } = context;
  const parsed = actionSchema.safeParse(source);
  if (!parsed.success) {
    const field = parsed.error.issues[0].path.join('.');
    throw new Error(`「${labels[source.kind]}」的参数或曲线无效${field ? `（${field}）` : ''}。`);
  }
  const action = parsed.data;
  switch (action.kind) {
    case 'show': return prepareShow(context, action, speakerId);
    case 'hide': case 'animate': case 'playActorMotion': {
      const { characterId, instanceId } = action;
      const character = effectiveCharacter(project, characterId);
      if (!character) throw new Error(`「${labels[action.kind]}」引用的角色「${characterId}」已不存在。`);
      const id = stageObjectId({ kind: 'actor', characterId, instanceId });
      if (action.kind === 'hide') {
        const motion = action.actorMotion && motionData(context, character, resolveActorMotion(project, characterId, 'exit', action.actorMotion, false)!);
        return { kind: action.kind, id, transition: action.transition, inheritExit: action.transition === 'none' && action.duration === undefined,
          ...actionTiming(action), ...(motion !== undefined ? { motion } : {}) };
      }
      if (action.kind === 'playActorMotion') {
        const motion = motionData(context, character, resolveActorClip(project, action));
        return { kind: action.kind, id, duration: motion.duration, wait: action.wait, motion };
      }
      const { keyframes, curves, repeat } = action;
      if (repeat && !keyframes.some(frame => frame.duration > 0)) throw new Error('循环动画至少需要一个非零时长关键帧。');
      const timing = actionTiming(action);
      if (!Number.isFinite(timing.duration)) throw new Error('角色关键帧动画的总时长超出可用范围。');
      return { kind: action.kind, id, ...timing, repeat, keyframes, ...(curves ? { curves } : {}) };
    }
    case 'camera': {
      if (action.zoom <= 0 || action.curves?.zoom?.some(frame => frame.value <= 0)) throw new Error('镜头缩放及缩放曲线必须为正数。');
      return { ...action, transitionDuration: action.duration, ...actionTiming(action) };
    }
    case 'shake': return { kind: action.kind, direction: action.direction, amplitude: action.amplitude ?? 20, ...actionTiming(action) };
    default: throw new Error(`Godot 暂不支持演出「${action.kind}」。`);
  }
}
