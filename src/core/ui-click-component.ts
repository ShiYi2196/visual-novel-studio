import type { UiComponent } from './model';
import { uiProperties, type UiProperty } from './ui-properties';

const backgrounds = ['background', 'hoverBackground', 'pressedBackground', 'selectedBackground', 'disabledBackground'] as const;
const nonVisualStyle = new Set<string>(['opacity', 'playerOpacity', ...backgrounds]);

export function uiClickComponentHasOwnAppearance(component: UiComponent): boolean {
  if (component.kind !== 'button' || !component.objectId || !component.skin?.hideText) return true;
  if (component.binding || component.assetId || component.imageEffects || Object.entries(component.skin).some(([key, value]) => key !== 'hideText' && value !== undefined)) return true;
  const style = component.style;
  if (!style || backgrounds.some(key => !/^#[0-9a-f]{6}00$/i.test(style[key] ?? ''))) return true;
  if (Object.entries(style).some(([key, value]) => value !== undefined && !nonVisualStyle.has(key) && !(key === 'textColor' && value === '#f5f7f7') && !(key === 'borderWidth' && value === 0))) return true;
  return Object.keys(component.propertyControls ?? {}).some(key => {
    if (!Object.hasOwn(uiProperties, key)) return false;
    const [section, property] = uiProperties[key as UiProperty].path;
    return section === 'skin' || section === 'style' && property !== 'opacity' && property !== 'playerOpacity';
  });
}
