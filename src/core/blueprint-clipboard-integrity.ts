import { blueprintPinsCompatible } from './blueprint';
import { rawSavedBlueprintAction } from './blueprint-authoring';
import type { BlueprintFragment } from './blueprint-clipboard';
import { isBlueprintModuleCall } from './blueprint-tasks';
import { effectiveCharacter, type BlueprintGraph, type BlueprintLink, type BlueprintNode, type Project } from './model';
import { sameProjectValue } from './project-history';
import { projectGraphs } from './project-resources';
import { textCommandAction } from './text-script';

function keepsActionFields(source: string, current: string): boolean {
  try {
    const pending: [unknown, unknown][] = [[JSON.parse(source), JSON.parse(current)]];
    while (pending.length) {
      const [before, after] = pending.pop()!;
      if (before === after) continue;
      if (!before || !after || typeof before !== 'object' || typeof after !== 'object') return false;
      if (Array.isArray(before) !== Array.isArray(after) || Array.isArray(before) && before.length !== (after as unknown[]).length) return false;
      for (const [key, value] of Object.entries(before)) {
        if (!Object.hasOwn(after, key)) return false;
        pending.push([value, (after as Record<string, unknown>)[key]]);
      }
    }
    return true;
  } catch { return false; }
}

export function assertBlueprintFragmentIntact(before: BlueprintGraph, after: BlueprintGraph, fragment: BlueprintFragment, inserted: { nodeIds: string[]; linkIds: string[] }): void {
  const newNodes = new Set(inserted.nodeIds), newLinks = new Set(inserted.linkIds);
  if (newNodes.size !== fragment.nodes.length || newLinks.size !== fragment.links.length ||
      after.nodes.length !== before.nodes.length + newNodes.size || after.links.length !== before.links.length + newLinks.size) {
    throw new Error('目标蓝图的接口不能保留全部节点和连线，未粘贴。请核对两个工程的参数接口。');
  }
  if (!sameProjectValue(before, { ...after, nodes: after.nodes.filter(node => !newNodes.has(node.id)), links: after.links.filter(link => !newLinks.has(link.id)) })) {
    throw new Error('粘贴会改动目标蓝图原有的节点、连线或接口，已取消。请先检查目标蓝图。');
  }

  const nodes = new Map(after.nodes.map(node => [node.id, node])), links = new Map(after.links.map(link => [link.id, link]));
  const remapped = new Map(fragment.nodes.map((source, index) => [source.id, inserted.nodeIds[index]]));
  for (const source of fragment.nodes) {
    const node = nodes.get(remapped.get(source.id)!);
    if (!node || node.type !== source.type || node.name !== source.name || !sameProjectValue(source.pageOpening, node.pageOpening)) {
      throw new Error(`无法保留“${source.name}”的节点设置，未粘贴。`);
    }
    const pins = new Map(node.pins.map(pin => [pin.id, pin]));
    for (const pin of source.pins) {
      const targetPin = pins.get(pin.id);
      if (targetPin?.direction !== pin.direction || targetPin.dataType !== pin.dataType) {
        throw new Error(`“${source.name}”的“${pin.name}”在目标工程不存在或类型不同，未粘贴。请先核对目标接口。`);
      }
    }
    for (const [key, value] of Object.entries(source.properties)) {
      const current = node.properties[key];
      if (sameProjectValue(value, current)) continue;
      if (key === 'action' && source.type === 'savedAction' && typeof value === 'string' && typeof current === 'string' && keepsActionFields(value, current)) continue;
      if (key === 'pageId' && value === '' && after.uiPageId && current === after.uiPageId) continue;
      throw new Error(`“${source.name}”的参数“${pins.get(key)?.name ?? key}”会被目标接口改写，未粘贴。请先核对该节点依赖的资源。`);
    }
  }
  for (const [index, source] of fragment.links.entries()) {
    const link = links.get(inserted.linkIds[index]);
    const from = link && nodes.get(link.fromNodeId)?.pins.find(pin => pin.id === link.fromPinId);
    const to = link && nodes.get(link.toNodeId)?.pins.find(pin => pin.id === link.toPinId);
    if (!link || link.fromNodeId !== remapped.get(source.fromNodeId) || link.toNodeId !== remapped.get(source.toNodeId) ||
      link.fromPinId !== source.fromPinId || link.toPinId !== source.toPinId || !from || !to || !blueprintPinsCompatible(from, to)) {
      throw new Error('目标接口不能原样保留片段的内部连线，未粘贴。请检查连接点和数据类型。');
    }
  }
}

export function assertBlueprintFragmentCalls(project: Project, target: BlueprintGraph, fragment: BlueprintFragment): void {
  const characterGraphs = new Map<string, string | undefined>();
  const characterGraph = (id: unknown) => {
    if (typeof id !== 'string' || !id) return;
    if (!characterGraphs.has(id)) characterGraphs.set(id, effectiveCharacter(project, id)?.blueprintId);
    return characterGraphs.get(id);
  };
  const calledGraphs = (nodes: BlueprintNode[], links: BlueprintLink[]) => {
    const ids = new Set<string>(), wiredCharacters = new Set(links.filter(link => link.toPinId === 'characterId').map(link => link.toNodeId));
    for (const node of nodes) {
      let id: unknown;
      if (isBlueprintModuleCall(node.type)) id = node.properties.graphId;
      else if (node.type === 'showCharacter' && !wiredCharacters.has(node.id)) id = characterGraph(node.properties.characterId);
      else if (node.type === 'savedAction' || node.type === 'sceneAction') {
        const action = node.type === 'savedAction' ? rawSavedBlueprintAction(node) : textCommandAction(project, String(node.properties.command ?? ''));
        if (action?.kind === 'blueprint') id = action.blueprintId;
        else if (action?.kind === 'show') id = characterGraph(action.characterId);
      }
      if (typeof id === 'string' && id) ids.add(id);
    }
    return ids;
  };
  const pending = [...calledGraphs(fragment.nodes, fragment.links)];
  if (!pending.length) return;
  const graphs = new Map(projectGraphs(project).map(graph => [graph.id, graph])), seen = new Set<string>();
  while (pending.length) {
    const id = pending.pop()!;
    if (id === target.id) throw new Error(`片段会让“${target.name}”直接或间接调用自身，未粘贴。请改用不在这条调用链上的蓝图。`);
    if (seen.has(id)) continue;
    seen.add(id);
    const graph = graphs.get(id);
    if (graph) for (const callee of calledGraphs(graph.nodes, graph.links)) if (!seen.has(callee)) pending.push(callee);
  }
}
