import { actorKey } from './actor-instance';
import type { performanceTimeline } from './performance-timeline';
import { musicTrackChannel } from './music-tracks';

type AudioKeys = { prefixes: string[]; assets: Set<string | undefined>; music: Set<string> };

export function timelinePreviewFilter(model: Pick<ReturnType<typeof performanceTimeline>, 'clips' | 'actionsByNode'>, hiddenTracks: string[], soloTracks: string[]) {
  const isolated = soloTracks.length > 0;
  if (!hiddenTracks.length && !isolated) return;
  const hidden = new Set(hiddenTracks), solo = new Set(soloTracks);
  const trackVisible = (id: string) => !hidden.has(id) && (!isolated || solo.has(id));
  const hiddenAudio: AudioKeys = { prefixes: [], assets: new Set(), music: new Set() }, visibleAudio: AudioKeys = { prefixes: [], assets: new Set(), music: new Set() };
  const history: { at: number; visible: boolean; actor?: string }[] = [];
  for (const clip of model.clips) {
    const visible = trackVisible(clip.trackId), audio = visible ? visibleAudio : hiddenAudio;
    for (const action of model.actionsByNode.get(clip.nodeId) ?? []) {
      if (action.kind === 'background') history.push({ at: clip.at, visible });
      else if (action.kind === 'show') history.push({ at: clip.at, visible, actor: actorKey(action) });
      else if (action.kind === 'audioClip') audio.prefixes.push('clip:' + action.instanceId);
      else if (action.kind === 'music') audio.music.add(`${musicTrackChannel(action.track)}:${action.assetId}`);
      else if (action.kind === 'sound') audio.assets.add(action.assetId);
    }
  }
  history.sort((first, second) => first.at - second.at);
  const hasAudio = (audio: AudioKeys, key: string, assetId?: string) => audio.music.has(`${key}:${assetId}`) || key === `music:${assetId}` && audio.music.has(key) || audio.assets.has(assetId) || audio.prefixes.some(prefix => key.startsWith(prefix));
  const boundary = (time: number) => {
    let start = 0, end = history.length;
    while (start < end) {
      const middle = Math.floor((start + end) / 2);
      if (history[middle].at <= time) start = middle + 1; else end = middle;
    }
    return start;
  };
  const scene = (count: number) => {
    let backgroundVisible = !isolated;
    const actors = new Map<string, boolean>();
    for (let index = 0; index < count; index++) {
      const event = history[index];
      if (event.actor === undefined) backgroundVisible = event.visible;
      else actors.set(event.actor, event.visible);
    }
    return { backgroundVisible, actorVisible: (characterId: string, instanceId?: string) => actors.get(actorKey({ characterId, instanceId })) ?? !isolated };
  };
  return { isolated, trackVisible, boundary, scene, audioEnabled: (key: string, assetId?: string) => !hasAudio(hiddenAudio, key, assetId) && (!isolated || hasAudio(visibleAudio, key, assetId)) };
}
