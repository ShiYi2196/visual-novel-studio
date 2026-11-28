import { declaredUiComponents, type BlueprintValue, type Diagnostic, type Project, type UiComponent, type UiDialogMotion, type UiTransformInput } from './model';
import { builtinUiPageId } from './ui-page-catalog';
import { uiPageInterface, uiPageInterfaceKnown, uiPageInputValues } from './ui-page-interface';
import { confirmationPageInterface, confirmationPageProblem, defaultConfirmationPageId, systemConfirmationKeys, systemConfirmationNames } from './ui-confirmation';
import { uiPage } from './ui-pages';

export function confirmationCallProblem(project: Project, pageId: string, inputs: Record<string, BlueprintValue> = {}, system = false): string | undefined {
  const pageProblem = confirmationPageProblem(project, pageId, system);
  if (pageProblem) return pageProblem;
  let values: Record<string, BlueprintValue>;
  try { values = uiPageInputValues(project, pageId, system ? { message: '', ...inputs } : inputs, system, true); }
  catch (error) { return error instanceof Error ? error.message : String(error); }
  for (const parameter of confirmationPageInterface(project, pageId).inputs) {
    const value = values[parameter.id];
    if (typeof value !== 'string' || !value) continue;
    const missing = parameter.dataType === 'asset' ? !project.assets.some(asset => asset.id === value)
      : parameter.dataType === 'scene' ? !project.scenes.some(scene => scene.id === value)
        : parameter.dataType === 'character' ? !project.characters.some(character => character.id === value)
          : parameter.dataType === 'component' ? !declaredUiComponents(project).some(component => component.id === value)
          : parameter.dataType === 'ui' ? !uiPage(project, value) && !uiPage(project, builtinUiPageId(value) ?? value) : false;
    if (missing) return `页面输入「${parameter.name}」引用的资源已不存在（${value}），请重新选择。`;
  }
}

export function systemConfirmationProblems(project: Project): Diagnostic[] {
  const issues: Diagnostic[] = [];
  const check = (pageId: string, label: string, severity: Diagnostic['severity'] = 'error') => {
    const problem = confirmationCallProblem(project, pageId, {}, true);
    if (problem) issues.push({ severity, code: 'ui.confirmation.system-route', message: `${label}：${problem}`, ui: { page: 'messageBox' },
      help: '检查「确认对话框 → 系统确认项与提示语」，或打开目标页面，为其他必填输入设置接口默认值。' });
  };
  check(defaultConfirmationPageId, '系统默认确认框');
  for (const key of systemConfirmationKeys) {
    const route = project.ui.confirmation?.routes?.[key];
    if (!route?.pageId || route.pageId === defaultConfirmationPageId) continue;
    const enabled = route.enabled !== false;
    check(route.pageId, `系统确认「${systemConfirmationNames[key]}」${enabled ? '' : '（已关闭）'}`, enabled ? 'error' : 'warning');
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
