import { availableBlueprintName } from './blueprint-names';
import { makeId, type BlueprintGraph, type BlueprintNode, type Project, type UiAnimationClip } from './model';
import { cloneData } from './project-mutation';
import { projectGraphs } from './project-resources';
import { uiEventInActiveInstance, uiGraphOnPage } from './ui-logic';
import { isUiParameterBindingGraph, listUiParameterBindings, markUiParameterBindingGraph } from './ui-parameter-links';
import { collectReferences, graphShape } from './project-references';

export const componentEvents = new Set<BlueprintNode['type']>(['eventClick', 'eventButton', 'eventValueChanged', 'eventTextCommitted', 'eventImage', 'eventVideo', 'eventSpine']);

/** A component owns the execution from its input events, plus the values those actions read. */
export function eventBranch(graph: BlueprintGraph, entries: BlueprintNode[]): Set<string> {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const successors = new Map<string, string[]>(), inputs = new Map<string, string[]>();
  for (const link of graph.links) {
    const from = nodes.get(link.fromNodeId), to = nodes.get(link.toNodeId);
    const pin = from?.pins.find(pin => pin.id === link.fromPinId);
    if (!pin || !to?.pins.some(pin => pin.id === link.toPinId)) continue;
    const exec = pin.dataType === 'exec', map = exec ? successors : inputs;
    const origin = exec ? from!.id : to.id;
    if (!map.has(origin)) map.set(origin, []);
    map.get(origin)!.push(exec ? to.id : from!.id);
  }
  const branch = new Set(entries.map(node => node.id));
  for (const id of branch) for (const next of successors.get(id) ?? []) branch.add(next);
  for (const id of branch) for (const source of inputs.get(id) ?? []) {
    if (branch.has(source)) continue;
    const provider = nodes.get(source)!;
    if (provider.pins.some(pin => pin.dataType === 'exec')) throw new Error(`事件图“${graph.name}”的“${provider.name}”从另一条执行链提供结果。请一并选择触发它的控件。`);
    branch.add(source);
  }
  return branch;
}

export type UiEventFragment = BlueprintGraph & { managedBinding?: true };

export function selectionEventGraphs(project: Project, pageId: string, ids: ReadonlySet<string>): UiEventFragment[] {
  return projectGraphs(project).flatMap(graph => {
    if (!uiGraphOnPage(project, graph, pageId)) return [];
    const writer = graph.nodes.find(node => node.type === 'setUiProperty' && ids.has(String(node.properties.componentId)));
    if (writer && isUiParameterBindingGraph(project, graph)) {
      const binding = listUiParameterBindings(project, String(writer.properties.componentId), pageId).find(link => link.graphId === graph.id);
      if (!binding?.managed) throw new Error(`联动图“${graph.name}”同时供其他逻辑使用。请先在控件属性中确认联动来源再复制。`);
      return [cloneData({ ...graph, managedBinding: true as const })];
    }
    const entries = graph.nodes.filter(node => componentEvents.has(node.type) && ids.has(String(node.properties.componentId)) && uiEventInActiveInstance(project, node));
    if (!entries.length) return [];
    const branch = eventBranch(graph, entries);
    return [cloneData({ ...graph, nodes: graph.nodes.filter(node => branch.has(node.id)), links: graph.links.filter(link => branch.has(link.fromNodeId) && branch.has(link.toNodeId)) })];
  });
}

// Match only typed component references. A label, script string, parameter or asset
// can contain exactly the same text as an object ID and must retain its meaning.
function visitComponentReferences(node: BlueprintNode, visit: (value: string) => string): void {
  const fields = new Set(['componentId']);
  for (const pin of node.pins.filter(pin => pin.dataType === 'component')) {
    if (pin.direction === 'input' || node.type === 'literal') fields.add(pin.id);
    if (typeof pin.defaultValue === 'string' && pin.defaultValue) {
      const value = visit(pin.defaultValue);
      if (value !== pin.defaultValue) pin.defaultValue = value;
    }
  }
  for (const key of fields) {
    const old = node.properties[key];
    if (typeof old !== 'string' || !old) continue;
    const value = visit(old);
    if (value !== old) node.properties[key] = value;
  }
}

export function componentReferences(node: BlueprintNode): string[] {
  const references: string[] = [];
  visitComponentReferences(node, id => { references.push(id); return id; });
  return references;
}

export function clipReference(node: BlueprintNode): string | undefined {
  return (node.type === 'playUiAnimation' || node.type === 'stopUiAnimationPlayback') && typeof node.properties.animationId === 'string' ? node.properties.animationId : undefined;
}

export function validateSharedCallbacks(project: Project, graphIds: Iterable<string>, componentIds: ReadonlySet<string>, pageId: string, otherPage: boolean, move: boolean): void {
  const pending = new Set(graphIds), allGraphs = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  for (const id of pending) {
    const graph = allGraphs.get(id);
    if (!graph) throw new Error('引用的共用蓝图已不存在，请在原控件上重新选择。');
    if (otherPage && graph.uiPageId && graph.uiPageId !== pageId) throw new Error(`“${graph.name}”是原页面的回调。请改用共用蓝图后再跨页粘贴。`);
    for (const reference of collectReferences(graph, graphShape)) {
      if (reference.role !== 'use') continue;
      if (reference.kind === 'graph') pending.add(reference.id);
      if (reference.path[0] === 'nodes') continue;
      if (reference.kind === 'component' && componentIds.has(reference.id) && !move) throw new Error(`共用组件“${graph.name}”固定引用了原控件。请改为组件字段，再复制对象。`);
      if (otherPage && (reference.kind === 'component' && !componentIds.has(reference.id) || ['pageInput', 'pageOutput', 'pageVariable'].includes(reference.kind))) throw new Error(`共用组件“${graph.name}”依赖原页面。请先调整组件字段再跨页粘贴。`);
    }
    const branch = eventBranch(graph, graph.nodes.filter(node => node.type === 'event'));
    for (const node of graph.nodes.filter(node => branch.has(node.id))) {
      const clip = project.ui.animations?.find(clip => clip.id === clipReference(node));
      const fixed = componentReferences(node).some(id => componentIds.has(id)) || clip?.tracks.some(track => componentIds.has(track.componentId));
      if (fixed && !move) throw new Error(`共用蓝图“${graph.name}”中的“${node.name}”指定了原控件。把这个动作移到控件的事件入口后再复制，副本才能操作自己的对象。`);
      if (otherPage && (componentReferences(node).some(id => !componentIds.has(id)) || clip && clip.pageId !== pageId || pageLocal(node))) throw new Error(`共用蓝图“${graph.name}”中的“${node.name}”依赖原页面。请先调整回调再跨页粘贴。`);
      if (typeof node.properties.graphId === 'string' && node.properties.graphId) pending.add(node.properties.graphId);
    }
  }
}

function pageLocal(node: BlueprintNode): boolean {
  return node.properties.scope === 'page' && (node.type === 'getVariable' || node.type === 'setVariable')
    || ['getPageInput', 'getPageOutput', 'setPageOutput', 'preventPageClose', 'getMinigameValue', 'setMinigameValue', 'finishMinigame'].includes(node.type);
}

type EventTransfer = {
  pageId: string; instanceId?: string; otherPage: boolean; move: boolean;
  components: ReadonlyMap<string, string>; clips: ReadonlyMap<string, string>; targetIds: ReadonlySet<string>;
};

/** Work on detached graph records so any page, limit or dependency error leaves both pages untouched. */
export function transferEventGraphs(project: Project, fragments: UiEventFragment[], options: EventTransfer): BlueprintGraph[] {
  const { pageId, instanceId, otherPage, move, components, clips, targetIds } = options;
  let graphs = [...project.blueprints];
  for (const fragment of fragments) {
    const original = graphs.find(graph => graph.id === fragment.id);
    const appendHere = !fragment.managedBinding && !move && original?.uiPageId === pageId && original.uiInstanceId === instanceId
      && original.nodes.length + fragment.nodes.length <= 512 && original.links.length + fragment.links.length <= 2048;
    const nodeIds = new Map(fragment.nodes.map(node => [node.id, move ? node.id : makeId('bpnode')]));
    const offset = appendHere ? Math.max(...original.nodes.map(node => node.y), 0) - Math.min(...fragment.nodes.map(node => node.y)) + 300 : 0;
    const nodes = cloneData(fragment.nodes);
    for (const node of nodes) {
      if (otherPage && pageLocal(node)) throw new Error(`“${fragment.name}”的“${node.name}”使用原页面的变量或接口。请先改用作品参数或调整事件。`);
      node.id = nodeIds.get(node.id)!;
      node.y += offset;
      if (componentEvents.has(node.type)) node.properties.uiInstanceId = instanceId ?? '';
      if (fragment.managedBinding && node.type === 'eventTimer') {
        node.properties.pageId = pageId;
        if (instanceId) node.properties.uiInstanceId = instanceId;
        else delete node.properties.uiInstanceId;
      }
      visitComponentReferences(node, id => {
        if (!components.has(id) && !targetIds.has(id)) throw new Error(`“${fragment.name}”的“${node.name}”还引用其他控件。请把目标控件一起选中再粘贴。`);
        return components.get(id) ?? id;
      });
      const clip = clipReference(node);
      if (clip && clips.has(clip)) node.properties.animationId = clips.get(clip)!;
      else if (clip && !project.ui.animations?.some(animation => animation.id === clip && animation.pageId === pageId)) throw new Error(`“${node.name}”使用的动画不在目标页面，请一并选择动画的控件。`);
    }
    const links = fragment.links.map(link => ({ ...link, id: move ? link.id : makeId('bplink'), fromNodeId: nodeIds.get(link.fromNodeId)!, toNodeId: nodeIds.get(link.toNodeId)! }));
    if (appendHere) {
      graphs = graphs.map(graph => graph === original ? { ...graph, nodes: [...graph.nodes, ...nodes], links: [...graph.links, ...links] } : graph);
      continue;
    }
    if (move) {
      if (!original) throw new Error('原事件图已被删除，请重新选择控件。');
      if (original.links.some(link => nodeIds.has(link.fromNodeId) !== nodeIds.has(link.toNodeId))) throw new Error(`“${original.name}”的事件和原页其他动作共用连线。请先拆开连线再剪切，或使用复制。`);
      graphs = fragment.managedBinding ? graphs.filter(graph => graph !== original) : graphs.map(graph => graph === original ? { ...graph, nodes: graph.nodes.filter(node => !nodeIds.has(node.id)), links: graph.links.filter(link => !nodeIds.has(link.fromNodeId)) } : graph);
    }
    if (graphs.length >= 256) throw new Error('目标事件需要新的蓝图，工程蓝图数量已达上限。');
    const name = availableBlueprintName({ ...project, blueprints: graphs }, fragment.managedBinding ? '界面参数联动' : fragment.name.slice(0, 100) + ' · 控件事件');
    const created: BlueprintGraph = { id: fragment.managedBinding && move ? fragment.id : makeId('blueprint'), name, kind: 'ui', uiPageId: pageId, uiInstanceId: instanceId, nodes, links,
      localVariables: cloneData(fragment.localVariables), exposedInputs: cloneData(fragment.exposedInputs), exposedOutputs: cloneData(fragment.exposedOutputs) };
    if (fragment.managedBinding) markUiParameterBindingGraph(created);
    graphs.push(created);
  }
  return graphs;
}

export function selectionClips(project: Project, pageId: string, ids: ReadonlySet<string>, graphs: BlueprintGraph[]): UiAnimationClip[] {
  const referenced = new Set(graphs.flatMap(graph => graph.nodes.map(clipReference)));
  return cloneData((project.ui.animations ?? []).filter(clip => clip.pageId === pageId && clip.tracks.some(track => ids.has(track.componentId))
    && (!pageId.startsWith('ui:') || (clip.uiInstanceId ?? 'base') === (project.ui.activeInstanceId ?? 'base'))
    && (referenced.has(clip.id) || clip.tracks.every(track => ids.has(track.componentId)))));
}
