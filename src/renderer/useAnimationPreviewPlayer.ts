import { useEffect, useRef, useState } from 'react';
import { previewAudioAt, previewAudioGain, previewAudioKey, previewClipGain, type PreviewAudioEvent } from '../core/preview-audio';
import type { AssetUrl } from './StageEditor';

export function useAnimationPreviewPlayer(duration: number, events: PreviewAudioEvent[], assetUrl: AssetUrl, revision: unknown) {
  const [time, setTime] = useState(0), [playing, setPlaying] = useState(false), [error, setError] = useState('');
  const current = useRef(time); current.current = time;
  useEffect(() => { setPlaying(false); }, [revision]);
  useEffect(() => { if (current.current > duration) setTime(duration); }, [duration]);
  useEffect(() => {
    if (!playing) return;
    const start = current.current >= duration ? 0 : current.current, epoch = performance.now();
    const tracks = new Map<string, { audio: HTMLAudioElement; event: PreviewAudioEvent }>();
    let frame = 0, active = true;
    const release = (audio: HTMLAudioElement) => { audio.pause(); audio.removeAttribute('src'); audio.load(); };
    const tick = () => {
      if (!active) return;
      const seconds = Math.min(duration, start + (performance.now() - epoch) / 1000), milliseconds = seconds * 1000;
      const sounds = previewAudioAt(events, milliseconds), alive = new Set<string>();
      for (const { source, stop, stopGain } of sounds) {
        if (!source.id) continue;
        const key = previewAudioKey(source) + ':' + source.at;
        alive.add(key);
        let track = tracks.get(key);
        if (!track) {
          const url = assetUrl(source.id); if (!url) continue;
          const audio = new Audio(url);
          audio.loop = !!source.loop;
          const loaded = () => {
            if (!active || tracks.get(key)?.audio !== audio) return;
            const readyTime = Math.min(duration, start + (performance.now() - epoch) / 1000) * 1000;
            const position = Math.max(0, (readyTime - source.at + (source.offset ?? 0)) / 1000);
            if (Number.isFinite(audio.duration) && position >= audio.duration && !audio.loop) return;
            audio.currentTime = audio.loop && audio.duration > 0 ? position % audio.duration : position;
            void audio.play().catch(failure => { if (active && tracks.get(key)?.audio === audio) setError(`音效预览失败：${failure instanceof Error ? failure.message : String(failure)}`); });
          };
          audio.addEventListener('loadedmetadata', loaded, { once: true });
          audio.addEventListener('error', () => { if (active && tracks.get(key)?.audio === audio) setError('无法读取音效，请检查素材文件。'); }, { once: true });
          track = { audio, event: source }; tracks.set(key, track);
        }
        track.audio.volume = Math.max(0, Math.min(1, (source.volume ?? 1) * previewAudioGain(milliseconds, source.at, source.fade ?? 0, stop?.at, stop?.fade, stopGain) * previewClipGain(milliseconds, source)));
      }
      for (const [key, track] of tracks) if (!alive.has(key)) { release(track.audio); tracks.delete(key); }
      setTime(seconds);
      if (seconds >= duration) setPlaying(false);
      else frame = requestAnimationFrame(tick);
    };
    tick();
    return () => { active = false; cancelAnimationFrame(frame); for (const track of tracks.values()) release(track.audio); tracks.clear(); };
  }, [playing, duration, events, assetUrl]);
  return { time, playing, error, seek: (seconds: number) => { setPlaying(false); setTime(Math.min(duration, Math.max(0, seconds))); }, toggle: () => { setError(''); setPlaying(value => !value); } };
}
