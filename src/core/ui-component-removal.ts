import { componentEvents, componentReferences, eventBranch } from './ui-clipboard-events';
import { type BlueprintGraph, type BlueprintNode, type Project, type UiComponent } from './model';
import { componentName } from './ui-names';
import { uiPage } from './ui-pages';
import { projectGraphs } from './project-resources';
import { visitUiBehaviorComponentReferences } from './component-v2-references';
import { collectReferences, graphShape } from './project-references';

function exclusiveEventNodes(graph: BlueprintGraph, entries: BlueprintNode[]) {
  const candidates = eventBranch(graph, entries);
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const dependencies = new Map<string, string[]>();
  const preserved = new Set<string>();
  for (const link of graph.links) {
    const output = nodes.get(link.fromNodeId)?.pins.find(pin => pin.id === link.fromPinId);
    if (!output) continue;
    const execution = output.dataType === 'exec';
    const owner = execution ? link.fromNodeId : link.toNodeId;
    const dependent = execution ? link.toNodeId : link.fromNodeId;
    if (!candidates.has(dependent)) continue;
    if (!candidates.has(owner)) preserved.add(dependent);
    else {
      const existing = dependencies.get(owner);
      if (existing) existing.push(dependent);
      else dependencies.set(owner, [dependent]);
    }
  }
  for (const id of preserved) for (const child of dependencies.get(id) ?? []) preserved.add(child);
  for (const entry of entries) {
    if (preserved.has(entry.id)) throw new Error(`蓝图“${graph.name}”中的其他动作还使用“${entry.name}”的输出。请先调整连线，再删除控件。`);
  }
  for (const id of preserved) candidates.delete(id);
  return candidates;
}

export function removeUiComponentBehaviors(project: Project, removed: ReadonlyMap<string, UiComponent>): void {
  if (!removed.size) return;
  const checkReference = (value: unknown, location: string) => {
    const component = typeof value === 'string' && removed.get(value);
    if (component) throw new Error(`${location}仍引用“${componentName(component)}”。请先更换或清除引用，再删除控件。`);
  };
  const authored = [...project.ui.components, ...(project.ui.instances ?? []).flatMap(instance => instance.components), ...project.ui.customPages.flatMap(page => page.components)];
  for (const component of authored) {
    if (removed.has(component.id)) continue;
    for (const behavior of component.scriptBehaviors ?? []) {
      const location = `控件“${componentName(component)}”的${behavior.builtin ? '内置组件' : behavior.definition ? '自定义组件' : '旧版脚本挂载'}`;
      visitUiBehaviorComponentReferences(behavior, id => checkReference(id, location));
    }
  }
  for (const minigame of project.minigames) for (const object of minigame.stageObjects ?? []) for (const behavior of object.components) {
    visitUiBehaviorComponentReferences(behavior, id => checkReference(id, `小游戏“${minigame.name}”的舞台组件`));
  }
  for (const [pageId, definition] of Object.entries(project.ui.pageInterfaces ?? {})) {
    for (const pin of [...definition.inputs, ...definition.outputs]) {
      if (pin.dataType === 'component') checkReference(pin.defaultValue, `页面“${uiPage(project, pageId)?.name ?? pageId}”的接口“${pin.name}”`);
    }
  }
  for (const graph of projectGraphs(project)) {
    for (const reference of collectReferences(graph, graphShape)) if (reference.role === 'use' && reference.kind === 'component' && reference.path[0] === 'componentDefinition') {
      checkReference(reference.id, `组件定义“${graph.name}”`);
    }
    for (const pin of [...graph.exposedInputs, ...graph.exposedOutputs]) {
      if (pin.dataType === 'component') checkReference(pin.defaultValue, `蓝图“${graph.name}”接口“${pin.name}”`);
    }
    const entries = graph.nodes.filter(node => componentEvents.has(node.type) && removed.has(String(node.properties.componentId)));
    const exclusive = entries.length ? exclusiveEventNodes(graph, entries) : undefined;
    const remaining = exclusive ? graph.nodes.filter(node => !exclusive.has(node.id)) : graph.nodes;
    for (const node of remaining) {
      for (const reference of componentReferences(node)) checkReference(reference, `蓝图“${graph.name}”中的“${node.name}”`);
    }
    if (!exclusive) continue;
    if (graph.timeline?.clips.some(clip => exclusive.has(clip.nodeId)) || graph.timeline?.tailNodeId && exclusive.has(graph.timeline.tailNodeId)) {
      throw new Error(`“${graph.name}”的时间轴还使用该控件的事件动作。请先调整时间轴，再删除控件。`);
    }
    graph.nodes = remaining;
    graph.links = graph.links.filter(link => !exclusive.has(link.fromNodeId) && !exclusive.has(link.toNodeId));
  }
  for (const clip of project.ui.animations ?? []) {
    if (clip.tracks.some(track => removed.has(track.componentId))) clip.tracks = clip.tracks.filter(track => !removed.has(track.componentId));
  }
}
