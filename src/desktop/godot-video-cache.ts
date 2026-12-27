import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { GodotVideoInfo } from './godot-video';

type Entry = { bytes: Buffer; video: GodotVideoInfo; size: number };

export class GodotVideoCache {
  private readonly entries = new Map<string, Entry>();
  private used = 0;
  private owner = '';

  constructor(private readonly limit = 64 * 1024 * 1024) {}

  select(projectId: string, directory: string) {
    const owner = JSON.stringify([projectId, path.resolve(directory)]);
    if (this.owner !== owner) this.clear();
    this.owner = owner;
  }

  clear() {
    this.entries.clear();
    this.used = 0;
    this.owner = '';
  }

  async restore(key: string, output: string, signal: AbortSignal) {
    signal.throwIfAborted();
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    this.entries.set(key, entry);
    await fs.writeFile(output, entry.bytes, { flag: 'wx', signal });
    return structuredClone(entry.video);
  }

  async remember(key: string, output: string, video: GodotVideoInfo, signal: AbortSignal) {
    signal.throwIfAborted();
    const owner = this.owner;
    const stat = await fs.stat(output).catch(() => undefined);
    if (!stat?.isFile()) return;
    const size = stat.size + video.frames.length * 8;
    if (!stat.size || size > this.limit) return;
    const bytes = await fs.readFile(output, { signal }).catch(() => undefined);
    signal.throwIfAborted();
    if (bytes?.length !== stat.size || this.owner !== owner || this.entries.has(key)) return;
    for (const [oldKey, entry] of this.entries) {
      if (this.used + size <= this.limit && this.entries.size < 32) break;
      this.entries.delete(oldKey);
      this.used -= entry.size;
    }
    this.entries.set(key, { bytes, video: structuredClone(video), size });
    this.used += size;
  }
}
