import { parseTimedGif, timedGifFrames, type GifClock } from '../core/timed-gif';

export type GifWorkerReply = { clock: GifClock } | { index: number; blob: Blob } | { index: number; bitmap: ImageBitmap } | { error: string };
const reply = (message: GifWorkerReply) => self.postMessage(message, { transfer: 'bitmap' in message ? [message.bitmap] : [] });
let gif: ReturnType<typeof parseTimedGif>, frames: ReturnType<typeof timedGifFrames>, canvas: OffscreenCanvas, current = -1, desired = -1, busy = false;
const cache = new Map<number, Blob>();
let cachedBytes = 0;
let needsUrl = false;

async function render() {
  if (busy) return;
  busy = true;
  try {
    while (desired >= 0) {
      const index = desired; desired = -1;
      let blob = cache.get(index);
      if (!blob) {
        if (index <= current) { frames = timedGifFrames(gif); current = -1; }
        let pixels: Uint8ClampedArray<ArrayBuffer> | undefined;
        while (current < index) { const frame = frames.next(); if (frame.done) throw Error('GIF 帧不存在。'); pixels = frame.value; current++; }
        canvas.getContext('2d')!.putImageData(new ImageData(pixels!, gif.width, gif.height), 0, 0);
        if (!needsUrl) { reply({ index, bitmap: canvas.transferToImageBitmap() }); continue; }
        blob = await canvas.convertToBlob({ type: 'image/png' });
        cache.set(index, blob); cachedBytes += blob.size;
        while (cache.size > 1 && (cache.size > 60 || cachedBytes > 16 * 1024 * 1024)) { const oldest = cache.keys().next().value!; cachedBytes -= cache.get(oldest)!.size; cache.delete(oldest); }
      }
      reply({ index, blob });
    }
  } catch (error) { reply({ error: String(error) }); }
  finally { busy = false; }
}

self.onmessage = ({ data }: MessageEvent<{ bytes: ArrayBuffer; needsUrl: boolean } | number>) => {
  try {
    if (typeof data === 'number') { desired = data; void render(); return; }
    needsUrl = data.needsUrl;
    gif = parseTimedGif(new Uint8Array(data.bytes)); frames = timedGifFrames(gif); canvas = new OffscreenCanvas(gif.width, gif.height);
    reply({ clock: { ends: gif.ends, plays: gif.plays } });
  } catch (error) { reply({ error: String(error) }); }
};
