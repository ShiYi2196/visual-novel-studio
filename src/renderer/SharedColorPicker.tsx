import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { Pipette } from 'lucide-react';
import { createPortal } from 'react-dom';
import { clampColorNumber, normalizePickerColor, pickerHsvToRgb, pickerRgbToHsv, pickerSnapshotMatches, readPickerColor, writePickerColor, type Hsva, type Rgba } from '../core/color-picker';
import { WorkbenchDialog } from './WorkbenchDialog';
import './shared-color-picker.css';

type ColorCommit = (value: string) => false | void;
type PaletteProps = {
  label: string; original: string; allowAlpha?: boolean; conflict?: boolean; onCancel: () => void; onApply: ColorCommit;
  onPreview?: (color: string | undefined) => void; hexLabel?: string; children?: (color: string) => ReactNode;
};

function ColorSwatch({ color, className = '' }: { color: string; className?: string }) {
  return <span aria-hidden="true" className={`shared-color-chip ${className}`} style={{ '--swatch-color': color } as CSSProperties} />;
}

type PickerDraft = { hsv: Hsva; explicitAlpha: boolean };
const fromHex = (color: string, priorHue?: number): PickerDraft => ({ hsv: pickerRgbToHsv(readPickerColor(color), priorHue), explicitAlpha: color.length === 9 });
const toHex = (draft: PickerDraft) => writePickerColor(pickerHsvToRgb(draft.hsv), draft.explicitAlpha);

export function ColorPickerDialog({ label, original, allowAlpha = true, conflict, onCancel, onApply, onPreview, hexLabel = '十六进制', children }: PaletteProps) {
  const [draft, setDraft] = useState(() => fromHex(original));
  const [hexEdit, setHexEdit] = useState<string>();
  const [mode, setMode] = useState<'RGB' | 'HSV'>('RGB');
  const current = useRef(draft), frame = useRef<number | undefined>(undefined);
  const latest = useRef(onPreview); latest.current = onPreview;
  const activePreview = useRef<PaletteProps['onPreview']>(undefined);
  const pointer = useRef<{ id: number; start: PickerDraft; element: HTMLElement; bounds: DOMRect; plane: boolean } | undefined>(undefined);
  const color = toHex(draft), hsv = draft.hsv, rgb = pickerHsvToRgb(hsv);
  const validHex = hexEdit === undefined || normalizePickerColor(hexEdit, allowAlpha) !== undefined;
  const publish = (next: PickerDraft) => {
    setDraft(next);
    if (!conflict) {
      activePreview.current ??= latest.current;
      activePreview.current?.(toHex(next));
    }
  };
  const update = (next: PickerDraft, defer = false) => {
    current.current = next;
    if (defer) { frame.current ??= requestAnimationFrame(() => { frame.current = undefined; publish(current.current); }); }
    else {
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
      frame.current = undefined;
      publish(next);
    }
  };
  useLayoutEffect(() => {
    if (conflict) return;
    return () => {
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
      frame.current = undefined;
      activePreview.current?.(undefined);
      activePreview.current = undefined;
    };
  }, [conflict]);
  const pointerColor = (clientX: number, clientY: number, defer: boolean) => {
    const gesture = pointer.current; if (!gesture) return;
    const { bounds, plane } = gesture;
    const horizontal = clampColorNumber((clientX - bounds.left) / Math.max(1, bounds.width), 1);
    const vertical = clampColorNumber((clientY - bounds.top) / Math.max(1, bounds.height), 1);
    const changed = plane ? { saturation: horizontal, brightness: 1 - vertical } : { hue: horizontal * 360 };
    update({ ...current.current, hsv: { ...current.current.hsv, ...changed } }, defer);
  };
  const endPointer = (event: PointerEvent<HTMLElement>, cancelled = false) => {
    const gesture = pointer.current; if (!gesture || gesture.id !== event.pointerId) return;
    if (cancelled) update(gesture.start);
    else pointerColor(event.clientX, event.clientY, false);
    pointer.current = undefined;
    if (gesture.element.hasPointerCapture(gesture.id)) gesture.element.releasePointerCapture(gesture.id);
  };
  const pointerEvents = (plane: boolean) => ({
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (conflict || event.button !== 0 || pointer.current) return;
      event.preventDefault();
      const element = event.currentTarget;
      element.focus({ preventScroll: true });
      element.setPointerCapture(event.pointerId);
      pointer.current = { id: event.pointerId, start: current.current, bounds: element.getBoundingClientRect(), element, plane };
      setHexEdit(undefined);
      pointerColor(event.clientX, event.clientY, true);
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => { if (pointer.current?.id === event.pointerId) pointerColor(event.clientX, event.clientY, true); },
    onPointerUp: (event: PointerEvent<HTMLElement>) => endPointer(event),
    onPointerCancel: (event: PointerEvent<HTMLElement>) => endPointer(event, true),
    onLostPointerCapture: (event: PointerEvent<HTMLElement>) => endPointer(event, true),
  });
  const changeHsv = (key: keyof Hsva, value: number) => {
    setHexEdit(undefined);
    update({ ...draft, hsv: { ...hsv, [key]: value } });
  };
  const keyPlane = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? .1 : .01;
    const horizontal = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
    const vertical = event.key === 'ArrowDown' ? -step : event.key === 'ArrowUp' ? step : 0;
    if (conflict || !horizontal && !vertical) return;
    event.preventDefault(); event.stopPropagation(); setHexEdit(undefined);
    update({ ...draft, hsv: { ...hsv, saturation: clampColorNumber(hsv.saturation + horizontal, 1), brightness: clampColorNumber(hsv.brightness + vertical, 1) } });
  };
  const channel = (name: string, value: number, max: number, change: (value: number) => void) => <label key={name} className="shared-color-channel">{name}<input type="number" min={0} max={max} value={Math.round(value)} disabled={conflict} onChange={event => { const next = event.currentTarget.valueAsNumber; if (Number.isFinite(next)) change(clampColorNumber(next, max)); }} /></label>;
  const rgbChannel = (name: string, key: keyof Omit<Rgba, 'alpha'>) => channel(name, rgb[key], 255, value => {
    setHexEdit(undefined);
    update({ ...draft, hsv: pickerRgbToHsv({ ...rgb, [key]: value }, hsv.hue) });
  });
  const finish = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); event.stopPropagation();
    if (!conflict && validHex && onApply(toHex(current.current)) !== false) onCancel();
  };
  return <WorkbenchDialog label={label} onCancel={onCancel} isolateEscape>
    <form className="dialog shared-color-dialog" data-color-live-preview={!!onPreview || undefined} onSubmit={finish}>
      <h3><Pipette size={16} aria-hidden="true" />{label}</h3>
      <div className="shared-color-palette">
        <div className="shared-color-spectrum" role="group" tabIndex={conflict ? -1 : 0} aria-label="饱和度与明度" aria-description="左右键调整饱和度，上下键调整明度" onKeyDown={keyPlane}
          style={{ '--picker-hue': hsv.hue, '--picker-x': `${hsv.saturation * 100}%`, '--picker-y': `${(1 - hsv.brightness) * 100}%` } as CSSProperties} {...pointerEvents(true)}><span aria-hidden="true" /></div>
        <div className="shared-color-bars">
          <div className="shared-color-hue" {...pointerEvents(false)} aria-hidden="true" style={{ '--picker-x': `${hsv.hue / 360 * 100}%` } as CSSProperties}><span /></div>
          {allowAlpha && <div className="shared-color-alpha"><input type="range" aria-label="不透明度" min={0} max={255} value={Math.round(hsv.alpha)} disabled={conflict} onChange={event => changeHsv('alpha', event.currentTarget.valueAsNumber)} style={{ '--picker-solid': color.slice(0, 7) } as CSSProperties} /></div>}
        </div>
        <div className="shared-color-comparison"><span>原色<ColorSwatch color={original} className="shared-color-original" /></span><span>新色<ColorSwatch color={color} className="shared-color-current" /></span></div>
      </div>
      <div className="shared-color-controls">
        <label className="shared-color-hex">十六进制<input aria-label={hexLabel} data-dialog-initial={!children || undefined} type="text" spellCheck={false} autoComplete="off" maxLength={allowAlpha ? 9 : 7} value={hexEdit ?? color} disabled={conflict} aria-invalid={!validHex} onChange={event => {
          const text = event.currentTarget.value, normalized = normalizePickerColor(text, allowAlpha);
          setHexEdit(text);
          if (normalized) update(fromHex(normalized, current.current.hsv.hue));
        }} /></label>
        <div className="segmented shared-color-mode" role="group" aria-label="颜色通道">{(['RGB', 'HSV'] as const).map(item => <button key={item} type="button" className={mode === item ? 'active' : undefined} aria-pressed={mode === item} onClick={() => setMode(item)}>{item}</button>)}</div>
        <div className="shared-color-channels">
          {mode === 'RGB' ? [rgbChannel('红 R', 'red'), rgbChannel('绿 G', 'green'), rgbChannel('蓝 B', 'blue')] : [channel('色相 H', hsv.hue, 360, value => changeHsv('hue', value)), channel('饱和度 S', hsv.saturation * 100, 100, value => changeHsv('saturation', value / 100)), channel('明度 V', hsv.brightness * 100, 100, value => changeHsv('brightness', value / 100))]}
          {allowAlpha && channel('不透明度 %', hsv.alpha / 255 * 100, 100, value => changeHsv('alpha', Math.round(value / 100 * 255)))}
        </div>
      </div>
      {children?.(color)}
      {conflict && <p role="alert" className="shared-color-conflict">颜色来源已变化，请关闭后重新调色。</p>}
      <div className="dialog-actions"><button type="button" className="small-button" onClick={onCancel}>取消</button><button type="submit" className="small-button primary" disabled={!validHex || conflict}>完成</button></div>
    </form>
  </WorkbenchDialog>;
}

type SharedColorInputProps = {
  label: string; value: string; onChange: ColorCommit; disabled?: boolean; allowAlpha?: boolean; inlineHex?: boolean;
  revision?: string; id?: string; hexLabel?: string; placeholder?: string; mixed?: boolean; onPreview?: PaletteProps['onPreview'];
  swatchOnly?: boolean; triggerLabel?: string; rawInline?: boolean;
};

export function SharedColorInput({ label, value, onChange, disabled, allowAlpha = true, inlineHex = true, swatchOnly = false, rawInline = false, triggerLabel = label + '色块', revision, id, hexLabel = label + '颜色值', placeholder, mixed, onPreview }: SharedColorInputProps) {
  const unique = useId(), swatch = normalizePickerColor(allowAlpha ? value : value.slice(0, 7), allowAlpha) ?? '#000000';
  const [opened, setOpened] = useState<{ value: string; revision?: string; swatch: string; conflicted?: boolean }>();
  const [edit, setEdit] = useState<{ value: string; revision?: string; text: string; lastValid?: string }>();
  const activeEdit = edit && pickerSnapshotMatches(edit, { value, revision }) ? edit : undefined;
  const typed = activeEdit?.text;
  const text = typed ?? (mixed ? '' : rawInline ? value : swatch);
  const valid = typed === undefined || rawInline || normalizePickerColor(typed, allowAlpha) !== undefined;
  const preview = activeEdit?.lastValid;
  const conflict = !!opened && (opened.conflicted || !pickerSnapshotMatches(opened, { value, revision }));
  useLayoutEffect(() => {
    if (conflict && opened && !opened.conflicted) setOpened({ ...opened, conflicted: true });
    if (edit && !activeEdit) setEdit(undefined);
  }, [activeEdit, conflict, edit, opened]);
  const inlinePreview = useRef<PaletteProps['onPreview']>(undefined);
  const latestPreview = useRef(onPreview); latestPreview.current = onPreview;
  useLayoutEffect(() => {
    if (disabled || preview === undefined || opened) return;
    inlinePreview.current = latestPreview.current;
    inlinePreview.current?.(preview);
    return () => { inlinePreview.current?.(undefined); inlinePreview.current = undefined; };
  }, [disabled, opened, preview, revision]);
  const apply = (color: string) => (mixed || color !== normalizePickerColor(allowAlpha ? value : value.slice(0, 7), allowAlpha)) ? onChange(color) : undefined;
  const finish = () => {
    if (typed !== undefined && !disabled) {
      const next = normalizePickerColor(typed, allowAlpha);
      if (next) apply(next);
      else if (rawInline && typed !== value) onChange(typed);
    }
    setEdit(undefined);
  };
  useEffect(() => { if (disabled) { setOpened(undefined); setEdit(undefined); } }, [disabled]);
  return <span className="shared-color-input" data-color-mixed={mixed || undefined}>
    <button type="button" id={inlineHex ? undefined : id} aria-label={triggerLabel} title={`调节${label}`} aria-haspopup="dialog" disabled={disabled} className="shared-color-trigger" onClick={() => setOpened({ value, revision, swatch })}>
      <ColorSwatch color={swatch} />{!inlineHex && !swatchOnly && <code>{swatch}</code>}
    </button>
    {inlineHex && <input type="text" className="ui-design-hex" id={id ?? unique} aria-label={hexLabel} spellCheck={false} autoComplete="off" maxLength={allowAlpha ? 9 : 7} placeholder={placeholder} value={text} disabled={disabled} aria-invalid={!valid} data-ui-history="true" onChange={event => {
      const text = event.currentTarget.value;
      setEdit({ value, revision, text, lastValid: normalizePickerColor(text, allowAlpha) ?? activeEdit?.lastValid });
    }} onBlur={finish} onKeyDown={event => {
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape' && typed !== undefined) { event.preventDefault(); event.stopPropagation(); setEdit(undefined); }
      else if (event.key === 'Enter') { event.preventDefault(); finish(); }
    }} />}
    {opened && !disabled && createPortal(<ColorPickerDialog label={`${label}调色`} original={opened.swatch} allowAlpha={allowAlpha} conflict={conflict} onCancel={() => setOpened(undefined)} onApply={apply} onPreview={onPreview} />, document.body)}
  </span>;
}
