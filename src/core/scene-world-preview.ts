import { effectiveScene, type Project, type StageAction } from './model';
import { previewSceneObjects as resolvePreview } from './scene-world';
import { sceneCollider, sceneCollidersOverlap } from './scene-world-geometry';

export function previewSceneObjects(project: Project, sceneId?: string) {
  if (!sceneId) return [];
  const scene = effectiveScene(project, sceneId);
  if (!scene?.objects?.length) return [];
  try {
    return resolvePreview(project, scene);
  } catch {
    return [];
  }
}

function triggerStep(project: Project, sceneId: string | undefined, entering: boolean, occupiedExit?: string) {
  const objects = previewSceneObjects(project, sceneId);
  const movers = occupiedExit ? [] : objects.filter(item => item.speed > 0).map(sceneCollider);
  const changes: Record<string, boolean> = {};
  const actions: StageAction[] = [];
  for (const item of objects) {
    if (item.collision !== 'trigger' || !item.triggerVariableId) continue;
    if (occupiedExit && item.id !== occupiedExit) continue;
    const trigger = sceneCollider(item);
    const inside = !!occupiedExit || movers.some(mover => sceneCollidersOverlap(mover, trigger));
    if (entering || inside) changes[item.triggerVariableId] = entering && inside;
    const blueprintId = entering ? item.enterBlueprintId : item.leaveBlueprintId;
    if (inside && blueprintId) actions.push({ kind: 'blueprint', blueprintId });
  }
  return { changes, actions };
}

export function previewSceneTriggerSteps(project: Project, previous: string | undefined, current: string, occupiedExit?: string) {
  if (previous === current) return [];
  return [triggerStep(project, previous, false, occupiedExit), triggerStep(project, current, true)];
}

export function previewExitSteps(project: Project, sceneId: string, objectId: string, occupiedExit?: string) {
  const entering = triggerStep(project, sceneId, true, objectId);
  return [triggerStep(project, sceneId, false, occupiedExit), entering];
}

export function previewSceneTriggers(project: Project, previous: string | undefined, current: string) {
  const changes: Record<string, boolean> = {};
  for (const step of previewSceneTriggerSteps(project, previous, current)) Object.assign(changes, step.changes);
  return changes;
}
