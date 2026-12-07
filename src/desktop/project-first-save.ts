import path from 'node:path';
import { assetFiles, type Project } from '../core/model';
import type { ProjectDiskRevision } from '../core/bridge';
import { verifyProjectExtensionMedia } from './extension-library';
import { saveProject, type ProjectSaveOptions } from './project-store';

export async function saveNewProject(file: string, project: Project, expectedRevision?: ProjectDiskRevision | null, portable = false, managedSourceDirectory?: ProjectSaveOptions['managedSourceDirectory']) {
  const root = path.dirname(file);
  const media = new Set([
    ...project.assets.flatMap(asset => assetFiles(asset).filter(relative => !asset.externalFiles?.[relative] && !(relative === asset.path && asset.externalPath))),
    ...(project.extensions?.installed.flatMap(extension => extension.resources.flatMap(resource => resource.kind === 'asset' ? assetFiles(resource.baseline) : [])) ?? []),
  ]);
  const verify = () => verifyProjectExtensionMedia(root, media);
  await verify();
  return saveProject(file, project, undefined, verify, expectedRevision, undefined, { portable, managedSourceDirectory });
}
