import { visitBlueprintOperationClosure } from './blueprint-operation-closure';
import { blueprintTaskOperationSupported, isBlueprintTaskLaunch } from './blueprint-tasks';
import type { BlueprintNode, Project } from './model';
import { projectGraphs } from './project-resources';
import { uiPageLifecycleHandlers } from './ui-logic';

export function uiAnimationPresetClosePlan(project: Project) {
  const graphs = projectGraphs(project), entries: [string, string][] = [], problems: { nodeId: string; message: string }[] = [];
  if (!graphs.some(graph => graph.nodes.some(node => node.type === 'playUiAnimationPreset'))) return { entries, problems };
  const pages = new Set(graphs.flatMap(graph => graph.nodes.filter(node => node.type === 'eventPage' && node.properties.phase === 'closeRequested').map(node => String(node.properties.pageId || graph.uiPageId || ''))));
  const nodes = new Map(graphs.map(graph => [graph.id, graph]));
  for (const page of pages) {
    const handlers = uiPageLifecycleHandlers(project, page, 'closeRequested');
    const errors = new Map<string, string>();
    let usesPreset = false;
    for (const { graphId, nodeId } of handlers) {
      const graph = nodes.get(graphId)!, event = graph.nodes.find(node => node.id === nodeId)!;
      const invalid = (node: BlueprintNode, label: string) => errors.set(node.id, `“${graph.name} / ${label}”：含动画预设的关闭请求必须能保存并续接；请把再次确认、导航、独立任务、原生代码或时间轴移到打开方的完成路线。`);
      const issues = visitBlueprintOperationClosure(project, graph, event, (source, node, executing) => {
        if (!executing || node === event) return;
        if (node.type === 'playUiAnimationPreset') usesPreset = true;
        else if (node.type !== 'preventPageClose' && (!blueprintTaskOperationSupported(node) || node.type === 'confirmMessage' || node.type === 'waitTask' || isBlueprintTaskLaunch(node.type))) invalid(node, `${source.name} / ${node.name}`);
      }, { followTasks: true, onGraph: source => { if (source.native || source.timeline) invalid(event, source.name); } });
      if (issues.length) errors.set(event.id, `“${graph.name} / ${event.name}”：无法确认关闭请求能完整保存并续接，请检查递归、缺失的函数或过大的调用链。`);
    }
    if (!usesPreset) continue;
    if (errors.size) problems.push(...Array.from(errors, ([nodeId, message]) => ({ nodeId, message })));
    else entries.push(...handlers.map(({ graphId, nodeId }): [string, string] => [graphId, nodeId]));
  }
  return { entries, problems };
}
