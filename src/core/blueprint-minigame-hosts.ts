import type { BlueprintGraph, Project } from './model';

export function blueprintMinigameHosts(project: Pick<Project, 'minigames'>, graph: Pick<BlueprintGraph, 'id' | 'uiPageId' | 'componentDefinition'>) {
  return project.minigames.filter(game =>
    game.blueprintId === graph.id ||
    !!graph.uiPageId && game.uiPageId === graph.uiPageId ||
    !!graph.componentDefinition && game.stageObjects?.some(mount => mount.components.some(component => component.graphId === graph.id))
  );
}
