import type { ReactNode } from 'react';
import { RotateCcw } from 'lucide-react';
import type { Project, UiComponent, VariableValue } from '../core/model';
import { applyUiDesignProperty, readUiDesignProperty, resetUiDesignProperty } from '../core/ui-design-properties';
import { uiProperties, type UiProperty } from '../core/ui-properties';
import { Field } from './components';
import { NumberInput } from './NumberInput';
import { UiDesignColorField } from './UiDesignColorField';

export type UiComponentEdit = (change: (component: UiComponent) => void, options?: { separate?: boolean }) => void;

/** Typography and surfaces use the same authored values, parameter controls and per-field resets. */
export function uiDesignFieldEditors(project: Project, component: UiComponent, edit: UiComponentEdit) {
  const read = (property: UiProperty) => readUiDesignProperty(project, component, property);
  const write = (property: UiProperty, value: VariableValue) => edit(c => { if (!c.propertyControls?.[property]) applyUiDesignProperty(project, c, property, value); });
  const reset = (property: UiProperty) => edit(c => { if (!c.propertyControls?.[property]) resetUiDesignProperty(c, property, project); }, { separate: true });
  const field = (property: UiProperty, label: string, children: ReactNode) => {
    const value = read(property);
    if (!value.applies) return null;
    return <div className="ui-design-property" data-ui-design-field={property} key={property}>
      <div className="ui-design-property-control"><Field label={label} uiProperty={property}>{children}</Field>
        {value.canReset && !component.propertyControls?.[property] && <button type="button" className="ui-design-reset" aria-label={`恢复${label}`} title={`恢复${label}`} onClick={() => reset(property)}><RotateCcw size={12} aria-hidden="true" /></button>}
      </div><small className="ui-design-source" data-ui-design-source={property}>{value.source}</small>
    </div>;
  };
  const number = (property: UiProperty, label = uiProperties[property].name, factor = 1) => {
    const info = uiProperties[property];
    return field(property, label, <NumberInput aria-label={label} min={info.min === undefined ? undefined : info.min * factor} max={info.max === undefined ? undefined : info.max * factor} step={info.integer || factor === 100 ? 1 : .5}
      value={Number((Number(read(property).value) * factor).toFixed(2))} onChange={event => write(property, info.integer ? Math.round(Number(event.target.value) / factor) : Number(event.target.value) / factor)} />);
  };
  const color = (property: UiProperty, label: string, extraSource?: string) => {
    const value = read(property);
    return value.applies ? <UiDesignColorField key={property} property={property} label={label} value={String(value.value)} source={extraSource ?? value.source}
      canReset={value.canReset} onReset={() => reset(property)} onChange={value => write(property, value)} /> : null;
  };
  return { read, write, field, number, color };
}
