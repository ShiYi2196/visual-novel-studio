import type { UiScriptBehavior } from './behavior-script-schema';
import type { Project, UiComponent } from './model';
import { uiContentMatches } from './project-format';

function* nonPageComponentMounts(project: Project, graphId: string): IterableIterator<UiScriptBehavior> {
  for (const object of project.storyObjects ?? []) for (const behavior of object.components) {
    if (behavior.graphId === graphId) yield behavior;
  }
  for (const game of project.minigames) for (const object of game.stageObjects ?? []) {
    for (const behavior of object.components) if (behavior.graphId === graphId) yield behavior;
  }
  for (const object of project.gameRuntime?.objects ?? []) for (const { behavior } of object.components) {
    if (behavior?.graphId === graphId) yield behavior;
  }
}

export function editableComponentMounts(project: Project, graphId: string): UiScriptBehavior[] {
  const mounts = new Set<UiScriptBehavior>();
  const add = (components: readonly UiComponent[]) => {
    for (const component of components) for (const behavior of component.scriptBehaviors ?? []) {
      if (behavior.graphId === graphId) mounts.add(behavior);
    }
  };
  add(project.ui.components);
  for (const instance of project.ui.instances ?? []) add(instance.components);
  for (const page of project.ui.customPages ?? []) add(page.components);
  for (const prefab of project.ui.prefabs ?? []) add(prefab.components);
  for (const instance of project.ui.prefabInstances ?? []) add(instance.baseline.components);
  for (const behavior of nonPageComponentMounts(project, graphId)) mounts.add(behavior);
  return [...mounts];
}

export function hasComponentMounts(project: Project, graphId: string): boolean {
  return uiContentMatches(project, host => !!host.scriptBehaviors?.some(behavior => behavior.definition && behavior.graphId === graphId))
    || !nonPageComponentMounts(project, graphId).next().done;
}
