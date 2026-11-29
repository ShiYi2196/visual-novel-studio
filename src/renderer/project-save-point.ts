import type { ProjectSession } from '../core/bridge';
import type { Project } from '../core/model';

export interface ProjectSavePoint {
  project: Project | null;
  sha256?: string;
}

export function relocatedSavePoint(previous: ProjectSavePoint, submitted: Project, session: ProjectSession): ProjectSavePoint {
  const sha256 = session.diskRevision?.sha256;
  if (!session.path) return { project: null };
  if (!session.recovered || session.recoveredProjectDirty === false) return { project: submitted, sha256 };
  const knownBaseline = sha256 && sha256 === previous.sha256 && previous.project !== submitted;
  return { project: knownBaseline ? previous.project : null, sha256 };
}
