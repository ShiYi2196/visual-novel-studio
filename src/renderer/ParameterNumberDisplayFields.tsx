import type { NumberDisplay } from '../core/preferences';
import { Field } from './components';

export function ParameterNumberDisplayFields({ display, unit, onDisplayChange, onUnitChange }: {
  display?: NumberDisplay; unit?: string; onDisplayChange: (display: NumberDisplay) => void; onUnitChange: (unit: string) => void;
}) {
  return <>
    <Field label="显示方式" hint="例如 0.5 显示为 50%。切换显示方式会保留实际数值。">
      <select aria-label="数值显示方式" value={display ?? 'number'} onChange={event => onDisplayChange(event.target.value as NumberDisplay)}>
        <option value="number">数值</option>
        <option value="percent">百分比</option>
      </select>
    </Field>
    {display !== 'percent' && <Field label="单位" hint="显示在数值后面，例如秒、点、字/秒。">
      <input aria-label="数值单位" maxLength={12} value={unit ?? ''} onChange={event => onUnitChange(event.target.value)} />
    </Field>}
  </>;
}
