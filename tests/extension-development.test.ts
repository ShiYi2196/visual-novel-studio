import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { ensureAssetAssignments } from '../src/core/asset-library';
import { createExtensionDevelopmentProject } from '../src/core/extension-development';
import { type ExtensionMetadata, type ExtensionSelection } from '../src/core/extension-authoring';
import { extensionMediaPath, packageContents } from '../src/core/extension-package';
import { packageResourceOrigins, shippedExtensionOrigins } from '../src/core/extension-provenance';
import { type ExtensionOrigin } from '../src/core/extension-state';
import { extensionThemeIds } from '../src/core/extension-theme';
import { exportSettingsSchema } from '../src/core/export-settings';
import { parseExtensionManifest, type ExtensionManifest, type ExtensionSource } from '../src/core/extensions';
import { assetFiles, createProject, projectSchema, type Project } from '../src/core/model';
import { projectIdentities } from '../src/core/project-references';
import { projectGraphs } from '../src/core/project-resources';
import { createExtensionDevelopmentCopy } from '../src/desktop/extension-development';
import { exportExtension } from '../src/desktop/extension-export';
import { ExtensionLibrary, readExtensionFolder } from '../src/desktop/extension-library';
import { assetSourcePath, loadProject, PROJECT_FILENAME, saveProject } from '../src/desktop/project-store';
import { adopt, control, expectCandidate, graphOf, install, livelyPage, objectControls, objectPageProject, packageSource, sayControls, sayPage, sha256 } from './helpers/extension-packages';

const metadata: ExtensionMetadata = { id: 'author.development', name: '开发副本测试扩展', version: '1.0.0', author: '本次作者', license: '本次许可', description: '完整普通工程开发副本' };
const ancestor: ExtensionOrigin = { id: 'author.development-ancestor', name: '祖先界面', version: '0.8.0', author: '祖先作者', license: '祖先许可须保留' };
const imageBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/jqkAAAAASUVORK5CYII=', 'base64');
const framePath = 'assets/界面/frame.png';
const unusedPath = 'assets/unused.png';
const media: Record<string, Buffer> = {
  [framePath]: imageBytes,
  'assets/tick.ogg': Buffer.concat([Buffer.from('OggS'), Buffer.alloc(24)]),
  'assets/kai.ttf': Buffer.concat([Buffer.from([0, 1, 0, 0]), Buffer.alloc(16)]),
  'assets/film.mp4': Buffer.concat([Buffer.alloc(4), Buffer.from('ftypisom')]),
  'assets/hero/skeleton.json': Buffer.from('{"skeleton":{"spine":"4.2.0"}}'),
  'assets/hero/skeleton.atlas': Buffer.from('page_0.png\nsize: 1,1\n\npage_1.png\nsize: 1,1\n'),
  'assets/hero/page_0.png': Buffer.concat([imageBytes, Buffer.from('page-zero')]),
  'assets/hero/page_1.png': Buffer.concat([imageBytes, Buffer.from('page-one')]),
  [unusedPath]: Buffer.concat([imageBytes, Buffer.from('unoffered-media')]),
};
const provides: ExtensionManifest['provides'] = [
  sayPage(),
  { kind: 'blueprint', id: 'utility', name: '附带蓝图' },
  { kind: 'flowStyle', id: 'node_look', name: '蓝灰节点外观' },
  { kind: 'theme', id: extensionThemeIds.dialogueOpacity, name: '对白框不透明度', slot: 'dialogueOpacity' },
];
const selection: ExtensionSelection = { pages: ['say'], blueprints: ['utility'], flowStyles: ['node_look'], themes: ['dialogueOpacity'] };
const originOf = ({ id, name, version, author, license }: ExtensionMetadata): ExtensionOrigin => ({ id, name, version, author, license });

function fullProject() {
  const { project } = livelyPage();
  project.name = '包作者保存的完整工程';
  project.assets = [
    { id: 'frame', name: '边框', kind: 'image', path: framePath, sourcePath: 'E:/作者自己的素材/frame.png' },
    { id: 'tick', name: '滴答', kind: 'audio', path: 'assets/tick.ogg' },
    { id: 'kai', name: '楷体', kind: 'font', path: 'assets/kai.ttf' },
    { id: 'film', name: '影片', kind: 'video', path: 'assets/film.mp4' },
    { id: 'hero', name: '骨骼', kind: 'spine', path: 'assets/hero/skeleton.json', spine: {
      version: '4.2.0', atlasPath: 'assets/hero/skeleton.atlas',
      pages: [{ name: 'page_0.png', path: 'assets/hero/page_0.png', width: 1, height: 1 }, { name: 'page_1.png', path: 'assets/hero/page_1.png', width: 1, height: 1 }],
      animations: [{ name: 'idle', duration: 1 }], skins: ['default'], bounds: { x: 0, y: 0, width: 1, height: 1 },
    } },
    { id: 'unused', name: '未提供但属于包工程的立绘', kind: 'image', path: unusedPath },
  ];
  project.ui.components.push(...objectControls(control('frame_view', 'say', 'image', { name: '边框图像', assetId: 'frame' }),
    control('mascot', 'say', 'spine', { assetId: 'hero' }), control('film_view', 'say', 'video', { assetId: 'film' }),
    control('unoffered_title', 'main', 'text', { text: '包工程里原有的其他页面' })));
  project.ui.components.find(component => component.id === 'body')!.style = { fontAssetId: 'kai' };
  project.ui.components.find(component => component.id === 'go')!.clickSoundId = 'tick';
  project.ui.pages!.main = { layout: 'custom' };
  project.ui.dialogueOpacity = .42;
  project.ui.flowStyles = [{ id: 'node_look', name: '蓝灰节点外观', style: { fontAssetId: 'kai', fontSize: 28 } }];
  graphOf(project, 'utility', '附带蓝图', [{ id: 'utility_start', type: 'event' }]);
  graphOf(project, 'private_graph', '未提供但属于包工程的蓝图', [{ id: 'private_start', type: 'event' }]);
  project.characters = [{ id: 'source_hero', name: '包工程里原有的角色', color: '#ffffff', expressions: [{ id: 'plain', name: '普通', assetId: 'unused' }] }];
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage && passage.kind === 'passage');
  passage.lines[0].text = '包工程里原有的额外剧情';
  project.exportSettings = exportSettingsSchema.parse({ fileName: '来源发行名', directory: 'E:/作者自己的发布位置' });
  project.extensions = { formatVersion: 2, installed: [], adoptions: [], credits: [{ ...ancestor,
    resourceIds: ['note', 'body', 'frame', 'node_look'], pages: [{ schemeId: 'base', slot: 'say' }], themes: ['dialogueOpacity'] }] };
  ensureAssetAssignments(project);
  return projectSchema.parse(project);
}

interface PackageOptions {
  project?: Project;
  files?: Record<string, Buffer>;
  provides?: ExtensionManifest['provides'];
  dependencies?: ExtensionManifest['dependencies'];
}

async function writePackage(directory: string, options: PackageOptions = {}) {
  const files = options.files ?? media;
  const source = packageSource(metadata.id, metadata.version, options.project ?? fullProject(), options.provides ?? provides,
    { ...metadata, dependencies: options.dependencies });
  const projectBytes = Buffer.from(JSON.stringify(source.project, null, 2) + '\n');
  const manifest = parseExtensionManifest({ ...source.manifest, project: sha256(projectBytes),
    files: Object.entries(files).map(([file, bytes]) => ({ path: file, sha256: sha256(bytes) })) });
  await fs.mkdir(directory, { recursive: true });
  for (const [file, bytes] of Object.entries(files)) {
    const target = path.join(directory, file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, bytes);
  }
  await fs.writeFile(path.join(directory, PROJECT_FILENAME), projectBytes);
  const manifestPath = path.join(directory, 'extension.vns.json');
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  return { manifestPath, manifest, source: { manifest, project: source.project }, files };
}

async function fixture(context: TestContext, storage: 'cached' | 'bundled' = 'cached', options: PackageOptions = {}) {
  const parent = path.resolve(process.env.VNS_TEST_TEMP_ROOT ?? 'artifacts/extension-development-2026-11-25', 'extension-development-unit');
  const createdParent = await fs.mkdir(parent, { recursive: true });
  const directory = await fs.mkdtemp(path.join(parent, 'run-'));
  const owned = await fs.lstat(directory);
  context.after(async () => {
    const info = await fs.lstat(directory), actual = await fs.realpath(directory), boundary = await fs.realpath(parent);
    const relative = path.relative(boundary, actual);
    assert.ok(info.isDirectory() && !info.isSymbolicLink());
    assert.deepEqual([info.dev, info.ino], [owned.dev, owned.ino]);
    assert.ok(relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
    assert.match(path.basename(actual), /^run-/);
    assert.equal(path.relative(path.join(boundary, path.basename(directory)), actual), '');
    await fs.rm(actual, { recursive: true, force: true });
    if (createdParent) {
      assert.equal(path.relative(await fs.realpath(parent), parent), '');
      assert.equal((await fs.lstat(parent)).isSymbolicLink(), false);
      await fs.rmdir(parent).catch(error => { if (!['ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error; });
    }
  });
  const cache = path.join(directory, 'cache'), bundled = path.join(directory, 'bundled'), outputParent = path.join(directory, 'development');
  await Promise.all([fs.mkdir(cache), fs.mkdir(bundled), fs.mkdir(outputParent)]);
  const library = new ExtensionLibrary(cache, bundled);
  const sourceFolder = storage === 'cached' ? path.join(directory, 'source') : path.join(bundled, 'test-package');
  const written = await writePackage(sourceFolder, options);
  if (storage === 'cached') await library.add(written.manifestPath);
  const packageFolder = await library.getDirectory(written.manifest.id, written.manifest.version);
  const target = path.join(outputParent, `${written.manifest.id}-${written.manifest.version}-dev`);
  return { directory, cache, bundled, outputParent, sourceFolder, packageFolder, library, target, ...written };
}

async function snapshot(root: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  const walk = async (directory: string, prefix = '') => {
    const entries = (await fs.readdir(directory, { withFileTypes: true })).sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name, file = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) result[relative] = `link:${await fs.readlink(file)}`;
      else if (entry.isDirectory()) { result[relative + '/'] = 'directory'; await walk(file, relative); }
      else { assert.ok(entry.isFile(), file); result[relative] = sha256(await fs.readFile(file)); }
    }
  };
  await walk(root);
  return result;
}

function expectOrigins(actual: readonly ExtensionOrigin[], expected: readonly ExtensionOrigin[]) {
  const ordered = (origins: readonly ExtensionOrigin[]) => origins.map(origin => [origin.id, origin.version, origin.name, origin.author, origin.license])
    .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));
  assert.deepEqual(ordered(actual), ordered(expected));
}

function expectEntityIdentities(actual: Project, expected: Project) {
  const actualIds = projectIdentities(actual), expectedIds = projectIdentities(expected);
  actualIds.delete('project'); expectedIds.delete('project');
  assert.deepEqual(actualIds, expectedIds);
}

async function expectLocalMedia(project: Project, directory: string, source: Project, files: Record<string, Buffer>) {
  assert.deepEqual(project.assets.map(asset => asset.id), source.assets.map(asset => asset.id));
  for (const original of source.assets) {
    const asset = project.assets.find(item => item.id === original.id)!;
    assert.equal('sourcePath' in asset || 'externalPath' in asset || 'externalFiles' in asset, false);
    const before = assetFiles(original), after = assetFiles(asset);
    assert.equal(after.length, before.length, original.name);
    for (const [index, relative] of after.entries()) {
      const sourcePath = before[index], bytes = files[sourcePath];
      assert.ok(bytes, sourcePath);
      const expected = sourcePath.startsWith('assets/') && path.posix.dirname(sourcePath) !== 'assets'
        ? sourcePath : `assets/${sha256(bytes)}${path.posix.extname(sourcePath).toLowerCase()}`;
      assert.equal(relative, expected, original.name + '/' + sourcePath);
      const file = path.join(directory, relative);
      assert.equal(assetSourcePath(directory, asset, relative), file);
      assert.deepEqual(await fs.readFile(file), bytes, original.name + '/' + sourcePath);
    }
    if (original.spine) {
      assert.ok(asset.spine);
      assert.deepEqual(asset.spine.animations, original.spine.animations);
      assert.deepEqual(asset.spine.skins, original.spine.skins);
      assert.deepEqual(asset.spine.bounds, original.spine.bounds);
      assert.deepEqual(asset.spine.pages.map(page => [page.name, page.width, page.height]), original.spine.pages.map(page => [page.name, page.width, page.height]));
    }
  }
}

async function directoryLink(context: TestContext, target: string, link: string) {
  try { await fs.symlink(target, link, process.platform === 'win32' ? 'junction' : 'dir'); return true; }
  catch (error) {
    if (!['EPERM', 'EACCES', 'ENOSYS', 'ENOTSUP'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    context.skip('本机不能创建目录链接。');
    return false;
  }
}

test('核心开发副本只更换工程身份、发布设置和素材位置，完整保留原有实体与其他工程内容', () => {
  const source = packageSource(metadata.id, metadata.version, fullProject(), provides, metadata), before = structuredClone(source);
  const first = createExtensionDevelopmentProject(source, 'dev_first'), second = createExtensionDevelopmentProject(source, 'dev_second');
  assert.equal(first.project.id, 'dev_first');
  assert.equal(second.project.id, 'dev_second');
  assert.equal(first.project.name, `${metadata.name}（开发副本）`);
  assert.equal(first.project.exportSettings, undefined);
  expectEntityIdentities(first.project, source.project);
  for (const key of Object.keys(source.project) as (keyof Project)[]) {
    if (!['id', 'name', 'assets', 'extensions', 'exportSettings'].includes(key)) assert.deepEqual(first.project[key], source.project[key], key);
  }
  assert.equal(first.files.size, Object.keys(media).length);
  assert.ok([...first.files.values()].every(file => file.startsWith('assets/')));
  assert.deepEqual(second.files, first.files);
  expectOrigins(shippedExtensionOrigins(first.project), [ancestor, originOf(metadata)]);
  assert.deepEqual(source, before);
});

for (const storage of ['cached', 'bundled'] as const) test(`${storage === 'cached' ? '缓存逻辑路径' : '随附发行路径'}创建完整独立工程，包含所有媒体、来源及未提供的内容，旧库和原作品保持不变`, async context => {
  const item = await fixture(context, storage);
  const sourceBefore = await snapshot(item.sourceFolder), cacheBefore = await snapshot(item.cache), bundledBefore = await snapshot(item.bundled);
  const packageRead = await item.library.source(item.manifest.id, item.manifest.version);
  const storedFrame = storage === 'cached' ? extensionMediaPath(item.manifest.files[0].sha256, framePath) : framePath;
  assert.deepEqual(await fs.readFile(path.join(item.packageFolder, storedFrame)), imageBytes);
  const original = adopt(expectCandidate(install(createProject('已使用原扩展的作品'), packageRead)), metadata.id, 'say_page');
  original.ui.components.find(component => component.name === '扩展正文')!.text = '原作品本地改稿不进入开发副本';
  const originalRoot = path.join(item.directory, 'original-work');
  await fs.mkdir(originalRoot);
  await item.library.prepare(item.manifest, originalRoot, new Set(original.assets.flatMap(assetFiles)));
  await fs.writeFile(path.join(originalRoot, PROJECT_FILENAME), JSON.stringify(original, null, 2) + '\n');
  const originalBefore = await snapshot(originalRoot);
  const result = await createExtensionDevelopmentCopy(item.library, item.manifest, item.outputParent, [originalRoot]);
  assert.equal(result.directory, item.target);
  assert.equal(result.projectFile, path.join(result.directory, PROJECT_FILENAME));
  assert.match(result.projectId, /^dev_[a-f0-9]{32}$/);
  const reopened = await loadProject(result.projectFile);
  assert.equal(reopened.project.id, result.projectId);
  assert.notEqual(reopened.project.id, packageRead.project.id);
  assert.equal(result.name, `${metadata.name}（开发副本）`);
  expectEntityIdentities(reopened.project, packageRead.project);
  await expectLocalMedia(reopened.project, result.directory, packageRead.project, item.files);
  assert.deepEqual(reopened.project.characters, packageRead.project.characters);
  assert.deepEqual(reopened.project.nodes, packageRead.project.nodes);
  assert.deepEqual(projectGraphs(reopened.project), projectGraphs(packageRead.project));
  assert.equal(reopened.project.ui.components.find(component => component.id === 'note')!.text, '正文');
  assert.ok(reopened.project.ui.components.some(component => component.id === 'unoffered_title'));
  expectOrigins(shippedExtensionOrigins(reopened.project), [ancestor, originOf(metadata)]);
  assert.deepEqual((await fs.readdir(result.directory)).sort(), ['assets', 'project.vns.json', '开发说明.md', '界面蓝图'].sort());
  await assert.rejects(fs.access(path.join(result.directory, 'extension.vns.json')), { code: 'ENOENT' });
  const notes = await fs.readFile(path.join(result.directory, '开发说明.md'), 'utf8');
  for (const text of [metadata.id, metadata.version, metadata.author, metadata.license, '完整普通工程', '版本提高', '制作扩展', '不含发行清单', '另存为']) assert.ok(notes.includes(text), text);
  const savedRoot = path.join(item.directory, 'saved-as'), savedFile = path.join(savedRoot, PROJECT_FILENAME);
  const saved = await saveProject(savedFile, reopened.project, result.directory);
  expectEntityIdentities(saved.project, reopened.project);
  expectOrigins(shippedExtensionOrigins((await loadProject(savedFile)).project), [ancestor, originOf(metadata)]);
  for (const asset of saved.project.assets) {
    const originalAsset = reopened.project.assets.find(original => original.id === asset.id)!, originalFiles = assetFiles(originalAsset);
    for (const [index, relative] of assetFiles(asset).entries()) assert.deepEqual(await fs.readFile(assetSourcePath(savedRoot, asset, relative)), await fs.readFile(assetSourcePath(result.directory, originalAsset, originalFiles[index])));
  }
  assert.deepEqual(await snapshot(item.sourceFolder), sourceBefore);
  assert.deepEqual(await snapshot(item.cache), cacheBefore);
  assert.deepEqual(await snapshot(item.bundled), bundledBefore);
  assert.deepEqual(await snapshot(originalRoot), originalBefore);
});

test('源工程本身采用共享媒体逻辑路径时，副本仍改成可独立修改的普通素材', async context => {
  const logical = extensionMediaPath(sha256(imageBytes), framePath);
  const project = objectPageProject([control('picture', 'say', 'image', { assetId: 'picture_asset' }), ...sayControls()], source => {
    source.assets = [{ id: 'picture_asset', name: '逻辑路径图片', kind: 'image', path: logical }];
  });
  const item = await fixture(context, 'cached', { project, provides: [sayPage()], files: { [logical]: imageBytes } });
  const result = await createExtensionDevelopmentCopy(item.library, item.manifest, item.outputParent);
  const reopened = (await loadProject(result.projectFile)).project;
  await expectLocalMedia(reopened, result.directory, item.source.project, item.files);
  assert.equal(reopened.assets[0].path.startsWith('vns-extension-media/'), false);
  await fs.writeFile(assetSourcePath(result.directory, reopened.assets[0]), '这是副本中的修改');
  assert.deepEqual(await fs.readFile(path.join(item.packageFolder, logical)), imageBytes);
});

test('同一包的两份开发副本拥有不同工程编号，内部实体编号保持一致', async context => {
  const item = await fixture(context), secondParent = path.join(item.directory, 'second-development');
  await fs.mkdir(secondParent);
  const first = await createExtensionDevelopmentCopy(item.library, item.manifest, item.outputParent);
  const second = await createExtensionDevelopmentCopy(item.library, item.manifest, secondParent);
  assert.notEqual(first.projectId, second.projectId);
  expectEntityIdentities((await loadProject(first.projectFile)).project, (await loadProject(second.projectFile)).project);
});

test('修改副本页面和普通素材后能重新制作新版本，生成新校验值并延续原作者许可', async context => {
  const item = await fixture(context), libraryBefore = await snapshot(item.cache), sourceBefore = await snapshot(item.sourceFolder);
  const result = await createExtensionDevelopmentCopy(item.library, item.manifest, item.outputParent);
  const project = (await loadProject(result.projectFile)).project;
  project.ui.components.find(component => component.id === 'note')!.text = '新版本的正文';
  const picture = project.assets.find(asset => asset.id === 'frame')!, changed = Buffer.concat([imageBytes, Buffer.from('development-edited')]);
  await fs.writeFile(assetSourcePath(result.directory, picture), changed);
  const saved = await saveProject(result.projectFile, project, result.directory);
  const output = path.join(item.directory, 'exported');
  await fs.mkdir(output);
  const nextMetadata = { ...metadata, version: '1.1.0', author: '修改者', license: '修改者许可' };
  const exported = await exportExtension(saved.project, result.directory, output, selection, nextMetadata);
  const next = await readExtensionFolder(exported);
  assert.deepEqual(packageContents(next).problems, []);
  assert.equal(next.manifest.version, '1.1.0');
  assert.equal(next.project.ui.components.find(component => component.id === 'note')!.text, '新版本的正文');
  const nextPicture = next.project.assets.find(asset => asset.id === 'frame')!;
  assert.equal(next.manifest.files.find(file => file.path === nextPicture.path)!.sha256, sha256(changed));
  assert.notEqual(next.manifest.project, item.manifest.project);
  assert.equal(next.manifest.project, sha256(await fs.readFile(path.join(exported, PROJECT_FILENAME))));
  expectOrigins(shippedExtensionOrigins(next.project), [ancestor, originOf(metadata), originOf(nextMetadata)]);
  assert.deepEqual(await fs.readdir(output), ['author.development-1.1.0']);
  const receivingLibrary = new ExtensionLibrary(path.join(item.directory, 'receiving-cache'), path.join(item.directory, 'receiving-bundled'));
  assert.deepEqual(await receivingLibrary.add(path.join(exported, 'extension.vns.json')), next.manifest);
  assert.deepEqual(await snapshot(item.cache), libraryBefore);
  assert.deepEqual(await snapshot(item.sourceFolder), sourceBefore);
  await assert.rejects(fs.access(path.join(result.directory, 'extension.vns.json')), { code: 'ENOENT' });
});

for (const schemeId of ['base', 'source_scheme']) test(`零控件原生页及纯数值主题保留${schemeId}来源、各代作者及同版本不同许可`, async context => {
  const project = createProject('原生页与纯数值主题');
  project.schemaVersion = 9;
  project.ui.dialogueOpacity = .42;
  project.ui.pageInterfaces = { 'ui:save': { version: 1, inputs: [{ id: 'heading', name: '提示', direction: 'input', dataType: 'string', required: false, defaultValue: '存档' }], outputs: [] } };
  if (schemeId !== 'base') { project.ui.instances = [{ id: schemeId, name: '原始方案', components: [] }]; project.ui.activeInstanceId = schemeId; }
  const ancestors = [ancestor, { ...ancestor, id: 'author.second-ancestor', name: '另一祖先', author: '另一作者', license: '另一许可' }, { ...ancestor, license: '同一版本另一许可也须保留' }];
  const unrelated = { ...ancestor, id: 'author.unrelated', author: '未使用的作者' };
  project.extensions = { formatVersion: 2, installed: [], adoptions: [], credits: [
    ...ancestors.map(origin => ({ ...origin, resourceIds: [], pages: [{ schemeId, slot: 'save' as const }], themes: ['dialogueOpacity' as const] })),
    { ...unrelated, resourceIds: ['missing_media'] },
  ] };
  const offered: ExtensionManifest['provides'] = [
    { kind: 'page', id: 'save_page', name: '只带接口的存档页', slot: 'save', ...(schemeId === 'base' ? {} : { scheme: schemeId }) },
    { kind: 'theme', id: extensionThemeIds.dialogueOpacity, name: '对白框不透明度', slot: 'dialogueOpacity' },
  ];
  const item = await fixture(context, 'bundled', { project, provides: offered, files: {} });
  const result = await createExtensionDevelopmentCopy(item.library, item.manifest, item.outputParent);
  const copied = (await loadProject(result.projectFile)).project;
  assert.deepEqual(copied.assets, []);
  assert.deepEqual(copied.ui.components, []);
  assert.deepEqual(copied.ui.pageInterfaces, item.source.project.ui.pageInterfaces);
  assert.equal(copied.ui.dialogueOpacity, .42);
  assert.ok(copied.schemaVersion >= 9);
  const current = copied.extensions!.credits!.find(credit => credit.id === metadata.id)!;
  assert.deepEqual(current.pages, [{ schemeId, slot: 'save' }]);
  assert.deepEqual(current.themes, ['dialogueOpacity']);
  expectOrigins(shippedExtensionOrigins(copied), [...ancestors, originOf(metadata)]);
  const resources = packageContents({ manifest: item.manifest, project: copied }).resources;
  for (const resource of resources) expectOrigins(packageResourceOrigins(copied, resource, schemeId), [...ancestors, originOf(metadata)]);
  const exportParent = path.join(item.directory, 'next-version');
  await fs.mkdir(exportParent);
  const nextMetadata = { ...metadata, version: '1.1.0', author: '下一代作者', license: '下一代许可' };
  const exported = await exportExtension(copied, result.directory, exportParent, { pages: ['save'], blueprints: [], themes: ['dialogueOpacity'] }, nextMetadata);
  expectOrigins(shippedExtensionOrigins((await readExtensionFolder(exported)).project), [...ancestors, originOf(metadata), originOf(nextMetadata)]);
});

test('过期预览在创建目标前拒绝，原目录保持不变', async context => {
  const item = await fixture(context), before = await snapshot(item.directory);
  const stale = parseExtensionManifest({ ...item.manifest, description: '已经过期的预览描述' });
  await assert.rejects(createExtensionDevelopmentCopy(item.library, stale, item.outputParent), /来源或版本已变化/);
  assert.deepEqual(await snapshot(item.directory), before);
});

test('已有目录和普通文件均不覆盖', async context => {
  for (const kind of ['directory', 'file'] as const) await context.test(kind, async child => {
    const item = await fixture(child);
    if (kind === 'directory') { await fs.mkdir(item.target); await fs.writeFile(path.join(item.target, '作者原文件.txt'), '不要覆盖'); }
    else await fs.writeFile(item.target, '原来的普通文件');
    const before = await snapshot(item.directory);
    await assert.rejects(createExtensionDevelopmentCopy(item.library, item.manifest, item.outputParent), /目标已存在/);
    assert.deepEqual(await snapshot(item.directory), before);
  });
});

test('共享库、随附库、已有工程及受保护目录内均不能创建开发副本', async context => {
  const item = await fixture(context), projectRoot = path.join(item.directory, 'existing-work'), nested = path.join(projectRoot, 'nested');
  await fs.mkdir(nested, { recursive: true });
  await fs.writeFile(path.join(projectRoot, PROJECT_FILENAME), JSON.stringify(createProject('已有工程')));
  const before = await snapshot(item.directory);
  for (const parent of [item.cache, item.bundled]) await assert.rejects(createExtensionDevelopmentCopy(item.library, item.manifest, parent), /共享包库.*随附包目录.*当前工程之外/);
  await assert.rejects(createExtensionDevelopmentCopy(item.library, item.manifest, nested), /不能放进已有工程/);
  await assert.rejects(createExtensionDevelopmentCopy(item.library, item.manifest, nested, [projectRoot]), /当前工程之外/);
  await assert.rejects(createExtensionDevelopmentCopy(item.library, item.manifest, item.outputParent, [path.join(item.target, 'protected-child')]), /当前工程之外/);
  await assert.rejects(createExtensionDevelopmentCopy(item.library, item.manifest, 'relative-development'), /绝对路径/);
  assert.deepEqual(await snapshot(item.directory), before);
});

test('父路径经过链接时拒绝，已有目标链接也不被删除或替换', async context => {
  for (const kind of ['parent-link', 'target-link'] as const) await context.test(kind, async child => {
    const item = await fixture(child), linkedRoot = path.join(item.directory, 'linked-root');
    await fs.mkdir(linkedRoot);
    await fs.writeFile(path.join(linkedRoot, '保留.txt'), '链接指向的原文件');
    const link = kind === 'parent-link' ? path.join(item.directory, 'linked-parent') : item.target;
    if (!await directoryLink(child, linkedRoot, link)) return;
    const before = await snapshot(item.directory);
    await assert.rejects(createExtensionDevelopmentCopy(item.library, item.manifest, kind === 'parent-link' ? link : item.outputParent), kind === 'parent-link' ? /不能经过链接/ : /目标已存在/);
    assert.deepEqual(await snapshot(item.directory), before);
    assert.equal(await fs.readFile(path.join(linkedRoot, '保留.txt'), 'utf8'), '链接指向的原文件');
  });
});

test('遗漏额外素材校验、额外脚本及外部文件映射时明确拒绝，未写入目标', async context => {
  for (const kind of ['unlisted', 'script', 'external-path', 'external-files'] as const) await context.test(kind, async child => {
    const project = fullProject(), files = { ...media };
    if (kind === 'unlisted') delete files[unusedPath];
    else if (kind === 'script') project.assets.push({ id: 'extra_script', name: '额外脚本', kind: 'script', path: 'assets/extra.rpy' });
    else if (kind === 'external-path') project.assets.find(asset => asset.id === 'unused')!.externalPath = 'E:/包外素材/unused.png';
    else project.assets.find(asset => asset.id === 'unused')!.externalFiles = { [unusedPath]: 'E:/包外素材/unused.png' };
    const item = await fixture(child, 'bundled', { project, files }), before = await snapshot(item.directory);
    await assert.rejects(createExtensionDevelopmentCopy(item.library, item.manifest, item.outputParent), kind === 'unlisted' ? /完整的工程素材.*未包含.*未提供但属于包工程的立绘/ : /外部文件或脚本/);
    assert.deepEqual(await snapshot(item.directory), before);
    assert.deepEqual(item.source.project, projectSchema.parse(project));
  });
});

test('仍带安装或采用记录的包工程必须先重新制作独立发行包，不创建目标', async context => {
  const upstream = packageSource('author.upstream-development', '1.0.0', objectPageProject(sayControls()), [sayPage()]);
  for (const kind of ['installed', 'adopted'] as const) await context.test(kind, async child => {
    const installed = expectCandidate(install(objectPageProject(sayControls()), upstream));
    const project = kind === 'adopted' ? adopt(installed, upstream.manifest.id, 'say_page') : installed;
    const item = await fixture(child, 'bundled', { project, provides: [sayPage()], files: {} }), before = await snapshot(item.directory);
    await assert.rejects(createExtensionDevelopmentCopy(item.library, item.manifest, item.outputParent), /安装或采用记录.*重新生成独立发行包/);
    assert.deepEqual(await snapshot(item.directory), before);
  });
});

test('声明其他包依赖的工程拒绝创建可重新制作的副本，避免再分享丢失依赖', async context => {
  const item = await fixture(context, 'bundled', { dependencies: [{ id: 'author.required-package', version: '1.0.0' }] }), before = await snapshot(item.directory);
  assert.throws(() => createExtensionDevelopmentProject(item.source, 'dev_dependency'), /依赖.*尚不能编辑并保留依赖声明/);
  await assert.rejects(createExtensionDevelopmentCopy(item.library, item.manifest, item.outputParent), /依赖.*尚不能编辑并保留依赖声明/);
  assert.deepEqual(await snapshot(item.directory), before);
});

test('缺失或改坏后面的媒体时撤回已经写入的文件，保留原来源和已有旁文件', async context => {
  for (const storage of ['cached', 'bundled'] as const) for (const kind of ['missing', 'corrupted'] as const) await context.test(`${storage}/${kind}`, async child => {
    const item = await fixture(child, storage), last = item.manifest.files.find(file => file.path === unusedPath)!;
    const relative = storage === 'cached' ? extensionMediaPath(last.sha256, last.path) : last.path, file = path.join(item.packageFolder, relative);
    if (kind === 'missing') await fs.unlink(file); else await fs.writeFile(file, '媒体被改坏了');
    await fs.writeFile(path.join(item.outputParent, '已有旁文件.txt'), '保留旁文件');
    const before = await snapshot(item.directory);
    await assert.rejects(createExtensionDevelopmentCopy(item.library, item.manifest, item.outputParent), kind === 'missing' ? { code: 'ENOENT' } : /文件校验未通过/);
    assert.deepEqual(await snapshot(item.directory), before);
    await assert.rejects(fs.access(item.target), { code: 'ENOENT' });
  });
});

test('清单哈希正确但媒体格式伪装仍被拒绝，前面复制的文件全部撤回', async context => {
  const item = await fixture(context, 'bundled', { files: { ...media, [unusedPath]: Buffer.from('MZ executable disguised as PNG') } }), before = await snapshot(item.directory);
  await assert.rejects(createExtensionDevelopmentCopy(item.library, item.manifest, item.outputParent), /文件内容与格式不符/);
  assert.deepEqual(await snapshot(item.directory), before);
});

test('工程文件写入失败时清除本次媒体和说明，旧库保持不变', async context => {
  const item = await fixture(context), before = await snapshot(item.directory), open = fs.open.bind(fs);
  const injected = context.mock.method(fs, 'open', async (file: Parameters<typeof fs.open>[0], flags: Parameters<typeof fs.open>[1], mode?: Parameters<typeof fs.open>[2]) => {
    if (String(file) === path.join(item.target, PROJECT_FILENAME) && flags === 'wx') throw new Error('注入工程写入故障');
    return open(file, flags, mode);
  });
  await assert.rejects(createExtensionDevelopmentCopy(item.library, item.manifest, item.outputParent), /注入工程写入故障/);
  assert.ok(injected.mock.callCount() > 0);
  assert.deepEqual(await snapshot(item.directory), before);
});

test('复制期间来源清单发生变化时整体撤回，不覆盖变化后的来源', async context => {
  const item = await fixture(context), original = item.library.developmentMedia.bind(item.library);
  const updated = { ...item.manifest, description: '复制期间由外部修改的清单' };
  context.mock.method(item.library, 'developmentMedia', async function* (manifest: ExtensionManifest) {
    yield* original(manifest);
    await fs.writeFile(path.join(item.packageFolder, 'extension.vns.json'), JSON.stringify(updated, null, 2) + '\n');
  });
  await assert.rejects(createExtensionDevelopmentCopy(item.library, item.manifest, item.outputParent), /复制期间扩展内容已改变/);
  assert.deepEqual(await fs.readdir(item.outputParent), []);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(item.packageFolder, 'extension.vns.json'), 'utf8')), updated);
});

test('外部占用第二个素材位置后写入拒绝，只撤回本次文件并保留占位文件', async context => {
  const item = await fixture(context), original = item.library.developmentMedia.bind(item.library), placed = createExtensionDevelopmentProject(item.source, 'dev_layout').files;
  let occupied: string | undefined, copied = 0;
  context.mock.method(item.library, 'developmentMedia', async function* (manifest: ExtensionManifest) {
    for await (const file of original(manifest)) {
      if (++copied === 2) { occupied = placed.get(file.source)!; await fs.writeFile(path.join(item.target, occupied), '外部占位文件', { flag: 'wx' }); }
      yield file;
    }
  });
  await assert.rejects(createExtensionDevelopmentCopy(item.library, item.manifest, item.outputParent), /已保留以免误删/);
  assert.ok(occupied);
  assert.equal(await fs.readFile(path.join(item.target, occupied), 'utf8'), '外部占位文件');
  assert.deepEqual(await snapshot(item.target), { 'assets/': 'directory', [occupied]: sha256('外部占位文件') });
});

test('已写入素材被外部改写后复制失败，保留被接管文件并明确报告', async context => {
  const item = await fixture(context), original = item.library.developmentMedia.bind(item.library);
  const retained = path.join(item.target, framePath), takenOver = '外部接管后的内容';
  context.mock.method(item.library, 'developmentMedia', async function* (manifest: ExtensionManifest) {
    for await (const file of original(manifest)) {
      yield file;
      if (file.source !== framePath) continue;
      assert.deepEqual(await fs.readFile(retained), imageBytes);
      await fs.writeFile(retained, takenOver);
      throw new Error('注入后续媒体读取故障');
    }
  });
  await assert.rejects(createExtensionDevelopmentCopy(item.library, item.manifest, item.outputParent), /注入后续媒体读取故障\n有文件被其他操作改变，已保留以免误删/);
  assert.equal(await fs.readFile(retained, 'utf8'), takenOver);
  assert.deepEqual(await snapshot(item.target), { 'assets/': 'directory', 'assets/界面/': 'directory', [framePath]: sha256(takenOver) });
});

test('紧凑来源未超过32MiB但展开后过大的开发工程，在创建目录或读取媒体前拒绝', async context => {
  const item = await fixture(context), before = await snapshot(item.directory), limit = 32 * 1024 * 1024;
  const project = projectSchema.parse(objectPageProject(sayControls()));
  project.scriptText = { format: 'vns-text-1', content: '' };
  const compactOverhead = Buffer.byteLength(JSON.stringify(project)), expandedOverhead = Buffer.byteLength(JSON.stringify(project, null, 2) + '\n');
  assert.ok(expandedOverhead > compactOverhead);
  project.scriptText.content = 'x'.repeat(limit - expandedOverhead + 1);
  assert.ok(Buffer.byteLength(JSON.stringify(project)) < limit);
  assert.ok(Buffer.byteLength(JSON.stringify(project, null, 2) + '\n') > limit);
  const source: ExtensionSource = packageSource(metadata.id, metadata.version, project, [sayPage()], metadata);
  context.mock.method(item.library, 'source', async () => source);
  const mediaRead = context.mock.method(item.library, 'developmentMedia', async function* () { throw new Error('不应读取媒体'); });
  await assert.rejects(createExtensionDevelopmentCopy(item.library, source.manifest, item.outputParent), /开发工程超过 32 MB/);
  assert.equal(mediaRead.mock.callCount(), 0);
  assert.deepEqual(await snapshot(item.directory), before);
});
