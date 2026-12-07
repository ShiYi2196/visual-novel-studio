import type { Project, UiTransformInput } from './model';
import { transformInputSchema, uiTransformInputOwner } from './ui-confirmation-schema';
import { assertUnlocked, editTarget, templatePage } from './ui-component-templates';
import { creatorWorkflowProjectFormat, requireProjectFormat, uiConfirmationProjectFormat } from './project-format';
import { uiLayoutProblem } from './ui-layout';
import { readUiTransformInput, uiTransformInputProblem } from './ui-transform-input';
import { isUiTransform } from './ui-transform-value';
import { UiValueSourceUnavailableError } from './ui-value-source';
import { sameProjectValue } from './project-history';

export { readUiTransformInput, uiTransformDesignValue, uiTransformInputProblem, uiTransformInputStack } from './ui-transform-input';

function storedBinding(binding: UiTransformInput): UiTransformInput | undefined {
  const normalized = transformInputSchema.parse(binding), stack = normalized.stack;
  if (!stack || stack.modifiers?.length) return normalized;
  if (stack.base.kind === 'design' || stack.base.kind === 'literal' && isUiTransform(stack.base.value) && !Object.keys(stack.base.value).length) return;
  if (stack.base.kind === 'pageInput') return { pageId: stack.base.pageId, parameterId: stack.base.parameterId };
  return normalized;
}

export function setUiTransformInput(project: Project, pageId: string, componentId: string, binding?: UiTransformInput): void {
  const page = templatePage(project, pageId), component = page?.components.find(item => item.id === componentId);
  if (!page || !component || !uiTransformInputOwner(component)) throw new Error('请在当前页面选择要关联位置与大小的对象根。');
  assertUnlocked(page, component);
  if (binding) {
    const problem = uiLayoutProblem(component) || uiTransformInputProblem(project, pageId, binding, component, page.components);
    if (problem) throw new Error(problem);
    if (binding.stack) {
      const { base } = binding.stack;
      for (const branch of base.kind === 'select' ? [base.whenTrue, base.whenFalse] : [base]) {
        try { readUiTransformInput(project, pageId, { ...component, transformInput: { stack: { ...binding.stack, base: branch } } }); }
        catch (error) { if (!(error instanceof UiValueSourceUnavailableError)) throw error; }
      }
    }
  }
  const next = binding && storedBinding(binding);
  if (sameProjectValue(next, component.transformInput)) return;
  const editable = editTarget(project, page, component);
  if (next) { editable.transformInput = next; requireProjectFormat(project, next.stack ? creatorWorkflowProjectFormat : uiConfirmationProjectFormat); }
  else delete editable.transformInput;
}
