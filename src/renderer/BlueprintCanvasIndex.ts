import { blueprintCatalog } from '../core/blueprint';
import { completionScore } from '../core/text-completion';
import type { BlueprintGraph, BlueprintLink, Project } from '../core/model';
import { storyGroupIndex, storyGroupNodeId, storySceneNodeId } from '../core/story-groups';
import { storyChapterNodeId, type StoryGraphScope } from '../core/story-graph';
import { uiAuthoringPages as uiPages } from '../core/ui-page-authoring-visibility';
import { gameFlowCanvasNodes, pageFlowNodeId } from './game-flow-view';

export interface CanvasSearchItem { id: string; name: string; location: string; detail: string; alias?: string }
export interface FlowSearchItem extends CanvasSearchItem { scope: StoryGraphScope; story?: boolean }
const fold = (value: string) => value.normalize('NFKC').toLocaleLowerCase();

export function indexCanvasItems<Item extends CanvasSearchItem>(items: readonly Item[]) {
  return items.map(item => ({ item, name: fold(item.name), location: fold(item.location), text: fold([item.detail, item.alias ?? '', item.id].join(' ')) }));
}

export function canvasSearchExcerpt(detail: string, query: string) {
  if (detail.length <= 110) return detail;
  const term = query.trim().toLocaleLowerCase(), match = term ? detail.toLocaleLowerCase().indexOf(term) : -1;
  const start = match > 86 ? Math.max(0, match - 24) : 0;
  return (start ? '…' : '') + detail.slice(start, start + 108) + (start + 108 < detail.length ? '…' : '');
}

export function matchCanvasItems<Item extends CanvasSearchItem>(entries: ReturnType<typeof indexCanvasItems<Item>>, query: string, pinyinNames = false) {
  const term = fold(query.trim());
  if (!term) return entries.map(entry => entry.item);
  const usePinyin = pinyinNames && /^[a-z]+$/.test(term);
  return entries.map(entry => ({ item: entry.item, score: entry.name === term ? 5 : entry.name.startsWith(term) ? 4 : entry.name.includes(term) ? 3
    : entry.location.includes(term) || usePinyin && completionScore(entry.item.name, term) > 0 ? 2 : entry.text.includes(term) ? 1 : 0 }))
    .filter(match => match.score > 0).sort((left, right) => right.score - left.score).map(match => match.item);
}

export function blueprintCanvasIndex(graph?: BlueprintGraph) {
  const nodes = new Map(graph?.nodes.map(node => [node.id, node])), links = new Map(graph?.links.map(link => [link.id, link]));
  const incoming = new Map<string, BlueprintLink[]>(), outgoing = new Map<string, BlueprintLink[]>();
  const append = (index: Map<string, BlueprintLink[]>, id: string, link: BlueprintLink) => {
    const group = index.get(id); if (group) group.push(link); else index.set(id, [link]);
  };
  for (const link of links.values()) { append(incoming, link.toNodeId, link); append(outgoing, link.fromNodeId, link); }
  return { nodes, links, incoming, outgoing };
}

export function blueprintSearchItems(graph: BlueprintGraph, summaries: ReadonlyMap<string, string>): CanvasSearchItem[] {
  return graph.nodes.map((node, index) => ({ id: node.id, name: node.name, location: `${blueprintCatalog[node.type].name} · 第 ${index + 1} 个节点`,
    detail: node.type === 'comment' ? String(node.properties.text ?? '') : summaries.get(node.id) ?? '', alias: node.type }));
}

export function flowSearchItems(project: Project, index = storyGroupIndex(project)): FlowSearchItem[] {
  const chapters = new Map(project.chapters.map(chapter => [chapter.id, chapter.name]));
  const scenes = new Map(project.scenes.map(scene => [scene.id, scene]));
  const groupPaths = new Map<string, string>();
  const path = (id?: string) => {
    if (!id) return '';
    if (!groupPaths.has(id)) groupPaths.set(id, index.ancestors(id).map(group => group.name).join(' / '));
    return groupPaths.get(id)!;
  };
  return [
    ...gameFlowCanvasNodes(project).map((node): FlowSearchItem => ({ id: node.id, name: node.name, detail: node.detail, location: '流程图', scope: { kind: 'game' } })),
    ...uiPages(project).map((page): FlowSearchItem => ({ id: pageFlowNodeId(page.id), name: page.name + ' · 页面流程', detail: '', location: '页面与事件', scope: { kind: 'page', pageId: page.id } })),
    ...project.chapters.map((chapter): FlowSearchItem => ({ id: storyChapterNodeId(chapter.id), name: chapter.name, detail: '', location: '章节', scope: { kind: 'content' } })),
    ...project.scenes.map((scene): FlowSearchItem => ({ id: storySceneNodeId(scene.id), name: scene.name, detail: '', location: chapters.get(scene.chapterId) ?? '', scope: { kind: 'chapter', chapterId: scene.chapterId } })),
    ...(project.storyGroups ?? []).map((group): FlowSearchItem => ({ id: storyGroupNodeId(group.id), name: group.name, detail: '', location: path(group.parentId) || scenes.get(group.sceneId)?.name || '', scope: { kind: 'scene', sceneId: group.sceneId, groupId: group.parentId } })),
    ...project.nodes.map((node): FlowSearchItem => {
      const scene = scenes.get(node.sceneId), groupId = index.nodeGroup.get(node.id);
      return { id: node.id, name: node.name, detail: node.kind === 'passage' ? node.lines.map(line => line.text).join(' ') : '', story: true,
        location: [scene && chapters.get(scene.chapterId), scene?.name, path(groupId)].filter(Boolean).join(' / '), scope: { kind: 'scene', sceneId: node.sceneId, groupId } };
    }),
  ];
}
