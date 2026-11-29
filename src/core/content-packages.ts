import type { BlueprintGraph, Project } from './model';
import { assetCategoryNames, inferAssetCategory } from './asset-library';
import { contentKindNames, projectContent, type ContentItem } from './content-browser';
import { packageGraphKey, packagePageGraphs, type PackageGraphPreview } from './content-package-page-graphs';
import { queryContent } from './content-query';
import { extensionMediaPath, isExtensionMediaPath } from './extension-package';
import { packagePathProblem, type InstalledExtension } from './extension-state';
import { projectGraphs } from './project-resources';

export type ContentSource = 'project' | 'packages';
export interface PackageContentFolder { id: string; name: string; parentId?: string }
export interface ContentPackage {
  record: InstalledExtension;
  items: ContentItem[];
  folders: Map<string, PackageContentFolder>;
  locations: Map<string, string>;
  secondaryLocations: Map<string, string[]>;
  originalPaths: Map<string, string[]>;
  pages: number;
  components: number;
  themes: number;
  flowStyles: number;
}
export interface ContentPackageCatalog {
  items: ContentItem[];
  packages: ContentPackage[];
  sources: Map<string, InstalledExtension[]>;
  projectItems: ContentItem[];
  graphPreviews: Map<string, PackageGraphPreview>;
}

export function packageFolderTrail(entry: ContentPackage | undefined, folderId?: string): PackageContentFolder[] {
  const trail: PackageContentFolder[] = [];
  let folder = folderId ? entry?.folders.get(folderId) : undefined;
  while (folder) {
    trail.unshift(folder);
    folder = folder.parentId ? entry?.folders.get(folder.parentId) : undefined;
  }
  return trail;
}

export function packageItemFolders(entry: ContentPackage, key: string) {
  const primary = entry.locations.get(key);
  return primary ? [primary, ...(entry.secondaryLocations.get(key) ?? [])] : [];
}

function packageAssetFolders(asset: Project['assets'][number], paths: string[]) {
  const category = asset.category && asset.category !== 'other' ? asset.category : inferAssetCategory({ ...asset, sourcePath: paths.length === 1 ? paths[0] : asset.path });
  const parts = paths.length === 1 ? paths[0].split('/').slice(0, -1) : [];
  if (/^(assets?|media|资源|素材)$/i.test(parts[0] ?? '')) parts.shift();
  return parts.length ? parts : [category === 'other' ? contentKindNames[asset.kind] : assetCategoryNames[category]];
}

const graphTypeFolder = (graph: BlueprintGraph, item: ContentItem) =>
  item.kind === 'timeline' || graph.kind === 'effect' ? '演出' : graph.componentDefinition ? '组件' : graph.script ? '脚本' : '蓝图';

export function contentPackageCatalog(project: Project, items = projectContent(project)): ContentPackageCatalog {
  const byKey = new Map(items.map(item => [item.key, item]));
  const graphs = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  const sources = new Map<string, InstalledExtension[]>();
  const graphPreviews = new Map<string, PackageGraphPreview>();
  const packages = (project.extensions?.installed ?? []).map(record => {
    const folders = new Map<string, PackageContentFolder>(), locations = new Map<string, string>(), originalPaths = new Map<string, string[]>();
    const secondaryLocations = new Map<string, string[]>();
    const pageGraphs = packagePageGraphs(record);
    const packageItems = new Map<string, ContentItem>();
    const files = new Map<string, string[]>();
    for (const file of record.manifest.files) {
      const stored = extensionMediaPath(file.sha256, file.path);
      const matches = files.get(stored);
      if (matches) matches.push(file.path); else files.set(stored, [file.path]);
      files.set(file.path, [file.path]);
    }
    const add = (item: ContentItem, parts: string[]) => {
      const path: string[] = [];
      let parentId: string | undefined;
      for (const name of parts) {
        path.push(name);
        const id = JSON.stringify(path);
        if (!folders.has(id)) folders.set(id, { id, name, parentId });
        parentId = id;
      }
      if (parentId) {
        const primary = locations.get(item.key), secondary = secondaryLocations.get(item.key) ?? [];
        if (!primary) locations.set(item.key, parentId);
        else if (primary !== parentId && !secondary.includes(parentId)) secondaryLocations.set(item.key, [...secondary, parentId]);
      }
      packageItems.set(item.key, item);
    };
    const liveGraph = (id: string) => byKey.get('blueprint:' + id) ?? byKey.get('timeline:' + id);
    for (const resource of record.resources) {
      if (resource.kind === 'asset') {
        const item = byKey.get('asset:' + resource.projectId);
        if (item) {
          const path = resource.baseline.path.replaceAll('\\', '/');
          const paths = files.get(path) ?? (!isExtensionMediaPath(path) && !packagePathProblem(path) ? [path] : []);
          originalPaths.set(item.key, paths);
          add(item, packageAssetFolders(resource.baseline, paths));
        }
      } else if (resource.kind === 'prefab') {
        const item = byKey.get('prefab:' + resource.projectId);
        if (item) add(item, ['控件预制体']);
      } else if (resource.kind === 'blueprint' && !pageGraphs.has(resource.projectId)) {
        const item = liveGraph(resource.projectId);
        if (item && !locations.has(item.key)) add(item, [graphTypeFolder(graphs.get(resource.projectId) ?? resource.baseline, item)]);
      }
    }
    for (const [id, preview] of pageGraphs) {
      const item = liveGraph(id) ?? byKey.get(packageGraphKey(record.id, id));
      if (!item) continue;
      if (item.readOnly) graphPreviews.set(item.key, preview);
      for (const pageName of preview.pageNames) add(item, [graphTypeFolder(graphs.get(id) ?? preview.graph, item), '页面逻辑', pageName]);
    }
    for (const key of packageItems.keys()) sources.set(key, [...(sources.get(key) ?? []), record]);
    return {
      record,
      items: [...packageItems.values()], folders, locations, secondaryLocations, originalPaths,
      pages: record.resources.filter(resource => resource.kind === 'page').length,
      components: record.resources.filter(resource => resource.kind === 'blueprint' && !!resource.baseline.componentDefinition).length,
      themes: record.resources.filter(resource => resource.kind === 'theme').length,
      flowStyles: record.resources.filter(resource => resource.kind === 'flowStyle').length,
    };
  });
  const folderIds = new Set(project.contentBrowser?.folders.map(folder => folder.id) ?? []);
  const assignments = project.contentBrowser?.assignments ?? {};
  return { items, packages, sources, graphPreviews, projectItems: items.filter(item => !item.readOnly && (!sources.has(item.key) || folderIds.has(assignments[item.key]))) };
}

export function queryContentPackages(project: Project, items: ContentItem[], options: Parameters<typeof queryContent>[2] & {
  source: ContentSource;
  packageId?: string;
  packageFolderId?: string;
  catalog?: ContentPackageCatalog;
}) {
  const catalog = options.catalog ?? contentPackageCatalog(project, items);
  const normalized = options.query.trim();
  const searchText = normalized ? new Map(options.searchText) : undefined;
  if (searchText) for (const entry of catalog.packages) for (const item of entry.items) {
    const text = searchText.get(item.key) ?? `${item.name} ${item.callName ?? ''} ${item.detail} ${item.path ?? ''} ${contentKindNames[item.kind]}`;
    const paths = packageItemFolders(entry, item.key).map(id => packageFolderTrail(entry, id).map(folder => folder.name).join('/'));
    searchText.set(item.key, `${text} 扩展包/${entry.record.name} ${entry.record.id} ${entry.record.version} ${entry.originalPaths.get(item.key)?.join(' ') ?? ''} ${paths.join(' ')}`);
  }
  const global = queryContent(project, catalog.items, { ...options, searchText });
  if (options.scope !== 'folder') return global;
  if (options.source === 'packages') {
    const entry = catalog.packages.find(item => item.record.id === options.packageId);
    if (!entry) return { ...global, visible: [], childFolders: [] };
    const here = options.packageFolderId || undefined;
    const matching = global.matching.filter(item => entry.locations.has(item.key));
    const matchedFolders = new Set(matching.flatMap(item => packageItemFolders(entry, item.key).flatMap(id => packageFolderTrail(entry, id).map(folder => folder.id))));
    return { ...global, visible: here ? matching.filter(item => packageItemFolders(entry, item.key).includes(here)) : [],
      childFolders: [...entry.folders.values()].filter(folder => folder.parentId === here && (!normalized && !options.kinds.length || matchedFolders.has(folder.id))) };
  }
  return { ...queryContent(project, catalog.projectItems, { ...options, searchText }), matching: global.matching };
}
