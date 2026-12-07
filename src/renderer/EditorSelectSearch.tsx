import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { Check, ChevronRight, Search } from 'lucide-react';
import { editorSelectActiveRow, editorSelectPlacement, editorSelectRowHeight, editorSelectRows, editorSelectSearchThreshold, filterEditorSelectOptions, hasSearchableSelectChoices, indexEditorSelectOptions, moveEditorSelectOption } from './editor-select-options';
import { changeChoiceGroups, choiceGroupExpanded, type ChoiceGroupState } from './choice-group-state';
import { ChoiceGroupTools } from './ChoiceGroups';
import './editor-select-search.css';

// Game screens must keep their real input behavior. Existing bespoke pickers can opt out on their select or a surrounding container.
const excluded = '[data-native-select], [data-choice-search="off"], [data-ui-layout-plane], [data-preview-page], [data-ui-preview-control], [data-preview-component], .ui-canvas, .monaco-editor, .cm-editor, .react-flow__controls, [inert], [hidden], [aria-hidden="true"]';
const layer = 'dialog[open], [popover]:popover-open, [aria-modal="true"], [role="dialog"], [role="menu"], details[open], .modal-backdrop';
const optgroup = (option: HTMLOptionElement) => option.parentElement instanceof HTMLOptGroupElement ? option.parentElement : undefined;
const hidden = (node: HTMLElement) => node.hidden || node.style.display === 'none' || node.style.visibility === 'hidden' || (!!node.className && getComputedStyle(node).display === 'none');
const visible = (option: HTMLOptionElement, group = optgroup(option)) => !hidden(option) && (!group || !hidden(group));
const enabled = (option: HTMLOptionElement, group = optgroup(option)) => !option.disabled && !group?.disabled;
const usable = (source: HTMLSelectElement) => source.isConnected && !source.multiple && source.size <= 1 && !source.matches(':disabled') && !source.closest(excluded) && source.checkVisibility({ visibilityProperty: true });
const choiceThreshold = (source: HTMLSelectElement) => source.hasAttribute('data-parameter-reference-search') ? 1 : editorSelectSearchThreshold;

function readRows(source: HTMLSelectElement) {
  const groups = new Map(Array.from(source.querySelectorAll('optgroup')).map((group, index) => [group, JSON.stringify([index, group.label])]));
  return indexEditorSelectOptions(Array.from(source.options).flatMap((option, index) => {
    const group = optgroup(option);
    return visible(option, group) ? [{ option, index, label: option.label, originalLabel: option.label, value: option.value, group: group?.label ?? '', groupKey: group ? groups.get(group) : undefined, disabled: !enabled(option, group), description: option.dataset.optionDescription }] : [];
  }));
}
type Row = ReturnType<typeof readRows>[number];
interface Request { sequence: number; source: HTMLSelectElement; host: HTMLElement; query: string; end?: 'first' | 'last' }
interface Controller { panel: HTMLElement; key(event: KeyboardEvent): void }
type Close = (restore?: boolean) => void;
const groupMemory = new WeakMap<HTMLSelectElement, ChoiceGroupState>();

function fieldName(source: HTMLSelectElement) {
  const labelledBy = source.getAttribute('aria-labelledby')?.split(/\s+/).map(id => document.getElementById(id)?.textContent).filter(Boolean).join(' ');
  const label = source.labels?.[0];
  const directText = label && Array.from(label.childNodes).filter(node => node.nodeType === Node.TEXT_NODE || node instanceof HTMLElement && !node.contains(source) && node.matches('.field-label, span:not(.field-help)')).map(node => node.textContent?.trim()).filter(Boolean).join(' ');
  return labelledBy || source.getAttribute('aria-label') || directText || '选项';
}

function choiceLabelWhitespace(event: MouseEvent) {
  if (event.button !== 0 || event.detail === 0 || !(event.target instanceof Element)) return false;
  const label = event.target.closest('label'), control = label?.control;
  if (!label || !control?.matches('select, input[role="combobox"], button.ui-asset-thumbnail') || control.closest(excluded)) return false;
  // Preserve the controls themselves and other interactive descendants. A portal
  // is not a DOM descendant of this label, so its option clicks never reach here.
  const interactive = 'input, select, textarea, button, a[href], summary, [role="button"], [contenteditable]:not([contenteditable="false"])';
  if (event.target.closest(interactive)) return false;
  // Field labels can stretch across a whole flex/grid row. Keep native label
  // activation on actual text, but do not forward clicks in its empty area.
  const text = document.createTreeWalker(label, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node instanceof Element) return node.matches(interactive) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
      return node.textContent?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  const range = document.createRange();
  for (let node = text.nextNode(); node; node = text.nextNode()) {
    const value = node.textContent ?? '';
    range.setStart(node, value.length - value.trimStart().length);
    range.setEnd(node, value.trimEnd().length);
    if (Array.from(range.getClientRects()).some(rect => event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom)) return false;
  }
  return true;
}

/** Listen once per renderer. No element discovery, observers, or option indexing until the author opens a long select. */
export function EditorSelectSearch() {
  const [request, setRequest] = useState<Request>();
  const current = useRef<Request>(undefined), controller = useRef<Controller>(undefined), sequence = useRef(0);
  const close: Close = useCallback((restore = false) => {
    const active = current.current; if (!active) return;
    current.current = undefined;
    const panel = controller.current?.panel;
    if (panel?.matches(':popover-open')) panel.hidePopover();
    setRequest(undefined);
    if (restore && usable(active.source)) active.source.focus({ preventScroll: true });
  }, []);
  useLayoutEffect(() => {
    const open = (event: Event, source: HTMLSelectElement, query = '', end?: Request['end'], composing = false) => {
      if (event.defaultPrevented || source.options.length < choiceThreshold(source) || !usable(source)) return;
      if (current.current?.source !== source && !hasSearchableSelectChoices(source.options, option => {
        const group = optgroup(option); return enabled(option, group) && visible(option, group);
      }, choiceThreshold(source))) return;
      if (!composing) event.preventDefault();
      event.stopImmediatePropagation();
      if (current.current?.source === source) return;
      close(); source.focus({ preventScroll: true });
      if (!usable(source)) return;
      const next = { sequence: ++sequence.current, source, host: source.closest<HTMLElement>(layer) ?? document.body, query, end };
      current.current = next;
      // Mousedown and the first key have to hand focus to the real text input before the browser handles the next event (especially IME).
      flushSync(() => setRequest(next));
    };
    const pointer = (event: MouseEvent) => {
      if (event.button !== 0 || event.defaultPrevented) return;
      if (event.target instanceof HTMLSelectElement) {
        if (current.current && event.target !== current.current.source) close();
        open(event, event.target);
      } else if (current.current && event.target instanceof Node && !controller.current?.panel.contains(event.target)) close();
    };
    const click = (event: MouseEvent) => {
      // Outside pointerdown already dismissed the popup. Do not let the browser
      // turn label whitespace into a second click/focus that opens it again.
      if (!event.defaultPrevented && choiceLabelWhitespace(event)) { event.preventDefault(); return; }
      // Label activation and assistive technologies can click without a preceding pointerdown.
      if (event.button === 0 && event.target instanceof HTMLSelectElement) open(event, event.target);
    };
    const key = (event: KeyboardEvent) => {
      if (current.current && controller.current && event.target instanceof Node && controller.current.panel.contains(event.target)) {
        event.stopImmediatePropagation(); controller.current.key(event); return;
      }
      if (!(event.target instanceof HTMLSelectElement) || event.ctrlKey || event.metaKey || event.defaultPrevented) return;
      const ime = event.isComposing || event.keyCode === 229 || event.key === 'Process';
      if (event.altKey && event.key !== 'ArrowDown') return;
      const activate = ['Enter', ' ', 'F4', 'ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown', 'PageUp'].includes(event.key);
      if (activate || ime || event.key.length === 1) open(event, event.target, !activate && !ime ? event.key : '', event.key === 'Home' ? 'first' : event.key === 'End' ? 'last' : undefined, ime);
    };
    const focus = (event: FocusEvent) => {
      if (current.current && event.target !== current.current.source && event.target instanceof Node && !controller.current?.panel.contains(event.target)) close();
    };
    window.addEventListener('pointerdown', pointer, true); window.addEventListener('mousedown', pointer, true); window.addEventListener('click', click, true);
    window.addEventListener('keydown', key, true); window.addEventListener('focusin', focus, true);
    return () => {
      window.removeEventListener('pointerdown', pointer, true); window.removeEventListener('mousedown', pointer, true); window.removeEventListener('click', click, true);
      window.removeEventListener('keydown', key, true); window.removeEventListener('focusin', focus, true);
    };
  }, [close]);
  return request ? createPortal(<SelectPanel request={request} close={close} controller={controller} />, request.host, String(request.sequence)) : null;
}

function SelectPanel({ request, close, controller }: { request: Request; close: Close; controller: RefObject<Controller | undefined> }) {
  const { source } = request, id = useId(), listId = `${id}-options`;
  const panel = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null), composing = useRef(false);
  const [options, setOptions] = useState(() => readRows(source)), [query, setQuery] = useState(request.query);
  const [active, setActive] = useState<HTMLOptionElement | string | undefined>(() => source.options[source.selectedIndex]);
  const [groupState, setGroupState] = useState<ChoiceGroupState>(() => groupMemory.get(source) ?? { browsing: {} });
  const [scroll, setScroll] = useState(0), [viewHeight, setViewHeight] = useState(editorSelectRowHeight * 10);
  const name = useMemo(() => fieldName(source), [source]);
  const matches = useMemo(() => filterEditorSelectOptions(options, query), [options, query]);
  const rows = useMemo(() => editorSelectRows(matches, key => choiceGroupExpanded(groupState, key, query)), [matches, groupState, query]);
  const grouped = options.some(option => !!option.group);
  const setExpanded = (groups: readonly string[], expanded: boolean) => setGroupState(previous => {
    const next = changeChoiceGroups(previous, groups, expanded, query);
    groupMemory.set(source, { browsing: next.browsing }); return next;
  });
  const activate = (index: number) => { const row = rows[index]; setActive(row?.kind === 'option' ? row.row.option : row?.key); };
  const described = options.some(option => !!option.description);
  const position = useMemo(() => editorSelectActiveRow(rows, typeof active === 'string' ? active : options.find(option => option.option === active)), [active, options, rows]);
  const first = Math.min(Math.max(0, rows.length - 1), Math.max(0, Math.floor(scroll / editorSelectRowHeight) - 3));
  const last = Math.min(rows.length, first + Math.ceil(viewHeight / editorSelectRowHeight) + 7);
  const currentRow = rows[position];
  const currentOption = currentRow?.kind === 'option' ? currentRow.row : undefined;

  const choose = (row?: Row) => {
    if (!row || row.disabled || !panel.current?.matches(':popover-open')) return;
    const option = row.option;
    // Switching editor pages, undo, and filtered option updates must never commit a stale index to a different field.
    const stillAvailable = () => usable(source) && source.contains(option) && enabled(option) && visible(option) && option.value === row.value && option.label === row.originalLabel && (optgroup(option)?.label ?? '') === row.group;
    if (!stillAvailable()) { close(); return; }
    close(true);
    if (!stillAvailable() || source.selectedIndex === option.index) return;
    source.selectedIndex = option.index;
    source.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    source.dispatchEvent(new Event('change', { bubbles: true }));
  };

  useLayoutEffect(() => {
    controller.current = { panel: panel.current!, key(event) {
      if (composing.current || event.isComposing || event.keyCode === 229) {
        if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) event.preventDefault();
        return;
      }
      if (event.key === 'Escape') { event.preventDefault(); close(true); return; }
      if (event.key === 'Tab') { close(true); return; } // Default tabbing continues from the original field.
      if (event.target !== input.current) return;
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        if (!event.repeat) {
          if (currentRow?.kind === 'group') setExpanded([currentRow.key], !currentRow.expanded);
          else choose(currentOption);
        }
        return;
      }
      if (!query && (event.key === 'ArrowLeft' || event.key === 'ArrowRight') && currentRow) {
        if (currentRow.kind === 'group') {
          event.preventDefault();
          if (event.key === 'ArrowRight' && currentRow.expanded) activate(moveEditorSelectOption(rows, position, 1));
          else setExpanded([currentRow.key], event.key === 'ArrowRight');
        } else if (event.key === 'ArrowLeft' && currentRow.groupKey) { event.preventDefault(); setActive(currentRow.groupKey); }
        return;
      }
      if ((event.key === 'Home' || event.key === 'End') && query) return; // Preserve ordinary text cursor movement.
      const page = Math.max(1, Math.floor(viewHeight / editorSelectRowHeight) - 1);
      let next: number;
      switch (event.key) {
        case 'ArrowDown': next = moveEditorSelectOption(rows, position, 1); break;
        case 'ArrowUp': next = moveEditorSelectOption(rows, position, -1); break;
        case 'PageDown': next = moveEditorSelectOption(rows, position, page); break;
        case 'PageUp': next = moveEditorSelectOption(rows, position, -page); break;
        case 'Home': next = moveEditorSelectOption(rows, -1, 1); break;
        case 'End': next = moveEditorSelectOption(rows, rows.length, -1); break;
        default: return;
      }
      event.preventDefault(); activate(next);
    } };
    return () => { controller.current = undefined; };
  });

  useLayoutEffect(() => {
    const element = panel.current!, field = input.current!, viewport = list.current!;
    if (!usable(source)) { close(); return; }
    const previousControls = source.getAttribute('aria-controls'), previousExpanded = source.getAttribute('aria-expanded');
    source.setAttribute('aria-controls', listId); source.setAttribute('aria-expanded', 'true');
    const updatePosition = () => {
      if (!usable(source)) { close(); return; }
      const anchor = source.getBoundingClientRect();
      if (anchor.bottom <= 0 || anchor.top >= innerHeight || anchor.right <= 0 || anchor.left >= innerWidth) { close(); return; }
      const placement = editorSelectPlacement(anchor, innerWidth, innerHeight, source.options.length + source.querySelectorAll('optgroup').length, described ? 66 : 0);
      Object.assign(element.style, { width: `${placement.width}px`, left: `${placement.left}px`, top: placement.top === undefined ? 'auto' : `${placement.top}px`, bottom: placement.bottom === undefined ? 'auto' : `${placement.bottom}px`, maxHeight: `${placement.maxHeight}px` });
    };
    element.showPopover(); updatePosition(); field.focus({ preventScroll: true }); field.setSelectionRange(field.value.length, field.value.length);
    if (request.end) {
      const target = options[request.end === 'first' ? moveEditorSelectOption(options, -1, 1) : moveEditorSelectOption(options, options.length, -1)];
      setActive(target?.option);
      if (target?.groupKey) setExpanded([target.groupKey], true);
    }
    let frame = 0;
    const schedule = (event?: Event) => {
      if (event?.target instanceof Node && element.contains(event.target)) return;
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; updatePosition(); });
    };
    const resized = new ResizeObserver(() => { setViewHeight(viewport.clientHeight); schedule(); });
    resized.observe(source); resized.observe(viewport);
    const refresh = () => {
      if (!usable(source) || !hasSearchableSelectChoices(source.options, option => enabled(option) && visible(option), choiceThreshold(source))) { close(true); return; }
      setOptions(readRows(source));
    };
    const identityFields = ['name', 'id', 'aria-label', 'aria-labelledby'];
    const changed = new MutationObserver(records => {
      if (records.some(record => record.target === source && identityFields.includes(record.attributeName ?? ''))) close();
      else refresh();
    });
    changed.observe(source, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['disabled', 'hidden', 'label', 'value', 'selected', 'multiple', 'size', 'style', 'data-option-description', ...identityFields] });
    const closing = (event: Event) => { if (event.target === event.currentTarget && ((event as ToggleEvent).newState === 'closed' || event.type === 'close')) close(); };
    const ancestors: HTMLElement[] = [];
    const ancestorChanges = new MutationObserver(() => { if (!usable(source)) close(); });
    for (let ancestor = source.parentElement; ancestor; ancestor = ancestor.parentElement) {
      ancestorChanges.observe(ancestor, { childList: true, attributes: true, attributeFilter: ['open', 'disabled', 'hidden', 'inert', 'aria-hidden', 'data-native-select', 'data-choice-search'] });
      if (ancestor.matches('details,dialog,[popover]')) { ancestors.push(ancestor); ancestor.addEventListener('toggle', closing); ancestor.addEventListener('close', closing); }
    }
    const dismiss = () => close();
    source.addEventListener('change', refresh); window.addEventListener('blur', dismiss); window.addEventListener('resize', schedule); document.addEventListener('scroll', schedule, true);
    return () => {
      cancelAnimationFrame(frame); resized.disconnect(); changed.disconnect(); ancestorChanges.disconnect();
      ancestors.forEach(ancestor => { ancestor.removeEventListener('toggle', closing); ancestor.removeEventListener('close', closing); });
      source.removeEventListener('change', refresh); window.removeEventListener('blur', dismiss); window.removeEventListener('resize', schedule); document.removeEventListener('scroll', schedule, true);
      if (element.matches(':popover-open')) element.hidePopover();
      if (source.getAttribute('aria-controls') === listId) {
        if (previousControls === null) source.removeAttribute('aria-controls'); else source.setAttribute('aria-controls', previousControls);
        if (previousExpanded === null) source.removeAttribute('aria-expanded'); else source.setAttribute('aria-expanded', previousExpanded);
      }
    };
  }, [request, source, close, listId, described]);

  useLayoutEffect(() => {
    const viewport = list.current; if (!viewport || position < 0) return;
    const top = position * editorSelectRowHeight, current = viewport.scrollTop;
    if (top < current) viewport.scrollTop = top;
    else if (top + editorSelectRowHeight > current + viewport.clientHeight) viewport.scrollTop = top + editorSelectRowHeight - viewport.clientHeight;
    setScroll(viewport.scrollTop);
  }, [position, rows, viewHeight]);

  return <div ref={panel} popover="manual" role="dialog" aria-label={`${name}选项搜索`} data-editor-select-search className="editor-select-search" onPointerDown={event => event.stopPropagation()} onMouseDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
    <div className="editor-select-filter"><Search size={15} aria-hidden="true" /><input ref={input} form={`${id}-unowned`} role="combobox" aria-label="搜索选项" aria-expanded="true" aria-haspopup={grouped ? 'tree' : 'listbox'} aria-autocomplete="list" aria-controls={listId} aria-activedescendant={position >= first && position < last ? `${id}-r${position}` : undefined} placeholder="搜索选项…" autoComplete="off" spellCheck={false} value={query} onChange={event => { setQuery(event.target.value); setGroupState(previous => ({ browsing: previous.browsing })); setActive(undefined); }} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} /><span aria-hidden="true">{matches.length}</span>{grouped && <ChoiceGroupTools onChange={expanded => setExpanded(matches.flatMap(option => option.groupKey ? [option.groupKey] : []), expanded)} />}</div>
    <div ref={list} id={listId} role={grouped ? 'tree' : 'listbox'} aria-label={`${name}候选项`} className="editor-select-results" onScroll={event => setScroll(event.currentTarget.scrollTop)}>
      {rows.length ? <div role="presentation" style={{ height: rows.length * editorSelectRowHeight, position: 'relative' }}>{rows.slice(first, last).map((entry, offset) => {
        const positionInList = first + offset;
        const placement = { top: positionInList * editorSelectRowHeight, height: editorSelectRowHeight };
        if (entry.kind === 'group') return <div key={entry.key} id={`${id}-r${positionInList}`} role="treeitem" aria-label={entry.label} aria-level={1} aria-expanded={entry.expanded} data-editor-select-group={entry.key} data-active={position === positionInList || undefined} className="editor-select-option editor-select-group" style={placement} onMouseDown={event => event.preventDefault()} onClick={() => { setActive(entry.key); setExpanded([entry.key], !entry.expanded); input.current?.focus({ preventScroll: true }); }}><ChevronRight size={13} aria-hidden="true" /><span className="editor-select-name">{entry.label}</span><small>{entry.count}</small></div>;
        const row = entry.row;
        const detail = row.group && row.details.startsWith(row.group + ' · ') ? row.details.slice(row.group.length + 3) : row.details;
        return <div key={entry.key} id={`${id}-r${positionInList}`} role={grouped ? 'treeitem' : 'option'} aria-level={grouped ? entry.groupKey ? 2 : 1 : undefined} aria-label={row.label} aria-description={[row.details, row.description].filter(Boolean).join(' · ') || undefined} aria-selected={row.option.selected} aria-disabled={row.disabled || undefined} aria-posinset={grouped ? undefined : positionInList + 1} aria-setsize={grouped ? undefined : rows.length} data-editor-select-option={row.value} data-option-index={row.index} data-active={position === positionInList || undefined} title={[row.label, row.details, row.description].filter(Boolean).join(' · ')} className="editor-select-option" style={placement} onPointerMove={() => { if (described && !row.disabled) setActive(row.option); }} onMouseDown={event => event.preventDefault()} onClick={() => choose(row)}>
          <span>{row.option.selected && <Check size={14} aria-hidden="true" />}</span><span className="editor-select-name">{row.label}</span>{detail && detail !== row.group && <small>{detail}</small>}
        </div>;
      })}</div> : <p className="editor-select-empty" role="status">没有匹配的选项</p>}
    </div>
    {described && <div className="editor-select-description" aria-live="polite"><strong>{currentOption?.label ?? (currentRow?.kind === 'group' ? currentRow.label : rows.length ? '匹配项当前不可用' : '没有匹配的选项')}</strong><span>{currentOption?.description ?? (currentRow?.kind === 'group' ? `${currentRow.count}项 · 点击或按左右方向键展开、收起。` : rows.length ? '这些选项当前无法使用，可重新选择其他选项。' : '可按名称、用途或说明搜索。')}</span></div>}
  </div>;
}
