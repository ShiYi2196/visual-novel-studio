import type { Project, UiComponent, UiPageParameter, VariableValue } from './model';

export type UiControllerPageProperty = 'text' | 'value' | 'visible' | 'asset';
export type UiControllerPagePort = { pageId: string; parameterId: string };
export type UiControllerPageInput = UiControllerPagePort & { kind: 'pageInput'; property: UiControllerPageProperty };
export type UiControllerPageOutput = UiControllerPagePort & { kind: 'pageOutput' };
export type UiControllerPagePropertyName = Exclude<UiControllerPageProperty, 'asset'> | 'image' | 'video';
export type UiControllerPageInputBinding = UiControllerPagePort & { type: UiPageParameter['dataType']; initial: VariableValue };
export type UiControllerPageOutputBinding = UiControllerPagePort & { type: 'number' | 'boolean' | 'string'; initial: VariableValue; name: string };

type ProjectedComponent = UiComponent & {
  pageControllerInputs?: Partial<Record<UiControllerPagePropertyName, UiControllerPageInputBinding>>;
  pageControllerOutput?: UiControllerPageOutputBinding;
};

export function uiControllerPageInputs(component?: UiComponent) { return (component as ProjectedComponent | undefined)?.pageControllerInputs; }
export function uiControllerPageOutput(component?: UiComponent) { return (component as ProjectedComponent | undefined)?.pageControllerOutput; }

export function withUiControllerPageInput(component: UiComponent, property: UiControllerPagePropertyName, binding: UiControllerPageInputBinding): UiComponent {
  const projected: ProjectedComponent = { ...component, pageControllerInputs: { ...uiControllerPageInputs(component), [property]: binding } };
  return projected;
}

export function withUiControllerPageOutput(component: UiComponent, binding: UiControllerPageOutputBinding): UiComponent {
  const projected: ProjectedComponent = { ...component, pageControllerOutput: binding, nativeSlot: undefined };
  return projected;
}

export function uiControllerPageDisplayProperties(type: UiPageParameter['dataType']): readonly UiControllerPageProperty[] {
  switch (type) {
    case 'number': return ['text', 'value'];
    case 'boolean': return ['text', 'visible'];
    case 'string': return ['text'];
    case 'asset': return ['asset'];
    default: return [];
  }
}

export function uiControllerPageOutputType(type: UiPageParameter['dataType']): type is UiControllerPageOutputBinding['type'] {
  return type === 'string' || type === 'number' || type === 'boolean';
}

export function uiControllerPageInputValue(project: Project, property: UiControllerPagePropertyName, value: VariableValue, fallback: VariableValue): VariableValue {
  switch (property) {
    case 'text': return typeof value === 'boolean' ? value ? '是' : '否' : String(value);
    case 'visible': return typeof value === 'boolean' ? value : fallback;
    case 'value': return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : fallback;
    case 'image': case 'video': return value === '' || project.assets.some(asset => asset.id === value && asset.kind === property) ? value : fallback;
  }
}
