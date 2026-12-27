import { insideControlBlock } from './creator-branch';
import { storyTransition, storyTransitionPorts } from './flow-transitions';
import { interactionBlueprintCall, interactionBlueprintOtherUses } from './interaction-blueprint';
import { effectiveCharacter, newNode, type PassageNode, type Project, type StoryNode } from './model';
import { sameProjectValue } from './project-history';
import { projectReadSnapshot } from './project-mutation';
import { addNodeToStoryGroup } from './story-groups';
import { setLineText } from './text-spans';

export type InteractionReply = { text: string; speakerId?: string; route: 'continue' | 'return' };
type Destination = Pick<StoryNode, 'id' | 'name'>;
type ReplyPlan = {
  nodeId: string;
  hotspotId: string;
  targetId?: string;
  cancelId?: string;
  call?: PassageNode;
  reply?: PassageNode;
  following?: Destination;
  continuation?: Destination;
  canReturn: boolean;
  initial: InteractionReply;
};

function ownsPassage(project: Project, node: PassageNode, parentId: string, port: string) {
  if (project.nodes.some(item => item.storyOwnerId === node.id || item.kind === 'call' && item.callScope?.kind === 'passage' && item.callScope.id === node.id)) return false;
  return !interactionBlueprintOtherUses(project, parentId, port, node.id).length;
}

function destination(node?: StoryNode) {
  if (node) return { id: node.id, name: node.name };
}

export function readInteractionReply(project: Project, nodeId: string, hotspotId: string): ReplyPlan | string {
  const nodes = new Map(project.nodes.map(node => [node.id, node]));
  const source = nodes.get(nodeId);
  if (nodes.size !== project.nodes.length || source?.kind !== 'interaction') return '请先检查互动节点是否存在或重复。';
  const matches = source.hotspots.filter(item => item.id === hotspotId);
  if (matches.length !== 1) return '互动区域已改变，请重新选择。';
  const [hotspot] = matches;
  const group = project.storyGroups?.find(item => item.nodeIds.includes(nodeId));
  if (!project.scenes.some(scene => scene.id === source.sceneId) || group && group.sceneId !== source.sceneId) return '请先修复互动所属的小章节或剧情组。';
  if (insideControlBlock(project, source)) return '这段互动位于剧本控制块中，请在流程编辑里连接回应。';
  const target = nodes.get(hotspot.target ?? '');
  if (hotspot.target && (!target || target.kind === 'start')) return '请先修复「点击后前往」的连线。';
  const call = interactionBlueprintCall(target)?.node;
  if (call) {
    if (call.sceneId !== source.sceneId || call.storyOwnerId !== source.storyOwnerId || insideControlBlock(project, call)) return '点击演出跨越了小章节或调用范围，请在流程编辑里连接回应。';
    if (!storyTransitionPorts(call, project).length) return '点击演出结束后直接返回标题，无法继续显示回应。';
    if (!ownsPassage(project, call, nodeId, hotspotId)) return '其他入口也在使用这段点击演出，请在「点击后执行蓝图」中为此区域单独设置。';
    if (storyTransition(call, 'next') || call.lines[0].playback?.transition) return '点击演出的出口已有过渡，请在流程编辑里连接回应。';
  }
  const after = call ? nodes.get(call.next ?? '') : target;
  if (call?.next && (!after || after.kind === 'start' || after.id === call.id)) return '请先修复点击演出的后续剧情。';
  const simple = after?.kind === 'passage' && after.textHeading === false && after.sceneId === source.sceneId
    && after.storyOwnerId === source.storyOwnerId && after.lines.length === 1 && !after.lines[0].silent
    && !after.lines[0].actions.length && !after.lines[0].playback && !after.lines[0].voiceId && !/[\r\n\0]/.test(after.lines[0].text)
    && !storyTransition(after, 'next') && !insideControlBlock(project, after)
    && ownsPassage(project, after, call?.id ?? nodeId, call ? 'next' : hotspotId);
  const reply = simple ? after : undefined;
  const next = reply ? nodes.get(reply.next ?? '') : after;
  if (reply?.next && (!next || next.kind === 'start' || next.id === reply.id || next.id === call?.id)) return '请先修复回应段落的后续剧情。';
  const cancel = nodes.get(source.cancel ?? '');
  const fallback = cancel && cancel.kind !== 'start' && cancel.id !== source.id && cancel.id !== reply?.id && cancel.id !== call?.id ? cancel : undefined;
  const continuation = next && next.id !== nodeId ? next : fallback;
  const line = reply?.lines[0];
  return {
    nodeId, hotspotId, targetId: hotspot.target, cancelId: source.cancel, call, reply,
    following: destination(after), continuation: destination(continuation),
    canReturn: !next || next.id === nodeId || next.id === source.cancel,
    initial: { text: line?.text ?? '', speakerId: line?.speakerId, route: next?.id === nodeId || !continuation ? 'return' : 'continue' },
  };
}

export function interactionReplyProblem(project: Project, plan: ReplyPlan, input: InteractionReply) {
  if (!input.text.trim()) return '请写一句回应。';
  if (/[\r\n\0]/.test(input.text)) return '这里只能写一句，更多对白可以在剧本段落里添加。';
  if (input.speakerId && !effectiveCharacter(project, input.speakerId)) return '这位说话人已不存在，请重新选择。';
  if (input.route === 'return' ? !plan.canReturn : input.route !== 'continue' || !plan.continuation) return '请先检查回应后的去向。';
}

function replyName(project: Project, label: string) {
  const name = Array.from(label.replace(/[^\p{L}\p{N} _-]/gu, '').trim()).slice(0, 40).join('') || '互动区域';
  const base = `${name} · 点击回应`;
  const used = new Set(project.nodes.map(item => item.name));
  let result = base;
  for (let number = 2; used.has(result); number++) result = `${base} ${number}`;
  return result;
}

export function applyInteractionReply(project: Project, expected: ReplyPlan, input: InteractionReply) {
  const { nodeId, hotspotId } = expected;
  const plan = readInteractionReply(projectReadSnapshot(project), nodeId, hotspotId);
  if (typeof plan === 'string') throw new Error(plan);
  if (!sameProjectValue(plan, expected)) throw new Error('互动连线或回应已改变，请放弃修改后重新填写。');
  const problem = interactionReplyProblem(project, plan, input);
  if (problem) throw new Error(problem);
  const source = project.nodes.find(node => node.id === nodeId);
  if (source?.kind !== 'interaction') throw new Error('找不到这段点击互动。');
  const hotspot = source.hotspots.find(item => item.id === hotspotId)!;
  const reply = plan.reply ? project.nodes.find(node => node.id === plan.reply!.id) : newNode('passage', source.sceneId);
  if (reply?.kind !== 'passage') throw new Error('找不到回应段落。');
  const line = reply.lines[0];
  if (line.text !== input.text) setLineText(line, input.text);
  if (input.speakerId) line.speakerId = input.speakerId;
  else delete line.speakerId;
  reply.next = input.route === 'return' ? source.id : plan.continuation!.id;
  if (!plan.reply) {
    const anchor = plan.call ? project.nodes.find(node => node.id === plan.call!.id)! : source;
    reply.name = replyName(project, hotspot.name);
    reply.textHeading = false;
    if (source.storyOwnerId) reply.storyOwnerId = source.storyOwnerId;
    reply.x = anchor.x + 400;
    reply.y = project.nodes.reduce((bottom, node) => node.sceneId === source.sceneId ? Math.max(bottom, node.y) : bottom, anchor.y) + 330;
    if (anchor.kind === 'passage') anchor.next = reply.id;
    else hotspot.target = reply.id;
    const group = project.storyGroups?.find(item => item.nodeIds.includes(source.id));
    project.nodes.splice(project.nodes.findIndex(node => node.id === anchor.id) + 1, 0, reply);
    addNodeToStoryGroup(project, reply.id, group?.id);
  }
  return reply.id;
}
