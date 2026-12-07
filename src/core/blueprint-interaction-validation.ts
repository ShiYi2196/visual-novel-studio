import { interactionBlueprintPins, interactionBlueprintProject, sceneOwnedClickPlan } from './blueprint-interaction';
import { blueprintStaticInput, unknownBlueprintValue, type StaticValueContext } from './blueprint-static-values';
import { declaredUiComponents, type BlueprintGraph, type BlueprintNode, type Project } from './model';
import { uiClickPlanProblems } from './ui-click-steps-validation';
import { dataDialogActions, dataDialogPageProblem } from './ui-confirmation';
import { uiPageNodePageId } from './ui-page-interface';
import { uiPageComponents } from './ui-logic';
import { uiPage } from './ui-pages';
import { uiRepeatRow } from './ui-repeat';
import { uiValueTypeMatches, type UiValueItemType, type UiValueType } from './ui-value-stack-schema';

export function interactionBlueprintProblems(original: Project, graph: BlueprintGraph, node: BlueprintNode, values: StaticValueContext): string[] {
  const project = interactionBlueprintProject(original, graph);
  const problems: string[] = [], pageId = uiPageNodePageId(graph, node);
  const plan = node.type === 'runClickPlan' ? project.ui.clickPlans?.find(item => item.id === node.properties.planId) : undefined;
  if (node.type === 'runClickPlan') {
    if (!plan || !plan.reusable && !sceneOwnedClickPlan(project, graph, node)) return ['请选择存在且已公开的步骤预设。'];
    if (graph.componentDefinition?.version === 2) problems.push('受限组件不能通过步骤预设间接启动未声明的操作；请由按钮或页面事件调用预设。');
    const problem = uiClickPlanProblems(project, plan, { pageId: graph.uiPageId })[0];
    if (problem) problems.push(`步骤预设「${plan.name}」：${problem.message}`);
  } else {
    const issue = dataDialogPageProblem(project, pageId);
    if (issue) return [issue];
    if (uiPage(project, pageId)?.disabled) problems.push('目标弹窗已停用。');
    if (node.type === 'finishDataDialog') {
      if (graph.uiPageId && graph.uiPageId !== pageId) problems.push('只能返回当前页面实例的弹窗结果。');
      if (!dataDialogActions(project, pageId).some(action => action.id === node.properties.actionId)) problems.push('所选结果不属于目标弹窗，请重新选择。');
    }
  }
  const expected = interactionBlueprintPins(node, project, graph) ?? [];
  if (expected.length !== node.pins.length || expected.some(pin => !node.pins.some(current => current.id === pin.id && current.dataType === pin.dataType && current.direction === pin.direction))) problems.push('连接点与当前目标接口不同步，请重新选择目标或同步。');
  const resourceValid = (type: UiValueType, value: unknown): boolean => {
    if (value === '') return true;
    if (type === 'ui') return typeof value === 'string' && !!uiPage(project, value);
    if (type === 'asset') return project.assets.some(asset => asset.id === value);
    if (type === 'character') return project.characters.some(character => character.id === value);
    if (type === 'scene') return project.scenes.some(scene => scene.id === value);
    if (type === 'story') return project.nodes.some(node => node.kind === 'passage' && node.id === value);
    if (type === 'variable') return project.variables.some(variable => variable.id === value);
    if (type === 'object' || type === 'component') {
      const peers = graph.uiPageId ? uiPageComponents(project, graph.uiPageId) : declaredUiComponents(project);
      return peers.some(peer => peer.id === value && (type === 'component' ? !plan || !peer.objectRoot : peer.objectRoot) && !uiRepeatRow(peers, peer));
    }
    return true;
  };
  const valueProblem = (type: UiValueType, value: unknown, itemType?: UiValueItemType) => !uiValueTypeMatches(type, value, itemType) || !resourceValid(type, value) || type === 'list' && !!itemType && Array.isArray(value) && value.some(item => !resourceValid(itemType, item));
  for (const pin of expected.filter(pin => pin.direction === 'input' && pin.dataType !== 'exec')) {
    const port = plan?.inputs?.find(port => 'arg_' + port.id === pin.id);
    const linked = graph.links.some(link => link.toNodeId === node.id && link.toPinId === pin.id);
    const value = linked ? blueprintStaticInput(values, node, pin.id) : Object.hasOwn(node.properties, pin.id) ? node.properties[pin.id] : port?.defaultValue ?? pin.defaultValue;
    if (value === unknownBlueprintValue) continue;
    if (value === undefined) { if (pin.required) problems.push(`缺少必填输入「${pin.name}」。`); }
    else if (valueProblem(port?.type ?? pin.dataType as UiValueType, value, port?.itemType)) problems.push(`「${pin.name}」的值类型或引用与目标端口不匹配。`);
  }
  return problems;
}
