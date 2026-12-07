import type { Condition, GalleryGroup, Project, UiComponent, VariableValue } from './model';
import { matches } from './preview-route';
import { managedCollectionItems } from './ui-managed-collection-data';

/** An explicit empty group list stays empty; absent groups retain flat gallery behavior. */
export function galleryEntries(project: Pick<Project, 'assets'> & Partial<Pick<Project, 'ui'>>, component: UiComponent, pageComponents?: readonly UiComponent[]): GalleryGroup[] {
  const images = project.assets.filter(asset => asset.kind === 'image');
  const imageMap = new Map(images.map(asset => [asset.id, asset]));
  const items = managedCollectionItems(project, component, pageComponents);
  if (items) return items.map(item => {
    const oldGroup = component.list?.galleryGroups?.find(group => group.id === item.id);
    const assetIds = (item.variants ?? []).filter(id => imageMap.has(id));
    const name = item.label ?? imageMap.get(assetIds[0])?.name ?? '图片';
    const thumbnailAssetId = imageMap.has(item.thumbnailAssetId ?? '') ? item.thumbnailAssetId : assetIds[0];
    return { ...oldGroup, id: item.id, name, assetIds, thumbnailAssetId };
  });
  if (component.list?.galleryGroups) return component.list.galleryGroups.map(group => ({
    ...group, assetIds: group.assetIds.filter(id => imageMap.has(id)),
    thumbnailAssetId: imageMap.has(group.thumbnailAssetId ?? '') ? group.thumbnailAssetId : group.assetIds.find(id => imageMap.has(id)),
  }));
  return (component.list?.assetIds ?? images.map(asset => asset.id)).flatMap(id => {
    const asset = imageMap.get(id);
    const unlockWhen = component.list?.galleryUnlockWhen?.[id];
    return asset ? [{ id, name: asset.name, thumbnailAssetId: id, assetIds: [id], ...(unlockWhen ? { unlockWhen } : {}) }] : [];
  });
}

export function galleryRuntimeEntries(project: Pick<Project, 'assets'> & Partial<Pick<Project, 'ui'>>, component: UiComponent, pageComponents?: readonly UiComponent[]) {
  const paths = new Map(project.assets.map(asset => [asset.id, asset.path.replaceAll('\\', '/')]));
  return galleryEntries(project, component, pageComponents).map(group => ({
    id: group.id, name: group.name, thumbnailPath: paths.get(group.thumbnailAssetId ?? ''),
    variants: group.assetIds.map(id => ({ id, path: paths.get(id)!, ...(galleryUnlockCondition(component, group, id) ? { unlockWhen: galleryUnlockCondition(component, group, id) } : {}) })),
  }));
}

export function galleryUnlockCondition(component: UiComponent, group: GalleryGroup, id: string): Condition | undefined {
  return group.variantUnlockWhen?.[id] ?? group.unlockWhen ?? component.list?.galleryUnlockWhen?.[id];
}

export function conditionParameterIds(condition: Condition): string[] {
  return condition.kind === 'compare' ? [condition.variableId] : condition.kind === 'not' ? conditionParameterIds(condition.condition) : [...new Set(condition.conditions.flatMap(conditionParameterIds))];
}

export function galleryUnlockedAssets(component: UiComponent, group: GalleryGroup, unlocks?: readonly string[], values: Record<string, VariableValue> = {}): string[] {
  if (unlocks === undefined) return group.assetIds;
  return group.assetIds.filter(id => {
    const condition = galleryUnlockCondition(component, group, id);
    return condition ? conditionParameterIds(condition).every(id => id in values) && matches(condition, values) : unlocks.includes(id);
  });
}

export function galleryPagination(count: number, activePage = 0, limit = 9) {
  const pages = Math.max(1, count), page = Math.max(0, Math.min(activePage, pages - 1));
  const visible = Math.max(1, Math.min(limit, pages));
  const start = Math.max(0, Math.min(page - Math.floor(visible / 2), pages - visible));
  return { page, overflow: pages > visible, numbers: Array.from({ length: visible }, (_, i) => start + i) };
}
