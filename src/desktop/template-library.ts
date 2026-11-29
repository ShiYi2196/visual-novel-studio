import { createReadStream, createWriteStream, promises as fs } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { assetFiles, createAuthoringProject, makeId, type Project } from '../core/model';
import { relocateProjectAssets } from '../core/asset-relocation';
import { isExtensionMediaPath } from '../core/extension-package';
import { verifyProjectExtensionMedia } from './extension-library';
import { legacyTemplateUiCount, projectFolderName, type ProjectTemplate, type ProjectTemplateInfo, type ProjectTemplateUpgrade } from '../core/project-templates';
import type { ProjectSession } from '../core/bridge';
import { withStoredTextFormat } from '../core/project-format';
import { migrateLegacyUiProject } from '../core/ui-project-migration';
import { atomicWrite, containedPath, loadProject, parseProject, PROJECT_FILENAME, saveProject } from './project-store';
import { networkShare, withProjectAssetFile } from './network-asset-access';
import { copyNetworkFile } from './network-file-reader';
import { resolveResourcePath } from './resource-paths';
import type { LegacyTemplateCompatibilitySources } from './legacy-template-compatibility';

const userId = /^user:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const builtinId = /^builtin:([a-z0-9]+(?:[._-][a-z0-9]+)*)$/;
const legacyTemplateId = 'aihong';
const hungryLambTemplateId = 'builtin:hungry-lamb';
export const retiredBundledTemplateIds = new Set(['studio-neutral', 'studio-wayfarer', 'studio-martial-growth']);
const isLegacyTemplate = (id: unknown) => id === legacyTemplateId || id === `builtin:${legacyTemplateId}`;
const exists = async (file: string) => fs.stat(file).then(stat => stat.isFile()).catch(error => { if (['ENOENT', 'ENOTDIR'].includes(error.code)) return false; throw error; });
function builtinSlug(id: unknown): string | undefined {
  if (typeof id !== 'string' || id.length > 100) return undefined;
  return builtinId.exec(id)?.[1];
}
function localTemplateId(folder: string): ProjectTemplateInfo['id'] | undefined {
  if (folder === legacyTemplateId) return legacyTemplateId;
  if (folder.startsWith('builtin-') && builtinSlug(`builtin:${folder.slice(8)}`)) return `builtin:${folder.slice(8)}`;
  return userId.test(`user:${folder}`) ? `user:${folder}` : undefined;
}
function validName(name: unknown): string {
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 200) throw new Error('请输入 1 到 200 字的名称。');
  return name.trim();
}

/** User templates are complete projects, separate from shipped resources and recent projects. */
export class TemplateLibrary {
  constructor(readonly root: string, readonly bundledRoot: string, readonly compatibilitySources: LegacyTemplateCompatibilitySources = []) {}
  private folder(id: unknown): string {
    if (isLegacyTemplate(id)) return containedPath(this.root, legacyTemplateId);
    const slug = builtinSlug(id);
    if (slug) return containedPath(this.root, `builtin-${slug}`);
    const match = typeof id === 'string' && userId.exec(id);
    if (!match) throw new Error('模板不存在。');
    return containedPath(this.root, match[1]);
  }
  identify(file: string | null): ProjectSession['template'] {
    if (!file) return undefined;
    const relative = path.relative(path.resolve(this.root), path.resolve(file)).replaceAll('\\', '/');
    const [folder, name, extra] = relative.split('/');
    if (extra || name?.toLowerCase() !== PROJECT_FILENAME) return undefined;
    const id = localTemplateId(folder);
    return id ? { id } : undefined;
  }
  private async bundledSources(): Promise<Map<ProjectTemplateInfo['id'], string>> {
    const folders = await fs.readdir(this.bundledRoot, { withFileTypes: true }).catch(error => { if (['ENOENT', 'ENOTDIR'].includes(error.code)) return []; throw error; });
    const sources = new Map<ProjectTemplateInfo['id'], string>();
    for (const folder of folders.sort((left, right) => left.name.localeCompare(right.name, 'en'))) {
      const id = `builtin:${folder.name}` as const;
      if (!folder.isDirectory() || retiredBundledTemplateIds.has(folder.name) || !builtinSlug(id)) continue;
      const directory = containedPath(this.bundledRoot, folder.name);
      if (await exists(path.join(directory, PROJECT_FILENAME))) sources.set(folder.name === legacyTemplateId ? legacyTemplateId : id, directory);
    }
    return sources;
  }
  private async legacySource(): Promise<string | undefined> {
    const sources = [containedPath(this.bundledRoot, legacyTemplateId), this.bundledRoot];
    for (const source of sources) if (await exists(path.join(source, PROJECT_FILENAME))) return source;
  }
  private async source(id: unknown, bundled?: Map<ProjectTemplateInfo['id'], string>): Promise<{ project: Project; directory?: string }> {
    if (id === 'blank') return { project: createAuthoringProject() };
    const local = this.folder(id);
    let directory = local;
    if (!await exists(path.join(local, PROJECT_FILENAME))) {
      const slug = builtinSlug(id);
      if (slug && retiredBundledTemplateIds.has(slug)) throw new Error('此内置模板已撤下。请选择空白项目或可用模板。');
      directory = (isLegacyTemplate(id) ? bundled?.get(legacyTemplateId) ?? await this.legacySource() : (bundled ?? await this.bundledSources()).get(id as ProjectTemplateInfo['id'])) ?? local;
    }
    // New projects use the saved template. Recovery drafts are only opened for editing.
    const project = parseProject(JSON.parse(await fs.readFile(path.join(directory, PROJECT_FILENAME), 'utf8'))).project;
    return { project, directory };
  }
  async list(): Promise<ProjectTemplateInfo[]> {
    const folders = await fs.readdir(this.root, { withFileTypes: true }).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
    const bundled = await this.bundledSources();
    const ids = new Set(bundled.keys());
    for (const folder of folders) {
      const id = folder.isDirectory() ? localTemplateId(folder.name) : undefined;
      if (!id || (isLegacyTemplate(id) && id !== legacyTemplateId)) continue;
      if (!ids.has(id) && (id === legacyTemplateId || id === hungryLambTemplateId)) {
        const file = path.join(this.folder(id), PROJECT_FILENAME);
        if (!await exists(file) && !await exists(file + '.autosave') && !await exists(file + '.previous')) continue;
      }
      ids.add(id);
    }
    return Promise.all([...ids].map(async id => {
      const customized = await exists(path.join(this.folder(id), PROJECT_FILENAME));
      const slug = builtinSlug(id), retired = !!slug && retiredBundledTemplateIds.has(slug);
      const builtin = (id === legacyTemplateId || !!slug) && !retired;
      const description = retired ? '以前保存的本机模板，保留你的修改；原示例已不再随附。'
        : builtin ? '完整工程模板，包含可编辑的剧情、界面、参数与素材。' : '本机模板，可编辑剧情、界面、参数与素材。';
      try {
        const { project, directory } = await this.source(id, bundled);
        const stat = await fs.stat(path.join(directory!, PROJECT_FILENAME));
        const legacyUiCount = legacyTemplateUiCount(project);
        return { id, name: project.name, description, builtin, customized, updatedAt: stat.mtimeMs, available: true, ...(legacyUiCount ? { legacyUiCount } : {}) };
      } catch {
        return { id, name: '无法读取的模板', description: '模板文件缺失或损坏；打开编辑可尝试恢复自动保存副本。', builtin, customized, updatedAt: 0, available: false };
      }
    }));
  }
  private async copyTo(id: unknown, name: string | undefined, parent: string, folder: string): Promise<ProjectSession> {
    const { project, directory } = await this.source(id);
    const copy = { ...project, id: makeId('project'), name: validName(name ?? project.name) };
    const target = containedPath(parent, folder);
    await fs.mkdir(parent, { recursive: true });
    try { await fs.mkdir(target); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('此位置已有同名文件夹，请修改名称或选择其他位置。'); throw error; }
    try {
      // Materialize referenced files too, so future edits never depend on the source template.
      const relocations = [], copiedMedia = new Set<string>();
      for (const [index, asset] of copy.assets.entries()) {
        if (!directory) throw new Error('模板素材缺少来源目录。');
        const files: Record<string, string> = {};
        for (const relative of assetFiles(asset)) {
          const managed = isExtensionMediaPath(relative);
          const next = managed ? relative : `assets/template-${index}/${relative.replaceAll('\\', '/')}`;
          const destination = containedPath(target, next);
          if (!managed || !copiedMedia.has(next)) {
            if (managed) await verifyProjectExtensionMedia(directory, [relative]);
            await fs.mkdir(path.dirname(destination), { recursive: true });
            await withProjectAssetFile(project, directory, asset, relative, async (source, signal) => {
              if (signal && networkShare(source)) return copyNetworkFile(source, destination, signal, true);
              if (!signal) return fs.copyFile(source, destination, fs.constants.COPYFILE_EXCL);
              await pipeline(createReadStream(source), createWriteStream(destination, { flags: 'wx' }), { signal });
            }, { settleOnAbort: true });
            if (managed) copiedMedia.add(next);
          }
          files[relative] = next;
        }
        relocations.push({ assetId: asset.id, files });
      }
      const baselineFiles = copy.extensions?.installed.flatMap(extension => extension.resources.flatMap(resource => resource.kind === 'asset' ? assetFiles(resource.baseline) : [])) ?? [];
      for (const relative of new Set(baselineFiles.filter(isExtensionMediaPath))) {
        if (copiedMedia.has(relative)) continue;
        if (!directory) throw new Error('模板素材缺少来源目录。');
        await verifyProjectExtensionMedia(directory, [relative]);
        const destination = containedPath(target, relative);
        await fs.mkdir(path.dirname(destination), { recursive: true });
        await fs.copyFile(resolveResourcePath(directory, relative), destination, fs.constants.COPYFILE_EXCL);
        copiedMedia.add(relative);
      }
      await verifyProjectExtensionMedia(target, copiedMedia);
      const localized = relocateProjectAssets(copy, relocations);
      localized.assets = localized.assets.map(({ externalPath: _path, externalFiles: _files, ...asset }) => asset);
      return await saveProject(path.join(target, PROJECT_FILENAME), localized);
    } catch (error) {
      // Only remove the folder this call exclusively created, inside the verified parent.
      if (path.resolve(target) === containedPath(parent, folder)) await fs.rm(target, { recursive: true, force: true });
      throw error;
    }
  }
  async create(name: string, source: ProjectTemplate = 'blank'): Promise<ProjectSession> {
    const id = `user:${randomUUID()}` as const;
    const folder = path.basename(this.folder(id));
    const saved = await this.copyTo(source, name, this.root, folder);
    return { ...saved, template: { id } };
  }
  async open(id: ProjectTemplateInfo['id']): Promise<ProjectSession> {
    const folder = this.folder(id), file = path.join(folder, PROJECT_FILENAME);
    const recoverable = await exists(file + '.autosave') || await exists(file + '.previous');
    if ((isLegacyTemplate(id) || builtinSlug(id)) && !await exists(file) && !recoverable) await this.copyTo(id, undefined, this.root, path.basename(folder));
    return { ...await loadProject(file, this.compatibilitySources), template: { id } };
  }
  private async upgradeSource(id: ProjectTemplateInfo['id']) {
    const file = path.join(this.folder(id), PROJECT_FILENAME);
    const info = await fs.lstat(file).catch(error => {
      if (error.code === 'ENOENT') throw new Error('请先打开并保存这份本机模板，再升级界面结构。');
      throw error;
    });
    const realRoot = await fs.realpath(this.root), realFile = await fs.realpath(file), relative = path.relative(realRoot, realFile);
    if (!info.isFile() || info.isSymbolicLink() || !relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) throw new Error('模板文件必须位于本机模板目录内，不能通过链接修改外部文件。');
    if (info.size > 32 * 1024 * 1024) throw new Error('模板文件过大，请先打开并整理后再升级。');
    if (await fs.lstat(file + '.autosave').then(() => true).catch(error => { if (error.code === 'ENOENT') return false; throw error; })) throw new Error('这份模板有自动恢复内容，请先打开编辑、检查恢复内容并保存，再升级界面结构。');
    const bytes = await fs.readFile(file), revision = createHash('sha256').update(bytes).digest('hex');
    const project = parseProject(JSON.parse(bytes.toString('utf8'))).project;
    return { file, realFile, bytes, revision, project };
  }
  async previewUpgrade(id: ProjectTemplateInfo['id']): Promise<ProjectTemplateUpgrade> {
    const source = await this.upgradeSource(id);
    const result = migrateLegacyUiProject(source.project, { scope: 'all', includePageMedia: true, skipUnsupported: true });
    return { id, revision: source.revision, project: source.project, summary: result.summary };
  }
  async upgrade(id: ProjectTemplateInfo['id'], revision: string): Promise<ProjectSession> {
    const source = await this.upgradeSource(id);
    if (typeof revision !== 'string' || source.revision !== revision) throw new Error('模板在预览后发生了变化，请重新查看升级预览。');
    const result = migrateLegacyUiProject(source.project, { scope: 'all', includePageMedia: true, skipUnsupported: false });
    if (!result.summary.canApply) throw new Error('这份模板已经使用新界面结构，无需升级。');
    if (legacyTemplateUiCount(result.project)) throw new Error('仍有不能无损转换的旧控件，请打开模板，在界面中查看迁移详情。');
    const project = withStoredTextFormat(parseProject(result.project).project);
    const backup = source.file + '.before-ui-objects-' + source.revision + '.json';
    const backupInfo = await fs.lstat(backup).catch(error => { if (error.code === 'ENOENT') return undefined; throw error; });
    if (backupInfo) {
      if (!backupInfo.isFile() || backupInfo.isSymbolicLink() || !(await fs.readFile(backup)).equals(source.bytes)) throw new Error('升级前备份已存在且内容不同，未修改模板。');
    } else await fs.writeFile(backup, source.bytes, { flag: 'wx' });
    const current = await this.upgradeSource(id);
    if (current.revision !== revision || current.realFile !== source.realFile) throw new Error('模板在备份期间发生了变化，未写入升级，请重新查看预览。');
    await atomicWrite(source.file, JSON.stringify(project, null, 2) + '\n', false);
    return { project, path: source.file, recovered: false, template: { id }, compatibilityNotice: `模板界面已升级为对象＋组件，原始文件已备份到：${backup}。后续新建项目将使用升级后的模板。` };
  }
  async createProject(name: string, source: ProjectTemplate, directory: string): Promise<ProjectSession> {
    if (typeof directory !== 'string' || !path.isAbsolute(directory)) throw new Error('请选择绝对路径的工程位置。');
    return this.copyTo(source, validName(name), path.resolve(directory), projectFolderName(validName(name)));
  }
  async createProjectFile(name: string, source: ProjectTemplate, file: string): Promise<ProjectSession> {
    if (typeof file !== 'string' || !path.isAbsolute(file)) throw new Error('请选择有效的工程文件位置。');
    if (await exists(file)) throw new Error('此位置已有工程文件，请另选位置。');
    const parent = containedPath(this.root, '.staging'), folder = randomUUID();
    const prepared = await this.copyTo(source, name, parent, folder);
    const temporary = containedPath(parent, folder);
    try { return await saveProject(file, prepared.project, temporary); }
    finally { if (path.resolve(temporary) === containedPath(parent, folder)) await fs.rm(temporary, { recursive: true, force: true }); }
  }
}
