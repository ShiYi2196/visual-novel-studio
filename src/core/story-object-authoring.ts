import type { UiScriptBehavior } from './behavior-script-schema';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, synchronizeBlueprintNodeValuePins } from './blueprint';
import { availableBlueprintName } from './blueprint-names';
import { addRuntimeFieldParameter, prepareRuntimeBlueprint } from './game-runtime-blueprint-authoring';
import { runtimeBehaviorDispatch } from './game-runtime-dispatch';
import { makeId, type BlueprintGraph, type Project } from './model';
import { copyParameter, parameterSetFor, pasteParameter } from './parameter-sets';
import { requireProjectFormat, storyObjectsProjectFormat } from './project-format';
import { rewriteReferences, uiScriptBehaviorShape, visitReferences } from './project-references';
import { projectGraphs } from './project-resources';
import { maxStoryComponents, maxStoryObjects, storyObjectKey, storyObjectTargetSchema, type StoryObject, type StoryObjectTarget } from './story-object-schema';
import { storyObjectGraphProblem, storyObjectOptions } from './story-objects';

function checkedTarget(project: Project, input: StoryObjectTarget) {
  const target = storyObjectTargetSchema.parse(input), key = storyObjectKey(target);
  const exists = target.kind === 'scene' ? project.scenes.some(scene => scene.id === target.sceneId && (!target.entityId || scene.objects?.some(item => item.id === target.entityId)))
    : target.kind === 'actor' ? project.characters.some(character => character.id === target.characterId)
    : storyObjectOptions(project).some(option => !option.missing && storyObjectKey(option.target) === key);
  if (!exists) throw new Error('所选场景、角色或道具已不存在，请重新选择。');
  return { target, key };
}

export function retargetStoryObject(project: Project, objectId: string, nextTarget: StoryObjectTarget) {
  const current = project.storyObjects?.find(item => item.id === objectId);
  if (!current) throw new Error('在场对象已不存在。');
  const { target, key } = checkedTarget(project, nextTarget);
  if (project.storyObjects?.some(item => item.id !== objectId && storyObjectKey(item.target) === key)) throw new Error('此目标已有在场组件，请选择其他目标。');
  current.target = target;
}

function prepareStoryMount(project: Project, input: StoryObjectTarget, graphId: string, inputs: UiScriptBehavior['inputs']) {
  const { target, key } = checkedTarget(project, input);
  const graphs = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  const graph = graphs.get(graphId);
  if (!graph) throw new Error('在场组件定义已不存在。');
  const problem = storyObjectGraphProblem(graph, graphs);
  if (problem) throw new Error(problem);
  const current = project.storyObjects?.find(object => storyObjectKey(object.target) === key);
  if (!current && (project.storyObjects?.length ?? 0) >= maxStoryObjects) throw new Error('在场对象数量已达上限。');
  const object: StoryObject = current ?? { id: makeId('storyobject'), target, components: [] };
  if (object.components.length >= maxStoryComponents) throw new Error('此对象的在场组件数量已达上限。');
  const behavior: UiScriptBehavior = { id: makeId('storycomponent'), version: 2, definition: true, graphId, event: graph.componentDefinition?.events?.[0]?.event ?? 'show', inputs };
  return (draft: Project) => {
    requireProjectFormat(draft, storyObjectsProjectFormat);
    if (!current) (draft.storyObjects ??= []).push(object);
    object.components.push(behavior);
    return { object, behavior };
  };
}

export function attachStoryObjectBlueprint(project: Project, target: StoryObjectTarget, graphId: string) {
  return prepareStoryMount(project, target, graphId, {})(project);
}

export function writableStoryParameters(behavior: UiScriptBehavior) {
  const ids = new Set<string>();
  visitReferences(behavior, uiScriptBehaviorShape, reference => {
    if (reference.kind === 'variable' && reference.writes) ids.add(reference.id);
  });
  return ids;
}

type StoryComponentSource = { objectId: string; componentId: string; graphId: string };

/** 复用定义和消息通道。只在候选工程中创建参数、挂载和宿主，整笔通过检查后一起提交。 */
export function copyStoryObjectComponent(project: Project, source: StoryComponentSource, target: StoryObjectTarget,
  bindings: 'independent' | 'shared' = 'independent') {
  const owner = project.storyObjects?.find(object => object.id === source.objectId);
  const component = owner?.components.find(item => item.id === source.componentId);
  if (!owner || !component || component.graphId !== source.graphId) throw new Error('来源组件已变化，请重新选择。');
  const key = storyObjectKey(target);
  if (key === storyObjectKey(owner.target)) throw new Error('请选择另一个对象接收组件。');
  checkedTarget(project, owner.target);
  const candidate: Project = {
    ...project, variables: [...project.variables],
    storyObjects: project.storyObjects?.map(object => storyObjectKey(object.target) === key
      ? { ...object, components: [...object.components] } : object),
  };
  const { object, behavior } = attachStoryObjectBlueprint(candidate, target, component.graphId);
  const copies = new Map<string, string>();
  if (bindings === 'independent') {
    for (const id of writableStoryParameters(component)) {
      const variable = project.variables.find(item => item.id === id);
      if (!variable) throw new Error('来源组件的参数已不存在，请先重新绑定。');
      const copy = pasteParameter(candidate, copyParameter(project, id), parameterSetFor(project, variable).id);
      copies.set(id, copy.variableId!);
    }
  }
  // 同一参数在列表、按值读取和读写字段中可能出现多次，全部指向同一个副本。
  const copy = rewriteReferences(component, uiScriptBehaviorShape, reference =>
    reference.kind === 'variable' ? copies.get(reference.id) : undefined);
  Object.assign(behavior, copy, { id: behavior.id });
  const { problems } = runtimeBehaviorDispatch(candidate, '在场', [
    { id: object.id, name: object.id, behaviors: [{ ...behavior, enabled: true }] },
  ]);
  if (problems.length) throw new Error(problems[0].message);
  project.storyObjects = candidate.storyObjects;
  project.schemaVersion = candidate.schemaVersion;
  if (copies.size) project.variables = candidate.variables;
  return { object, behavior };
}

function configurePresence(project: Project, graph: BlueprintGraph) {
  graph.name = availableBlueprintName(project, '在场开关');
  graph.description = '进入时打开所选开关，离开时关闭。每个对象可以绑定独立开关。';
  graph.exposedInputs = [{ ...blueprintPin('present', '是否在场', 'input', 'string'), required: true }];
  const enter = graph.nodes[0], leave = blueprintNodeDefaults('event', 3);
  const enable = blueprintNodeDefaults('setComponentVariable', 1), disable = blueprintNodeDefaults('setComponentVariable', 4);
  enable.properties = { fieldId: 'present', value: true };
  disable.properties = { fieldId: 'present', value: false };
  graph.componentDefinition = {
    version: 2,
    fields: { present: { type: 'variable', variableType: 'boolean', access: 'readWrite' } },
    events: [{ id: 'enter', event: 'show', entryNodeId: enter.id }, { id: 'leave', event: 'hide', entryNodeId: leave.id }],
    capabilities: { variables: [{ fieldId: 'present', access: 'readWrite' }] },
  };
  graph.nodes.push(enable, leave, disable);
  for (const node of graph.nodes) synchronizeBlueprintNodeValuePins(project, graph, node);
  const problem = connectBlueprintPins(graph, enter.id, 'exec', enable.id, 'exec_in')
    ?? connectBlueprintPins(graph, leave.id, 'exec', disable.id, 'exec_in');
  if (problem) throw new Error(problem);
  return addRuntimeFieldParameter(project, graph, 'present');
}

export function createStoryObjectBlueprint(project: Project, target: StoryObjectTarget, kind: 'blueprint' | 'timer' | 'presence') {
  const { candidate, graph, seconds, install } = prepareRuntimeBlueprint(project, kind === 'timer' ? 'timer' : 'blueprint', '在场');
  const present = kind === 'presence' ? configurePresence(candidate, graph) : undefined;
  const mount = prepareStoryMount(candidate, target, graph.id, seconds ? { seconds } : present ? { present } : {});
  install();
  if (present) project.variables = candidate.variables;
  return { ...mount(project), graph, variableId: seconds?.variableId ?? present?.variableId };
}

export function createStoryObjectParameter(project: Project, objectId: string, componentId: string, graphId: string, fieldId: string) {
  const object = project.storyObjects?.find(item => item.id === objectId);
  const behavior = object?.components.find(item => item.id === componentId);
  const graph = project.blueprints.find(item => item.id === graphId);
  if (!graph || !behavior || behavior.graphId !== graphId) throw new Error('在场组件已变化，请重新选择。');
  if (behavior.inputs[fieldId]) throw new Error('此字段已有绑定，请先清除关联。');
  const input = addRuntimeFieldParameter(project, graph, fieldId);
  behavior.inputs[fieldId] = input;
  return input.variableId;
}

export function removeStoryObjectComponent(project: Project, objectId: string, componentId: string) {
  const object = project.storyObjects?.find(item => item.id === objectId);
  const index = object?.components.findIndex(item => item.id === componentId) ?? -1;
  if (!object || index < 0) throw new Error('在场组件已不存在。');
  object.components.splice(index, 1);
  if (!object.components.length) project.storyObjects = project.storyObjects?.filter(item => item.id !== objectId);
  if (!project.storyObjects?.length) delete project.storyObjects;
}
