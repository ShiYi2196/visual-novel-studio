import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { retiredExtensionFixtureDirectory, retiredExtensionFixtures } from '../scripts/lib/retired-extension-fixtures';
import { extensionCoverFile, extensionCoverMaxBytes, extensionCoverPath, extensionCoverUrl } from '../src/core/extension-cover';
import { assetFiles, createProject, newNode, type Project } from '../src/core/model';
import { editorPagePresets } from '../src/core/editor-pages';
import { validateProject } from '../src/core/validate';
import { compileGodotStory } from '../src/runtime/godot-story';
import { extensionMediaPath, isExtensionMediaPath, packageContents } from '../src/core/extension-package';
import { planExtension, type ExtensionManifest } from '../src/core/extensions';
import { assetSourcePath, autosaveProject, loadProject, saveProject } from '../src/desktop/project-store';
import { ExtensionLibrary, extensionManifestFile, mediaContentProblem, readExtensionFolder, verifyProjectExtensionMedia } from '../src/desktop/extension-library';
import { isResolvedSharedMedia } from '../src/desktop/shared-extension-media';
import { TemplateLibrary } from '../src/desktop/template-library';
import { exportExtension } from '../src/desktop/extension-export';
import { inspectExtensionStorage } from '../src/desktop/extension-storage';
import { control, expectCandidate, nativeImagePage, objectPageProject, sayControls, sayPage, sha256 } from './helpers/extension-packages';

const imageBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/jqkAAAAASUVORK5CYII=', 'base64');
const otherImage = Buffer.concat([imageBytes, Buffer.from([1])]);
const packageKey = (manifest: ExtensionManifest) => sha256(`${manifest.id}@${manifest.version}`);
const framePath = 'assets/界面/frame.png';
const root = fileURLToPath(new URL('..', import.meta.url));

async function fixture(t: TestContext) {
  const parent = path.resolve(process.env.VNS_TEST_TEMP_ROOT ? path.join(process.env.VNS_TEST_TEMP_ROOT, 'extension-library-unit') : 'artifacts/extension-library-unit');
  await fs.mkdir(parent, { recursive: true });
  const directory = await fs.mkdtemp(path.join(parent, 'run-'));
  t.after(async () => {
    const actual = await fs.realpath(directory);
    assert.ok(actual.startsWith(await fs.realpath(parent) + path.sep));
    await fs.rm(actual, { recursive: true, force: true });
  });
  const source = path.join(directory, 'source');
  const cache = path.join(directory, 'cache');
  const bundled = path.join(directory, 'bundled');
  const projectRoot = path.join(directory, 'project');
  await Promise.all([fs.mkdir(source, { recursive: true }), fs.mkdir(projectRoot, { recursive: true })]);
  return { directory, source, cache, bundled, projectRoot, library: new ExtensionLibrary(cache, bundled) };
}

/** A dialogue page framed by one image, as a package's own project holds it. */
const framed = (setup: (project: Project) => void = () => undefined) => objectPageProject([control('frame_view', 'say', 'image', { assetId: 'frame' }), ...sayControls()], project => {
  project.assets.push({ id: 'frame', name: '边框', kind: 'image', path: framePath });
  setup(project);
});

interface Written { manifestPath: string; manifest: ExtensionManifest; directory: string }
/** Writes a package folder whose manifest vouches for exactly the bytes given. */
async function writePackage(directory: string, options: { project?: Project; files?: Record<string, Buffer | string>; version?: string; id?: string; provides?: ExtensionManifest['provides'] } = {}): Promise<Written> {
  const files = options.files ?? { [framePath]: imageBytes }, projectText = JSON.stringify(options.project ?? framed(), null, 2) + '\n';
  const manifest: ExtensionManifest = {
    format: 'vns-extension', formatVersion: 2, id: options.id ?? 'studio.test-media', name: '测试媒体扩展', version: options.version ?? '1.0.0',
    author: '测试作者', license: 'MIT', description: '', dependencies: [], bindings: [], provides: options.provides ?? [sayPage()], project: sha256(projectText),
    files: Object.entries(files).map(([file, bytes]) => ({ path: file, sha256: sha256(bytes) })),
  };
  for (const [file, bytes] of Object.entries(files)) {
    const target = path.join(directory, ...file.split('/'));
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, bytes);
  }
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(directory, 'project.vns.json'), projectText);
  const manifestPath = path.join(directory, 'extension.vns.json');
  await fs.writeFile(manifestPath, JSON.stringify(manifest));
  return { manifestPath, manifest, directory };
}
const stored = (manifest: ExtensionManifest, file = framePath) => extensionMediaPath(manifest.files.find(item => item.path === file)!.sha256, file);

async function plannedInstall(library: ExtensionLibrary, manifest: ExtensionManifest, projectRoot: string) {
  const project = createProject('扩展事务验证');
  const plan = planExtension(project, { kind: 'install', packageId: manifest.id }, await library.source(manifest.id, manifest.version));
  assert.equal(plan.changed, true, plan.problems.join('\n'));
  const candidate = expectCandidate(plan);
  const paths = candidate.assets.flatMap(assetFiles);
  await library.prepare(manifest, projectRoot, new Set(paths));
  await verifyProjectExtensionMedia(projectRoot, paths);
  return { project, candidate, paths };
}

test('extension covers use only indexed local package identity, version and digest', async t => {
  const { source, bundled, cache, library } = await fixture(t);
  const first = await writePackage(path.join(bundled, 'local'), { files: { [framePath]: imageBytes, [extensionCoverPath]: otherImage } });
  const second = await writePackage(source, { version: '2.0.0', files: { [framePath]: otherImage, [extensionCoverPath]: imageBytes } });
  await library.add(second.manifestPath);
  await library.list();
  const preview = (manifest: ExtensionManifest, hash = manifest.files.at(-1)!.sha256) => library.cover(manifest.id, manifest.version, hash);
  assert.deepEqual(await preview(first.manifest), otherImage);
  assert.deepEqual(await preview(second.manifest), imageBytes);
  assert.match(extensionCoverUrl(first.manifest)!, /^studio-asset:\/\/extension-cover\/studio\.test-media\/1\.0\.0\/[a-f0-9]{64}\?revision=0$/);
  assert.equal(await preview(first.manifest, second.manifest.files.at(-1)!.sha256), undefined);
  assert.equal(await library.cover('../local', first.manifest.version, first.manifest.files.at(-1)!.sha256), undefined);
  assert.equal(await library.cover(first.manifest.id, '../cache', first.manifest.files.at(-1)!.sha256), undefined);
  assert.equal(await library.cover(first.manifest.id, first.manifest.version, '../local'), undefined);
  const cached = path.join(cache, packageKey(second.manifest), stored(second.manifest, extensionCoverPath));
  await fs.writeFile(cached, otherImage);
  assert.equal(await preview(second.manifest), undefined);
  assert.ok((await library.cacheSnapshot()).files.every(file => !file.relative.endsWith(stored(second.manifest, extensionCoverPath))));
  await fs.unlink(cached);
  assert.equal(await preview(second.manifest), undefined);
  await library.add(second.manifestPath);
  assert.deepEqual(await preview(second.manifest), imageBytes);
});

test('absent and invalid optional covers do not block importing or adding valid project content', async t => {
  const { source, projectRoot, library } = await fixture(t);
  const oversized = Buffer.alloc(extensionCoverMaxBytes + 1);
  const wide = Buffer.from(otherImage); wide.writeUInt32BE(2049, 16);
  for (const [index, cover] of [undefined, oversized, wide, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')].entries()) {
    const input = await writePackage(path.join(source, String(index)), { version: `${index + 1}.0.0`, files: { [framePath]: imageBytes, [extensionCoverPath]: cover ?? otherImage } });
    if (!cover) await fs.unlink(path.join(input.directory, extensionCoverPath));
    await library.add(input.manifestPath);
    await library.list();
    assert.equal(await library.cover(input.manifest.id, input.manifest.version, input.manifest.files.at(-1)!.sha256), undefined);
    const installed = await plannedInstall(library, input.manifest, projectRoot);
    assert.deepEqual(installed.paths, [stored(input.manifest)]);
  }
});

test('a project asset does not become optional merely because it is named like a cover', async t => {
  const { source, library } = await fixture(t);
  const project = framed(work => { work.assets[0].path = extensionCoverPath; });
  const input = await writePackage(source, { project, files: { [extensionCoverPath]: imageBytes } });
  await fs.unlink(path.join(source, extensionCoverPath));
  await assert.rejects(library.add(input.manifestPath), { code: 'ENOENT' });
});

test('a linked cover is not shown even when its bytes and digest would otherwise match', async t => {
  const { bundled, directory, library } = await fixture(t);
  const input = await writePackage(path.join(bundled, 'local'), { files: { [framePath]: imageBytes, [extensionCoverPath]: otherImage } });
  const external = path.join(directory, 'external-cover.png'), preview = path.join(input.directory, extensionCoverPath);
  await fs.rename(preview, external);
  try { await fs.symlink(external, preview, 'file'); }
  catch (error) {
    if (!['EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    t.skip('Windows 无创建文件符号链接的权限'); return;
  }
  await library.list();
  assert.equal(await library.cover(input.manifest.id, input.manifest.version, input.manifest.files.at(-1)!.sha256), undefined);
});

test('adds a package only after checking each file against the manifest, and keeps what it cached as it was', async t => {
  const { source, cache, library } = await fixture(t);
  const { manifestPath, manifest } = await writePackage(source);
  await fs.writeFile(path.join(source, ...framePath.split('/')), Buffer.from('wrong bytes'));
  await assert.rejects(library.add(manifestPath), /文件校验未通过/);
  assert.equal(await fs.readdir(cache).then(names => names.length).catch(error => error.code === 'ENOENT' ? 0 : Promise.reject(error)), 0);

  await fs.writeFile(path.join(source, ...framePath.split('/')), imageBytes);
  assert.deepEqual(await library.add(manifestPath), manifest);
  assert.deepEqual(await library.list(), [manifest]);
  assert.deepEqual(await library.add(manifestPath), manifest, 'adding the same package again changes nothing');
  assert.deepEqual((await fs.readdir(cache)).filter(name => !name.startsWith('.')), [packageKey(manifest)]);
  const read = await library.source(manifest.id, manifest.version);
  assert.deepEqual(read.manifest, manifest);
  assert.deepEqual(packageContents(read).problems, []);
  const cachedImage = path.join(cache, packageKey(manifest), stored(manifest));
  assert.deepEqual(await fs.readFile(cachedImage), imageBytes);

  await fs.writeFile(cachedImage, Buffer.from('corrupted cache'));
  await assert.rejects(library.prepare(manifest, path.join(source, 'project'), new Set([stored(manifest)])), /文件校验未通过/);
  assert.deepEqual(await fs.readFile(cachedImage), Buffer.from('corrupted cache'));
});

test('a package whose project was changed, is missing, or holds content it cannot carry is not added', async t => {
  const { source, cache, library } = await fixture(t);
  const tampered = await writePackage(path.join(source, 'tampered'));
  const projectFile = path.join(tampered.directory, 'project.vns.json');
  await fs.writeFile(projectFile, (await fs.readFile(projectFile, 'utf8')).replace('扩展正文', '改过的正文'));
  await assert.rejects(library.add(tampered.manifestPath), /工程文件与清单不符/);
  await fs.rm(projectFile);
  await assert.rejects(library.add(tampered.manifestPath), /缺少 project\.vns\.json/);

  const listener = await writePackage(path.join(source, 'listener'), { id: 'studio.listener', project: framed(project => {
    project.blueprints.push({ id: 'listen', name: '点击时', kind: 'ui', links: [], exposedInputs: [], exposedOutputs: [],
      nodes: [{ id: 'click', type: 'eventClick', name: '点击控件时', x: 0, y: 0, pins: [], properties: { componentId: 'note' }, collapsed: false }] });
  }) });
  await assert.rejects(library.add(listener.manifestPath), /事件写在蓝图“点击时”里/);

  const unlisted = await writePackage(path.join(source, 'unlisted'), { id: 'studio.unlisted', files: {} });
  await assert.rejects(library.add(unlisted.manifestPath), /清单缺少素材“边框”的文件校验值/);

  const first = path.join(source, 'first-format');
  await fs.mkdir(first, { recursive: true });
  await fs.writeFile(path.join(first, 'extension.vns.json'), JSON.stringify({ format: 'vns-extension', formatVersion: 1, id: 'old.package', name: '旧扩展', version: '1.0.0', author: '甲', license: '乙', description: '', dependencies: [], bindings: [], resources: [] }));
  await assert.rejects(library.add(path.join(first, 'extension.vns.json')), /早期开发版/);
  assert.equal(await fs.readdir(cache).then(names => names.length).catch(error => error.code === 'ENOENT' ? 0 : Promise.reject(error)), 0);

  // One left in the library by an earlier build is simply not offered; the rest still are.
  const { manifestPath, manifest } = await writePackage(path.join(source, 'good'));
  await library.add(manifestPath);
  const stale = path.join(cache, sha256('old.package@1.0.0'));
  await fs.mkdir(stale);
  await fs.copyFile(path.join(first, 'extension.vns.json'), path.join(stale, 'extension.vns.json'));
  assert.deepEqual(await library.list(), [manifest]);
});

test('files must be what their names say', () => {
  const ogg = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(24)]), font = Buffer.concat([Buffer.from([0, 1, 0, 0]), Buffer.alloc(16)]);
  for (const [file, bytes] of [['a.png', imageBytes], ['a.ogg', ogg], ['a.opus', ogg], ['a.ttf', font], ['a.otf', Buffer.concat([Buffer.from('OTTO'), Buffer.alloc(16)])],
    ['a.wav', Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE')])], ['a.flac', Buffer.from('fLaC0000')], ['a.mp3', Buffer.from('ID3\u0003\u0000')],
    ['a.mp4', Buffer.concat([Buffer.alloc(4), Buffer.from('ftypisom')])], ['a.webm', Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0])], ['skeleton.json', Buffer.from('{"skeleton":{}}')], ['skeleton.atlas', Buffer.from('page_0.png\nsize: 8,8\n')]] as const) {
    assert.equal(mediaContentProblem(file, bytes), undefined, file);
  }
  for (const [file, bytes] of [['a.png', Buffer.from('MZ executable')], ['a.ogg', imageBytes], ['a.ttf', imageBytes], ['a.mp4', imageBytes], ['skeleton.json', Buffer.from('not json')], ['skeleton.json', Buffer.from('3')],
    ['skeleton.atlas', Buffer.from([0xff, 0xfe, 0])], ['a.avif', Buffer.concat([Buffer.alloc(4), Buffer.from('ftypisom')])]] as const) {
    assert.match(mediaContentProblem(file, bytes) ?? '', /内容与格式不符/, file);
  }
  assert.match(mediaContentProblem('run.rpy', Buffer.from('label start:')) ?? '', /不能携带这种文件/);
});

test('a page brings its image, font, sound and skeleton, each stored in the work under its content', async t => {
  const { source, projectRoot, library } = await fixture(t);
  const ogg = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(24)]), font = Buffer.concat([Buffer.from([0, 1, 0, 0]), Buffer.alloc(16)]);
  const files = { [framePath]: imageBytes, 'assets/tick.ogg': ogg, 'assets/kai.ttf': font, 'assets/hero/skeleton.json': '{"skeleton":{"spine":"4.2.0"}}',
    'assets/hero/skeleton.atlas': 'page_0.png\nsize: 1,1\n', 'assets/hero/page_0.png': otherImage, 'assets/unused.png': imageBytes };
  const project = objectPageProject([control('frame_view', 'say', 'image', { assetId: 'frame' }), control('body', 'say', 'text', { binding: 'dialogue', style: { fontAssetId: 'kai' } }),
    control('go', 'say', 'button', { text: '继续', action: 'skip', clickSoundId: 'tick' }), control('mascot', 'say', 'spine', { assetId: 'hero' })], item => {
    item.assets = [{ id: 'frame', name: '边框', kind: 'image', path: framePath }, { id: 'tick', name: '滴答', kind: 'audio', path: 'assets/tick.ogg' }, { id: 'kai', name: '楷体', kind: 'font', path: 'assets/kai.ttf' },
      { id: 'hero', name: '骨骼', kind: 'spine', path: 'assets/hero/skeleton.json', spine: { version: '4.2.0', atlasPath: 'assets/hero/skeleton.atlas', pages: [{ name: 'page_0.png', path: 'assets/hero/page_0.png', width: 1, height: 1 }],
        animations: [{ name: 'idle', duration: 1 }], skins: ['default'], bounds: { x: 0, y: 0, width: 1, height: 1 } } }];
  });
  const { manifestPath, manifest } = await writePackage(source, { project, files });
  await library.add(manifestPath);
  const { candidate, paths } = await plannedInstall(library, manifest, projectRoot);
  assert.equal(paths.length, 6);
  assert.ok(paths.every(isExtensionMediaPath));
  const media = await fs.readdir(path.join(projectRoot, 'vns-extension-media'));
  assert.deepEqual(media.sort(), [imageBytes, ogg, font, files['assets/hero/skeleton.json'], files['assets/hero/skeleton.atlas'], otherImage].map((bytes, index) => sha256(bytes) + ['.png', '.ogg', '.ttf', '.json', '.atlas', '.png'][index]).sort());
  const hero = candidate.assets.find(asset => asset.name === '骨骼')!;
  assert.deepEqual(await fs.readFile(path.join(projectRoot, hero.spine!.pages[0].path)), otherImage);
  assert.equal(await fs.readFile(path.join(projectRoot, hero.spine!.atlasPath), 'utf8'), files['assets/hero/skeleton.atlas']);

  // A lost file comes back from the package it came from; a damaged one is reported and left alone.
  const installed = candidate.extensions!.installed[0], lost = path.join(projectRoot, candidate.assets.find(asset => asset.name === '滴答')!.path);
  await fs.rm(lost);
  assert.deepEqual(await library.repairInstalledMedia(installed, projectRoot), { restored: 1, present: 5, versions: ['1.0.0'] });
  assert.deepEqual(await fs.readFile(lost), ogg);
  await fs.writeFile(lost, 'damaged');
  await assert.rejects(library.repairInstalledMedia(installed, projectRoot), /已损坏，不会覆盖/);
  assert.equal(await fs.readFile(lost, 'utf8'), 'damaged');
});

test('rejects stale package previews and never replaces a conflicting project file', async t => {
  const { source, projectRoot, library } = await fixture(t);
  const { manifestPath, manifest } = await writePackage(source);
  await library.add(manifestPath);
  const expected = structuredClone(manifest);
  (expected as { description: string }).description = '已变化的本地预览';
  await assert.rejects(library.prepare(expected, projectRoot, new Set([stored(manifest)])), /来源或版本已变化/);

  const relative = stored(manifest);
  const existing = Buffer.from('user file');
  const target = path.join(projectRoot, relative);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, existing);
  await assert.rejects(library.prepare(manifest, projectRoot, new Set([relative])), /已被不同的文件占用/);
  assert.deepEqual(await fs.readFile(target), existing);
});

test('repairs only missing files from the exact baseline version and leaves damaged files untouched', async t => {
  const { source, projectRoot, library } = await fixture(t);
  const old = await writePackage(path.join(source, 'v1'), { version: '1.0.0' });
  const current = await writePackage(path.join(source, 'v2'), { version: '2.0.0', files: { [framePath]: otherImage } });
  await library.add(old.manifestPath);
  await library.add(current.manifestPath);
  const oldInstall = expectCandidate(planExtension(createProject('旧版基准'), { kind: 'install', packageId: old.manifest.id }, await library.source(old.manifest.id, '1.0.0')));

  const oldPath = stored(old.manifest), currentPath = stored(current.manifest);
  assert.notEqual(oldPath, currentPath);
  const offlineLibrary = new ExtensionLibrary(path.join(source, 'empty-cache'), path.join(source, 'empty-bundled'));
  await assert.rejects(offlineLibrary.repairInstalledMedia(oldInstall.extensions!.installed[0], projectRoot), /v1\.0\.0.*请先选择本机的对应版本/);
  assert.deepEqual(await library.repairMissing(old.manifest, projectRoot, new Set([oldPath])), { restored: 1, present: 0 });
  assert.deepEqual(await fs.readFile(path.join(projectRoot, oldPath)), imageBytes);
  await assert.rejects(fs.access(path.join(projectRoot, currentPath)), { code: 'ENOENT' });

  assert.deepEqual(await library.repairMissing(old.manifest, projectRoot, new Set([oldPath])), { restored: 0, present: 1 });
  const corrupted = Buffer.from('damaged project image');
  await fs.writeFile(path.join(projectRoot, oldPath), corrupted);
  await assert.rejects(library.repairMissing(old.manifest, projectRoot, new Set([oldPath])), /已损坏或与来源不符，不会覆盖/);
  assert.deepEqual(await fs.readFile(path.join(projectRoot, oldPath)), corrupted);
  await assert.rejects(library.repairMissing({ ...old.manifest, version: '0.9.0' }, projectRoot, new Set([oldPath])), /请先选择对应版本/);
});

test('installs, saves as, reopens offline, and verifies project-owned extension media', async t => {
  const { source, cache, bundled, projectRoot, directory, library } = await fixture(t);
  const { manifestPath, manifest } = await writePackage(source);
  await library.add(manifestPath);
  const { project, candidate, paths } = await plannedInstall(library, manifest, projectRoot);
  const file = path.join(projectRoot, 'project.vns.json');
  await saveProject(file, candidate, projectRoot);
  const reopened = await loadProject(file);
  assert.equal(reopened.project.extensions?.installed[0].id, manifest.id);
  await verifyProjectExtensionMedia(projectRoot, paths);

  const copyRoot = path.join(directory, 'copy');
  const copyFile = path.join(copyRoot, 'project.vns.json');
  await saveProject(copyFile, reopened.project, projectRoot);
  const copied = await loadProject(copyFile);
  const copiedPaths = copied.project.assets.flatMap(assetFiles);
  await verifyProjectExtensionMedia(copyRoot, copiedPaths);
  assert.deepEqual(await fs.readFile(path.join(copyRoot, paths[0])), imageBytes);
  assert.equal(copied.project.extensions?.installed[0].version, manifest.version);

  await fs.rm(cache, { recursive: true, force: true });
  const offlineLibrary = new ExtensionLibrary(path.join(directory, 'offline-cache'), bundled);
  assert.deepEqual(await offlineLibrary.list(), []);
  await verifyProjectExtensionMedia(copyRoot, copiedPaths);
  assert.deepEqual(await offlineLibrary.repairInstalledMedia(copied.project.extensions!.installed[0], copyRoot), { restored: 0, present: 1, versions: [manifest.version] });
  assert.equal(project.extensions, undefined);
  await fs.rm(path.join(copyRoot, paths[0]));
  await assert.rejects(verifyProjectExtensionMedia(copyRoot, copiedPaths), /缺失、已改变或不可读取/);
});

test('an interrupted install leaves the primary project intact and can be retried', async t => {
  const { source, projectRoot, library } = await fixture(t);
  const { manifestPath, manifest } = await writePackage(source);
  await library.add(manifestPath);
  const { project, candidate, paths } = await plannedInstall(library, manifest, projectRoot);
  const file = path.join(projectRoot, 'project.vns.json');
  await saveProject(file, project);
  const original = await fs.readFile(file);

  await assert.rejects(saveProject(file, candidate, projectRoot, async () => { throw new Error('injected interruption before commit'); }), /injected interruption/);
  assert.deepEqual(await fs.readFile(file), original);
  assert.equal((await loadProject(file)).project.extensions, undefined);
  await verifyProjectExtensionMedia(projectRoot, paths);

  await saveProject(file, candidate, projectRoot);
  assert.equal((await loadProject(file)).project.extensions?.installed[0].id, manifest.id);
});

test('a newer extension registry is never recovered from an older compatible backup', async t => {
  const { projectRoot } = await fixture(t);
  const file = path.join(projectRoot, 'project.vns.json'), old = createProject('旧版');
  await saveProject(file, old);
  await fs.copyFile(file, file + '.previous');
  const future = JSON.stringify({ ...old, schemaVersion: 4, extensions: { formatVersion: 3, customFutureData: '必须保留' } });
  await fs.writeFile(file, future);
  await assert.rejects(loadProject(file), /扩展记录.*格式/);
  assert.equal(await fs.readFile(file, 'utf8'), future);
  assert.equal(JSON.parse(await fs.readFile(file + '.previous', 'utf8')).name, '旧版');
});

test('a retired extension registry is rejected without rewriting the work or its backup', async t => {
  const { projectRoot } = await fixture(t);
  const file = path.join(projectRoot, 'project.vns.json');
  const original = await fs.readFile(new URL('./fixtures/extension-state-v1/adopted.json', import.meta.url));
  await fs.writeFile(file, original);
  const backup = Buffer.from(JSON.stringify(createProject('恢复备份')));
  await fs.writeFile(file + '.previous', backup);
  await assert.rejects(loadProject(file), /扩展记录必须使用当前格式/);
  assert.deepEqual(await fs.readFile(file), original);
  assert.deepEqual(await fs.readFile(file + '.previous'), backup);
  await assert.rejects(fs.stat(file + '.before-migration'), { code: 'ENOENT' });
});

test('rechecks the disk version before committing after an external edit', async t => {
  const { projectRoot } = await fixture(t);
  const file = path.join(projectRoot, 'project.vns.json');
  const project = createProject('原版本');
  await saveProject(file, project);
  const originalBytes = await fs.readFile(file);
  const external = structuredClone(project);
  external.name = '其他程序的新版本';
  const externalBytes = Buffer.from(JSON.stringify(external, null, 2) + '\n');
  let checks = 0;
  const proposed = structuredClone(project);
  proposed.name = '扩展计划内容';

  await assert.rejects(saveProject(file, proposed, projectRoot, async () => {
    checks++;
    if (checks === 1) {
      assert.deepEqual(await fs.readFile(file), originalBytes);
      await fs.writeFile(file, externalBytes);
      return;
    }
    assert.deepEqual(await fs.readFile(file), externalBytes);
    throw new Error('磁盘版本已变化');
  }), /磁盘版本已变化/);
  assert.deepEqual(await fs.readFile(file), externalBytes);
  assert.equal((await loadProject(file)).project.name, external.name);
});

test('recovery content and unfinished UI drafts stay locked until explicitly saved', async t => {
  const { projectRoot } = await fixture(t);
  const file = path.join(projectRoot, 'project.vns.json');
  const project = createProject('主工程');
  const saved = await saveProject(file, project);
  const primaryProject = saved.project;
  const original = await fs.readFile(file);

  const recoveredProject = structuredClone(primaryProject);
  recoveredProject.name = '恢复的工程改动';
  await autosaveProject(file, recoveredProject, true, { projectDirty: true });
  const recovery = await loadProject(file);
  assert.equal(recovery.recoveredProjectDirty, true);
  await assert.rejects(saveProject(file, { ...recovery.project, name: '扩展候选' }, projectRoot, async () => {
    const latest = await loadProject(file);
    if (latest.recovered && latest.recoveredProjectDirty !== false) throw new Error('工程有未保存的恢复改动');
  }), /未保存的恢复改动/);
  assert.deepEqual(await fs.readFile(file), original);
  assert.equal((await loadProject(file)).project.name, recoveredProject.name);

  await fs.rm(file + '.autosave');
  const uiDraft = structuredClone(primaryProject);
  uiDraft.ui.fontSize = 51;
  await autosaveProject(file, uiDraft);
  const uiRecovery = await loadProject(file);
  assert.equal(uiRecovery.recoveredProjectDirty, true);
  assert.equal(uiRecovery.project.ui.fontSize, 51);
  await assert.rejects(saveProject(file, primaryProject, projectRoot, async () => {
    const latest = await loadProject(file);
    if (latest.recovered && latest.recoveredProjectDirty !== false) throw new Error('存在未确认的界面恢复草稿');
  }), /未确认的界面恢复草稿/);
  assert.deepEqual(await fs.readFile(file), original);
});

test('refuses linked package files and linked project media directories', async t => {
  const { source, projectRoot, library } = await fixture(t);
  const outside = path.join(path.dirname(source), 'outside.png');
  await fs.writeFile(outside, imageBytes);
  const { manifestPath, manifest } = await writePackage(source);
  const sourceImage = path.join(source, ...framePath.split('/'));
  await fs.rm(sourceImage);
  try { await fs.symlink(outside, sourceImage, 'file'); }
  catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP', 'ENOSYS'].includes((error as NodeJS.ErrnoException).code ?? '')) { t.skip('此 Windows 环境不允许创建符号链接。'); return; }
    throw error;
  }
  await assert.rejects(library.add(manifestPath), /不能经过链接/);

  await fs.unlink(sourceImage);
  await fs.writeFile(sourceImage, imageBytes);
  await library.add(manifestPath);
  const linkedDirectory = path.join(projectRoot, 'vns-extension-media');
  const outsideDirectory = path.join(path.dirname(source), 'outside-media');
  await fs.mkdir(outsideDirectory);
  await fs.symlink(outsideDirectory, linkedDirectory, 'junction');
  await assert.rejects(library.prepare(manifest, projectRoot, new Set([stored(manifest)])), /不能经过链接/);
  assert.deepEqual(await fs.readdir(outsideDirectory), []);
});

async function assertLibraryCovers(library: ExtensionLibrary, manifests: ExtensionManifest[], editions: [string, string, string][]) {
  for (const [id, previous, current] of editions) {
    const versions = manifests.filter(manifest => manifest.id === id);
    assert.deepEqual(versions.map(manifest => manifest.version), [current, previous], id);
    const [latest, retained] = versions;
    assert.deepEqual({ ...latest, version: previous, files: [] }, retained, id);
    const cover = extensionCoverFile(latest);
    assert.ok(cover, id);
    const bytes = await library.cover(id, current, cover.sha256);
    assert.ok(bytes, id);
    assert.equal(sha256(bytes), cover.sha256);
    assert.equal(await library.cover(id, previous, cover.sha256), undefined);
    const { width, height, data } = PNG.sync.read(bytes);
    assert.deepEqual([width, height], [1280, 720]);
    assert.notEqual(data.readUInt32BE(0), data.readUInt32BE((width * (height / 2) + width / 2) * 4), id);
  }
}

async function assertLibraryInstallation(library: ExtensionLibrary, manifests: ExtensionManifest[], parent: string) {
  for (const manifest of manifests) {
    const source = await library.source(manifest.id, manifest.version);
    assert.deepEqual(packageContents(source).problems, [], manifest.id);
    const directory = await library.getDirectory(manifest.id, manifest.version);
    assert.equal(path.dirname(directory), parent);
    const recipient = createProject();
    const bindings = Object.fromEntries(manifest.bindings.map((binding, index) => {
      const original = source.project.variables.find(variable => variable.id === binding.id)!;
      const id = `recipient_binding_${index}`;
      recipient.variables.push({ ...original, id, name: `接收变量 ${index + 1}` });
      return [binding.id, id];
    }));
    const added = expectCandidate(planExtension(recipient, { kind: 'install', packageId: manifest.id, bindings }, source));
    const requiredMedia = packageContents(source).resources.flatMap(resource => resource.kind === 'asset' ? assetFiles(resource.asset) : []);
    const expectedMedia = requiredMedia.map(file => {
      const declared = manifest.files.find(item => item.path === file);
      assert.ok(declared, `${manifest.id}: ${file}`);
      return extensionMediaPath(declared.sha256, file);
    });
    assert.deepEqual([...new Set(added.assets.flatMap(assetFiles))].sort(), [...new Set(expectedMedia)].sort(), manifest.id);
  }
}

test('the bundled catalog lists the official base and gameplay packages and can add them to a new work', async context => {
  const { cache } = await fixture(context);
  const bundled = path.join(root, 'resources', 'extensions'), library = new ExtensionLibrary(cache, bundled);
  const manifests = await library.list();
  assert.deepEqual([...new Set(manifests.map(manifest => manifest.id))].sort(), [
    'studio.base', 'studio.card-catalog', 'studio.growth', 'studio.inventory', 'studio.tide-archive',
  ]);
  assert.deepEqual(await library.getProblems(), []);
  for (const manifest of manifests) assert.deepEqual(await readExtensionFolder(await library.getDirectory(manifest.id, manifest.version)), await library.source(manifest.id, manifest.version));
  await assertLibraryInstallation(library, manifests, bundled);
});

test('卡牌图鉴按需添加、重开与移除，剧本调用保护同一页面、数据表和卡面', async context => {
  const { cache, projectRoot } = await fixture(context);
  const library = new ExtensionLibrary(cache, path.join(root, 'resources', 'extensions'));
  const packageId = 'studio.card-catalog';
  const source = await library.source(packageId, '1.0.0');
  assert.deepEqual(source.manifest.bindings, []);
  const original = createProject('图鉴验收');
  const installed = expectCandidate(planExtension(original, { kind: 'install', packageId }, source));
  assert.equal(original.dataTables?.length ?? 0, 0);
  assert.equal(original.editorPages?.length ?? 0, 0);
  const file = path.join(projectRoot, 'project.vns.json');
  await library.prepare(source.manifest, projectRoot, new Set(installed.assets.flatMap(assetFiles)));
  await saveProject(file, installed, projectRoot);
  const { project } = await loadProject(file);
  const removed = expectCandidate(planExtension(project, { kind: 'remove', packageId }));
  for (const group of [removed.editorPages, removed.gamePresets, removed.dataTables, removed.ui.customPages, removed.assets]) {
    assert.equal(group?.length ?? 0, 0);
  }
  const [preset] = editorPagePresets(project, project.editorPages![0].id);
  const page = project.ui.customPages.find(item => item.id === preset.pageId)!;
  const table = project.dataTables![0];
  assert.equal(page.components.find(item => item.tableRepeat)?.tableRepeat?.tableId, table.id);
  assert.equal(table.rows.length, 6);
  assert.ok(table.rows.every(row => project.assets.some(asset => asset.id === row.cells.art)));
  const start = project.nodes.find(node => node.kind === 'start')!;
  const call = newNode('minigame', start.sceneId);
  assert.ok(call.kind === 'minigame');
  project.nodes.push({ ...call, template: 'preset', presetId: preset.id, presetInputs: { heading: '星辰手册' },
    success: start.next, failure: start.next, cancel: start.next });
  start.next = call.id;
  assert.equal(planExtension(project, { kind: 'remove', packageId }).canApply, false);
  const detached = expectCandidate(planExtension(project, { kind: 'detach', packageId }));
  detached.dataTables![0].rows[0].cells.title = '晨光';
  assert.deepEqual(validateProject(detached).filter(item => item.severity === 'error'), []);
  const { diagnostics, warnings, book } = compileGodotStory(detached, {}, 'catalog');
  assert.deepEqual([...diagnostics, ...warnings], []);
  assert.deepEqual(book.dataTables![table.id].order, table.rows.map(row => row.id));
});

test('retired bundled folders are skipped before reading, while explicitly imported current-format packages remain usable', async context => {
  const { cache, bundled, library } = await fixture(context);
  for (const folder of [...retiredExtensionFixtures, 'studio.wayfarer-2.0.1', 'studio.attribute-check-2.0.0', 'studio.martial-growth-1.1.1']) {
    const directory = path.join(bundled, folder);
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, extensionManifestFile), '本文件不是 JSON，随附扫描不得读取。');
  }
  for (const id of ['studio.wayfarer', 'studio.attribute-check', 'studio.martial-growth']) {
    await fs.cp(retiredExtensionFixtureDirectory(root, id), path.join(bundled, `alias-${id}`), { recursive: true });
  }
  const similarId = 'studio.wayfarer-gameplay';
  await writePackage(path.join(bundled, similarId), { id: similarId });
  assert.deepEqual((await library.list()).map(item => item.id), [similarId]);
  assert.deepEqual(await library.getProblems(), []);

  const imported = [];
  for (const fixture of retiredExtensionFixtures) {
    const directory = retiredExtensionFixtureDirectory(root, fixture), source = await readExtensionFolder(directory);
    imported.push(await library.add(path.join(directory, extensionManifestFile)));
    assert.deepEqual(await library.source(source.manifest.id, source.manifest.version), source);
  }
  const manifests = (await library.list()).filter(item => item.id !== similarId);
  assert.deepEqual(manifests.map(item => `${item.id}@${item.version}`).sort(), imported.map(item => `${item.id}@${item.version}`).sort());
  assert.deepEqual(await library.getProblems(), []);
  await assertLibraryCovers(library, manifests, [['studio.wayfarer-kit', '1.0.1', '1.0.2'], ['studio.neutral', '1.0.2', '1.0.3'], ['studio.martial-growth', '1.1.1', '1.1.2']]);
  await assertLibraryInstallation(library, manifests, cache);
});

test('shared packages keep files outside the work while ordinary save preserves portable logical paths', async context => {
  const { source, projectRoot, directory, library } = await fixture(context);
  const project = nativeImagePage('frame');
  project.assets.push({ id: 'frame', name: '边框', kind: 'image', path: framePath });
  const { manifestPath, manifest } = await writePackage(source, { project });
  await library.add(manifestPath);
  const disable = await library.enableSharedMedia(); context.after(disable);
  const candidate = expectCandidate(planExtension(createProject('共享包作品'), { kind: 'install', packageId: manifest.id }, await library.source(manifest.id, manifest.version)));
  assert.ok(candidate.schemaVersion < 10);
  const paths = candidate.assets.flatMap(assetFiles), relative = paths[0];
  await library.prepareShared(manifest, new Set(paths));
  await verifyProjectExtensionMedia(projectRoot, paths);
  assert.equal(isResolvedSharedMedia(projectRoot, relative, assetSourcePath(projectRoot, candidate.assets[0])), true);
  assert.equal(isResolvedSharedMedia(projectRoot, relative, path.join(directory, 'unrelated.png')), false);
  assert.equal(isResolvedSharedMedia(projectRoot, 'assets/plain.png'), false);
  assert.equal(await library.getDirectory(manifest.id, manifest.version), path.join(library.root, packageKey(manifest)));
  const file = path.join(projectRoot, 'project.vns.json');
  await saveProject(file, candidate, projectRoot);
  const loaded = await loadProject(file);
  assert.equal(loaded.project.schemaVersion, 10);
  assert.deepEqual(loaded.project.assets.map(asset => asset.path), candidate.assets.map(asset => asset.path));
  assert.equal((await fs.readFile(file, 'utf8')).includes(library.root.replaceAll('\\', '\\\\')), false);
  await assert.rejects(fs.access(path.join(projectRoot, relative)), { code: 'ENOENT' });
  assert.deepEqual(await library.repairInstalledMedia(candidate.extensions!.installed[0], projectRoot), { restored: 0, present: 1, versions: [manifest.version] });
  await assert.rejects(fs.access(path.join(projectRoot, relative)), { code: 'ENOENT' });

  const copyRoot = path.join(directory, 'portable-copy');
  await saveProject(path.join(copyRoot, 'project.vns.json'), loaded.project, projectRoot);
  disable();
  const offline = await loadProject(path.join(copyRoot, 'project.vns.json'));
  assert.equal(offline.project.schemaVersion, 10);
  assert.deepEqual(await fs.readFile(assetSourcePath(copyRoot, offline.project.assets[0])), imageBytes);
  await verifyProjectExtensionMedia(copyRoot, paths);
  await assert.rejects(verifyProjectExtensionMedia(projectRoot, paths), /共享包目录/);
  assert.deepEqual((await loadProject(file)).project.assets.map(asset => asset.path), candidate.assets.map(asset => asset.path));
});

test('shared resolution detects byte changes and keeps an existing project copy authoritative', async context => {
  const { source, projectRoot, directory, library } = await fixture(context);
  const { manifestPath, manifest } = await writePackage(source);
  await library.add(manifestPath);
  const disable = await library.enableSharedMedia(); context.after(disable);
  const candidate = expectCandidate(planExtension(createProject(), { kind: 'install', packageId: manifest.id }, await library.source(manifest.id, manifest.version)));
  const asset = candidate.assets[0], relative = asset.path;
  await library.prepareShared(manifest, new Set([relative]));
  const shared = assetSourcePath(projectRoot, asset);
  assert.deepEqual(await fs.readFile(shared), imageBytes);
  await fs.writeFile(shared, otherImage);
  assert.throws(() => assetSourcePath(projectRoot, asset), /共享扩展素材已被修改或损坏/);
  await assert.rejects(verifyProjectExtensionMedia(projectRoot, [relative]), /已改变或不可读取/);
  await assert.rejects(fs.access(path.join(directory, 'build')), { code: 'ENOENT' });

  await fs.mkdir(path.dirname(path.join(projectRoot, relative)), { recursive: true });
  await fs.writeFile(path.join(projectRoot, relative), imageBytes);
  assert.equal(assetSourcePath(projectRoot, asset), path.join(projectRoot, relative));
  assert.equal(isResolvedSharedMedia(projectRoot, relative), false);
  await verifyProjectExtensionMedia(projectRoot, [relative]);
  await fs.writeFile(path.join(projectRoot, relative), otherImage);
  await assert.rejects(verifyProjectExtensionMedia(projectRoot, [relative]), /已改变或不可读取/);
});

test('shared bundled packages and templates materialize independent copies without requiring the cache', async context => {
  const { projectRoot, directory, bundled, library } = await fixture(context);
  const { manifest } = await writePackage(path.join(bundled, 'bundled-media'));
  const disable = await library.enableSharedMedia(); context.after(disable);
  const candidate = expectCandidate(planExtension(createProject(), { kind: 'install', packageId: manifest.id }, await library.source(manifest.id, manifest.version)));
  await library.prepareShared(manifest, new Set(candidate.assets.flatMap(assetFiles)));
  const relative = candidate.assets[0].path;
  assert.equal(assetSourcePath(projectRoot, candidate.assets[0]), path.join(bundled, 'bundled-media', framePath));
  const templateRoot = path.join(directory, 'template-sources', 'shared-template');
  await saveProject(path.join(templateRoot, 'project.vns.json'), candidate);
  const templates = new TemplateLibrary(path.join(directory, 'local-templates'), path.dirname(templateRoot));
  const created = await templates.createProject('模板新作品', 'builtin:shared-template', path.join(directory, 'works'));
  disable();
  await verifyProjectExtensionMedia(path.dirname(created.path!), [relative]);
  assert.deepEqual(await fs.readFile(path.join(path.dirname(created.path!), relative)), imageBytes);
  await assert.rejects(fs.access(path.join(templateRoot, relative)), { code: 'ENOENT' });
});

test('sharing a shared package reads verified originals and refuses edited bytes', async context => {
  const { source, projectRoot, directory, library } = await fixture(context);
  const { manifestPath, manifest } = await writePackage(source);
  await library.add(manifestPath);
  const disable = await library.enableSharedMedia(); context.after(disable);
  const installed = expectCandidate(planExtension(createProject(), { kind: 'install', packageId: manifest.id }, await library.source(manifest.id, manifest.version)));
  await library.prepareShared(manifest, new Set(installed.assets.flatMap(assetFiles)));
  const active = expectCandidate(planExtension(installed, { kind: 'adopt', packageId: manifest.id, resourceId: manifest.provides[0].id }));
  const parent = path.join(directory, 'published'); await fs.mkdir(parent);
  const metadata = { id: 'studio.reshared', version: '1.0.0', name: '再分享', author: '测试', license: 'MIT' };
  const exported = await exportExtension(active, projectRoot, parent, { pages: ['say'], blueprints: [] }, metadata);
  assert.equal((await readExtensionFolder(exported)).manifest.id, metadata.id);
  await fs.writeFile(assetSourcePath(projectRoot, active.assets[0]), otherImage);
  await assert.rejects(exportExtension(active, projectRoot, parent, { pages: ['say'], blueprints: [] }, { ...metadata, version: '2.0.0' }), /已被修改或损坏/);
  await assert.rejects(fs.access(path.join(parent, 'studio.reshared-2.0.0')), { code: 'ENOENT' });
});

test('shared media never follows a package media directory replaced by a link', async context => {
  const { source, projectRoot, directory, library } = await fixture(context);
  const { manifestPath, manifest } = await writePackage(source);
  await library.add(manifestPath);
  const disable = await library.enableSharedMedia(); context.after(disable);
  const candidate = expectCandidate(planExtension(createProject(), { kind: 'install', packageId: manifest.id }, await library.source(manifest.id, manifest.version)));
  const file = assetSourcePath(projectRoot, candidate.assets[0]), mediaDirectory = path.dirname(file), outside = path.join(directory, 'moved-media');
  await fs.rename(mediaDirectory, outside);
  try { await fs.symlink(outside, mediaDirectory, process.platform === 'win32' ? 'junction' : 'dir'); }
  catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP', 'ENOSYS'].includes((error as NodeJS.ErrnoException).code ?? '')) { context.skip('此环境不允许创建目录链接。'); return; }
    throw error;
  }
  assert.throws(() => assetSourcePath(projectRoot, candidate.assets[0]), /不能经过链接/);
  await assert.rejects(verifyProjectExtensionMedia(projectRoot, [candidate.assets[0].path]), /已改变或不可读取/);
  assert.deepEqual(await fs.readFile(path.join(outside, path.basename(file))), imageBytes);
});

test('reimporting the same package repairs missing shared files and preserves changed files', async context => {
  const { source, projectRoot, library } = await fixture(context);
  const { manifestPath, manifest } = await writePackage(source);
  await library.add(manifestPath);
  const disable = await library.enableSharedMedia(); context.after(disable);
  const candidate = expectCandidate(planExtension(createProject(), { kind: 'install', packageId: manifest.id }, await library.source(manifest.id, manifest.version)));
  const asset = candidate.assets[0], file = assetSourcePath(projectRoot, asset);
  await fs.unlink(file);
  await assert.rejects(verifyProjectExtensionMedia(projectRoot, [asset.path]), /缺失、已改变或不可读取/);
  await library.add(manifestPath);
  assert.deepEqual(await fs.readFile(assetSourcePath(projectRoot, asset)), imageBytes);
  await fs.writeFile(file, otherImage);
  await assert.rejects(library.add(manifestPath), /已被不同的文件占用/);
  assert.deepEqual(await fs.readFile(file), otherImage);
});

test('storage inspection reports shared files, local copies and missing baselines independently', async context => {
  const { source, projectRoot, library } = await fixture(context);
  const { manifestPath, manifest } = await writePackage(source);
  await library.add(manifestPath);
  const disable = await library.enableSharedMedia(); context.after(disable);
  const candidate = expectCandidate(planExtension(createProject(), { kind: 'install', packageId: manifest.id }, await library.source(manifest.id, manifest.version)));
  const asset = candidate.assets[0], directory = await library.getDirectory(manifest.id, manifest.version);
  assert.deepEqual(await inspectExtensionStorage(candidate, projectRoot, directory, manifest.id), { directory, localFiles: 0, sharedFiles: 1, problems: [] });
  const shared = assetSourcePath(projectRoot, asset);
  await fs.mkdir(path.dirname(path.join(projectRoot, asset.path)), { recursive: true });
  await fs.copyFile(shared, path.join(projectRoot, asset.path));
  assert.deepEqual(await inspectExtensionStorage(candidate, projectRoot, directory, manifest.id), { directory, localFiles: 1, sharedFiles: 0, problems: [] });
  await fs.unlink(path.join(projectRoot, asset.path));
  await fs.unlink(shared);
  const current = structuredClone(candidate);
  current.assets[0].path = 'assets/local-replacement.png';
  const missing = await inspectExtensionStorage(current, projectRoot, directory, manifest.id);
  assert.equal(missing.localFiles, 0); assert.equal(missing.sharedFiles, 0); assert.equal(missing.problems.length, 1);
  assert.match(missing.problems[0], /缺失、已改变或不可读取/);
  await assert.rejects(inspectExtensionStorage(candidate, projectRoot, directory, 'not.installed'), /没有使用这个扩展/);
});

test('ordinary saves remain possible when a shared package is missing or changed', async context => {
  const { source, projectRoot, library } = await fixture(context);
  const { manifestPath, manifest } = await writePackage(source);
  await library.add(manifestPath);
  const disable = await library.enableSharedMedia(); context.after(disable);
  const candidate = expectCandidate(planExtension(createProject(), { kind: 'install', packageId: manifest.id }, await library.source(manifest.id, manifest.version)));
  const previousFormat = candidate.schemaVersion;
  const shared = assetSourcePath(projectRoot, candidate.assets[0]);
  await fs.writeFile(shared, otherImage);
  const file = path.join(projectRoot, 'project.vns.json');
  const changed = await saveProject(file, { ...candidate, name: '仍可保存编辑' }, projectRoot);
  assert.equal(changed.project.schemaVersion, previousFormat);
  assert.equal((await loadProject(file)).project.name, '仍可保存编辑');
  await fs.unlink(shared);
  const missing = await saveProject(file, { ...changed.project, name: '丢失文件仍可保存' }, projectRoot);
  assert.equal(missing.project.schemaVersion, previousFormat);
  assert.equal((await loadProject(file)).project.name, '丢失文件仍可保存');
});

test('a damaged manifest is reported without disabling healthy shared packages after restart', async context => {
  const { source, cache, bundled, projectRoot, library } = await fixture(context);
  const healthy = await writePackage(path.join(source, 'healthy'), { id: 'studio.healthy' });
  await library.add(healthy.manifestPath);
  const damaged = await writePackage(path.join(source, 'damaged'), { id: 'studio.damaged' });
  await library.add(damaged.manifestPath);
  const damagedCache = path.join(cache, packageKey(damaged.manifest));
  await fs.writeFile(path.join(damagedCache, 'extension.vns.json'), '{broken json');

  const restarted = new ExtensionLibrary(cache, bundled);
  const disable = await restarted.enableSharedMedia(); context.after(disable);
  assert.deepEqual(await restarted.list(), [healthy.manifest]);
  const problems = await restarted.getProblems();
  assert.equal(problems.length, 1);
  assert.equal(problems[0].directory, damagedCache);
  assert.match(problems[0].message, /不能读取扩展清单/);
  const candidate = expectCandidate(planExtension(createProject(), { kind: 'install', packageId: healthy.manifest.id }, await restarted.source(healthy.manifest.id, healthy.manifest.version)));
  await restarted.prepareShared(healthy.manifest, new Set(candidate.assets.flatMap(assetFiles)));
  assert.deepEqual(await fs.readFile(assetSourcePath(projectRoot, candidate.assets[0])), imageBytes);
  await assert.rejects(restarted.source(damaged.manifest.id, damaged.manifest.version), /不能读取扩展清单/);
  await assert.rejects(restarted.add(path.join(damagedCache, 'extension.vns.json')), /不能读取扩展清单/);
  await assert.rejects(restarted.add(damaged.manifestPath), /不能读取扩展清单/);
  assert.deepEqual(await restarted.list(), [healthy.manifest]);
});

test('conflicting copies of one version are reported and cannot be silently selected', async context => {
  const { source, bundled, library } = await fixture(context);
  const original = await writePackage(path.join(source, 'first'), { id: 'studio.conflict' });
  await library.add(original.manifestPath);
  await writePackage(path.join(bundled, 'second'), { id: 'studio.conflict', files: { [framePath]: otherImage } });
  const healthy = await writePackage(path.join(source, 'healthy'), { id: 'studio.healthy' });
  await library.add(healthy.manifestPath);
  const disable = await library.enableSharedMedia(); context.after(disable);
  assert.deepEqual(await library.list(), [healthy.manifest]);
  const problems = await library.getProblems();
  assert.equal(problems.length, 2);
  assert.ok(problems.every(problem => problem.id === original.manifest.id && /同一版本有不同内容/.test(problem.message)));
  await assert.rejects(library.source(original.manifest.id, original.manifest.version), /同一版本有不同内容/);
  await assert.rejects(library.add(original.manifestPath), /同一版本有不同内容/);
});

test('creating a project from a template carries extension baselines even when the current asset was replaced', async context => {
  const { source, directory, library } = await fixture(context);
  const { manifestPath, manifest } = await writePackage(source);
  await library.add(manifestPath);
  const disable = await library.enableSharedMedia(); context.after(disable);
  const candidate = expectCandidate(planExtension(createProject(), { kind: 'install', packageId: manifest.id }, await library.source(manifest.id, manifest.version)));
  const baseline = candidate.assets[0].path;
  candidate.assets[0].path = 'assets/own-frame.png';
  const templateRoot = path.join(directory, 'template-sources', 'customized');
  await fs.mkdir(path.join(templateRoot, 'assets'), { recursive: true });
  await fs.writeFile(path.join(templateRoot, candidate.assets[0].path), otherImage);
  await saveProject(path.join(templateRoot, 'project.vns.json'), candidate);
  const templates = new TemplateLibrary(path.join(directory, 'templates'), path.dirname(templateRoot));
  const created = await templates.createProject('保留更新基准', 'builtin:customized', path.join(directory, 'works'));
  disable();
  const root = path.dirname(created.path!);
  assert.deepEqual(await fs.readFile(assetSourcePath(root, created.project.assets[0])), otherImage);
  await verifyProjectExtensionMedia(root, [baseline]);
  assert.deepEqual(await fs.readFile(path.join(root, baseline)), imageBytes);
  const resource = created.project.extensions!.installed[0].resources.find(item => item.kind === 'asset');
  assert.equal(resource?.kind === 'asset' && resource.baseline.path, baseline);
  const info = await inspectExtensionStorage(created.project, root, library.root, manifest.id);
  assert.equal(info.localFiles, 1); assert.equal(info.sharedFiles, 0); assert.deepEqual(info.problems, []);
});

test('reimporting a bundled version repairs a missing project in a separate cache and preserves tampered projects', async context => {
  const { source, bundled, cache, library } = await fixture(context);
  const missingProject = await writePackage(path.join(bundled, 'missing-project'), { version: '1.0.0' });
  const completeSource = path.join(source, 'complete');
  await fs.cp(missingProject.directory, completeSource, { recursive: true });
  await fs.unlink(path.join(missingProject.directory, 'project.vns.json'));
  const disable = await library.enableSharedMedia(); context.after(disable);
  assert.deepEqual(await library.add(path.join(completeSource, 'extension.vns.json')), missingProject.manifest);
  assert.equal(await library.getDirectory(missingProject.manifest.id, missingProject.manifest.version), path.join(cache, packageKey(missingProject.manifest)));
  assert.equal((await library.source(missingProject.manifest.id, missingProject.manifest.version)).manifest.project, missingProject.manifest.project);
  await assert.rejects(fs.access(path.join(missingProject.directory, 'project.vns.json')), { code: 'ENOENT' });

  const tampered = await writePackage(path.join(bundled, 'tampered-project'), { version: '2.0.0' });
  const untouchedSource = path.join(source, 'untouched');
  await fs.cp(tampered.directory, untouchedSource, { recursive: true });
  const changed = (await fs.readFile(path.join(tampered.directory, 'project.vns.json'), 'utf8')) + '\n';
  await fs.writeFile(path.join(tampered.directory, 'project.vns.json'), changed);
  await assert.rejects(library.add(path.join(untouchedSource, 'extension.vns.json')), /工程文件与清单不符/);
  assert.equal(await fs.readFile(path.join(tampered.directory, 'project.vns.json'), 'utf8'), changed);
  await assert.rejects(fs.access(path.join(cache, packageKey(tampered.manifest))), { code: 'ENOENT' });
});
