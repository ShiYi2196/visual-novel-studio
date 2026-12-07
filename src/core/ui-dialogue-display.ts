import type { BlueprintGraph, Project } from './model';
import type { UiScriptBehavior } from './behavior-script-schema';
import { availableBlueprintName } from './blueprint-names';
import { projectGraphs } from './project-resources';
import { synchronizeRouteNodes, uiComponentRouteNodeProblems } from './ui-behavior-route-data';
import { uiBehaviorDefinitionProblem, uiBehaviorIsRouteOnly } from './ui-behavior-definition';

const baseId = 'studio_dialogue_display';
const receivers = [
  { id: 'body', name: '台词文字', binding: 'dialogue', required: true },
  { id: 'speaker', name: '发言人文字', binding: 'speaker', required: false },
] as const;

export function isDialogueDisplayDefinition(graph: BlueprintGraph): boolean {
  const definition = graph.componentDefinition;
  return /^studio_dialogue_display(?:_\d+)?$/.test(graph.id) && graph.kind === 'function' && !graph.uiPageId && !graph.uiInstanceId && !graph.actionModule
    && definition?.version === 2 && !definition.events?.length && !definition.state?.length && !graph.exposedOutputs.length && graph.exposedInputs.length === receivers.length
    && uiBehaviorIsRouteOnly(graph) && receivers.every(({ id, binding, required }) => {
      const pin = graph.exposedInputs.find(item => item.id === id), route = definition.routes?.[id];
      const field = definition.fields?.[id];
      return pin?.dataType === 'component' && pin.required === required && field?.type === 'component' && field.targetKind === 'text' && !field.visibleWhen
        && definition.targets?.[id] === 'text' && route?.kind === 'text' && route.binding === binding;
    }) && !uiBehaviorDefinitionProblem(graph) && !uiComponentRouteNodeProblems(graph).length;
}

export function dialogueDisplayDefinition(project: Project): BlueprintGraph {
  const existing = project.blueprints.find(isDialogueDisplayDefinition);
  if (existing) return existing;
  if (project.blueprints.length >= 256) throw new Error('作品蓝图已满，无法创建对白显示组件。');
  const ids = new Set(projectGraphs(project).map(graph => graph.id));
  let id = baseId, suffix = 2;
  while (ids.has(id)) id = `${baseId}_${suffix++}`;
  const graph: BlueprintGraph = { id, name: availableBlueprintName(project, '对白显示'), kind: 'function',
    description: '把当前台词和发言人分别显示在指定的文字对象上。',
    componentDefinition: { version: 2, targets: { body: 'text', speaker: 'text' }, fields: { body: { type: 'component', targetKind: 'text' }, speaker: { type: 'component', targetKind: 'text' } },
      routes: Object.fromEntries(receivers.map(receiver => [receiver.id, { kind: 'text', binding: receiver.binding }])) },
    exposedInputs: receivers.map(({ id, name, required }) => ({ id, name, required, direction: 'input', dataType: 'component' })),
    exposedOutputs: [], nodes: [], links: [],
  };
  synchronizeRouteNodes(graph);
  return graph;
}

export function withDialogueDisplayDefinition(project: Project): Project {
  const graph = dialogueDisplayDefinition(project);
  return project.blueprints.includes(graph) ? project : { ...project, blueprints: [...project.blueprints, graph] };
}

export function dialogueDisplayMount(graphId: string, id: string, bodyId?: string, speakerId?: string): UiScriptBehavior {
  return { id, graphId, version: 2, definition: true, event: 'show', inputs: {
    ...(bodyId ? { body: { source: 'component', componentId: bodyId } } : {}),
    ...(speakerId ? { speaker: { source: 'component', componentId: speakerId } } : {}),
  } };
}
