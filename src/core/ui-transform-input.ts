import type { Project, UiComponent, UiTransform, UiTransformInput, UiValueStack } from './model';
import { transformInputSchema, uiTransformInputOwner } from './ui-confirmation-schema';
import { uiLayoutValues } from './ui-layout';
import { uiPageInterface, uiPageInterfaceKnown } from './ui-page-interface';
import { uiRepeatRow, uiRepeatSource } from './ui-repeat';
import { evaluateUiValueStack, uiValueSourceDesignContext, uiValueStackProblem, type UiValueSourceContext } from './ui-value-source';
import { isUiTransform } from './ui-transform-value';
import { uiValueSourceAtoms } from './ui-value-stack-schema';
import { cloneData } from './project-mutation';

export function uiTransformInputStack(binding?: UiTransformInput): UiValueStack {
  if (!binding) return { version: 1, type: 'uiTransform', base: { kind: 'design' } };
  if (binding.stack) return cloneData(binding.stack);
  return { version: 1, type: 'uiTransform', base: { kind: 'pageInput', pageId: binding.pageId, parameterId: binding.parameterId } };
}

export function uiTransformDesignValue(_project: Project, component: UiComponent): UiTransform {
  const { anchorX, anchorY, pivotX, pivotY, scaleX, scaleY, rotation } = uiLayoutValues(component);
  return { x: component.x, y: component.y, width: component.width, height: component.height, anchorX, anchorY, pivotX, pivotY, scaleX, scaleY, rotation, opacity: component.style?.opacity ?? 1 };
}

export function uiTransformInputProblem(project: Project, pageId: string, binding: UiTransformInput, component?: UiComponent, peers?: readonly UiComponent[]): string | undefined {
  if (component && !uiTransformInputOwner(component)) return '位置与大小的整卡来源只属于对象根。';
  if (!binding || typeof binding !== 'object') return '请选择本页的变换输入，或设置整卡来源。';
  const usesStack = Object.hasOwn(binding, 'stack');
  if (usesStack && (Object.hasOwn(binding, 'pageId') || Object.hasOwn(binding, 'parameterId'))) return '不能同时保存页面输入直连和整卡来源堆栈。';
  const parsed = transformInputSchema.options[usesStack ? 1 : 0].safeParse(binding);
  if (!parsed.success) return (usesStack ? '整卡来源无效：' : '整卡的页面输入标识无效：') + parsed.error.issues[0].message;
  if (binding.stack) return uiValueStackProblem(project, binding.stack, { pageId, designType: 'uiTransform', rowList: component && (peers ? uiRepeatRow(peers, component)?.repeat?.source : uiRepeatSource(project, component)) });
  if (binding.pageId !== pageId) return '界面变换只能关联本页的页面输入，请重新选择来源。';
  const definition = uiPageInterface(project, pageId);
  if (!uiPageInterfaceKnown(definition) || definition?.inputs.find(parameter => parameter.id === binding.parameterId)?.dataType !== 'uiTransform') {
    return '关联的页面输入已不存在、接口版本不支持，或不是「界面变换」类型，请重新选择来源。';
  }
}

export function readUiTransformInput(project: Project, pageId: string, component: UiComponent, context?: UiValueSourceContext): UiTransform {
  const binding = component.transformInput;
  if (!binding) return {};
  const problem = uiTransformInputProblem(project, pageId, binding, component);
  if (problem) throw new Error(problem);
  const stack = binding.stack ?? uiTransformInputStack(binding);
  const design = uiValueSourceAtoms(stack.base).some(atom => atom.kind === 'design') ? uiTransformDesignValue(project, component) : undefined;
  const source = context ? { ...context, design } : uiValueSourceDesignContext(project, { pageId, component, design });
  const value = evaluateUiValueStack(project, stack, source);
  if (!isUiTransform(value)) throw new Error('位置与大小的整卡来源未得到有效的界面变换。');
  return value;
}
