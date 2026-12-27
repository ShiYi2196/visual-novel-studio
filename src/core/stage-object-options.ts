import { blueprintMinigameHosts } from './blueprint-minigame-hosts';
import type { BlueprintGraph, Project } from './model';
import { projectStageObjects } from './stage-object-projection';
import { stageObjectId } from './stage-object-schema';

export function stageObjectOptions(project: Project, graph: BlueprintGraph) {
  const hosts = blueprintMinigameHosts(project, graph);
  const games = hosts.length ? hosts : project.minigames;
  const choices = new Set(games.flatMap(game => (game.stageObjects ?? []).map(mount => stageObjectId(mount.target))));
  return projectStageObjects(project).filter(object => choices.has(object.id));
}
