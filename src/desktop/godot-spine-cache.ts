import { promises as fs } from 'node:fs';
import path from 'node:path';

export type SpineFrame = { page: number; offset: number; vertices: number; indices: number }[];
type Entry = { mesh: Buffer; frames: SpineFrame[]; size: number };

const limit = 32 * 1024 * 1024;

export class GodotSpineCache {
  private readonly entries = new Map<string, Entry>();
  private used = 0;
  private owner = '';
  private revision = 0;
  hits = 0;

  get generation() { return this.revision; }

  select(projectId: string, directory: string): void {
    const owner = JSON.stringify([projectId, path.resolve(directory)]);
    if (this.owner !== owner) this.clear();
    this.owner = owner;
  }

  clear(): void {
    this.entries.clear();
    this.used = 0;
    this.owner = '';
    this.hits = 0;
    this.revision++;
  }

  async restore(key: string, file: string, signal: AbortSignal) {
    signal.throwIfAborted();
    const entry = this.entries.get(key);
    if (!entry) return;
    await fs.writeFile(file, entry.mesh, { flag: 'wx', signal });
    signal.throwIfAborted();
    if (this.entries.get(key) === entry) {
      this.entries.delete(key);
      this.entries.set(key, entry);
      this.hits++;
    }
    return structuredClone(entry.frames);
  }

  remember(key: string, mesh: Buffer, frames: SpineFrame[]) {
    if (this.entries.has(key)) return;
    const size = mesh.length + frames.reduce((total, frame) => total + 64 + frame.length * 96, 0);
    if (size > limit) return;
    for (const [oldKey, entry] of this.entries) {
      if (this.used + size <= limit && this.entries.size < 4) break;
      this.entries.delete(oldKey);
      this.used -= entry.size;
    }
    this.entries.set(key, { mesh: Buffer.from(mesh), frames: structuredClone(frames), size });
    this.used += size;
  }
}
