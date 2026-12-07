import type { Project } from './model';

export interface AssetRelocation { assetId: string; files: Record<string, string>; materialized?: Record<string, string> }

/** Disk locations are bookkeeping, not a new undo step or a story edit. */
export function relocateProjectAssets(project: Project, relocations: AssetRelocation[]): Project {
  if (!relocations.length) return project;
  const byId = new Map(relocations.map(item => [item.assetId, item]));
  let changed = false;
  const assets = project.assets.map(asset => {
    const relocation = byId.get(asset.id);
    if (!relocation) return asset;
    const { files, materialized } = relocation;
    const mapped = (value: string) => files[value] ?? value;
    const next = { ...asset, path: mapped(asset.path), ...(asset.spine ? { spine: { ...asset.spine, atlasPath: mapped(asset.spine.atlasPath), pages: asset.spine.pages.map(page => ({ ...page, path: mapped(page.path) })) } } : {}) };
    if (materialized) {
      const bindings = Object.entries(asset.externalFiles ?? {});
      if (bindings.every(([relative, source]) => materialized[relative] === source)) delete next.externalFiles;
      if (asset.externalPath === materialized[asset.path]) delete next.externalPath;
    }
    if (JSON.stringify(next) === JSON.stringify(asset)) return asset;
    changed = true; return next;
  });
  return changed ? { ...project, assets } : project;
}
