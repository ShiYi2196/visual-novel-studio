import type { UiComponent } from './model';
import { builtinUiPages, type BuiltinUiPage } from './ui-page-catalog';
import { resolveUiComponentStates } from './ui-component-state';

export const uiSystemPresenterType = 'systemPresenter';

export function isUiSystemPageRole(value: unknown): value is BuiltinUiPage {
  return typeof value === 'string' && Object.hasOwn(builtinUiPages, value);
}

export function isUiSystemPresenterHost(component: UiComponent): boolean {
  return component.kind === 'panel' && !!component.objectRoot && !component.objectId && !component.repeat;
}

export function uiSystemPresenterBindings(component: UiComponent, includeDisabled = false): BuiltinUiPage[] {
  if (!isUiSystemPresenterHost(component) || component.page !== 'custom') return [];
  return (component.scriptBehaviors ?? []).flatMap(behavior => {
    const builtin = behavior.builtin, role = builtin?.fields.role;
    return builtin?.type === uiSystemPresenterType && builtin.version === 1 && Object.keys(builtin.fields).length === 1
      && (includeDisabled || behavior.enabled !== false) && isUiSystemPageRole(role) ? [role] : [];
  });
}

export function componentSystemRoles(components: readonly UiComponent[], declared = false): BuiltinUiPage[] {
  if (!components.some(component => component.scriptBehaviors?.some(behavior => behavior.builtin?.type === uiSystemPresenterType))) return [];
  const states = resolveUiComponentStates(components, { active: component => !component.repeat && (declared || component.active !== false && component.disabled !== true) });
  const counts = new Map<BuiltinUiPage, number>();
  for (const component of components) if (states.get(component.id)?.active) {
    for (const role of uiSystemPresenterBindings(component, declared)) counts.set(role, (counts.get(role) ?? 0) + 1);
  }
  return [...counts].filter(([, count]) => count === 1).map(([role]) => role);
}
