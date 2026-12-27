import { targets, type Diagnostic, type Project, type StoryNode } from './model';
import { storyGroupIndex, storyGroupNodeId, storySceneNodeId, type StoryGroupIndex } from './story-groups';
import { isStandaloneNode, performancePlayback } from './standalone-performance';
import { defaultStoryPassageCardSize, type StoryPassageCardSize } from './story-passage-card';
import { uiPage } from './ui-pages';

export type StoryGraphScope = { kind: 'game' } | { kind: 'content' } | { kind: 'chapter'; chapterId: string } | { kind: 'scene'; sceneId: string; groupId?: string } | { kind: 'page'; pageId: string; trail?: string[] };
export const storyScopeKey = (scope: StoryGraphScope) => scope.kind === 'scene' ? 'scene:' + scope.sceneId + ':' + (scope.groupId ?? '')
  : scope.kind === 'page' ? 'page:' + scope.pageId : scope.kind === 'chapter' ? 'chapter:' + scope.chapterId : scope.kind;
export const storyContentId = 'flow:story';
export const storyChapterNodeId = (id: string) => 'story:chapter:' + id;
export function initialStoryDirectoryCollapsed(project: Project, sceneId: string, activeChapterId?: string) {
  if (project.chapters.length < 50) return [];
  const chapterId = project.chapters.some(chapter => chapter.id === activeChapterId) ? activeChapterId
    : project.scenes.find(scene => scene.id === sceneId)?.chapterId
      ?? project.scenes.find(scene => scene.id === project.nodes.find(node => node.id === project.entryId)?.sceneId)?.chapterId
      ?? project.chapters[0]?.id;
  return project.chapters.filter(chapter => chapter.id !== chapterId).map(chapter => chapter.id);
}
interface GraphPosition { x: number; y: number }
export interface StorySceneFrame {
  id: string; sceneId: string; name: string; position: GraphPosition; width: number; height: number;
}
export interface StoryGraphOptions { collapsedSceneIds?: ReadonlySet<string>; passageCardSizes?: ReadonlyMap<string, StoryPassageCardSize> }
export interface StoryGraphPort { id: string; label: string; nodeId?: string; port?: string; readonly?: boolean }
export interface StoryContainerView {
  id: string; kind: 'content' | 'chapter' | 'scene' | 'group' | 'input' | 'output' | 'return' | 'missing';
  name: string; detail: string; position: GraphPosition; scope?: StoryGraphScope;
  groupId?: string; sceneId?: string; targetNodeId?: string; nodeIds: ReadonlySet<string>;
  inputs: StoryGraphPort[]; outputs: StoryGraphPort[]; containsEntry: boolean; issues: Diagnostic[];
}
export interface StoryGraphWire {
  id: string; source: string; target: string; sourceHandle: string; targetHandle: string;
  label: string; caption: string; readonly: boolean;
  storySource?: string; storyPort?: string; storyTarget?: string;
}

export function storyPortLabel(node: StoryNode, port: string): string {
  if (node.kind === 'choice') return node.choices.find(choice => choice.id === port)?.text || '未命名选项';
  if (node.kind === 'exploration') return node.exits.find(exit => exit.id === port)?.name || '探索出口';
  if (node.kind === 'interaction') {
    const hotspot = node.hotspots.find(item => item.id === port); if (hotspot) return hotspot.name || '互动区域';
  }
  if (node.kind === 'call') return port === 'target' ? '剧本调用' : '返回后继续';
  return ({ yes: '满足', no: '不满足', success: '成功', failure: '失败', cancel: '取消', timeout: '超时', target: '前往', next: '继续', returnTitle: '返回标题', returnCall: '返回调用处' } as Record<string, string>)[port] ?? port;
}

export function storyNodeReturnsTitle(node: StoryNode, project?: Project) {
  return node.kind === 'end' || node.kind === 'chapterTitle' && node.playback?.onComplete === 'title'
    || node.kind === 'passage' && node.lines.some(line => line.silent && (project ? performancePlayback(project, line) : line.playback)?.onComplete === 'title');
}

export function storyNodeLocation(project: Project, nodeId: string, index = storyGroupIndex(project)): string {
  const node = project.nodes.find(item => item.id === nodeId), scene = project.scenes.find(item => item.id === node?.sceneId);
  return [project.chapters.find(chapter => chapter.id === scene?.chapterId)?.name, scene?.name,
    ...index.ancestors(index.nodeGroup.get(nodeId)).map(group => group.name)].filter(Boolean).join(' / ');
}

export function storyNodeScope(project: Project, nodeId: string, index = storyGroupIndex(project)): StoryGraphScope | undefined {
  const node = project.nodes.find(item => item.id === nodeId);
  return node ? { kind: 'scene', sceneId: node.sceneId, groupId: index.nodeGroup.get(node.id) } : undefined;
}

export function validStoryScope(project: Project, scope: StoryGraphScope): StoryGraphScope {
  if (scope.kind === 'page') return uiPage(project, scope.pageId) ? { ...scope, trail: scope.trail?.filter((id, i, all) => id !== scope.pageId && all.indexOf(id) === i && !!uiPage(project, id)).slice(-16) } : { kind: 'game' };
  if (scope.kind === 'chapter') return project.chapters.some(chapter => chapter.id === scope.chapterId) ? scope : { kind: 'content' };
  if (scope.kind !== 'scene') return scope;
  if (!project.scenes.some(scene => scene.id === scope.sceneId)) return { kind: 'content' };
  if (scope.groupId && !project.storyGroups?.some(group => group.id === scope.groupId && group.sceneId === scope.sceneId)) return { kind: 'scene', sceneId: scope.sceneId };
  return scope;
}

export function storyScopeBreadcrumbs(project: Project, scope: StoryGraphScope, index = storyGroupIndex(project), useChapterParent = false) {
  const crumbs: { name: string; scope: StoryGraphScope }[] = [{ name: '流程图', scope: { kind: 'game' } }];
  if (scope.kind === 'game') return crumbs;
  if (scope.kind === 'page') {
    for (const [i, pageId] of [...scope.trail ?? [], scope.pageId].entries()) crumbs.push({ name: uiPage(project, pageId)?.name ?? '页面', scope: { kind: 'page', pageId, trail: scope.trail?.slice(0, i) } });
    return crumbs;
  }
  crumbs.push({ name: '游戏内容', scope: { kind: 'content' } });
  if (scope.kind === 'content') return crumbs;
  if (scope.kind === 'chapter') {
    crumbs.push({ name: project.chapters.find(chapter => chapter.id === scope.chapterId)?.name ?? '章节', scope });
    return crumbs;
  }
  const scene = project.scenes.find(item => item.id === scope.sceneId);
  const chapter = project.chapters.find(item => item.id === scene?.chapterId);
  if (useChapterParent && chapter) crumbs.push({ name: chapter.name, scope: { kind: 'chapter', chapterId: chapter.id } });
  if (!useChapterParent || !scope.groupId || !chapter) crumbs.push({ name: [useChapterParent ? undefined : chapter?.name, scene?.name].filter(Boolean).join(' / '), scope: { kind: 'scene', sceneId: scope.sceneId } });
  for (const group of index.ancestors(scope.groupId)) crumbs.push({ name: group.name, scope: { kind: 'scene', sceneId: scope.sceneId, groupId: group.id } });
  return crumbs;
}

function storyGraphPorts(node: StoryNode, project: Project) {
  return storyNodeReturnsTitle(node, project) ? [{ port: 'returnTitle', target: undefined }]
    : node.kind === 'return' ? [{ port: 'returnCall', target: undefined }] : targets(node);
}

function itemsBy<Item>(items: readonly Item[], key: (item: Item) => string) {
  const result = new Map<string, Item[]>();
  for (const item of items) {
    const id = key(item), matches = result.get(id);
    if (matches) matches.push(item); else result.set(id, [item]);
  }
  return result;
}

const containerSize = (inputCount: number, outputCount: number) => ({ width: 306, height: 108 + 29 * Math.max(inputCount, outputCount) });
const storySize = (node: StoryNode, portCount: number) => ({ width: node.kind === 'passage' ? 340 : 242, height: (node.kind === 'passage' ? 280 : 100) + 29 * portCount });
const sceneInset = { left: 36, top: 64, right: 36, bottom: 36 };
const sceneSpacing = 92;

/** A view over the real graph. Edges retain exact source/port/target IDs for edits across group boundaries. */
export function projectStoryGraph(project: Project, scope: StoryGraphScope, diagnostics: readonly Diagnostic[] = [], index: StoryGroupIndex = storyGroupIndex(project), options: StoryGraphOptions = {}) {
  const containers: StoryContainerView[] = [], stories: StoryNode[] = [], wires: StoryGraphWire[] = [];
  const owner = new Map<string, string>(), cards = new Map<string, StoryContainerView>();
  const viewPositions = new Map<string, GraphPosition>(), positionOffsets = new Map<string, GraphPosition>(), sceneFrames: StorySceneFrame[] = [];
  const view = { stories, containers, wires, owner, viewPositions, positionOffsets, sceneFrames };
  if (scope.kind === 'page') return view;
  const nodes = new Map(project.nodes.map(node => [node.id, node]));
  const sceneNodes = itemsBy(project.nodes, node => node.sceneId);
  const chapterScenes = itemsBy(project.scenes, scene => scene.chapterId);
  const savedPositions = project.gameFlow?.positions;
  const issues = new Map<string, Diagnostic[]>();
  for (const issue of diagnostics) if (issue.nodeId) {
    const list = issues.get(issue.nodeId);
    if (list) list.push(issue); else issues.set(issue.nodeId, [issue]);
  }
  const container = (input: Pick<StoryContainerView, 'id' | 'kind' | 'name' | 'detail' | 'position' | 'nodeIds'> & Partial<StoryContainerView>) => {
    const card: StoryContainerView = { inputs: [], outputs: [], containsEntry: input.nodeIds.has(project.entryId), issues: [...input.nodeIds].flatMap(id => issues.get(id) ?? []), ...input };
    containers.push(card); cards.set(card.id, card);
    viewPositions.set(card.id, card.position);
    for (const id of card.nodeIds) owner.set(id, card.id);
    return card;
  };
  if (scope.kind === 'game') {
    const card = container({ id: storyContentId, kind: 'content', name: '游戏内容',
      detail: `${project.chapters.length} 个章节 · ${project.nodes.length} 个剧情节点`, position: { x: 700, y: 250 },
      nodeIds: new Set(nodes.keys()), scope: { kind: 'content' } });
    card.inputs.push({ id: 'in', label: '从故事入口开始', nodeId: project.entryId }, { id: 'load', label: '恢复存档位置', readonly: true });
    if (project.nodes.some(node => storyNodeReturnsTitle(node, project))) card.outputs.push({ id: 'returnTitle', label: '返回标题', readonly: true });
    return view;
  }
  const ports = new Map(project.nodes.map(node => [node.id, storyGraphPorts(node, project)]));
  const rootGroups = itemsBy(index.children.get(undefined) ?? [], group => group.sceneId);
  const hasSelectableEntry = (nodeIds: ReadonlySet<string>) => [...nodeIds].some(id => nodes.get(id)?.kind !== 'start');
  const sceneContents = (sceneId: string, groupId?: string) => {
    const items = { stories: [] as StoryNode[], groups: [] as StoryContainerView[] };
    for (const node of sceneNodes.get(sceneId) ?? []) if (index.nodeGroup.get(node.id) === groupId) {
      stories.push(node); items.stories.push(node); owner.set(node.id, node.id);
      viewPositions.set(node.id, { x: node.x, y: node.y });
      positionOffsets.set(node.id, { x: 0, y: 0 });
    }
    for (const group of (groupId ? index.children.get(groupId) : rootGroups.get(sceneId)) ?? []) if (group.sceneId === sceneId) {
      const nodeIds = index.members(group.id);
      items.groups.push(container({ id: storyGroupNodeId(group.id), kind: 'group', name: group.name, detail: `${nodeIds.size} 个剧情节点 · 双击进入`,
        position: { x: group.x, y: group.y }, nodeIds, groupId: group.id, sceneId,
        scope: { kind: 'scene', sceneId, groupId: group.id },
      }));
      positionOffsets.set(storyGroupNodeId(group.id), { x: 0, y: 0 });
    }
    return items;
  };
  const chapterRegions: { sceneId: string; name: string; items?: ReturnType<typeof sceneContents>; card?: StoryContainerView }[] = [];
  if (scope.kind === 'content') {
    for (const [i, chapter] of project.chapters.entries()) {
      const id = storyChapterNodeId(chapter.id), scenes = chapterScenes.get(chapter.id) ?? [];
      container({ id, kind: 'chapter', name: chapter.name, detail: `${scenes.length} 个小章节`,
        position: savedPositions?.[id] ?? { x: 80 + (i % 3) * 370, y: 100 + Math.floor(i / 3) * 260 },
        nodeIds: new Set(scenes.flatMap(scene => (sceneNodes.get(scene.id) ?? []).map(node => node.id))), scope: { kind: 'chapter', chapterId: chapter.id },
      });
    }
  } else if (scope.kind === 'chapter') {
    for (const scene of chapterScenes.get(scope.chapterId) ?? []) {
      const id = storySceneNodeId(scene.id);
      const region = { sceneId: scene.id, name: scene.name };
      if (options.collapsedSceneIds?.has(scene.id)) chapterRegions.push({ ...region, card: container({ id, kind: 'scene', name: scene.name, sceneId: scene.id,
        detail: '小章节', position: savedPositions?.[id] ?? { x: 80, y: 100 },
        nodeIds: new Set((sceneNodes.get(scene.id) ?? []).map(node => node.id)), scope: { kind: 'scene', sceneId: scene.id },
      }) });
      else chapterRegions.push({ ...region, items: sceneContents(scene.id) });
    }
  } else sceneContents(scope.sceneId, scope.groupId);
  type BoundaryPorts = { inputs: Set<string>; outputs: Set<string> };
  const hiddenGroupPorts = new Map<string, BoundaryPorts>(), hiddenGroupOwner = new Map<string, BoundaryPorts>();
  for (const region of chapterRegions) if (region.card) for (const group of rootGroups.get(region.sceneId) ?? []) {
    const members = index.members(group.id);
    const boundary: BoundaryPorts = { inputs: new Set(), outputs: new Set() };
    if (members.has(project.entryId)) boundary.inputs.add('in:' + project.entryId);
    if (hasSelectableEntry(members)) boundary.inputs.add('choose');
    hiddenGroupPorts.set(group.id, boundary);
    for (const id of members) hiddenGroupOwner.set(id, boundary);
  }
  const automaticReferences: { card: StoryContainerView; incoming: boolean }[] = [];
  const reference = (nodeId: string, incoming: boolean, special?: 'title' | 'return' | 'entry'): StoryContainerView => {
    const id = `story:ref:${storyScopeKey(scope)}:${incoming ? 'in' : 'out'}:${special ?? nodeId}`;
    const old = cards.get(id); if (old) return old;
    const node = nodes.get(nodeId);
    const name = special === 'title' ? '返回标题' : special === 'return' ? '回到调用处' : special === 'entry' ? '故事入口'
      : node ? (incoming ? '来自 · ' : '前往 · ') + node.name : '目标已不存在';
    const detail = special === 'title' ? '按启动执行时机决定是否重播开场' : special === 'return' ? '目标由运行时的调用位置决定'
      : special === 'entry' ? '新游戏从这里进入' : node ? storyNodeLocation(project, nodeId, index) : nodeId;
    const saved = savedPositions?.[id];
    const card = container({ id, kind: special ? special === 'entry' ? 'input' : 'return' : !node ? 'missing' : incoming ? 'input' : 'output', name, detail,
      position: saved ?? { x: 0, y: 0 },
      nodeIds: new Set(), targetNodeId: special ? undefined : node?.id,
      scope: special === 'title' ? { kind: 'game' } : undefined });
    if (!saved) automaticReferences.push({ card, incoming });
    if (incoming) card.outputs.push({ id: 'out', label: special === 'entry' ? '进入' : '来自外部', readonly: true });
    else card.inputs.push({ id: 'in', label: special === 'return' ? '返回' : '进入', readonly: true });
    return card;
  };
  const input = (cardId: string, target: StoryNode): string => {
    const card = cards.get(cardId); if (!card?.scope || card.kind === 'return') return 'in';
    const id = 'in:' + target.id;
    if (!card.inputs.some(port => port.id === id)) card.inputs.push({ id, label: target.name + (target.id === project.entryId ? ' · 故事入口' : ''), nodeId: target.id });
    return id;
  };
  const output = (cardId: string, node: StoryNode, port: string, readonly: boolean): string => {
    const card = cards.get(cardId); if (!card?.scope || card.kind === 'return') return cards.has(cardId) ? 'out' : port;
    const id = 'out:' + node.id + ':' + port;
    if (!card.outputs.some(item => item.id === id)) card.outputs.push({ id, label: `${node.name} · ${storyPortLabel(node, port)}`, nodeId: node.id, port, readonly });
    return id;
  };
  for (const node of project.nodes) {
    const sourceOwner = owner.get(node.id);
    const sourceGroup = hiddenGroupOwner.get(node.id);
    for (const port of ports.get(node.id) ?? []) {
      const special = port.port === 'returnTitle' ? 'title' : port.port === 'returnCall' ? 'return' : undefined;
      const targetNode = port.target ? nodes.get(port.target) : undefined;
      const targetOwner = targetNode ? owner.get(targetNode.id) : undefined;
      const targetGroup = targetNode && hiddenGroupOwner.get(targetNode.id);
      if (sourceGroup !== targetGroup) {
        sourceGroup?.outputs.add('out:' + node.id + ':' + port.port);
        if (targetNode) targetGroup?.inputs.add('in:' + targetNode.id);
      }
      if (!sourceOwner && !targetOwner || sourceOwner && sourceOwner === targetOwner && cards.has(sourceOwner)) continue;
      if (sourceOwner && !port.target && !special) { output(sourceOwner, node, port.port, false); continue; }
      const source = sourceOwner ?? reference(node.id, true).id;
      const target = targetOwner ?? reference(port.target ?? '', false, special).id;
      const sourceHandle = sourceOwner ? output(source, node, port.port, !!special) : 'out';
      const targetHandle = targetOwner && targetNode ? input(target, targetNode) : 'in';
      const caption = storyPortLabel(node, port.port);
      wires.push({ id: node.id + ':' + port.port, source, target, sourceHandle, targetHandle,
        label: `${node.name} · ${caption} → ${special === 'title' ? '标题菜单' : special === 'return' ? '调用处（运行时决定）' : targetNode?.name ?? '目标已不存在'}`,
        caption: caption === '继续' && sourceOwner === node.id && targetOwner === targetNode?.id ? '' : caption,
        readonly: !!special, storySource: node.id, storyPort: port.port, storyTarget: port.target });
    }
  }
  const entry = nodes.get(project.entryId), entryOwner = entry && owner.get(entry.id);
  if (entry && entryOwner) {
    const source = reference(entry.id, true, 'entry');
    wires.push({ id: 'story:entry', source: source.id, sourceHandle: 'out', target: entryOwner, targetHandle: input(entryOwner, entry),
      label: '新游戏 → 故事入口 · ' + entry.name, caption: '故事入口', readonly: true, storyTarget: entry.id });
  }
  for (const card of containers) if (card.kind === 'group' || card.kind === 'scene' || card.kind === 'chapter') {
    // A choice opens an explicit target picker; never guess the first internal node.
    if (hasSelectableEntry(card.nodeIds)) card.inputs.push({ id: 'choose', label: '选择其他入口…' });
  }
  let nextSceneTop = 100;
  const sceneSlots: StorySceneFrame[] = [];
  for (const { sceneId, name, items, card } of chapterRegions) {
    const id = storySceneNodeId(sceneId), saved = savedPositions?.[id];
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    const fit = (position: GraphPosition, size: { width: number; height: number }) => {
      left = Math.min(left, position.x); top = Math.min(top, position.y);
      right = Math.max(right, position.x + size.width); bottom = Math.max(bottom, position.y + size.height);
    };
    for (const node of sceneNodes.get(sceneId) ?? []) if (!index.nodeGroup.has(node.id)) {
      const size = options.passageCardSizes && node.kind === 'passage' && !isStandaloneNode(node)
        ? options.passageCardSizes.get(node.id) ?? defaultStoryPassageCardSize : storySize(node, ports.get(node.id)?.length ?? 0);
      fit(node, size);
    }
    for (const group of rootGroups.get(sceneId) ?? []) {
      const visible = cards.get(storyGroupNodeId(group.id)), hidden = hiddenGroupPorts.get(group.id);
      fit(group, containerSize(visible?.inputs.length ?? hidden?.inputs.size ?? 0, visible?.outputs.length ?? hidden?.outputs.size ?? 0));
    }
    if (left === Infinity) { left = 0; top = 0; right = 250; bottom = 80; }
    const layoutOrigin = saved ?? { x: 80 - left, y: nextSceneTop - top };
    const position = { x: layoutOrigin.x + left, y: layoutOrigin.y + top };
    viewPositions.set(id, position);
    positionOffsets.set(id, { x: left, y: top });
    const frame = { id, sceneId, name, position,
      width: right - left + sceneInset.left + sceneInset.right, height: bottom - top + sceneInset.top + sceneInset.bottom };
    sceneSlots.push(frame);
    nextSceneTop = Math.max(nextSceneTop, frame.position.y + frame.height + sceneSpacing);
    if (card) card.position = position;
    if (!items) continue;
    sceneFrames.push(frame);
    const offset = { x: layoutOrigin.x + sceneInset.left, y: layoutOrigin.y + sceneInset.top };
    const move = (nodeId: string, position: GraphPosition) => {
      positionOffsets.set(nodeId, offset);
      const projected = { x: position.x + offset.x, y: position.y + offset.y };
      viewPositions.set(nodeId, projected);
      return projected;
    };
    for (const node of items.stories) move(node.id, node);
    for (const group of items.groups) group.position = move(group.id, group.position);
  }
  let left = Infinity, right = -Infinity, top = Infinity;
  const include = (position: GraphPosition, width = 0) => {
    left = Math.min(left, position.x); right = Math.max(right, position.x + width); top = Math.min(top, position.y);
  };
  if (scope.kind === 'chapter') {
    for (const frame of sceneSlots) include(frame.position, frame.width);
  } else {
    for (const node of stories) include(node);
    for (const card of containers) if (card.kind === 'chapter' || card.kind === 'group') include(card.position);
  }
  if (left === Infinity) { left = 40; right = 400; top = 100; }
  let inputCount = 0, outputCount = 0;
  for (const { card, incoming } of automaticReferences) {
    card.position = { x: incoming ? left - 340 : right + (scope.kind === 'chapter' ? 80 : 360), y: top + (incoming ? inputCount++ : outputCount++) * 155 };
    viewPositions.set(card.id, card.position);
  }
  return view;
}
