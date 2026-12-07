import type { UiHierarchyRow } from './ui-hierarchy';
import { uiComponentHasRegion } from './ui-component-region';
import { uiObjectComponentHasInput } from './ui-object-projection';
import { uiRectPolygon, uiTransformPoint } from './ui-layout';

export function uiComponentRegionGuides(rows: readonly UiHierarchyRow[], selectedIds: readonly string[], activeId?: string) {
  if (selectedIds.length !== 1) return [];
  const selected = rows.find(row => row.component.id === selectedIds[0]);
  if (!selected?.visible) return [];
  const ownerId = selected.component.objectId ?? selected.component.id;
  const active = rows.find(row => row.component.id === activeId && row.component.objectId === ownerId);
  const focusedId = active?.component.id ?? (selected.component.objectId ? selected.component.id : undefined);
  return rows.flatMap(row => {
    const component = row.component, geometry = row.geometry;
    if (!row.visible || !geometry || component.objectId !== ownerId || !uiComponentHasRegion(component)
      || component.region?.mode !== 'custom' && component.id !== focusedId) return [];
    const outline = uiRectPolygon({ x: 0, y: 0, width: geometry.width, height: geometry.height }).map(point => uiTransformPoint(geometry.renderMatrix, point));
    return [{ component, outline, visibleOutline: geometry.visiblePolygon, width: geometry.width, height: geometry.height,
      active: component.id === focusedId, input: uiObjectComponentHasInput(component), clipped: geometry.clippedOut }];
  });
}
