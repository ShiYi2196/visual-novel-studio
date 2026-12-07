import type { UiComponent } from './model';
import { componentName, uiPageNames } from './ui-names';
import { uiContentBindings } from './ui-component-catalog';
import { uiActionHostProblem } from './ui-availability';
import { uiSystemPresenterType } from './ui-system-presenters';

export interface UiComponentPageProblem {
  path: 'page' | 'binding' | 'action';
  message: string;
}
interface UiComponentPageContext {
  kind: string; page: string; parameterId?: string; preference?: string; objectId?: string; action?: string; binding?: string; repeat?: { source: string };
}

export function uiComponentPageProblems(component: UiComponentPageContext, _roles?: ReadonlySet<UiComponent['page']>): UiComponentPageProblem[] {
  const problems: UiComponentPageProblem[] = [];
  const actionProblem = uiActionHostProblem(component.action, component.page);
  if (actionProblem) problems.push({ path: 'action', message: actionProblem });
  if (component.binding && (component.kind !== 'text' || !Object.hasOwn(uiContentBindings, component.binding))) problems.push({ path: 'binding', message: '内容来源必须绑定到文字组件，并选择有效的内容类型。' });
  return problems;
}

/** Validate every copied root and child before producing anything the editor can insert. */
export function prepareUiComponentsForPaste(components: readonly UiComponent[], page: UiComponent['page'], _peers?: readonly UiComponent[]): UiComponent[] {
  for (const component of components) {
    if (page !== 'custom' && component.scriptBehaviors?.some(mount => mount.builtin?.type === uiSystemPresenterType)) throw new Error('系统呈现组件只能粘贴到自定义页面。');
    const actionSlots = [...component.controller?.routes ?? [], ...component.controller?.openSlots ?? []];
    const problem = uiComponentPageProblems({ ...component, page })[0]?.message
      ?? actionSlots.flatMap(slot => slot.kind === 'action' ? [uiActionHostProblem(slot.action, page)] : []).find(Boolean);
    if (problem) throw new Error(`“${componentName(component)}”不能粘贴到“${uiPageNames[page]}”页：${problem}`);
  }
  return components.map(component => ({ ...component, page, editor: { ...component.editor, hidden: false, locked: false } }));
}
