import { declaredUiComponents, type BlueprintValue, type Diagnostic, type Project, type UiComponent, type UiDialogMotion, type UiPageParameter, type UiTransformInput, type UiValueStack } from './model';
import { builtinUiPageId } from './ui-page-catalog';
import { uiPageInterface, uiPageInterfaceKnown, uiPageInputValues, validUiPageParameterValue } from './ui-page-interface';
import { availableSystemConfirmationFields, confirmationPageInterface, confirmationPageProblem, dataDialogActions, dataDialogPageProblem, defaultConfirmationPageId, dialogRoleActionId, systemConfirmationFields, systemConfirmationKeys, systemConfirmationNames, systemConfirmationRouteInterface, usesDataConfirmationRoute, type SystemConfirmationField, type SystemConfirmationKey, type SystemConfirmationRoute } from './ui-confirmation';
import { uiPage } from './ui-pages';
import { uiValueStackProblem } from './ui-value-source-validation';
import { evaluateUiValueStack, type UiValueSourceContext } from './ui-value-source';
import type { UiValueType } from './ui-value-stack-schema';

function missingReference(project: Project, type: UiValueType, value: unknown): boolean {
  if (typeof value !== 'string' || !value) return false;
  return type === 'asset' ? !project.assets.some(asset => asset.id === value)
    : type === 'scene' ? !project.scenes.some(scene => scene.id === value)
    : type === 'character' ? !project.characters.some(character => character.id === value)
    : type === 'component' || type === 'object' ? !declaredUiComponents(project).some(component => component.id === value && (type !== 'object' || component.objectRoot))
    : type === 'variable' ? !project.variables.some(variable => variable.id === value)
    : type === 'ui' ? !uiPage(project, value) && !uiPage(project, builtinUiPageId(value) ?? value) : false;
}

export function confirmationCallProblem(project: Project, pageId: string, inputs: Record<string, BlueprintValue> = {}, system = false): string | undefined {
  const pageProblem = confirmationPageProblem(project, pageId, system);
  if (pageProblem) return pageProblem;
  let values: Record<string, BlueprintValue>;
  try { values = uiPageInputValues(project, pageId, system ? { message: '', ...inputs } : inputs, system, true); }
  catch (error) { return error instanceof Error ? error.message : String(error); }
  for (const parameter of confirmationPageInterface(project, pageId).inputs) {
    const value = values[parameter.id];
    if (missingReference(project, parameter.dataType, value)) return `页面输入「${parameter.name}」引用的资源已不存在（${value}），请重新选择。`;
  }
}

export function systemConfirmationSourceProblem(project: Project, key: SystemConfirmationKey, stack: UiValueStack, expected: UiPageParameter['dataType']): string | undefined {
  if (stack.type !== expected) return '来源类型与声明类型不同。';
  return uiValueStackProblem(project, stack, { systemFields: availableSystemConfirmationFields(key) });
}

export function systemConfirmationRouteProblem(project: Project, key: SystemConfirmationKey, route?: SystemConfirmationRoute): string | undefined {
  const pageId = route?.pageId || defaultConfirmationPageId;
  if (!usesDataConfirmationRoute(project, pageId, route)) return confirmationCallProblem(project, pageId, {}, true);
  const pageProblem = dataDialogPageProblem(project, pageId);
  if (pageProblem) return pageProblem;
  const accepted = route?.acceptActionId || dialogRoleActionId(project, pageId, 'accept');
  const action = dataDialogActions(project, pageId).find(option => option.id === accepted);
  if (!action || accepted === dialogRoleActionId(project, pageId, 'cancel')) return '请指定有效的放行选项；取消结果不能执行系统操作。';
  if (route?.when) {
    const issue = systemConfirmationSourceProblem(project, key, route.when, 'boolean');
    if (issue) return '询问条件：' + issue;
  }
  const definition = systemConfirmationRouteInterface(project, pageId, route);
  for (const [id, stack] of Object.entries(route?.inputs ?? {})) {
    const parameter = definition.inputs.find(parameter => parameter.id === id);
    if (!parameter) return `页面输入定义已不存在：${id}。请移除原实参。`;
    const issue = systemConfirmationSourceProblem(project, key, stack, parameter.dataType);
    if (issue) return `页面输入「${parameter.name}」：${issue}`;
  }
  for (const parameter of definition.inputs) {
    if (Object.hasOwn(route?.inputs ?? {}, parameter.id) || parameter.id === 'message' && parameter.dataType === 'string') continue;
    if (parameter.required && parameter.defaultValue === undefined) return `缺少页面输入「${parameter.name}」。请映射系统实参或设置接口默认值。`;
    if (missingReference(project, parameter.dataType, parameter.defaultValue)) return `页面输入「${parameter.name}」的默认资源不存在。`;
  }
}

export type SystemConfirmationContext = Partial<Record<SystemConfirmationField, string | number | boolean>>;
export type PreparedSystemConfirmation = { kind: 'native' | 'proceed' } | { kind: 'blocked'; problem: string } | { kind: 'prompt'; pageId: string; message: string; inputs: Record<string, BlueprintValue>; acceptActionId: string; data: boolean };

export function prepareSystemConfirmation(project: Project, key: SystemConfirmationKey, message: string, context: Readonly<SystemConfirmationContext> = {}, values: Pick<UiValueSourceContext, 'variables' | 'preferences' | 'characterVolumes'> = {}): PreparedSystemConfirmation {
  const route = project.ui.confirmation?.routes?.[key];
  if (!route) return { kind: 'native' };
  if (route.enabled === false) return { kind: 'proceed' };
  const pageId = route.pageId || defaultConfirmationPageId, data = usesDataConfirmationRoute(project, pageId, route);
  const problem = systemConfirmationRouteProblem(project, key, route);
  if (problem) return { kind: 'blocked', problem };
  const prompt = route.message?.trim() ? route.message : message;
  const fields: SystemConfirmationContext = { operation: key, message };
  for (const field of availableSystemConfirmationFields(key)) {
    if (field === 'operation' || field === 'message' || context[field] === undefined) continue;
    const value = context[field];
    if (!validUiPageParameterValue(systemConfirmationFields[field].type, value) || typeof value === 'object') return { kind: 'blocked', problem: `系统上下文「${systemConfirmationFields[field].name}」类型不匹配。` };
    fields[field] = value;
  }
  try {
    if (route.when) {
      const ask = evaluateUiValueStack(project, route.when, { ...values, system: fields });
      if (typeof ask !== 'boolean') throw new Error('询问条件未能得到开关值。');
      if (!ask) return { kind: 'proceed' };
    }
    const definition = systemConfirmationRouteInterface(project, pageId, route), supplied: Record<string, BlueprintValue> = {};
    if (definition.inputs.some(parameter => parameter.id === 'message' && parameter.dataType === 'string')) supplied.message = prompt;
    for (const parameter of definition.inputs) {
      const stack = route.inputs?.[parameter.id];
      if (!stack) continue;
      const value = evaluateUiValueStack(project, stack, { ...values, system: fields });
      if (!validUiPageParameterValue(parameter.dataType, value) || missingReference(project, parameter.dataType, value)) throw new Error(`页面输入「${parameter.name}」未能得到有效值。`);
      supplied[parameter.id] = value;
    }
    return { kind: 'prompt', pageId, message: prompt, inputs: uiPageInputValues(project, pageId, supplied, true, data ? 'data' : true), acceptActionId: route.acceptActionId || dialogRoleActionId(project, pageId, 'accept'), data };
  } catch (error) { return { kind: 'blocked', problem: error instanceof Error ? error.message : String(error) }; }
}

export function systemConfirmationProblems(project: Project): Diagnostic[] {
  const issues: Diagnostic[] = [];
  const check = (problem: string | undefined, label: string, severity: Diagnostic['severity'] = 'error') => {
    if (problem) issues.push({ severity, code: 'ui.confirmation.system-route', message: `${label}：${problem}`, ui: { page: 'messageBox' },
      help: '检查「作品设置 → 全局界面 → 玩家与菜单默认设置」中的系统确认项，或为目标页面输入设置默认值。' });
  };
  check(confirmationCallProblem(project, defaultConfirmationPageId, {}, true), '系统默认确认框');
  for (const key of systemConfirmationKeys) {
    const route = project.ui.confirmation?.routes?.[key];
    if (!route || (!route.pageId || route.pageId === defaultConfirmationPageId) && !usesDataConfirmationRoute(project, defaultConfirmationPageId, route)) continue;
    const enabled = route.enabled !== false;
    check(systemConfirmationRouteProblem(project, key, route), `系统确认「${systemConfirmationNames[key]}」${enabled ? '' : '（已关闭）'}`, enabled ? 'error' : 'warning');
  }
  return issues;
}

export function uiTransformInputProblem(project: Project, pageId: string, binding: UiTransformInput): string | undefined {
  if (binding.pageId !== pageId) return '界面变换只能关联本页的页面输入，请重新选择来源。';
  const definition = uiPageInterface(project, pageId);
  if (!uiPageInterfaceKnown(definition) || definition?.inputs.find(parameter => parameter.id === binding.parameterId)?.dataType !== 'uiTransform') {
    return '关联的页面输入已不存在、接口版本不支持，或不是「界面变换」类型，请重新选择来源。';
  }
}

export function dialogMotionWindowProblem(motion: UiDialogMotion | undefined, components: readonly UiComponent[]): string | undefined {
  if (motion?.windowId && !components.some(component => component.id === motion.windowId && component.objectRoot)) return '进出场动效的弹窗窗口已不存在或不是本页的对象根，请重新选择。';
}
