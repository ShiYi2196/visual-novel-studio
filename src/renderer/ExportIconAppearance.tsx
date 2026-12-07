import { useRef, useState } from 'react';
import { SharedColorInput } from './SharedColorPicker';
import type { ExportSettings } from '../core/export-settings';
import { Field } from './components';
import { GameIconPreview } from './GameIconPreview';
import { NumberInput } from './NumberInput';
import { NumericEditContext } from './NumericEditContext';

const fields = [
  { key: 'iconScale', label: '图标缩放', min: undefined, max: undefined, hint: '可输入任意正百分比，例如 800%。使用旧版范围（10%～200%）以外的数值后，保存的工程需用新版编辑器打开。' },
  { key: 'iconX', label: '图标水平位置', min: -100, max: 100, hint: '0 为居中，正值向右。' },
  { key: 'iconY', label: '图标垂直位置', min: -100, max: 100, hint: '0 为居中，正值向下。' },
] as const;
type IconField = typeof fields[number];
type AppearancePatch = Partial<Pick<ExportSettings['windows'], IconField['key'] | 'iconBackgroundMode' | 'iconBackground'>>;
type IconEdit = { field: IconField; before: number; percent: number };

function toPercent(fraction: number) {
  const percent = fraction * 100, rounded = Number(percent.toPrecision(15));
  return Number.isFinite(rounded) ? rounded : percent;
}

export function ExportIconAppearance({ settings, source, onChange }: {
  settings: ExportSettings; source?: string; onChange: (label: string, patch: AppearancePatch, separate?: boolean) => void;
}) {
  const { platform } = settings, appearance = settings[platform];
  const [preview, setPreview] = useState<IconEdit>();
  // Pointer-up and clamped blur can finish in the same event as the final input.
  const pending = useRef<IconEdit>(undefined);
  const edit = (field: IconField, percent: number) => {
    if (field.key === 'iconScale' && !(percent / 100 > 0)) return;
    const next = { field, before: appearance[field.key], percent };
    pending.current = next; setPreview(next);
  };
  const finish = (cancel = false) => {
    const last = pending.current;
    if (!last) return;
    pending.current = undefined; setPreview(undefined);
    const value = last.percent / 100;
    if (!cancel && appearance[last.field.key] === last.before && value !== last.before) onChange(last.field.label, { [last.field.key]: value }, true);
  };
  const current = preview && appearance[preview.field.key] === preview.before ? preview : undefined;
  const previewSettings = current ? { ...settings, [platform]: { ...appearance, [current.field.key]: current.percent / 100 } } : settings;

  return <>
    <fieldset className="icon-appearance-fields"><legend>{platform === 'windows' ? 'Windows' : 'Android'} 图标调整</legend>
      <NumericEditContext.Provider value={{ begin() {}, finish }}>
        <div className="field-row">{fields.map(field => <Field key={field.key} label={field.label + ' %'} hint={field.hint}>
          <NumberInput undoWithProject min={field.min} max={field.max} dragMin={field.key === 'iconScale' ? .01 : undefined} aria-valuemin={field.min ?? 0} aria-valuemax={field.max}
            value={current?.field.key === field.key ? current.percent : toPercent(appearance[field.key])}
            onChange={event => edit(field, event.target.valueAsNumber)}
            onKeyDown={event => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') event.currentTarget.blur(); }} />
        </Field>)}</div>
      </NumericEditContext.Provider>
      <div className="field-row">
        <Field label="图标背景"><select value={appearance.iconBackgroundMode} onChange={event => onChange('图标背景', { iconBackgroundMode: event.target.value as 'transparent' | 'solid' })}><option value="transparent">透明</option><option value="solid">纯色</option></select></Field>
        {appearance.iconBackgroundMode === 'solid' && <Field label="图标背景颜色"><SharedColorInput label="图标背景颜色" hexLabel="图标背景颜色" value={appearance.iconBackground} allowAlpha={false} onChange={color => onChange('图标背景颜色', { iconBackground: color }, true)} /></Field>}
        <button type="button" className="small-button" onClick={() => onChange('重置图标位置和大小', { iconScale: 1, iconX: 0, iconY: 0 })}>重置大小与位置</button>
      </div>
      {platform === 'android' && <p className="muted">虚线表示图案安全区域。超出后可能被桌面裁切；透明背景的最终显示由手机桌面决定。</p>}
    </fieldset>
    <GameIconPreview source={source} settings={previewSettings} />
  </>;
}
