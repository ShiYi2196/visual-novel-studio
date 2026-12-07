import { galleryEntries, galleryUnlockCondition } from '../../src/core/gallery';
import type { Project } from '../../src/core/model';
import { managedUiListFormat, requireProjectFormat } from '../../src/core/project-format';
import { resolveUiControllerPage } from '../../src/core/ui-controller-routes';
import { managedListDescendants } from '../../src/core/ui-managed-list';
import { buildManagedUiList } from '../../src/core/ui-managed-list-build';

export function migrateAihongCollection(project: Project, kind: 'gallery' | 'music') {
  const id = kind === 'gallery' ? 'ai_gallery_items' : 'ai_musicroom_items';
  const widget = project.ui.components.find(component => component.id === id);
  const host = project.ui.components.find(component => component.id === widget?.objectId && component.objectRoot);
  if (!widget?.list || !host || host.scriptBehaviors?.some(behavior => behavior.builtin?.list)) return [];
  const projected = resolveUiControllerPage(project, project.ui.components.filter(component => component.page === widget.page), `ui:${widget.page}`).components.find(component => component.id === widget.id);
  if (projected?.kind !== (kind === 'gallery' ? 'galleryGrid' : 'musicTrackList')) return [];
  const groups = kind === 'gallery' ? galleryEntries(project, projected) : [];
  const entries = kind === 'gallery' ? groups.filter(group => group.assetIds.length).map(group => ({ id: group.id, label: group.name, variants: group.assetIds, thumbnailAssetId: group.thumbnailAssetId }))
    : (projected.list?.assetIds ?? []).map(assetId => ({ id: assetId, assetId }));
  if (!entries.length) return [];
  let sequence = 0;
  const nodes = buildManagedUiList(project, host, kind, entries, { makeId: prefix => `${id}_${prefix}_${++sequence}`, columns: widget.list.columns, rows: widget.list.rows });
  const list = host.scriptBehaviors!.find(behavior => behavior.builtin?.list)!.builtin!.list!;
  list.legacyWidgetId = id;
  list.cells = [];
  const retainedIds = new Set(managedListDescendants(nodes, list.templateRootId).map(part => part.id));
  retainedIds.add(list.viewportId);
  const retained = nodes.filter(node => retainedIds.has(node.id));
  for (const part of retained) if (part.id === list.viewportId || part.id === list.templateRootId) {
    part.visible = false;
    part.editor = { ...part.editor, hidden: true };
  }
  list.chrome = {};
  const existing = new Set(project.ui.components.map(component => component.id));
  if (retained.some(node => existing.has(node.id))) throw new Error('哀鸿鉴赏名单对象标识已占用。');
  delete widget.list.assetIds;
  if (widget.list.galleryGroups) widget.list.galleryGroups = groups.filter(group => group.assetIds.some(assetId => !!galleryUnlockCondition(widget, group, assetId)));
  project.ui.components.push(...retained);
  requireProjectFormat(project, managedUiListFormat);
  return retained.map(node => node.id);
}
