import { flowScopeMusicTrack } from '../core/blueprints/stage-flow-contracts';
import { stageNodeDefinition, validStageScalar } from '../core/blueprints/stage-registry';
import type { IrValue } from '../core/blueprints/ir';
import { actionSchema, type StageAction } from '../core/model';
import { validMusicTrack } from '../core/music-track-id';
import { actionTiming } from '../core/performance-timing';
import type { GodotMediaRequest } from './godot-visuals';

type AudioAction = Extract<StageAction, { kind: 'audioClip' | 'musicVolume' | 'music' | 'stopMusic' | 'sound' }>;

export function validateGodotTrackVolume(scope: string | undefined, values: readonly (IrValue | undefined)[]) {
  if (flowScopeMusicTrack(scope) === undefined) throw new Error('背景音乐轨道无效。');
  const { inputs } = stageNodeDefinition('setMusicVolume')!;
  if (values.length !== inputs.length) throw new Error('背景音乐音量的参数数量无效。');
  for (const [index, input] of inputs.entries()) {
    const value = values[index];
    if (value !== undefined && (input.dataType === 'asset' || !validStageScalar(input, value))) throw new Error(input.invalid);
  }
}

export function prepareGodotAudio(source: AudioAction, requireMedia: GodotMediaRequest) {
  if ('track' in source && source.track !== undefined && !validMusicTrack(source.track)) throw new Error('背景音乐轨道需要从 1 开始的安全整数。');
  const result = actionSchema.safeParse(source);
  if (!result.success) {
    if (source.kind === 'audioClip') throw new Error(`音频片段「${source.name}」的截取范围、音量或淡入淡出设置无效。`);
    throw new Error('请检查声音素材、音量和渐变秒数。');
  }
  const action = result.data;
  switch (action.kind) {
    case 'audioClip':
      requireMedia(action.assetId, 'audio');
      return { ...action, ...actionTiming(action) };
    case 'music': case 'sound':
      requireMedia(action.assetId, 'audio');
      return action;
    case 'musicVolume': case 'stopMusic': return action;
    default: throw new Error('声音指令类型无效。');
  }
}
