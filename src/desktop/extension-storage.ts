import path from 'node:path';
import { assetFiles, type Project } from '../core/model';
import type { ExtensionStorageInfo } from '../core/bridge';
import { isExtensionMediaPath } from '../core/extension-package';
import { verifyProjectExtensionMedia } from './extension-library';
import { resolveResourcePath } from './resource-paths';

export async function inspectExtensionStorage(project: Project, projectRoot: string, directory: string, packageId?: string): Promise<ExtensionStorageInfo> {
  const installed = project.extensions?.installed.filter(item => !packageId || item.id === packageId) ?? [];
  if (packageId && !installed.length) throw new Error('此作品没有使用这个扩展。');
  const resources = installed.flatMap(item => item.resources);
  const ownedIds = new Set(resources.filter(resource => resource.kind === 'asset').map(resource => resource.projectId));
  const files = new Set([
    ...resources.flatMap(resource => resource.kind === 'asset' ? assetFiles(resource.baseline) : []),
    ...project.assets.filter(asset => !packageId || ownedIds.has(asset.id)).flatMap(assetFiles),
  ].filter(isExtensionMediaPath));
  const result: ExtensionStorageInfo = { directory, localFiles: 0, sharedFiles: 0, problems: [] };
  for (const relative of files) {
    try {
      await verifyProjectExtensionMedia(projectRoot, [relative]);
      const resolved = resolveResourcePath(projectRoot, relative);
      const distance = path.relative(path.resolve(projectRoot), resolved);
      if (distance !== '..' && !distance.startsWith('..' + path.sep) && !path.isAbsolute(distance)) result.localFiles++;
      else result.sharedFiles++;
    } catch (error) {
      result.problems.push(error instanceof Error ? error.message : String(error));
    }
  }
  return result;
}
