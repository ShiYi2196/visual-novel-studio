import { useEffect, type RefObject } from 'react';

/** Consume a wheel gesture in the popup, not in the editor behind it: it scrolls the list like its scrollbar. */
export function useMenuWheel(ref: RefObject<HTMLElement | null>, scrollSelector: string) {
  useEffect(() => {
    const element = ref.current; if (!element) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault(); event.stopPropagation();
      const list = element.querySelector<HTMLElement>(scrollSelector);
      if (list) list.scrollTop += event.deltaY * (event.deltaMode === 1 ? 24 : event.deltaMode === 2 ? list.clientHeight : 1);
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [ref, scrollSelector]);
}
export const moveMenuIndex = (index: number, direction: number, length: number) => length ? (index + direction + length) % length : 0;

export function moveMenuGeometry(elements: readonly HTMLElement[], index: number, key: string): number {
  const current = elements[index]?.getBoundingClientRect();
  if (!current || !/^Arrow(?:Up|Down|Left|Right)$/.test(key)) return index;
  const horizontal = key === 'ArrowLeft' || key === 'ArrowRight';
  const positive = key === 'ArrowDown' || key === 'ArrowRight';
  const origin = horizontal ? current.left + current.width / 2 : current.top + current.height / 2;
  const crossOrigin = horizontal ? current.top + current.height / 2 : current.left + current.width / 2;
  const candidates = elements.flatMap((element, position) => {
    if (position === index) return [];
    const rect = element.getBoundingClientRect(), coordinate = horizontal ? rect.left + rect.width / 2 : rect.top + rect.height / 2;
    const distance = (coordinate - origin) * (positive ? 1 : -1);
    const crossDistance = Math.abs((horizontal ? rect.top + rect.height / 2 : rect.left + rect.width / 2) - crossOrigin);
    if (distance <= 1 || horizontal && crossDistance > Math.max(current.height, rect.height) / 2) return [];
    return [{ position, distance, crossDistance }];
  });
  candidates.sort((left, right) => left.distance - right.distance || left.crossDistance - right.crossDistance);
  const nearest = candidates[0];
  if (!nearest) return index;
  return candidates.filter(candidate => Math.abs(candidate.distance - nearest.distance) < 2).sort((left, right) => left.crossDistance - right.crossDistance)[0].position;
}
