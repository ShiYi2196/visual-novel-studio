import { recordActorMotionPose, type ActorMotionPose, type ResolvedActorMotion } from './actor-motion';
import { setActorAnimationPoseAt, type ActorAnimation } from './actor-animation';
import { characterDisplayPreset, displayPresetPlacement } from './character-presets';
import { effectiveCharacter, type Project } from './model';
import { portraitGeometry } from './portrait';

export function characterStationPose(project: Project, characterId: string, reference: string, scale: number, expressionId?: string, framingId?: string): Pick<ActorMotionPose, 'x' | 'y'> {
  const character = effectiveCharacter(project, characterId);
  if (!character) throw new Error('请选择有效的角色。');
  const station = characterDisplayPreset(project, characterId, reference);
  if (!station) throw new Error('这个角色站位已不存在，请重新选择。');
  if (!Number.isFinite(scale)) throw new Error('当前角色缩放无效。');
  const expression = character.expressions.find(item => item.id === expressionId || item.name === expressionId)
    ?? character.expressions.find(item => item.id === character.defaultExpressionId) ?? character.expressions[0];
  const target = displayPresetPlacement(project, characterId, expression?.id ?? '', reference, framingId);
  if (!framingId && !station.useDefaultFraming) return { x: target.x, y: target.y };
  const image = portraitGeometry(project.assets.find(item => item.id === expression?.assetId), project.width, project.height);
  return {
    x: target.x + (image.width / 2 - image.bounds.x - image.bounds.width / 2) * (scale - target.scale) / project.width,
    y: target.y + (image.height - image.bounds.y) * (scale - target.scale) / project.height,
  };
}

export function recordActorMotionStation(motion: ResolvedActorMotion, progress: number, base: ActorMotionPose, target: Pick<ActorMotionPose, 'x' | 'y'>, mode: 'add' | 'fixed') {
  const at = Math.max(0, Math.min(1, progress));
  if (!Number.isFinite(at)) throw new Error('请先将播放头移到有效时刻。');
  const entries = (['x', 'y'] as const).map(property => {
    const frames = motion.curves[property] ?? [], frame = frames.find(item => Math.abs(item.at - at) < 1e-7);
    const effectiveMode = frame ? frame.mode ?? 'add' : mode;
    if (!Number.isFinite(target[property])) throw new Error('站位超出可用范围。');
    if (effectiveMode === 'add' && motion.amount === 0) throw new Error('动画幅度为 0，无法导入叠加帧。请调整幅度或将位置帧设为固定。');
    if (effectiveMode === 'add' && !Number.isFinite((target[property] - base[property]) / motion.amount)) throw new Error('站位与动画幅度组合后超出可用范围。');
    if (!frame && frames.length >= 64) throw new Error('位置轨道已达到 64 个关键帧。请先删除一帧，或定位到已有关键帧。');
    return { property, mode: effectiveMode };
  });
  return entries.reduce((curves, entry) => recordActorMotionPose(curves, at, base, { [entry.property]: target[entry.property] }, entry.mode, motion.amount), motion.curves);
}

export function importActorKeyframeStation(action: ActorAnimation, index: number, target: Pick<ActorMotionPose, 'x' | 'y'>): ActorAnimation {
  const frame = action.keyframes[index];
  if (!frame || !Number.isFinite(target.x) || !Number.isFinite(target.y)) throw new Error('当前角色关键帧不可用。');
  const result = { ...action, keyframes: action.keyframes.map((item, ordinal) => ordinal === index ? { ...item, ...target } : item) };
  const overrides: Partial<ActorMotionPose> = {};
  for (const property of ['x', 'y'] as const) if (action.curves?.[property]?.length) overrides[property] = target[property];
  const authored = { ...result, repeat: false };
  setActorAnimationPoseAt(authored, action.keyframes.slice(0, index + 1).reduce((total, item) => total + item.duration, 0), frame, overrides);
  result.curves = authored.curves;
  return result;
}
