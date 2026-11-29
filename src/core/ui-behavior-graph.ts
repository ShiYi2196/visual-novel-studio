import type { BlueprintGraph, BlueprintNode, BlueprintPin, Project } from './model';
import { blueprintMeasuredNodeSize } from './blueprint-node-layout';
import { formatNumber, preferenceInfo } from './preferences';
import { sameProjectValue } from './project-history';
import { cloneData } from './project-mutation';
import { uiActionInfo } from './ui-action-authoring';
import type { UiBehaviorTargetKind } from './ui-behavior-definition';
import { projectGraphs } from './project-resources';
import { uiControllerSlotSourceSchema, type UiControllerSlotSource } from './ui-controller-schema';
import { bindingNames, componentNames, uiStageDisplayName } from './ui-names';

export const uiComponentRouteNodeType = 'uiComponentRoute';
export const uiComponentRouteTargetPin = (): BlueprintPin => ({ id: 'target', name: '目标组件', direction: 'input', dataType: 'component', required: false });

export function parseUiComponentRouteProperty(node: BlueprintNode): UiControllerSlotSource | undefined {
  if (node.type !== uiComponentRouteNodeType || typeof node.properties.route !== 'string') return;
  try {
    const result = uiControllerSlotSourceSchema.safeParse(JSON.parse(node.properties.route));
    return result.success ? result.data : undefined;
  }
  catch { return; }
}

export function serializeUiComponentRoute(route: UiControllerSlotSource): string {
  return JSON.stringify(uiControllerSlotSourceSchema.parse(route));
}

export function uiComponentRouteSummary(route: UiControllerSlotSource, project?: Project): string {
  const properties = { text: '文字', visible: '可见性', value: '进度', asset: '素材' };
  switch (route.kind) {
    case 'action': {
      const label = '按钮操作 · ' + uiActionInfo[route.action].name;
      if (route.action === 'blueprint') return `${label} · ${projectGraphs(project).find(graph => graph.id === route.blueprintId)?.name ?? route.blueprintId ?? '未选择蓝图'}`;
      if (route.action !== 'setPlayerPreference' || !route.preference) return label;
      const setting = preferenceInfo(project, route.preference), value = route.preferenceValue;
      const display = typeof value === 'number' ? formatNumber(value, setting) : typeof value === 'boolean' ? value ? '开启' : '关闭' : value ?? '未设置';
      const character = route.characterId ? ' · ' + (project?.characters.find(item => item.id === route.characterId)?.name ?? route.characterId) : '';
      return `${label} · ${setting.name}${character} → ${display}`;
    }
    case 'text': return '系统文字 · ' + (route.binding === 'dialogue' ? '对白正文' : bindingNames[route.binding]);
    case 'view': return '系统' + (['choiceList', 'saveSlots', 'historyList', 'galleryGrid', 'musicTrackList', 'voiceCollection', 'chapterList'].includes(route.view) ? '列表' : '区域') + ' · ' + (route.view === 'saveSlots' ? '存档槽位' : componentNames[route.view]);
    case 'stage': return '舞台显示 · 演出区域';
    case 'stageDisplay': return '舞台显示 · ' + uiStageDisplayName;
    case 'preference': return '玩家设置 · ' + preferenceInfo(project, route.preference).name + (route.characterId ? ' · ' + (project?.characters.find(character => character.id === route.characterId)?.name ?? route.characterId) : '');
    case 'input': case 'display': {
      const name = project?.variables.find(variable => variable.id === route.parameterId)?.name ?? route.parameterId;
      return route.kind === 'input' ? '参数输入 · ' + name : `参数显示 · ${name} → ${properties[route.property]}`;
    }
    case 'pageInput': case 'pageOutput': {
      const contract = project?.ui.pageInterfaces?.[route.pageId];
      const name = (route.kind === 'pageInput' ? contract?.inputs : contract?.outputs)?.find(field => field.id === route.parameterId)?.name ?? route.parameterId;
      return route.kind === 'pageInput' ? `页面输入 · ${name} → ${properties[route.property]}` : '页面结果 · ' + name;
    }
  }
}

function editableDefinition(graph: BlueprintGraph) {
  return graph.kind === 'function' && !!graph.componentDefinition && !graph.script && !graph.native;
}

export function needsUiBehaviorRouteProjection(graph: BlueprintGraph): boolean {
  if (!editableDefinition(graph) || !graph.componentDefinition?.routes || graph.nodes.some(node => node.type === uiComponentRouteNodeType)) return false;
  const routes = graph.componentDefinition.routes;
  const count = graph.exposedInputs.filter(pin => pin.dataType === 'component' && Object.hasOwn(routes, pin.id)).length;
  return count > 0 && graph.nodes.length + count * 2 <= 512 && graph.links.length + count <= 2048;
}

function defaultTarget(route: UiControllerSlotSource, newBinding: boolean): UiBehaviorTargetKind | undefined {
  if (route.kind === 'action') return 'button';
  if (route.kind === 'text') return 'text';
  if (route.kind === 'stageDisplay') return 'stageDisplay';
  if ((route.kind === 'display' || route.kind === 'pageInput') && route.property === 'value') return 'progress';
  if (route.kind === 'preference' && preferenceInfo(undefined, route.preference).type !== 'number') return 'preferenceChoice';
  if (!newBinding) return;
  if (route.kind === 'view') return 'panel';
  if (route.kind === 'preference') return 'preference';
  if (route.kind === 'input' || route.kind === 'pageOutput') return 'preferenceChoice';
  if (route.kind === 'display' || route.kind === 'pageInput') {
    if (route.property === 'text') return 'text';
    if (route.property === 'asset') return 'image';
  }
}

function routeConnections(graph: BlueprintGraph) {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const inputs = new Set(graph.exposedInputs.filter(pin => pin.dataType === 'component').map(pin => pin.id));
  const incoming = new Map<string, BlueprintGraph['links']>();
  for (const link of graph.links) if (link.toPinId === 'target') {
    const links = incoming.get(link.toNodeId);
    if (links) links.push(link); else incoming.set(link.toNodeId, [link]);
  }
  return graph.nodes.filter(node => node.type === uiComponentRouteNodeType).map(node => {
    const links = incoming.get(node.id) ?? [], link = links.length === 1 ? links[0] : undefined;
    const reader = link?.fromPinId === 'value' ? nodes.get(link.fromNodeId) : undefined;
    const inputId = reader?.type === 'getInput' && typeof reader.properties.inputId === 'string' ? reader.properties.inputId : undefined;
    const targetValid = node.pins.length === 1 && node.pins[0].id === 'target' && node.pins[0].direction === 'input' && node.pins[0].dataType === 'component';
    return { node, reader, inputId, targetValid, valid: !!inputId && inputs.has(inputId) && !!reader?.pins.some(pin => pin.id === 'value' && pin.direction === 'output' && pin.dataType === 'component'), route: parseUiComponentRouteProperty(node) };
  });
}

export function uiComponentRouteNodeProblems(graph: BlueprintGraph): { nodeId: string; message: string }[] {
  const problems: { nodeId: string; message: string }[] = [], claimed = new Map<string, string[]>();
  const connections = routeConnections(graph);
  for (const { node, inputId, valid, targetValid, route } of connections) {
    const issue = (message: string) => problems.push({ nodeId: node.id, message });
    if (!editableDefinition(graph)) issue('页面功能接线只能放在已声明为组件的函数蓝图中。');
    if (!route) issue('页面功能配置无效，请重新选择功能。');
    if (!targetValid) issue('页面功能接线只接受一个“目标组件”输入。');
    if (!valid || !inputId) issue('请从一个公开组件输入的“读取输入”节点连接到目标组件。');
    else {
      const owners = claimed.get(inputId);
      if (owners) owners.push(node.id); else claimed.set(inputId, [node.id]);
      if (route && editableDefinition(graph) && !sameProjectValue(graph.componentDefinition?.routes?.[inputId], route)) issue('画布接线与组件字段的页面功能不一致，请重新选择功能或同步画布。');
    }
  }
  for (const [inputId, owners] of claimed) if (owners.length > 1) {
    const name = graph.exposedInputs.find(pin => pin.id === inputId)?.name ?? inputId;
    for (const nodeId of owners) problems.push({ nodeId, message: `组件输入“${name}”重复接出页面功能，请只保留一条接线。` });
  }
  if (connections.length) for (const inputId of Object.keys(graph.componentDefinition?.routes ?? {})) if (!claimed.has(inputId)) {
    const reader = graph.nodes.find(node => node.type === 'getInput' && node.properties.inputId === inputId);
    const name = graph.exposedInputs.find(pin => pin.id === inputId)?.name ?? inputId;
    problems.push({ nodeId: reader?.id ?? connections[0].node.id, message: `组件字段“${name}”已声明页面功能，但画布中没有对应的有效接线。` });
  }
  return problems;
}

export function syncUiBehaviorRoutesFromGraph(graph: BlueprintGraph, canvasEdited = false, pastedNodeIds?: readonly string[]): void {
  const definition = graph.componentDefinition;
  if (!definition || !editableDefinition(graph)) return;
  const connections = routeConnections(graph);
  if (!connections.length && !canvasEdited && !graph.nodes.some(node => node.type === 'getInput' && typeof node.properties.uiRoutePair === 'number')) return;
  const pasted = pastedNodeIds && new Set(pastedNodeIds);
  const occupied = new Set(pasted ? Object.keys(definition.routes ?? {}) : []);
  if (pasted) for (const { node, inputId, valid, targetValid } of connections) {
    if (inputId && valid && targetValid && !pasted.has(node.id)) occupied.add(inputId);
  }
  const routes = new Map<string, UiControllerSlotSource | undefined>();
  for (const { node, inputId, valid, targetValid, route } of connections) if (valid && targetValid && inputId) {
    if (pasted) {
      if (!pasted.has(node.id)) continue;
      if (occupied.has(inputId) || routes.has(inputId)) {
        const name = graph.exposedInputs.find(pin => pin.id === inputId)?.name ?? inputId;
        throw new Error(`组件字段“${name}”的页面功能接线重复，未粘贴。每个字段只能有一条页面功能接线。`);
      }
    }
    routes.set(inputId, routes.has(inputId) ? undefined : route);
  }
  const next: Record<string, UiControllerSlotSource> = pasted ? { ...definition.routes } : {};
  for (const pin of graph.exposedInputs) {
    const route = routes.get(pin.id);
    if (!route) continue;
    const kind = defaultTarget(route, !Object.hasOwn(definition.routes ?? {}, pin.id));
    if (kind && !Object.hasOwn(definition.targets ?? {}, pin.id)) (definition.targets ??= {})[pin.id] = kind;
    next[pin.id] = route;
  }
  if (Object.keys(next).length) {
    if (!sameProjectValue(next, definition.routes)) definition.routes = next;
  } else if (!pasted) delete definition.routes;
}

function routeId(graphId: string, inputId: string, role: 'get' | 'use' | 'link', reserved: Set<string>) {
  const key = `${graphId}:${inputId}`;
  let hash = 2166136261;
  for (const character of key) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  const base = `uir_${role}_${graphId.slice(0, 20)}_${inputId.slice(0, 18)}_${(hash >>> 0).toString(36)}`;
  let id = base, suffix = 1;
  while (reserved.has(id)) id = `${base}_${suffix++}`;
  reserved.add(id);
  return id;
}

const rowsPerColumn = 6, rowHeight = 156;
const positionFor = (slot: number) => ({ x: 80 + Math.floor(slot / rowsPerColumn) * 800, y: 80 + slot % rowsPerColumn * rowHeight });

export function syncUiBehaviorGraphFromRoutes(graph: BlueprintGraph): void {
  if (!editableDefinition(graph)) return;
  const routes = graph.componentDefinition?.routes ?? {}, inputs = graph.exposedInputs.filter(pin => pin.dataType === 'component' && Object.hasOwn(routes, pin.id));
  const wanted = new Set(inputs.map(pin => pin.id)), paired = new Set<string>(), removed = new Set<string>(), candidateReaders = new Set<string>();
  for (const { node, reader, inputId } of routeConnections(graph)) {
    if (!inputId || !reader) continue;
    if (!wanted.has(inputId) || paired.has(inputId)) { removed.add(node.id); if (typeof reader.properties.uiRoutePair === 'number') candidateReaders.add(reader.id); continue; }
    paired.add(inputId);
    node.properties.route = serializeUiComponentRoute(routes[inputId]);
  }
  if (removed.size) {
    for (const id of candidateReaders) if (!graph.links.some(link => link.fromNodeId === id && !removed.has(link.toNodeId))) removed.add(id);
    graph.nodes = graph.nodes.filter(node => !removed.has(node.id));
    graph.links = graph.links.filter(link => !removed.has(link.fromNodeId) && !removed.has(link.toNodeId));
  }
  const reserved = new Set([graph.id, ...graph.nodes.map(node => node.id), ...graph.links.map(link => link.id)]);
  const occupied = graph.nodes.map(node => ({ x: node.x, y: node.y, ...blueprintMeasuredNodeSize(node, {}) }));
  const pairNumbers = new Set(graph.nodes.flatMap(node => typeof node.properties.uiRoutePair === 'number' ? [node.properties.uiRoutePair] : []));
  let pairNumber = 1;
  for (const [index, pin] of inputs.entries()) {
    if (paired.has(pin.id)) continue;
    let reader = graph.nodes.find(node => node.type === 'getInput' && typeof node.properties.uiRoutePair === 'number' && node.properties.inputId === pin.id);
    const previousPair = reader?.properties.uiRoutePair;
    const detached = previousPair !== undefined && graph.nodes.find(node => node.type === uiComponentRouteNodeType && node.properties.uiRoutePair === previousPair && !graph.links.some(link => link.toNodeId === node.id));
    if (reader && detached) {
      detached.properties.route = serializeUiComponentRoute(routes[pin.id]);
      graph.links.push({ id: routeId(graph.id, pin.id, 'link', reserved), fromNodeId: reader.id, fromPinId: 'value', toNodeId: detached.id, toPinId: 'target' });
      continue;
    }
    while (pairNumbers.has(pairNumber)) pairNumber++;
    pairNumbers.add(pairNumber);
    let slot = index, position = positionFor(slot);
    while (occupied.some(bounds => position.x < bounds.x + bounds.width + 20 && position.x + 668 > bounds.x && position.y < bounds.y + bounds.height + 16 && position.y + 132 > bounds.y)) position = positionFor(++slot);
    if (!reader) {
      reader = { id: routeId(graph.id, pin.id, 'get', reserved), name: '读取输入', type: 'getInput', ...position, collapsed: false,
        pins: [{ id: 'value', name: '值', direction: 'output', dataType: 'component', required: false }], properties: { inputId: pin.id, uiRoutePair: pairNumber } };
      graph.nodes.push(reader);
    } else reader.properties.uiRoutePair = pairNumber;
    const node: BlueprintNode = { id: routeId(graph.id, pin.id, 'use', reserved), type: uiComponentRouteNodeType, name: '页面功能接线', x: position.x + 360, y: position.y, collapsed: false,
      pins: [uiComponentRouteTargetPin()], properties: { route: serializeUiComponentRoute(routes[pin.id]), uiRoutePair: pairNumber } };
    graph.nodes.push(node);
    graph.links.push({ id: routeId(graph.id, pin.id, 'link', reserved), fromNodeId: reader.id, fromPinId: 'value', toNodeId: node.id, toPinId: 'target' });
    occupied.push({ ...position, width: 648, height: 120 });
  }
  if (graph.nodes.length > 512 || graph.links.length > 2048) throw new Error('同步页面功能会超过蓝图的节点或连线上限，请先拆分蓝图。');
}

export function materializeUiBehaviorRouteNodesInPlace(graph: BlueprintGraph): void {
  if (needsUiBehaviorRouteProjection(graph) && graph.nodes.length) {
    const rows = graph.exposedInputs.filter(pin => pin.dataType === 'component' && Object.hasOwn(graph.componentDefinition!.routes!, pin.id)).length;
    const offset = 80 + Math.min(rowsPerColumn, rows) * rowHeight - Math.min(...graph.nodes.map(node => node.y));
    if (rows && offset > 0) for (const node of graph.nodes) node.y += offset;
  }
  syncUiBehaviorGraphFromRoutes(graph);
}

export function materializeUiBehaviorRouteNodes(graph: BlueprintGraph): BlueprintGraph {
  const result = cloneData(graph);
  materializeUiBehaviorRouteNodesInPlace(result);
  return result;
}
