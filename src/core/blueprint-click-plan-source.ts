import { interactionBlueprintProject } from './blueprint-interaction';
import type { Project } from './model';
import { sameProjectValue } from './project-history';
import { cloneData } from './project-mutation';
import { projectGraphs } from './project-resources';
import { uiClickPlanRows } from './ui-click-steps';
import { commitUiClickStepsEdit, saveUiClickPlanPreset, uiClickPlanUsageCount, updateUiClickPlanPreset } from './ui-click-steps-authoring';
import { uiClickPlanProblems } from './ui-click-steps-validation';
import type { UiClickPlan } from './ui-interaction-stack-schema';

export function blueprintClickPlanInstalled(project: Project, planId: string) {
  return project.extensions?.installed.some(extension => extension.resources.some(resource => resource.kind === 'clickPlan' && resource.projectId === planId)) ?? false;
}

export function editBlueprintClickPlanSource(project: Project, graphId: string, nodeId: string, before: UiClickPlan, edited: UiClickPlan, scope: 'node' | 'shared', review: { usages: number; pageId?: string }) {
  const graph = projectGraphs(project).find(item => item.id === graphId), node = graph?.nodes.find(item => item.id === nodeId);
  const original = project.ui.clickPlans?.find(plan => plan.id === before.id);
  if (!graph || node?.type !== 'runClickPlan' || node.properties.planId !== before.id || !original?.reusable || !sameProjectValue(original, before)) throw new Error('调用节点或预设内容已变化，请重新打开预设。');
  const signature = (plan: UiClickPlan) => [plan.inputs ?? [], plan.outputs?.map(({ value: _source, ...port }) => port) ?? []];
  if (!sameProjectValue(signature(before), signature(edited))) throw new Error('此编辑器仅修改预设内容，不能改变蓝图引脚。');
  if (scope === 'shared' && blueprintClickPlanInstalled(project, before.id)) throw new Error('扩展预设不能在此覆盖，请仅为当前节点另存副本。');
  if (scope === 'shared' && uiClickPlanUsageCount(project, before.id) !== review.usages) throw new Error('共享预设的使用位置已变化，请重新核对。');
  const problem = uiClickPlanProblems(interactionBlueprintProject(project, graph), edited, { pageId: graph.uiPageId ?? review.pageId })[0];
  if (problem) throw new Error(problem.message);
  return commitUiClickStepsEdit(project, draft => {
    if (scope === 'node') {
      const saved = saveUiClickPlanPreset(draft, edited, `${edited.name.slice(0, 115)} · 副本`);
      projectGraphs(draft).find(item => item.id === graphId)!.nodes.find(item => item.id === nodeId)!.properties.planId = saved.id;
      return saved.id;
    }
    const saved = updateUiClickPlanPreset(draft, before.id, plan => Object.assign(plan, cloneData(edited)), true);
    const plans = draft.ui.clickPlans ?? [], affected = new Set([saved.id]);
    for (let size = 0; size !== affected.size;) {
      size = affected.size;
      for (const owner of plans) if (!affected.has(owner.id) && Array.from(uiClickPlanRows(owner)).some(row => row.kind === 'plan' && affected.has(row.planId))) affected.add(owner.id);
    }
    for (const caller of projectGraphs(draft)) {
      const ids = new Set(caller.nodes.filter(item => item.type === 'runClickPlan' && typeof item.properties.planId === 'string' && affected.has(item.properties.planId)).map(item => item.properties.planId));
      if (!ids.size) continue;
      const scoped = interactionBlueprintProject(draft, caller);
      for (const plan of plans) if (ids.has(plan.id)) {
        const problem = uiClickPlanProblems(scoped, plan, { pageId: caller.uiPageId })[0];
        if (problem) throw new Error(`蓝图「${caller.name}」：${problem.message}`);
      }
    }
    return saved.id;
  });
}
