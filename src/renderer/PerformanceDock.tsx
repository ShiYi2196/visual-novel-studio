import { defaultDockLayout, editorLayoutEvent, editorLayoutKeys, readDockLayout, writeDockLayout } from '../core/editor-layout';
import { useEffect, useState, type ReactNode } from 'react';
import { FolderOpen, GripVertical, MonitorPlay, PanelLeft, PanelRight, RotateCcw, SlidersHorizontal } from 'lucide-react';
import './timeline-studio.css';
import { usePanelSplit } from './usePanelSplit';

const slots = ['left', 'top', 'bottom', 'right'] as const;
type Slot = typeof slots[number];
type Panel = 'library' | 'preview' | 'timeline' | 'inspector';
const names: Record<Panel, string> = { library: '素材', preview: '预览', timeline: '时间轴', inspector: '属性' };
const titles: Record<Panel, string> = { ...names, library: '素材库', preview: '播放器' };
const glyphs = { library: FolderOpen, preview: MonitorPlay, timeline: GripVertical, inspector: SlidersHorizontal };
const positions: Record<Slot, string> = { left: '左侧', top: '中间上方', bottom: '中间下方', right: '右侧' };
const defaults = () => defaultDockLayout('timeline');
function readLayout() {
  try { return readDockLayout(localStorage, 'timeline'); } catch { return defaults(); }
}

export function PerformanceDock({ panels, minimumTimelineHeight, panelActions, previewTitle }: { panels: Record<Panel, ReactNode>; minimumTimelineHeight?: number; panelActions?: Partial<Record<Panel, ReactNode>>; previewTitle?: string }) {
  const [savedLayout, setLayout] = useState(readLayout);
  const { root, preview, divider } = usePanelSplit(savedLayout);
  const layout = preview ? { ...savedLayout, [preview.axis]: preview.value } : savedLayout;
  useEffect(()=>{const refresh=(event:Event)=>{if((event as CustomEvent<string>).detail===editorLayoutKeys.timeline)setLayout(readLayout());};window.addEventListener(editorLayoutEvent,refresh);return()=>window.removeEventListener(editorLayoutEvent,refresh);},[]);
  const [dragging, setDragging] = useState<Slot>();
  useEffect(() => { try { writeDockLayout(localStorage, 'timeline', savedLayout); } catch { /* Keep the current session layout. */ } }, [savedLayout]);
  const swap = (from: Slot, to: Slot) => setLayout(current => ({ ...current, panels: { ...current.panels, [from]: current.panels[to], [to]: current.panels[from] } }));
  const timelineRow = layout.panels.bottom === 'timeline' ? 'bottom' : layout.panels.top === 'timeline' ? 'top' : undefined;
  const inspectorSide = layout.panels.right === 'inspector' ? 'right' : layout.panels.left === 'inspector' ? 'left' : undefined;
  const canExtendInspector = !!timelineRow && !!inspectorSide;
  const SidebarIcon = inspectorSide === 'left' ? PanelLeft : PanelRight;
  return <div ref={root} className={'performance-timeline performance-dock timeline-studio' + (timelineRow ? ' timeline-row-' + timelineRow : '')} data-full-height-inspector={canExtendInspector && layout.inspectorFullHeight ? inspectorSide : undefined} aria-label="演出轨道编辑器" style={{ gridTemplateColumns: `${layout.left}fr 6px ${100 - layout.left - layout.right}fr 6px ${layout.right}fr`, gridTemplateRows: `minmax(${layout.panels.top === 'timeline' ? minimumTimelineHeight ?? 150 : 150}px, ${layout.top}fr) 6px minmax(${layout.panels.bottom === 'timeline' ? minimumTimelineHeight ?? 200 : 200}px, ${100 - layout.top}fr)` }}>
    {slots.map(slot => {
      const panel = layout.panels[slot];
      const Glyph = glyphs[panel];
      const hasActions = panelActions?.[panel] || panel === 'library' || (panel === 'inspector' && canExtendInspector);
      return <section key={panel} className={'performance-dock-panel dock-' + slot} data-dock-panel={panel} data-dock-slot={slot} aria-label={names[panel] + '面板'}
        onDragOver={event => { if (event.dataTransfer.types.includes('application/vns-performance-panel')) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; } }}
        onDrop={event => { const from = event.dataTransfer.getData('application/vns-performance-panel') as Slot; if (slots.includes(from)) { event.preventDefault(); swap(from, slot); setDragging(undefined); } }}>
        <header className="performance-dock-title" draggable onPointerDownCapture={event => { event.currentTarget.draggable = !(event.target as Element).closest('button, select, input'); }} onDragStart={event => { event.dataTransfer.setData('application/vns-performance-panel', slot); event.dataTransfer.effectAllowed = 'move'; setDragging(slot); }} onDragEnd={() => setDragging(undefined)} title="拖到另一个面板以交换位置">
          <Glyph size={panel === 'timeline' ? 13 : 15} aria-hidden="true" /><strong>{titles[panel]}</strong>
          {panel === 'preview' && previewTitle && <span className="timeline-studio-context" title={previewTitle}>{previewTitle}</span>}
          {hasActions && <div className="performance-panel-actions" onDragStart={event => { event.preventDefault(); event.stopPropagation(); }}>
            {panelActions?.[panel]}
            {panel === 'inspector' && canExtendInspector && <button type="button" className="timeline-studio-span" aria-label="属性栏通高" aria-pressed={!!layout.inspectorFullHeight} title={layout.inspectorFullHeight ? '属性栏通高（已开启），点击恢复通栏时间轴' : '属性栏通高，使用整列编辑属性'} onClick={() => setLayout(current => ({ ...current, inspectorFullHeight: !current.inspectorFullHeight || undefined }))}><SidebarIcon size={15} aria-hidden="true" /></button>}
            {panel === 'library' && <button type="button" aria-label="恢复默认演出布局" title="恢复默认布局：素材在左，时间轴通栏" onClick={() => setLayout(defaults())}><RotateCcw size={14} aria-hidden="true" /></button>}
          </div>}
        </header>
        <div className="performance-dock-content">{panels[panel]}</div>
        {dragging && dragging !== slot && <div className="performance-dock-drop">交换到{positions[slot]}</div>}
      </section>;
    })}
    {(['left', 'right', 'top'] as const).map(axis => divider({
      axis, value: savedLayout[axis], initial: defaults()[axis], className: 'performance-dock-divider divider-' + axis,
      label: axis === 'top' ? '调整预览与时间轴高度' : axis === 'left' ? '调整左侧面板宽度' : '调整右侧面板宽度',
      onCommit: value => setLayout(current => ({ ...current, [axis]: value })),
    }))}
  </div>;
}
