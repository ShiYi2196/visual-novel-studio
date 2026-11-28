import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { Eye, RotateCcw, Type } from 'lucide-react';
import type { Project, VariableValue } from '../core/model';
import { applyUiMultiEdit, readUiMultiSelection, type UiMultiEdit, type UiMultiEditScope, type UiMultiField, type UiMultiProperty } from '../core/ui-multi-edit';
import { isUiAuthorStateProperty } from '../core/ui-author-state';
import type { Commit } from './editor';
import type { AssetUrl } from './StageEditor';
import { UiAssetSelect } from './AssetPicker';
import { Field } from './components';
import { NumberInput } from './NumberInput';
import { NumericEditContext, type NumericEditControls } from './NumericEditContext';
import { historyShortcut } from './history-shortcut';
import { UiInspectorProvider } from './UiInspectorContext';
import { UiPropertyGroup } from './UiPropertyGroup';
import './ui-inspector.css';
import './ui-multi-inspector.css';

interface MenuRequest { field: UiMultiField; x: number; y: number; returnFocus: HTMLElement }
const labels: Record<UiMultiProperty, string> = { active: '启用', visible: '游戏中显示', opacity: '不透明度 %', font: '字体', fontSize: '字号', textColor: '文字颜色' };

function valueLabel(project: Project, property: UiMultiProperty, value: VariableValue): string {
  if (property === 'active') return value ? '启用' : '停用';
  if (property === 'visible') return value ? '显示' : '隐藏';
  if (property === 'font') return value ? project.assets.find(asset => asset.id === value && asset.kind === 'font')?.name ?? '字体素材已丢失' : '默认字体';
  if (property === 'opacity') return `${Number((Number(value) * 100).toFixed(4))}%`;
  return String(value) + (property === 'fontSize' ? ' px' : '');
}

/** Selection identity owns live gestures, so a late picker result cannot edit a new selection. */
export function UiMultiInspector(props: { project: Project; scope: UiMultiEditScope; selectedIds: readonly string[]; commit: Commit; numericEdit: NumericEditControls; assetUrl: AssetUrl; disabled?: boolean; onSelect?: (id: string) => void }) {
  const key = JSON.stringify([props.scope.projectId, props.scope.page, props.scope.ownerId, props.selectedIds]);
  return <MultiInspectorFields key={key} {...props} />;
}

function MultiInspectorFields({ project, scope, selectedIds, commit, numericEdit, assetUrl, disabled = false, onSelect }: Parameters<typeof UiMultiInspector>[0]) {
  const selection = useMemo(() => readUiMultiSelection(project, scope, selectedIds), [project, scope.projectId, scope.page, scope.ownerId, selectedIds]);
  const [notice, setNotice] = useState('');
  const [menu, setMenu] = useState<MenuRequest>();
  const menuRef = useRef(menu); menuRef.current = menu;
  const [openSources, setOpenSources] = useState<Partial<Record<UiMultiProperty, boolean>>>({});
  const detailNodes = useRef(new Map<UiMultiProperty, HTMLDetailsElement>());
  const live = useRef(true), latest = useRef({ disabled });
  latest.current = { disabled };
  useLayoutEffect(() => {
    live.current = true;
    // Removing a focused field need not dispatch blur. Finish before the next
    // selection mounts so its first edit starts a new undo step.
    return () => { live.current = false; numericEdit.finish(); };
  }, [numericEdit]);
  const editable = !disabled && !selection.problems.length;
  const change = (edit: UiMultiEdit) => {
    if (!live.current || latest.current.disabled) return;
    try {
      // Validate all targets inside the actual transaction. A blocked target
      // rejects the whole change; every preview is also the authored UI draft.
      commit(`修改共同${labels[edit.property]}`, draft => {
        if (!live.current || latest.current.disabled) return;
        applyUiMultiEdit(draft, scope, selectedIds, [edit]);
      }, { separate: edit.mode === 'reset' || edit.property === 'font' || isUiAuthorStateProperty(edit.property) });
      setNotice('');
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };
  const closeMenu = useCallback((restore = false) => {
    const focus = menuRef.current?.returnFocus;
    const fallback = focus?.closest<HTMLElement>('[data-ui-multi-field]');
    setMenu(undefined);
    if (restore) requestAnimationFrame(() => {
      if (!live.current) return;
      const target = focus?.isConnected && !focus.matches(':disabled') ? focus : fallback?.isConnected ? fallback : undefined;
      target?.focus({ preventScroll: true });
    });
  }, []);
  const openMenu = (event: MouseEvent<HTMLDivElement> | KeyboardEvent<HTMLDivElement>, field: UiMultiField) => {
    if (!(event.target instanceof HTMLElement) || !event.currentTarget.contains(event.target)
      || event.target.closest('[data-ui-multi-field]') !== event.currentTarget
      || event.target.closest('button,summary,.ui-multi-sources,.field-help')) return;
    event.preventDefault(); event.stopPropagation();
    const bounds = event.target.getBoundingClientRect();
    setMenu({ field, x: 'clientX' in event ? event.clientX : bounds.left, y: 'clientY' in event ? event.clientY : bounds.bottom,
      returnFocus: event.target.closest<HTMLElement>('input,select,[tabindex]') ?? event.currentTarget });
  };
  const showDetails = (property: UiMultiProperty) => {
    closeMenu(); const node = detailNodes.current.get(property);
    if (node) { node.open = true; node.scrollIntoView({ block: 'nearest' }); node.querySelector<HTMLElement>('summary')?.focus({ preventScroll: true }); }
  };
  const fieldEditor = (field: UiMultiField) => {
    const { property, mixed, value } = field;
    const blocked = !editable || !!field.problems.length;
    return <div key={property} className="ui-multi-field" data-ui-multi-field={property} data-mixed={mixed || undefined} tabIndex={-1}
      onContextMenu={event => openMenu(event, field)} onKeyDown={event => { if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') openMenu(event, field); }}>
      <fieldset className="ui-multi-field-input" disabled={blocked}>
        <div className="ui-multi-field-row">
          {isUiAuthorStateProperty(property) ? <Field label={labels[property]}><input ref={input => { if (input) input.indeterminate = mixed; }} type="checkbox" aria-label={`共同${labels[property]}`} aria-checked={mixed ? 'mixed' : value === true}
            checked={value === true} onChange={event => change({ property, mode: 'set', value: event.currentTarget.checked })} /></Field>
            : property === 'font' ? <Field label="字体"><UiAssetSelect project={project} assetUrl={assetUrl} kind="font" label="共同字体" allowEmpty={false}
            value={typeof value === 'string' ? value : undefined} empty={mixed ? '多个值' : '沿用页面字体'}
            onChange={value => { if (value) change({ property, mode: 'set', value }); }} /></Field>
            : property === 'textColor' ? <Field label="文字颜色"><MultiColorInput value={typeof value === 'string' ? value : undefined}
              mixed={mixed} placeholder={mixed ? '多个值' : '#RRGGBB 或 #RRGGBBAA'} disabled={blocked}
              onChange={value => change({ property, mode: 'set', value })} /></Field>
              : <Field label={labels[property]} hint={property === 'opacity' ? '每个选中对象各设此值；父子同时选中时，显示效果仍按原有规则叠加。' : '修改保存的字号；实际显示仍遵守控件原有的高度与最小字号规则。'}>
                <NumberInput undoWithProject data-ui-history="true" aria-label={`共同${labels[property]}`} min={property === 'opacity' ? 0 : 1}
                  max={property === 'opacity' ? 100 : undefined} step={1} disabled={blocked}
                  value={typeof value === 'number' ? Number((value * (property === 'opacity' ? 100 : 1)).toFixed(8)) : ''}
                  placeholder={mixed ? '多个值' : ''}
                  onChange={event => change({ property, mode: 'set', value: property === 'opacity' ? Number(event.target.value) / 100 : Math.round(Number(event.target.value)) })} />
              </Field>}
          <button type="button" className="ui-design-reset" disabled={blocked || !field.canReset}
            title={`恢复各自${property === 'opacity' ? '不透明度默认值（100%）' : isUiAuthorStateProperty(property) ? labels[property] + '默认值（开启）' : '页面默认' + labels[property]}；只清除此设计字段，保留其他属性与参数关联。`}
            aria-label={`恢复共同${labels[property]}设计默认值`} onClick={() => change({ property, mode: 'reset' })}><RotateCcw size={13} aria-hidden="true" /></button>
        </div>
      </fieldset>
      <details className="ui-multi-sources" ref={node => { if (node) detailNodes.current.set(property, node); else detailNodes.current.delete(property); }}
        onToggle={event => { const open = event.currentTarget.open; setOpenSources(previous => previous[property] === open ? previous : { ...previous, [property]: open }); }}>
        <summary aria-label={`查看共同${labels[property]}来源`}>{field.mixedSources ? '来源不同' : field.targets[0]?.source} · 查看各对象</summary>
        {openSources[property] && field.targets.map(target => <div key={target.id} className="ui-multi-source-row" data-ui-multi-source={target.id}>
          <div><strong>{target.name}</strong><span>{valueLabel(project, property, target.value)}</span></div>
          <small>{target.source}</small>{target.problem && <p>{target.problem}</p>}
          {target.problem && onSelect && <button type="button" className="text-button" disabled={disabled} onClick={() => onSelect(target.id)}>单独查看此控件</button>}
        </div>)}
      </details>
      {!!field.problems.length && <p className="ui-multi-restriction" role="note">{field.problems.length} 个控件限制了此项批量修改。展开来源查看原因。</p>}
    </div>;
  };
  const opacity = selection.fields.find(field => field.property === 'opacity'), text = selection.fields.filter(field => field.property !== 'opacity');
  return <NumericEditContext.Provider value={numericEdit}><aside className="inspector ui-inspector-shell ui-multi-inspector-shell" aria-label="共同属性编辑">
    <div className="inspector-scroll"><UiInspectorProvider taskKey={JSON.stringify([scope.projectId, scope.page, scope.ownerId, 'multi'])}>
      <div className="ui-inspector ui-multi-inspector" data-ui-multi-count={selection.ids.length}>
        <header className="ui-multi-header"><strong>共同属性</strong><span>已选 {selection.ids.length} 个控件</span></header>
        <p className="ui-inspector-source">修改即时显示，Ctrl+Z 撤销。</p>
        {!!selection.inheritedCount && <p className="ui-multi-inherited">含 {selection.inheritedCount} 个继承控件；改动会在当前方案建立整控件副本。</p>}
        {selection.problems.map((problem, index) => <p key={index} className="ui-multi-restriction" role="alert">{problem.message}</p>)}
        <section className="ui-inspector-region" data-ui-inspector-region="common" aria-label="通用属性">
          <h3 className="ui-inspector-region-title">通用属性 <span>作用于每个所选控件</span></h3>
          {selection.stateFields.length > 0 && <UiPropertyGroup id="multi-activity" title="启用与显示" defaultOpen>{selection.stateFields.map(fieldEditor)}</UiPropertyGroup>}
          {opacity && <UiPropertyGroup id="multi-visibility" title="显示" icon={<Eye size={15} />} defaultOpen>{fieldEditor(opacity)}</UiPropertyGroup>}
        </section>
        <section className="ui-inspector-region" data-ui-inspector-region="function" aria-label="共同文字功能">
          <h3 className="ui-inspector-region-title">共同功能 <span>文字</span></h3>
          {text.length ? <UiPropertyGroup id="multi-text" title="文字外观" icon={<Type size={15} />} defaultOpen>{text.map(fieldEditor)}</UiPropertyGroup>
            : <p className="ui-inspector-source">共同字体、字号和颜色适用于文字与显示文字的按钮。列表条目及其他控件请单独编辑。</p>}
          {selection.textProblems.map((problem, index) => {
            const id = problem.id;
            return <div key={id ?? index} className="ui-multi-restriction" role="note"><p>{problem.message}</p>{id && onSelect && <button type="button" className="text-button" disabled={disabled} onClick={() => onSelect(id)}>查看此对象的组件</button>}</div>;
          })}
        </section>
        {notice && <p className="ui-multi-restriction" role="alert">{notice}</p>}
        {menu && <MultiPropertyMenu request={menu} close={closeMenu} details={() => showDetails(menu.field.property)}
          canReset={editable && !menu.field.problems.length && menu.field.canReset}
          reset={() => { change({ property: menu.field.property, mode: 'reset' }); closeMenu(true); }} />}
      </div>
    </UiInspectorProvider></div>
  </aside></NumericEditContext.Provider>;
}

function MultiColorInput({ value, mixed, placeholder, disabled, onChange }: { value?: string; mixed: boolean; placeholder: string; disabled: boolean; onChange: (value: string) => void }) {
  const numericEdit = useContext(NumericEditContext);
  const [draft, setDraft] = useState(value ?? '');
  const published = useRef(value), before = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (published.current !== value) { setDraft(value ?? ''); before.current = value ?? ''; }
    published.current = value;
  }, [value]);
  const validColor = (text: string) => /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(text);
  const valid = validColor(draft), chosen = value && validColor(value) ? value : '#ffffff';
  const begin = () => { before.current ??= value ?? ''; numericEdit?.begin(); };
  const finish = (cancel = false) => {
    // A syntactically valid color can still be rejected by the batch (for
    // example, insufficient inherited override capacity). Show authored data.
    setDraft(cancel ? before.current ?? value ?? '' : value ?? '');
    published.current = value;
    before.current = undefined; numericEdit?.finish(cancel);
  };
  const publish = (text: string) => {
    setDraft(text);
    if (!validColor(text)) return;
    begin(); published.current = text.toLowerCase(); onChange(published.current);
  };
  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (historyShortcut(event.nativeEvent)) {
      const cancel = event.currentTarget.value !== (value ?? '') && !validColor(event.currentTarget.value);
      finish(cancel);
      if (cancel) { event.preventDefault(); event.stopPropagation(); }
      // Valid color values join UI history, including while this text field has focus.
    } else if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); finish(true);
    } else if (event.key === 'Enter') finish();
  };
  return <span className="ui-multi-color">
    <span className={`ui-multi-swatch${mixed ? ' is-mixed' : ''}`}><input type="color" aria-label="共同文字颜色色块" value={chosen.slice(0, 7)} disabled={disabled}
      onFocus={begin} onBlur={() => finish()} onClick={() => { finish(); begin(); }} onKeyDown={keyDown}
      onChange={event => publish(event.target.value + (chosen.length === 9 ? chosen.slice(7) : ''))} /></span>
    <input type="text" aria-label="共同文字颜色" data-ui-history="true" value={draft} spellCheck={false} maxLength={9} placeholder={placeholder} disabled={disabled} aria-invalid={!!draft && !valid}
      onFocus={begin} onChange={event => publish(event.target.value)} onBlur={() => finish()} onKeyDown={keyDown} />
  </span>;
}

function MultiPropertyMenu({ request, close, details, reset, canReset }: { request: MenuRequest; close: (restore?: boolean) => void; details: () => void; reset: () => void; canReset: boolean }) {
  const node = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = node.current; if (!element) return;
    const positions = new Map<Element, { left: number; top: number }>();
    for (let parent: HTMLElement | null = request.returnFocus; parent; parent = parent.parentElement) positions.set(parent, { left: parent.scrollLeft, top: parent.scrollTop });
    const bounds = element.getBoundingClientRect();
    element.style.left = Math.max(8, Math.min(request.x, innerWidth - bounds.width - 8)) + 'px';
    element.style.top = Math.max(8, Math.min(request.y, innerHeight - bounds.height - 8)) + 'px';
    element.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => { if (event.target instanceof Node && !element.contains(event.target)) close(); };
    const scroll = (event: Event) => { if (event.target instanceof Element) { const origin = positions.get(event.target); if (origin && (origin.left !== event.target.scrollLeft || origin.top !== event.target.scrollTop)) close(); } };
    const dismiss = () => close();
    document.addEventListener('pointerdown', outside, true); document.addEventListener('scroll', scroll, true); window.addEventListener('resize', dismiss); window.addEventListener('blur', dismiss);
    return () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('scroll', scroll, true); window.removeEventListener('resize', dismiss); window.removeEventListener('blur', dismiss); };
  }, [request, close]);
  return createPortal(<div ref={node} className="ui-property-control-menu ui-multi-menu" role="menu" aria-label="共同属性菜单" style={{ left: request.x, top: request.y }}
    onContextMenu={event => { event.preventDefault(); event.stopPropagation(); }} onKeyDown={event => {
      event.stopPropagation();
      if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); close(true); return; }
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault(); const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')], index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      buttons[event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length]?.focus();
    }}>
    <span className="ui-property-control-menu-title">共同{labels[request.field.property]}</span>
    <button type="button" role="menuitem" onClick={details}>查看各对象来源</button>
    <button type="button" role="menuitem" disabled={!canReset} onClick={reset}>恢复各自设计默认值</button>
    <small>恢复只清除此设计字段，可撤销。关联参数需单独调整。</small>
  </div>, document.body);
}
