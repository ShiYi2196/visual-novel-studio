import type { UiHierarchyRow } from './ui-hierarchy';
import { uiClipPolygon, uiPolygonBounds, uiRectPolygon, type UiLayoutGeometry } from './ui-layout';
import type { UiTableTemplate } from './ui-table-repeat';

export interface UiCanvasRow extends UiHierarchyRow {
  /** Extra instances are world-space translations of one editable template. */
  tableOffsets?: number[];
  emptyTableTemplate?: boolean;
}

function instanceOffsets(template: UiTableTemplate, owner: UiLayoutGeometry, geometry: UiLayoutGeometry, height: number) {
  const { gap = 0, pageSize } = template.owner.tableRepeat!;
  const stride = (pageSize ? owner.bounds.height : owner.height) + gap;
  const count = Math.min(template.rows.length, pageSize ?? Infinity);
  if (stride <= 0 || count < 2) return;
  // godot-ui-page fits complete owner frames on paged lists. For unpaged
  // lists stage_game_page stops at each layer's own transformed origin.
  const bottom = Math.min(height, ...owner.clipPolygons.map(polygon => Math.max(...polygon.map(point => point.y))));
  const offsets: number[] = [];
  for (let slot = 1; slot < count; slot++) {
    const offset = stride * slot;
    if (pageSize ? owner.bounds.y + owner.bounds.height + offset > bottom + 1e-6 : geometry.renderMatrix[5] + offset >= height) break;
    offsets.push(offset);
  }
  return offsets;
}

/** Match the first Godot page without adding runtime IDs to the authoring hierarchy. */
export function uiCanvasTableRows(rows: UiHierarchyRow[], templates: ReadonlyMap<string, UiTableTemplate> | undefined,
  viewport: { width: number; height: number }): UiCanvasRow[] {
  if (!templates?.size) return rows;
  const byId = new Map(rows.map(row => [row.component.id, row]));
  const hidden = new Set<string>(), emptyHosts = new Set<string>();
  for (const { component } of rows) {
    const control = component.tableControl;
    if (control?.role !== 'empty' || !templates.get(control.ownerId)?.rows.length) continue;
    hidden.add(component.id);
    if (component.objectId) emptyHosts.add(component.objectId);
  }
  // A standalone empty message often covers the second row in the shop preset.
  for (const { component, visible } of rows) {
    if (visible && component.objectId && !hidden.has(component.id)) emptyHosts.delete(component.objectId);
  }
  const canvas = uiRectPolygon({ x: 0, y: 0, width: viewport.width, height: viewport.height });
  return rows.map(row => {
    const { component, geometry } = row;
    if (hidden.has(component.id) || emptyHosts.has(component.id)) return { ...row, visible: false };
    const template = templates.get(component.id);
    if (!template || !row.visible || !geometry || geometry.clippedOut) return row;
    if (!template.rows.length) return template.owner.id === component.id ? { ...row, emptyTableTemplate: true } : row;
    const owner = byId.get(template.owner.id)?.geometry;
    if (!owner) return row;
    const tableOffsets = instanceOffsets(template, owner, geometry, viewport.height);
    if (!tableOffsets?.length) return row;
    // Godot clips the template once before translating its frame. In particular
    // a cropped top edge must not reappear on the second row.
    const visiblePolygon = uiClipPolygon(geometry.visiblePolygon, canvas);
    const bounds = uiPolygonBounds(visiblePolygon);
    if (!bounds.width || !bounds.height) return row;
    if (!geometry.visiblePolygon.some(point => point.y < 0)) return { ...row, tableOffsets };
    return { ...row, tableOffsets, geometry: { ...geometry, visiblePolygon, clipPolygons: [...geometry.clipPolygons, canvas] } };
  });
}
