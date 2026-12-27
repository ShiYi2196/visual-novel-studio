import { insideControlBlock } from './creator-branch';
import { targets, type Condition, type Project, type StoryNode } from './model';
import { sameProjectValue } from './project-history';
import { projectReadSnapshot } from './project-mutation';
import { isStandaloneNode } from './standalone-performance';
import { addStoryEventBlueprint, resolveStoryEventBlueprint, type StoryEventCall } from './story-event-blueprint';
export { storyEventBlueprintCandidate as interactionBlueprintCandidate } from './story-event-blueprint';
import { addNodeToStoryGroup } from './story-groups';
import { copyStoryModule, createStoryModule } from './story-modules';
import { uiStoryPlaybackUses } from './ui-story-playback-target';

type HotspotSelection = { nodeId: string; hotspotId: string; expectedTarget?: string };
type InteractionCall = HotspotSelection & StoryEventCall & { once?: { expectedCondition?: Condition } };
type ExistingCall = HotspotSelection & { expected: Extract<StoryNode, { kind: 'passage' }> };

export function interactionBlueprintCall(target?: StoryNode) {
  if (!isStandaloneNode(target)) return;
  const line = target.lines[0];
  const [action] = line.actions;
  if (line.actions.length === 1 && action.kind === 'blueprint') return { node: target, line, action, graphId: action.blueprintId };
}

function hotspotSource(project: Project, request: HotspotSelection) {
  const index = project.nodes.findIndex(node => node.id === request.nodeId);
  const source = project.nodes[index];
  if (source?.kind !== 'interaction') throw new Error('找不到这段点击互动。');
  const matches = source.hotspots.filter(item => item.id === request.hotspotId);
  if (matches.length !== 1 || matches[0].target !== request.expectedTarget) throw new Error('互动区域或去向已改变，请重新选择。');
  const hotspot = matches[0];
  const target = project.nodes.find(node => node.id === hotspot.target);
  if (!target || target.kind === 'start') throw new Error('请先为这个区域选择有效的后续剧情。');
  return { index, source, hotspot, target };
}

function callName(project: Project, name: string) {
  const used = new Set(project.nodes.map(node => node.name));
  const base = `${name} · 点击演出`;
  let result = base;
  for (let ordinal = 2; used.has(result); ordinal++) result = `${base} ${ordinal}`;
  return result;
}

export function insertInteractionBlueprint(project: Project, request: InteractionCall) {
  const { index, source, hotspot, target } = hotspotSource(project, request);
  if (interactionBlueprintCall(target)) throw new Error('这个区域已经连接蓝图，请在对应的独立演出中修改。');
  if (insideControlBlock(project, source)) throw new Error('这段互动位于剧本控制块中，请在流程编辑中连接演出。');
  const group = project.storyGroups?.find(item => item.nodeIds.includes(source.id));
  if (!project.scenes.some(scene => scene.id === source.sceneId) || group && group.sceneId !== source.sceneId) throw new Error('请先修复互动所属的小章节或剧情组。');

  const name = Array.from(hotspot.name.replace(/[^\p{L}\p{N} _-]/gu, '').trim()).slice(0, 40).join('') || '互动区域';
  const prepared = resolveStoryEventBlueprint(project, `点击${name}`, request);
  const { graph, inputs } = prepared;
  let condition: Condition | undefined;
  if (request.once) {
    if (request.starter?.kind !== 'flag' || !request.starter.value || prepared.variable?.type !== 'boolean' || prepared.variable.initial !== false) {
      throw new Error('仅可点击一次需要新建一个初始关闭的开关，并在点击后开启。');
    }
    if (!sameProjectValue(hotspot.condition, request.once.expectedCondition)) throw new Error('可点击条件已改变，请重新检查后创建。');
    const unread: Condition = { kind: 'compare', variableId: prepared.variable.id, operator: 'eq', value: false };
    condition = hotspot.condition ? { kind: 'all', conditions: [hotspot.condition, unread] } : unread;
  }
  const call = createStoryModule('standalone', source.sceneId);
  if (!isStandaloneNode(call)) throw new Error('无法创建独立演出。');
  call.name = callName(project, name);
  call.textHeading = false;
  if (source.storyOwnerId) call.storyOwnerId = source.storyOwnerId;
  call.x = source.x + 400;
  call.y = project.nodes.reduce((bottom, node) => node.sceneId === source.sceneId ? Math.max(bottom, node.y) : bottom, source.y) + 330;
  call.lines[0].actions = [{ kind: 'blueprint', blueprintId: graph.id, ...(inputs && { inputs }) }];
  call.next = target.id;
  if (request.graphId === undefined) addStoryEventBlueprint(project, prepared);
  if (condition) hotspot.condition = condition;
  hotspot.target = call.id;
  project.nodes.splice(index + 1, 0, call);
  addNodeToStoryGroup(project, call.id, group?.id);
  return { nodeId: call.id, graphId: graph.id };
}

export function interactionBlueprintOtherUses(project: Project, nodeId: string, hotspotId: string, callId: string) {
  const uses: string[] = [];
  if (project.entryId === callId) uses.push('故事入口');
  for (const node of project.nodes) {
    for (const exit of targets(node)) {
      if (exit.target !== callId || node.id === nodeId && exit.port === hotspotId) continue;
      const label = node.kind === 'interaction' ? node.hotspots.find(item => item.id === exit.port)?.name
        ?? (exit.port === 'cancel' ? '取消' : '超时') : undefined;
      uses.push(label ? `${node.name} / ${label}` : node.name);
    }
  }
  return [...uses, ...uiStoryPlaybackUses(project, callId)];
}

function existingCall(project: Project, request: ExistingCall) {
  const { target, hotspot } = hotspotSource(project, request);
  const call = interactionBlueprintCall(target);
  if (!call || !sameProjectValue(call.node, request.expected)) throw new Error('点击演出已改变，请重新选择互动区域。');
  const shared = interactionBlueprintOtherUses(projectReadSnapshot(project), request.nodeId, request.hotspotId, target.id).length > 0;
  return { call, hotspot, shared };
}

export function updateInteractionBlueprintInputs(project: Project, request: ExistingCall & Omit<StoryEventCall, 'graphId' | 'starter'>) {
  const { call, shared } = existingCall(project, request);
  if (shared) throw new Error('还有其他入口使用这段演出，请先为此区域单独设置。');
  const { inputs } = resolveStoryEventBlueprint(project, '', { ...request, graphId: call.graphId });
  if (inputs) call.action.inputs = inputs;
  else delete call.action.inputs;
}

export function separateInteractionBlueprint(project: Project, request: ExistingCall) {
  const { call, hotspot, shared } = existingCall(project, request);
  if (!shared) throw new Error('这段演出已由此区域单独使用。');
  const original = call.node;
  if (insideControlBlock(project, original)) throw new Error('演出位于剧本控制块中，请先在流程编辑中调整连接。');
  const group = project.storyGroups?.find(item => item.nodeIds.includes(original.id));
  if (!project.scenes.some(scene => scene.id === original.sceneId) || group && group.sceneId !== original.sceneId) throw new Error('请先修复演出所属的小章节或剧情组。');
  const copy = copyStoryModule(original);
  copy.name = callName(project, hotspot.name.trim() || '互动区域');
  copy.textHeading = false;
  copy.y = project.nodes.reduce((bottom, node) => node.sceneId === original.sceneId ? Math.max(bottom, node.y) : bottom, original.y) + 330;
  project.nodes.splice(project.nodes.findIndex(node => node.id === original.id) + 1, 0, copy);
  hotspot.target = copy.id;
  addNodeToStoryGroup(project, copy.id, group?.id);
  return copy.id;
}
