import type { UiTextFormat } from '../core/ui-text-format';
import { formatUiText } from '../core/ui-text-format';
import { NumberInput } from './NumberInput';
import { UiCompositionTextInput } from './UiCompositionTextInput';

export function UiTextFormatFields({ value, onChange, type, sample, alwaysOn = false, disabled }: {
  value?: UiTextFormat; onChange: (value?: UiTextFormat) => void; type?: string; sample: unknown; alwaysOn?: boolean; disabled?: boolean;
}) {
  const format = value ?? { version: 1 }, active = alwaysOn || !!value || type === 'number' || type === 'boolean';
  const edit = (patch: Partial<UiTextFormat>) => onChange({ ...format, ...patch, version: 1 });
  return <fieldset className="ui-property-control-create" data-ui-text-format disabled={disabled}><legend>显示格式</legend>
    {type === 'string' && !alwaysOn && <label><input type="checkbox" checked={!!value} onChange={event => onChange(event.target.checked ? { version: 1 } : undefined)} />设置显示格式</label>}
    {active && <>
      {type === 'number' && <>
        <label className="ui-property-control-form-row">数字形式<select aria-label="文字数字形式" value={format.number ?? 'decimal'} onChange={event => edit({ number: event.target.value as 'decimal' | 'percent' })}><option value="decimal">数字</option><option value="percent">百分比（0.42 → 42%）</option></select></label>
        <label className="ui-property-control-form-row">小数位<NumberInput aria-label="文字小数位" min={0} max={12} step={1} value={format.decimals ?? 2} onChange={event => edit({ decimals: Number(event.target.value) })} /></label>
        <label><input type="checkbox" checked={format.trimZeros ?? true} onChange={event => edit({ trimZeros: event.target.checked })} />去掉小数末尾的零</label>
        <label className="ui-property-control-form-row"><span><input type="checkbox" checked={format.zeroText !== undefined} onChange={event => edit({ zeroText: event.target.checked ? '' : undefined })} />零值改为文字</span>{format.zeroText !== undefined && <UiCompositionTextInput label="零值显示文字" maxLength={200} value={format.zeroText} disabled={disabled} onChange={zeroText => edit({ zeroText })} />}</label>
      </>}
      {type === 'boolean' && <>
        <label className="ui-property-control-form-row">开启时<UiCompositionTextInput label="开启显示文字" maxLength={200} value={format.trueText ?? '开启'} disabled={disabled} onChange={trueText => edit({ trueText })} /></label>
        <label className="ui-property-control-form-row">关闭时<UiCompositionTextInput label="关闭显示文字" maxLength={200} value={format.falseText ?? '关闭'} disabled={disabled} onChange={falseText => edit({ falseText })} /></label>
      </>}
      <label className="ui-property-control-form-row">前缀<UiCompositionTextInput label="显示文字前缀" maxLength={200} value={format.prefix ?? ''} disabled={disabled} onChange={prefix => edit({ prefix })} /></label>
      <label className="ui-property-control-form-row">后缀／单位<UiCompositionTextInput label="显示文字后缀" maxLength={200} value={format.suffix ?? ''} disabled={disabled} onChange={suffix => edit({ suffix })} /></label>
      <label className="ui-property-control-form-row"><span><input type="checkbox" checked={format.emptyText !== undefined} onChange={event => edit({ emptyText: event.target.checked ? '' : undefined })} />空值改为文字</span>{format.emptyText !== undefined && <UiCompositionTextInput label="空值显示文字" maxLength={200} value={format.emptyText} disabled={disabled} onChange={emptyText => edit({ emptyText })} />}</label>
      <p className="ui-field-help" data-ui-text-format-preview>显示示例：{formatUiText(sample, format) || '（空）'}</p>
      <p className="ui-field-help">只改变显示，不会改写来源。零值替代文字和空值文字不添加前后缀。</p>
    </>}
  </fieldset>;
}
