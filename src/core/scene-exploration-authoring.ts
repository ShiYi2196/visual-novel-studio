import { explorationExitLimit, makeId, type ExplorationNode, type Project } from './model';
import { addStoryParameter } from './parameter-sets';
import { addSceneObject, defaultSceneTraits, previewSceneObjects, sceneWorldLimits, type SceneTraits } from './scene-world';
import { sceneCollider, sceneColliderFits, sceneCollidersOverlap } from './scene-world-geometry';

export function prepareExplorationScene(project: Project, sceneId: string): Project {
  const scene = project.scenes.find(item => item.id === sceneId);
  if (!scene) throw new Error('场景已不存在，请重新选择。');
  const objects = previewSceneObjects(project, scene);
  const occupied = objects.filter(object => object.collision !== 'none' || object.speed > 0).map(sceneCollider);
  const size = Math.max(1, Math.min(72, Math.floor(Math.min(project.width, project.height) / 10)));
  let next = project;

  function place(name: string, overrides: Partial<SceneTraits>, columns: number[]) {
    const id = makeId('sceneobject');
    for (const row of [.5, .25, .75]) {
      for (const column of columns) {
        const horizontal = Math.min(sceneWorldLimits.coordinate, project.width * column);
        const vertical = Math.min(sceneWorldLimits.coordinate, project.height * row);
        const object = { id, name, x: horizontal, y: vertical, overrides };
        const collider = sceneCollider({ ...defaultSceneTraits(), ...overrides, ...object,
          worldX: horizontal, worldY: vertical, worldScale: 1, worldRotation: 0 });
        if (!sceneColliderFits(project, collider) || occupied.some(other => sceneCollidersOverlap(collider, other))) continue;
        next = addSceneObject(next, sceneId, object);
        occupied.push(collider);
        return;
      }
    }
    throw new Error('找不到合适的位置放置「' + name + '」，请手动添加并调整位置。');
  }

  if (!objects.some(object => !object.parentId && object.speed > 0)) {
    const speed = Math.max(1, Math.min(sceneWorldLimits.speed, Math.round(project.width / 4)));
    place('玩家', { width: size, height: size, speed, layer: 1 }, [.25, .5, .75]);
  }
  if (!objects.some(object => object.collision === 'trigger')) {
    next = { ...next, variables: [...next.variables] };
    const triggerVariableId = addStoryParameter(next, '进入出口触发区', 'boolean');
    place('出口触发区', { width: size * 1.5, height: size * 2, color: '#27B887', collision: 'trigger', triggerVariableId }, [.75, .5, .25]);
  }
  return next;
}

export function setExplorationTrigger(project: Project, node: ExplorationNode, objectId: string, exitId?: string) {
  const scene = project.scenes.find(item => item.id === node.sceneId);
  const trigger = scene && previewSceneObjects(project, scene).find(object => object.id === objectId && object.collision === 'trigger');
  if (!trigger) throw new Error('请选择本场景的触发区。');
  if (node.exits.some(exit => exit.id !== exitId && exit.objectId === objectId)) throw new Error('此触发区已用作其他出口。');
  if (exitId !== undefined) {
    const exit = node.exits.find(item => item.id === exitId);
    if (!exit) throw new Error('出口已不存在，请重新选择。');
    exit.objectId = trigger.id;
    return exit.id;
  }
  if (node.exits.length >= explorationExitLimit) throw new Error('每个自由探索节点最多可以设置 ' + explorationExitLimit + ' 个出口。');
  const id = makeId('exit');
  node.exits.push({ id, name: trigger.name, objectId: trigger.id });
  return id;
}
