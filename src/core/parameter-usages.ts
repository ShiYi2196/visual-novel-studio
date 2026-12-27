import { uiPageSchema, type BlueprintNode, type Condition, type Diagnostic, type Project, type UiComponent, type Variable } from './model';
import { projectGraphs } from './project-resources';
import { gameFlowPhaseNames, type GameFlowPhase } from './game-flow-schema';
import { blueprintBindingProtection, blueprintBindingUses } from './blueprint-result-uses';
import { storyResultParameters } from './blueprint-results';
import { blueprintStateScope } from './blueprint-state';
import { parameterKind, parameterNameProblem, setParameterKind, type ParameterKind } from './parameter-sets';
import { parameterTextReferences, rewriteParameterReferences } from './parameter-references';
import { uiPageNames, componentName } from './ui-names';
import { uiProperties, type UiProperty } from './ui-properties';
import { pageUsesParameter } from './extension-bindings';
import { builtinComponentShape, gameRuntimeShape, graphShape, projectReferences, rewriteReferences, scopedReferenceUses, storyObjectsShape, uiValueStackShape, visitReferences } from './project-references';
import { storyObjectKey } from './story-object-schema';
import { storyObjectOptions } from './story-objects';
import { sceneTriggerProtection, sceneTriggerReferences, sceneTriggerVariables } from './scene-world';
import { uiTransformInputProblem } from './ui-transform-input';
import { pageAndBindingFormat, requireProjectFormat } from './project-format';
import { gameRuntimeBuiltinNames, gameRuntimeResourceName } from './game-runtime-schema';

export type ParameterUsageLocation =
  | { kind: 'story'; nodeId: string; lineId?: string; actionIndex?: number }
  | { kind: 'gameFlow'; phase: GameFlowPhase; stepId: string }
  | { kind: 'blueprint'; graphId: string; nodeId: string }
  | { kind: 'ui'; target: NonNullable<Diagnostic['ui']> }
  | { kind: 'prefab'; prefabId: string }
  | { kind: 'gameRuntime'; objectId: string; componentId?: string }
  | { kind: 'storyObject'; objectId: string; componentId: string }
  | { kind: 'text'; sourceLine: number };
export interface ParameterUsage { key: string; label: string; location: ParameterUsageLocation }
export type SceneTriggerLocation =
  | { kind: 'sceneObject'; sceneId: string; objectId: string }
  | { kind: 'scenePrefab'; prefabId: string };
export interface ParameterUsageEntry { key: string; label: string; location: ParameterUsageLocation | SceneTriggerLocation }

/** Visit typed references, never arbitrary text values or page/call-local state. */
function visit(project: Project, id: string, found: (usage: ParameterUsage, replace: (variable: Variable) => void) => void) {
  for (const use of blueprintBindingUses(project, id)) {
    const graph = projectGraphs(project).find(item => item.id === use.graphId);
    const input = use.direction === 'input';
    const pin = (input ? graph?.exposedInputs : graph?.exposedOutputs)?.find(item => item.id === use.pinId);
    const label = (input ? ' · 传入「' : ' · 接收「') + (pin?.name ?? use.pinId) + '」';
    found(use.kind === 'gameFlow' ? {
      key: 'flow:' + use.stepId + ':' + use.direction + ':' + use.pinId,
      label: gameFlowPhaseNames[use.phase] + ' / ' + (use.name || graph?.name || use.stepId) + label,
      location: { kind: 'gameFlow', phase: use.phase, stepId: use.stepId },
    } : {
      key: use.direction + ':' + use.nodeId + ':' + use.lineId + ':' + use.index + ':' + use.pinId,
      label: '剧情 / ' + use.name + ' / 第 ' + use.lineNumber + ' 行 · ' + (graph?.name ?? '缺失蓝图') + label,
      location: { kind: 'story', nodeId: use.nodeId, lineId: use.lineId, actionIndex: use.index },
    }, variable => { use.bindings[use.pinId] = variable.id; });
  }
  let labels: Map<string, string> | undefined;
  if (project.storyObjects?.length) visitReferences(project.storyObjects, storyObjectsShape, reference => {
    if (reference.role !== 'use' || reference.kind !== 'variable' || reference.id !== id) return;
    const object = project.storyObjects![Number(reference.path[0])], component = object?.components[Number(reference.path[2])];
    if (!object || !component) return;
    labels ??= new Map(storyObjectOptions(project).map(option => [storyObjectKey(option.target), option.label]));
    const graph = project.blueprints.find(item => item.id === component.graphId);
    const field = graph?.exposedInputs.find(pin => pin.id === reference.path[4]);
    found({ key: 'storyObject:' + reference.path.join('.'), label: ['在场组件', labels.get(storyObjectKey(object.target)), component.name || graph?.name, field?.name].filter(Boolean).join(' / '),
      location: { kind: 'storyObject', objectId: object.id, componentId: component.id } }, variable => reference.replace(variable.id));
  });
  if (project.gameRuntime) visitReferences(project.gameRuntime, gameRuntimeShape, reference => {
    if (reference.role !== 'use' || reference.kind !== 'variable' || reference.id !== id) return;
    const object = project.gameRuntime!.objects[Number(reference.path[1])], component = object?.components[Number(reference.path[3])];
    if (object) {
      const componentName = component?.builtin ? gameRuntimeBuiltinNames[component.builtin.type] : component?.behavior ? projectGraphs(project).find(graph => graph.id === component.behavior?.graphId)?.name : undefined;
      found({ key: 'gameRuntime:' + reference.path.join('.'), label: [gameRuntimeResourceName, object.name, componentName].filter(Boolean).join(' / '), location: { kind: 'gameRuntime', objectId: object.id, componentId: component?.id } }, variable => reference.replace(variable.id));
    }
  });
  const condition = (value: Condition | undefined, usage: ParameterUsage) => {
    if (!value) return;
    if (value.kind === 'compare') {
      if (value.variableId === id) found(usage, variable => { value.variableId = variable.id; });
    } else if (value.kind === 'not') condition(value.condition, usage);
    else value.conditions.forEach(item => condition(item, usage));
  };
  for (const node of project.nodes) {
    const scene = project.scenes.find(scene => scene.id === node.sceneId);
    const usage: ParameterUsage = { key: 'story:' + node.id, label: ['剧情', scene?.name, node.name].filter(Boolean).join(' / '), location: { kind: 'story', nodeId: node.id } };
    if (node.kind === 'set') {
      if (node.variableId === id) found(usage, variable => { node.variableId = variable.id; });
      condition(node.when, usage);
    } else if (node.kind === 'condition') condition(node.condition, usage);
    else if (node.kind === 'choice') node.choices.forEach(choice => condition(choice.condition, usage));
    else if (node.kind === 'interaction') node.hotspots.forEach(hotspot => condition(hotspot.condition, usage));
    else if (node.kind === 'minigame' && node.template === 'preset') {
      const outputs = node.presetOutputs;
      for (const [field, variableId] of Object.entries(outputs ?? {})) if (variableId === id) found({ ...usage, key: `${usage.key}:preset:${field}`, label: `${usage.label} / 玩法结果` }, variable => { outputs![field] = variable.id; });
    }
  }
  for (const graph of projectGraphs(project)) for (const node of graph.nodes) {
    if (!['getVariable', 'setVariable', 'branch'].includes(node.type) || node.properties.variableId !== id) continue;
    if (node.type !== 'branch' && ['call', 'page'].includes(blueprintStateScope(project, node))) continue;
    found({ key: 'blueprint:' + graph.id + ':' + node.id, label: (graph.uiPageId ? '界面事件' : '蓝图') + ' / ' + graph.name + ' / ' + node.name,
      location: { kind: 'blueprint', graphId: graph.id, nodeId: node.id } }, variable => {
      node.properties.variableId = variable.id;
      if (node.type !== 'branch' && ['project', 'player'].includes(String(node.properties.scope))) node.properties.scope = variable.persistent ? 'player' : 'project';
    });
  }
  for (const graph of projectGraphs(project)) if (graph.componentDefinition) visitReferences(graph, graphShape, reference => {
    if (reference.path[0] !== 'componentDefinition' || reference.role !== 'use' || reference.kind !== 'variable' || reference.id !== id) return;
    found({ key: `component-definition:${graph.id}:${reference.path.join('.')}`, label: `${graph.name} / 组件字段与页面逻辑`, location: { kind: 'blueprint', graphId: graph.id, nodeId: graph.nodes[0]?.id ?? '' } }, variable => reference.replace(variable.id));
  });
  const component = (value: UiComponent, label: string, target: NonNullable<Diagnostic['ui']>) => {
    const usage: ParameterUsage = { key: 'ui:' + (target.instanceId ?? target.customPageId ?? 'base') + ':' + value.id,
      label: label + ' / ' + componentName(value), location: { kind: 'ui', target: { ...target, componentId: value.id } } };
    if (value.parameterId === id) found(usage, variable => { value.parameterId = variable.id; });
    if (value.assetParameterId === id) found(usage, variable => { value.assetParameterId = variable.id; });
    if (value.dialogueIndicator?.parameterId === id) found({ ...usage, label: usage.label + ' / 提示图片' }, variable => { value.dialogueIndicator!.parameterId = variable.id; });
    if (value.transformInput?.stack) visitReferences(value.transformInput.stack, uiValueStackShape, reference => {
      if (reference.role === 'use' && reference.kind === 'variable' && reference.id === id) found({ ...usage, key: `${usage.key}:transform:${reference.path.join('.')}`, label: `${usage.label} / 位置与大小整卡来源` }, variable => reference.replace(variable.id));
    });
    for (const [index, route] of (value.controller?.routes ?? []).entries()) if ((route.kind === 'input' || route.kind === 'display') && route.parameterId === id) {
      found({ ...usage, key: `${usage.key}:controller:${index}`, label: `${usage.label} / 页面控制器：第 ${index + 1} 项` }, variable => { route.parameterId = variable.id; });
    }
    for (const [property, control] of Object.entries(value.propertyControls ?? {})) if (control.parameterId === id) {
      const name = Object.hasOwn(uiProperties, property) ? uiProperties[property as UiProperty].name : property;
      found({ ...usage, key: usage.key + ':property:' + property, label: usage.label + ' / 属性关联：' + name }, variable => { control.parameterId = variable.id; });
    }
    for (const behavior of value.scriptBehaviors ?? []) for (const [pinId, input] of Object.entries(behavior.inputs)) {
      const graph = projectGraphs(project).find(graph => graph.id === behavior.graphId);
      const pin = graph?.exposedInputs.find(pin => pin.id === pinId);
      const location = { ...usage, key: `${usage.key}:script:${behavior.id}:${pinId}`, label: `${usage.label} / ${behavior.definition || behavior.builtin ? '组件' : '旧版脚本挂载'}：${graph?.name ?? behavior.graphId} · ${pin?.name ?? pinId}` };
      if (input.source === 'parameter' && input.parameterId === id) found(location, variable => { input.parameterId = variable.id; });
      if (input.source === 'variable' && input.variableId === id) found(location, variable => { input.variableId = variable.id; });
      if (input.source === 'list' && input.itemType === 'variable') for (const [index, item] of input.values.entries()) if (item === id) found({ ...location, key: location.key + ':' + index }, variable => { input.values[index] = variable.id; });
    }
    for (const behavior of value.scriptBehaviors ?? []) if (behavior.builtin) visitReferences(behavior.builtin, builtinComponentShape, reference => {
      if (reference.role === 'use' && reference.kind === 'variable' && reference.id === id) found({ ...usage, key: `${usage.key}:builtin:${behavior.id}:${reference.path.join('.')}`, label: `${usage.label} / 内置组件：${behavior.name || behavior.builtin!.type}` }, variable => reference.replace(variable.id));
    });
    condition(value.visibleWhen, usage); condition(value.enabledWhen, usage); condition(value.selectedWhen, usage);
    Object.values(value.list?.galleryUnlockWhen ?? {}).forEach(item => condition(item, usage));
    for (const group of value.list?.galleryGroups ?? []) {
      condition(group.unlockWhen, usage);
      Object.values(group.variantUnlockWhen ?? {}).forEach(item => condition(item, usage));
    }
  };
  // Read each owned definition once. Inherited copies use the owning scheme's
  // location, including hidden/inactive definitions that still need repair.
  project.ui.components.forEach(value => component(value, '基础界面 / ' + uiPageNames[value.page], { page: value.page }));
  for (const scheme of project.ui.instances ?? []) scheme.components.forEach(value => component(value, scheme.name + ' / ' + uiPageNames[value.page], { page: value.page, instanceId: scheme.id }));
  for (const page of project.ui.customPages) page.components.forEach(value => component(value, page.name, { page: 'custom', customPageId: page.id }));
  for (const minigame of project.minigames) for (const [objectIndex, object] of (minigame.stageObjects ?? []).entries()) for (const behavior of object.components) {
    for (const [inputId, input] of Object.entries(behavior.inputs)) {
      const usage: ParameterUsage = { key: `stage:${minigame.id}:${objectIndex}:${behavior.id}:${inputId}`, label: `${minigame.name} / 舞台组件：${behavior.name || behavior.graphId} / ${inputId}`, location: { kind: 'ui', target: { page: 'custom', customPageId: minigame.uiPageId } } };
      if (input.source === 'parameter' && input.parameterId === id) found(usage, variable => { input.parameterId = variable.id; });
      if (input.source === 'variable' && input.variableId === id) found(usage, variable => { input.variableId = variable.id; });
      if (input.source === 'list' && input.itemType === 'variable') for (const [index, item] of input.values.entries()) if (item === id) found({ ...usage, key: usage.key + ':' + index }, variable => { input.values[index] = variable.id; });
    }
  }
}

function prefabParameterReferences(project: Project, id: string) {
  if (!project.ui.prefabs?.length && !project.ui.prefabInstances?.length) return [];
  return projectReferences(project).filter(found => found.kind === 'variable' && found.role === 'use' && found.id === id && found.path[0] === 'ui' && ['prefabs', 'prefabInstances'].includes(String(found.path[1])));
}

export function parameterUsages(project: Project, id: string): ParameterUsageEntry[] {
  const found = new Map<string, ParameterUsageEntry>();
  const represented = new Map<string, number>();
  visit(project, id, usage => {
    found.set(usage.key, usage);
    const key = usage.location.kind === 'story' && usage.location.lineId ? 'story:' + usage.location.nodeId : usage.key;
    represented.set(key, (represented.get(key) ?? 0) + 1);
  });
  if (sceneTriggerProtection(project, id)) {
    const { definitions, objects } = sceneTriggerReferences(project, id);
    const chapters = new Map(project.chapters.map(chapter => [chapter.id, chapter.name]));
    const counts = new Map<string, number>();
    const sceneLabel = (label: string) => {
      const count = (counts.get(label) ?? 0) + 1;
      counts.set(label, count);
      return count === 1 ? label : `${label}（第 ${count} 处）`;
    };
    for (const prefab of definitions) {
      const key = 'scenePrefab:' + prefab.id;
      const label = sceneLabel(`场景预制体 / ${prefab.name} / 触发开关`);
      found.set(key, { key, label, location: { kind: 'scenePrefab', prefabId: prefab.id } });
    }
    for (const { scene, object, inherited } of objects) {
      const key = `sceneObject:${scene.id}:${object.id}`;
      const source = inherited ? '触发开关（继承预制体）' : object.prefabId ? '触发开关（本地覆盖）' : '触发开关';
      const label = sceneLabel(['场景对象', chapters.get(scene.chapterId), scene.name, object.name, source].filter(Boolean).join(' / '));
      found.set(key, { key, label, location: { kind: 'sceneObject', sceneId: scene.id, objectId: object.id } });
    }
  }
  for (const reference of prefabParameterReferences(project, id)) {
    const index = Number(reference.path[2]);
    if (reference.path[1] === 'prefabs') {
      const prefab = project.ui.prefabs?.[index];
      if (!prefab) continue;
      const key = 'prefab:' + prefab.id;
      found.set(key, { key, label: '预制体 / ' + prefab.name, location: { kind: 'prefab', prefabId: prefab.id } });
    } else {
      const instance = project.ui.prefabInstances?.[index];
      if (!instance) continue;
      const instanceId = instance.uiInstanceId === 'base' ? undefined : instance.uiInstanceId;
      const scheme = project.ui.instances?.find(scheme => scheme.id === instanceId);
      const customPage = project.ui.customPages.find(page => page.id === instance.pageId);
      const slot = instance.pageId.startsWith('ui:') && uiPageSchema.safeParse(instance.pageId.slice(3));
      const components = customPage?.components ?? (instanceId ? scheme?.components : project.ui.components);
      const root = components?.find(component => component.id === instance.rootId);
      const page = customPage ? 'custom' : slot && slot.success ? slot.data : undefined;
      const location: ParameterUsageLocation = root && page
        ? { kind: 'ui', target: { page, componentId: root.id, ...(customPage ? { customPageId: customPage.id } : instanceId ? { instanceId } : {}) } }
        : { kind: 'prefab', prefabId: instance.prefabId };
      const key = 'prefab-instance:' + instance.id;
      const name = project.ui.prefabs?.find(prefab => prefab.id === instance.prefabId)?.name ?? instance.baseline.name;
      const owner = customPage?.name ?? [scheme?.name ?? '基础界面', page && uiPageNames[page]].filter(Boolean).join(' / ');
      found.set(key, { key, label: ['预制体实例', owner, root ? componentName(root) : name].join(' / '), location });
    }
  }
  let nodeId: string | undefined;
  let definitionOpen = false;
  for (const [index, line] of (project.scriptText?.content ?? '').split('\n').entries()) {
    if (/^\s*[@／/]?效果定义\s*[:：]/.test(line)) definitionOpen = true;
    if (/^\s*[@／/]?效果结束\s*$/.test(line)) definitionOpen = false;
    if (definitionOpen) continue;
    if (/^\s*(?:#|@节点标记)/.test(line)) nodeId = line.match(/【([a-z][a-z0-9_]{0,63})】\s*$/)?.[1];
    const count = parameterTextReferences(project, line).filter(ref => ref.variableId === id).length;
    if (!count) continue;
    const key = 'story:' + nodeId, remaining = represented.get(key) ?? 0;
    represented.set(key, Math.max(0, remaining - count));
    // Only suppress the references already represented by the structured node.
    // Additional commands typed under the same heading remain navigable.
    if (remaining >= count) continue;
    found.set('text:' + index, { key: 'text:' + index, label: `剧本文本 / 第 ${index + 1} 行 · ${line.trim().slice(0, 70)}`, location: { kind: 'text', sourceLine: index + 1 } });
  }
  return [...found.values()];
}

export function renameParameter(project: Project, id: string, name: string) {
  const problem = parameterNameProblem(project, name, id);
  if (problem) throw new Error(problem);
  const variable = project.variables.find(variable => variable.id === id);
  if (!variable) throw new Error('参数已不存在。');
  if (project.scriptText) project.scriptText.content = rewriteParameterReferences(project, project.scriptText.content, id, { id, name: name.trim() });
  variable.name = name.trim();
}

export function changeParameterStorage(project: Project, id: string, persistent: boolean) {
  const variable = project.variables.find(variable => variable.id === id);
  if (!variable) throw new Error('参数已不存在。');
  if (variable.persistent === persistent) return;
  if (variable.source && persistent) throw new Error('游戏数据由游戏提供，不能保存在本机。');
  const protection = parameterExtensionProtection(project, id, '更改保存方式');
  if (protection) throw new Error(protection);
  const readers: BlueprintNode[] = projectGraphs(project).flatMap(graph => graph.nodes.filter(node =>
    ['getVariable', 'setVariable'].includes(node.type) && node.properties.variableId === id && ['project', 'player'].includes(blueprintStateScope(project, node))));
  variable.persistent = persistent;
  for (const node of readers) if (node.properties.scope !== undefined) node.properties.scope = persistent ? 'player' : 'project';
}

export function changeParameterKind(project: Project, id: string, kind: ParameterKind) {
  const variable = project.variables.find(variable => variable.id === id);
  if (!variable) throw new Error('参数已不存在。');
  if (parameterKind(variable) === kind) return;
  if (variable.source) throw new Error('游戏数据的类型由游戏决定，不能更改。');
  const protection = parameterExtensionProtection(project, id, '更改类型');
  if (protection) throw new Error(protection);
  const trigger = sceneTriggerProtection(project, id);
  if (trigger) throw new Error(trigger + '再更改类型。');
  if (transformParameterUses(project, id).length) throw new Error('位置与大小整卡来源仍引用此参数，请先更换或解除来源再更改类型。');
  if (runtimeParameterUses(project, id).length) throw new Error('游戏运行组件仍引用此参数，请先更换或解除关联再更改类型。');
  const binding = blueprintBindingProtection(project, id);
  if (binding) throw new Error(binding + '再更改类型。');
  setParameterKind(variable, kind);
  requireProjectFormat(project, pageAndBindingFormat(project));
}

/**
 * The extensions added to the work whose content reads the parameter: one the
 * work was asked to provide, or a value of the game. Their pages name it whether
 * they are in use or put away, so it has to stay while they are in the work.
 */
export function parameterExtensionReaders(project: Project, id: string): string[] {
  const state = project.extensions;
  if (!state) return [];
  const uses = (page: Parameters<typeof pageUsesParameter>[0]) => pageUsesParameter(page, found => found.role === 'use' && found.kind === 'variable' && found.id === id,
    { defines: (kind, key) => kind === 'variable' && key === id });
  return state.installed.filter(record => Object.values(record.bindings).includes(id) || Object.values(record.gameData?.parameters ?? {}).includes(id)
    || record.resources.some(resource => resource.kind === 'page' && resource.local && uses(resource.local))
    || state.adoptions.some(item => item.packageId === record.id && (uses(item.previous) || item.previous.effective && uses(item.previous.effective)))).map(record => record.name);
}

export function parameterExtensionProtection(project: Project, id: string, action: '删除' | '更改类型' | '更改保存方式'): string | undefined {
  const names = parameterExtensionReaders(project, id);
  if (names.length) return `扩展“${names.join('”、“')}”正在使用这个参数。请先在「扩展」里移除它，或保留内容并解除关联，再${action}。`;
  const prefab = prefabParameterReferences(project, id)[0];
  if (prefab) return `预制体或实例基准正在使用这个参数（${prefab.path.join('.')}）。请先调整预制体绑定或解除关联并移除来源，再${action}。`;
}

export function parameterReplacements(project: Project, variable: Variable) {
  const uses = blueprintBindingUses(project, variable.id);
  const occupied = new Set(uses.flatMap(use => use.direction === 'output' ? Object.values(use.bindings) : []));
  const trigger = sceneTriggerProtection(project, variable.id);
  if (trigger) {
    const references = sceneTriggerReferences(project, variable.id);
    for (const id of references.occupied) occupied.add(id);
  }
  const choices = trigger ? sceneTriggerVariables(project) : uses.length ? storyResultParameters(project) : project.variables;
  return choices.filter(other => other.id !== variable.id && parameterKind(other) === parameterKind(variable) && !occupied.has(other.id));
}

export function removeParameter(project: Project, id: string, replacementId?: string) {
  const variable = project.variables.find(variable => variable.id === id);
  if (!variable) throw new Error('参数已不存在。');
  const protection = parameterExtensionProtection(project, id, '删除');
  if (protection) throw new Error(protection);
  const replacement = replacementId ? project.variables.find(variable => variable.id === replacementId) : undefined;
  if (replacementId && (!replacement || replacement.id === id || parameterKind(replacement) !== parameterKind(variable))) throw new Error('请选择另一个同类型参数。');
  const trigger = sceneTriggerProtection(project, id);
  if (trigger && !replacement) throw new Error(trigger + '，或选择可用的故事开关替换。');
  const binding = blueprintBindingProtection(project, id);
  if ((trigger || binding) && (!replacement || !parameterReplacements(project, variable).some(item => item.id === replacement.id))) {
    if (trigger) throw new Error('请选择可写的故事开关。替代参数不能与同一场景的其他触发器或同一蓝图调用的其他输出重复。');
    throw new Error(binding + '，或选择其他可用的同类型故事参数。');
  }
  const transformUses = transformParameterUses(project, id);
  if (runtimeParameterUses(project, id).length && (!replacement || replacement.source)) throw new Error('游戏运行组件仍引用此参数，请选择同类型普通参数替换，或先解除关联。');
  if (transformUses.length && !replacement) throw new Error('位置与大小整卡来源仍引用此参数，请选择同类型替代参数，或先解除来源。');
  if (transformUses.some(found => found.path[0] !== 'ui')) throw new Error('扩展基准中的整卡来源仍引用此参数，请先解除关联。');
  if (replacement && transformUses.length && replacement.source) {
    for (const found of transformUses) {
      const prefix = found.path.slice(0, found.path.indexOf('transformInput'));
      let stored: unknown = project;
      for (const key of prefix) stored = (stored as Record<string | number, unknown>)[key];
      const component = stored as UiComponent, source = component.transformInput!.stack!;
      const stack = rewriteReferences(source, uiValueStackShape, hit => hit.kind === 'variable' && hit.id === id ? replacement.id : undefined);
      const scheme = found.path[1] === 'instances' ? project.ui.instances?.[Number(found.path[2])]?.id : undefined;
      const scoped = scheme === project.ui.activeInstanceId ? project : { ...project, ui: { ...project.ui, activeInstanceId: scheme } };
      const pageId = found.path[1] === 'customPages' ? project.ui.customPages[Number(found.path[2])].id : 'ui:' + component.page;
      const problem = uiTransformInputProblem(scoped, pageId, { stack }, component);
      if (problem) throw new Error(`位置与大小整卡来源不能改用此参数：${problem}`);
    }
  }
  if (project.scriptText) {
    // Even without replacement, pin old name-only references to the deleted ID
    // so applying a text draft reports them instead of creating a new variable.
    project.scriptText.content = rewriteParameterReferences(project, project.scriptText.content, id, replacement ?? variable);
  }
  if (replacement) {
    if (trigger) {
      const { definitions, objects } = sceneTriggerReferences(project, id);
      for (const prefab of definitions) prefab.traits.triggerVariableId = replacement.id;
      for (const { object, inherited } of objects) if (!inherited) object.overrides.triggerVariableId = replacement.id;
    }
    visit(project, id, (_usage, replace) => replace(replacement));
    for (const effect of project.effects) {
      if (!effect.id.startsWith('txt_performance_')) continue;
      for (const action of effect.actions ?? []) if (action.kind === 'blueprint') {
        for (const bindings of [action.inputBindings, action.outputs]) if (bindings) {
          for (const [pinId, bound] of Object.entries(bindings)) if (bound === id) bindings[pinId] = replacement.id;
        }
      }
    }
  }
  project.variables = project.variables.filter(variable => variable.id !== id);
}

function transformParameterUses(project: Project, id: string) {
  return scopedReferenceUses(project, { kind: 'variable', id }).filter(reference => reference.path.includes('transformInput') && reference.path.includes('stack'));
}

function runtimeParameterUses(project: Project, id: string) {
  return scopedReferenceUses(project, { kind: 'variable', id }).filter(reference => reference.path[0] === 'gameRuntime' || reference.path[0] === 'storyObjects');
}
