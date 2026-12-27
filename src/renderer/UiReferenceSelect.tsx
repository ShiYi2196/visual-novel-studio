import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { Pipette, X } from 'lucide-react';
import type { Project, UiComponent } from '../core/model';
import { uiComponentTargetLabels } from '../core/ui-component-targets';
import { readUiObjectDrop, UI_EVENT_OBJECT_MIME, uiReferenceTargets } from '../core/ui-event-object-drag';
import './ui-reference-select.css';

interface PageScope {
  project: Project;
  pageId: string;
  components: readonly UiComponent[];
  inspectedId?: string;
  view: 'design' | 'events';
  canvasHit: (clientX: number, clientY: number) => string | undefined;
}

interface PageRequest { pageId?: string; select: (pageId?: string) => void }
const PageContext = createContext<(PageScope & { request: PageRequest }) | undefined>(undefined);

export function useUiPageRequest() { return useContext(PageContext)?.request; }

export function UiReferenceScope({ children, ...scope }: PageScope & { children: ReactNode }) {
  const [pageId, select] = useState<string>();
  return <PageContext.Provider value={{ ...scope, request: { pageId, select } }}>{children}</PageContext.Provider>;
}

interface ReferenceField {
  label: string;
  value?: string;
  options: readonly { id: string; name: string }[];
  onChange: (id: string) => void;
  empty?: string;
  emptyDisabled?: boolean;
  emptyTarget?: string;
  missing?: string;
  disabled?: boolean;
  initialFocus?: boolean;
}

type Picker = { mode: 'scene' } | { mode: 'list'; objectId?: string; fromCanvas?: boolean };

function pickArea(target: Element) {
  const row = target.closest<HTMLElement>('[data-hierarchy-id], [data-ui-event-object-id]');
  if (row) {
    if (row.hasAttribute('data-hierarchy-id') && target.closest('button, input')) return;
    return { id: row.dataset.hierarchyId ?? row.dataset.uiEventObjectId, canvas: false };
  }
  if (target.closest('.ui-design-canvas-panel .ui-zoom-scroll')) return { id: undefined, canvas: true };
}

export function UiReferenceSelect(props: ReferenceField) {
  const scope = useContext(PageContext);
  const key = [scope?.project.id, scope?.pageId, scope?.project.ui.activeInstanceId, scope?.inspectedId, scope?.view, props.label].join('/');
  return <ReferenceInput key={key} {...props} scope={scope} />;
}

function ReferenceInput({ scope, label, options, value = '', onChange, empty, emptyDisabled, emptyTarget, missing, disabled, initialFocus }: ReferenceField & { scope?: PageScope }) {
  const [picker, setPicker] = useState<Picker>(), [query, setQuery] = useState(''), [notice, setNotice] = useState(''), [dragOver, setDragOver] = useState(false);
  const field = useRef<HTMLSpanElement>(null), select = useRef<HTMLSelectElement>(null), trigger = useRef<HTMLButtonElement>(null), search = useRef<HTMLInputElement>(null);
  const statusId = useId();
  const allowed = useMemo(() => new Set([...options.map(option => option.id), ...(emptyTarget && !emptyDisabled ? [emptyTarget] : [])]), [options, emptyTarget, emptyDisabled]);
  const writable = () => !!select.current?.isConnected && !select.current.matches(':disabled');
  const close = (restore = false) => {
    setPicker(undefined); setQuery(''); setNotice('');
    if (restore) trigger.current?.focus({ preventScroll: true });
  };
  const choose = (id: string) => {
    if (!scope || !writable() || !allowed.has(id) || !scope.components.some(item => item.id === id)) return;
    const next = id === emptyTarget ? '' : id;
    close(true);
    if (next !== value) onChange(next);
  };
  const pick = (id: string, fromCanvas: boolean) => {
    if (!scope || !writable()) return;
    const targets = uiReferenceTargets(scope.components, id, allowed, fromCanvas);
    if (targets.length === 1) choose(targets[0]);
    else if (targets.length) { setPicker({ mode: 'list', objectId: id, fromCanvas }); setNotice(''); setQuery(''); }
    else setNotice('这个对象没有可用于此字段的目标。');
  };

  useEffect(() => {
    if (!picker || !scope || !field.current) return;
    const workspace = field.current.closest('.ui-workspace');
    const handle = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (!writable() || !field.current?.checkVisibility()) { close(); return; }
      if (event instanceof KeyboardEvent && event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault(); event.stopImmediatePropagation(); close(true); return;
      }
      if (field.current.contains(target)) return;
      const area = picker.mode === 'scene' && workspace?.contains(target) ? pickArea(target) : undefined;
      if (!area) {
        const browsingTree = picker.mode === 'scene' && target.closest('.ui-hierarchy-search, .ui-hierarchy-row > button[aria-label^="展开"], .ui-hierarchy-row > button[aria-label^="折叠"], .ui-hierarchy-root > button');
        if ((event.type === 'pointerdown' || event.type === 'focusin') && !browsingTree) close();
        return;
      }
      if (event.type === 'focusin') return;
      if (event instanceof KeyboardEvent && event.key !== 'Enter' && event.key !== ' ') return;
      if (event instanceof MouseEvent && event.button !== 0) return;
      event.preventDefault(); event.stopImmediatePropagation();
      if (event.type !== 'click' && event.type !== 'keydown') return;
      const id = area.canvas && event instanceof MouseEvent ? scope.canvasHit(event.clientX, event.clientY) : area.id;
      if (id) pick(id, area.canvas); else setNotice('请点选画布中的对象，或从左侧层级选择。');
    };
    const cancelOnBlur = () => close();
    const events = ['pointerdown', 'pointerup', 'click', 'dragstart', 'keydown', 'focusin'];
    for (const name of events) window.addEventListener(name, handle, true);
    window.addEventListener('blur', cancelOnBlur);
    return () => {
      for (const name of events) window.removeEventListener(name, handle, true);
      window.removeEventListener('blur', cancelOnBlur);
    };
  });
  useEffect(() => { if (picker?.mode === 'list') search.current?.focus({ preventScroll: true }); }, [picker]);

  const list = useMemo(() => {
    if (picker?.mode !== 'list' || !scope) return [];
    const ids = picker.objectId ? new Set(uiReferenceTargets(scope.components, picker.objectId, allowed, picker.fromCanvas)) : allowed;
    return uiComponentTargetLabels(scope.components).filter(({ component }) => ids.has(component.id));
  }, [picker, scope?.components, allowed]);
  const accepts = (event: DragEvent) => !!scope && writable() && event.dataTransfer.types.includes(UI_EVENT_OBJECT_MIME);
  const selectedName = options.find(option => option.id === value)?.name ?? (value ? missing ?? value : empty);
  return <span ref={field} className="ui-reference-field" data-ui-reference-field={label} data-picking={picker?.mode} data-drag-over={dragOver || undefined}>
    <span className="ui-reference-controls" onDragOver={event => {
      if (accepts(event)) { event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'copy'; setDragOver(true); }
    }} onDragLeave={() => setDragOver(false)} onDrop={event => {
      setDragOver(false);
      if (!scope || !accepts(event)) return;
      event.preventDefault(); event.stopPropagation();
      try { pick(readUiObjectDrop(scope.project, scope.pageId, event.dataTransfer.getData(UI_EVENT_OBJECT_MIME)), false); }
      catch (error) { setNotice(error instanceof Error ? error.message : '无法读取这个对象。'); }
    }}>
      <select ref={select} aria-label={label} aria-describedby={notice || picker ? statusId : undefined} data-dialog-initial={initialFocus || undefined} value={value} disabled={disabled} title={[selectedName, scope && '可从层级拖入对象'].filter(Boolean).join('\n')}
        onChange={event => { close(); onChange(event.currentTarget.value); }}>
        {(empty !== undefined || !value) && <option value="" disabled={emptyDisabled}>{empty ?? '请选择…'}</option>}
        {value && !options.some(option => option.id === value) && <option value={value} disabled>{missing ?? `原目标不适用 · ${value}`}</option>}
        {options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
      </select>
      {scope && <button ref={trigger} type="button" className="icon-button ui-reference-pick" aria-label={`拾取${label}`} aria-pressed={!!picker} disabled={disabled || !allowed.size} title={`拾取${label}`} onClick={() => {
        if (picker) { close(true); return; }
        setNotice(''); setQuery(''); setPicker({ mode: field.current?.closest('dialog:modal') ? 'list' : 'scene' });
      }}><Pipette size={14} aria-hidden="true" /></button>}
    </span>
    {(picker || notice) && <span id={statusId} className="ui-reference-feedback" role="status">{notice || (picker?.mode === 'scene' ? scope?.view === 'events' ? '点选左侧对象 · Esc 取消' : '点选层级或画布中的对象 · Esc 取消' : picker?.objectId ? '选择这个对象上的目标' : '选择同页目标')}</span>}
    {picker?.mode === 'scene' && <button type="button" className="text-button ui-reference-list-link" onClick={() => { setNotice(''); setPicker({ mode: 'list' }); }}>从列表选取…</button>}
    {picker?.mode === 'list' && <span className="ui-reference-choices" role="group" aria-label={`${label}可选目标`}>
      <span className="ui-reference-search"><input ref={search} aria-label="搜索目标" placeholder="搜索目标…" value={query} onChange={event => setQuery(event.target.value)} /><button type="button" className="icon-button" aria-label="取消拾取" onClick={() => close(true)}><X size={13}/></button></span>
      <span className="ui-reference-results">{list.filter(item => item.label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())).map(({ component, label: caption }) => <button type="button" key={component.id} data-reference-target={component.id} title={caption} onClick={() => choose(component.id)}>{caption}</button>)}<small>没有匹配的目标</small></span>
    </span>}
  </span>;
}
