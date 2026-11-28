import { audioClipFields, syncAudioClipPins, type AudioClip } from './audio-clip';
import { blueprintInputValue, blueprintNodeDefaults } from './blueprint';
import { rawSavedBlueprintAction } from './blueprint-authoring';
import { makeId, type BlueprintGraph, type BlueprintLink, type BlueprintNode, type Project, type VisualObject } from './model';
import { performanceTimeline, type TimelineClip } from './performance-timeline';
import { performanceTiming } from './performance-timing';
import { cloneData } from './project-mutation';
import { projectGraphs } from './project-resources';
import { canInterleaveTimeline } from './timeline-interleave';
import { syncVisualPins, visualInputFields } from './visual-object';
import { visualTransitionSeconds } from './visual-transitions';

type Media = AudioClip | VisualObject;
type TimelineModel = ReturnType<typeof performanceTimeline>;
type Insertion = { link?: BlueprintLink; previous: BlueprintNode; delay: number; remainder?: number };

function localMedia(project: Project, media: Media) {
  const asset = project.assets.find(item => item.id === media.assetId && item.kind === (media.kind === 'audioClip' ? 'audio' : 'video'));
  if (!asset) return false;
  const source = (asset.externalFiles?.[asset.path] ?? asset.externalPath ?? asset.path).trim();
  return !!source && (/^[a-z]:[\\/]/i.test(source) || !/^(?:[\\/]{2}|[a-z][a-z\d+.-]*:)/i.test(source));
}

function insertionAt(project: Project, graph: BlueprintGraph, model: TimelineModel, source: BlueprintNode, media: Media, at: number, epsilon: number): Insertion | undefined {
  const outgoing = (node: BlueprintNode) => graph.links.find(link => link.fromNodeId === node.id && link.fromPinId === 'exec_out');
  if (media.wait) return { previous: source, link: outgoing(source), delay: 0 };

  const earlier = model.clips.filter(clip => clip.at < at - epsilon).at(-1);
  let previous = graph.nodes.find(node => node.id === earlier?.nodeId);
  if (!previous || !earlier) return undefined;
  const childId = previous.type === 'callFunction' && previous.properties.wait === false ? previous.properties.graphId : undefined;
  const child = childId && projectGraphs(project).find(candidate => candidate.id === childId);
  let cursor = earlier.at + (child && canInterleaveTimeline(project, child) ? 0 : performanceTiming(model.actionsByNode.get(earlier.nodeId) ?? []).at);
  while (cursor <= at + epsilon) {
    const link = outgoing(previous);
    if (!link) break;
    const next = graph.nodes.find(node => node.id === link.toNodeId);
    if (!next) break;
    const delay = at - cursor;
    if (Math.abs(delay) <= epsilon) return { previous, link, delay: 0 };
    if (next.type !== 'delay') break;
    if (next.id === graph.timeline?.tailNodeId) return { previous, link, delay };
    const seconds = Number(blueprintInputValue(next, 'seconds') ?? 0);
    if (delay < seconds - epsilon) return { previous, link, delay, remainder: seconds - delay };
    cursor += seconds;
    previous = next;
  }
}

function planSplit(project: Project, graph: BlueprintGraph, model: TimelineModel, nodeId: string | undefined, at: number, authored?: ReturnType<typeof rawSavedBlueprintAction>) {
  if (model.reason) return model.reason;
  const clip = model.clips.find(item => item.nodeId === nodeId), node = graph.nodes.find(item => item.id === nodeId);
  if (!clip || !node) return '请先选中一个音频或视频片段。';
  const raw = authored ?? rawSavedBlueprintAction(node);
  if (graph.compositionContainer || graph.visualComposition || node.type === 'callFunction' || raw?.kind === 'visual' && (raw.content === 'group' || raw.compositionId || raw.children?.length || raw.parameters?.length)) return '组合和调用片段不能在播放头处分割。';
  if (raw?.kind !== 'audioClip' && (raw?.kind !== 'visual' || raw.content !== 'video')) return '仅支持分割音频和视频片段。';
  if (graph.links.some(link => link.toNodeId === nodeId && link.toPinId !== 'exec_in' || link.fromNodeId === nodeId && link.fromPinId !== 'exec_out')) return '片段的素材或属性由蓝图连线控制，不能分割。';
  const sampled = model.actionsByNode.get(node.id);
  const media = sampled?.length === 1 ? sampled[0] : undefined;
  if (media?.kind !== 'audioClip' && (media?.kind !== 'visual' || media.content !== 'video')) return '无法读取当前片段的音频或视频设置。';
  if (!localMedia(project, media)) return '请先为片段选择有效的本地素材。';
  if (media.kind === 'visual') {
    if (media.loop) return '循环视频不能等效分割，请先关闭循环。';
    if (media.persistent || media.lifetime || media.startAt) return '持续显示或组合内的视频不能分割。';
    if (media.keyframes.length > 1 || media.keyframes.some(frame => frame.duration > 0) || Object.values(media.curves ?? {}).some(frames => frames.length) || media.retimeOnDuration) return '带关键帧或变速设置的视频不能分割。';
    if (media.ripple || media.dissolve || Object.values(media.visualTransitions ?? {}).some(rule => visualTransitionSeconds(rule) > 0)) return '带动态效果或画面过渡的视频不能分割。';
  }

  const leftDuration = at - clip.at, rightDuration = clip.duration - leftDuration;
  const epsilon = Number.EPSILON * Math.max(1, at, clip.at + clip.duration) * 8;
  if (!Number.isFinite(at) || leftDuration <= epsilon || rightDuration <= epsilon) return '请把播放头移到片段内部。';
  if (leftDuration + epsilon < (media.fadeIn ?? 0) || rightDuration + epsilon < (media.fadeOut ?? 0)) return '播放头位于淡入或淡出区间，移到淡化区间之外才能分割。';
  if (model.clips.length >= 240) return '一张时间轴最多 240 个片段。';
  if (!graph.timeline?.clips.some(item => item.nodeId === nodeId && item.trackId === clip.trackId)) return '当前片段没有固定的原始轨道，请先在时间轴中调整位置。';
  if (media.kind === 'visual') {
    const sourceIndex = model.clips.indexOf(clip);
    for (const [index, item] of model.clips.entries()) {
      if (item === clip) continue;
      const actions = model.actionsByNode.get(item.nodeId) ?? [];
      if (actions.some(action => (action.kind === 'visual' || action.kind === 'hideVisual') && action.instanceId === media.instanceId)) return '视频实例还被其他片段引用，不能分割。';
      const afterSource = item.at > clip.at || item.at === clip.at && index > sourceIndex;
      const mayIncludeLaterBackground = actions.length > 1 && item.at + item.duration >= clip.at;
      if (item.at < at && (afterSource || mayIncludeLaterBackground) && actions.some(action => action.kind === 'background')) return '视频在切点前可能已被背景切换清除，不能等效分割。';
    }
  }
  const insertion = insertionAt(project, graph, model, node, media, at, epsilon);
  if (!insertion) return '播放头处不能插入执行步骤，请避开蓝图等待区间。';
  const added = insertion.delay > 0 ? 2 : 1;
  if (graph.nodes.length + added > 512 || graph.links.length + added > 2048) return '蓝图节点或连线已达到上限。';
  const offset = media.kind === 'audioClip' ? media.offset : media.mediaOffset ?? 0;
  if (!Number.isFinite(offset + leftDuration)) return '素材入点超出允许范围。';
  return { clip, node, raw, media, insertion, leftDuration, rightDuration, offset };
}

export function timelineMediaSplitReason(project: Project, graph: BlueprintGraph, model: TimelineModel, nodeId: string | undefined, at: number, authored?: ReturnType<typeof rawSavedBlueprintAction>): string | undefined {
  const plan = planSplit(project, graph, model, nodeId, at, authored);
  return typeof plan === 'string' ? plan : undefined;
}

function splitNode(node: BlueprintNode, raw: Media, clip: TimelineClip, duration: number, edge: { fadeIn?: number; fadeOut?: number }, offset?: number) {
  const right = offset !== undefined;
  const cut = cloneData(node);
  const media: Media = { ...raw, duration, ...edge, ...(right ? { instanceId: makeId(raw.kind === 'audioClip' ? 'audio' : 'object') } : {}) };
  const offsetKey = media.kind === 'audioClip' ? 'offset' : 'mediaOffset';
  const prefix = media.kind === 'audioClip' ? 'clip_' : 'object_';
  if (right) {
    cut.id = makeId('bpnode');
    cut.x = 360 + clip.at * 160;
    if (media.kind === 'audioClip') media.offset = offset;
    else media.mediaOffset = offset;
  }
  cut.properties.action = JSON.stringify(media);
  const editedFields = new Set(['duration', ...Object.keys(edge), ...(right ? [offsetKey] : [])]);
  for (const field of editedFields) delete cut.properties[prefix + field];
  const fields = media.kind === 'audioClip' ? audioClipFields(media) : visualInputFields(media);
  for (const field of fields) {
    const id = prefix + field.key;
    const value = blueprintInputValue(node, id);
    if (!editedFields.has(field.key) && value !== undefined && value !== field.value) cut.properties[id] = value;
  }
  if (media.kind === 'audioClip') syncAudioClipPins(cut, media); else syncVisualPins(cut, media);
  return cut;
}

export function splitTimelineMedia(project: Project, graph: BlueprintGraph, nodeId: string, at: number): string {
  const plan = planSplit(project, graph, performanceTimeline(project, graph), nodeId, at);
  if (typeof plan === 'string') throw new Error(plan);
  const { clip, node, raw, media, insertion, leftDuration, rightDuration, offset } = plan;
  const left = splitNode(node, raw, clip, leftDuration, { fadeIn: media.fadeIn ?? 0, fadeOut: 0 });
  const right = splitNode(node, raw, { ...clip, at }, rightDuration, { fadeIn: 0, fadeOut: media.fadeOut ?? 0 }, offset + leftDuration);
  const additions: BlueprintNode[] = [];
  if (insertion.delay > 0) {
    const gap = blueprintNodeDefaults('delay'); gap.properties.seconds = insertion.delay; gap.x = 280 + at * 160; gap.y = 80;
    additions.push(gap);
  }
  additions.push(right);
  const { link, previous, remainder } = insertion;
  const insertedLinks: BlueprintLink[] = additions.map((item, index) => ({ id: makeId('bplink'), fromNodeId: additions[index - 1]?.id ?? previous.id, fromPinId: 'exec_out', toNodeId: item.id, toPinId: 'exec_in' }));
  graph.nodes = graph.nodes.map(item => item.id === left.id ? left : remainder !== undefined && item.id === link?.toNodeId ? { ...item, properties: { ...item.properties, seconds: remainder } } : item).concat(additions);
  graph.links = graph.links.map(item => item.id === link?.id ? { ...item, fromNodeId: right.id } : item).concat(insertedLinks);
  const timeline = graph.timeline!;
  timeline.clips = timeline.clips.flatMap(item => item.nodeId === nodeId ? [item, { nodeId: right.id, trackId: item.trackId }] : [item]);
  return right.id;
}
