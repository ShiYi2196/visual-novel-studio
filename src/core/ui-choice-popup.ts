export interface UiChoicePopupRect { left: number; top: number; width: number; height: number }

export function uiChoicePopupRect(anchor: UiChoicePopupRect, itemHeight: number, count: number, viewport: { width: number; height: number }, padding = 4): UiChoicePopupRect {
  const margin = 8;
  const width = Math.max(1, Math.min(anchor.width, viewport.width - margin * 2));
  const height = Math.max(1, Math.min(Math.max(1, count) * itemHeight + padding * 2, viewport.height - margin * 2));
  const below = anchor.top + anchor.height;
  return { left: Math.max(margin, Math.min(anchor.left, viewport.width - width - margin)), top: Math.max(margin, Math.min(below + height <= viewport.height - margin ? below : anchor.top - height, viewport.height - height - margin)), width, height };
}
