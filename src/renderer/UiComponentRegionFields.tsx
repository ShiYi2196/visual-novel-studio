import type { Project, UiComponent } from '../core/model';
import { uiComponentHasRegion, uiComponentRegionDefaults, uiComponentRegionFields } from '../core/ui-component-region';
import { applyUiDesignProperty, readUiDesignProperty } from '../core/ui-design-properties';
import { Field } from './components';
import { NumberInput } from './NumberInput';
import type { UiComponentEdit } from './ui-design-field-editors';
import { useUiComponentRegionGuide } from './UiComponentRegionGuide';
import './ui-component-region.css';

export function UiComponentRegionFields({ project, component, edit }: { project: Project; component: UiComponent; edit: UiComponentEdit }) {
  const guide = useUiComponentRegionGuide();
  if (!uiComponentHasRegion(component)) return null;
  const mode = component.region?.mode ?? 'owner';
  const names = { x: '横向 %', y: '纵向 %', width: '宽 %', height: '高 %' };
  const axes = { x: 'X', y: 'Y', width: 'W', height: 'H' };
  return <div className="ui-component-region-fields" onPointerEnter={() => guide?.show(component.id)}
    onPointerLeave={event => { if (!event.currentTarget.contains(document.activeElement)) guide?.clear(component.id); }}
    onFocusCapture={() => guide?.show(component.id)}
    onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget)) guide?.clear(component.id); }}>
    <Field label="区域"><select aria-label="组件区域" value={mode} onChange={event => {
      const next = event.currentTarget.value === 'custom' ? 'custom' : 'owner';
      edit(target => { target.region = { ...uiComponentRegionDefaults, ...target.region, mode: next }; }, { separate: true });
    }}><option value="owner">跟随对象</option><option value="custom">自定义区域</option></select></Field>
    {mode === 'custom' && <div className="ui-component-region-grid">{Object.entries(uiComponentRegionFields).map(([key, field]) => {
      const property = key as keyof typeof uiComponentRegionFields;
      const label = names[field];
      return <Field key={property} label={axes[field]} numeric={{ unit: '%' }} uiProperty={property}><NumberInput aria-label={`区域${label}`} min={field === 'width' || field === 'height' ? 0 : undefined} step={1}
        value={Number((Number(readUiDesignProperty(project, component, property).value) * 100).toFixed(2))}
        onChange={event => edit(target => { if (!target.propertyControls?.[property]) applyUiDesignProperty(project, target, property, Number(event.target.value) / 100); })} /></Field>;
    })}</div>}
  </div>;
}
