import type { Project, UiConfirmation, UiPageInterface } from './model';
import { baseConfirmationInterface, confirmationMessageParameter, defaultConfirmationPageId, systemConfirmationKeys, type SystemConfirmationKey } from './ui-confirmation-schema';
import { uiPageOpeningDefaults } from './ui-page-opening';
import type { UiDialogAction } from './ui-interaction-stack-schema';
import type { UiValueAtom } from './ui-value-stack-schema';
import { pageSupportsSystemRole, systemPageTarget } from './ui-system-presenters';
import { confirmationAdapterProblem, confirmationMessageParameterId, confirmationResultParameterId, usesAuthoredDialogInterface } from './ui-dialog-contract';

export * from './ui-confirmation-schema';
export type { UiConfirmation } from './model';

export type SystemConfirmationRoute = NonNullable<NonNullable<UiConfirmation['routes']>[SystemConfirmationKey]>;

export function updateSystemConfirmationRoute(settings: UiConfirmation | undefined, key: SystemConfirmationKey, patch?: Partial<SystemConfirmationRoute>): UiConfirmation {
  const next = { ...settings }, routes = { ...next.routes };
  if (patch) {
    const route = { ...routes[key], ...patch };
    if (Object.hasOwn(patch, 'message') && !route.message?.trim()) delete route.message;
    if (Object.hasOwn(patch, 'pageId') && (!route.pageId || route.pageId === defaultConfirmationPageId)) delete route.pageId;
    if (Object.hasOwn(patch, 'enabled') && route.enabled === undefined) delete route.enabled;
    if (!route.inputs || !Object.keys(route.inputs).length) delete route.inputs;
    if (!route.acceptActionId) delete route.acceptActionId;
    if (!route.when) delete route.when;
    if (Object.keys(route).length) routes[key] = route; else delete routes[key];
  } else delete routes[key];
  if (Object.keys(routes).length) next.routes = routes; else delete next.routes;
  return next;
}

export function isConfirmationPage(project: Project, pageId: string): boolean {
  if (pageId === defaultConfirmationPageId) return true;
  if (pageId === project.gameRuntime?.pageId) return false;
  if (!project.ui.customPages.some(page => page.id === pageId)) return false;
  if (pageSupportsSystemRole(project, pageId, 'messageBox')) return true;
  const { presentation, wait, input } = uiPageOpeningDefaults(project, pageId);
  return presentation === 'overlay' && wait && input === 'block';
}

export function confirmationPageOptions(project: Project): { id: string; name: string }[] {
  return [{ id: defaultConfirmationPageId, name: '确认对话框（系统默认）' }, ...project.ui.customPages.filter(page => isConfirmationPage(project, page.id)).map(({ id, name }) => ({ id, name }))];
}

export function systemUsesConfirmationPage(project: Project, pageId: string) {
  return pageId === defaultConfirmationPageId || pageId === systemPageTarget(project, 'messageBox') || systemConfirmationKeys.some(key => {
    const route = project.ui.confirmation?.routes?.[key];
    return route?.pageId === pageId && route.enabled !== false;
  });
}

export function isFixedConfirmationParameter(pageId: string, direction: 'inputs' | 'outputs', parameterId: string, definition?: UiPageInterface) {
  return !usesAuthoredDialogInterface(definition) && pageId === defaultConfirmationPageId && parameterId === (direction === 'inputs' ? 'message' : 'confirmed');
}

export function confirmationMessageInputId(project: Project, pageId: string): string | undefined {
  return confirmationMessageParameterId(project.ui.pageInterfaces?.[pageId]);
}

export function confirmationResultOutputId(project: Project, pageId: string): string | undefined {
  return confirmationResultParameterId(project.ui.pageInterfaces?.[pageId]);
}

export function systemConfirmationInterface(definition?: UiPageInterface): UiPageInterface {
  if (usesAuthoredDialogInterface(definition)) return definition!;
  const base = baseConfirmationInterface();
  if (!definition) return base;
  if (definition.version !== base.version) return definition;
  return { ...definition, inputs: [...base.inputs, ...definition.inputs.filter(parameter => parameter.id !== 'message')],
    outputs: [...base.outputs, ...definition.outputs.filter(parameter => parameter.id !== 'confirmed')] };
}

export function confirmationPageInterface(project: Project, pageId = defaultConfirmationPageId): UiPageInterface {
  const definition = project.ui.pageInterfaces?.[pageId];
  if (usesAuthoredDialogInterface(definition)) return definition!;
  if (pageId === defaultConfirmationPageId) return systemConfirmationInterface(definition);
  if (!definition) return { version: 1, inputs: [confirmationMessageParameter()], outputs: [] };
  if (definition.version !== 1 || definition.inputs.some(parameter => parameter.id === 'message')) return definition;
  return { ...definition, inputs: [confirmationMessageParameter(), ...definition.inputs] };
}

export function dataDialogInterface(project: Project, pageId: string): UiPageInterface {
  const definition = project.ui.pageInterfaces?.[pageId];
  return pageId === defaultConfirmationPageId ? systemConfirmationInterface(definition) : definition ?? { version: 1, inputs: [], outputs: [] };
}

export function dataDialogActions(project: Project, pageId: string): readonly UiDialogAction[] {
  const actions = dataDialogInterface(project, pageId).dialogActions;
  return actions?.length ? actions : [{ id: 'confirm', label: '确定', role: 'accept' }, { id: 'cancel', label: '取消', role: 'cancel' }];
}

export function dialogRoleActionId(project: Project, pageId: string, role: 'accept' | 'cancel'): string {
  return dataDialogActions(project, pageId).find(action => action.role === role)?.id ?? (role === 'accept' ? 'confirm' : 'cancel');
}

export function dataDialogPageProblem(project: Project, pageId: string): string | undefined {
  if (!isConfirmationPage(project, pageId)) return '请选择系统确认对话框或打开方式为「叠加弹窗」的自定义页面。';
  const definition = dataDialogInterface(project, pageId);
  if (definition.version !== 1) return '弹窗页面接口版本不受支持，请先明确恢复接口。';
  const adapterProblem = confirmationAdapterProblem(definition);
  if (adapterProblem) return adapterProblem;
  if (definition.outputs.some(parameter => parameter.id === 'reason' || parameter.id === 'actionId')) return '页面结果与弹窗内置的「关闭原因」或「选项标识」重名，请更换结果接口。';
}

export function usesDataConfirmationRoute(project: Project, pageId: string, route?: SystemConfirmationRoute): boolean {
  return !!(usesAuthoredDialogInterface(project.ui.pageInterfaces?.[pageId]) || project.ui.pageInterfaces?.[pageId]?.dialogActions?.length || route?.acceptActionId || route?.when || Object.keys(route?.inputs ?? {}).length);
}

export function systemConfirmationRouteInterface(project: Project, pageId: string, route?: SystemConfirmationRoute): UiPageInterface {
  return usesDataConfirmationRoute(project, pageId, route) ? dataDialogInterface(project, pageId) : confirmationPageInterface(project, pageId);
}

export function systemConfirmationNeedsDefault(project: Project, pageId: string, parameterId: string, type: UiPageInterface['inputs'][number]['dataType']): boolean {
  if (parameterId === confirmationMessageInputId(project, pageId) && type === 'string') return false;
  if (pageId === defaultConfirmationPageId || pageId === systemPageTarget(project, 'messageBox')) return true;
  return systemConfirmationKeys.some(key => {
    const route = project.ui.confirmation?.routes?.[key];
    return route?.pageId === pageId && route.enabled !== false && route.inputs?.[parameterId]?.type !== type;
  });
}

export type SystemConfirmationField = Extract<UiValueAtom, { kind: 'system' }>['field'];
export const systemConfirmationFields = {
  operation: { name: '系统操作标识', type: 'string' }, message: { name: '本次提示文字', type: 'string' },
  slot: { name: '存档槽标识', type: 'string' }, slotName: { name: '槽位名称', type: 'string' }, slotPage: { name: '存档页', type: 'string' },
  slotIndex: { name: '槽位序号', type: 'number' }, slotOccupied: { name: '槽位已有存档', type: 'boolean' },
  slotTime: { name: '存档时间', type: 'string' }, slotTitle: { name: '存档标题', type: 'string' },
} as const satisfies Record<SystemConfirmationField, { name: string; type: 'string' | 'number' | 'boolean' }>;

export function availableSystemConfirmationFields(key: SystemConfirmationKey): SystemConfirmationField[] {
  return key === 'overwriteSave' || key === 'deleteSave' || key === 'loadSave' ? Object.keys(systemConfirmationFields) as SystemConfirmationField[] : ['operation', 'message'];
}

export function confirmationPageProblem(project: Project, pageId: string, system = false): string | undefined {
  if (!isConfirmationPage(project, pageId)) return '请选择系统确认对话框或打开方式为「叠加弹窗」的自定义页面。';
  const definition = confirmationPageInterface(project, pageId);
  if (definition.version !== 1) return '确认框页面接口版本不受支持，请先明确恢复接口。';
  const adapterProblem = confirmationAdapterProblem(definition);
  if (adapterProblem) return adapterProblem;
  const messageId = confirmationMessageInputId(project, pageId), resultId = confirmationResultOutputId(project, pageId);
  const message = definition.inputs.find(parameter => parameter.id === messageId);
  if (messageId && message?.dataType !== 'string') return '确认调用的提示输入必须是文字。';
  const confirmed = definition.outputs.find(parameter => parameter.id === resultId);
  if (confirmed && confirmed.dataType !== 'boolean') return '确认框的页面结果 confirmed（是否确认）必须是开关。';
  if (system) {
    const missing = definition.inputs.find(parameter => parameter.required && parameter.defaultValue === undefined && (parameter.id !== messageId || parameter.dataType !== 'string')
      && (!systemUsesConfirmationPage(project, pageId) || systemConfirmationNeedsDefault(project, pageId, parameter.id, parameter.dataType)));
    if (missing) return `缺少页面输入「${missing.name}」。系统打开需要接口默认值，或将该输入设为可选。`;
  }
}

export function confirmationInputPinId(parameterId: string, definition?: UiPageInterface): string { return parameterId === confirmationMessageParameterId(definition) ? 'message' : 'arg_' + parameterId; }
