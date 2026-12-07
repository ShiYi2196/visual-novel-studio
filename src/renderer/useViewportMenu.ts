import { useLayoutEffect, useRef } from 'react';
import { viewportMenuPosition } from './menu-position';

export function useViewportMenu(point?: { x: number; y: number }) {
  const menu = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = menu.current;
    if (!point || !element) return;
    const position = () => {
      element.style.boxSizing = 'border-box';
      element.style.maxWidth = 'calc(100vw - 16px)';
      element.style.maxHeight = 'calc(100vh - 16px)';
      element.style.overflowY = 'auto';
      const bounds = element.getBoundingClientRect();
      const next = viewportMenuPosition(point, bounds, { width: innerWidth, height: innerHeight });
      element.style.left = next.left + 'px'; element.style.top = next.top + 'px';
    };
    position();
    const observer = new ResizeObserver(position); observer.observe(element);
    window.addEventListener('resize', position);
    return () => { observer.disconnect(); window.removeEventListener('resize', position); };
  }, [point?.x, point?.y]);
  return menu;
}
