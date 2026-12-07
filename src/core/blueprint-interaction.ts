import type { BlueprintGraph, BlueprintNode, BlueprintPin, BlueprintValue, Project } from './model';
import { uiPageNodePins } from './ui-page-interface';
import { dataDialogActions, defaultConfirmationPageId } from './ui-confirmation';
import type { UiClickPlan, UiClickPlanInput } from './ui-interaction-stack-schema';
import type { UiValueType } from './ui-value-stack-schema';

export const interactionBlueprintCatalog = {
  openDataDialog: { name: '打开数据弹窗', category: '界面与动画', hint: '向指定弹窗传入页面参数，等待玩家选择并读取结果标识及页面输出。', keywords: ['多结果', '表单', '对话框'] },
  finishDataDialog: { name: '返回弹窗结果', category: '界面与动画', hint: '从当前弹窗实例提交一个已声明的结果。页面可以拦截关闭或等待退场。', keywords: ['关闭弹窗', '提交表单', '取消'] },
  runClickPlan: { name: '调用步骤预设', category: '复用与参数', hint: '运行一份已公开的按钮步骤预设，按完成或中止继续，并读取它声明的输出。', keywords: ['按钮动作', '步骤组合', '放行'] },
} as const;

export type InteractionBlueprintType = keyof typeof interactionBlueprintCatalog;
export function isInteractionBlueprintNode(type: string): type is InteractionBlueprintType { return Object.hasOwn(interactionBlueprintCatalog, type); }

export function sceneOwnedClickPlan(project: Project, graph: Pick<BlueprintGraph, 'id' | 'uiPageId'>, node: Pick<BlueprintNode, 'id' | 'type' | 'properties'>): UiClickPlan | undefined {
  if (node.type !== 'runClickPlan' || !graph.uiPageId) return;
  const owned = project.gamePresets?.some(preset => preset.pageId === graph.uiPageId && preset.scene?.version === 2
    && preset.scene.bindings.graphId === graph.id && preset.scene.bindings.points.some(point => point.operationsNodeId === node.id));
  if (owned) return project.ui.clickPlans?.find(plan => plan.id === node.properties.planId && !plan.reusable);
}

export function interactionBlueprintProject(project: Project, graph: Pick<BlueprintGraph, 'uiInstanceId'>): Project {
  if (!graph.uiInstanceId) return project;
  const instanceId = graph.uiInstanceId === 'base' ? undefined : graph.uiInstanceId;
  return instanceId === project.ui.activeInstanceId ? project : { ...project, ui: { ...project.ui, activeInstanceId: instanceId } };
}

const pin = (id: string, name: string, direction: BlueprintPin['direction'], dataType: BlueprintPin['dataType'] = 'exec', defaultValue?: BlueprintValue, required = false): BlueprintPin => ({ id, name, direction, dataType, required, ...(defaultValue === undefined ? {} : { defaultValue }) });
export function interactionPinType(type: UiValueType): BlueprintPin['dataType'] {
  return type === 'object' ? 'component' : type === 'color' || type === 'variable' ? 'string' : type;
}
export function changedInteractionPorts(before: readonly BlueprintPin[], after: readonly BlueprintPin[], oldPlan?: UiClickPlan, newPlan?: UiClickPlan): Set<string> {
  const changed = new Set(before.filter(old => !after.some(pin => pin.id === old.id && pin.direction === old.direction && pin.dataType === old.dataType)).map(pin => pin.id));
  if (oldPlan && newPlan) for (const [ports, prefix] of [['inputs', 'arg_'], ['outputs', 'out_']] as const) {
    const next = new Map((newPlan[ports] ?? []).map(port => [port.id, port] as const));
    for (const old of oldPlan[ports] ?? []) {
      const current = next.get(old.id);
      if (current && (current.type !== old.type || current.itemType !== old.itemType)) changed.add(prefix + old.id);
    }
  }
  return changed;
}
function planPin(port: UiClickPlanInput, direction: BlueprintPin['direction']): BlueprintPin {
  return pin((direction === 'input' ? 'arg_' : 'out_') + port.id, port.name, direction, interactionPinType(port.type), Array.isArray(port.defaultValue) ? undefined : port.defaultValue, direction === 'input' && port.defaultValue === undefined);
}

export function interactionBlueprintPins(node: BlueprintNode, project?: Project, graph?: BlueprintGraph): BlueprintPin[] | undefined {
  if (!isInteractionBlueprintNode(node.type)) return;
  const input = pin('exec_in', '执行', 'input'), output = pin('exec_out', node.type === 'finishDataDialog' ? '已请求关闭' : '完成', 'output');
  if (node.type === 'runClickPlan') {
    const plan = project?.ui.clickPlans?.find(plan => plan.id === node.properties.planId);
    if (project && node.properties.planId && !plan?.reusable && !(graph && sceneOwnedClickPlan(project, graph, node))) return;
    return [input, ...(plan?.inputs ?? []).map(port => planPin(port, 'input')), output, pin('aborted', '中止', 'output'), ...(plan?.outputs ?? []).map(port => planPin(port, 'output'))];
  }
  if (project && graph) return uiPageNodePins(project, graph, node);
  return node.type === 'finishDataDialog' ? [input, output] : [input, output, pin('actionId', '选项标识', 'output', 'string', ''), pin('reason', '关闭原因', 'output', 'string', '')];
}

export function interactionBlueprintSummary(project: Project, node: BlueprintNode, graph?: BlueprintGraph): string | undefined {
  if (!isInteractionBlueprintNode(node.type)) return;
  if (node.type === 'runClickPlan') return (graph && sceneOwnedClickPlan(project, graph, node))?.name ?? project.ui.clickPlans?.find(plan => plan.id === node.properties.planId && plan.reusable)?.name ?? (node.properties.planId ? '步骤预设引用已失效' : '请选择步骤预设');
  const pageId = String(node.properties.pageId || defaultConfirmationPageId), page = pageId === defaultConfirmationPageId ? '确认对话框' : project.ui.customPages.find(page => page.id === pageId)?.name ?? '弹窗引用已失效';
  if (node.type !== 'finishDataDialog') return page;
  const action = dataDialogActions(project, pageId).find(action => action.id === node.properties.actionId);
  return `${page} · ${action?.label || node.properties.actionId || '请选择结果'}`;
}
