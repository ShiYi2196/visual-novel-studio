import type { BlueprintNode, StageAction } from './model';
import { commandSignature } from './command-parameters';
import { argumentText, bindArguments } from './text-arguments';

export const firstMusicTrack = 1;
export const musicTrackLabel = (track = firstMusicTrack) => `背景音乐轨 ${track}`;
export const validMusicTrack = (track: unknown): track is number => typeof track === 'number' && Number.isSafeInteger(track) && track >= firstMusicTrack;
export const musicTrackChannel = (track = firstMusicTrack) => track === firstMusicTrack ? 'music' : `vn_music_track_${track}`;

export function blueprintMusicChannel(node: BlueprintNode): string {
  if (node.type === 'stopMusic' && (node.properties.channel === 'sound' || node.properties.channel === 'ambient')) return node.properties.channel;
  return musicTrackChannel(validMusicTrack(node.properties.track) ? node.properties.track : firstMusicTrack);
}

export function usesExtendedMusicAction(action: StageAction): boolean {
  return action.kind === 'musicVolume' || (action.kind === 'music' || action.kind === 'stopMusic') && (action.track ?? firstMusicTrack) !== firstMusicTrack;
}

export function usesExtendedMusicNode(node: BlueprintNode): boolean {
  if (node.type === 'setMusicVolume') return true;
  if (node.type === 'playMusic' || node.type === 'stopMusic') return (node.properties.track ?? firstMusicTrack) !== firstMusicTrack;
  if (node.type === 'savedAction' && typeof node.properties.action === 'string') {
    try { return usesExtendedMusicAction(JSON.parse(node.properties.action)); } catch { return false; }
  }
  if (node.type === 'sceneAction' && typeof node.properties.command === 'string') {
    return usesExtendedMusicCommand(node.properties.command);
  }
  return false;
}

export function usesExtendedMusicCommand(command: string): boolean {
  const text = command.trim();
  const parts = text.match(/^[@／/]?\s*([^:：]+?)\s*[:：]\s*(.*)$/u) ?? text.match(/^[@／/]?\s*([^\s:：]+)\s+(.*)$/u);
  if (!parts) return false;
  const signature = commandSignature(parts[1]);
  if (!signature) return false;
  if (signature.name === '音乐音量') return true;
  if (signature.name !== '背景音乐' && signature.name !== '停止音乐') return false;
  const track = signature.parameters.findIndex(parameter => parameter.name === '轨道');
  try {
    const value = argumentText(bindArguments(parts[2], signature.parameters, true).values[track]);
    return !!value && Number(value) !== firstMusicTrack;
  } catch { return false; }
}
