import type { TextPresentation, TextPresentationStyle } from './model';
import { defaultScreenPlacement, screenTextPlacement, textPlacementNames } from './text-presentation';

export const screenTextShortcuts = [
  { name: textPlacementNames.dialogue, placement: 'dialogue' },
  { name: '上方', placement: 'screen', y: .18 },
  { name: '居中', placement: 'screen', y: defaultScreenPlacement.y },
  { name: '下方字幕', placement: 'screen', y: .82 },
] as const;

type ScreenTextShortcut = typeof screenTextShortcuts[number];
export type ScreenTextPlacement = ReturnType<typeof screenTextPlacement>;
export type ScreenTextDrag = 'move' | 'left' | 'right';

export function matchesScreenTextShortcut(effective: TextPresentationStyle, shortcut: ScreenTextShortcut) {
  if (shortcut.placement === 'dialogue') return effective.placement !== 'screen';
  const place = screenTextPlacement(effective);
  return effective.placement === 'screen' && place.x === defaultScreenPlacement.x && place.y === shortcut.y;
}

export function applyScreenTextShortcut(current: TextPresentation, effective: TextPresentationStyle, shortcut: ScreenTextShortcut): TextPresentation {
  if (matchesScreenTextShortcut(effective, shortcut)) return current;
  if (shortcut.placement === 'dialogue') return { ...current, placement: 'dialogue' };
  const next: TextPresentation = { ...current, placement: 'screen', x: defaultScreenPlacement.x, y: shortcut.y };
  if (current.width === undefined && effective.width === undefined) next.width = defaultScreenPlacement.width;
  return next;
}

export function dragScreenText(start: ScreenTextPlacement, mode: ScreenTextDrag, horizontal: number, vertical: number, altKey: boolean): Partial<ScreenTextPlacement> | undefined {
  if (mode !== 'move') {
    if (!horizontal) return;
    const width = Math.max(.05, +(start.width + (mode === 'right' ? 2 : -2) * horizontal).toFixed(4));
    return width === start.width ? undefined : { width };
  }
  const move = (origin: number, delta: number) => {
    if (delta === 0) return origin;
    const value = origin + delta;
    const centre = defaultScreenPlacement.x;
    return !altKey && Math.abs(value - centre) < .012 ? centre : +value.toFixed(4);
  };
  const nextX = move(start.x, horizontal), nextY = move(start.y, vertical);
  if (nextX === start.x && nextY === start.y) return;
  return { ...(nextX !== start.x && { x: nextX }), ...(nextY !== start.y && { y: nextY }) };
}

export function nudgeScreenText(place: ScreenTextPlacement, key: string, shiftKey: boolean): Partial<ScreenTextPlacement> | undefined {
  const step = shiftKey ? .05 : .005;
  switch (key) {
    case 'ArrowLeft': return { x: +(place.x - step).toFixed(6) };
    case 'ArrowRight': return { x: +(place.x + step).toFixed(6) };
    case 'ArrowUp': return { y: +(place.y - step).toFixed(6) };
    case 'ArrowDown': return { y: +(place.y + step).toFixed(6) };
  }
}
