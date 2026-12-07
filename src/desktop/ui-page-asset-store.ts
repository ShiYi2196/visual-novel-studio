import path from 'node:path';
import { z } from 'zod';
import type { Project } from '../core/model';
import { builtinUiPages } from '../core/ui-page-catalog';
import { projectFormatVersion, UnsupportedProjectFormatError } from '../core/project-format';
import { joinUiPageDocuments, splitUiPageDocuments } from '../core/ui-page-asset-document';
import { assertProjectSize, MAX_PROJECT_BYTES } from './project-disk-revision';
import { assetDocumentDigest as digest, assetDocumentJson as json, assetDocumentRecord as record, readIndexedProjectAsset, stageProjectAssetFiles } from './project-asset-files';
import { indexedResourceAssetFiles, isResourceAssetIndex, readResourceAssetProject, resourceAssetDiskFormat } from './resource-asset-store';

export const pageBlueprintStorageVersion = 1;
export const pageBlueprintDiskFormat = resourceAssetDiskFormat;
const assetFolder = '界面蓝图';
const entrySchema = z.strictObject({ id: z.string().max(80), file: z.string().max(240), sha256: z.string().regex(/^[a-f0-9]{64}$/), bytes: z.number().int().positive().max(MAX_PROJECT_BYTES) });
const manifestSchema = z.strictObject({ contentVersion: projectFormatVersion, pages: z.array(entrySchema).min(1).max(128), order: z.unknown() });
type PageEntry = z.infer<typeof entrySchema>;
const identifiedPage = (entry: PageEntry) => ({ entry, label: `界面蓝图「${entry.id}」` });

function pageFile(id: string, sha256: string) {
  const builtin = id.startsWith('ui:') && Object.hasOwn(builtinUiPages, id.slice(3));
  if (!builtin && !/^[a-z][a-z0-9_]{0,63}$/.test(id)) throw new Error('界面蓝图索引包含无效的页面标识。');
  const slot = builtin ? `system-${id.slice(3)}` : `page-${id}`;
  return `${assetFolder}/${slot}/${sha256}.vnsui.json`;
}

export function isPageAssetIndex(input: unknown): input is Record<string, unknown> {
  return isResourceAssetIndex(input) || record(input) && (Object.hasOwn(input, 'pageBlueprintStorageVersion') || Object.hasOwn(input, 'pageBlueprints') || input.schemaVersion === pageBlueprintDiskFormat);
}

function readManifest(input: Record<string, unknown>) {
  if (input.schemaVersion !== pageBlueprintDiskFormat || input.pageBlueprintStorageVersion !== pageBlueprintStorageVersion) {
    throw new UnsupportedProjectFormatError('不支持此界面蓝图工程的存储版本，请使用兼容的编辑器。原文件和备份保持不变。');
  }
  if (record(input.pageBlueprints) && !projectFormatVersion.safeParse(input.pageBlueprints.contentVersion).success) throw new UnsupportedProjectFormatError('此界面蓝图使用了不支持的工程内容版本。');
  const verified = manifestSchema.safeParse(input.pageBlueprints);
  if (!verified.success || !record(verified.data.order)) throw new Error('工程的界面蓝图索引不完整。');
  const ids = new Set<string>();
  let total = 0;
  for (const item of verified.data.pages) {
    if (ids.has(item.id) || item.file !== pageFile(item.id, item.sha256)) throw new Error('界面蓝图文件与稳定标识不符，或页面在工程索引中重复。');
    ids.add(item.id);
    total += item.bytes;
  }
  assertProjectSize(total);
  return verified.data;
}

export function indexedProjectDocuments(input: unknown, manifestBytes?: number) {
  if (isResourceAssetIndex(input)) return indexedResourceAssetFiles(input, manifestBytes);
  if (!isPageAssetIndex(input)) return [];
  const { pages } = readManifest(input);
  if (manifestBytes !== undefined) assertProjectSize(pages.reduce((total, page) => total + page.bytes, manifestBytes));
  return pages.map(identifiedPage);
}

export async function readPageAssetProject(file: string, input: unknown, manifestBytes?: number): Promise<unknown> {
  if (isResourceAssetIndex(input)) return readResourceAssetProject(file, input, manifestBytes);
  if (!isPageAssetIndex(input)) return input;
  const manifest = readManifest(input);
  const { pageBlueprintStorageVersion: _storageVersion, pageBlueprints: _pageIndex, ...main } = input;
  const project = { ...main, schemaVersion: manifest.contentVersion };
  const pages = [];
  const budget = manifestBytes ?? Buffer.byteLength(JSON.stringify(input));
  assertProjectSize(manifest.pages.reduce((total, page) => total + page.bytes, budget));
  for (const entry of manifest.pages) {
    const value: unknown = JSON.parse((await readIndexedProjectAsset(path.dirname(path.resolve(file)), identifiedPage(entry))).bytes.toString('utf8'));
    if (!record(value) || value.pageId !== entry.id) throw new Error(`界面蓝图「${entry.id}」的正文身份与工程索引不符。`);
    const { kind, version, ...document } = value;
    if (kind !== 'vns-ui-blueprint' || version !== 1) throw new UnsupportedProjectFormatError(`不支持界面蓝图「${entry.id}」的文档版本。未使用旧备份替换。`);
    pages.push(document);
  }
  try { return joinUiPageDocuments({ project, pages, order: manifest.order }); }
  catch (error) { throw new UnsupportedProjectFormatError(`不能按当前格式完整还原界面蓝图，请保留工程和备份。${error instanceof Error ? error.message : ''}`); }
}

export function preparePageAssetProject(project: Project, portableContents: string) {
  const split = splitUiPageDocuments(project);
  if (!split.pages.some(document => Object.keys(document).some(key => key !== 'pageId'))) return { contents: portableContents, pages: [] };
  const pages = split.pages.map(document => {
    const bytes = Buffer.from(json({ kind: 'vns-ui-blueprint', version: 1, ...document })), sha256 = digest(bytes);
    const entry = { id: document.pageId, file: pageFile(document.pageId, sha256), bytes: bytes.length, sha256 };
    return { entry, bytes };
  });
  const contents = json({ ...split.project, schemaVersion: pageBlueprintDiskFormat, pageBlueprintStorageVersion, pageBlueprints: { contentVersion: project.schemaVersion, pages: pages.map(page => page.entry), order: split.order } });
  assertProjectSize(pages.reduce((total, page) => total + page.bytes.length, Buffer.byteLength(contents)));
  return { contents, pages };
}

type PreparedPages = ReturnType<typeof preparePageAssetProject>['pages'];

export async function stagePageAssetFiles(root: string, pages: PreparedPages, previous?: unknown) {
  const staged = await stageProjectAssetFiles(root, pages.map(({ entry, bytes }) => ({ ...identifiedPage(entry), bytes })), indexedProjectDocuments(previous));
  return staged.verify;
}
