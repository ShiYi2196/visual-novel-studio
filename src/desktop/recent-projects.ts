import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { RecentProject } from '../core/bridge';
import { atomicWrite, readStoredProjectRecovery, storedRecoveryProjectId, WriteQueue } from './project-store';
import { projectFileExists, projectRecoveryFile } from './project-location';

type StoredRecent = Pick<RecentProject, 'path' | 'name' | 'lastOpenedAt' | 'projectId'> & { recoveryOnly?: true };
const exists = (file: string) => projectFileExists(file).catch(() => false);

export class RecentProjects {
  private queue = new WriteQueue();
  constructor(private file: string) {}
  private async read(): Promise<{ path?: string | null; recentProjects: StoredRecent[] }> {
    let raw: any;
    try { raw = JSON.parse(await fs.readFile(this.file, 'utf8')); } catch { raw = {}; }
    if (!raw || typeof raw !== 'object') raw = {};
    const recentProjects: StoredRecent[] = [];
    const append = (entry: any) => {
      if (typeof entry?.path !== 'string' || !path.isAbsolute(entry.path)) return;
      const file = path.normalize(entry.path), key = file.toLowerCase();
      const projectId = typeof entry.projectId === 'string' && entry.projectId ? entry.projectId : undefined;
      if (recentProjects.length >= 20 || recentProjects.some(item => item.path.toLowerCase() === key && (!projectId || !item.projectId || item.projectId === projectId))) return;
      recentProjects.push({ path: file, name: typeof entry.name === 'string' && entry.name.trim() ? entry.name : path.basename(path.dirname(file)), lastOpenedAt: typeof entry.lastOpenedAt === 'number' && Number.isFinite(entry.lastOpenedAt) ? entry.lastOpenedAt : 0, ...(projectId ? { projectId } : {}), ...(entry.recoveryOnly === true && projectId ? { recoveryOnly: true } : {}) });
    };
    if (Array.isArray(raw.recentProjects)) for (const item of raw.recentProjects) append(item);
    if (raw.path) append({ path: raw.path });
    return { path: typeof raw.path === 'string' ? raw.path : null, recentProjects };
  }
  private async privateRecoveryOwner(item: StoredRecent) {
    const profile = path.dirname(this.file);
    if (item.projectId && await exists(projectRecoveryFile(profile, item.path, item.projectId) + '.autosave')) return item.projectId;
    const legacy = await readStoredProjectRecovery(projectRecoveryFile(profile, item.path)).catch(() => null);
    const owner = storedRecoveryProjectId(legacy);
    return owner && (!item.projectId || owner === item.projectId) ? owner : undefined;
  }
  async list(): Promise<RecentProject[]> {
    const { recentProjects } = await this.read();
    const entries = await Promise.all(recentProjects.map(async ({ recoveryOnly, ...item }): Promise<RecentProject | undefined> => {
      const [available, autosave, backup, privateOwner] = await Promise.all([exists(item.path), exists(item.path + '.autosave'), exists(item.path + '.previous'), this.privateRecoveryOwner(item)]);
      if (recoveryOnly && !privateOwner) return;
      return { ...item, projectId: item.projectId ?? privateOwner, available, recoveryAvailable: !!privateOwner || autosave || backup, privateRecoveryAvailable: !!privateOwner };
    }));
    return entries.filter((entry): entry is RecentProject => !!entry);
  }
  async remember(file: string | null, name: string, projectId?: string, replacedPath?: string) {
    return this.queue.run(async () => {
      const data = await this.read();
      data.path = file;
      if (file) {
        const normalized = path.normalize(file), replacedKey = replacedPath && path.normalize(replacedPath).toLowerCase();
        const retained: StoredRecent[] = [], remaining: StoredRecent[] = [];
        for (const item of data.recentProjects) {
          if (item.path.toLowerCase() === normalized.toLowerCase()) {
            if (item.projectId !== projectId) {
              const owner = await this.privateRecoveryOwner(item);
              if (owner && owner !== projectId) retained.push({ ...item, projectId: owner, recoveryOnly: true });
            }
            continue;
          }
          if (item.path.toLowerCase() === replacedKey) {
            const owner = item.projectId ?? await this.privateRecoveryOwner(item);
            if (!projectId || !owner || owner === projectId) continue;
          }
          remaining.push(item);
        }
        data.recentProjects = [{ path: normalized, name, projectId, lastOpenedAt: Date.now() }, ...retained, ...remaining].slice(0, 20);
      }
      await atomicWrite(this.file, JSON.stringify(data, null, 2));
    });
  }
  async forget(file: string, projectId?: string) {
    return this.queue.run(async () => {
      const data = await this.read(), key = path.normalize(file).toLowerCase();
      const remaining: StoredRecent[] = [];
      for (const item of data.recentProjects) {
        if (item.path.toLowerCase() !== key || (projectId && (item.projectId ?? await this.privateRecoveryOwner(item)) !== projectId)) remaining.push(item);
      }
      data.recentProjects = remaining;
      if (data.path && path.normalize(data.path).toLowerCase() === key && !remaining.some(item => item.path.toLowerCase() === key)) data.path = null;
      await atomicWrite(this.file, JSON.stringify(data, null, 2));
    });
  }
}
