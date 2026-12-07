import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { Project } from '../core/model';
import type { ProjectRecoveryOptions, ProjectRecoverySnapshot, ProjectSession } from '../core/bridge';
import { sameProjectValue } from '../core/project-history';
import { loadProject, prepareProjectRecovery, readStoredProjectRecovery, RecoveryLocationChangedError, serializeProjectRecovery, storedRecoveryProjectId, UnsupportedProjectFormatError, writeProjectRecovery, type PreparedProjectRecovery } from './project-store';
import { assertProjectDiskRevision, recoveryTargetState, removeOwnedProjectRecovery, stillAtProjectRevision } from './project-disk-revision';
import { draftWorkspaceFile, ensureDraftWorkspaceDirectory, legacyDraftWorkspaceFile } from './project-working-directory';

export const projectFileExists = (file: string) => fs.stat(file).then(stat => stat.isFile(), error => {
  if (['ENOENT', 'ENOTDIR'].includes(error.code)) return false;
  throw error;
});

/** Keep recovery separate from movable project folders, including multiple projects. */
export function projectRecoveryFile(userData: string, file: string, projectId?: string): string {
  const key = createHash('sha256').update(path.resolve(file).toLowerCase()).digest('hex');
  const directory = path.join(userData, 'project-recovery', key);
  return path.join(projectId ? path.join(directory, createHash('sha256').update(projectId).digest('hex')) : directory, 'project.vns.json');
}

type RecoveryLocationScope = Pick<ProjectSession, 'project' | 'diskRevision' | 'recoveryStamp'>;

const absent = (error: unknown) => ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '');

async function assertRecoveryTarget(file: string, scope: RecoveryLocationScope): Promise<'create-only' | void> {
  const state = await recoveryTargetState(file, scope.recoveryStamp).catch(() => 'foreign');
  if (state === 'foreign') throw new RecoveryLocationChangedError();
  if (state === 'missing') return 'create-only';
}

async function assertRecoveryPrimary(file: string, scope: RecoveryLocationScope) {
  if (!scope.diskRevision || !await stillAtProjectRevision(file, scope.diskRevision).catch(() => false)) throw new RecoveryLocationChangedError();
}

export async function autosaveAtLocation(file: string | null, project: Project, userData: string, options: ProjectRecoveryOptions = {}, scope?: RecoveryLocationScope) {
  return writeProjectRecoveryAtLocation(file, prepareProjectRecovery(project, options), userData, scope);
}

export async function writeProjectRecoveryAtLocation(file: string | null, prepared: PreparedProjectRecovery, userData: string, scope?: RecoveryLocationScope, independentDraft = false) {
  if (scope && scope.project.id !== prepared.project.id) throw new Error('恢复稿不属于当前工程。');
  if (!file) {
    const legacy = legacyDraftWorkspaceFile(userData);
    const draft = independentDraft && scope?.recoveryStamp?.file !== path.resolve(legacy + '.autosave') ? draftWorkspaceFile(userData, prepared.project.id) : legacy;
    const contents = serializeProjectRecovery(prepared);
    if (draft !== legacy) await ensureDraftWorkspaceDirectory(userData, prepared.project.id);
    return { ...await writeProjectRecovery(draft, contents, draft === legacy, scope && (() => assertRecoveryTarget(draft, scope)), !!scope), locationMissing: undefined };
  }
  const savedAt = Math.max(Date.now(), Math.ceil(scope?.diskRevision?.mtimeMs ?? 0) + 1);
  const contents = serializeProjectRecovery(prepared, savedAt), available = await projectFileExists(file);
  const guard = scope && (async () => { await assertRecoveryPrimary(file, scope); return assertRecoveryTarget(file, scope); });
  if (available) {
    try {
      await guard?.();
      return { ...await writeProjectRecovery(file, contents, false, guard, !!scope), locationMissing: false };
    } catch (error) { if (!(error instanceof RecoveryLocationChangedError) && !absent(error)) throw error; }
  }
  const fallback = projectRecoveryFile(userData, file, scope?.project.id);
  return { ...await writeProjectRecovery(fallback, contents, true, scope && (() => assertRecoveryTarget(fallback, scope)), !!scope), locationMissing: !available || !await projectFileExists(file) };
}

export async function discardOwnedFallbackRecovery(file: string, userData: string, scope: RecoveryLocationScope): Promise<void> {
  const stamp = scope.recoveryStamp;
  if (!stamp) return;
  for (const target of [projectRecoveryFile(userData, file, scope.project.id), projectRecoveryFile(userData, file)]) {
    if (stamp.file === path.resolve(target + '.autosave')) await removeOwnedProjectRecovery(target, stamp);
  }
}

/** Explicitly discarding edits must also discard their crash-recovery copies. */
export async function discardProjectRecovery(file: string | null, userData: string, scope?: RecoveryLocationScope): Promise<void> {
  const remove = (target: string) => fs.rm(target + '.autosave', { force: true }).catch(error => { if (!absent(error)) throw error; });
  if (!file) {
    const legacy = legacyDraftWorkspaceFile(userData);
    if (!scope) await remove(legacy);
    else {
      const draft = draftWorkspaceFile(userData, scope.project.id);
      if (scope.recoveryStamp?.file === path.resolve(draft + '.autosave')) await removeOwnedProjectRecovery(draft, scope.recoveryStamp);
      else await removeOwnedProjectRecovery(legacy, scope.recoveryStamp);
    }
    return;
  }
  const legacy = projectRecoveryFile(userData, file);
  if (!scope) { await remove(file); await remove(legacy); return; }
  const guardedRemove = async (target: string, owner: RecoveryLocationScope, besidePrimary: boolean) => {
    try {
      await removeOwnedProjectRecovery(target, owner.recoveryStamp, besidePrimary ? () => assertRecoveryPrimary(target, owner) : undefined);
    } catch (error) { if (!(error instanceof RecoveryLocationChangedError)) throw error; }
  };
  await guardedRemove(file, scope, true);
  for (const fallback of [legacy, projectRecoveryFile(userData, file, scope.project.id)]) {
    await guardedRemove(fallback, scope, false);
  }
}

export async function recoverProjectAtLocation(file: string, userData: string, expectedId?: string) {
  const fallback = projectRecoveryFile(userData, file);
  const candidates = [file, fallback, ...(expectedId ? [projectRecoveryFile(userData, file, expectedId)] : [])];
  const locations = await Promise.all(candidates.map(async candidate => {
    const recovery = await readStoredProjectRecovery(candidate).catch(() => null);
    return { candidate, recovery: expectedId && storedRecoveryProjectId(recovery) !== expectedId ? null : recovery };
  }));
  const published = (recovery: (typeof locations)[number]['recovery']) => recovery ? Math.min(recovery.savedAt, Number(BigInt(recovery.modified)) / 1e6) : 0;
  locations.sort((left, right) => published(right.recovery) - published(left.recovery) || (right.recovery?.savedAt ?? 0) - (left.recovery?.savedAt ?? 0));
  for (const { candidate, recovery } of locations) {
    try {
      const next = await loadProject(candidate, expectedId, recovery);
      const locationMissing = !await projectFileExists(file);
      return { ...next, path: file, diskRevision: candidate === file ? next.diskRevision : locationMissing ? null : undefined, locationMissing };
    }
    catch (error) { if (error instanceof UnsupportedProjectFormatError) throw error; /* Try the other copy only for an incomplete write. */ }
  }
  throw new Error('没有可用的恢复内容，请重新定位移动后的工程。');
}

export async function loadRelocatedProject(file: string, expectedId?: string) {
  if (!await projectFileExists(file)) throw new Error('请选择移动后的 project.vns.json 工程文件。');
  const next = await loadProject(file, expectedId);
  if (!next.diskRevision) throw new Error('无法核对所选磁盘工程，请重新选择移动后的 project.vns.json。');
  return next;
}

export function recoverySnapshotFromSession(session: ProjectSession): ProjectRecoverySnapshot {
  const projectDirty = session.recovered && session.recoveredProjectDirty !== false;
  return { project: session.project, projectDirty };
}

export function sameRecoverySnapshot(left: ProjectRecoverySnapshot, right: ProjectRecoverySnapshot): boolean {
  return left.projectDirty === right.projectDirty && sameProjectValue(left.project, right.project);
}

export async function continueProjectAtLocation(next: ProjectSession, snapshot: ProjectRecoverySnapshot, previousUndo?: ProjectSession['recoveryUndo']): Promise<ProjectSession> {
  if (!next.path || !next.diskRevision || snapshot.project.id !== next.project.id) throw new Error('无法将恢复内容接续到所选工程。');
  const file = next.path, revision = next.diskRevision;
  const base = next.project;
  const prepared = prepareProjectRecovery(snapshot.project, {
    projectDirty: snapshot.projectDirty || (next.recovered && next.recoveredProjectDirty !== false) || !sameProjectValue(base, snapshot.project),
  });
  const guard = async () => { await assertProjectDiskRevision(file, revision); return assertRecoveryTarget(file, next); };
  const savedAt = Math.max(Date.now(), Math.ceil(revision.mtimeMs) + 1);
  const { recoveryStamp } = await writeProjectRecovery(file, serializeProjectRecovery(prepared, savedAt), false, guard, true);
  const { recoveryUndo: targetUndo, ...target } = next;
  const recoveryUndo = previousUndo?.project.id === prepared.project.id && !sameProjectValue(previousUndo.project, prepared.project) ? previousUndo
    : !sameProjectValue(base, prepared.project) ? { project: base, dirty: next.recovered && next.recoveredProjectDirty !== false } : targetUndo;
  return { ...target, project: prepared.project, recoveredProjectDirty: prepared.projectDirty, recovered: true, recoveryStamp, ...(recoveryUndo ? { recoveryUndo } : {}) };
}
