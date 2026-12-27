import { componentIdentitySchema } from './component-v2-schema';
import { explorationExitLimit, type ExplorationNode, type Project } from './model';
import { resolveSceneObjects, type ResolvedSceneEntity } from './scene-world';

export function explorationProblems(project: Project, node: ExplorationNode): string[] {
  const label = `自由探索节点「${node.name || node.id}」`;
  const scene = project.scenes.find(item => item.id === node.sceneId);
  if (!scene) return [`${label}所属的场景已不存在。`];

  let objects: ResolvedSceneEntity[];
  try {
    objects = resolveSceneObjects(project, scene);
  } catch (error) {
    return [error instanceof Error ? error.message : `${label}的场景对象无效。`];
  }

  const problems: string[] = [];
  if (!objects.some(object => !object.parentId && object.speed > 0)) {
    problems.push(`${label}所在的场景「${scene.name}」至少需要一个可移动的根对象，请设置大于 0 的移动速度。`);
  }
  if (!node.exits.length) return problems;
  if (node.exits.length > explorationExitLimit) problems.push(`${label}最多可以设置 ${explorationExitLimit} 个出口。`);

  const byId = new Map(objects.map(object => [object.id, object]));
  const targets = new Set(project.nodes.map(item => item.id));
  const ports = new Set<string>();
  const triggers = new Set<string>();
  for (const [index, exit] of node.exits.entries()) {
    const name = exit.name.trim();
    const location = name ? `${label}的出口「${name}」` : `${label}的第 ${index + 1} 个出口`;
    if (!name) problems.push(`${location}名称不能为空。`);
    if (!componentIdentitySchema.safeParse(exit.id).success) problems.push(`${location}的端口标识无效。`);
    else if (ports.has(exit.id)) problems.push(`${location}的端口标识重复。`);
    ports.add(exit.id);

    const object = byId.get(exit.objectId);
    if (!object) problems.push(`${location}引用的触发区已不存在或属于其他场景，请选择本场景的触发区。`);
    else if (object.collision !== 'trigger') problems.push(`${location}引用的对象「${object.name}」未设为触发器。`);
    else if (triggers.has(object.id)) problems.push(`${location}重复使用了触发区「${object.name}」，同一节点的每个触发区只能用作一个出口。`);
    triggers.add(exit.objectId);

    if (!exit.target) problems.push(`${location}尚未连接后续剧情。`);
    else if (!targets.has(exit.target)) problems.push(`${location}连接的后续剧情节点已不存在。`);
  }
  return problems;
}
