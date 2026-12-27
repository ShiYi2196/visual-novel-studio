import { promises as fs } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { Readable } from 'node:stream';
import path from 'node:path';
import type { NetworkFile } from './network-file-reader';

export function contentType(header: Buffer, file: string): string {
  if (header.subarray(0, 4).equals(Buffer.from([0, 1, 0, 0]))) return 'font/ttf';
  if (header.toString('ascii', 0, 4) === 'OTTO') return 'font/otf';
  if (header.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return 'video/webm';
  if (header.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (header[0] === 255 && header[1] === 216 && header[2] === 255) return 'image/jpeg';
  if (/^GIF8[79]a$/.test(header.toString('ascii', 0, 6))) return 'image/gif';
  if (header.toString('ascii', 0, 4) === 'RIFF') {
    if (header.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
    if (header.toString('ascii', 8, 12) === 'WAVE') return 'audio/wav';
  }
  if (header.toString('ascii', 4, 8) === 'ftyp' && /avif|avis/.test(header.toString('ascii', 8))) return 'image/avif';
  if (header.toString('ascii', 4, 8) === 'ftyp') return 'video/mp4';
  if (header.toString('ascii', 0, 4) === 'OggS') {
    const packet = 27 + header[26];
    const theora = header[packet] === 0x80 && header.toString('ascii', packet + 1, packet + 7) === 'theora';
    return theora || path.extname(file).toLowerCase() === '.ogv' ? 'video/ogg' : 'audio/ogg';
  }
  if (header.toString('ascii', 0, 4) === 'fLaC') return 'audio/flac';
  if (header.toString('ascii', 0, 3) === 'ID3' || (header[0] === 255 && (header[1] & 224) === 224)) return 'audio/mpeg';
  if (path.extname(file).toLowerCase() === '.svg') return 'image/svg+xml';
  return 'application/octet-stream';
}

type AssetReadGuard = (read: (active: AbortSignal) => Promise<number>, signal: AbortSignal) => Promise<number>;

export async function assetResponse(file: string, request: Request, signal: AbortSignal = request.signal, highWaterMark?: number): Promise<Response> {
  const active = signal === request.signal ? signal : AbortSignal.any([signal, request.signal]);
  active.throwIfAborted();
  const handle = await fs.open(file, 'r');
  try {
    active.throwIfAborted();
    const stat = await handle.stat();
    active.throwIfAborted();
    if (!stat.isFile()) throw new Error('素材路径没有指向普通文件。');
    const header = Buffer.alloc(Math.min(64, stat.size));
    await handle.read(header, 0, header.length, 0);
    active.throwIfAborted();
    const { headers, status, start, end } = previewResponseHeaders(header, file, stat.size, request);
    if (status === 416 || request.method === 'HEAD' || stat.size === 0) {
      await handle.close();
      return new Response(null, { status, headers });
    }
    // FileHandle's stream closes the descriptor when playback completes or cancels.
    const body = Readable.toWeb(handle.createReadStream({ start, end, autoClose: true, signal: active, highWaterMark })) as ReadableStream<Uint8Array>;
    return new Response(body, { status, headers });
  } catch (error) {
    await handle.close();
    throw error;
  }
}

export interface CheckedAsset {
  handle: FileHandle;
  file: string;
  header: Buffer;
  size: number;
  verify: () => Promise<void>;
}

function previewResponseHeaders(header: Buffer, file: string, size: number, request: Request) {
  const headers = new Headers({ 'Content-Type': contentType(header, file), 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Accept-Ranges, Content-Length, Content-Range', 'X-Content-Type-Options': 'nosniff' });
  headers.set('Content-Security-Policy', "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; sandbox");
  let start = 0, end = size - 1;
  const range = request.headers.get('range');
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    const suffix = match && !match[1] ? Number(match[2]) : undefined;
    start = suffix !== undefined ? Math.max(0, size - suffix) : Number(match?.[1]);
    end = suffix !== undefined || !match?.[2] ? size - 1 : Math.min(Number(match[2]), size - 1);
    if (!match || (!match[1] && !match[2]) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || start >= size || suffix === 0) {
      headers.set('Content-Range', `bytes */${size}`); headers.set('Content-Length', '0');
      return { headers, status: 416, start, end };
    }
    headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
  }
  headers.set('Content-Length', String(Math.max(0, end - start + 1)));
  return { headers, status: range ? 206 : 200, start, end };
}

type ChunkSource = { close(): Promise<void>; readAt(bytes: Buffer, offset: number, active: AbortSignal): Promise<number> };
function checkedAssetStream(source: ChunkSource, start: number, end: number, signal: AbortSignal, guardRead?: AssetReadGuard) {
  let position = start;
  let closing: Promise<void> | undefined;
  let abort: () => void;
  const cancelled = new AbortController(), active = AbortSignal.any([signal, cancelled.signal]);
  const close = () => {
    signal.removeEventListener('abort', abort);
    cancelled.abort();
    return closing ??= source.close();
  };
  return new ReadableStream<Uint8Array>({
    start(controller) {
      abort = () => { controller.error(signal.reason); void close().catch(() => undefined); };
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
    },
    async pull(controller) {
      try {
        active.throwIfAborted();
        const bytes = Buffer.allocUnsafe(Math.min(256 * 1024, end - position + 1));
        const read = async (current: AbortSignal) => {
          current.throwIfAborted();
          const bytesRead = await source.readAt(bytes, position, current);
          current.throwIfAborted();
          return bytesRead;
        };
        const bytesRead = guardRead ? await guardRead(read, active) : await read(active);
        if (!bytesRead) throw new Error('扩展预览素材在播放时已改变。');
        signal.throwIfAborted();
        if (closing) return;
        position += bytesRead;
        controller.enqueue(bytes.subarray(0, bytesRead));
        if (position > end) {
          await close();
          controller.close();
        }
      } catch (error) {
        controller.error(error);
        await close().catch(() => undefined);
      }
    },
    cancel: close,
  }, { highWaterMark: 0 });
}

export async function checkedAssetResponse(asset: CheckedAsset, request: Request): Promise<Response> {
  try {
    request.signal.throwIfAborted();
    await asset.verify();
    request.signal.throwIfAborted();
    const { headers, status, start, end } = previewResponseHeaders(asset.header, asset.file, asset.size, request);
    if (status === 416 || request.method === 'HEAD' || asset.size === 0) {
      await asset.handle.close();
      return new Response(null, { status, headers });
    }
    return new Response(checkedAssetStream({ close: () => asset.handle.close(), readAt: async (bytes, offset, signal) => {
      const { bytesRead } = await asset.handle.read(bytes, 0, bytes.length, offset); signal.throwIfAborted(); await asset.verify(); return bytesRead;
    } }, start, end, request.signal), { status, headers });
  } catch (error) {
    await asset.handle.close();
    throw error;
  }
}

export async function networkAssetResponse(source: NetworkFile, request: Request, signal: AbortSignal, guardRead: AssetReadGuard): Promise<Response> {
  const active = AbortSignal.any([signal, request.signal]);
  try {
    active.throwIfAborted();
    const header = await source.read(0, Math.min(64, source.size), active);
    active.throwIfAborted();
    const { headers, status, start, end } = previewResponseHeaders(header, source.real, source.size, request);
    if (status === 416 || request.method === 'HEAD' || !source.size) { await source.close(); return new Response(null, { status, headers }); }
    const body = checkedAssetStream({ close: source.close, readAt: async (bytes, offset, current) => (await source.read(offset, bytes.length, current)).copy(bytes) }, start, end, active, guardRead);
    return new Response(body, { status, headers });
  } catch (error) { await source.close(); throw error; }
}

export function assetBufferResponse(bytes: Buffer, file: string, request: Request): Response {
  const { headers, status, start, end } = previewResponseHeaders(bytes.subarray(0, 64), file, bytes.length, request);
  return new Response(status === 416 || request.method === 'HEAD' ? null : new Uint8Array(bytes.subarray(start, end + 1)), { status, headers });
}
