import { z } from 'zod';
import { componentIdentitySchema } from './component-v2-schema';
import { maxBlueprintInputs, maxBlueprintOutputs, uiPageInterfaceSchema, uiPageParameterSchema, type BlueprintGraph, type BlueprintLink, type BlueprintNode, type Project, type UiPageParameter } from './model';
import { interactionPinType } from './blueprint-interaction';
import { sameProjectValue } from './project-history';
import { defaultConfirmationPageId, isConfirmationPage } from './ui-confirmation';
import { uiDialogActionsSchema, type UiClickPlan, type UiDialogAction } from './ui-interaction-stack-schema';
import { sameUiPageParameterContract, uiPageInterface, uiPageInterfaceKnown, validUiPageParameterValue } from './ui-page-interface';
import { uiPageOpeningDefaults } from './ui-page-opening';
import { uiPage } from './ui-pages';
import { uiValuePageIdSchema, uiValueTypeMatches, type UiValueType } from './ui-value-stack-schema';
import { confirmationAdapterProblem } from './ui-dialog-contract';

const actionName = z.string().trim().min(1).max(120);
const port = uiPageParameterSchema.strict();
export const dataDialogTransferContractSchema = z.strictObject({
  pageId: uiValuePageIdSchema, name: actionName,
  inputs: z.array(port).max(maxBlueprintInputs), outputs: z.array(port).max(maxBlueprintOutputs), actions: uiDialogActionsSchema,
  confirmationAdapter: uiPageInterfaceSchema.shape.confirmationAdapter.refine(adapter => !adapter
    || [adapter.messageInputId, adapter.confirmedOutputId].every(id => id === undefined || componentIdentitySchema.safeParse(id).success), '确认调用映射包含无效或保留的参数标识。'),
}).superRefine((contract, context) => {
  const ids = new Set<string>();
  for (const [key, direction] of [['inputs', 'input'], ['outputs', 'output']] as const) contract[key].forEach((parameter, index) => {
    if (parameter.direction !== direction || ids.has(parameter.id) || key === 'outputs' && (parameter.id === 'reason' || parameter.id === 'actionId' || parameter.required)
      || parameter.defaultValue !== undefined && !validUiPageParameterValue(parameter.dataType, parameter.defaultValue)) {
      context.addIssue({ code: 'custom', path: [key, index], message: '弹窗端口的标识、类型、方向或默认值无效。' });
    }
    ids.add(parameter.id);
  });
  const problem = confirmationAdapterProblem({ version: 1, ...contract });
  if (problem) context.addIssue({ code: 'custom', path: ['confirmationAdapter'], message: problem });
});
export type DataDialogTransferContract = z.infer<typeof dataDialogTransferContractSchema>;

const fallbackActions: readonly UiDialogAction[] = [{ id: 'confirm', label: '确定', role: 'accept' }, { id: 'cancel', label: '取消', role: 'cancel' }];

export function isDataDialogTransferNode(node: Pick<BlueprintNode, 'type'>): boolean {
  return node.type === 'openDataDialog' || node.type === 'finishDataDialog';
}

export function dataDialogTransferPageId(node: Pick<BlueprintNode, 'properties'> & Partial<Pick<BlueprintNode, 'type'>>, ownerPage?: string): string {
  return String(node.properties.pageId || (node.type === 'finishDataDialog' && ownerPage) || defaultConfirmationPageId);
}

export function dataDialogTransferProblem(project: Project, pageId: string): string | undefined {
  const page = uiPage(project, pageId);
  if (!page || page.disabled && pageId !== defaultConfirmationPageId || !isConfirmationPage(project, pageId)
    || pageId !== defaultConfirmationPageId && uiPageOpeningDefaults(project, pageId).lifetime !== 'owner') return '请选择存在并拦截底层输入、等待关闭的叠加弹窗。';
  const definition = uiPageInterface(project, pageId);
  if (!uiPageInterfaceKnown(definition) || definition?.recovery !== undefined) return '弹窗接口版本不受支持或有未处理的恢复数据。';
  if (!dataDialogTransferContract(project, pageId)) return '弹窗的输入、输出或动作契约无效，不能安全转移。';
}

export function dataDialogTransferContract(project: Project, pageId: string): DataDialogTransferContract | undefined {
  const owner = uiPage(project, pageId);
  if (!owner) return;
  const definition = uiPageInterface(project, pageId);
  if (!uiPageInterfaceKnown(definition) || definition?.recovery !== undefined) return;
  const parsed = dataDialogTransferContractSchema.safeParse({ pageId, name: owner.name, inputs: definition?.inputs ?? [], outputs: definition?.outputs ?? [],
    actions: definition?.dialogActions?.length ? definition.dialogActions : fallbackActions,
    ...(definition?.confirmationAdapter ? { confirmationAdapter: definition.confirmationAdapter } : {}) });
  if (parsed.success) return parsed.data;
}

export function sameDataDialogActions(first?: readonly UiDialogAction[], second?: readonly UiDialogAction[]): boolean {
  const normalized = (items?: readonly UiDialogAction[]) => (items?.length ? items : fallbackActions).map(action => [action.id, action.role ?? 'other'])
    .sort(([first], [second]) => first.localeCompare(second));
  return sameProjectValue(normalized(first), normalized(second));
}

export function compatibleDataDialogContracts(first: DataDialogTransferContract, second: DataDialogTransferContract): boolean {
  return sameDataDialogActions(first.actions, second.actions)
    && sameProjectValue(first.confirmationAdapter, second.confirmationAdapter)
    && (['inputs', 'outputs'] as const).every(direction => first[direction].length === second[direction].length && first[direction].every(source => {
      const target = second[direction].find(port => source.id === port.id);
      return !!target && sameUiPageParameterContract(source, target);
    }));
}

export function clickPlanTransferContract(plan: UiClickPlan) {
  const ports = (rows: UiClickPlan['inputs'] | UiClickPlan['outputs']) => (rows ?? []).map(({ id, type, itemType, defaultValue }) => ({ id, type, itemType, defaultValue }))
    .sort((first, second) => first.id.localeCompare(second.id));
  return { reusable: plan.reusable === true, inputs: ports(plan.inputs), outputs: ports(plan.outputs) };
}

type TransferPort = { id: string; type: UiValueType; itemType?: Exclude<UiValueType, 'list'>; direction: 'input' | 'output'; required?: boolean; defaultValue?: unknown; name: string };
const isDynamicPort = (id: string) => /^(?:arg_|out_)/.test(id);

function dynamicPortProblem(node: BlueprintNode, links: readonly BlueprintLink[], declared: readonly TransferPort[]): string | undefined {
  const ports = new Map(declared.map(item => [item.id, item]));
  const linked = new Set(links.filter(link => link.toNodeId === node.id).map(link => link.toPinId));
  for (const pin of node.pins) {
    if (!isDynamicPort(pin.id) && pin.id !== 'actionId' && pin.id !== 'reason') continue;
    const expected = ports.get(pin.id);
    if (!expected || pin.direction !== expected.direction || pin.dataType !== interactionPinType(expected.type)) return `节点端口「${pin.name}」不存在或类型不兼容，请重新同步接口。`;
  }
  for (const id of Object.keys(node.properties).filter(isDynamicPort)) if (ports.get(id)?.direction !== 'input') return `节点保存了未知或不可写入的端口「${id}」。`;
  for (const expected of declared) {
    const saved = node.pins.find(pin => pin.id === expected.id && pin.direction === expected.direction);
    if (!saved) return `节点缺少端口「${expected.name}」，请重新同步接口。`;
    if (expected.direction !== 'input' || linked.has(expected.id)) continue;
    const actual = node.properties[expected.id] ?? saved.defaultValue ?? expected.defaultValue;
    if (actual === undefined ? expected.required : !uiValueTypeMatches(expected.type, actual, expected.itemType)) return `节点的输入「${expected.name}」缺少实参或类型不匹配。`;
  }
}

export function dataDialogNodeTransferProblem(project: Project, graph: BlueprintGraph, node: BlueprintNode, links: readonly BlueprintLink[], ownerPage = graph.uiPageId): string | undefined {
  const pageId = dataDialogTransferPageId(node, graph.uiPageId ?? ownerPage);
  const issue = dataDialogTransferProblem(project, pageId);
  if (issue) return issue;
  if (node.type === 'openDataDialog' && ownerPage === pageId) return '不能从当前弹窗再次打开同一个页面模板。';
  if (links.some(link => link.toNodeId === node.id && link.toPinId === 'pageId')) return '弹窗必须静态选择，不能由连线替换页面。';
  const contract = dataDialogTransferContract(project, pageId)!;
  const opens = node.type === 'openDataDialog';
  if (!opens) {
    if (ownerPage !== pageId) return '提交结果必须属于当前弹窗页面，请粘贴到相同弹窗的事件图。';
    if (!contract.actions.some(action => action.id === node.properties.actionId)) return '用于关闭的弹窗动作已不存在。';
  }
  const typed = (parameter: UiPageParameter, direction: TransferPort['direction'], prefix: string): TransferPort => ({
    id: prefix + parameter.id, direction, name: parameter.name, type: parameter.dataType, required: direction === 'input' && parameter.direction === 'input' && parameter.required, defaultValue: parameter.defaultValue,
  });
  return dynamicPortProblem(node, links, [
    ...(opens ? contract.inputs.map(parameter => typed(parameter, 'input', 'arg_')) : []),
    ...contract.outputs.map(parameter => typed(parameter, opens ? 'output' : 'input', 'out_')),
    ...(opens ? [{ id: 'actionId', name: '所选动作', type: 'string', direction: 'output' }, { id: 'reason', name: '关闭原因', type: 'string', direction: 'output' }] as const : []),
  ]);
}

export function clickPlanNodeTransferProblem(plan: UiClickPlan | undefined, node: BlueprintNode, links: readonly BlueprintLink[], sceneOwned = false): string | undefined {
  if (!plan) return '选中的点击步骤资源已不存在。';
  if (!plan.reusable && !sceneOwned) return '只能调用已另存为可复用预设的点击步骤。';
  const valid = componentIdentitySchema.safeParse(node.properties.planId);
  if (!valid.success || valid.data !== plan.id) return '点击步骤资源的稳定标识无效。';
  const typed = (row: NonNullable<UiClickPlan['inputs']>[number], direction: TransferPort['direction'], prefix: string): TransferPort => ({
    ...row, id: prefix + row.id, direction, required: direction === 'input' && row.defaultValue === undefined,
  });
  return dynamicPortProblem(node, links, [...(plan.inputs ?? []).map(row => typed(row, 'input', 'arg_')), ...(plan.outputs ?? []).map(row => typed(row, 'output', 'out_'))]);
}
