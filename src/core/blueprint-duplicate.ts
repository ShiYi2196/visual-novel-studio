import { cloneData } from './clone-data';
import { makeId, type BlueprintGraph } from './model';

export interface BlueprintDuplicateResult {
  nodeIds: string[];
  linkIds: string[];
  omittedEvent: boolean;
  omittedRouteCount: number;
}

const coordinate = (value: number) => Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER;
const positionKey = (x: number, y: number) => JSON.stringify([x, y]);

/** Duplicate within one graph. All checks and detached copies precede the single append phase. */
export function duplicateBlueprintSelection(
  graph: BlueprintGraph,
  nodeIds: readonly string[],
  offset: { x: number; y: number } = { x: 48, y: 48 },
): BlueprintDuplicateResult {
  if (graph.native || graph.script) throw new Error('代码入口不能复制画布节点，请在普通蓝图中操作。');
  if (graph.timeline || graph.timelineComponent || graph.performanceKind || graph.visualComposition || graph.compositionContainer) {
    throw new Error('时间轴和组合请在各自的编辑器中复制，不能仅复制其逻辑节点。');
  }
  const selected = new Set(nodeIds), byId = new Map(graph.nodes.map(node => [node.id, node]));
  if (!selected.size) throw new Error('请先选中要复制的节点。');
  if (byId.size !== graph.nodes.length || new Set(graph.links.map(link => link.id)).size !== graph.links.length) throw new Error('蓝图中存在重复标识，请先修复后再复制。');
  if ([...selected].some(id => !byId.has(id))) throw new Error('所选节点已变化，请重新选择后复制。');
  const source = graph.nodes.filter(node => selected.has(node.id));
  const omittedEvent = source.some(node => node.type === 'event');
  const omittedRouteCount = source.filter(node => node.type === 'uiComponentRoute').length;
  const included = source.filter(node => node.type !== 'event' && node.type !== 'uiComponentRoute');
  if (!included.length) throw new Error('事件入口与页面功能接线不支持复制，请选择其他节点。');
  const ids = new Set(included.map(node => node.id));
  const internal = graph.links.filter(link => ids.has(link.fromNodeId) && ids.has(link.toNodeId));
  if (graph.nodes.length + included.length > 512 || graph.links.length + internal.length > 2048) {
    throw new Error('复制后会超过每张蓝图 512 个节点或 2048 条连线的上限，未复制任何内容。');
  }
  for (const link of internal) {
    const from = byId.get(link.fromNodeId)!.pins.find(pin => pin.id === link.fromPinId);
    const to = byId.get(link.toNodeId)!.pins.find(pin => pin.id === link.toPinId);
    if (!from || !to || from.direction !== 'output' || to.direction !== 'input') throw new Error('所选节点之间存在失效连线，请先修复后再复制。');
  }
  if (!coordinate(offset.x) || !coordinate(offset.y) || included.some(node => !coordinate(node.x) || !coordinate(node.y))) {
    throw new Error('复制偏移或节点位置无效，未复制任何内容。');
  }
  const occupied = new Set(graph.nodes.map(node => positionKey(node.x, node.y)));
  let shift = 0;
  // Each original/copy pair can obstruct at most one step. Keep the whole subgraph's relative layout.
  const placementLimit = graph.nodes.length * included.length + 1;
  while (shift < placementLimit && included.some(node => occupied.has(positionKey(node.x + offset.x + shift * 24, node.y + offset.y + shift * 24)))) shift++;
  if (shift === placementLimit) throw new Error('找不到可用的复制位置，请移动节点后重试。');
  const copied = included.map(node => {
    const copy = cloneData(node);
    copy.x += offset.x + shift * 24; copy.y += offset.y + shift * 24;
    if (!coordinate(copy.x) || !coordinate(copy.y)) throw new Error('复制后的位置超出画布坐标范围，未复制任何内容。');
    return copy;
  });
  const links = internal.map(link => cloneData(link));
  const used = new Set([...graph.nodes, ...graph.links].map(item => item.id));
  const fresh = (prefix: 'bpnode' | 'bplink') => {
    const id = makeId(prefix);
    if (used.has(id)) throw new Error('新标识发生冲突，请重新复制；原图保持不变。');
    used.add(id); return id;
  };
  const replacements = new Map<string, string>();
  for (const node of copied) {
    const id = fresh('bpnode'); replacements.set(node.id, id); node.id = id;
  }
  for (const link of links) {
    link.id = fresh('bplink');
    link.fromNodeId = replacements.get(link.fromNodeId)!;
    link.toNodeId = replacements.get(link.toNodeId)!;
  }
  graph.nodes.push(...copied);
  graph.links.push(...links);
  return { nodeIds: copied.map(node => node.id), linkIds: links.map(link => link.id), omittedEvent, omittedRouteCount };
}
