import { blueprintCatalog, blueprintNodeDefaults, blueprintPinsCompatible, callablePins, connectBlueprintPins, synchronizeBlueprintNodeValuePins, type BlueprintNodeType } from './blueprint';
import { blueprintCapabilityCheck } from './blueprint-capabilities';
import { initializeUiPlaybackNode } from './blueprint-ui-playback';
import { cloneData } from './clone-data';
import { makeId, type BlueprintGraph, type BlueprintNode, type Project } from './model';
import { uiPageInterface } from './ui-page-interface';
import { projectGraphs } from './project-resources';
import { ensureUiPageEvent, ownsUiEventGraph } from './ui-logic';
import { uiPage } from './ui-pages';
import { uiEventExecPins, uiEventExecutionLinks, uiPageEventEntries, uiPageEventList, type UiEventPort, type UiPageEventPhase } from './ui-page-event-list';

export const uiPageEventOperationTypes: readonly BlueprintNodeType[] = [
  'playMusic', 'playSound', 'stopMusic', 'setMusicVolume', 'playAudio', 'pauseAudio', 'stopAudio',
  'delay', 'branch', 'sequence', 'switchValue', 'confirmMessage', 'openDataDialog', 'finishDataDialog',
  'showUiPage', 'closeUiPage', 'preventPageClose', 'setPageOutput', 'setVariable',
  'playUiAnimation', 'playUiAnimationPreset', 'stopUiAnimationPlayback', 'animateUiProperty', 'stopUiAnimation',
  'setUiProperty', 'resetUiProperty', 'focusUiComponent', 'playUiVideo', 'pauseUiVideo', 'stopUiVideo',
  'playSpine', 'pauseSpine', 'setSpineSpeed', 'callFunction', 'callMacro', 'return',
];

export interface UiEventEditTarget { pageId: string; graphId: string; entryId: string }

function editableGraph(project: Project, target: UiEventEditTarget) {
  const graph = projectGraphs(project).find(graph => graph.id === target.graphId);
  if (!graph || !ownsUiEventGraph(project, graph, target.pageId) || graph.script || graph.native || graph.componentDefinition) throw new Error('此入口来自继承或共用蓝图，请在原事件图中编辑。');
  const phases: UiPageEventPhase[] = ['show', 'created', 'focusGained', 'focusLost', 'closeRequested', 'closed'];
  if (!phases.some(phase => uiPageEventEntries(project, target.pageId, phase).some(entry => entry.graph.id === graph.id && entry.node?.id === target.entryId))) throw new Error('页面事件入口已变化，请重新选择。');
  return graph;
}

function displayedNode(graph: BlueprintGraph, entryId: string, nodeId: string) {
  const collect = (list: ReturnType<typeof uiPageEventList>): BlueprintNode[] => list.rows.flatMap(row => row.reference ? [] : [row.node, ...row.branches.flatMap(branch => collect(branch.list))]);
  const node = collect(uiPageEventList(graph, entryId)).find(node => node.id === nodeId);
  if (!node) throw new Error('此节点不属于可独立编辑的事件路线，请在事件图中定位。');
  return node;
}

function editGraph(project: Project, target: UiEventEditTarget, change: (graph: BlueprintGraph) => void) {
  const original = editableGraph(project, target), graph = cloneData(original);
  change(graph);
  if (graph.nodes.length > 512 || graph.links.length > 2048) throw new Error('事件图节点或连线数量已达到上限。');
  project.blueprints = project.blueprints.map(item => item.id === graph.id ? graph : item);
}

function connect(graph: BlueprintGraph, from: UiEventPort, nodeId: string, pinId = 'exec_in') {
  const problem = connectBlueprintPins(graph, from.nodeId, from.pinId, nodeId, pinId);
  if (problem) throw new Error(problem);
}

export function updateUiPageEventNode(project: Project, target: UiEventEditTarget, nodeId: string, change: (node: BlueprintNode) => void) {
  editGraph(project, target, graph => {
    const node = displayedNode(graph, target.entryId, nodeId), before = cloneData(node);
    const previousLinks = [...graph.links];
    change(node);
    if (node.type === 'callFunction' || node.type === 'callMacro') {
      const called = projectGraphs(project).find(graph => graph.id === node.properties.graphId);
      node.pins = callablePins(called);
      for (const key of Object.keys(node.properties)) if (key.startsWith('arg_') && !node.pins.some(pin => pin.id === key)) delete node.properties[key];
    } else synchronizeBlueprintNodeValuePins(project, graph, node, before);
    if (node.id !== before.id || node.type !== before.type) throw new Error('节点身份已变化，请重新选择操作。');
    for (const link of previousLinks) {
      const from = graph.nodes.find(node => node.id === link.fromNodeId)?.pins.find(pin => pin.id === link.fromPinId);
      const to = graph.nodes.find(node => node.id === link.toNodeId)?.pins.find(pin => pin.id === link.toPinId);
      if (!graph.links.some(item => item.id === link.id) || !from || !to || !blueprintPinsCompatible(from, to)) throw new Error('此修改会影响已有连线，请在事件图中调整相关连接。');
    }
  });
}

export function setUiPageEventValueSource(project: Project, target: UiEventEditTarget, nodeId: string, pinId: string, source: { kind: 'parameter' | 'pageInput'; id: string } | undefined) {
  editGraph(project, target, graph => {
    const node = displayedNode(graph, target.entryId, nodeId), pin = node.pins.find(pin => pin.id === pinId && pin.direction === 'input' && pin.dataType !== 'exec');
    if (!pin) throw new Error('数据输入已变化。');
    graph.links = graph.links.filter(link => link.toNodeId !== nodeId || link.toPinId !== pinId);
    if (!source) return;
    if (source.kind === 'parameter' ? !project.variables.some(variable => variable.id === source.id) : !uiPageInterface(project, target.pageId)?.inputs.some(input => input.id === source.id)) throw new Error('数据来源已不存在。');
    const reader = blueprintNodeDefaults(source.kind === 'parameter' ? 'getVariable' : 'getPageInput');
    reader.properties = source.kind === 'parameter' ? { variableId: source.id, scope: project.variables.find(variable => variable.id === source.id)?.persistent ? 'player' : 'project' } : { pageId: target.pageId, parameterId: source.id };
    synchronizeBlueprintNodeValuePins(project, graph, reader);
    const output = reader.pins.find(pin => pin.dataType !== 'exec' && pin.direction === 'output');
    if (!output) throw new Error('此来源没有可读取的数据。');
    reader.x = node.x; reader.y = Math.max(node.y, ...graph.nodes.map(node => node.y)) + 300;
    graph.nodes.push(reader);
    connect(graph, { nodeId: reader.id, pinId: output.id }, nodeId, pinId);
  });
}

export function duplicateUiPageEventOperation(project: Project, target: UiEventEditTarget, nodeId: string) {
  editGraph(project, target, graph => {
    const node = displayedNode(graph, target.entryId, nodeId), outputs = uiEventExecPins(node, 'output');
    if (outputs.length !== 1) throw new Error('包含分支的操作请在事件图中复制。');
    const copy = cloneData(node); copy.id = makeId('bpnode'); copy.y += 280;
    const next = uiEventExecutionLinks(graph).find(link => link.fromNodeId === nodeId);
    const inputs = graph.links.filter(link => link.toNodeId === nodeId && !uiEventExecutionLinks(graph).includes(link));
    graph.nodes.push(copy);
    graph.links.push(...inputs.map(link => ({ ...link, id: makeId('bplink'), toNodeId: copy.id })));
    connect(graph, { nodeId, pinId: outputs[0].id }, copy.id);
    if (next) connect(graph, { nodeId: copy.id, pinId: outputs[0].id }, next.toNodeId, next.toPinId);
  });
}

export function appendUiPageEventOperation(project: Project, pageId: string, phase: UiPageEventPhase, type: BlueprintNodeType, target?: UiEventEditTarget & { port: UiEventPort }) {
  if (!uiPageEventOperationTypes.includes(type)) throw new Error('请在事件图中添加此类型的节点。');
  const working = target ? project : cloneData(project);
  const entry = target ? undefined : ensureUiPageEvent(working, pageId, uiPage(working, pageId)?.name ?? '页面', phase);
  const location = target ?? { pageId, graphId: entry!.graph.id, entryId: entry!.node.id, port: { nodeId: entry!.node.id, pinId: uiEventExecPins(entry!.node, 'output')[0].id } };
  const source = blueprintNodeDefaults(type);
  editGraph(working, location, graph => {
    const lists = (list: ReturnType<typeof uiPageEventList>): UiEventPort[] => [...(list.tail ? [list.tail] : []), ...list.rows.flatMap(row => row.branches.flatMap(branch => lists(branch.list)))];
    if (!lists(uiPageEventList(graph, location.entryId)).some(port => port.nodeId === location.port.nodeId && port.pinId === location.port.pinId)) throw new Error('此路线已有后续操作，请在列表末尾添加。');
    initializeUiPlaybackNode(working, graph, source);
    synchronizeBlueprintNodeValuePins(working, graph, source);
    const problem = blueprintCapabilityCheck(working, source, working.minigames.some(game => game.uiPageId === pageId) ? 'minigame' : 'ui', graph).problem;
    if (problem) throw new Error(problem);
    const parent = graph.nodes.find(node => node.id === location.port.nodeId)!;
    source.x = parent.x + 420; source.y = parent.y;
    while (graph.nodes.some(node => Math.abs(node.x - source.x) < 320 && Math.abs(node.y - source.y) < 240)) source.y += 280;
    graph.nodes.push(source);
    connect(graph, location.port, source.id);
  });
  if (!target) project.blueprints = working.blueprints;
  return { ...location, nodeId: source.id };
}

export function uiEventNodeRemovalProblem(graph: BlueprintGraph, node: BlueprintNode) {
  if (graph.links.some(link => link.fromNodeId === node.id && node.pins.some(pin => pin.id === link.fromPinId && pin.dataType !== 'exec'))) return '此操作的输出仍被使用，请在事件图中处理引用。';
  const outputs = uiEventExecPins(node, 'output'), connected = uiEventExecutionLinks(graph).filter(link => link.fromNodeId === node.id);
  if (outputs.length > 1 && connected.length) return '此操作有分支内容，请先在事件图中处理分支。';
}

export function removeUiPageEventOperation(project: Project, target: UiEventEditTarget, nodeId: string) {
  editGraph(project, target, graph => {
    const node = displayedNode(graph, target.entryId, nodeId), problem = uiEventNodeRemovalProblem(graph, node);
    if (problem) throw new Error(problem);
    const links = uiEventExecutionLinks(graph), incoming = links.find(link => link.toNodeId === nodeId), next = links.find(link => link.fromNodeId === nodeId);
    graph.links = graph.links.filter(link => link.fromNodeId !== nodeId && link.toNodeId !== nodeId);
    graph.nodes = graph.nodes.filter(node => node.id !== nodeId);
    if (incoming && next) connect(graph, { nodeId: incoming.fromNodeId, pinId: incoming.fromPinId }, next.toNodeId, next.toPinId);
  });
}

export function uiEventSwapProblem(graph: BlueprintGraph, first: BlueprintNode, second: BlueprintNode) {
  const links = uiEventExecutionLinks(graph);
  if ([first, second].some(node => uiEventExecPins(node, 'input').length !== 1 || uiEventExecPins(node, 'output').length !== 1 || links.filter(link => link.toNodeId === node.id).length !== 1)) return '仅可调整同一路线内的顺序操作。';
  if (!links.some(link => link.fromNodeId === first.id && link.toNodeId === second.id)) return '操作顺序已变化。';
  if (graph.links.some(link => [first.id, second.id].includes(link.fromNodeId) && !links.includes(link))) return '操作输出仍有数据接线，请在事件图中调整顺序。';
}

export function moveUiPageEventOperation(project: Project, target: UiEventEditTarget, firstId: string, secondId: string) {
  editGraph(project, target, graph => {
    const first = displayedNode(graph, target.entryId, firstId), second = displayedNode(graph, target.entryId, secondId), problem = uiEventSwapProblem(graph, first, second);
    if (problem) throw new Error(problem);
    const links = uiEventExecutionLinks(graph), before = links.find(link => link.toNodeId === firstId)!, between = links.find(link => link.fromNodeId === firstId)!, after = links.find(link => link.fromNodeId === secondId);
    graph.links = graph.links.filter(link => link !== before && link !== between && link !== after);
    connect(graph, { nodeId: before.fromNodeId, pinId: before.fromPinId }, secondId, before.toPinId);
    connect(graph, { nodeId: secondId, pinId: uiEventExecPins(second, 'output')[0].id }, firstId, between.toPinId);
    if (after) connect(graph, { nodeId: firstId, pinId: uiEventExecPins(first, 'output')[0].id }, after.toNodeId, after.toPinId);
    [first.x, second.x] = [second.x, first.x]; [first.y, second.y] = [second.y, first.y];
  });
}

export function uiPageEventOperationChoices() {
  return uiPageEventOperationTypes.map(type => ({ type, ...blueprintCatalog[type] }));
}
