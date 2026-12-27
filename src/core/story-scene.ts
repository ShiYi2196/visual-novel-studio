import type { Project, Scene, StageAction, StoryNode } from './model';

export function hasStorySceneLifecycle(project: Project) {
  return project.scenes.some(scene => scene.objects?.length) || !!project.storyObjects?.some(object => object.components.some(mount => mount.enabled !== false));
}

export function entersStoryScene(node: StoryNode, sceneLifecycle: boolean) {
  return sceneLifecycle || node.kind === 'passage' || node.kind === 'chapterTitle' || node.kind === 'exploration' || node.kind === 'interaction' || node.kind === 'minigame';
}

export function sceneEntryActions(scene?: Scene): StageAction[] {
  const actions = [...scene?.entryActions ?? []];
  if (scene?.blueprintId) actions.push({ kind: 'blueprint', blueprintId: scene.blueprintId });
  return actions;
}
