import type { Project, ResolvedSceneEntity, ScenePrefab, SceneTraits } from './model';
import { addStoryParameter } from './parameter-sets';
import { explorationProblems } from './scene-exploration';
import { sceneEventProblems } from './scene-trigger-blueprints';
import {
  defaultSceneTraits, prefabForEdit, sceneObjectForEdit, sceneWorldProblems, updateSceneObject, updateScenePrefab,
} from './scene-world';

// 位置、父级和在场蓝图挂载属于对象身份，移动按键配置属于场景。
export const sceneComponentFields = {
  appearance: ['layer', 'color', 'assetId'],
  transform: ['width', 'height', 'rotation', 'scale'],
  movement: ['speed', 'control'],
  collision: ['collision', 'shape', 'triggerVariableId', 'enterBlueprintId', 'leaveBlueprintId'],
} as const satisfies Record<string, readonly (keyof SceneTraits)[]>;

export type SceneComponentKind = keyof typeof sceneComponentFields;
type ObjectTarget = { sceneId: string; objectId: string };
type ComponentTarget = ObjectTarget | { prefabId: string };

function componentValues(kind: SceneComponentKind, source: Partial<SceneTraits>): Partial<SceneTraits> {
  return Object.fromEntries(sceneComponentFields[kind].map(key => [key, source[key]]));
}

export function copySceneComponent(project: Project, source: ScenePrefab | ResolvedSceneEntity, kind: SceneComponentKind) {
  const values = componentValues(kind, 'traits' in source ? source.traits : source);
  return { projectId: project.id, sourceName: source.name, kind, values };
}

export type SceneComponentClipboard = ReturnType<typeof copySceneComponent>;

const defaults: Partial<SceneTraits> = {
  rotation: 0, scale: 1, control: 'scene', shape: 'box', enterBlueprintId: '', leaveBlueprintId: '',
};

/** 只覆盖不同的值，保留作者已明确设置的同值覆盖。缺省的旋转、分组等不能误继承目标上的非默认值。 */
function instancePatch(kind: SceneComponentKind, values: Partial<SceneTraits>, base: SceneTraits, overrides: Partial<SceneTraits>) {
  if (kind === 'appearance' && !values.assetId && base.assetId) {
    throw new Error('此实例继承了预制体图片。粘贴纯色外观前，请先解除关联或清除预制体源的图片。');
  }
  const patch = componentValues(kind, values);
  for (const key of sceneComponentFields[kind]) {
    if (kind === 'collision' && values.collision !== 'trigger' && (key === 'enterBlueprintId' || key === 'leaveBlueprintId')) continue;
    const value = values[key] ?? defaults[key];
    const inherited = base[key] ?? defaults[key];
    if (value === inherited && overrides[key] !== value) patch[key] = undefined;
    else Object.assign(patch, { [key]: value });
  }
  return patch;
}

function changeSource(project: Project, prefabId: string, patch: Partial<SceneTraits>) {
  // 源直接关闭触发器时会清理继承实例的绑定。组件复用必须保护其他实例单独接好的开关和事件。
  if (patch.collision && patch.collision !== 'trigger' && prefabForEdit(project, prefabId).traits.collision === 'trigger') {
    for (const scene of project.scenes) {
      const conflict = scene.objects?.find(({ prefabId: id, overrides }) => id === prefabId && overrides.collision === undefined
        && (overrides.triggerVariableId !== undefined || overrides.enterBlueprintId !== undefined || overrides.leaveBlueprintId !== undefined));
      if (conflict) throw new Error('场景「' + scene.name + '」的对象「' + conflict.name + '」有独立的触发绑定。请先还原该组件或解除关联。');
    }
  }
  return updateScenePrefab(project, prefabId, { traits: patch });
}

/** 共享源可能改变其他场景的出生点，剪贴板中的蓝图也可能已被移除或修改。 */
function checkedChange(before: Project, after: Project, kind: SceneComponentKind) {
  if (kind === 'appearance') return after;
  const problems = (project: Project) => {
    const issues = sceneWorldProblems(project, { checkSpawn: true }).map(item => item.message);
    if (kind === 'collision') issues.push(...sceneEventProblems(project));
    if (kind === 'movement') {
      for (const node of project.nodes) if (node.kind === 'exploration') issues.push(...explorationProblems(project, node));
    }
    return issues;
  };
  const next = problems(after);
  if (next.length) {
    const previous = new Set(problems(before));
    const issue = next.find(message => !previous.has(message));
    if (issue) throw new Error(issue);
  }
  return after;
}

export function pasteSceneComponent(project: Project, target: ComponentTarget, clipboard: SceneComponentClipboard, triggerSwitch?: string) {
  if (clipboard.projectId !== project.id) throw new Error('请在复制组件的原工程中粘贴。');
  const { kind } = clipboard;
  const values = componentValues(kind, clipboard.values);
  let current = project;
  if (values.collision === 'trigger' && triggerSwitch) {
    if (triggerSwitch === ':new') {
      const destination = 'prefabId' in target ? prefabForEdit(project, target.prefabId) : sceneObjectForEdit(project, target.sceneId, target.objectId);
      current = { ...project, variables: [...project.variables] };
      values.triggerVariableId = addStoryParameter(current, '进入' + destination.name, 'boolean');
    } else values.triggerVariableId = triggerSwitch;
  }
  if ('prefabId' in target) return checkedChange(project, changeSource(current, target.prefabId, values), kind);
  const object = sceneObjectForEdit(current, target.sceneId, target.objectId);
  const base = object.prefabId ? prefabForEdit(current, object.prefabId).traits : defaultSceneTraits();
  const overrides = instancePatch(kind, values, base, object.overrides);
  if (sceneComponentFields[kind].every(key => overrides[key] === object.overrides[key])) return project;
  return checkedChange(project, updateSceneObject(current, target.sceneId, target.objectId, { overrides }), kind);
}

export function resetSceneComponent(project: Project, target: ObjectTarget, kind: SceneComponentKind) {
  const { sceneId, objectId } = target;
  const object = sceneObjectForEdit(project, sceneId, objectId);
  if (!object.prefabId) throw new Error('此对象未关联场景预制体。');
  if (!sceneComponentFields[kind].some(key => object.overrides[key] !== undefined)) return project;
  return checkedChange(project, updateSceneObject(project, sceneId, objectId, { overrides: componentValues(kind, {}) }), kind);
}

export function applySceneComponentToPrefab(project: Project, target: ObjectTarget, kind: SceneComponentKind) {
  const object = sceneObjectForEdit(project, target.sceneId, target.objectId);
  if (!object.prefabId) throw new Error('此对象未关联场景预制体。');
  const patch = componentValues(kind, object.overrides);
  for (const key of sceneComponentFields[kind]) if (patch[key] === undefined) delete patch[key];
  if (!Object.keys(patch).length) return project;
  const updated = changeSource(project, object.prefabId, patch);
  const next = updateSceneObject(updated, target.sceneId, target.objectId, { overrides: componentValues(kind, {}) });
  return checkedChange(project, next, kind);
}
