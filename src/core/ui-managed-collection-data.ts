import { effectiveUiComponents, type Project, type UiComponent } from './model';
import { managedListTypes } from './ui-managed-list-schema';

export function managedCollectionMount(project: Partial<Pick<Project, 'ui'>>, widget: UiComponent, components?: readonly UiComponent[]) {
  const kind = widget.kind === 'galleryGrid' ? 'gallery' : widget.kind === 'musicTrackList' ? 'music' : undefined;
  if (!kind || !widget.objectId) return;
  const ui = project.ui;
  const listed = components ?? (ui && (widget.page === 'custom' ? ui.customPages.flatMap(page => page.components) : effectiveUiComponents(ui)));
  const owner = listed?.find(component => component.id === widget.objectId && component.page === widget.page);
  return owner?.scriptBehaviors?.find(behavior => behavior.builtin?.type === managedListTypes[kind] && behavior.builtin.list?.kind === kind && behavior.builtin.list.legacyWidgetId === widget.id);
}

export function managedCollectionItems(project: Partial<Pick<Project, 'ui'>>, widget: UiComponent, components?: readonly UiComponent[]) {
  const mount = managedCollectionMount(project, widget, components);
  return mount?.enabled === false ? [] : mount?.builtin?.list?.items;
}

export function managedMusicCollectionAssetIds(project: Partial<Pick<Project, 'ui'>>, widget: UiComponent, components?: readonly UiComponent[]) {
  return managedCollectionItems(project, widget, components)?.flatMap(item => item.assetId ? [item.assetId] : []) ?? widget.list?.assetIds;
}
