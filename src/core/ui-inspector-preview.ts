import type { UiButtonState, UiComponent } from './model';
import { uiSubtreeIds, type UiHierarchyRow } from './ui-hierarchy';
import { uiPolygonBounds } from './ui-layout';
import type { UiPropertyControlSnapshot } from './ui-property-control-snapshot';

const sampleKinds: ReadonlySet<UiComponent['kind']> = new Set(['panel', 'button', 'text', 'image', 'progress', 'chapterTitle', 'preference', 'preferenceChoice']);

export function hasInspectorSample(component: UiComponent) {
  return sampleKinds.has(component.kind);
}

export function uiDesignPreviewState(requested: UiButtonState, component: UiComponent, values: UiPropertyControlSnapshot['values'] | undefined, actionAvailable: boolean): UiButtonState {
  if (component.disabled || !actionAvailable || values?.enabled === false) return 'disabled';
  if (requested === 'disabled' && values?.enabled !== true) return 'disabled';
  if (values?.selected === true) return 'selected';
  if (requested === 'disabled' || requested === 'selected' && values?.selected === false) return 'idle';
  return requested;
}

export function inspectorPreviewSubtree(rows: readonly UiHierarchyRow[], id: string) {
  const ids = uiSubtreeIds(rows.map(row => row.component), id);
  return rows.filter(row => ids.has(row.component.id));
}

export function inspectorPreviewFrame(subtree: readonly UiHierarchyRow[], id: string, whole: boolean) {
  const visible = subtree.filter(row => (whole || row.component.id === id || row.component.objectId === id) && row.visible && row.geometry && !row.geometry.clippedOut);
  const rows = visible.filter(row => hasInspectorSample(row.component));
  const bounds = uiPolygonBounds(rows.flatMap(row => row.geometry!.visiblePolygon));
  return { rows, bounds, omitted: visible.length - rows.length };
}
