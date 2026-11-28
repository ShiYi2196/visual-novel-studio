import { videoPlaybackState } from '../core/visual-object';

export interface FilmstripFrame { index: number; left: number; width: number; elapsed: number }
export const filmstripBitmapWidth = 144, filmstripBitmapHeight = 81, filmstripFrameLimit = 32;

export function visibleFilmstripFrames(width: number, height: number, duration: number, viewportWidth: number, from: number, to: number): FilmstripFrame[] {
  if (![width, height, duration, viewportWidth, from, to].every(Number.isFinite) || width <= 0 || height <= 0 || duration <= 0 || viewportWidth <= 0) return [];
  const left = Math.max(0, from), right = Math.min(width, to);
  if (right <= left) return [];
  const preferred = Math.max(44, Math.min(96, Math.round(height * 16 / 9)), Math.ceil(viewportWidth / (filmstripFrameLimit - 1)));
  const step = width < preferred * 1.5 || duration <= .25 ? width : preferred;
  const first = Math.floor(left / step), last = Math.min(first + filmstripFrameLimit - 1, Math.ceil(right / step) - 1);
  return Array.from({ length: last - first + 1 }, (_, ordinal) => {
    const index = first + ordinal, start = index * step, size = Math.min(step, width - start);
    return { index, left: start / width, width: size / width, elapsed: index === 0 ? 0 : (start + size / 2) / width * duration };
  });
}

export function filmstripSourceTime(offset: number, duration: number, loop: boolean, elapsed: number, sourceDuration: number) {
  const state = videoPlaybackState({ mediaOffset: offset, duration, loop }, elapsed, sourceDuration);
  return state.active ? state.position : undefined;
}

const sources = new Map<string, { id: number; duration: number }>();
const bitmaps = new Map<string, { time: number; bitmap: HTMLCanvasElement }>();
const queue = new Set<() => void>();
let sourceSerial = 0, busy = 0;

function remember<Key, Value>(cache: Map<Key, Value>, key: Key, value: Value, limit: number) {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > limit) cache.delete(cache.keys().next().value!);
}

function readyVideo(video: HTMLVideoElement, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const finish = (failed: boolean) => {
      for (const event of ['loadeddata', 'seeked', 'canplay', 'error']) video.removeEventListener(event, update);
      signal.removeEventListener('abort', update);
      clearTimeout(timeout);
      if (failed) reject(new Error('视频画格不可用。')); else resolve();
    };
    const update = () => {
      if (signal.aborted || video.error) finish(true);
      else if (!video.seeking && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) finish(false);
    };
    const timeout = setTimeout(() => finish(true), 6000);
    for (const event of ['loadeddata', 'seeked', 'canplay', 'error']) video.addEventListener(event, update);
    signal.addEventListener('abort', update, { once: true });
    update();
  });
}

function snapshot(video: HTMLVideoElement) {
  const canvas = document.createElement('canvas'); canvas.width = filmstripBitmapWidth; canvas.height = filmstripBitmapHeight;
  const context = canvas.getContext('2d'); if (!context) throw new Error('视频画格不可用。');
  const scale = Math.max(canvas.width / video.videoWidth, canvas.height / video.videoHeight);
  const width = canvas.width / scale, height = canvas.height / scale;
  context.drawImage(video, (video.videoWidth - width) / 2, (video.videoHeight - height) / 2, width, height, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export function requestFilmstrip(src: string, offset: number, duration: number, loop: boolean, frames: FilmstripFrame[], paint: (index: number, time: number, sourceDuration: number, bitmap: HTMLCanvasElement) => void) {
  const controller = new AbortController(), { signal } = controller;
  const sample = (source: { id: number; duration: number }, frame: FilmstripFrame) => {
    const time = filmstripSourceTime(offset, duration, loop, frame.elapsed, source.duration);
    if (time === undefined) return;
    const key = source.id + '/' + time.toFixed(6), cached = bitmaps.get(key);
    if (cached) { remember(bitmaps, key, cached, 128); paint(frame.index, cached.time, source.duration, cached.bitmap); return; }
    return { key, time };
  };
  const known = sources.get(src);
  if (known) {
    remember(sources, src, known, 24);
    frames = frames.filter(frame => sample(known, frame));
  }
  const decode = async () => {
    const video = document.createElement('video');
    video.muted = true; video.preload = 'auto'; video.playsInline = true;
    if (src.startsWith('studio-asset:')) video.crossOrigin = 'anonymous';
    try {
      video.src = src;
      await readyVideo(video, signal);
      if (signal.aborted || !Number.isFinite(video.duration) || video.duration <= 0) return;
      const current = sources.get(src), source = current?.duration === video.duration ? current : { id: ++sourceSerial, duration: video.duration };
      remember(sources, src, source, 24);
      for (const frame of frames) {
        if (signal.aborted) break;
        const target = sample(source, frame); if (!target) continue;
        if (Math.abs(video.currentTime - target.time) > .000001) {
          video.currentTime = target.time;
          await readyVideo(video, signal);
        }
        if (signal.aborted) break;
        const sampleTime = video.currentTime, bitmap = snapshot(video); remember(bitmaps, target.key, { time: sampleTime, bitmap }, 128);
        paint(frame.index, sampleTime, source.duration, bitmap);
      }
    } finally { video.pause(); video.removeAttribute('src'); video.load(); }
  };
  const start = () => {
    queue.delete(start);
    busy++;
    void decode().catch(() => {}).finally(() => { busy--; queue.values().next().value?.(); });
  };
  if (frames.length) { if (busy < 2) start(); else queue.add(start); }
  return () => { queue.delete(start); controller.abort(); };
}
