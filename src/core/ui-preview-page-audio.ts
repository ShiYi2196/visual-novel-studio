import type { UiPageAudio } from './ui-page-media-schema';
import type { PreviewAudioEvent } from './preview-audio';

type Track = { id: string; offset: number; since: number; volume: number; loop: boolean; owner?: number };
type Request = { setting: UiPageAudio; active: boolean; waiting?: number; before?: Track; owns?: number; title: boolean };

export function createUiPreviewPageAudio() {
  const events: PreviewAudioEvent[] = [], requests = new Map<number, Request>();
  let serial = 0, track: Track | undefined;
  const snapshot = (time: number) => track && { ...track, offset: track.offset + time - track.since, since: time };
  const play = (value: Track | undefined, time: number, fade: number) => {
    track = value && { ...value, since: time };
    events.push({ id:track?.id, channel:'music', at:time, loop:track?.loop, volume:track?.volume, offset:track?.offset, fade:fade * 1000 });
    return ++serial;
  };
  const start = (instance: number, request: Request, time: number) => {
    request.before = snapshot(time);
    const { assetId, volume, loop, fadeIn } = request.setting;
    request.owns = play(assetId ? { id:assetId, offset:0, since:time, volume, loop, owner:instance } : undefined, time, fadeIn);
  };
  const end = (instance: number, request: Request, disabled: boolean, time: number) => {
    if (request.owns === undefined) return;
    const mode = disabled ? 'restore' : request.title ? 'stop' : request.setting.onClose;
    for (const child of requests.values()) if (child.before?.owner === instance && mode !== 'keep') child.before = mode === 'restore' ? request.before : undefined;
    if (request.owns === serial && mode !== 'keep') {
      const replacement = mode === 'restore' ? request.before : undefined;
      const revision = play(replacement, time, disabled ? 0 : request.setting.fadeOut), restored = replacement?.owner === undefined ? undefined : requests.get(replacement.owner);
      if (restored) restored.owns = revision;
      if (disabled) request.waiting = revision;
    } else delete request.waiting;
    delete request.owns;
  };
  return {
    events,
    show(instance: number, setting: UiPageAudio, active: boolean, title: boolean, seconds: number) {
      const request: Request = { setting, active, title, waiting:serial }; requests.set(instance, request);
      if (active) start(instance, request, seconds * 1000);
    },
    change(instance: number, active: boolean, seconds: number) {
      const request = requests.get(instance); if (!request || active === request.active) return;
      request.active = active;
      if (!active) end(instance, request, true, seconds * 1000);
      else if (request.waiting === serial) start(instance, request, seconds * 1000);
    },
    close(instance: number, seconds: number) {
      const request = requests.get(instance); if (!request) return;
      end(instance, request, false, seconds * 1000); requests.delete(instance);
    },
    external(id: string | undefined, loop: boolean, seconds: number) {
      serial++; track = id ? { id, loop, offset:0, since:seconds * 1000, volume:1 } : undefined;
    },
  };
}
