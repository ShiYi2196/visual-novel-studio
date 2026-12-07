import type { EditorLayoutState } from '../core/editor-layout';

export type UiDockSlot = keyof EditorLayoutState['ui']['panels'];

export function uiDockGrid(layout: EditorLayoutState['ui'], options: { hiddenSlot?: UiDockSlot; autoBottom: boolean; compactBottom?: number }) {
  const collapsedSlot = layout.inspectorCollapsed ? (['left', 'top', 'bottom', 'right'] as const).find(slot => layout.panels[slot] === 'inspector') : undefined;
  const side = (slot: 'left' | 'right') => options.hiddenSlot === slot ? '0px 0px' : collapsedSlot === slot ? slot === 'left' ? '34px 0px' : '0px 34px' : slot === 'left' ? `${layout.left}fr 6px` : `6px ${layout.right}fr`;
  const gridTemplateColumns = `${side('left')} ${100 - layout.left - layout.right}fr ${side('right')}`;
  const gridTemplateRows = collapsedSlot === 'top' ? '34px 0px minmax(0,1fr)'
    : collapsedSlot === 'bottom' ? 'minmax(0,1fr) 0px 34px'
    : options.hiddenSlot === 'top' ? '0px 0px minmax(0,1fr)'
    : options.hiddenSlot === 'bottom' ? 'minmax(0,1fr) 0px 0px'
    : options.autoBottom ? 'minmax(150px, 1fr) 6px max-content'
    : options.compactBottom ? `minmax(150px, 1fr) 6px ${options.compactBottom}px`
    : `minmax(150px, ${layout.top}fr) 6px minmax(120px, ${100 - layout.top}fr)`;
  const dividerVisible = (axis: 'left' | 'right' | 'top') => axis === 'top'
    ? ![options.hiddenSlot, collapsedSlot].some(slot => slot === 'top' || slot === 'bottom')
    : options.hiddenSlot !== axis && collapsedSlot !== axis;
  return { collapsedSlot, style: { gridTemplateColumns, gridTemplateRows }, dividerVisible };
}
