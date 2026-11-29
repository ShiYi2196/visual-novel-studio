import { promises as fs } from 'node:fs';
import type { Project } from '../core/model';
import { assetFiles } from '../core/model';
import { isExtensionMediaPath } from '../core/extension-package';
import { planExtension, type ExtensionCommand, type ExtensionManifest } from '../core/extensions';
import { sameProjectValue } from '../core/project-history';
import { requireProjectFormat } from '../core/project-format';
import { ExtensionLibrary, verifyProjectExtensionMedia } from './extension-library';
import { checkResourceLinksAsync } from './asset-local-path';
import { containedPath, parseProject } from './project-store';
import { isResolvedSharedMedia, resolveIndependentSharedExtensionMedia, resolveSharedExtensionMedia } from './shared-extension-media';

export async function prepareExtensionDraft(project: Project, command: ExtensionCommand, library: ExtensionLibrary, manifest?: ExtensionManifest, projectRoot?: string, ensureLibrary?: () => Promise<void>) {
  if (manifest) await ensureLibrary?.();
  const source = manifest && await library.source(manifest.id, manifest.version);
  if (source && !sameProjectValue(source.manifest, manifest)) throw new Error('扩展来源或版本已变化，请刷新影响预览。');
  const plan = planExtension(project, command, source);
  if (!plan.canApply || !plan.changed || !plan.candidate) throw new Error(plan.problems.join('\n') || '此扩展操作没有可应用的更改，请重新核对。');
  const candidate = parseProject(plan.candidate).project;
  const media = new Set([
    ...candidate.assets.flatMap(assetFiles),
    ...(candidate.extensions?.installed.flatMap(item => item.resources.flatMap(resource => resource.kind === 'asset' ? assetFiles(resource.baseline) : [])) ?? []),
  ].filter(isExtensionMediaPath));
  if (!manifest && media.size) {
    const available = await Promise.all([...media].map(async relative => {
      if (projectRoot) {
        const file = containedPath(projectRoot, relative);
        await checkResourceLinksAsync(file);
        try { await fs.lstat(file); return true; }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      }
      return !!resolveIndependentSharedExtensionMedia(relative);
    }));
    if (available.includes(false)) await ensureLibrary?.();
  }
  if (manifest) await library.prepareShared(manifest, media);
  if (projectRoot) await verifyProjectExtensionMedia(projectRoot, [...media]);
  else for (const relative of media) {
    if (!resolveSharedExtensionMedia(relative)) throw new Error(`缺少扩展素材，请先在本机包库补齐对应版本：${relative}`);
  }
  if ([...media].some(relative => !projectRoot || isResolvedSharedMedia(projectRoot, relative))) requireProjectFormat(candidate, 10);
  return { project: candidate, message: '扩展更改已应用，可撤销；作品尚未保存。' };
}
