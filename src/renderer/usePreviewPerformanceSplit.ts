import { useLayoutEffect, useState } from 'react';
import { usePanelSplit } from './usePanelSplit';
import './preview-performance-split.css';

export function usePreviewPerformanceSplit(storageKey: string, initial = 52) {
  const [percent, setPercent] = useState(() => {
    try {
      const stored = localStorage.getItem(storageKey), parsed = Number(stored);
      return stored?.trim() && Number.isFinite(parsed) ? Math.max(20, Math.min(80, parsed)) : initial;
    } catch { return initial; }
  });
  const [size, setSize] = useState({ height: 0, padding: 0 });
  const { root, preview, divider } = usePanelSplit(`${storageKey}/${size.height}`);
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const style = getComputedStyle(element);
      const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      setSize(previous => previous.height === entry.contentRect.height && previous.padding === padding ? previous : { height: entry.contentRect.height, padding });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [root]);
  const available = Math.max(1, size.height - 10);
  const minimumScale = Math.min(1, available / 350);
  const limits: readonly [number, number] = size.height ? [Math.max(20, 200 * minimumScale / available * 100), Math.min(80, 100 - 150 * minimumScale / available * 100)] : [20, 80];
  const bounded = (value: number) => Math.max(limits[0], Math.min(limits[1], value));
  const value = bounded(percent), shown = bounded(preview?.value ?? value);
  return {
    root,
    style: { gridTemplateRows: `minmax(0, ${shown}fr) 10px minmax(0, ${100 - shown}fr)` },
    divider: divider({
      axis: 'top', label: '调整实时预览与演出编辑高度', className: 'preview-performance-divider',
      value, initial: bounded(initial), limits, gutter: 10 + size.padding,
      onCommit: next => {
        setPercent(next);
        try { localStorage.setItem(storageKey, String(next)); } catch { }
      },
    }),
  };
}
