import type { BlueprintGraph, BlueprintNode } from './model';
import { blueprintMeasuredNodeSize } from './blueprint-node-layout';

export type BlueprintAlignOperation =
  | 'alignLeft' | 'alignCenterX' | 'alignRight'
  | 'alignTop' | 'alignMiddleY' | 'alignBottom'
  | 'distributeHorizontal' | 'distributeVertical'
  | 'straightenConnections';

export interface BlueprintNodeBounds { x: number; y: number; width: number; height: number }
export interface BlueprintAlignResult {
  changed: boolean;
  positions: ReadonlyMap<string, { x: number; y: number }>;
  reason?: string;
}

type Position = { x: number; y: number };
const unchanged = (reason?: string): BlueprintAlignResult => ({ changed: false, positions: new Map(), ...(reason ? { reason } : {}) });
const coordinate = (value: number) => Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER;
const halfPixel = (value: number) => Math.abs(value) < Number.MAX_SAFE_INTEGER / 2 ? Math.round(value * 2) / 2 : value;

/** Coordinates and measurements share the graph's coordinate space, never client pixels. */
function nodeBounds(node: BlueprintNode, measured?: BlueprintNodeBounds): BlueprintNodeBounds {
  const size = blueprintMeasuredNodeSize(node, { parametersCollapsed: node.collapsed }, measured);
  return { x: measured && coordinate(measured.x) ? measured.x : node.x, y: measured && coordinate(measured.y) ? measured.y : node.y, ...size };
}

function movedPositions(nodes: ReadonlyMap<string, BlueprintNode>, candidates: ReadonlyMap<string, Position>): BlueprintAlignResult {
  const positions = new Map<string, Position>();
  for (const [id, candidate] of candidates) {
    const node = nodes.get(id)!;
    if (!coordinate(candidate.x) || !coordinate(candidate.y)) return unchanged('排列后的位置超出画布坐标范围，未移动节点。');
    // Ignore subpixel measurement noise before rounding; don't create a history entry for it.
    if (Math.hypot(candidate.x - node.x, candidate.y - node.y) < .5) continue;
    const x = candidate.x === node.x ? node.x : halfPixel(candidate.x);
    const y = candidate.y === node.y ? node.y : halfPixel(candidate.y);
    if (Math.hypot(x - node.x, y - node.y) >= .5) positions.set(id, { x: x === 0 ? 0 : x, y: y === 0 ? 0 : y });
  }
  return { changed: positions.size > 0, positions };
}

/** A coordinate-only proposal. The caller applies all returned positions in one authoring transaction. */
export function computeBlueprintAlignment(
  graph: BlueprintGraph,
  selection: { nodeIds: readonly string[]; linkIds?: readonly string[] },
  operation: BlueprintAlignOperation,
  bounds: ReadonlyMap<string, BlueprintNodeBounds>,
  pinOffsets?: ReadonlyMap<string, number>,
): BlueprintAlignResult {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  if (nodes.size !== graph.nodes.length) return unchanged('蓝图节点标识不唯一，请先修复后再排列。');
  const selected = new Set(selection.nodeIds);
  if ([...selected].some(id => !nodes.has(id))) return unchanged('所选节点已变化，请重新选择。');
  const geometry = new Map<string, BlueprintNodeBounds>();
  const rectangle = (id: string) => {
    let value = geometry.get(id);
    if (!value) { value = nodeBounds(nodes.get(id)!, bounds.get(id)); geometry.set(id, value); }
    return value;
  };
  const valid = (ids: Iterable<string>) => [...ids].every(id => {
    const box = rectangle(id);
    return coordinate(box.x) && coordinate(box.y) && coordinate(box.width) && coordinate(box.height)
      && coordinate(box.x + box.width) && coordinate(box.y + box.height);
  });
  const candidates = new Map<string, Position>();

  if (operation === 'straightenConnections') {
    const chosen = new Set(selection.linkIds ?? []);
    if (chosen.size && [...chosen].some(id => !graph.links.some(link => link.id === id))) return unchanged('所选连线已变化，请重新选择。');
    const links = graph.links.filter(link => chosen.size ? chosen.has(link.id) : selected.has(link.fromNodeId) && selected.has(link.toNodeId));
    if (!links.length) return unchanged('需选中连线或至少 2 个相连节点，才能拉直连线。');
    for (const link of links) {
      const from = nodes.get(link.fromNodeId)?.pins.find(pin => pin.id === link.fromPinId);
      const to = nodes.get(link.toNodeId)?.pins.find(pin => pin.id === link.toPinId);
      if (!from || !to || from.direction !== 'output' || to.direction !== 'input' || (from.dataType === 'exec') !== (to.dataType === 'exec')) {
        return unchanged('所选连线的节点或端口无效，请先修复连线。');
      }
    }
    const involved = new Set(links.flatMap(link => [link.fromNodeId, link.toNodeId]));
    if (!valid(involved)) return unchanged('节点位置或尺寸无效，未移动节点。');
    const incoming = new Map<string, typeof links>(), outgoing = new Map<string, typeof links>();
    for (const link of links) {
      incoming.set(link.toNodeId, [...incoming.get(link.toNodeId) ?? [], link]);
      outgoing.set(link.fromNodeId, [...outgoing.get(link.fromNodeId) ?? [], link]);
    }
    const degrees = new Map([...involved].map(id => [id, incoming.get(id)?.length ?? 0]));
    const ready = graph.nodes.filter(node => involved.has(node.id) && degrees.get(node.id) === 0).map(node => node.id);
    const order: string[] = [];
    while (ready.length) {
      const id = ready.shift()!; order.push(id);
      for (const link of outgoing.get(id) ?? []) {
        const remaining = degrees.get(link.toNodeId)! - 1; degrees.set(link.toNodeId, remaining);
        if (!remaining) ready.push(link.toNodeId);
      }
    }
    if (order.length !== involved.size) return unchanged('所选连线形成回路，请分段选择后拉直。');
    const offset = (nodeId: string, pinId: string) => {
      const measured = pinOffsets?.get(nodeId + ':' + pinId);
      return measured !== undefined && coordinate(measured) ? measured : rectangle(nodeId).height / 2;
    };
    for (const id of order) {
      const inputs = incoming.get(id);
      if (!inputs?.length) continue; // Keep each root anchored.
      const expected = inputs.map(link => (candidates.get(link.fromNodeId)?.y ?? rectangle(link.fromNodeId).y)
        + offset(link.fromNodeId, link.fromPinId) - offset(id, link.toPinId));
      if (expected.some(y => !coordinate(y))) return unchanged('拉直后的位置超出画布坐标范围，未移动节点。');
      if (expected.some(y => Math.abs(y - expected[0]) >= .5)) return unchanged('汇合连线的端口高度冲突，无法同时拉直；请分别选择连线。');
      const node = nodes.get(id)!;
      // Keep the same position that will actually be committed when aligning the next link.
      const y = Math.abs(expected[0] - node.y) < .5 ? node.y : halfPixel(expected[0]);
      candidates.set(id, { x: node.x, y });
    }
    return movedPositions(nodes, candidates);
  }

  const distribution = operation === 'distributeHorizontal' || operation === 'distributeVertical';
  if (selected.size < (distribution ? 3 : 2)) return unchanged(distribution ? '等距分布需选中至少 3 个节点。' : '对齐需选中至少 2 个节点。');
  if (!valid(selected)) return unchanged('节点位置或尺寸无效，未移动节点。');
  const ids = graph.nodes.filter(node => selected.has(node.id)).map(node => node.id);
  const left = Math.min(...ids.map(id => rectangle(id).x));
  const right = Math.max(...ids.map(id => rectangle(id).x + rectangle(id).width));
  const top = Math.min(...ids.map(id => rectangle(id).y));
  const bottom = Math.max(...ids.map(id => rectangle(id).y + rectangle(id).height));
  if (distribution) {
    const horizontal = operation === 'distributeHorizontal';
    const center = (id: string) => { const box = rectangle(id); return horizontal ? box.x + box.width / 2 : box.y + box.height / 2; };
    const ordered = [...ids].sort((a, b) => center(a) - center(b));
    const first = center(ordered[0]), last = center(ordered.at(-1)!);
    for (let index = 1; index < ordered.length - 1; index++) {
      const id = ordered[index], node = nodes.get(id)!, box = rectangle(id), progress = index / (ordered.length - 1);
      const position = first * (1 - progress) + last * progress;
      candidates.set(id, horizontal ? { x: position - box.width / 2, y: node.y } : { x: node.x, y: position - box.height / 2 });
    }
  } else {
    for (const id of ids) {
      const node = nodes.get(id)!, box = rectangle(id);
      switch (operation) {
        case 'alignLeft': candidates.set(id, { x: left, y: node.y }); break;
        case 'alignCenterX': candidates.set(id, { x: left / 2 + right / 2 - box.width / 2, y: node.y }); break;
        case 'alignRight': candidates.set(id, { x: right - box.width, y: node.y }); break;
        case 'alignTop': candidates.set(id, { x: node.x, y: top }); break;
        case 'alignMiddleY': candidates.set(id, { x: node.x, y: top / 2 + bottom / 2 - box.height / 2 }); break;
        case 'alignBottom': candidates.set(id, { x: node.x, y: bottom - box.height }); break;
        default: return unchanged('不支持此排列操作。');
      }
    }
  }
  return movedPositions(nodes, candidates);
}
