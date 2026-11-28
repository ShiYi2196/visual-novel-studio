import type { Condition, UiComponent } from './model';
import { componentName, uiInstalledComponentType } from './ui-names';
import { uiObjectParentId } from './ui-object-projection';

export function uiButtonSourceContext(components: readonly UiComponent[]) {
  const byId = new Map(components.map(component => [component.id, component]));
  return (button: UiComponent) => {
    const source = [button], seen = new Set([button.id]);
    for (let parentId = uiObjectParentId(button); parentId && !seen.has(parentId);) {
      const parent = byId.get(parentId);
      if (!parent || parent.page !== button.page) break;
      source.push(parent); seen.add(parent.id); parentId = uiObjectParentId(parent);
    }
    const owner = button.objectId && source[1]?.objectRoot ? source[1] : undefined;
    const name = owner ? componentName(owner) : button.name || button.text || uiInstalledComponentType(button);
    const conditions = (field: 'visibleWhen' | 'enabledWhen'): Condition | undefined => {
      const values = source.flatMap(component => component[field] ? [component[field]] : []);
      return values.length > 1 ? { kind: 'all', conditions: values } : values[0];
    };
    return { name, label: owner ? `${name} / ${button.name || uiInstalledComponentType(button)}` : button.name || button.text || button.id,
      disabled: source.some(component => component.disabled || component.active === false && !component.propertyControls?.active) || button.disabled, visibleWhen: conditions('visibleWhen'), enabledWhen: conditions('enabledWhen') };
  };
}
