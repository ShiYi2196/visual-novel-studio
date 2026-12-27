import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { constants, createReadStream, promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { extensionMediaDigest, extensionMediaPath } from '../src/core/extension-package';
import { gameAssetPolicy } from '../src/core/game-asset-policy';
import { assetFiles, type Project } from '../src/core/model';
import { prepareStoryForPlayback } from '../src/core/text-script';
import { validateProject } from '../src/core/validate';
import { checkPlainResourcePath } from '../src/desktop/plain-resource-path';
import { readIndexedProjectAsset } from '../src/desktop/project-asset-files';
import { MAX_PROJECT_BYTES, MAX_PROJECT_RECOVERY_BYTES, projectFileToken } from '../src/desktop/project-disk-revision';
import { assetSourcePath, containedPath, parseProject, PROJECT_FILENAME, serializeProjectForSave } from '../src/desktop/project-store';
import { readPublishedProjectSource } from '../src/desktop/published-project-source';
import { indexedProjectDocuments } from '../src/desktop/ui-page-asset-store';
import { readPlain, samePath, serialized, sha256 } from './lib/game-template-files';
import { importExampleUi, importWorkUi } from './lib/work-ui-import';

const workspace = fileURLToPath(new URL('../../', import.meta.url));
const output = path.join(workspace, 'output');
const recoveryName = PROJECT_FILENAME + '.autosave';
const notesName = '素材说明.md';
const examples = {
  '饿殍·城外歇脚': 'project_hungry_lamb_outskirts',
  '饿殍·城外歇脚（原版界面对照）': 'project_hungry_lamb_outskirts_reference',
  '饿殍·城外歇脚（界面扩展对照）': 'project_hungry_lamb_interface_sample',
};
const recoverySchema = z.strictObject({ savedAt: z.number().int().nonnegative(), projectDirty: z.boolean().optional(), project: z.unknown() });
const decode = (bytes: Buffer): unknown => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));

interface Source {
  name: string;
  directory: string;
  value: unknown;
  originals: { file: string; bytes: Buffer }[];
  recovery?: { savedAt: number; projectDirty?: boolean };
  notes?: Buffer;
  unchanged: () => Promise<boolean>;
}

async function readWork(directory: string, name: string): Promise<Source> {
  await checkPlainResourcePath(directory, 'directory');
  const published = await readPublishedProjectSource(path.join(directory, PROJECT_FILENAME),
    file => readPlain(directory, path.relative(directory, file), MAX_PROJECT_BYTES));
  const originals = [{ file: PROJECT_FILENAME, bytes: published.bytes }];
  for (const document of indexedProjectDocuments(decode(published.bytes), published.bytes.length)) {
    const { bytes } = await readIndexedProjectAsset(directory, document);
    originals.push({ file: document.entry.file, bytes });
  }
  return { name, directory, value: published.value, originals, unchanged: published.unchanged };
}

async function readRecovery(work: Source): Promise<Source> {
  const read = () => readPlain(work.directory, recoveryName, MAX_PROJECT_RECOVERY_BYTES);
  const bytes = await read();
  const { project, ...recovery } = recoverySchema.parse(decode(bytes));
  const identity = z.object({ id: z.string().min(1) });
  assert.equal(identity.parse(project).id, identity.parse(work.value).id, '恢复稿与第二作的工程身份不符。');
  return {
    name: '我的视觉小说1-恢复稿', directory: work.directory, value: project, recovery,
    originals: [{ file: recoveryName, bytes }], unchanged: async () => (await read()).equals(bytes),
  };
}

async function readUserWorks() {
  const first = await readWork(path.join(workspace, '我的视觉小说0'), '我的视觉小说0-正式稿');
  const second = await readWork(path.join(workspace, '我的视觉小说1'), '我的视觉小说1-正式稿');
  return [first, second, await readRecovery(second)];
}

async function readExamples(): Promise<Source[]> {
  const sources: Source[] = [];
  for (const [name, id] of Object.entries(examples)) {
    const directory = path.join(workspace, '示例作品', name);
    const source = await readWork(directory, name);
    assert.ok(z.object({ id: z.literal(id) }).safeParse(source.value).success, `示例目录与工程身份不符 ${name}。`);
    const readNotes = () => readPlain(directory, notesName);
    const notes = await readNotes();
    sources.push({ ...source, notes, unchanged: async () => await source.unchanged() && (await readNotes()).equals(notes) });
  }
  return sources;
}

async function fileHash(file: string) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function packageDirectories(id: string, version: string) {
  const folder = path.join(workspace, '本机扩展');
  const preferred = `${id}-${version}`;
  const directories = [path.join(folder, preferred)];
  if (await checkPlainResourcePath(folder, 'directory', 'optional')) {
    for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name !== preferred && entry.name.startsWith(`${id}-`)
        && /^\d+\.\d+\.\d+$/u.test(entry.name.slice(id.length + 1))) directories.push(path.join(folder, entry.name));
    }
  }
  return directories;
}

interface Media {
  relative: string;
  file: string;
  bytes: number;
  token: string;
}

async function planMedia(project: Project, directory: string) {
  const files = new Map<string, Media>();
  const missing = new Set<string>();
  const packages = project.extensions?.installed ?? [];
  const baselines = packages.flatMap(entry => entry.resources.flatMap(item => item.kind === 'asset' ? [item.baseline] : []));
  const directories = new Map<string, string[]>();
  const findPackageMedia = async (relative: string) => {
    for (const entry of packages) {
      const media = entry.manifest.files.find(file => extensionMediaPath(file.sha256, file.path) === relative);
      if (!media) continue;
      if (!directories.has(entry.id)) directories.set(entry.id, await packageDirectories(entry.id, entry.version));
      const candidates = directories.get(entry.id)!.map(folder => containedPath(folder, media.path));
      if (process.env.APPDATA) {
        const cache = path.join(process.env.APPDATA, 'visual-novel-studio', 'extensions', sha256(`${entry.id}@${entry.version}`));
        candidates.push(containedPath(cache, relative));
      }
      for (const file of candidates) {
        const stat = await checkPlainResourcePath(file, 'file', 'optional');
        if (stat && await fileHash(file) === media.sha256) return { file, stat };
      }
    }
  };
  for (const asset of [...project.assets, ...baselines]) {
    assert.ok(!asset.externalPath && !Object.keys(asset.externalFiles ?? {}).length && asset.kind !== 'script', `需要手动处理外部或脚本素材 ${asset.id}。`);
    for (const relative of assetFiles(asset)) {
      const policy = gameAssetPolicy(relative, []);
      const expected = extensionMediaDigest(relative);
      assert.ok(!policy.problem && !policy.code && (relative.startsWith('assets/') || expected), `不支持的作品素材路径 ${relative}。`);
      const local = assetSourcePath(directory, asset, relative);
      const key = relative.toLowerCase();
      const previous = files.get(key);
      if (previous) {
        if (!expected && !samePath(previous.file, local)) {
          await checkPlainResourcePath(local, 'file');
          assert.equal(await fileHash(previous.file), await fileHash(local), `相同路径指向不同素材 ${relative}。`);
        }
        continue;
      }
      const found = await checkPlainResourcePath(local, 'file', 'optional');
      const matched = !found && expected ? await findPackageMedia(relative) : { file: local, stat: found };
      if (!matched?.stat?.size) {
        missing.add(`${asset.id} / ${relative}（${local}）`);
        continue;
      }
      files.set(key, { relative, file: matched.file, bytes: Number(matched.stat.size), token: projectFileToken(matched.stat) });
    }
  }
  if (missing.size) throw new Error(`以下素材缺失、为空或缺少哈希匹配的扩展副本：\n${[...missing].join('\n')}`);
  return [...files.values()];
}

function diagnoseStory(project: Project) {
  try {
    const { project: playback, issues } = prepareStoryForPlayback(project);
    if (issues.some(issue => issue.severity === 'error')) return issues;
    return [...issues, ...validateProject(parseProject(playback).project)];
  } catch (error) {
    return [{ severity: 'error' as const, message: `剧本试播解析失败：${error instanceof Error ? error.message : String(error)}` }];
  }
}

async function prepare(source: Source, importUi: typeof importWorkUi | typeof importExampleUi) {
  const { project, changes } = importUi(source.value);
  const contents = serializeProjectForSave(project);
  const media = await planMedia(project, source.directory);
  const diagnostics = { project: validateProject(project), playback: diagnoseStory(project) };
  const bytes = Buffer.byteLength(contents) + (source.notes?.length ?? 0) + media.reduce((total, file) => total + file.bytes, 0)
    + source.originals.reduce((total, item) => total + item.bytes.length, 0);
  return { source, project, changes, contents, media, bytes, diagnostics };
}

async function copyMedia(directory: string, item: Media) {
  const destination = containedPath(directory, item.relative);
  await checkPlainResourcePath(path.dirname(destination), 'directory', 'create');
  const checkSource = async () => {
    const stat = await checkPlainResourcePath(item.file, 'file');
    assert.ok(stat && projectFileToken(stat) === item.token, `复制期间素材发生变化 ${item.file}。`);
  };
  await checkSource();
  await fs.cp(item.file, destination, { force: false, errorOnExist: true, mode: constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE });
  const expected = extensionMediaDigest(item.relative) ?? await fileHash(item.file);
  assert.equal(await fileHash(destination), expected, `素材哈希不匹配 ${item.relative}。`);
  await checkSource();
  return { path: item.relative, source: item.file, bytes: item.bytes, sha256: expected };
}

async function writeCopy(root: string, plan: Awaited<ReturnType<typeof prepare>>) {
  const { source, contents, project, changes, diagnostics } = plan;
  const directory = containedPath(root, source.name);
  await fs.mkdir(directory);
  const originals = [];
  if (source.notes) {
    const file = path.join(directory, notesName);
    await fs.writeFile(file, source.notes, { flag: 'wx' });
    assert.equal(await fileHash(file), sha256(source.notes), `${source.name} 的素材说明写入不完整。`);
    originals.push({ file: notesName, archive: `${source.name}/${notesName}`, sha256: sha256(source.notes) });
  }
  for (const { file, bytes } of source.originals) {
    const relative = `原始资料/${source.name}/${file}.original`;
    const archive = containedPath(root, relative);
    await checkPlainResourcePath(path.dirname(archive), 'directory', 'create');
    await fs.writeFile(archive, bytes, { flag: 'wx', mode: 0o444 });
    assert.equal(await fileHash(archive), sha256(bytes), `原始资料写入不完整 ${relative}。`);
    originals.push({ file, archive: relative, sha256: sha256(bytes) });
  }
  const media = [];
  for (const item of plan.media) media.push(await copyMedia(directory, item));
  const file = path.join(directory, PROJECT_FILENAME);
  await fs.writeFile(file, contents, { flag: 'wx' });
  const reopened = await readPublishedProjectSource(file);
  assert.equal(sha256(reopened.bytes), sha256(contents));
  assert.deepEqual(parseProject(reopened.value).project, project, `副本重新读取不一致 ${source.name}。`);
  return {
    name: source.name, file: `${source.name}/${PROJECT_FILENAME}`, sha256: sha256(contents), originalDirectory: source.directory,
    originals, recovery: source.recovery, changes, assets: project.assets.length, media, diagnostics,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const examplesOnly = args.length === 1 && args[0] === '--examples';
  assert.ok(!args.length || examplesOnly, '用法：tsx scripts/migrate-work-ui-objects.ts [--examples]');
  const sources = examplesOnly ? await readExamples() : await readUserWorks();
  const importUi = examplesOnly ? importExampleUi : importWorkUi;
  const plans = [];
  const problems = [];
  for (const source of sources) {
    try { plans.push(await prepare(source, importUi)); }
    catch (error) { problems.push(`${source.name}：${error instanceof Error ? error.message : String(error)}`); }
  }
  if (problems.length) throw new Error(`转换准备失败：\n${problems.join('\n')}`);
  await checkPlainResourcePath(output, 'directory', 'create');
  const space = await fs.statfs(output);
  const required = plans.reduce((total, plan) => total + plan.bytes, 0);
  assert.ok(space.bavail * space.bsize >= required + 64 * 1024 ** 2, `可用空间不足，三份副本共需约 ${Math.ceil(required / 1024 ** 2)} MiB，另需目录和报告空间。`);
  const root = await fs.mkdtemp(path.join(output, examplesOnly ? 'example-ui-' : 'work-ui-'));
  const created = await checkPlainResourcePath(root, 'directory');
  try {
    const reports = [];
    for (const plan of plans) {
      console.log(`正在复制 ${plan.source.name}，共 ${plan.media.length} 个素材文件。`);
      const report = await writeCopy(root, plan);
      for (const change of report.changes.extensionChanges) if (change.notice) console.warn(`${report.name}：${change.notice}`);
      const errors = [...report.diagnostics.project, ...report.diagnostics.playback].filter(issue => issue.severity === 'error');
      if (errors.length) {
        process.exitCode = 1;
        console.error(`${report.name} 有 ${errors.length} 项诊断错误，副本保留供核对。`, errors);
      }
      reports.push(report);
    }
    for (const { source } of plans) assert.ok(await source.unchanged(), `${source.name} 在转换期间发生变化，请重新执行。`);
    await fs.writeFile(path.join(root, '转换报告.json'), serialized({ reports }), { flag: 'wx' });
    console.log(`输出目录 ${root}`);
  } catch (error) {
    const current = await checkPlainResourcePath(root, 'directory');
    if (created && current && current.ino === created.ino && current.dev === created.dev && samePath(path.dirname(root), output)) {
      await fs.rm(root, { recursive: true, force: true, maxRetries: 3 });
    }
    throw error;
  }
}

await main();
