import { useRef, useState, type PointerEvent } from 'react';
import { releaseTimelinePointer, useTimelineGestureCancellation, type TimelinePointerCapture } from './useTimelineGestureCancellation';
import './panel-split.css';

type Axis = 'left' | 'right' | 'top';
type Options = {
  axis: Axis; label: string; className: string; value: number; initial: number;
  limits?: readonly [number, number]; gutter?: number; onCommit: (value: number) => void;
};
type Drag = TimelinePointerCapture & { axis: Axis; start: number; origin: number; extent: number };
const dockLimits: Record<Axis, readonly [number, number]> = { left: [12, 30], right: [15, 32], top: [35, 85] };

export function usePanelSplit(context: unknown) {
  const root = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag>(undefined);
  const [preview, setPreview] = useState<{ axis: Axis; value: number }>();
  const finish = () => {
    const previous = drag.current;
    drag.current = undefined;
    setPreview(undefined);
    releaseTimelinePointer(previous);
  };
  useTimelineGestureCancellation(finish, () => [drag.current], [context]);

  const divider = ({ axis, label, className, value, initial, limits = dockLimits[axis], gutter = axis === 'top' ? 6 : 12, onCommit }: Options) => {
    const horizontal = axis === 'top', direction = axis === 'right' ? -1 : 1;
    const shown = preview?.axis === axis ? preview.value : value;
    const bounded = (size: number) => Math.min(limits[1], Math.max(limits[0], size));
    const set = (size: number) => { if (size !== value) onCommit(size); };
    const coordinate = (event: PointerEvent) => horizontal ? event.clientY : event.clientX;
    const draggedSize = (event: PointerEvent) => {
      const active = drag.current;
      if (!active || active.pointerId !== event.pointerId || active.axis !== axis) return;
      return bounded(active.origin + (coordinate(event) - active.start) * direction * 100 / active.extent);
    };
    return <div key={axis} className={`editor-panel-split ${className}`} role="separator" tabIndex={0} aria-label={label}
      aria-orientation={horizontal ? 'horizontal' : 'vertical'} aria-valuemin={limits[0]} aria-valuemax={limits[1]} aria-valuenow={Math.round(shown)} aria-valuetext={`${Math.round(shown)}%`}
      data-split-active={preview?.axis === axis || undefined} title={`拖动或按${horizontal ? '上下' : '左右'}方向键调整；Esc 取消拖动，Home 或双击恢复默认。仅保存到本机。`}
      onDoubleClick={() => set(initial)}
      onBlur={event => { if (drag.current?.element === event.currentTarget) finish(); }}
      onKeyDown={event => {
        if (event.ctrlKey || event.altKey || event.metaKey || event.nativeEvent.isComposing) return;
        const delta = event.key === (horizontal ? 'ArrowDown' : 'ArrowRight') ? 2 : event.key === (horizontal ? 'ArrowUp' : 'ArrowLeft') ? -2 : 0;
        if (!delta && event.key !== 'Home') return;
        event.preventDefault(); event.stopPropagation();
        if (!drag.current) set(event.key === 'Home' ? initial : bounded(value + delta * direction));
      }}
      onPointerDown={event => {
        if (!root.current || event.button !== 0 || !event.isPrimary || drag.current) return;
        event.preventDefault();
        const element = event.currentTarget;
        element.focus({ preventScroll: true });
        element.setPointerCapture(event.pointerId);
        const bounds = root.current.getBoundingClientRect();
        drag.current = { element, axis, pointerId: event.pointerId, start: coordinate(event), origin: value, extent: Math.max(1, (horizontal ? bounds.height : bounds.width) - gutter) };
      }}
      onPointerMove={event => {
        const size = draggedSize(event);
        if (size !== undefined) setPreview(previous => size === value ? undefined : previous?.axis === axis && previous.value === size ? previous : { axis, value: size });
      }}
      onPointerUp={event => {
        const size = draggedSize(event);
        if (size === undefined) return;
        finish(); set(size);
      }} />;
  };
  return { root, preview, divider };
}
