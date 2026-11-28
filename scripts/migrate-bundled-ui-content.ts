import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { packageContents } from '../src/core/extension-package';
import { extensionManifestSchema, type ExtensionManifest } from '../src/core/extension-state';
import { projectSchema, type BlueprintGraph, type Project } from '../src/core/model';
import { validateProject } from '../src/core/validate';
import { atomicWrite, PROJECT_FILENAME } from '../src/desktop/project-store';
import { extensionManifestFile, retiredBundledExtensionIds } from '../src/desktop/extension-library';
import { retiredBundledTemplateIds } from '../src/desktop/template-library';
import { bundledUiEditions, refreshBundledUiPackage, type BundledUiPackage } from './lib/bundled-ui-editions';
import { migrateBundledUiObjects } from './lib/bundled-ui-objects';
import { bundledDialoguePresentationId } from './lib/bundled-ui-routes';
import { migrateBundledSettingsScripts } from './lib/bundled-ui-scripts';

const templates = {
  'studio-neutral': 'studio_neutral_starter',
  'studio-wayfarer': 'studio_wayfarer_starter',
  'studio-martial-growth': 'studio_martial_growth_sample',
  aihong: 'project_aihong_ui_template',
} as const;
const projectDigest = (text: string) => createHash('sha256').update(text).digest('hex');
const serialize = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
const jsonValue = <Value>(value: Value): Value => JSON.parse(JSON.stringify(value)) as Value;
const unchanged = (before: unknown, after: unknown) => isDeepStrictEqual(before, after);
const graphStructure = (graphs: BlueprintGraph[]) => graphs.map(({ nodes, ...graph }) => ({ ...graph, nodes: nodes.map(({ properties: _properties, pins, ...node }) => ({ ...node, pins: pins.map(({ defaultValue: _default, ...pin }) => pin) })) }));
const preparedFiles: Readonly<Record<string, { released: string; prepared: string }>> = {
  'templates/studio-wayfarer/project.vns.json': { released: '1a68e9d789297d1ca11e3baea3147e62e1e4a35c2949fe2ab0bca060dacd17bf', prepared: 'e3d2bd057645ac26b54dd37bf319d515539b66bb67c59c624ab1c2be1430995f' },
  'templates/studio-martial-growth/project.vns.json': { released: 'e27b07b8a7e24edee62e9905c19bc99d8fc7178de3f98387cc0f8b6a95ab6d16', prepared: '2f517a1f6d5acded60ffe445276cc75b79f9d84ca76fd0169a98cba1b2642334' },
};

function rest(project: Project) {
  const { schemaVersion: _format, ui: _ui, blueprints: _graphs, timelinePresets: _timelines, ...other } = project;
  return other;
}

export function planBundledUiDocument(projectText: string, source: { projectId: string } | { packageId: BundledUiPackage; manifestText: string }) {
  const raw = JSON.parse(projectText) as Project, original = projectSchema.parse(raw);
  const manifest = 'packageId' in source ? extensionManifestSchema.parse(JSON.parse(source.manifestText)) : undefined;
  const edition = 'packageId' in source ? bundledUiEditions[source.packageId] : undefined;
  if ('projectId' in source) assert.equal(original.id, source.projectId, '不是指定的内置模板，未修改');
  else {
    assert.equal(manifest!.id, source.packageId, '内置扩展编号不匹配，未修改');
    assert.equal(manifest!.project, projectDigest(projectText), `${source.packageId} 的工程指纹不符，未修改`);
    assert.ok(manifest!.version === edition!.previous || manifest!.version === edition!.version, `${source.packageId} 不属于本次升级的版本，未修改`);
    assert.deepEqual(manifest!.files, [], '本批随附界面扩展不应包含媒体文件');
  }

  const objects = migrateBundledUiObjects(original);
  const scripts = ('projectId' in source ? [templates['studio-martial-growth'], templates['studio-wayfarer']].some(id => id === source.projectId) : source.packageId === 'studio.wayfarer-kit')
    ? migrateBundledSettingsScripts(objects) : undefined;
  const upgraded = jsonValue(objects), before = jsonValue(original);
  assert.deepEqual(rest(upgraded), rest(before), `${original.name}：界面以外的工程数据发生变化，未修改`);
  const changed = !unchanged(upgraded, before);
  if (!changed) {
    if (manifest) assert.equal(manifest.version, edition!.version, `${manifest.id} 已无旧结构，但包版本没有相应更新，未修改`);
    return { projectText, manifestText: 'manifestText' in source ? source.manifestText : undefined };
  }
  const priorGraphIds = new Set(before.blueprints.map(graph => graph.id));
  assert.ok(upgraded.blueprints.every(graph => priorGraphIds.has(graph.id) || (graph.id === bundledDialoguePresentationId || scripts?.definitions.has(graph.id)) && graph.componentDefinition), '除已登记的组件定义之外有意外的新蓝图，未修改');
  const surviving = before.blueprints.filter(graph => !scripts?.retiredCopies.has(graph.id)).map(graph => ({ ...graph, ...scripts?.definitions.get(graph.id) }));
  assert.deepEqual(graphStructure(upgraded.blueprints.filter(graph => priorGraphIds.has(graph.id))), graphStructure(surviving), '蓝图身份、连线或布局发生变化，未修改');
  assert.deepEqual(graphStructure(upgraded.timelinePresets ?? []), graphStructure(before.timelinePresets ?? []), '时间轴身份或演出内容发生变化，未修改');
  const updated = { ...raw, schemaVersion: upgraded.schemaVersion, ui: upgraded.ui };
  for (const key of ['blueprints', 'timelinePresets'] as const) {
    if (!unchanged(upgraded[key], before[key])) {
      const byId = new Map(before[key]?.map((graph, index) => [graph.id, index]));
      updated[key] = upgraded[key]!.map(graph => { const index = byId.get(graph.id); return index !== undefined && unchanged(graph, before[key]![index]) ? raw[key]![index] : graph; });
    }
  }

  let nextManifest: ExtensionManifest | undefined;
  if (manifest) {
    assert.equal(manifest.version, edition!.previous, `${manifest.id} 的当前版本仍需改写，不能覆盖已发布的同版本包`);
    nextManifest = { ...manifest, version: edition!.version };
    refreshBundledUiPackage(updated, nextManifest, edition!.previous);
  }
  const valid = projectSchema.parse(updated), errors = validateProject(valid).filter(issue => issue.severity === 'error');
  assert.deepEqual(errors.map(issue => issue.message), [], `${original.name}：${errors.map(issue => issue.message).join('；')}`);
  const nextText = serialize(updated);
  if (!nextManifest) return { projectText: nextText, manifestText: undefined };
  nextManifest.project = projectDigest(nextText);
  assert.deepEqual(packageContents({ manifest: nextManifest, project: valid }).problems, [], nextManifest.id);
  return { projectText: nextText, manifestText: serialize(nextManifest) };
}

interface FileChange { file: string; before: string; after: string }

async function ordinaryFile(root: string, relative: string, optional = false) {
  const file = path.join(root, relative);
  const stat = await fs.lstat(file).catch((error: NodeJS.ErrnoException) => { if (optional && error.code === 'ENOENT') return undefined; throw error; });
  if (!stat) return;
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && path.relative(file, await fs.realpath(file)) === '', `拒绝修改链接或特殊文件：${file}`);
  return { file, text: await fs.readFile(file, 'utf8') };
}

export async function planBundledUiFiles(root: string, previousRoot = root): Promise<FileChange[]> {
  const changes: FileChange[] = [];
  const include = async (relative: string, previous: { file: string; text: string }, next: string) => {
    const input = root === previousRoot ? previous : (await ordinaryFile(root, relative))!;
    if (input.text === next) return;
    const known = preparedFiles[relative.replaceAll('\\', '/')];
    assert.ok(input.text === previous.text || known && known.released === projectDigest(previous.text) && known.prepared === projectDigest(input.text), `当前文件既不是上一发行版也不是本次未发布的已知中间文件，拒绝覆盖：${input.file}`);
    changes.push({ file: input.file, before: input.text, after: next });
  };
  for (const [folder, projectId] of Object.entries(templates)) {
    if (retiredBundledTemplateIds.has(folder)) continue;
    const relative = path.join('templates', folder, PROJECT_FILENAME), input = await ordinaryFile(previousRoot, relative, folder === 'aihong');
    if (input) await include(relative, input, planBundledUiDocument(input.text, { projectId }).projectText);
  }
  for (const packageId of Object.keys(bundledUiEditions) as BundledUiPackage[]) {
    if (retiredBundledExtensionIds.has(packageId)) continue;
    const directory = path.join('extensions', packageId);
    const projectPath = path.join(directory, PROJECT_FILENAME), manifestPath = path.join(directory, extensionManifestFile);
    const project = (await ordinaryFile(previousRoot, projectPath))!;
    const manifest = (await ordinaryFile(previousRoot, manifestPath))!;
    const next = planBundledUiDocument(project.text, { packageId, manifestText: manifest.text });
    await include(projectPath, project, next.projectText); await include(manifestPath, manifest, next.manifestText!);
  }
  return changes;
}

async function publish(root: string, changes: FileChange[]) {
  const written: FileChange[] = [];
  const matches = async (change: FileChange, expected: string) => {
    const file = await ordinaryFile(root, path.relative(root, change.file));
    assert.ok(file?.text === expected, `准备期间文件发生变化，停止写入：${change.file}`);
  };
  try {
    for (const change of changes) {
      await matches(change, change.before);
      await atomicWrite(change.file, change.after, false); written.push(change);
    }
  } catch (error) {
    const failures: unknown[] = [error];
    for (const change of written.reverse()) {
      try { await matches(change, change.after); await atomicWrite(change.file, change.before, false); }
      catch (rollback) { failures.push(rollback); }
    }
    if (failures.length > 1) throw new AggregateError(failures, '写入未完成；文件并发变化导致部分文件未回滚，请检查');
    throw error;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), mode = args[0] ?? '--plan';
  assert.ok((args.length <= 1 || args.length === 3 && args[1] === '--from-release') && ['--plan', '--check', '--write'].includes(mode), '用法：migrate-bundled-ui-content.ts [--plan|--check|--write] [--from-release <上一发行版资源根，只读>]。只写入编辑器内置内容。');
  const root = fileURLToPath(new URL('../resources', import.meta.url)), changes = await planBundledUiFiles(root, args[2] ? path.resolve(args[2]) : root);
  console.log(JSON.stringify({ mode, files: changes.map(change => ({ file: path.relative(root, change.file), before: projectDigest(change.before), after: projectDigest(change.after) })) }, null, 2));
  if (mode === '--write') await publish(root, changes);
  if (mode === '--check') assert.equal(changes.length, 0, '内置工程或清单尚未升级');
}
