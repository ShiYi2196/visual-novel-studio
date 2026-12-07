import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { ProjectSession } from '../core/bridge';
import type { Project } from '../core/model';
import { readStoredProjectRecovery, storedRecoveryProjectId } from './project-store';

const draftFileName = 'draft.vns.json';
const draftRoot = (userData: string) => path.join(userData, 'draft-workspaces');
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';

export function draftWorkspaceDirectory(userData: string, projectId: string): string {
  const identity = createHash('sha256').update(projectId).digest('hex');
  return path.join(draftRoot(userData), identity);
}

export function projectWorkingDirectory(userData: string, session: Pick<ProjectSession, 'path' | 'project'>, project: Pick<Project, 'id'>): string | undefined {
  if (session.project.id !== project.id) return;
  return session.path ? path.dirname(session.path) : draftWorkspaceDirectory(userData, project.id);
}

export const legacyDraftWorkspaceFile = (userData: string) => path.join(userData, draftFileName);
export const draftWorkspaceFile = (userData: string, projectId: string) => path.join(draftWorkspaceDirectory(userData, projectId), draftFileName);

async function ensurePlainDirectory(directory: string) {
  await fs.mkdir(directory).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; });
  const info = await fs.lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('本机草稿目录不可用。');
}

export async function ensureDraftWorkspaceParent(userData: string) {
  await fs.mkdir(userData, { recursive: true });
  await ensurePlainDirectory(draftRoot(userData));
}

export async function ensureDraftWorkspaceDirectory(userData: string, projectId: string) {
  await ensureDraftWorkspaceParent(userData);
  await ensurePlainDirectory(draftWorkspaceDirectory(userData, projectId));
}

export async function latestDraftWorkspace(userData: string) {
  const legacy = legacyDraftWorkspaceFile(userData);
  const root = draftRoot(userData);
  const info = await fs.lstat(root).catch(error => { if (!missing(error)) throw error; });
  const entries = info?.isDirectory() && !info.isSymbolicLink() ? await fs.readdir(root, { withFileTypes: true }) : [];
  const candidates = [legacy, ...entries.filter(entry => entry.isDirectory() && /^[a-f0-9]{64}$/u.test(entry.name)).map(entry => path.join(root, entry.name, draftFileName))];
  const times = await Promise.all(candidates.map(async file => {
    const sidecar = await fs.lstat(file + '.autosave').catch(() => undefined);
    return { file, modified: sidecar?.isFile() ? sidecar.mtimeMs : 0 };
  }));
  let latest: { file: string; recovery: NonNullable<Awaited<ReturnType<typeof readStoredProjectRecovery>>>; projectId: string; name: string; priority: number } | undefined;
  for (const { file, modified } of times.sort((left, right) => right.modified - left.modified)) {
    if (!modified || latest && modified < latest.priority - 1) break;
    try {
      const recovery = await readStoredProjectRecovery(file);
      const projectId = storedRecoveryProjectId(recovery);
      if (!recovery || !projectId || file !== legacy && file !== draftWorkspaceFile(userData, projectId)) continue;
      const project = recovery.project as Project;
      if (typeof project.name !== 'string') continue;
      const priority = Math.min(recovery.savedAt, Number(BigInt(recovery.modified)) / 1e6);
      if (!latest || priority > latest.priority) latest = { file, recovery, projectId, name: project.name, priority };
    } catch { continue; }
  }
  return latest;
}
