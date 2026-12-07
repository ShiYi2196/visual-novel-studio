import { useContext, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { ChevronDown } from 'lucide-react';
import { uiControlOptionMatches, uiControlOptionsKey, type UiControlOption } from '../core/ui-control-options';
import { uiChoicePopupRect } from '../core/ui-choice-popup';
import { uiSkinAsset, uiStateColor, uiTextColor } from '../core/ui';
import type { Project, UiButtonState, UiComponent, UiTheme, VariableValue } from '../core/model';
import { UiSkinImage } from './UiAppearance';
import { UiPreviewFocusContext, withUiProgrammaticFocus } from './UiPreviewFocusContext';
import type { AssetUrl } from './StageEditor';
import './ui-control-choice-preview.css';

interface Props {
  project: Project; component: UiComponent; assetUrl: AssetUrl; scale: number; state: UiButtonState;
  label: string; value: VariableValue; choices: UiControlOption[]; disabled: boolean;
  selectable: (value: VariableValue) => boolean;
  onChange: (value: VariableValue, selection: { optionsKey: string; optionIndex: number }) => void;
}

export function UiChoiceFace({ theme, component, assetUrl, scale, state, caption }: Pick<Props, 'component' | 'assetUrl' | 'scale' | 'state'> & { theme: UiTheme; caption: string }) {
  const skinned = !!uiSkinAsset(component.skin, state);
  return <span className="ui-choice-face" style={{ color: uiTextColor(component, theme, state), paddingInline: 24 * scale }}>
    <span className="ui-component-own-surface" style={skinned ? undefined : { background: uiStateColor(component, state, theme.accent), border: `${scale}px solid currentColor`, borderRadius: 4 * scale }}>
      <UiSkinImage skin={component.skin} state={state} assetUrl={assetUrl} scale={scale} />
    </span>
    <span className="ui-preference-caption">{caption}</span>
    <span className="ui-runtime-choice-arrow" aria-hidden>{component.selector?.arrowId
      ? <UiSkinImage skin={{ idle: component.selector.arrowId }} state="idle" assetUrl={assetUrl} scale={scale} />
      : <ChevronDown width="100%" height="100%" />}</span>
  </span>;
}

export function UiControlChoicePreview({ project, component, assetUrl, scale, state, label, value, choices, disabled, selectable, onChange }: Props) {
  const id = useId(), trigger = useRef<HTMLButtonElement>(null), popup = useRef<HTMLDivElement>(null);
  const focus = useContext(UiPreviewFocusContext);
  const [open, setOpen] = useState(false), [active, setActive] = useState(-1), [pressed, setPressed] = useState(-1);
  const [pointerState, setPointerState] = useState<'idle' | 'hover' | 'pressed'>('idle');
  const [popupStyle, setPopupStyle] = useState<CSSProperties>();
  const optionsKey = uiControlOptionsKey(choices);
  const selected = choices.findIndex(option => uiControlOptionMatches(option.value, value));
  const caption = choices[selected]?.label ?? (choices.length ? String(value) || '当前值无匹配选项' : '暂无选项');
  const itemHeight = Math.max(5, component.selector?.itemHeight ?? 40) * scale;
  const padding = 4 * scale;
  const enabled = !disabled && choices.length > 0;
  const triggerState = !enabled ? 'disabled' : pointerState === 'idle' ? state : pointerState;
  const skin = component.selector?.itemSkin;
  const highlightSelection = !!skin?.idle && !skin.selected && skin.brightness?.selected === undefined;
  const close = (restore = true) => {
    popup.current?.hidePopover(); setOpen(false); setPressed(-1);
    if (restore && trigger.current?.isConnected && !trigger.current.disabled) withUiProgrammaticFocus(focus, () => trigger.current?.focus({ preventScroll: true }));
  };
  const activate = (index: number) => {
    const option = choices[index];
    if (!enabled || !option || !selectable(option.value)) return;
    close(); onChange(option.value, { optionsKey, optionIndex: index });
  };
  const move = (direction: number, from: number) => {
    for (let distance = 1; distance <= choices.length; distance++) {
      const index = (from + distance * direction + choices.length) % choices.length;
      if (selectable(choices[index].value)) { setActive(index); return; }
    }
  };
  const show = () => {
    if (!enabled || !trigger.current || trigger.current.closest('[inert],[hidden]')) return;
    setActive(selected >= 0 && selectable(choices[selected].value) ? selected : choices.findIndex(option => selectable(option.value)));
    popup.current?.showPopover(); setOpen(true);
  };
  useEffect(() => { if (!enabled && open) close(false); }, [enabled, open]);
  useEffect(() => { if (open) close(); }, [optionsKey]);
  useLayoutEffect(() => {
    if (!open || !trigger.current || !popup.current) return;
    const reposition = () => {
      const button = trigger.current;
      if (!button?.isConnected || button.closest('[inert],[hidden]')) { close(false); return; }
      const anchor = button.getBoundingClientRect(), computed = getComputedStyle(button);
      const rect = uiChoicePopupRect(anchor, itemHeight, choices.length, { width: innerWidth, height: innerHeight }, padding);
      setPopupStyle({ ...rect, fontFamily: computed.fontFamily, fontSize: Math.min(component.selector?.itemFontSize ? component.selector.itemFontSize * scale : parseFloat(computed.fontSize) || 14 * scale, itemHeight - 4 * scale), fontWeight: computed.fontWeight, padding, color: component.selector?.itemTextColor ?? uiTextColor(component, project.ui, 'idle'), background: component.style?.background ?? '#283133' });
    };
    reposition();
    const observer = new ResizeObserver(reposition); observer.observe(trigger.current);
    const ownership = new MutationObserver(() => {
      if (trigger.current?.closest('[inert],[hidden]')) close(false);
    });
    for (let parent = trigger.current.parentElement; parent; parent = parent.parentElement) ownership.observe(parent, { attributes: true, attributeFilter: ['inert', 'hidden'] });
    window.addEventListener('resize', reposition); window.addEventListener('scroll', reposition, true);
    return () => { observer.disconnect(); ownership.disconnect(); window.removeEventListener('resize', reposition); window.removeEventListener('scroll', reposition, true); };
  }, [open, scale, itemHeight, choices.length, component.style, component.selector?.itemFontSize, component.selector?.itemTextColor, project.ui]);
  useLayoutEffect(() => { if (open) withUiProgrammaticFocus(focus, () => popup.current?.focus({ preventScroll: true })); }, [open]);
  useLayoutEffect(() => {
    if (open) popup.current?.querySelector(`[data-option-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);
  return <span className="ui-runtime-choice">
    <button ref={trigger} type="button" data-ui-choice-trigger role="combobox" aria-label={label} aria-expanded={open} aria-controls={id} aria-haspopup="listbox" disabled={!enabled}
      style={{ background: 'transparent' }}
      onPointerEnter={event => { if (enabled && event.pointerType !== 'touch') setPointerState(event.buttons & 1 ? 'pressed' : 'hover'); }}
      onPointerDown={event => { if (enabled && event.button === 0) setPointerState('pressed'); }}
      onPointerUp={event => { if (event.button === 0) setPointerState(event.pointerType === 'touch' ? 'idle' : 'hover'); }}
      onPointerLeave={() => setPointerState('idle')} onPointerCancel={() => setPointerState('idle')}
      onClick={() => open ? close() : show()} onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' '].includes(event.key)) { event.preventDefault(); event.stopPropagation(); show(); }
      }}><UiChoiceFace theme={project.ui} component={component} assetUrl={assetUrl} scale={scale} state={triggerState} caption={caption} />
    </button>
    <div ref={popup} id={id} popover="auto" role="listbox" aria-label={label + '选项'} data-ui-choice-popup tabIndex={-1} aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined}
      className="ui-runtime-choice-popup" style={popupStyle} onToggle={event => { setOpen(event.currentTarget.matches(':popover-open')); }}
      onPointerDown={event => event.stopPropagation()} onPointerUp={() => setPressed(-1)} onClick={event => event.stopPropagation()}
      onContextMenu={event => { event.preventDefault(); event.stopPropagation(); close(); }} onKeyDown={event => {
        event.stopPropagation(); if (event.nativeEvent.isComposing) return;
        if (event.key === 'Escape') { event.preventDefault(); close(); }
        else if (event.key === 'Tab') close(false);
        else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); move(event.key === 'ArrowDown' ? 1 : -1, active < 0 ? (event.key === 'ArrowDown' ? -1 : 0) : active); }
        else if (event.key === 'Home' || event.key === 'End') { event.preventDefault(); move(event.key === 'Home' ? 1 : -1, event.key === 'Home' ? -1 : 0); }
        else if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); if (!event.repeat) activate(active); }
      }}>
      {component.selector?.popupBackgroundId && <span className="ui-runtime-choice-panel-image" aria-hidden><UiSkinImage skin={{ idle: component.selector.popupBackgroundId }} state="idle" assetUrl={assetUrl} scale={scale} /></span>}
      <div className="ui-runtime-choice-options">{choices.map((option, index) => {
        const optionDisabled = !selectable(option.value);
        const optionState: UiButtonState = optionDisabled ? 'disabled' : pressed === index ? 'pressed' : selected === index ? 'selected' : active === index ? 'hover' : 'idle';
        return <div key={index} id={`${id}-${index}`} role="option" aria-selected={selected === index} aria-disabled={optionDisabled || undefined} data-option-index={index}
          data-state={optionState} data-selection-highlight={selected === index && highlightSelection || undefined} className="ui-runtime-choice-option" title={option.label}
          style={{ height: itemHeight, padding: `0 ${8 * scale}px`, color: component.selector?.itemTextColor ?? uiTextColor(component, project.ui, optionState), background: uiSkinAsset(skin, optionState) ? 'transparent' : uiStateColor(component, optionState, project.ui.accent), outlineOffset: -2 * scale }}
          onPointerEnter={() => { if (!optionDisabled) setActive(index); }} onPointerDown={event => { if (event.button === 0 && !optionDisabled) setPressed(index); }} onClick={() => activate(index)}>
          <UiSkinImage skin={skin} state={optionState} assetUrl={assetUrl} scale={scale} /><span>{option.label}</span>
        </div>;
      })}</div>
    </div>
  </span>;
}
