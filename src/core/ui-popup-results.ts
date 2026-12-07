import type { BlueprintValue, Project, UiComponent, UiDialogAction, UiPageInterface } from './model';
import { requireProjectFormat, uiInteractionProjectFormat } from './project-format';
import { projectGraphs } from './project-resources';
import { dataDialogActions, dataDialogInterface, dataDialogPageProblem, defaultConfirmationPageId, dialogRoleActionId, isConfirmationPage, systemConfirmationKeys, systemConfirmationNames } from './ui-confirmation';
import { uiDialogActionsSchema } from './ui-interaction-stack-schema';
import { uiPageCompletion, type UiPageCompletion, type UiPageReason } from './ui-page-session';
import { uiClickMountPlanId, uiClickPlanRows } from './ui-click-plan-structure';

export interface DataDialogCompletion extends UiPageCompletion { actionId: string; outputs: Record<string, BlueprintValue> }

export function dataDialogCompletion(project: Project, pageId: string, actionId: string | undefined, reason: UiPageReason, supplied: Record<string, BlueprintValue> = {}, result = ''): DataDialogCompletion {
  const problem = dataDialogPageProblem(project, pageId);
  if (problem) throw new Error(problem);
  const forced = reason !== 'completed' && reason !== 'cancelled';
  const choice = forced ? '' : reason === 'cancelled' ? dialogRoleActionId(project, pageId, 'cancel') : actionId ?? dialogRoleActionId(project, pageId, 'accept');
  const option = dataDialogActions(project, pageId).find(action => action.id === choice);
  if (!forced && reason === 'completed' && !option) throw new Error('弹窗选项不存在，请重新选择关闭结果。');
  const actual = choice === dialogRoleActionId(project, pageId, 'cancel') && !forced ? 'cancelled' : reason;
  const completion = uiPageCompletion(project, pageId, result, actual, supplied);
  const outputs = completion.outputs ?? {};
  if (pageId === defaultConfirmationPageId && !project.ui.pageInterfaces?.[pageId]?.confirmationAdapter) outputs.confirmed = actual === 'completed';
  return { ...completion, outputs, actionId: choice };
}

export function dataDialogPasses(project: Project, pageId: string, completion: Pick<DataDialogCompletion, 'reason' | 'actionId'>, expected?: string): boolean {
  if (completion.reason !== 'completed' || !completion.actionId) return false;
  const action = dataDialogActions(project, pageId).find(option => option.id === completion.actionId);
  return !!action && action.id !== dialogRoleActionId(project, pageId, 'cancel') && action.id === (expected || dialogRoleActionId(project, pageId, 'accept'));
}

export function dialogPagePlanIds(project: Project, pageId: string): Set<string> {
  const ids = new Set<string>(), plans = new Map(project.ui.clickPlans?.map(plan => [plan.id, plan]));
  const include = (id: string) => {
    if (!id || ids.has(id)) return;
    ids.add(id);
    const plan = plans.get(id);
    if (plan) for (const step of uiClickPlanRows(plan)) if (step.kind === 'plan') include(step.planId);
  };
  const inspect = (components: readonly UiComponent[]) => {
    for (const component of components) for (const behavior of component.scriptBehaviors ?? []) {
      const id = uiClickMountPlanId(behavior);
      if (id) include(id);
    }
  };
  if (pageId.startsWith('ui:')) {
    inspect(project.ui.components.filter(component => 'ui:' + component.page === pageId));
    for (const scheme of project.ui.instances ?? []) inspect(scheme.components.filter(component => 'ui:' + component.page === pageId));
  } else inspect(project.ui.customPages.find(page => page.id === pageId)?.components ?? []);
  for (const graph of projectGraphs(project)) for (const node of graph.nodes) {
    if (node.type === 'runClickPlan' && (!graph.uiPageId || graph.uiPageId === pageId) && typeof node.properties.planId === 'string') include(node.properties.planId);
  }
  return ids;
}

export function dialogActionUsages(project: Project, pageId: string, actionId: string): string[] {
  const uses = new Set<string>();
  for (const key of systemConfirmationKeys) {
    const route = project.ui.confirmation?.routes?.[key];
    if (route && (route.pageId || defaultConfirmationPageId) === pageId && route.acceptActionId === actionId) uses.add(`系统确认「${systemConfirmationNames[key]}」`);
  }
  for (const graph of projectGraphs(project)) for (const node of graph.nodes) {
    if (node.type === 'finishDataDialog' && (node.properties.pageId || graph.uiPageId) === pageId && node.properties.actionId === actionId) uses.add(`蓝图「${graph.name}」的关闭弹窗节点`);
  }
  if (project.ui.clickPlans?.length) {
    const local = dialogPagePlanIds(project, pageId);
    for (const plan of project.ui.clickPlans) for (const row of uiClickPlanRows(plan)) {
      if (row.kind === 'dialog' && row.pageId === pageId && (row.passActionId === actionId || row.branches?.some(branch => branch.value === actionId))
        || row.kind === 'finishDialog' && row.actionId === actionId && local.has(plan.id)) uses.add(`按钮步骤「${plan.name}」`);
    }
  }
  return [...uses];
}

export function setDataDialogActions(project: Project, pageId: string, next: UiDialogAction[]) {
  if (!isConfirmationPage(project, pageId)) throw new Error('只有系统确认页和等待关闭的叠加弹窗可以声明选项。');
  const definition = dataDialogInterface(project, pageId);
  if (definition.version !== 1) throw new Error('弹窗页面接口版本不受支持。');
  const parsed = uiDialogActionsSchema.safeParse(next);
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message || '弹窗选项无效。');
  if (next.length && definition.outputs.some(output => output.id === 'reason' || output.id === 'actionId')) throw new Error('已有页面结果占用弹窗内置标识，请先调整该结果。');
  const after = next.length ? next : [{ id: 'confirm', role: 'accept' }, { id: 'cancel', role: 'cancel' }];
  for (const action of dataDialogActions(project, pageId)) {
    const target = after.find(candidate => candidate.id === action.id);
    if (target && (action.role === 'cancel') === (target.role === 'cancel')) continue;
    const [use] = dialogActionUsages(project, pageId, action.id);
    if (use) throw new Error(`${use}仍使用「${action.label}」。请先修改引用，再移除选项或改变取消语义。`);
  }
  if (!next.length && !definition.dialogActions?.length) return;
  const updated: UiPageInterface = { ...definition };
  if (next.length) { updated.dialogActions = parsed.data; requireProjectFormat(project, uiInteractionProjectFormat); }
  else delete updated.dialogActions;
  (project.ui.pageInterfaces ??= {})[pageId] = updated;
}
