import type { BlueprintGraph, Project, UiComponent } from './model';
import { collectReferences, componentShape, graphShape, projectIdentities, referenceContext, uiClickPlanShape, type CollectedReference, type ReferenceContext } from './project-references';
import { projectGraphs } from './project-resources';
import { uiClickPlanProblems } from './ui-click-steps-validation';
import { uiClickPlanRows } from './ui-click-steps';
import { dataDialogNodeTransferProblem, dataDialogTransferPageId } from './ui-interaction-transfer';

export function uiPrefabClickPlanProblems(project: Project, roots: readonly CollectedReference[], options: {
  context?: ReferenceContext;
  remappedComponents?: ReadonlySet<string>;
  remappedGraphs?: ReadonlySet<string>;
  samePage?: boolean;
  copyingSelection?: boolean;
} = {}): string[] {
  const context = options.context ?? referenceContext(projectIdentities(project), project.variables, project);
  const available = new Map(project.ui.clickPlans?.map(plan => [plan.id, plan]));
  const graphs = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  const pendingPlans = new Set<string>(), pendingGraphs = new Set<string>(), inspected = new Set<string>(), problems = new Set<string>();
  const addPlans = (references: readonly CollectedReference[]) => references.forEach(found => {
    if (found.role === 'use' && found.kind === 'uiClickPlan') pendingPlans.add(found.id);
  });
  addPlans(roots);
  const inspect = (owner: string, references: readonly CollectedReference[], graph?: BlueprintGraph) => {
    addPlans(references);
    for (const found of references) {
      if (found.role !== 'use') continue;
      const fixedControl = found.kind === 'component' && (options.copyingSelection || !options.samePage || options.remappedComponents?.has(found.id));
      const fixedPageData = ['pageInput', 'pageOutput', 'pageVariable', 'uiDialogAction'].includes(found.kind)
        && (found.path.includes('base') || found.path.at(-1) === 'actionId' || found.kind === 'pageVariable'
          || graph && found.owner?.id === graph.uiPageId);
      if (fixedControl || !options.samePage && fixedPageData || !graph && found.kind === 'variable' && !options.samePage) {
        problems.add(`${owner}包含固定控件、作品参数或页面数据，复制后不能安全重绑到新实例。请改用点击对象、明确的步骤输入或移除固定引用。`);
      }
      if (found.kind === 'graph') {
        if (options.remappedGraphs?.has(found.id)) problems.add(`${owner}调用了会被复制的本地蓝图，不能让新实例继续使用原蓝图。请改为独立蓝图。`);
        else pendingGraphs.add(found.id);
      }
    }
  };
  while (pendingPlans.size || pendingGraphs.size) {
    for (const id of pendingPlans) {
      pendingPlans.delete(id);
      if (inspected.has('plan:' + id)) continue;
      inspected.add('plan:' + id);
      const plan = available.get(id);
      if (!plan) { problems.add(`点击步骤“${id}”不存在，请恢复该预设或先解除步骤挂载。`); continue; }
      const owner = `点击步骤“${plan.name}”`, issue = uiClickPlanProblems(project, plan)[0];
      if (issue) problems.add(`${owner}：${issue.message}`);
      if (!options.samePage && Array.from(uiClickPlanRows(plan)).some(step => step.kind === 'finishDialog')) problems.add(`${owner}向所属弹窗返回结果；请在目标弹窗重新设置返回步骤。`);
      inspect(owner, collectReferences(plan, uiClickPlanShape, context));
    }
    for (const id of pendingGraphs) {
      pendingGraphs.delete(id);
      if (inspected.has('graph:' + id)) continue;
      inspected.add('graph:' + id);
      const graph = graphs.get(id);
      if (!graph || graph.uiPageId || graph.native) { problems.add(`点击步骤依赖的共享蓝图“${graph?.name ?? id}”不存在、属于特定页面或为高级代码。`); continue; }
      inspect(`点击步骤依赖的蓝图“${graph.name}”`, collectReferences(graph, graphShape, context), graph);
    }
  }
  return [...problems];
}

export function assertUiSelectionInteraction(project: Project, selection: { components: readonly UiComponent[]; events: readonly BlueprintGraph[] }, pageId: string, samePage: boolean, moving = false) {
  const context = referenceContext(projectIdentities(project), project.variables, project);
  const references = [...selection.components.flatMap(item => collectReferences(item, componentShape, context)), ...selection.events.flatMap(graph => collectReferences(graph, graphShape, context))];
  const problems = uiPrefabClickPlanProblems(project, references, { context, samePage, copyingSelection: !moving,
    remappedGraphs: moving ? new Set() : new Set(selection.events.map(graph => graph.id)) });
  for (const graph of selection.events) for (const node of graph.nodes) if (node.type === 'openDataDialog' || node.type === 'finishDataDialog') {
    const problem = dataDialogNodeTransferProblem(project, graph, node, graph.links, pageId);
    if (problem) problems.push(problem);
  }
  if (!samePage && references.some(found => found.role === 'use' && found.path[0] === 'propertyControls' && found.path.includes('stack')
    && (found.kind === 'pageInput' || found.kind === 'pageVariable') && found.owner?.id !== pageId)) problems.push('属性来源依赖原页面的输入或状态，不能跨页面复制；请先更换来源。');
  if (problems.length) throw new Error(problems.join('\n'));
}

export function isExternalPopupPort(project: Project, graph: BlueprintGraph | undefined, found: CollectedReference) {
  if (!graph || found.owner?.kind !== 'page' || !['pageInput', 'pageOutput', 'uiDialogAction'].includes(found.kind)) return false;
  if (found.path.includes('nodes')) {
    const index = found.path[found.path.indexOf('nodes') + 1], node = typeof index === 'number' ? graph.nodes[index] : undefined;
    return node?.type === 'openDataDialog' && dataDialogTransferPageId(node) === found.owner.id && !dataDialogNodeTransferProblem(project, graph, node, graph.links);
  }
  if (found.path.includes('links')) {
    const index = found.path[found.path.indexOf('links') + 1], link = typeof index === 'number' ? graph.links[index] : undefined;
    const end = found.path.at(-1), nodeId = end === 'fromPinId' ? link?.fromNodeId : link?.toNodeId;
    const node = graph.nodes.find(item => item.id === nodeId);
    return node?.type === 'openDataDialog' && dataDialogTransferPageId(node) === found.owner.id && !dataDialogNodeTransferProblem(project, graph, node, graph.links);
  }
  return false;
}
