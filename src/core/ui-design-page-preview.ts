import type { Project, UiComponent, VariableValue } from './model';
import { uiControllerPageInputs, uiControllerPageInputValue } from './ui-controller-page-ports';
import { applyUiPropertySnapshot, uiPropertyDefault, type UiProperty } from './ui-properties';
import { uiPropertyControlDesignSnapshot, uiPropertyControlSnapshot, type UiPropertyControlSnapshot } from './ui-property-control-snapshot';
import { cloneData } from './project-mutation';
import { isUiStageDisplayActive, withUiStageDisplayActive } from './ui-stage-display';
import { resolveUiControllerPage } from './ui-controller-routes';
import { uiPropertyControlInitial, uiPropertyControlProblem } from './ui-property-control';
import { uiValueSourceDesignContext, type UiValueSourceContext } from './ui-value-source';

export function resolveUiDesignControllerPage(project: Project, components: readonly UiComponent[], pageId?: string) {
  return resolveUiControllerPage(project, components, pageId, { active: component => {
    const control = component.propertyControls?.active;
    if (!control || uiPropertyControlProblem(project, component, 'active', control)) return;
    const initial = uiPropertyControlInitial(project, control);
    return typeof initial === 'boolean' ? initial : undefined;
  } });
}

export function uiDesignPageSnapshot(project: Project, component: UiComponent, sampleInputs: Readonly<Record<string, VariableValue>> = {}, content?: UiValueSourceContext['content']): UiPropertyControlSnapshot {
  const inputs = uiControllerPageInputs(component);
  const values: UiPropertyControlSnapshot['values'] = {};
  let preview = component;
  if (inputs && Object.keys(inputs).length) {
    const copy = cloneData(component);
    preview = isUiStageDisplayActive(component) ? withUiStageDisplayActive(copy) : copy;
    for (const [name, binding] of Object.entries(inputs)) {
      if (!binding) continue;
      const property = name as keyof typeof inputs;
      const supplied = sampleInputs[binding.parameterId] ?? binding.initial;
      if (typeof supplied !== 'string' && typeof supplied !== 'number' && typeof supplied !== 'boolean') continue;
      const fallback = uiPropertyDefault(project, component, property as UiProperty);
      const value = uiControllerPageInputValue(project, property, supplied, fallback);
      values[property as UiProperty] = value;
      applyUiPropertySnapshot(preview, property as UiProperty, value);
    }
  }
  const context = uiValueSourceDesignContext(project, { component, content });
  if (context.page) context.page.inputs = { ...context.page.inputs, ...sampleInputs };
  const snapshot = content || Object.keys(sampleInputs).length ? uiPropertyControlSnapshot(project, preview, undefined, undefined, context) : uiPropertyControlDesignSnapshot(project, preview);
  return { component: snapshot.component, values: { ...values, ...snapshot.values } };
}
