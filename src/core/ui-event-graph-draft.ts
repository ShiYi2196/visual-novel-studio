import type { BlueprintGraph, Project } from './model';
import { cloneData } from './clone-data';
import { sameProjectValue } from './project-history';
import { projectGraphs } from './project-resources';
import { projectReferences } from './project-references';
import { availableBlueprintName } from './blueprint-names';
import { isUiParameterBindingGraph } from './ui-parameter-links';
import { ownsUiEventGraph } from './ui-logic';
import { uiPage } from './ui-pages';

export function hasOwnedUiAuthoringGraph(project: Project, pageId: string) {
  return projectGraphs(project).some(graph => ownsUiEventGraph(project, graph, pageId) && !isUiParameterBindingGraph(project, graph));
}

export function projectWithUiEventDraft(project: Project, graph: BlueprintGraph): Project {
  if (hasOwnedUiAuthoringGraph(project, graph.uiPageId!) || projectGraphs(project).some(item => item.id === graph.id)) return project;
  return { ...project, blueprints: [...project.blueprints, graph] };
}

export function editWithUiEventDraft(project: Project, graph: BlueprintGraph, edit: (draft: Project) => void) {
  const pageId = graph.uiPageId;
  if (!pageId || !uiPage(project, pageId) || !ownsUiEventGraph(project, graph, pageId)) throw new Error('页面或界面方案已变化，请重新打开事件图。');
  const existing = projectGraphs(project).find(item => item.id === graph.id);
  if (existing) {
    if (!ownsUiEventGraph(project, existing, pageId)) throw new Error('事件图归属已变化，请重新打开。');
    edit(project);
    return;
  }
  if (hasOwnedUiAuthoringGraph(project, pageId)) throw new Error('本页事件图已创建，请在当前事件图中继续编辑。');
  const pending = cloneData(graph);
  pending.name = availableBlueprintName(project, pending.name);
  const baseline = cloneData(pending);
  project.blueprints.push(pending);
  edit(project);
  const edited = projectGraphs(project).find(item => item.id === graph.id);
  if (!edited) return;
  if (sameProjectValue(baseline, edited) && !projectReferences(project).some(reference => reference.role === 'use' && reference.kind === 'graph' && reference.id === graph.id)) {
    project.blueprints = project.blueprints.filter(item => item.id !== graph.id);
    return;
  }
  if (projectGraphs(project).length > 256) throw new Error('蓝图数量已达到上限。');
}
