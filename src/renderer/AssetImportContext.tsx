import { createContext } from 'react';
import type { AssetImportOptions } from '../core/bridge';
import type { Asset, Project } from '../core/model';
import { projectAssetRootId, type DiscoveredAssets } from '../core/asset-library';

export const AssetImportContext = createContext<((options: AssetImportOptions) => Promise<Asset | undefined>) | undefined>(undefined);

/** Merge imported resources only; a file dialog must not overwrite concurrent edits. */
export function mergeImportedAssets(project: Project, imported: DiscoveredAssets, submitted?: DiscoveredAssets) {
  const ids = new Set(project.assets.map(asset => asset.id));
  const added = imported.assets.filter(asset => !ids.has(asset.id));
  project.assets.push(...added);
  if (imported.contentBrowser && added.length) {
    const target = project.contentBrowser ??= { folders: [], assignments: {}, favorites: [] };
    const folders = new Set(target.folders.map(folder => folder.id));
    const source = new Map(imported.contentBrowser.folders.map(folder => [folder.id, folder]));
    const previous = new Set(submitted?.contentBrowser?.folders.map(folder => folder.id));
    const attach = (id: string, visiting: Set<string>): boolean => {
      if (folders.has(id)) return true;
      const folder = source.get(id);
      if (!folder || previous.has(id) || visiting.has(id)) return false;
      visiting.add(id);
      if (folder.parentId && !attach(folder.parentId, visiting)) return false;
      target.folders.push(folder); folders.add(id); return true;
    };
    for (const asset of added) {
      const key = 'asset:' + asset.id, folder = imported.contentBrowser.assignments[key];
      if (folder === projectAssetRootId || folder && attach(folder, new Set())) target.assignments[key] = folder;
    }
  }
}
