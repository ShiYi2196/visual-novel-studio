import type { renderAudioCopy } from '../core/asset-audio-edit';
import { ownAssetAudioPreview, releaseAssetAudioPreview } from './asset-audio-preview-owner';

type AudioCopy = { key: string; result: Pick<ReturnType<typeof renderAudioCopy>, 'bytes' | 'duration'> };
type Track = { key: string; url: string; start: number; cancel?: () => void; ready: boolean };

export function createAssetAudioPlayback(player: HTMLAudioElement, timeoutMs = 15000) {
  let track: Track | undefined;
  let disposed = false;
  const pause = () => { player.pause(); releaseAssetAudioPreview(player); };
  const reset = () => {
    const previous = track;
    track = undefined;
    previous?.cancel?.();
    pause();
    player.removeAttribute('src');
    player.load();
    if (previous) URL.revokeObjectURL(previous.url);
  };
  return {
    pause,
    reset,
    dispose() { disposed = true; reset(); },
    position() { return track?.ready ? track.start + player.currentTime : undefined; },
    seek(position: number) { if (track?.ready) player.currentTime = Math.max(0, Math.min(player.duration, position - track.start)); },
    async play(copy: AudioCopy, start: number, position: number) {
      if (disposed) throw new DOMException('音频编辑已关闭', 'AbortError');
      let requested = track;
      try {
        if (!requested?.ready || requested.key !== copy.key || player.error || player.readyState < 1) {
          reset();
          requested = { key: copy.key, url: URL.createObjectURL(new Blob([copy.result.bytes], { type: 'audio/wav' })), start, ready: false };
          track = requested;
          const loading = requested;
          await new Promise<void>((resolve, reject) => {
            const clear = () => {
              clearTimeout(timeout);
              loading.cancel = undefined;
              player.removeEventListener('loadedmetadata', loaded);
              player.removeEventListener('error', failed);
            };
            const loaded = () => { clear(); loading.ready = true; resolve(); };
            const failed = () => { clear(); reject(new Error('无法试听此音频副本，请重试。')); };
            const timeout = setTimeout(failed, timeoutMs);
            loading.cancel = () => { clear(); reject(new DOMException('音频试听已取消', 'AbortError')); };
            player.addEventListener('loadedmetadata', loaded, { once: true });
            player.addEventListener('error', failed, { once: true });
            try { player.src = loading.url; player.load(); }
            catch (error) { clear(); reject(error); }
          });
        }
        if (disposed || track !== requested) throw new DOMException('音频试听已取消', 'AbortError');
        const offset = position >= start + copy.result.duration - .001 ? 0 : Math.max(0, position - start);
        player.currentTime = Math.min(offset, copy.result.duration);
        ownAssetAudioPreview(player);
        await player.play();
      } catch (error) {
        if (track === requested) reset();
        throw error;
      }
    },
  };
}
