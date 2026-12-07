import { createHash } from 'node:crypto';
import { createWriteStream, promises as fs } from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { PNG } from 'pngjs';
import { maxTimedGifBytes, parseTimedGif, timedGifFrames, type GifClock } from '../core/timed-gif';
import { containedPath } from '../desktop/project-store';
import type { Project } from '../core/model';

export const timedGifDirectory = 'vns-timed-images';

export async function writeTimedGifAssets(project: Project, gameRoot: string, signal?: AbortSignal) {
  const manifest = new Map<string, GifClock & { key: string }>(), byHash = new Map<string, GifClock>();
  const output = containedPath(gameRoot, timedGifDirectory);
  for (const asset of project.assets) {
    if (asset.kind !== 'image' || !/\.gif$/i.test(asset.path)) continue;
    const relative = asset.path.replaceAll('\\', '/');
    if (manifest.has(relative)) continue;
    try {
      signal?.throwIfAborted();
      const file = containedPath(gameRoot, relative);
      if ((await fs.stat(file)).size > maxTimedGifBytes) throw Error('GIF 超过 128 MiB。');
      const bytes = await fs.readFile(file, { signal }), key = createHash('sha256').update(bytes).digest('hex');
      let clock = byHash.get(key);
      if (!clock) {
        const gif = parseTimedGif(bytes), folder = path.join(output, key);
        await fs.mkdir(folder, { recursive: true });
        let index = 0;
        for (const pixels of timedGifFrames(gif)) {
          signal?.throwIfAborted();
          const png = new PNG({ width: gif.width, height: gif.height, deflateLevel: 3 });
          png.data = Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength);
          await pipeline(png.pack(), createWriteStream(path.join(folder, `${index++}.png`), { flags: 'wx' }), { signal });
        }
        clock = { ends: gif.ends, plays: gif.plays }; byHash.set(key, clock);
      }
      manifest.set(relative, { ...clock, key });
    } catch (error) { throw Error(`无法处理 GIF 素材“${asset.name}”：${error instanceof Error ? error.message : error}`, { cause: error }); }
  }
  if (manifest.size) await fs.writeFile(path.join(output, 'index.json'), JSON.stringify(Object.fromEntries(manifest)), { flag: 'wx', signal });
}
