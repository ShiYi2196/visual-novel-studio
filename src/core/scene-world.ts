import { z } from 'zod';
import { componentIdentitySchema } from './component-v2-schema';
import type { Project, Scene, Variable } from './model';
import { requireProjectFormat, sceneWorldFormat } from './project-format';
import { defaultMovement, sceneMovementSchema, type SceneMovement } from './scene-movement';
import { sceneChildTransform, sceneCollider, sceneColliderFits, sceneCollidersOverlap, sceneLocalPoint } from './scene-world-geometry';

export { sceneLocalPoint };

export const sceneWorldLimits = {
  name: 80, coordinate: 100000, size: 16384, layer: 4096, speed: 10000,
  rotation: 360, minScale: 0.01, maxScale: 100, movers: 16,
  objects: 512, prefabs: 256, depth: 32, totalObjects: 8192,
} as const;

const limits = sceneWorldLimits;
const nameSchema = z.string().regex(/^[^\x00-\x1f\x7f]+$/).trim().min(1).max(limits.name);
const positionSchema = z.number().finite().min(-limits.coordinate).max(limits.coordinate);
const sizeSchema = z.number().finite().min(1).max(limits.size);
const triggerBlueprintSchema = z.union([componentIdentitySchema, z.literal('')]).optional();
export const sceneTraitsSchema = z.strictObject({
  width: sizeSchema, height: sizeSchema, color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  rotation: z.number().finite().min(-limits.rotation).max(limits.rotation).optional(),
  scale: z.number().finite().min(limits.minScale).max(limits.maxScale).optional(),
  assetId: componentIdentitySchema.optional(),
  layer: z.number().int().min(-limits.layer).max(limits.layer),
  speed: z.number().finite().min(0).max(limits.speed),
  control: z.enum(['scene', 'arrows', 'wasd', 'ijkl']).optional(),
  collision: z.enum(['none', 'solid', 'trigger']),
  shape: z.enum(['box', 'circle']).optional(),
  triggerVariableId: componentIdentitySchema.optional(),
  enterBlueprintId: triggerBlueprintSchema,
  leaveBlueprintId: triggerBlueprintSchema,
});
export const scenePrefabSchema = z.strictObject({ id: componentIdentitySchema, name: nameSchema, traits: sceneTraitsSchema });
export const sceneEntitySchema = z.strictObject({
  id: componentIdentitySchema, name: nameSchema,
  parentId: componentIdentitySchema.optional(), prefabId: componentIdentitySchema.optional(),
  x: positionSchema, y: positionSchema, overrides: sceneTraitsSchema.partial(),
});
export const sceneObjectsSchema = z.array(sceneEntitySchema).max(limits.objects);
export const scenePrefabsSchema = z.array(scenePrefabSchema).max(limits.prefabs);
export type SceneTraits = z.infer<typeof sceneTraitsSchema>;
export type SceneEntity = z.infer<typeof sceneEntitySchema>;
export type ScenePrefab = z.infer<typeof scenePrefabSchema>;
export type ResolvedSceneEntity = Omit<SceneEntity, 'overrides'> & SceneTraits & {
  worldX: number; worldY: number; worldRotation: number; worldScale: number;
};

export function defaultSceneTraits(): SceneTraits {
  return { width: 100, height: 100, color: '#4C8DFF', layer: 0, speed: 0, collision: 'none' };
}

export function sceneTriggerVariables(project: Project): Variable[] {
  const groups = new Set(['parameters_story']);
  for (const group of project.parameterSets ?? []) {
    if (group.kind === 'story') groups.add(group.id);
    else groups.delete(group.id);
  }
  return project.variables.filter(variable => variable.type === 'boolean' && typeof variable.initial === 'boolean' && variable.source === undefined
    && groups.has(variable.parameterSetId ?? 'parameters_story') && componentIdentitySchema.safeParse(variable.id).success);
}

export function sceneTriggerProtection(project: Project, variableId: string): string | undefined {
  const prefab = project.scenePrefabs?.find(item => item.traits.triggerVariableId === variableId);
  if (prefab) return `场景预制体「${prefab.name}」的触发器正在使用此参数，请先更换或解除触发绑定`;
  for (const scene of project.scenes) {
    const object = scene.objects?.find(item => item.overrides.triggerVariableId === variableId);
    if (object) return `场景「${scene.name}」的对象「${object.name}」已绑定此开关，请先更换或解除触发绑定`;
  }
}

export function sceneTriggerReferences(project: Project, variableId: string) {
  const prefabs = project.scenePrefabs ?? [];
  const definitions = prefabs.filter(prefab => prefab.traits.triggerVariableId === variableId);
  const objects: { scene: Scene; object: SceneEntity; inherited: boolean }[] = [];
  const occupied = new Set<string>();
  const byId = new Map(prefabs.map(prefab => [prefab.id, prefab]));
  for (const scene of project.scenes) {
    if (!scene.objects?.length) continue;
    const targets: string[] = [];
    for (const object of scene.objects) {
      const prefab = object.prefabId ? byId.get(object.prefabId) : undefined;
      const overrides = object.overrides;
      const collision = overrides.collision ?? prefab?.traits.collision;
      const target = overrides.triggerVariableId ?? prefab?.traits.triggerVariableId;
      if (collision !== 'trigger' || !target) continue;
      targets.push(target);
      if (target === variableId) objects.push({ scene, object, inherited: overrides.triggerVariableId === undefined });
    }
    if (targets.includes(variableId)) for (const target of targets) occupied.add(target);
  }
  return { definitions, objects, occupied };
}

const fieldHints: Record<string, string> = {
  id: '标识无效', name: `名称需为 1～${limits.name} 个字符，且不能含控制字符`,
  x: `横坐标应在 ±${limits.coordinate} 像素以内`, y: `纵坐标应在 ±${limits.coordinate} 像素以内`,
  width: `宽度应为 1～${limits.size} 像素`, height: `高度应为 1～${limits.size} 像素`,
  rotation: `旋转角度应在 ±${limits.rotation} 度以内`, scale: `缩放应为 ${limits.minScale * 100}%～${limits.maxScale * 100}%`,
  control: '移动控制方式无效', shape: '碰撞形状无效',
  enterBlueprintId: '进入蓝图标识无效', leaveBlueprintId: '离开蓝图标识无效',
  color: '颜色应使用 #RRGGBB 格式', layer: `图层应为 -${limits.layer}～${limits.layer} 的整数`,
  speed: `移动速度应为 0～${limits.speed} 像素/秒`, collision: '碰撞方式无效',
  parentId: '父对象标识无效', prefabId: '预制体标识无效', assetId: '图片素材标识无效',
  triggerVariableId: '触发参数标识无效', traits: '缺少完整的预制属性', overrides: '覆盖属性无效',
};

function readSceneData<Data>(schema: z.ZodType<Data>, value: unknown, label: string): Data {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const index = issue.path[0];
  const where = typeof index === 'number' ? `${label}第 ${index + 1} 项` : label;
  if (issue.code === 'unrecognized_keys') throw new Error(`${where}包含不支持的字段「${issue.keys.join('、')}」。`);
  const hint = fieldHints[String(issue.path.at(-1))] ?? '数据格式无效';
  throw new Error(`${where}的${hint}。`);
}

interface SceneContext {
  ids: Set<string>;
  images: Set<string>;
  triggers: Set<string>;
  prefabs: Map<string, ScenePrefab>;
}

function reserveId(context: SceneContext, id: string, label: string) {
  if (context.ids.has(id)) throw new Error(`${label}的标识「${id}」重复。`);
  context.ids.add(id);
}

const triggerBindings = ['triggerVariableId', 'enterBlueprintId', 'leaveBlueprintId'] as const;

function clearTriggerBindings(traits: Partial<SceneTraits>, explicit?: Partial<SceneTraits>) {
  for (const key of triggerBindings) {
    if (explicit?.[key] === undefined) delete traits[key];
  }
}

function checkTraits(context: SceneContext, traits: SceneTraits, label: string) {
  if (traits.assetId && !context.images.has(traits.assetId)) throw new Error(`${label}引用的图片素材不存在或类型不符。`);
  if (traits.speed > 0 && traits.collision !== 'none') throw new Error(`${label}可移动，碰撞方式必须为「无」。`);
  if (traits.collision === 'trigger') {
    if (!traits.triggerVariableId || !context.triggers.has(traits.triggerVariableId)) {
      throw new Error(`${label}的触发器需要绑定一个可写的开关类型故事参数。`);
    }
  } else if (triggerBindings.some(key => traits[key] !== undefined)) {
    throw new Error(`${label}只有设为触发器时才能绑定触发参数或进出蓝图。`);
  }
}

function sceneContext(project: Project): SceneContext {
  if (project.scenePrefabs && project.scenePrefabs.length > limits.prefabs) throw new Error(`每个作品最多有 ${limits.prefabs} 个场景预制体。`);
  const context: SceneContext = {
    ids: new Set([project.id]),
    images: new Set(project.assets.filter(asset => asset.kind === 'image').map(asset => asset.id)),
    triggers: new Set(sceneTriggerVariables(project).map(variable => variable.id)),
    prefabs: new Map(),
  };
  for (const asset of project.assets) reserveId(context, asset.id, `素材「${asset.name}」`);
  for (const variable of project.variables) reserveId(context, variable.id, `参数「${variable.name}」`);
  for (const scene of project.scenes) reserveId(context, scene.id, `场景「${scene.name}」`);
  for (const group of [project.chapters, project.nodes, project.characters, project.storyGroups, project.textPresets,
    project.parameterSets, project.blueprints, project.timelinePresets, project.effects, project.minigames, project.gamePresets,
    project.editorPages, project.storyObjects, project.gameRuntime?.objects, project.ui.components, project.ui.customPages, project.ui.prefabs,
    project.ui.instances, project.ui.animations, project.ui.prefabInstances, project.ui.flowStyles, project.contentBrowser?.folders]) {
    for (const item of group ?? []) context.ids.add(item.id);
  }
  for (const host of [...(project.storyObjects ?? []), ...(project.gameRuntime?.objects ?? [])]) {
    for (const component of host.components) context.ids.add(component.id);
  }
  const prefabs = project.scenePrefabs === undefined ? [] : readSceneData(scenePrefabsSchema, project.scenePrefabs, '场景预制体');
  for (const prefab of prefabs) {
    const label = `场景预制体「${prefab.name}」`;
    reserveId(context, prefab.id, label);
    checkTraits(context, prefab.traits, label);
    context.prefabs.set(prefab.id, prefab);
  }
  return context;
}

function definedTraits(values: Partial<SceneTraits>): Partial<SceneTraits> {
  const result = { ...values };
  for (const key of Object.keys(result) as (keyof SceneTraits)[]) {
    if (result[key] === undefined) delete result[key];
  }
  return result;
}

function mergedTraits(base: SceneTraits, overrides: Partial<SceneTraits>): SceneTraits {
  const traits = { ...base, ...definedTraits(overrides) };
  if (traits.collision !== 'trigger' && base.collision === 'trigger') clearTriggerBindings(traits, overrides);
  return traits;
}

function resolveObjects(context: SceneContext, scene: Scene): ResolvedSceneEntity[] {
  const label = `场景「${scene.name}」`;
  if (scene.objects === undefined) return [];
  if (!Array.isArray(scene.objects)) throw new Error(`${label}的场景对象列表无效。`);
  if (scene.objects.length > limits.objects) throw new Error(`${label}最多有 ${limits.objects} 个场景对象。`);
  const objects = readSceneData(sceneObjectsSchema, scene.objects, label + '的对象');
  const byId = new Map<string, ResolvedSceneEntity>();
  const children = new Map<string, ResolvedSceneEntity[]>();
  const triggers = new Set<string>();
  let movers = 0;
  for (const { overrides, ...object } of objects) {
    const owner = `${label}的对象「${object.name}」`;
    reserveId(context, object.id, owner);
    const prefab = object.prefabId ? context.prefabs.get(object.prefabId) : undefined;
    if (object.prefabId && !prefab) throw new Error(`${owner}引用的场景预制体已不存在。`);
    const traits = mergedTraits(prefab?.traits ?? defaultSceneTraits(), overrides);
    checkTraits(context, traits, owner);
    if (traits.speed > 0) {
      if (object.parentId) throw new Error(`${owner}是子对象，仅根对象可以移动。`);
      movers++;
      if (movers > limits.movers) throw new Error(`${label}最多有 ${limits.movers} 个可移动对象，请检查「${object.name}」的移动速度。`);
    }
    if (traits.triggerVariableId) {
      if (triggers.has(traits.triggerVariableId)) throw new Error(`${owner}与同一场景的其他触发器重复绑定了故事参数。`);
      triggers.add(traits.triggerVariableId);
    }
    const resolved = {
      ...object, ...traits, worldX: object.x, worldY: object.y,
      worldRotation: traits.rotation ?? 0, worldScale: traits.scale ?? 1,
    };
    byId.set(object.id, resolved);
    if (object.parentId) {
      const siblings = children.get(object.parentId) ?? [];
      siblings.push(resolved);
      children.set(object.parentId, siblings);
    }
  }

  function placeChildren(parent: ResolvedSceneEntity, depth: number, moving: boolean) {
    const group = children.get(parent.id);
    if (!group) return;
    children.delete(parent.id);
    for (const child of group) {
      const owner = `${label}的对象「${child.name}」`;
      if (depth >= limits.depth) throw new Error(`${owner}的层级不能超过 ${limits.depth} 层。`);
      if (moving && child.collision !== 'none') throw new Error(`${owner}跟随可移动对象，不能附加碰撞或触发器。`);
      Object.assign(child, sceneChildTransform(parent, child));
      const extent = Math.hypot(child.width, child.height) * child.worldScale / 2;
      const reach = Math.max(Math.abs(child.worldX), Math.abs(child.worldY)) + extent;
      if (!Number.isFinite(Math.fround(reach)) || Math.fround(child.worldScale) === 0) {
        throw new Error(`${owner}的世界坐标或缩放超出运行范围，请调整父级缩放。`);
      }
      placeChildren(child, depth + 1, moving);
    }
  }
  for (const object of byId.values()) {
    if (!object.parentId) placeChildren(object, 1, object.speed > 0);
    else if (!byId.has(object.parentId)) throw new Error(`${label}的对象「${object.name}」的父对象不存在，请选择同场景中的对象。`);
  }
  const unplaced = children.values().next().value?.[0];
  if (unplaced) throw new Error(`${label}的对象「${unplaced.name}」的父子层级存在循环。`);
  return [...byId.values()];
}

export function previewSceneObjects(project: Project, scene: Scene): ResolvedSceneEntity[] {
  if (scene.objects === undefined || Array.isArray(scene.objects) && !scene.objects.length) return [];
  const context = sceneContext(project);
  let total = scene.objects?.length ?? 0;
  for (const other of project.scenes) {
    if (other.id === scene.id || !other.objects?.length) continue;
    total += other.objects.length;
    if (total > limits.totalObjects) throw new Error(`每个作品最多有 ${limits.totalObjects} 个场景对象。`);
    for (const object of other.objects) {
      if (context.prefabs.has(object.id)) throw new Error(`场景「${other.name}」中对象「${object.name}」的标识与预制体重复。`);
      context.ids.add(object.id);
    }
  }
  return resolveObjects(context, scene);
}

export function sceneSpawnProblem(project: Pick<Project, 'width' | 'height'>, objects: readonly ResolvedSceneEntity[]): string | undefined {
  const movers = objects.filter(object => object.speed > 0);
  if (!movers.length) return;
  const solids = objects.filter(object => object.collision === 'solid').map(sceneCollider);
  for (const mover of movers) {
    const collider = sceneCollider(mover);
    if (!sceneColliderFits(project, collider)) {
      return `可移动对象「${mover.name}」的出生位置超出画布，请将整个碰撞形状放在画布内。`;
    }
    const obstacle = solids.find(solid => sceneCollidersOverlap(collider, solid));
    if (obstacle) return `可移动对象「${mover.name}」的出生位置与实体「${obstacle.object.name}」重叠，请调整位置或尺寸。`;
  }
}

export function resolveSceneObjects(project: Project, scene: Scene): ResolvedSceneEntity[] {
  const objects = previewSceneObjects(project, scene);
  const problem = sceneSpawnProblem(project, objects);
  if (problem) throw new Error(`场景「${scene.name}」的${problem}`);
  return objects;
}

export function sceneWorldProblems(project: Project, options?: { checkSpawn: boolean }) {
  const problems: { path: (string | number)[]; message: string }[] = [];
  if (project.scenePrefabs === undefined && project.scenes.every(scene => scene.objects === undefined)) return problems;
  let context: SceneContext;
  try {
    context = sceneContext(project);
  } catch (error) {
    problems.push({ path: ['scenePrefabs'], message: error instanceof Error ? error.message : '场景预制体无效。' });
    return problems;
  }
  let total = 0;
  for (const [index, scene] of project.scenes.entries()) {
    if (scene.objects === undefined) continue;
    const path = ['scenes', index, 'objects'];
    total += scene.objects?.length ?? 0;
    if (total > limits.totalObjects) {
      problems.push({ path, message: `每个作品最多有 ${limits.totalObjects} 个场景对象。` });
      break;
    }
    try {
      const objects = resolveObjects(context, scene);
      const problem = options?.checkSpawn && sceneSpawnProblem(project, objects);
      if (problem) problems.push({ path, message: `场景「${scene.name}」的${problem}` });
    } catch (error) {
      problems.push({ path, message: error instanceof Error ? error.message : '场景对象无效。' });
    }
  }
  return problems;
}

function sceneForEdit(project: Project, sceneId: string): Scene {
  const scene = project.scenes.find(item => item.id === sceneId);
  if (!scene) throw new Error('场景已不存在，请重新选择。');
  return scene;
}

function objectForEdit(scene: Scene, objectId: string): SceneEntity {
  const object = scene.objects?.find(item => item.id === objectId);
  if (!object) throw new Error(`场景「${scene.name}」中的对象已不存在，请重新选择。`);
  return object;
}

export function sceneObjectForEdit(project: Project, sceneId: string, objectId: string): SceneEntity {
  return objectForEdit(sceneForEdit(project, sceneId), objectId);
}

export function prefabForEdit(project: Project, prefabId: string): ScenePrefab {
  const prefab = project.scenePrefabs?.find(item => item.id === prefabId);
  if (!prefab) throw new Error('场景预制体已不存在，请重新选择。');
  return prefab;
}

function checkedEdit(candidate: Project, editedScene?: Scene): Project {
  if (editedScene) previewSceneObjects(candidate, editedScene);
  else {
    const [problem] = sceneWorldProblems(candidate);
    if (problem) throw new Error(problem.message);
  }
  requireProjectFormat(candidate, sceneWorldFormat(candidate));
  return candidate;
}

export function updateSceneMovement(project: Project, sceneId: string, movement: SceneMovement): Project {
  const scene = sceneForEdit(project, sceneId);
  const input = sceneMovementSchema.safeParse(movement);
  if (!input.success) throw new Error('请为移动方向选择四个不同的字母，并检查手柄和屏幕摇杆设置。');
  const edited: Scene = { ...scene, movement: input.data };
  if (input.data.keyboard === defaultMovement.keyboard && input.data.pointer === defaultMovement.pointer && input.data.gamepad === defaultMovement.gamepad) {
    delete edited.movement;
  }
  return checkedEdit({ ...project, scenes: project.scenes.map(item => item === scene ? edited : item) }, edited);
}

function replaceObjects(project: Project, scene: Scene, objects: SceneEntity[]): Project {
  const edited = { ...scene, objects };
  if (!objects.length) delete edited.movement;
  return checkedEdit({ ...project, scenes: project.scenes.map(item => item === scene ? edited : item) }, edited);
}

function protectExplorationExit(project: Project, scene: Scene, object: SceneEntity) {
  for (const node of project.nodes) {
    if (node.kind !== 'exploration' || node.sceneId !== scene.id) continue;
    const exit = node.exits.find(item => item.objectId === object.id);
    if (exit) {
      throw new Error(`场景「${scene.name}」的对象「${object.name}」正用作自由探索节点「${node.name}」的出口「${exit.name || exit.id}」，请先更换触发区或移除该出口。`);
    }
  }
}

function replaceObject(project: Project, scene: Scene, object: SceneEntity): Project {
  const previous = objectForEdit(scene, object.id);
  const collisionChanged = previous.overrides.collision !== object.overrides.collision || previous.prefabId !== object.prefabId;
  if (collisionChanged && snapshotTraits(project, previous).collision === 'trigger' && snapshotTraits(project, object).collision !== 'trigger') {
    protectExplorationExit(project, scene, previous);
  }
  return replaceObjects(project, scene, scene.objects!.map(item => item.id === object.id ? object : item));
}

function availableName(items: readonly { name: string }[], base: string): string {
  const names = new Set(items.map(item => item.name));
  let name = base;
  let index = 2;
  while (names.has(name)) {
    const suffix = ` ${index++}`;
    name = base.slice(0, limits.name - suffix.length) + suffix;
  }
  return name;
}

function patchTraits(current: Partial<SceneTraits>, patch: Partial<SceneTraits>, inheritedCollision: SceneTraits['collision'] = 'none') {
  const next = definedTraits({ ...current, ...patch });
  if (Object.hasOwn(patch, 'collision') && (patch.collision ?? inheritedCollision) !== 'trigger') clearTriggerBindings(next, patch);
  return next;
}

const newObjectSchema = sceneEntitySchema.partial({ name: true, x: true, y: true, overrides: true });
const objectPatchSchema = sceneEntitySchema.pick({ name: true, x: true, y: true, overrides: true }).partial();
const prefabPatchSchema = z.strictObject({ name: nameSchema.optional(), traits: sceneTraitsSchema.partial().optional() });

export function addSceneObject(project: Project, sceneId: string, input: z.infer<typeof newObjectSchema>): Project {
  const scene = sceneForEdit(project, sceneId);
  const data = readSceneData(newObjectSchema, input, '新增场景对象');
  const prefab = data.prefabId ? prefabForEdit(project, data.prefabId) : undefined;
  const objects = scene.objects ?? [];
  const object: SceneEntity = {
    ...data,
    name: data.name ?? availableName(objects, prefab?.name ?? '场景对象'),
    x: data.x ?? (data.parentId ? 0 : project.width / 2),
    y: data.y ?? (data.parentId ? 0 : project.height / 2),
    overrides: definedTraits(data.overrides ?? {}),
  };
  return replaceObjects(project, scene, [...objects, object]);
}

export function updateSceneObject(project: Project, sceneId: string, objectId: string, patch: z.infer<typeof objectPatchSchema>): Project {
  const scene = sceneForEdit(project, sceneId);
  const object = objectForEdit(scene, objectId);
  const data = readSceneData(objectPatchSchema, patch, '场景对象');
  const prefab = object.prefabId ? prefabForEdit(project, object.prefabId) : undefined;
  return replaceObject(project, scene, {
    ...object, name: data.name ?? object.name, x: data.x ?? object.x, y: data.y ?? object.y,
    overrides: data.overrides ? patchTraits(object.overrides, data.overrides, prefab?.traits.collision) : object.overrides,
  });
}

function snapToLocalBounds(value: number, minimum: number, maximum: number) {
  const bound = Math.max(minimum, Math.min(value, maximum));
  return Math.abs(value - bound) <= Number.EPSILON * 32 * Math.abs(bound) ? bound : value;
}

function atParent(object: SceneEntity, current: ResolvedSceneEntity, parent?: ResolvedSceneEntity): SceneEntity {
  const point = sceneLocalPoint(parent, current.worldX, current.worldY);
  const next = {
    ...object, overrides: { ...object.overrides },
    x: snapToLocalBounds(point.x, -limits.coordinate, limits.coordinate),
    y: snapToLocalBounds(point.y, -limits.coordinate, limits.coordinate),
  };
  if (parent) next.parentId = parent.id;
  else delete next.parentId;
  const degrees = current.worldRotation - (parent?.worldRotation ?? 0);
  const rotation = Math.abs(degrees) > limits.rotation ? degrees % 360 : degrees;
  const scale = snapToLocalBounds(current.worldScale / (parent?.worldScale ?? 1), limits.minScale, limits.maxScale);
  if (Math.abs(rotation - (current.rotation ?? 0)) > Number.EPSILON * limits.rotation * limits.depth) next.overrides.rotation = rotation;
  if (Math.abs(scale - (current.scale ?? 1)) > Number.EPSILON * 32 * scale) next.overrides.scale = scale;
  return next;
}

export function reparentSceneObject(project: Project, sceneId: string, objectId: string, parentId?: string): Project {
  const scene = sceneForEdit(project, sceneId);
  const object = objectForEdit(scene, objectId);
  if (object.parentId === parentId) return project;
  const resolved = previewSceneObjects(project, scene);
  const current = resolved.find(item => item.id === objectId)!;
  const parent = resolved.find(item => item.id === parentId);
  if (parentId !== undefined && !parent) throw new Error('请选择同一场景中存在的父对象。');
  return replaceObject(project, scene, atParent(object, current, parent));
}

export function removeSceneObject(project: Project, sceneId: string, objectId: string): Project {
  const scene = sceneForEdit(project, sceneId);
  const object = objectForEdit(scene, objectId);
  protectExplorationExit(project, scene, object);
  if (project.storyObjects?.some(({ target }) => target.kind === 'scene' && target.sceneId === sceneId && target.entityId === objectId)) {
    throw new Error(`场景「${scene.name}」的对象「${object.name}」仍挂有在场组件，请先解除挂载再删除。`);
  }
  const remaining = scene.objects!.filter(item => item.id !== objectId);
  if (!remaining.some(item => item.parentId === objectId)) return replaceObjects(project, scene, remaining);
  const resolved = new Map(previewSceneObjects(project, scene).map(item => [item.id, item]));
  const parent = object.parentId ? resolved.get(object.parentId) : undefined;
  const promoted = remaining.map(item => item.parentId === objectId
    ? atParent(item, resolved.get(item.id)!, parent) : item);
  return replaceObjects(project, scene, promoted);
}

export function addScenePrefab(project: Project, prefab: ScenePrefab): Project {
  const data = readSceneData(scenePrefabSchema, prefab, '新增场景预制体');
  return checkedEdit({ ...project, scenePrefabs: [...(project.scenePrefabs ?? []), data] });
}

function clearInheritedTriggerBindings(project: Project, scene: Scene, prefabId: string): Scene {
  let changed = false;
  const objects = scene.objects?.map(object => {
    if (object.prefabId !== prefabId || object.overrides.collision !== undefined) return object;
    protectExplorationExit(project, scene, object);
    if (!triggerBindings.some(key => object.overrides[key] !== undefined)) return object;
    const overrides = { ...object.overrides };
    clearTriggerBindings(overrides);
    changed = true;
    return { ...object, overrides };
  });
  return changed ? { ...scene, objects } : scene;
}

export function updateScenePrefab(project: Project, prefabId: string, patch: z.infer<typeof prefabPatchSchema>): Project {
  const prefab = prefabForEdit(project, prefabId);
  const data = readSceneData(prefabPatchSchema, patch, '场景预制体');
  const next = readSceneData(scenePrefabSchema, {
    id: prefabId, name: data.name ?? prefab.name,
    traits: data.traits ? patchTraits(prefab.traits, data.traits) : prefab.traits,
  }, '场景预制体');
  const scenes = prefab.traits.collision === 'trigger' && next.traits.collision !== 'trigger'
    ? project.scenes.map(scene => clearInheritedTriggerBindings(project, scene, prefabId)) : project.scenes;
  return checkedEdit({ ...project, scenes, scenePrefabs: project.scenePrefabs!.map(item => item === prefab ? next : item) });
}

export function removeScenePrefab(project: Project, prefabId: string): Project {
  const prefab = prefabForEdit(project, prefabId);
  for (const scene of project.scenes) {
    const instance = scene.objects?.find(item => item.prefabId === prefabId);
    if (instance) throw new Error(`场景「${scene.name}」中的对象「${instance.name}」仍在使用预制体「${prefab.name}」，请先解除关联。`);
  }
  return checkedEdit({ ...project, scenePrefabs: project.scenePrefabs!.filter(item => item !== prefab) });
}

function snapshotTraits(project: Project, object: SceneEntity): SceneTraits {
  const base = object.prefabId ? prefabForEdit(project, object.prefabId).traits : defaultSceneTraits();
  return mergedTraits(base, object.overrides);
}

export function createScenePrefabFromObject(project: Project, sceneId: string, objectId: string, prefabId: string, name?: string): Project {
  const scene = sceneForEdit(project, sceneId);
  const object = objectForEdit(scene, objectId);
  const prefabs = project.scenePrefabs ?? [];
  const prefab = readSceneData(scenePrefabSchema, {
    id: prefabId, name: name ?? availableName(prefabs, object.name), traits: snapshotTraits(project, object),
  }, '新增场景预制体');
  return replaceObject({ ...project, scenePrefabs: [...prefabs, prefab] }, scene, { ...object, prefabId, overrides: {} });
}

export function resetSceneObjectOverrides(project: Project, sceneId: string, objectId: string, key?: keyof SceneTraits): Project {
  const scene = sceneForEdit(project, sceneId);
  const object = objectForEdit(scene, objectId);
  const overrides: Partial<SceneTraits> = key === undefined ? {} : { ...object.overrides };
  if (key !== undefined) delete overrides[key];
  if (key === 'collision') {
    const base = object.prefabId ? prefabForEdit(project, object.prefabId).traits : defaultSceneTraits();
    if (base.collision !== 'trigger') clearTriggerBindings(overrides);
  }
  return replaceObject(project, scene, { ...object, overrides });
}

export function detachSceneObjectPrefab(project: Project, sceneId: string, objectId: string): Project {
  const scene = sceneForEdit(project, sceneId);
  const object = objectForEdit(scene, objectId);
  if (!object.prefabId) return project;
  const next = { ...object, overrides: snapshotTraits(project, object) };
  delete next.prefabId;
  return replaceObject(project, scene, next);
}
