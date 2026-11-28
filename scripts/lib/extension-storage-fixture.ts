import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph } from '../../src/core/blueprint';
import type { ExtensionMetadata } from '../../src/core/extension-authoring';
import { createProject, type Project } from '../../src/core/model';
import { createUiEventGraph } from '../../src/core/ui-logic';
import { exportExtension } from '../../src/desktop/extension-export';
import { readExtensionFolder } from '../../src/desktop/extension-library';
import { saveProject } from '../../src/desktop/project-store';

export const storageMetadata = {
  id: 'verification.extension-storage', name: '外置存储 · 小型页面与蓝图包', version: '1.0.0',
  author: '隔离验收作者', license: '本机生成素材，仅用于验收', description: '一张小图片、一页界面和一张普通蓝图。',
} satisfies ExtensionMetadata;
export const storageNames = {
  asset: '外置存储 · 扩展图片', projectAsset: '外置存储 · 作品图片', graph: '外置存储 · 扩展蓝图',
  image: '外置存储 · 页面图片', text: '外置存储 · 页面文字', folder: '外置存储 · 项目归档', child: '外置存储 · 子目录',
};
export const storageIds = { asset: 'storage_picture', graph: 'storage_graph', image: 'storage_page_image', text: 'storage_page_text', folder: 'storage_folder', child: 'storage_child' };
export const storageImageSize = { width: 64, height: 32 };
export const storageHash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
export const storageDigest = async (file: string) => storageHash(await fs.readFile(file));

export function containedStoragePath(base: string, file: string, allowRoot = false) {
  const root = path.resolve(base), target = path.resolve(file), relative = path.relative(root, target);
  assert.ok((allowRoot || relative !== '') && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative), '只能访问本轮隔离目录内的绝对路径：' + target);
  return target;
}

function picture(project = false) {
  const image = new PNG({ ...storageImageSize });
  for (let row = 0; row < image.height; row++) for (let column = 0; column < image.width; column++) {
    const offset = (row * image.width + column) * 4;
    image.data.set(project ? [118, 66, 165, 255] : column < image.width / 2 ? [32, 156, 101, 255] : [237, 137, 56, 255], offset);
  }
  return PNG.sync.write(image);
}

export function storageNarrative(project: Project) {
  return { nodes: project.nodes, chapters: project.chapters, scenes: project.scenes, entryId: project.entryId, characters: project.characters, variables: project.variables };
}

export async function createStorageFixture(scratch: string, includePageLogic = false) {
  const sandbox = path.resolve(scratch);
  await fs.mkdir(sandbox, { recursive: true });
  assert.equal((await fs.realpath(sandbox)).toLowerCase(), sandbox.toLowerCase(), '验收 scratch 不能经过链接。');
  const authorDirectory = containedStoragePath(sandbox, path.join(sandbox, 'author'));
  const recipientDirectory = containedStoragePath(sandbox, path.join(sandbox, 'recipient'));
  const packages = containedStoragePath(sandbox, path.join(sandbox, 'packages'));
  for (const directory of [authorDirectory, recipientDirectory]) await fs.mkdir(path.join(directory, 'assets'), { recursive: true });
  await fs.mkdir(packages);
  const author = createProject('外置扩展包的隔离制作工程');
  author.id = 'qa_extension_storage_author'; author.width = 1280; author.height = 720;
  author.assets.push({ id: storageIds.asset, name: storageNames.asset, kind: 'image', category: 'ui', path: 'assets/package-picture.png', ...storageImageSize });
  author.ui.pages = { ...author.ui.pages, say: { layout: 'custom', showQuickMenu: false } };
  author.ui.components.push(
    { id: storageIds.image, name: storageNames.image, kind: 'image', page: 'say', text: '', assetId: storageIds.asset, x: .1, y: .68, width: .1, height: .1 },
    { id: storageIds.text, name: storageNames.text, kind: 'text', page: 'say', text: '共享包中的固定文字', x: .24, y: .68, width: .6, height: .1, style: { fontSize: 30, textColor: '#ffffff' } },
    { id: 'storage_dialogue', name: '当前对白', kind: 'text', page: 'say', binding: 'dialogue', text: '', x: .1, y: .82, width: .8, height: .15, style: { fontSize: 28, textColor: '#ffffff' } },
  );
  const graph = createBlueprintGraph('function', storageNames.graph); graph.id = storageIds.graph; author.blueprints.push(graph);
  if (includePageLogic) {
    const events = createUiEventGraph(author, 'ui:say', '外置存储 · 页面逻辑');
    const entry = events.nodes[0], branch = blueprintNodeDefaults('branch', 1);
    const output = entry.pins.find(pin => pin.dataType === 'exec' && pin.direction === 'output');
    const input = branch.pins.find(pin => pin.dataType === 'exec' && pin.direction === 'input');
    assert.ok(output && input);
    events.nodes.push(branch);
    assert.equal(connectBlueprintPins(events, entry.id, output.id, branch.id, input.id), undefined);
  }
  const authorImage = path.join(authorDirectory, author.assets[0].path);
  await fs.writeFile(authorImage, picture(), { flag: 'wx' });
  const authorFile = path.join(authorDirectory, 'project.vns.json');
  const savedAuthor = (await saveProject(authorFile, author)).project;
  const savedAuthorImage = path.join(authorDirectory, savedAuthor.assets.find(asset => asset.id === storageIds.asset)!.path);
  const folder = await exportExtension(savedAuthor, authorDirectory, packages, { pages: ['say'], blueprints: [storageIds.graph] }, storageMetadata);
  const source = await readExtensionFolder(folder);
  assert.equal(source.manifest.files.length, 1); assert.equal(source.project.assets.length, 1);
  assert.deepEqual(source.manifest.provides.map(resource => resource.kind).sort(), ['blueprint', 'page']);
  const recipient = createProject('外置扩展包的独立接收工程');
  recipient.id = 'qa_extension_storage_recipient'; recipient.width = 1280; recipient.height = 720;
  recipient.playerDefaults = { fullscreen: false, windowSize: '1280x720' };
  recipient.ui.pages = { ...recipient.ui.pages, say: { layout: 'native', showQuickMenu: false } };
  recipient.assets.push({ id: 'storage_project_picture', name: storageNames.projectAsset, kind: 'image', category: 'scene', path: 'assets/project-picture.png', ...storageImageSize });
  recipient.contentBrowser = { folders: [{ id: storageIds.folder, name: storageNames.folder }, { id: storageIds.child, name: storageNames.child, parentId: storageIds.folder }], assignments: {}, favorites: [] };
  const passage = recipient.nodes.find(node => node.kind === 'passage'); assert.ok(passage?.kind === 'passage');
  passage.lines[0].text = '作品自己的故事不会被扩展安装和编辑改变。';
  const recipientImage = path.join(recipientDirectory, recipient.assets[0].path);
  await fs.writeFile(recipientImage, picture(true), { flag: 'wx' });
  const recipientFile = path.join(recipientDirectory, 'project.vns.json');
  const savedRecipient = (await saveProject(recipientFile, recipient)).project;
  const savedRecipientImage = path.join(recipientDirectory, savedRecipient.assets.find(asset => asset.id === 'storage_project_picture')!.path);
  return { authorFile, authorImage: savedAuthorImage, recipientFile, recipientImage: savedRecipientImage, folder, source, recipient: savedRecipient };
}

export async function storageTreeHashes(directory: string): Promise<Record<string, string>> {
  const root = path.resolve(directory), hashes: Record<string, string> = {};
  assert.equal((await fs.realpath(root)).toLowerCase(), root.toLowerCase(), '只读取本轮普通目录内的包文件。');
  const visit = async (parent: string) => {
    for (const entry of await fs.readdir(parent, { withFileTypes: true })) {
      const file = containedStoragePath(root, path.join(parent, entry.name));
      assert.ok(!entry.isSymbolicLink(), '隔离包目录不能包含链接：' + file);
      if (entry.isDirectory()) await visit(file);
      else { assert.ok(entry.isFile(), '隔离包只接受普通文件。'); hashes[path.relative(root, file).replaceAll('\\', '/')] = await storageDigest(file); }
    }
  };
  await visit(root);
  return Object.fromEntries(Object.entries(hashes).sort(([first], [second]) => first.localeCompare(second)));
}

export async function createStorageRun(root: string, surface: 'editor' | 'runtime') {
  const parent = path.resolve(root, 'artifacts/extension-storage-2026-11-25', surface);
  await fs.mkdir(parent, { recursive: true });
  const output = await fs.mkdtemp(path.join(parent, 'run-'));
  assert.equal((await fs.realpath(output)).toLowerCase(), path.resolve(output).toLowerCase(), '本轮 run 不能经过链接。');
  return { output, scratch: path.join(output, 'scratch') };
}

export async function cleanStorageScratch(root: string, output: string, scratch: string) {
  const result: { removed: string[]; absent: string[]; errors: { path: string; error: string }[] } = { removed: [], absent: [], errors: [] };
  const run = await fs.realpath(path.resolve(output));
  const relative = path.relative(path.resolve(root, 'artifacts/extension-storage-2026-11-25'), run);
  assert.match(relative, /^(?:editor|runtime)[\\/]run-[^\\/]+$/);
  const target = containedStoragePath(run, scratch);
  assert.equal(target.toLowerCase(), path.join(run, 'scratch').toLowerCase(), '只能删除本轮 run 下的 scratch。');
  try {
    assert.equal((await fs.realpath(target)).toLowerCase(), target.toLowerCase(), '清理目标不能经过链接。');
    assert.ok((await fs.lstat(target)).isDirectory(), '清理目标必须是 scratch 目录。');
    await fs.rm(target, { recursive: true, force: false, maxRetries: 0 }); result.removed.push(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') result.absent.push(target);
    else result.errors.push({ path: target, error: String(error) });
  }
  await fs.writeFile(path.join(run, 'cleanup.json'), JSON.stringify(result, null, 2));
  return result;
}
