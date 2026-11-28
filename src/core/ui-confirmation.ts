import type { Project, UiPageInterface } from './model';
import { baseConfirmationInterface, confirmationMessageParameter, defaultConfirmationPageId, systemConfirmationKeys, type SystemConfirmationKey, type UiConfirmation } from './ui-confirmation-schema';
import { uiPageOpeningDefaults } from './ui-page-opening';

export * from './ui-confirmation-schema';

type SystemConfirmationRoute = NonNullable<NonNullable<UiConfirmation['routes']>[SystemConfirmationKey]>;

export function updateSystemConfirmationRoute(settings: UiConfirmation | undefined, key: SystemConfirmationKey, patch?: Partial<SystemConfirmationRoute>): UiConfirmation {
  const next = { ...settings }, routes = { ...next.routes };
  if (patch) {
    const route = { ...routes[key], ...patch };
    if (Object.hasOwn(patch, 'message') && !route.message?.trim()) delete route.message;
    if (Object.hasOwn(patch, 'pageId') && (!route.pageId || route.pageId === defaultConfirmationPageId)) delete route.pageId;
    if (Object.hasOwn(patch, 'enabled') && route.enabled === undefined) delete route.enabled;
    if (Object.keys(route).length) routes[key] = route; else delete routes[key];
  } else delete routes[key];
  if (Object.keys(routes).length) next.routes = routes; else delete next.routes;
  return next;
}

export function isConfirmationPage(project: Project, pageId: string): boolean {
  if (pageId === defaultConfirmationPageId) return true;
  if (!project.ui.customPages.some(page => page.id === pageId)) return false;
  const { presentation, wait, input } = uiPageOpeningDefaults(project, pageId);
  return presentation === 'overlay' && wait && input === 'block';
}

export function confirmationPageOptions(project: Project): { id: string; name: string }[] {
  return [{ id: defaultConfirmationPageId, name: '确认对话框（系统默认）' }, ...project.ui.customPages.filter(page => isConfirmationPage(project, page.id)).map(({ id, name }) => ({ id, name }))];
}

export function systemUsesConfirmationPage(project: Project, pageId: string) {
  return pageId === defaultConfirmationPageId || systemConfirmationKeys.some(key => {
    const route = project.ui.confirmation?.routes?.[key];
    return route?.pageId === pageId && route.enabled !== false;
  });
}

export function isFixedConfirmationParameter(pageId: string, direction: 'inputs' | 'outputs', parameterId: string) {
  return pageId === defaultConfirmationPageId && parameterId === (direction === 'inputs' ? 'message' : 'confirmed');
}

export function systemConfirmationInterface(definition?: UiPageInterface): UiPageInterface {
  const base = baseConfirmationInterface();
  if (!definition) return base;
  if (definition.version !== base.version) return definition;
  return { ...definition, inputs: [...base.inputs, ...definition.inputs.filter(parameter => parameter.id !== 'message')],
    outputs: [...base.outputs, ...definition.outputs.filter(parameter => parameter.id !== 'confirmed')] };
}

export function confirmationPageInterface(project: Project, pageId = defaultConfirmationPageId): UiPageInterface {
  const definition = project.ui.pageInterfaces?.[pageId];
  if (pageId === defaultConfirmationPageId) return systemConfirmationInterface(definition);
  if (!definition) return { version: 1, inputs: [confirmationMessageParameter()], outputs: [] };
  if (definition.version !== 1 || definition.inputs.some(parameter => parameter.id === 'message')) return definition;
  return { ...definition, inputs: [confirmationMessageParameter(), ...definition.inputs] };
}

export function confirmationPageProblem(project: Project, pageId: string, system = false): string | undefined {
  if (!isConfirmationPage(project, pageId)) return '请选择系统确认对话框或打开方式为「叠加弹窗」的自定义页面。';
  const definition = confirmationPageInterface(project, pageId);
  if (definition.version !== 1) return '确认框页面接口版本不受支持，请先明确恢复接口。';
  const message = definition.inputs.find(parameter => parameter.id === 'message');
  if (message?.dataType !== 'string') return '确认框的页面输入 message（提示文字）必须是文字。';
  const confirmed = definition.outputs.find(parameter => parameter.id === 'confirmed');
  if (confirmed && confirmed.dataType !== 'boolean') return '确认框的页面结果 confirmed（是否确认）必须是开关。';
  if (system) {
    const missing = definition.inputs.find(parameter => parameter.id !== 'message' && parameter.required && parameter.defaultValue === undefined);
    if (missing) return `缺少页面输入「${missing.name}」。系统打开需要接口默认值，或将该输入设为可选。`;
  }
}

export function confirmationInputPinId(parameterId: string): string { return parameterId === 'message' ? 'message' : 'arg_' + parameterId; }
