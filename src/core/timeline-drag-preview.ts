import type { BlueprintGraph, Project } from './model';
import { mutateProject } from './project-mutation';
import { projectGraphs } from './project-resources';

export function previewTimelineDrag(origin: Project, graphId: string, edit: (draft: Project, graph: BlueprintGraph) => void): Project {
  return mutateProject(origin, draft => {
    const graph = projectGraphs(draft).find(candidate => candidate.id === graphId);
    if (!graph) throw new Error('时间轴已不存在，请重新选择。');
    edit(draft, graph);
  });
}
