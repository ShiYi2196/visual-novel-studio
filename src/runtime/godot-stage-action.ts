import type { Project, StageAction } from '../core/model';
import { actionTiming } from '../core/performance-timing';
import { prepareGodotAudio } from './godot-audio';
import { prepareGodotStageMotion } from './godot-stage-motion';
import { prepareGodotVisual, type GodotStageSources } from './godot-visuals';

type SharedStageAction = Extract<StageAction, { kind: 'show' | 'hide' | 'animate' | 'playActorMotion' | 'camera' | 'shake' | 'background'
  | 'visual' | 'hideVisual' | 'chapter' | 'music' | 'sound' | 'stopMusic' | 'musicVolume' | 'audioClip' | 'pause' | 'unlock'
  | 'hideInterface' | 'showInterface' }>;

export function prepareGodotStageAction(project: Project, action: SharedStageAction, sources: GodotStageSources, speakerId?: string) {
  const { requireMedia } = sources;
  switch (action.kind) {
    case 'show': case 'hide': case 'animate': case 'playActorMotion': case 'camera': case 'shake':
      return prepareGodotStageMotion(project, action, sources, speakerId);
    case 'background':
      requireMedia(action.assetId, 'image');
      return { ...action, ...actionTiming(action) };
    case 'chapter':
      if (action.backgroundId) requireMedia(action.backgroundId, 'image');
      if (action.titleImageId) requireMedia(action.titleImageId, 'image');
      if (action.soundId) requireMedia(action.soundId, 'audio');
      return action;
    case 'music': case 'sound': case 'stopMusic': case 'musicVolume': case 'audioClip':
      return prepareGodotAudio(action, requireMedia);
    case 'visual': return prepareGodotVisual(project, action, sources);
    case 'unlock':
      if (!project.assets.some(asset => asset.id === action.assetId)) throw new Error('要解锁的素材已不存在，请重新选择素材。');
      return action;
    case 'hideVisual': case 'pause': case 'hideInterface': case 'showInterface': return action;
  }
}
