import { projectGraphs, addProjectGraphs } from './project-resources';
import { makeId, type Project, type StageAction, type StoryNode } from './model';
import { createEndingPerformance, endingPerformanceId } from './builtin-performances';
import { availableBlueprintName } from './blueprint-names';

type EndingBase = Pick<StoryNode, 'id' | 'sceneId' | 'name' | 'x' | 'y' | 'textHeading'>;

function uniqueId(seed: string, ids: Set<string>) {
  let id = seed.slice(0, 60), suffix = 1;
  while (ids.has(id)) id = seed.slice(0, 52) + '_' + suffix++;
  ids.add(id); return id;
}

export function ensureEndingPerformance(project: Project) {
  const existing = projectGraphs(project).find(graph => graph.id === endingPerformanceId && graph.exposedInputs.some(pin => pin.id === 'caption'));
  if (existing) return existing;
  const graph = createEndingPerformance();
  if (projectGraphs(project).some(item => item.id === graph.id)) graph.id = makeId('ending');
  graph.name = graph.callName = availableBlueprintName(project, graph.name);
  addProjectGraphs(project, graph); return graph;
}

export function endingPerformanceNodes(project: Project, base: EndingBase, caption?: string, unlockIds: string[] = [], reservedIds?: Set<string>): StoryNode[] {
  const ids = reservedIds ?? new Set(project.nodes.flatMap(node => [node.id, ...(node.kind === 'passage' ? node.lines.map(line => line.id) : [])]));
  const returnId = uniqueId(base.id + '_return_title', ids);
  const actions: StageAction[] = [...new Set(unlockIds)].map(assetId => ({ kind: 'unlock', assetId }));
  if (caption !== undefined) actions.push({ kind: 'blueprint', blueprintId: ensureEndingPerformance(project).id, inputs: { caption: caption || '全剧终' } });
  return [
    { ...base, kind: 'passage', next: returnId, lines: [{ id: uniqueId(base.id + '_performance', ids), text: '', silent: true, actions }] },
    { ...base, id: returnId, name: '返回标题界面', kind: 'end', x: base.x + 340, textHeading: false },
  ];
}
