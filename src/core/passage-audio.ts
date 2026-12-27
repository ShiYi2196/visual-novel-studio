import { applyAudioClipInputs, createAudioClip, type AudioClip } from './audio-clip';
import type { PreviewSelection, PreviewStage } from './line-preview';
import { actionSchema, type Project, type StageAction, type StoryLine } from './model';
import { firstMusicTrack, validMusicTrack } from './music-track-id';
import { previewAudioAt, type PreviewAudioEvent } from './preview-audio';
import { applyStoryAssetDrop, storyAssetLine } from './story-asset-drop';

type ClipEdit = Partial<Pick<AudioClip, 'duration' | 'offset' | 'volume' | 'fadeIn' | 'fadeOut' | 'wait'>>;
type SoundAction = Extract<StageAction, { kind: 'sound' | 'audioClip' }>;
type SoundChange =
  | { kind: 'sound'; assetId?: string }
  | { kind: 'trimSound'; assetId: string; duration: number }
  | { kind: 'clip'; instanceId: string; patch: ClipEdit }
  | { kind: 'wholeSound'; instanceId: string };

export type PassageAudioChange = SoundChange
  | { kind: 'voice'; assetId?: string }
  | { kind: 'music'; track?: number; assetId?: string }
  | { kind: 'stopMusic'; track?: number }
  | { kind: 'loop'; track?: number; value: boolean }
  | { kind: 'fade'; track?: number; seconds: number }
  | { kind: 'musicVolume'; track?: number; volume?: number; fade?: number };

type MusicAction = Extract<StageAction, { kind: 'music' | 'stopMusic' }>;

export function passageMusicTracks(line: StoryLine, stage: PreviewStage) {
  const tracks = new Map<number, { assetId?: string; volume?: number }>([[firstMusicTrack, {}]]);
  const ensure = (track: number) => {
    if (!tracks.has(track)) tracks.set(track, {});
    return tracks.get(track)!;
  };
  const events: PreviewAudioEvent[] = stage.audio ?? (stage.musicId ? [{ id: stage.musicId, channel: 'music', at: 0 }] : []);
  for (const { source, stop } of previewAudioAt(events, 0)) {
    if (!stop && source.channel === 'music' && !source.key) ensure(source.musicTrack ?? firstMusicTrack).assetId = source.id;
  }
  for (const event of events) {
    if (event.at <= 0 && event.channel === 'music' && !event.key && event.volumeChange) ensure(event.musicTrack ?? firstMusicTrack).volume = event.volumeChange.to;
  }
  for (const action of line.actions) {
    if (action.kind === 'music' || action.kind === 'stopMusic' || action.kind === 'musicVolume') ensure(action.track ?? firstMusicTrack);
  }
  return tracks;
}

export function passageAudio(line: StoryLine, track = firstMusicTrack) {
  const music = line.actions.filter((action): action is MusicAction => (action.kind === 'music' || action.kind === 'stopMusic') && (action.track ?? firstMusicTrack) === track);
  const volumes = line.actions.filter((action): action is Extract<StageAction, { kind: 'musicVolume' }> => action.kind === 'musicVolume' && (action.track ?? firstMusicTrack) === track);
  const sounds = line.actions.filter((action): action is SoundAction => action.kind === 'sound' || action.kind === 'audioClip' && action.bus === 'sound');
  const composite = line.actions.some(action => ['blueprint', 'effect', 'linePerformance', 'characterFeature'].includes(action.kind));
  return {
    music: music[0] as MusicAction | undefined,
    volume: volumes[0] as typeof volumes[number] | undefined,
    sound: sounds[0] as typeof sounds[number] | undefined,
    musicLocked: composite || music.length > 1,
    volumeLocked: composite || volumes.length > 1,
    soundLocked: composite || sounds.length > 1,
    voiceId: line.voiceId,
  };
}

function changedSound(project: Project, sound: SoundAction | undefined, change: SoundChange): SoundAction | undefined {
  if (change.kind === 'sound' || change.kind === 'trimSound') {
    if (change.assetId === undefined) return;
    const asset = project.assets.find(item => item.id === change.assetId && item.kind === 'audio');
    if (!asset) throw new Error('这段音频已不可用，请重新选择。');
    if (sound?.kind === 'audioClip') throw new Error('请先恢复整段再更换音效。');
    if (change.kind === 'sound') return { kind: 'sound', assetId: asset.id };
    if (sound?.assetId !== asset.id) throw new Error('本句音效已更换，请重新截取。');
    if (!Number.isFinite(change.duration) || change.duration <= 0) throw new Error('无法读取有效的音效时长。');
    return createAudioClip(asset.id, asset.name, change.duration);
  }
  if (sound?.kind !== 'audioClip' || change.instanceId !== sound.instanceId) throw new Error('本句音效片段已更换，请重新选择。');
  if (change.kind === 'wholeSound') return { kind: 'sound', assetId: sound.assetId };
  const next = { ...sound };
  for (const key of ['duration', 'offset', 'volume', 'fadeIn', 'fadeOut'] as const) {
    const value = change.patch[key];
    if (value !== undefined) next[key] = value;
  }
  if (change.patch.wait !== undefined) next.wait = change.patch.wait;
  const parsed = actionSchema.safeParse(next);
  if (!parsed.success || parsed.data.kind !== 'audioClip') throw new Error('请检查音效片段的时间和音量。');
  const clip = applyAudioClipInputs(parsed.data, {});
  if (clip.duration <= 0) throw new Error('截取起点应早于素材末尾，时长应大于零。');
  clip.fadeIn = Math.min(clip.duration, clip.fadeIn);
  clip.fadeOut = Math.min(clip.duration, clip.fadeOut);
  return clip;
}

export function changePassageAudio(project: Project, selection: PreviewSelection, change: PassageAudioChange) {
  const line = storyAssetLine(project, selection);
  if (!line) throw new Error('找不到要设置声音的对白，请重新选择。');
  if (change.kind === 'voice') {
    if (change.assetId === undefined) delete line.voiceId;
    else applyStoryAssetDrop(project, selection, change.assetId, { kind: 'voice' });
    return;
  }
  const track = 'track' in change ? change.track ?? firstMusicTrack : firstMusicTrack;
  if (!validMusicTrack(track)) throw new Error('背景音乐轨道需要填写从 1 开始的整数。');
  const target = track === firstMusicTrack ? {} : { track };
  const { music, volume, sound, musicLocked, volumeLocked, soundLocked } = passageAudio(line, track);
  const editingSound = change.kind === 'sound' || change.kind === 'trimSound' || change.kind === 'clip' || change.kind === 'wholeSound';
  if (editingSound ? soundLocked : change.kind === 'musicVolume' ? volumeLocked : musicLocked) {
    throw new Error('这句有组合演出或多条声音指令，请在对白上方逐条调整。');
  }
  const replace = (previous?: StageAction, next?: StageAction) => {
    const index = previous ? line.actions.indexOf(previous) : line.actions.findIndex(action => action.kind === 'startDialogue');
    if (next) line.actions.splice(index === -1 ? line.actions.length : index, previous ? 1 : 0, next);
    else if (previous) line.actions.splice(index, 1);
  };
  if (editingSound) {
    replace(sound, changedSound(project, sound, change));
  } else if (change.kind === 'musicVolume') {
    if (change.volume === undefined) {
      if (change.fade !== undefined) throw new Error('请先设置音乐音量，再调整渐变。');
      replace(volume);
      return;
    }
    const fade = change.fade ?? volume?.fade ?? 0;
    if (!Number.isFinite(change.volume) || change.volume < 0 || change.volume > 1) throw new Error('背景音乐音量需要在 0% 到 100% 之间。');
    if (!Number.isFinite(fade) || fade < 0) throw new Error('音量渐变需要填写非负秒数。');
    if (volume) Object.assign(volume, { volume: change.volume, fade });
    else replace(undefined, { kind: 'musicVolume', volume: change.volume, fade, ...target });
  } else if (change.kind === 'fade') {
    if (!music || !Number.isFinite(change.seconds) || change.seconds < 0) throw new Error('请先设置音乐，再选择有效的渐变时长。');
    music.fade = change.seconds;
  } else if (change.kind === 'loop') {
    if (music?.kind !== 'music') throw new Error('请先在本句设置背景音乐。');
    music.loop = change.value;
  } else if (change.kind === 'stopMusic') {
    if (music?.kind !== 'stopMusic') replace(music, { kind: 'stopMusic', fade: .5, ...target });
  } else {
    const { assetId } = change;
    if (assetId !== undefined && !project.assets.some(asset => asset.id === assetId && asset.kind === 'audio')) throw new Error('这段音频已不可用，请重新选择。');
    if (!assetId) replace(music);
    else if (music?.kind === 'music') music.assetId = assetId;
    else replace(music, { kind: 'music', assetId, loop: true, fade: 0, ...target });
  }
}
