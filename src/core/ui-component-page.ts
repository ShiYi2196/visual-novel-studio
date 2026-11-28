import type { UiComponent } from './model';
import { bindingNames, componentName, uiPageNames } from './ui-names';
import { uiComponentCatalog, uiContentBindings } from './ui-component-catalog';
import { uiActionHostProblem } from './ui-availability';

export interface UiComponentPageProblem {
  path: 'page' | 'binding' | 'action';
  message: string;
}
interface UiComponentPageContext {
  kind: string; page: string; parameterId?: string; preference?: string; objectId?: string; action?: string; binding?: string; repeat?: { source: string };
}

/** Only page-dependent rules belong here; an unfinished graph or source remains a valid editor draft. */
export function uiComponentPageProblems(component: UiComponentPageContext): UiComponentPageProblem[] {
  const definition = Object.hasOwn(uiComponentCatalog, component.kind) ? uiComponentCatalog[component.kind as UiComponent['kind']] : undefined;
  const problems: UiComponentPageProblem[] = [], requiredPage = definition?.requiredPage;
  if (requiredPage && component.page !== requiredPage) problems.push({ path: 'page', message: `该组件只能放在“${uiPageNames[requiredPage]}”页。` });
  if (component.repeat?.source === 'choices' && component.page !== 'choice') problems.push({ path: 'page', message: '读取当前剧情选项的重复列表只能放在“选项”页。' });
  if (component.repeat?.source === 'saveSlots' && component.page !== 'save') problems.push({ path: 'page', message: '存读档槽位重复列表只能放在“存读档”页。' });
  if (component.repeat?.source === 'galleryEntries' && component.page !== 'gallery') problems.push({ path: 'page', message: '画廊条目重复列表只能放在“画廊”页。' });
  if (definition?.parameterOutsideSettings && !component.parameterId && (!component.objectId || component.preference) && !['preferences', 'voiceSettings'].includes(component.page)) {
    problems.push({ path: 'page', message: '玩家设置控件应放在设置或角色音量页；其他页面可使用绑定作品参数的控件。' });
  }
  const actionProblem = uiActionHostProblem(component.action, component.page);
  if (actionProblem) problems.push({ path: 'action', message: actionProblem });
  if (component.binding) {
    const customBinding = component.kind === 'text' && component.page === 'custom' && ['minigameTitle', 'minigamePrompt', 'minigameStatus'].includes(component.binding);
    const binding: { name: string; page?: UiComponent['page'] } | undefined = Object.hasOwn(uiContentBindings, component.binding) ? uiContentBindings[component.binding as keyof typeof uiContentBindings] : undefined;
    const requiredBindingPage = binding?.page;
    const standardBinding = component.kind === 'text' && requiredBindingPage && component.page === requiredBindingPage;
    if (!customBinding && !standardBinding && !(component.kind === 'text' && component.binding === 'tooltip')) {
      const hint = requiredBindingPage ? `“${bindingNames[component.binding as keyof typeof uiContentBindings]}”需要“${uiPageNames[requiredBindingPage]}”页的内容。` : '';
      problems.push({ path: 'binding', message: `文字绑定必须匹配所属页面。${hint}` });
    }
  }
  return problems;
}

/** Validate every copied root and child before producing anything the editor can insert. */
export function prepareUiComponentsForPaste(components: readonly UiComponent[], page: UiComponent['page']): UiComponent[] {
  for (const component of components) {
    if (component.page === page) continue;
    const actionSlots = [...component.controller?.routes ?? [], ...component.controller?.openSlots ?? []];
    const problem = uiComponentPageProblems({ ...component, page })[0]?.message
      ?? actionSlots.flatMap(slot => slot.kind === 'action' ? [uiActionHostProblem(slot.action, page)] : []).find(Boolean);
    if (problem) throw new Error(`“${componentName(component)}”不能粘贴到“${uiPageNames[page]}”页：${problem}`);
  }
  return components.map(component => ({ ...component, page, editor: { ...component.editor, hidden: false, locked: false } }));
}
