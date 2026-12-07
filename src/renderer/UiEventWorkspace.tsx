import { PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, RotateCcw } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { defaultUiEventLayout, editorLayoutEvent, editorLayoutKeys, readUiEventLayout, uiEventLayoutBounds, uiEventWorkspaceWidths, writeUiEventLayout, type EditorLayoutState } from '../core/editor-layout';
import './ui-event-workspace.css';
import { useUiEventSidebar, type UiPageSectionFocus } from './UiEventSidebar';

export interface UiEventWorkspaceProps {
  directory: ReactNode;
  canvas: ReactNode;
  details: ReactNode;
  directoryScroll?: { current: number };
  detailScrollKey?: string;
  detailScroll?: Map<string, number>;
  label?: string;
}

type Side = 'directory' | 'properties';
type Layout = EditorLayoutState['uiLogic'];
const defaults = defaultUiEventLayout();
const collapseKey = { directory: 'directoryCollapsed', properties: 'propertiesCollapsed' } as const;
const widthKey = { directory: 'directoryWidth', properties: 'propertiesWidth' } as const;
const bounds = {
  directory: [uiEventLayoutBounds.directoryMin, uiEventLayoutBounds.directoryMax],
  properties: [uiEventLayoutBounds.propertiesMin, uiEventLayoutBounds.propertiesMax],
} as const;
const names = { directory: '目录', properties: '属性栏' } as const;

function readLayout(): Layout {
  try { return readUiEventLayout(localStorage); } catch { return defaultUiEventLayout(); }
}

export function UiEventWorkspace({ directory, canvas, details, directoryScroll, detailScrollKey = '', detailScroll, label = '界面事件图工作区' }: UiEventWorkspaceProps) {
  const [layout, setLayout] = useState(readLayout);
  const [extent, setExtent] = useState(0);
  const [drawer, setDrawer] = useState<Side>();
  const root = useRef<HTMLDivElement>(null);
  const directoryElement = useRef<HTMLDivElement>(null);
  const detailElement = useRef<HTMLDivElement>(null);
  const railButtons = useRef<Partial<Record<Side, HTMLButtonElement | null>>>({});
  const closeButtons = useRef<Partial<Record<Side, HTMLButtonElement | null>>>({});
  const restoreFocus = useRef<{ side: Side; visible: boolean } | undefined>(undefined);
  const fallbackDirectoryScroll = useRef(0);
  const fallbackDetailScroll = useRef(new Map<string, number>());
  const restoringDirectory = useRef(false);
  const restoringDetails = useRef(false);
  const drag = useRef<{ side: Side; pointerId: number; pointerX: number; width: number; element: HTMLDivElement } | undefined>(undefined);
  const [preview, setPreview] = useState<{ side: Side; width: number }>();
  const currentLayout = useRef(layout);
  currentLayout.current = layout;
  const directoryId = useId(), propertiesId = useId();
  const ids = { directory: directoryId, properties: propertiesId };
  const directoryMemory = directoryScroll ?? fallbackDirectoryScroll;
  const detailMemory = detailScroll ?? fallbackDetailScroll.current;
  const widths = uiEventWorkspaceWidths(layout, extent);
  const { narrow, railWidth } = widths;
  const drawerSize = {
    directory: widths.directoryWidth,
    properties: widths.propertiesWidth,
  };
  const directoryVisible = narrow ? drawer === 'directory' : !layout.directoryCollapsed;
  const propertiesVisible = narrow ? drawer === 'properties' : !layout.propertiesCollapsed;
  const sidebar = useUiEventSidebar();
  const sectionRequest = sidebar?.sectionFocus, revealedRequest = useRef<UiPageSectionFocus | undefined>(undefined);
  const propertiesRequest = sidebar?.propertiesRequest ?? 0, revealedProperties = useRef(0);
  useLayoutEffect(() => {
    if (sectionRequest === undefined || revealedRequest.current === sectionRequest || !extent) return;
    revealedRequest.current = sectionRequest;
    if (narrow) setDrawer('directory');
    else setLayout(previous => !previous.directoryCollapsed && !previous.propertiesCollapsed ? previous : { ...previous, directoryCollapsed: false, propertiesCollapsed: false });
  }, [sectionRequest, narrow, extent]);
  useLayoutEffect(() => {
    if (!extent || propertiesRequest === revealedProperties.current) return;
    revealedProperties.current = propertiesRequest;
    if (narrow) {
      if (!propertiesVisible) restoreFocus.current = { side: 'properties', visible: true };
      setDrawer('properties');
    } else setLayout(previous => previous.propertiesCollapsed ? { ...previous, propertiesCollapsed: false } : previous);
  }, [propertiesRequest, extent, narrow, propertiesVisible]);

  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    const measure = () => setExtent(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const refresh = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== editorLayoutKeys.uiLogic) return;
      const previous = currentLayout.current, next = readLayout();
      setLayout(next);
      setDrawer(open => !next.propertiesCollapsed && previous.propertiesCollapsed ? 'properties' : !next.directoryCollapsed && previous.directoryCollapsed ? 'directory' : open && next[collapseKey[open]] ? undefined : open);
    };
    window.addEventListener(editorLayoutEvent, refresh);
    return () => window.removeEventListener(editorLayoutEvent, refresh);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try { writeUiEventLayout(localStorage, layout); } catch { /* Retain in-memory settings. */ }
    }, 120);
    return () => window.clearTimeout(timer);
  }, [layout]);
  useEffect(() => () => {
    try { writeUiEventLayout(localStorage, currentLayout.current); } catch { /* Retain in-memory settings. */ }
  }, []);
  useLayoutEffect(() => {
    if (!narrow) setDrawer(undefined);
  }, [narrow]);

  useLayoutEffect(() => {
    if (!directoryVisible || !directoryElement.current) return;
    const element = directoryElement.current, saved = directoryMemory.current;
    restoringDirectory.current = true;
    element.scrollTop = saved;
    const frame = requestAnimationFrame(() => { element.scrollTop = saved; restoringDirectory.current = false; });
    return () => { cancelAnimationFrame(frame); restoringDirectory.current = false; };
  }, [directoryMemory, directoryVisible]);
  useLayoutEffect(() => {
    if (!propertiesVisible || !detailElement.current) return;
    const element = detailElement.current, saved = detailMemory.get(detailScrollKey) ?? 0;
    restoringDetails.current = true;
    element.scrollTop = saved;
    const frame = requestAnimationFrame(() => { element.scrollTop = saved; restoringDetails.current = false; });
    return () => { cancelAnimationFrame(frame); restoringDetails.current = false; };
  }, [detailMemory, detailScrollKey, propertiesVisible]);
  useLayoutEffect(() => {
    const pending = restoreFocus.current;
    if (!pending) return;
    restoreFocus.current = undefined;
    (pending.visible ? closeButtons : railButtons).current[pending.side]?.focus({ preventScroll: true });
  }, [directoryVisible, propertiesVisible]);

  const toggle = (side: Side) => {
    const visible = side === 'directory' ? directoryVisible : propertiesVisible;
    restoreFocus.current = { side, visible: !visible };
    if (narrow) setDrawer(visible ? undefined : side);
    else setLayout(current => ({ ...current, [collapseKey[side]]: visible }));
  };
  const closeDrawer = () => { if (drawer) toggle(drawer); };
  const setWidth = (side: Side, value: number) => {
    const [min, max] = bounds[side];
    setLayout(current => ({ ...current, [widthKey[side]]: Math.round(Math.max(min, Math.min(max, value))) }));
  };
  const finishDrag = () => {
    const current = drag.current;
    if (!current) return;
    drag.current = undefined;
    setPreview(undefined);
    if (current.element.hasPointerCapture(current.pointerId)) current.element.releasePointerCapture(current.pointerId);
  };
  useLayoutEffect(() => { if (narrow) finishDrag(); }, [narrow]);

  const displayWidth = (side: Side) => preview?.side === side ? preview.width : drawerSize[side];
  const rail = (side: Side, visible: boolean) => {
    const Icon = side === 'directory' ? PanelLeftOpen : PanelRightOpen;
    return <div className={`ui-event-sidebar-rail ui-event-${side}-rail`} hidden={visible && !narrow}>
      <button ref={element => { railButtons.current[side] = element; }} type="button" className="ui-event-panel-button" aria-label={`${visible ? '收起' : '展开'}事件图${names[side]}`} title={`${visible ? '收起' : '展开'}事件图${names[side]}`} aria-expanded={visible} aria-controls={ids[side]} onClick={() => toggle(side)}><Icon size={16} /></button>
      <span aria-hidden="true">{side === 'directory' ? '我的界面' : '属性'}</span>
    </div>;
  };
  const heading = (side: Side, title: string) => {
    const Icon = side === 'directory' ? PanelLeftClose : PanelRightClose;
    return <header className="ui-event-panel-heading">
      <strong>{title}</strong>
      {side === 'properties' && <button type="button" className="ui-event-panel-button" aria-label="恢复默认事件图布局" title="恢复目录与属性栏的默认宽度和展开状态" onClick={() => { if (narrow) closeDrawer(); setLayout(defaultUiEventLayout()); }}><RotateCcw size={14} /></button>}
      <button ref={element => { closeButtons.current[side] = element; }} type="button" className="ui-event-panel-button" aria-label={`收起事件图${names[side]}`} title={`收起事件图${names[side]}`} aria-expanded={true} aria-controls={ids[side]} onClick={() => toggle(side)}><Icon size={16} /></button>
    </header>;
  };
  const divider = (side: Side, visible: boolean) => {
    const min = bounds[side][0], max = side === 'directory' ? widths.maxDirectoryWidth : widths.maxPropertiesWidth;
    const sign = side === 'directory' ? 1 : -1;
    const resizeTo = (value: number) => Math.round(Math.max(min, Math.min(max, value)));
    return <div className={`ui-event-divider ui-event-${side}-divider`} hidden={narrow || !visible} role="separator" tabIndex={0}
      aria-label={`调整事件图${names[side]}宽度`} aria-orientation="vertical" aria-controls={ids[side]} aria-valuemin={min} aria-valuemax={max} aria-valuenow={displayWidth(side)} aria-valuetext={`${displayWidth(side)} 像素`}
      onDoubleClick={() => setWidth(side, defaults[widthKey[side]])}
      onKeyDown={event => {
        if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === 'Enter') { event.preventDefault(); toggle(side); return; }
        if (drag.current) return;
        const delta = event.key === 'ArrowRight' ? 8 : event.key === 'ArrowLeft' ? -8 : 0;
        if (event.key === 'Home' || event.key === 'End' || delta) {
          event.preventDefault();
          setWidth(side, event.key === 'Home' ? min : event.key === 'End' ? max : resizeTo(displayWidth(side) + sign * delta * (event.shiftKey ? 4 : 1)));
        }
      }}
      onPointerDown={event => {
        if (event.button !== 0 || drag.current) return;
        event.preventDefault();
        const element = event.currentTarget;
        element.focus({ preventScroll: true });
        element.setPointerCapture(event.pointerId);
        drag.current = { side, pointerId: event.pointerId, pointerX: event.clientX, width: displayWidth(side), element };
      }}
      onPointerMove={event => { const current = drag.current; if (current?.pointerId === event.pointerId) setPreview({ side, width: resizeTo(current.width + sign * (event.clientX - current.pointerX)) }); }}
      onPointerUp={event => {
        const current = drag.current;
        if (current?.pointerId !== event.pointerId) return;
        const value = resizeTo(current.width + sign * (event.clientX - current.pointerX));
        if (value !== current.width) setWidth(side, value);
        finishDrag();
      }}
      onPointerCancel={event => { if (drag.current?.pointerId === event.pointerId) finishDrag(); }}
      onLostPointerCapture={event => { if (drag.current?.pointerId === event.pointerId) finishDrag(); }} />;
  };
  const column = (side: Side, visible: boolean) => narrow || !visible ? railWidth : displayWidth(side);

  return <div ref={root} className="ui-event-workspace" aria-label={label} data-directory-collapsed={!directoryVisible} data-properties-collapsed={!propertiesVisible} data-overlay-panel={narrow ? drawer : undefined}
    style={{ gridTemplateColumns: `${column('directory', directoryVisible)}px ${!narrow && directoryVisible ? uiEventLayoutBounds.divider : 0}px minmax(0, 1fr) ${!narrow && propertiesVisible ? uiEventLayoutBounds.divider : 0}px ${column('properties', propertiesVisible)}px` }}
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return;
      if (!drag.current && !(narrow && drawer)) return;
      event.preventDefault(); event.stopPropagation();
      if (drag.current) finishDrag(); else closeDrawer();
    }}>
    {rail('directory', directoryVisible)}
    <aside id={directoryId} className="ui-event-sidebar ui-event-directory" hidden={!directoryVisible} aria-label="我的界面目录" style={{ width: narrow ? drawerSize.directory : undefined }}>
      {heading('directory', '我的界面')}
      <div ref={directoryElement} className="ui-event-directory-scroll" onScroll={event => { if (directoryVisible && !restoringDirectory.current) directoryMemory.current = event.currentTarget.scrollTop; }}>{directory}</div>
    </aside>
    {divider('directory', directoryVisible)}
    <section className="ui-event-canvas" aria-label="事件图画布">{canvas}</section>
    {divider('properties', propertiesVisible)}
    <aside id={propertiesId} className="ui-event-sidebar ui-event-details" hidden={!propertiesVisible} aria-label="事件图属性" style={{ width: narrow ? drawerSize.properties : undefined }}>
      {heading('properties', '属性')}
      <div ref={detailElement} className="ui-event-detail-scroll" onScroll={event => { if (propertiesVisible && !restoringDetails.current) detailMemory.set(detailScrollKey, event.currentTarget.scrollTop); }}>{details}</div>
    </aside>
    {rail('properties', propertiesVisible)}
  </div>;
}
