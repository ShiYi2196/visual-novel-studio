import type { AudioSource } from './audio-source-schema';
import type { PreviewAudioEvent } from './preview-audio';

export interface AudioPlaybackClaim { owner: string; revision: number }
export interface AudioPlaybackRequest extends AudioPlaybackClaim {
  playbackRevision: number;
  sourceId: string; assetId: string; mixer: AudioSource['mixer']; loop: boolean; background?: boolean;
  volume: number; position: number; at: number; paused: boolean; ended: boolean; fadeIn: number; fadeOut: number; elapsed: number; started: boolean;
}
export interface AudioPlayOptions { assetId?: string; restart?: boolean; loop?: boolean; volume?: number; fadeIn?: number }
export interface AudioSourceReport extends AudioPlaybackClaim { sourceId: string; assetId: string; status: 'started' | 'completed' | 'failed' }

export function createAudioSourcePlayback() {
  const requests = new Map<string, AudioPlaybackRequest>();
  const events: PreviewAudioEvent[] = [];
  const previousPlayback = new Map<string, AudioPlaybackRequest>();
  let revision = 0;
  const owns = (sourceId: string, claim?: AudioPlaybackClaim) => {
    const request = requests.get(sourceId);
    return request && (!claim || request.owner === claim.owner && request.revision === claim.revision) ? request : undefined;
  };
  const emit = (request: AudioPlaybackRequest, at: number, stop: boolean, fade: number) => events.push({
    id: stop ? undefined : request.assetId, channel: request.mixer === 'ambient' ? 'sound' : request.mixer,
    key: request.background ? 'music' : 'audio:' + request.sourceId, at: at * 1000, offset: request.position * 1000,
    loop: request.loop, volume: request.volume, fade: fade * 1000, fadeElapsed: request.elapsed * 1000, mixer: request.mixer,
    audioSource: { sourceId: request.sourceId, owner: request.owner, revision: request.revision, playbackRevision: request.playbackRevision },
  });
  return {
    requests, events,
    play(sourceId: string, owner: string, source: AudioSource, at: number, options: AudioPlayOptions = {}) {
      const assetId = options.assetId || source.assetId;
      if (!assetId) throw new Error('音频播放组件尚未选择素材。');
      const loop = options.loop ?? source.loop, volume = options.volume ?? source.volume, fade = options.fadeIn ?? source.fadeIn;
      if (!Number.isFinite(at) || at < 0 || typeof loop !== 'boolean' || !Number.isFinite(volume) || volume < 0 || volume > 1 || !Number.isFinite(fade) || fade < 0) throw new Error('音频播放参数无效。');
      const previous = requests.get(sourceId);
      const same = !options.restart && previous?.owner === owner && previous.assetId === assetId && previous.loop === loop && previous.volume === volume && previous.fadeIn === fade && previous.fadeOut === source.fadeOut && !previous.ended;
      if (same && !previous.paused) return previous;
      const nextRevision = ++revision;
      const request: AudioPlaybackRequest = { sourceId, owner, revision: nextRevision, playbackRevision: same ? previous.playbackRevision : nextRevision, assetId, mixer: source.mixer, background: source.background, loop, volume,
        position: same ? previous.position : 0,
        at, paused: false, ended: false, fadeIn: same ? previous.fadeIn : fade, fadeOut: source.fadeOut, elapsed: same ? previous.elapsed : 0, started: false };
      const accepted = previousPlayback.get(sourceId) ?? previous;
      if (accepted && !accepted.ended) previousPlayback.set(sourceId, accepted);
      requests.set(sourceId, request); emit(request, at, false, request.fadeIn); return request;
    },
    pause(sourceId: string, paused: boolean, at: number, claim?: AudioPlaybackClaim) {
      if (typeof paused !== 'boolean' || !Number.isFinite(at) || at < 0) throw new Error('音频暂停参数无效。');
      const previous = owns(sourceId, claim);
      if (!previous || previous.ended || previous.paused === paused) return previous;
      const delta = previous.paused || !previous.started ? 0 : Math.max(0, at - previous.at);
      const request = { ...previous, revision: ++revision, paused, started: false, position: previous.position + delta, elapsed: previous.elapsed + delta, at };
      requests.set(sourceId, request); emit(request, at, paused, paused ? 0 : request.fadeIn); return request;
    },
    stop(sourceId: string, at: number, fade?: number, claim?: AudioPlaybackClaim) {
      const request = owns(sourceId, claim); if (!request) return false;
      fade ??= request.fadeOut;
      if (!Number.isFinite(at) || at < 0 || !Number.isFinite(fade) || fade < 0) throw new Error('音频停止参数无效。');
      previousPlayback.delete(sourceId);
      requests.delete(sourceId); emit(request, at, true, request.paused ? 0 : fade); return true;
    },
    close(owner: string, at: number) {
      for (const [sourceId, request] of requests) if (request.owner === owner) { requests.delete(sourceId); previousPlayback.delete(sourceId); emit(request, at, true, request.paused ? 0 : request.fadeOut); }
    },
    report(report: AudioSourceReport, at: number) {
      const request = owns(report.sourceId, report);
      if (!request || request.assetId !== report.assetId || request.ended || request.paused || report.status === 'completed' && request.loop) return false;
      const previous = previousPlayback.get(report.sourceId);
      previousPlayback.delete(report.sourceId);
      if (report.status === 'started') {
        if (request.started) return false;
        const started = { ...request, at, started: true };
        requests.set(request.sourceId, started); emit(started, at, false, started.fadeIn); return true;
      }
      if (report.status === 'failed' && previous && previous.owner === request.owner) {
        requests.set(report.sourceId, previous);
        emit(previous, at, true, 0);
        if (!previous.paused) {
          const delta = Math.max(0, at - previous.at);
          const resumed = { ...previous, position: previous.position + delta, elapsed: previous.elapsed + delta, at };
          requests.set(report.sourceId, resumed); emit(resumed, at, false, resumed.fadeIn);
        }
        return true;
      }
      requests.set(request.sourceId, { ...request, ended: true });
      emit(request, at, true, 0); return true;
    },
    holdBackground(at: number) {
      const previous = [...requests.values()].find(request => request.background && !request.ended);
      const delta = previous && previous.started && !previous.paused ? Math.max(0, at - previous.at) : 0;
      const before = previous && { ...previous, position: previous.position + delta, elapsed: previous.elapsed + delta, at };
      const held = before && { ...before, paused: true, revision: ++revision };
      if (held) { requests.set(held.sourceId, held); emit(held, at, true, 0); }
      const claim = revision;
      return { active: () => held ? requests.get(held.sourceId) === held : ![...requests.values()].some(request => request.background && request.revision > claim), release(time: number) {
        if (!before || !held || requests.get(held.sourceId) !== held) return;
        const resumed = { ...before, revision: ++revision, at: time, started: false };
        requests.set(resumed.sourceId, resumed); if (!resumed.paused) emit(resumed, time, false, resumed.fadeIn);
      } };
    },
  };
}
