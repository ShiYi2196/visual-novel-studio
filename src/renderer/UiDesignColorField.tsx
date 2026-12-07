import { useId, useRef } from 'react';
import { RotateCcw } from 'lucide-react';
import type { UiProperty } from '../core/ui-properties';
import { normalizePickerColor, readPickerColor } from '../core/color-picker';
import { SharedColorInput } from './SharedColorPicker';
import { previewUiDesignColor } from './UiDesignColorPreview';
import { useUiPropertyControlField } from './UiPropertyControl';
import './ui-common-appearance.css';

export function UiDesignColorField({ label, value, onChange, source, onReset, canReset = !!onReset, property, disabled = false, allowAlpha = true, revision }: {
  label: string; value: string; onChange: (value: string) => false | void;
  source?: string; onReset?: () => void; canReset?: boolean; property?: UiProperty; disabled?: boolean; allowAlpha?: boolean;
  revision?: string;
}) {
  const id = useId();
  const owner = useRef(Symbol());
  const control = useUiPropertyControlField(property, label, disabled);
  const previewKey = control.colorPreviewTarget;
  const normalized = normalizePickerColor(value);
  const alpha = normalized ? readPickerColor(normalized).alpha : 255;
  return <div className="ui-design-color-field" data-ui-design-field={property} data-ui-property={control.enabled ? property : undefined} data-ui-property-host={control.fieldId} data-ui-property-bound={control.bound || undefined} data-ui-property-stack-open={!!control.layer || undefined} onContextMenu={control.onContextMenu} onKeyDown={control.onFieldKeyDown}>
    <div className="ui-design-field-heading"><label htmlFor={control.bound ? undefined : id} tabIndex={control.labelTabIndex}>{label}</label>
      {!control.bound && onReset && canReset && <button type="button" className="ui-design-reset" title={`恢复${label}`} aria-label={`恢复${label}`} disabled={disabled} onClick={onReset}><RotateCcw size={12} aria-hidden="true" /></button>}
    </div>
    {control.bound ? control.replacement : <div className="ui-design-color-controls">
      <SharedColorInput id={id} label={label} value={value} allowAlpha={allowAlpha} disabled={control.disabled} revision={JSON.stringify([previewKey, property, source, canReset, revision])}
        onChange={onChange} onPreview={previewKey && property ? color => previewUiDesignColor(previewKey, owner.current, property, color) : undefined} />
      {allowAlpha && <button type="button" className="ui-design-transparent" aria-label={`${label}无填充`} title="设为透明" disabled={control.disabled || alpha === 0} onClick={() => onChange('#00000000')}>无</button>}
    </div>}
    {!control.bound && source && <small className="ui-design-source" data-ui-design-source={property}>{source}</small>}
    {control.layer}
  </div>;
}
