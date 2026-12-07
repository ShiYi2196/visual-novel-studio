import type { ExtensionSource } from './extension-package';
import type { ContentItem } from './content-browser';
import type { ContentPackage, ContentPackageCatalog } from './content-packages';
import { officialBaseResources } from './official-base-resources';

export const officialBaseBrowserId = 'builtin:studio.base';
const prefix = officialBaseBrowserId + '/';
export const officialBaseContentKey = (key: string) => prefix + key;
export const officialBaseSourceKey = (key: string) => key.startsWith(prefix) ? key.slice(prefix.length) : undefined;

export function withOfficialBaseCatalog(catalog: ContentPackageCatalog, source?: ExtensionSource): ContentPackageCatalog {
  if (!source) return catalog;
  const resources = officialBaseResources(source);
  const locations = new Map<string, string>();
  const folders: ContentPackage['folders'] = new Map();
  const graphPreviews = new Map(catalog.graphPreviews);
  const items = resources.map(resource => {
    const folderId = JSON.stringify([resource.kind]);
    folders.set(folderId, { id: folderId, name: resource.kind });
    const key = officialBaseContentKey(resource.key);
    locations.set(key, folderId);
    const graph = source.project.blueprints.find(graph => graph.id === resource.id);
    if (graph) graphPreviews.set(key, { graph, packageName: '内置', pageNames: ['组件源码'] });
    return { key, id: resource.id, name: resource.name, kind: resource.kind === '预制体' ? 'prefab' : resource.kind === '组件' ? 'component' : 'blueprint',
      detail: [resource.implementation, resource.description].filter(Boolean).join(' · '), readOnly: true } satisfies ContentItem;
  });
  const entry: ContentPackage = {
    record: { id: officialBaseBrowserId, name: '内置', version: source.manifest.version, manifest: source.manifest },
    readOnly: true, items, folders, locations, secondaryLocations: new Map(), originalPaths: new Map(),
    pages: 0, components: resources.filter(item => item.kind === '组件').length, themes: 0, flowStyles: 0,
  };
  const sources = new Map(catalog.sources);
  for (const item of items) sources.set(item.key, [entry.record]);
  return { ...catalog, items: [...catalog.items, ...items], packages: [entry, ...catalog.packages], sources, graphPreviews };
}
