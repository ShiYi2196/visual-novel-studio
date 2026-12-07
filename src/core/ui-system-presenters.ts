import type { Project, UiComponent } from './model';
import type { BuiltinUiPage } from './ui-page-catalog';
import { resolveUiComponentStates } from './ui-component-state';
import { uiAncestors } from './ui-hierarchy';

import { componentSystemRoles, isUiSystemPageRole, isUiSystemPresenterHost, uiSystemPresenterBindings, uiSystemPresenterType } from './ui-system-role-declarations';
export { componentSystemRoles, isUiSystemPageRole, isUiSystemPresenterHost, uiSystemPresenterBindings, uiSystemPresenterType } from './ui-system-role-declarations';
export { uiSystemPageRoles } from './ui-page-catalog';

export function hasUiPresenterWiring(component: UiComponent, peers: readonly UiComponent[]): boolean {
  return !!component.controller && component.page === 'custom' && isUiSystemPresenterHost(component)
    && (uiSystemPresenterBindings(component, true).length > 0 || uiAncestors(peers, component.id).some(owner => uiSystemPresenterBindings(owner, true).length > 0));
}

export function pageSystemRoles(project: Project, pageId: string): BuiltinUiPage[] {
  const builtin = pageId.startsWith('ui:') ? pageId.slice(3) : undefined;
  if (isUiSystemPageRole(builtin)) return [builtin];
  const components = project.ui.customPages.find(page => page.id === pageId)?.components ?? [];
  return componentSystemRoles(components);
}

export function pageSupportsSystemRole(project: Project, pageId: string, role: BuiltinUiPage): boolean {
  if (!isUiSystemPageRole(role)) return false;
  return pageId === `ui:${role}` ? !project.ui.disabledPages?.includes(role) : !pageId.startsWith('ui:') && pageSystemRoles(project, pageId).includes(role);
}

export function systemPageTarget(project: Project, role: BuiltinUiPage): string {
  if (project.ui.disabledPages?.includes(role)) return `ui:${role}`;
  const assigned = project.ui.systemPageDefaults?.[role];
  return assigned && pageSupportsSystemRole(project, assigned, role) ? assigned : `ui:${role}`;
}

export function uiSystemPresenterMountProblem(component: UiComponent, components: readonly UiComponent[], requireActive = true): string | undefined {
  if (component.page !== 'custom' || !isUiSystemPresenterHost(component)) return '系统呈现只能挂在自定义页面的独立对象上，不能挂在重复行上。';
  if (components.filter(item => item.id === component.id).length > 1) return '系统呈现对象编号重复，请先修复重复对象。';
  const lineage = [component, ...uiAncestors(components, component.id)];
  if (lineage.some(item => item.repeat)) return '系统呈现不能放在按数据重复的列表行内。';
  if (!resolveUiComponentStates(components, { active: () => true }).get(component.id)?.active) return '系统呈现对象层级无效，请先修复所属对象或父级。';
  if (requireActive && lineage.some(item => item.active === false || item.disabled)) return '系统呈现对象或其祖先已停用；启用对象后才会参与系统页面。';
}

export function uiPageHasSystemRole(project: Project, page: UiComponent['page'], pageId: string | undefined, role: UiComponent['page']) {
  if (page === role) return true;
  if (role === 'custom' || page !== 'custom' || !pageId) return false;
  const components = project.ui.customPages.find(item => item.id === pageId)?.components;
  return !!components && componentSystemRoles(components, true).includes(role);
}
