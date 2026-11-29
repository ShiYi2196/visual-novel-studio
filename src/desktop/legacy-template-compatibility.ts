import { promises as fs } from 'node:fs';
import path from 'node:path';
import { assetFiles, projectSchema, type Asset, type Project } from '../core/model';
import { historyTemplateAssets, legacyTemplateHistory, repairTemplateHistory } from '../core/template-history';
import { legacyTemplateFlowText, legacyTemplateVoiceArtwork, repairTemplateFlow, restoreTemplateVoiceArtwork, templateFlowFontId, templateVoiceArtworkAssetIds } from '../core/template-repairs';
import { templateVoiceCollectionComponents } from '../core/template-voice-collection';
import { containedPath, PROJECT_FILENAME } from './project-store';
import { withProjectAssetFile } from './network-asset-access';
import { assetSourceInfo, readAssetBytes } from './network-file-reader';
import { resolveResourcePath } from './resource-paths';

export type LegacyTemplateCompatibilitySources = string | readonly string[];

export function legacyTemplateSources(contentRoot: string, templateRoot: string): string[] {
  return [path.join(path.dirname(templateRoot), 'compatibility', 'aihong'), path.join(templateRoot, 'aihong'), path.join(contentRoot, 'compatibility', 'aihong'), path.join(contentRoot, 'templates', 'aihong')];
}

const legacyAssetIds = new Set([templateFlowFontId, ...historyTemplateAssets, ...templateVoiceArtworkAssetIds]);
const legacyFontIds = new Set([templateFlowFontId, historyTemplateAssets[0], ...templateVoiceCollectionComponents.flatMap(component => component.style?.fontAssetId ? [component.style.fontAssetId] : [])]);
type CompatibilitySource = { project: Project; directory: string };
type RepairFile = { destination: string; contents: Buffer; present: boolean };
type RepairResult = 'complete' | 'missing' | 'conflict' | 'unwritable';

async function checkProjectPath(root: string, destination: string): Promise<void> {
  const realRoot = await fs.realpath(root);
  let existing = destination;
  while (!await fs.lstat(existing).catch(error => { if (['ENOENT', 'ENOTDIR'].includes(error.code)) return undefined; throw error; })) {
    const parent = path.dirname(existing);
    if (parent === existing) throw new Error('素材目录无效。');
    existing = parent;
  }
  const real = (await fs.realpath(existing)).toLowerCase();
  if (real !== realRoot.toLowerCase() && !real.startsWith((realRoot + path.sep).toLowerCase())) throw new Error('素材路径经过项目外的链接。');
}

async function readSources(directories: LegacyTemplateCompatibilitySources): Promise<CompatibilitySource[]> {
  const sources: CompatibilitySource[] = [], seen = new Set<string>();
  for (const directory of typeof directories === 'string' ? [directories] : directories) {
    const resolved = path.resolve(directory), identity = resolved.toLowerCase();
    if (seen.has(identity)) continue;
    seen.add(identity);
    try {
      const file = path.join(resolved, PROJECT_FILENAME), stat = await fs.stat(file);
      if (!stat.isFile() || stat.size > 32 * 1024 * 1024) continue;
      const project = projectSchema.parse(JSON.parse(await fs.readFile(file, 'utf8')));
      sources.push({ project, directory: resolved });
    } catch {}
  }
  return sources;
}

async function prepareAsset(id: string, sources: CompatibilitySource[]) {
  const kind = legacyFontIds.has(id) ? 'font' : 'image';
  for (const source of sources) {
    const original = source.project.assets.find(asset => asset.id === id && asset.kind === kind);
    if (!original) continue;
    try {
      const files = await Promise.all(assetFiles(original).map(async relative => ({ relative, contents: await withProjectAssetFile(source.project, source.directory, original, relative, (file, signal) => readAssetBytes(file, 256 * 1024 * 1024, signal)) })));
      const { externalPath: _externalPath, externalFiles: _externalFiles, ...asset } = original;
      return { asset, files };
    } catch {}
  }
  return undefined;
}

async function copyRepairGroup(project: Project, root: string, ids: readonly string[], sources: CompatibilitySource[]): Promise<RepairResult> {
  const additions: Asset[] = [], files = new Map<string, RepairFile>();
  for (const id of ids) {
    if (project.assets.some(asset => asset.id === id)) continue;
    const prepared = await prepareAsset(id, sources);
    if (!prepared) return 'missing';
    additions.push(prepared.asset);
    for (const file of prepared.files) {
      let destination: string;
      try { destination = resolveResourcePath(root, file.relative, id); await checkProjectPath(root, destination); }
      catch { return 'unwritable'; }
      const identity = destination.toLowerCase(), existing = files.get(identity);
      if (existing) {
        if (!existing.contents.equals(file.contents)) return 'conflict';
        continue;
      }
      try {
        const contents = await fs.readFile(destination).catch(error => { if (error.code === 'ENOENT') return undefined; throw error; });
        if (contents && !contents.equals(file.contents)) return 'conflict';
        files.set(identity, { destination, contents: file.contents, present: !!contents });
      } catch { return 'unwritable'; }
    }
  }
  const created: RepairFile[] = [];
  let writeConflict = false;
  try {
    for (const file of files.values()) {
      if (file.present) continue;
      await fs.mkdir(path.dirname(file.destination), { recursive: true });
      await checkProjectPath(root, file.destination);
      try {
        await fs.writeFile(file.destination, file.contents, { flag: 'wx' });
        created.push(file);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        if (!(await fs.readFile(file.destination)).equals(file.contents)) { writeConflict = true; throw error; }
      }
    }
  } catch (error) {
    for (const file of created) {
      try {
        const checked = containedPath(root, path.relative(root, file.destination));
        await checkProjectPath(root, checked);
        if (checked === file.destination && (await fs.readFile(checked)).equals(file.contents)) await fs.unlink(checked);
      } catch {}
    }
    return writeConflict ? 'conflict' : 'unwritable';
  }
  project.assets.push(...additions);
  return 'complete';
}

export async function repairLegacyTemplateAssets(project: Project, root: string, directories: LegacyTemplateCompatibilitySources = []): Promise<string | undefined> {
  const notices: string[] = [], unavailableIds = new Set<string>();
  for (const asset of project.assets) {
    if (!legacyAssetIds.has(asset.id)) continue;
    for (const relative of assetFiles(asset)) {
      try {
        await withProjectAssetFile(project, root, asset, relative, assetSourceInfo); continue;
      } catch {}
      unavailableIds.add(asset.id);
      notices.push(`此旧工程已打开，但旧模板素材文件缺失或不可读：${asset.name}（${relative}）。请补齐原文件；已有素材记录和文件不会被覆盖。`);
    }
  }
  const groups = [
    { needed: legacyTemplateFlowText(project).length > 0 && !project.assets.some(asset => asset.id === templateFlowFontId), ids: [templateFlowFontId], name: '文字' },
    { needed: legacyTemplateHistory(project).length > 0, ids: historyTemplateAssets, name: '历史页' },
    { needed: legacyTemplateVoiceArtwork(project), ids: templateVoiceArtworkAssetIds, name: '语音页' },
  ].filter(group => group.needed);
  const sources = groups.length ? await readSources(directories) : [];
  for (const group of groups) {
    if (group.ids.some(id => unavailableIds.has(id))) continue;
    const result = await copyRepairGroup(project, root, group.ids, sources);
    if (result === 'missing') notices.push(`此旧工程已打开，但缺少旧模板${group.name}修复素材；原工程数据和素材均已保留。请补齐原文件或选择兼容资源。`);
    if (result === 'conflict') notices.push(`此旧工程已打开，但旧模板${group.name}修复素材的目标路径已被其他文件使用；该组修复已跳过，现有文件未被覆盖。`);
    if (result === 'unwritable') notices.push(`此旧工程已打开，但旧模板${group.name}修复素材无法写入；该组修复已跳过，现有文件未被覆盖。`);
  }
  repairTemplateFlow(project);
  repairTemplateHistory(project);
  restoreTemplateVoiceArtwork(project);
  return notices.length ? [...new Set(notices)].join('\n') : undefined;
}
