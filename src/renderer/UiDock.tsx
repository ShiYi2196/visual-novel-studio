import { defaultDockLayout, editorLayoutEvent, editorLayoutKeys, readDockLayout, writeDockLayout } from '../core/editor-layout';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react';
import { usePanelSplit } from './usePanelSplit';
import { uiDockGrid } from './ui-dock-layout';
import './ui-dock.css';

const slots = ['left', 'top', 'bottom', 'right'] as const;
type Slot = typeof slots[number];
type Panel = 'hierarchy' | 'canvas' | 'settings' | 'inspector';
const names: Record<Panel, string> = { hierarchy: '对象层级', canvas: '画布', settings: '页面设置', inspector: '属性' };
const positions: Record<Slot, string> = { left: '左侧', top: '中间上方', bottom: '中间下方', right: '右侧' };
const key = editorLayoutKeys.ui;
const defaults = (top = 74) => defaultDockLayout('ui', top);
function readLayout(storageKey: string, defaultTop=74) {
  return readDockLayout({ getItem: () => localStorage.getItem(storageKey) }, 'ui', defaultTop);
}

export function UiDock({ panels, panelActions, addComponent, storageKey = key, labels = names, compactSettings = false, autoSizeSettings = false, hideLayoutTools = false, showReset = true, onToggleSettings, label = "界面面板布局", defaultTop=74 }: { panels: Record<Panel, ReactNode>; panelActions?: Partial<Record<Panel, ReactNode>>; defaultTop?:number; compactSettings?:boolean; autoSizeSettings?: boolean; hideLayoutTools?: boolean; showReset?: boolean; onToggleSettings?: () => void; addComponent?: ReactNode; storageKey?: string; labels?: Record<Panel, string>; label?: string }) {
  const [savedLayout, setLayout] = useState(() => readLayout(storageKey,defaultTop));
  const { root, preview, divider } = usePanelSplit(savedLayout);
  const layout = preview ? { ...savedLayout, [preview.axis]: preview.value } : savedLayout;
  useEffect(()=>{const refresh=(event:Event)=>{if((event as CustomEvent<string>).detail===storageKey)setLayout(readLayout(storageKey,defaultTop));};window.addEventListener(editorLayoutEvent,refresh);return()=>window.removeEventListener(editorLayoutEvent,refresh);},[storageKey,defaultTop]);
  useEffect(() => { if (onToggleSettings && compactSettings && layout.panels.bottom !== 'settings') onToggleSettings(); }, [onToggleSettings, compactSettings, layout.panels.bottom]);
  const [dragging, setDragging] = useState<Slot>();
  const dragFromControl = useRef(false);
  useEffect(() => { try { writeDockLayout(localStorage, 'ui', savedLayout, storageKey); } catch { /* Keep the current session layout. */ } }, [savedLayout, storageKey]);
  const swap = (from: Slot, to: Slot) => setLayout(current => ({ ...current, panels: { ...current.panels, [from]: current.panels[to], [to]: current.panels[from] } }));
  const setSize = (axis: 'left' | 'right' | 'top', value: number) => { if (axis === 'top' && compactSettings && layout.panels.bottom === 'settings') onToggleSettings?.(); setLayout(current => ({ ...current, [axis]: value })); };
  const autoBottom = autoSizeSettings && layout.panels.bottom === 'settings';
  const compact = compactSettings && preview?.axis !== 'top';
  const hiddenSlot = hideLayoutTools ? slots.find(slot => layout.panels[slot] === 'settings') : undefined;
  const grid = uiDockGrid(layout, { hiddenSlot, autoBottom, compactBottom: compact && layout.panels.bottom === 'settings' ? onToggleSettings ? 32 : 76 : undefined });
  return <div ref={root} className="performance-timeline performance-dock ui-dock" data-hidden-slot={hiddenSlot} data-auto-settings={autoBottom} data-inspector-collapsed-slot={grid.collapsedSlot} aria-label={label} style={grid.style}>
    {slots.map(slot => {
      const panel = layout.panels[slot];
      if (slot === hiddenSlot) return null;
      const inspectorCollapsed = grid.collapsedSlot === slot;
      const FoldIcon = slot === 'left' ? inspectorCollapsed ? ChevronRight : ChevronLeft : slot === 'right' ? inspectorCollapsed ? ChevronLeft : ChevronRight : slot === 'top' ? inspectorCollapsed ? ChevronDown : ChevronUp : inspectorCollapsed ? ChevronUp : ChevronDown;
      return <section key={panel} className={'performance-dock-panel dock-' + slot} data-dock-panel={panel} data-dock-slot={slot} data-dock-collapsed={panel === 'settings' && compact && !!onToggleSettings} data-dock-inspector-collapsed={inspectorCollapsed || undefined} aria-label={labels[panel] + '面板'}
        onDragOver={event => { if (event.dataTransfer.types.includes('application/vns-ui-panel')) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; } }}
        onDrop={event => { const from = event.dataTransfer.getData('application/vns-ui-panel') as Slot; if (slots.includes(from)) { event.preventDefault(); swap(from, slot); setDragging(undefined); } }}>
        <header className="performance-dock-title" draggable onPointerDownCapture={event => {
          // Native dragstart targets the header even when the pointer starts on a control.
          // The settings disclosure fills its title, so it still drags the panel; a click without moving only toggles it.
          const target = event.target as Element;
          dragFromControl.current = !target.closest('.ui-dock-disclosure') && !!target.closest('button, input, select, textarea, a, summary, .ui-dock-actions');
        }} onDragStart={event => { if (dragFromControl.current) { event.preventDefault(); return; } event.dataTransfer.setData('application/vns-ui-panel', slot); event.dataTransfer.effectAllowed = 'move'; setDragging(slot); }} onDragEnd={() => setDragging(undefined)} title="拖到另一个面板以交换位置">
          {panel === 'settings' && onToggleSettings && slot === 'bottom' ? <button type="button" className="ui-dock-disclosure" aria-label="参数绑定" aria-expanded={!compact} onClick={onToggleSettings}>{compact ? <ChevronRight size={13} /> : <ChevronDown size={13} />}<strong>{labels[panel]}</strong></button> : <strong>{labels[panel]}</strong>}{panel === 'hierarchy' && addComponent}
          {!inspectorCollapsed && (panelActions?.[panel] || panel === 'settings' && showReset) && <div className="ui-dock-actions">
            {panelActions?.[panel]}
            {panel === 'settings' && showReset && <button type="button" className="small-button" aria-label="恢复默认界面布局" title="只恢复编辑器面板的位置和尺寸" onClick={() => setLayout(defaults(defaultTop))}>恢复面板布局</button>}
          </div>}
          {panel === 'inspector' && <button type="button" className="ui-dock-inspector-toggle" aria-label={inspectorCollapsed ? '展开属性栏' : '收起属性栏'} title={inspectorCollapsed ? '展开属性栏' : '收起属性栏'} aria-expanded={!inspectorCollapsed} onClick={() => setLayout(current => ({ ...current, inspectorCollapsed: !current.inspectorCollapsed }))}><FoldIcon size={16} aria-hidden="true" /></button>}
        </header>
        <div className="performance-dock-content" hidden={inspectorCollapsed || panel === 'settings' && compact && !!onToggleSettings} inert={inspectorCollapsed}>{panels[panel]}</div>
        {dragging && dragging !== slot && <div className="performance-dock-drop">交换到{positions[slot]}</div>}
      </section>;
    })}
    {(['left', 'right', 'top'] as const).map(axis => !grid.dividerVisible(axis) ? null : axis === 'top' && autoBottom ? <div key={axis} className="ui-layout-divider performance-dock-divider divider-top" aria-hidden="true" /> : divider({
      axis, value: savedLayout[axis], initial: defaults(defaultTop)[axis], className: 'performance-dock-divider divider-' + axis,
      label: axis === 'top' ? `调整${labels[layout.panels.top]}与${labels[layout.panels.bottom]}高度` : axis === 'left' ? '调整左侧面板宽度' : '调整右侧面板宽度',
      onCommit: value => setSize(axis, value),
    }))}
  </div>;
}
