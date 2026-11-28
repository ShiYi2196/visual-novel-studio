import { useState } from 'react';
import { NumberInput } from './NumberInput';
import { uiTransformFieldNames, uiTransformFields, type UiTransform, type UiTransformField } from '../core/ui-transform-value';
import './ui-confirmation-inputs.css';

const zeroToOne = new Set<UiTransformField>(['anchorX', 'anchorY', 'pivotX', 'pivotY', 'opacity']);
const nonnegative = new Set<UiTransformField>(['width', 'height', ...zeroToOne]);
const initial: Record<UiTransformField, number> = {
  x: 0, y: 0, width: 1, height: 1, anchorX: .5, anchorY: .5, pivotX: .5, pivotY: .5, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1,
};

export function UiTransformInput({ value, onChange, label = '界面变换', summaryLabel, disabled = false, fallback, defaultOpen = false }: {
  value?: UiTransform;
  onChange: (value: UiTransform | undefined) => void;
  label?: string;
  summaryLabel?: string;
  disabled?: boolean;
  fallback?: UiTransform;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const count = uiTransformFields.filter(field => value?.[field] !== undefined).length;
  const setField = (field: UiTransformField, next?: number) => {
    const updated = { ...value };
    if (next === undefined) delete updated[field]; else updated[field] = next;
    onChange(Object.keys(updated).length || fallback && Object.keys(fallback).length ? updated : undefined);
  };
  return <details className="ui-transform-input" data-ui-transform-input open={open} onToggle={event => {
    if (event.target === event.currentTarget) setOpen(event.currentTarget.open);
  }}>
    <summary aria-label={label}><span>{summaryLabel ?? label}</span><small>{count ? `覆盖 ${count} 项` : value ? '沿用设计' : fallback ? '接口默认' : '未填写'}</small></summary>
    {open && <div className="ui-transform-input-body">
      <p className="muted">只勾选要覆盖的项目；其余沿用对象设计。位置和大小使用父级比例，旋转用角度，锚点、轴心和不透明度使用 0～1。</p>
      <div className="ui-transform-input-fields">
        {uiTransformFields.map(field => {
          const name = uiTransformFieldNames[field], current = value?.[field];
          return <div className="ui-transform-input-row" data-ui-transform-field={field} key={field}>
            <label><input type="checkbox" aria-label={`覆盖${name}`} disabled={disabled} checked={current !== undefined}
              onChange={event => setField(field, event.target.checked ? fallback?.[field] ?? initial[field] : undefined)} /><span>{name}</span></label>
            {current !== undefined && <NumberInput aria-label={name} disabled={disabled} min={nonnegative.has(field) ? 0 : undefined} max={zeroToOne.has(field) ? 1 : undefined}
              step={field === 'rotation' ? 1 : .01} value={current} onChange={event => {
                if (Number.isFinite(event.target.valueAsNumber)) setField(field, event.target.valueAsNumber);
              }} />}
          </div>;
        })}
      </div>
      {value !== undefined && <button type="button" className="text-button" disabled={disabled} onClick={() => onChange(undefined)}>{fallback ? '使用接口默认值' : '清除变换覆盖'}</button>}
    </div>}
  </details>;
}
