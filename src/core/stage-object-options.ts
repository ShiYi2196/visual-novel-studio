import type { BlueprintGraph, Project } from './model';
import { projectStageObjects } from './stage-object-projection';
import { stageObjectId } from './stage-object-schema';

export function stageObjectOptions(project: Project, graph: BlueprintGraph) {
  const scoped = project.minigames.filter(game => game.blueprintId === graph.id || !!graph.uiPageId && game.uiPageId === graph.uiPageId);
  const all = scoped.length ? scoped : project.minigames;
  const choices = new Set(all.flatMap(game => (game.stageObjects ?? []).map(mount => stageObjectId(mount.target))));
  return projectStageObjects(project).filter(object => choices.has(object.id));
}
