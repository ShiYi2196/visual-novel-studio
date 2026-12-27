import type { Project } from '../core/model';
import { stageActionCatalog as buildCatalog } from '../core/stage-action-catalog';

export function authoringChoices(project: Project): Project {
  if (!project.blueprints.some(graph => graph.native) && !project.timelinePresets?.some(graph => graph.native) && !project.assets.some(asset => asset.kind === 'script')) return project;
  return { ...project, blueprints: project.blueprints.filter(graph => !graph.native), timelinePresets: project.timelinePresets?.filter(graph => !graph.native),
    assets: project.assets.filter(asset => asset.kind !== 'script') };
}

export function stageActionCatalog(project: Project, hostCharacterId?: string) {
  return buildCatalog(authoringChoices(project), hostCharacterId);
}
