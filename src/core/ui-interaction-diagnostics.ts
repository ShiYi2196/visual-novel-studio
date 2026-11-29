import type { Diagnostic, Project, UiClickPlan, UiComponent } from './model';
import { projectGraphs } from './project-resources';
import { uiActionModuleProblem } from './ui-action-module';
import { uiClickStepsMount } from './ui-click-steps';
import { uiClickPlanComponentProblems, uiClickPlanProblems, type UiClickPlanProblem } from './ui-click-steps-validation';
import { dataDialogPageProblem } from './ui-confirmation';
import { componentName } from './ui-names';
import { uiPage } from './ui-pages';
import { uiProperties, type UiProperty } from './ui-properties';
import { uiPropertyControlProblem } from './ui-property-control';

type UiLocation = NonNullable<Diagnostic['ui']>;

function planLocation(plan: UiClickPlan | undefined, issue: UiClickPlanProblem): string {
  const parts = [`步骤「${plan?.name || issue.planId || '未选择'}」`];
  for (let index = 0; index + 1 < issue.path.length; index++) {
    const key = issue.path[index], value = issue.path[index + 1];
    if (key === 'steps' && typeof value === 'number') parts.push(`第 ${value + 1} 步`);
    if (key === 'branches' && typeof value === 'number') parts.push(`分支 ${value + 1}`);
    if (key === 'inputs' || key === 'outputs') {
      const port = typeof value === 'number' ? plan?.[key]?.[value]?.name : value;
      if (port) parts.push(`${key === 'inputs' ? '输入' : '结果'}「${port}」`);
    }
  }
  return parts.join(' / ');
}

export function uiInteractionDiagnostics(project: Project, schemes: ReadonlyMap<string | undefined, readonly UiComponent[]>): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const plans = new Map(project.ui.clickPlans?.map(plan => [plan.id, plan]));
  const located = new Set<string>();
  const addPlan = (issue: UiClickPlanProblem, host?: string, ui?: UiLocation) => {
    const key = JSON.stringify([issue.planId, issue.path, issue.message]);
    if (!ui && located.has(key)) return;
    located.add(key);
    const place = planLocation(plans.get(issue.planId), issue);
    diagnostics.push({ severity: 'error', code: 'ui.click-plan', message: `${host ? host + ' / ' : ''}${place}：${issue.message}`, ...(ui ? { ui } : {}),
      help: ui ? '定位按钮，打开「点击步骤」并检查提示的步骤、实参或结果。' : '在点击步骤编辑器中打开该预设，检查提示的步骤、实参或结果。' });
  };
  const checkHost = (scoped: Project, component: UiComponent, pageId: string, ui: UiLocation, scope: string) => {
    const host = `${scope} / ${componentName(component)}`;
    if (uiClickStepsMount(component)) for (const issue of uiClickPlanComponentProblems(scoped, pageId, component)) addPlan(issue, host, ui);
    for (const [key, control] of Object.entries(component.propertyControls ?? {})) {
      if (!control.stack) continue;
      const problem = uiPropertyControlProblem(scoped, component, key, control);
      if (problem) diagnostics.push({ severity: 'error', code: 'ui.property-control.source', message: `${host} / ${Object.hasOwn(uiProperties, key) ? uiProperties[key as UiProperty].name : key}：${problem}`, ui,
        help: '定位控件，打开该属性的来源堆栈，检查基础来源、类型和修改器顺序。' });
    }
  };
  const schemeNames = new Map(project.ui.instances?.map(scheme => [scheme.id, scheme.name]));
  for (const [instanceId, components] of schemes) {
    const scoped = project.ui.activeInstanceId === instanceId ? project : { ...project, ui: { ...project.ui, activeInstanceId: instanceId } };
    const scope = instanceId ? schemeNames.get(instanceId) ?? instanceId : '基础界面';
    for (const component of components) if (component.scriptBehaviors?.length || component.propertyControls) {
      checkHost(scoped, component, 'ui:' + component.page, { page: component.page, componentId: component.id, ...(instanceId ? { instanceId } : {}) }, scope);
    }
  }
  for (const page of project.ui.customPages) for (const component of page.components) if (component.scriptBehaviors?.length || component.propertyControls) {
    checkHost(project, component, page.id, { page: 'custom', customPageId: page.id, componentId: component.id }, page.name);
  }
  for (const plan of plans.values()) for (const issue of uiClickPlanProblems(project, plan)) addPlan(issue);
  for (const graph of projectGraphs(project)) if (graph.actionModule) {
    const problem = uiActionModuleProblem(graph);
    if (problem) diagnostics.push({ severity: 'error', code: 'ui.action-module', message: `动作模块「${graph.name}」：${problem}`, nodeId: graph.nodes[0]?.id,
      help: '打开该动作模块，检查执行入口、能力声明与放行输出。' });
  }
  for (const [pageId, definition] of Object.entries(project.ui.pageInterfaces ?? {})) if (definition.dialogActions?.length) {
    const problem = dataDialogPageProblem(project, pageId), page = uiPage(project, pageId);
    if (problem) diagnostics.push({ severity: 'error', code: 'ui.data-dialog.contract', message: `页面「${page?.name ?? pageId}」的弹窗结果：${problem}`,
      ...(page ? { ui: { page: page.kind, ...(page.template ? {} : { customPageId: pageId }) } } : {}), help: '检查页面打开方式，在事件图的「输入与结果」中核对弹窗选项和结果。' });
  }
  return diagnostics;
}
