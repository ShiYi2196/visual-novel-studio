import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { createProject, assetFiles, type Project } from '../src/core/model';
import { extensionDevelopmentSettingsFile, type ExtensionMountPreview } from '../src/core/extension-mount';
import { extensionResourceModified, planExtension } from '../src/core/extensions';
import { type ExtensionMetadata } from '../src/core/extension-authoring';
import { createUiEventGraph } from '../src/core/ui-logic';
import { extensionMediaPath } from '../src/core/extension-package';
import { collectReferences, projectIdentities, projectShape, referenceContext, rewriteReferences } from '../src/core/project-references';
import { ExtensionDevelopmentMounts, readExtensionDevelopmentSettings, saveExtensionDevelopmentSettings } from '../src/desktop/extension-mount';
import { createExtensionDevelopmentCopy } from '../src/desktop/extension-development';
import { exportExtension } from '../src/desktop/extension-export';
import { ExtensionLibrary, readExtensionFolder, verifyProjectExtensionMedia } from '../src/desktop/extension-library';
import { assetSourcePath, loadProject, PROJECT_FILENAME, saveProject } from '../src/desktop/project-store';
import { resourceAssetStorageVersion } from '../src/desktop/resource-asset-store';
import { adopt, control, expectCandidate, install, nativeImagePage, objectPageProject, packageSource, sayControls, sayPage, sha256 } from './helpers/extension-packages';

const metadata: ExtensionMetadata = { id: 'author.mount', name: '试装开发包', version: '1.0.0', author: '测试作者', license: '测试许可' };
const selection = { pages: ['say' as const], blueprints: [] };
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/jqkAAAAASUVORK5CYII=', 'base64');

test('开发挂载发行清单的公共编号不参与作品引用重映射', () => {
  const manifest = { bindings: [{ id: 'parameter' }], provides: [{ kind: 'page', id: 'panel', scheme: 'layout' }, { kind: 'asset', id: 'picture' }] };
  const sample = { variables: [{ id: 'parameter', type: 'number' }], assets: [{ id: 'picture' }], ui: { components: [{ id: 'panel' }], instances: [{ id: 'layout' }] },
    extensions: { installed: [{ manifest, development: { fingerprint: 'a'.repeat(64), release: structuredClone(manifest) }, bindings: { parameter: 'parameter' } }] } };
  const context = referenceContext(projectIdentities(sample), sample.variables);
  const references = collectReferences(sample, projectShape, context);
  assert.equal(references.some(item => item.path.includes('manifest') || item.path.includes('development')), false);
  const rewritten = rewriteReferences(sample, projectShape, found => 'new_' + found.id, context);
  assert.equal(rewritten.variables[0].id, 'new_parameter');
  assert.equal(rewritten.assets[0].id, 'new_picture');
  assert.equal(rewritten.ui.components[0].id, 'new_panel');
  assert.equal(rewritten.ui.instances[0].id, 'new_layout');
  assert.deepEqual(rewritten.extensions.installed[0].bindings, { parameter: 'new_parameter' });
  assert.deepEqual(rewritten.extensions.installed[0].manifest, manifest);
  assert.deepEqual(rewritten.extensions.installed[0].development, sample.extensions.installed[0].development);
});

async function fixture(context: TestContext) {
  const parent = path.resolve(process.env.VNS_TEST_TEMP_ROOT ?? 'artifacts/package-generalization-2026-11-25/unit-temp', 'extension-mount');
  await fs.mkdir(parent, { recursive: true });
  const directory = await fs.mkdtemp(path.join(parent, 'run-')), owned = await fs.lstat(directory);
  const cache = path.join(directory, 'cache'), bundled = path.join(directory, 'bundled'), sourceRoot = path.join(directory, 'author'), developmentRoot = path.join(directory, 'development');
  await Promise.all([cache, bundled, sourceRoot, developmentRoot].map(folder => fs.mkdir(folder)));
  await fs.mkdir(path.join(sourceRoot, 'assets'));
  await fs.writeFile(path.join(sourceRoot, 'assets', 'frame.png'), image);
  const authored = objectPageProject([...sayControls('发行正文'), control('frame_view', 'say', 'image', { assetId: 'frame', name: '边框' })], project => {
    project.assets = [{ id: 'frame', name: '边框', kind: 'image', path: 'assets/frame.png' }];
  });
  const folder = await exportExtension(authored, sourceRoot, directory, selection, metadata), release = await readExtensionFolder(folder);
  const library = new ExtensionLibrary(cache, bundled);
  await library.add(path.join(folder, 'extension.vns.json'));
  const disableLibrary = await library.enableSharedMedia();
  const copy = await createExtensionDevelopmentCopy(library, release.manifest, developmentRoot), developer = (await loadProject(copy.projectFile)).project;
  let work = expectCandidate(install(createProject('接收作品'), release));
  work = adopt(work, metadata.id, 'page_say');
  const receiver = path.join(directory, 'receiver', PROJECT_FILENAME);
  await saveProject(receiver, work, path.dirname(receiver));
  const configFile = path.join(directory, 'mounts.json'), snapshotRoot = path.join(directory, 'snapshots'), mounts = new ExtensionDevelopmentMounts(configFile, snapshotRoot);
  await mounts.initialize();
  context.after(async () => {
    mounts.dispose(); disableLibrary();
    const info = await fs.lstat(directory), actual = await fs.realpath(directory), boundary = await fs.realpath(parent), relative = path.relative(boundary, actual);
    assert.ok(info.isDirectory() && !info.isSymbolicLink());
    assert.deepEqual([info.dev, info.ino], [owned.dev, owned.ino]);
    assert.ok(relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
    assert.match(path.basename(actual), /^run-/);
    await fs.rm(actual, { recursive: true });
  });
  const writeDeveloper = () => saveProject(copy.projectFile, developer);
  const preview = (project = work) => mounts.preview(receiver, project, metadata.id, library, 'development', copy.projectFile);
  const confirm = async (project: Project, previewed: ExtensionMountPreview, useIncoming?: string[]) => {
    const prepared = await mounts.prepare(receiver, project, { packageId: metadata.id, token: previewed.token }, library);
    const candidate = expectCandidate(planExtension(project, { kind: 'install', packageId: metadata.id, useIncoming }, prepared.source, prepared.development));
    const saved = await saveProject(receiver, candidate, path.dirname(receiver), async () => {
      await prepared.assertCurrent();
      await verifyProjectExtensionMedia(path.dirname(receiver), candidate.assets.flatMap(assetFiles));
    });
    await prepared.finish();
    return saved.project;
  };
  return { directory, cache, library, disableLibrary, mounts, snapshotRoot, configFile, receiver, work, developer, copy, release, writeDeveloper, preview, confirm };
}

const noteControl = (project: Project) => project.ui.components.find(item => item.id === project.extensions!.installed[0].idMap['page_say/control/note'])!;
const text = (project: Project) => noteControl(project).text;

test('开发副本附制作配置；检查和取消预览不写工程、配置或快照', async context => {
  const setup = await fixture(context), before = await fs.readFile(setup.receiver);
  const settings = await readExtensionDevelopmentSettings(setup.copy.projectFile);
  assert.equal(settings?.metadata.id, metadata.id);
  const preview = await setup.preview();
  assert.equal(preview.source.manifest.version, '1.0.0');
  assert.equal((await setup.mounts.status(setup.receiver, setup.work, metadata.id)).state, 'unmounted');
  assert.deepEqual(await fs.readFile(setup.receiver), before);
  await assert.rejects(fs.stat(setup.configFile), { code: 'ENOENT' });
  await assert.rejects(fs.stat(setup.snapshotRoot), { code: 'ENOENT' });
});

test('分文件开发源的页面和事件图完整进入便携快照；只改正文而不动索引也不能确认旧预览', async context => {
  const setup = await fixture(context), graph = createUiEventGraph(setup.developer, 'ui:say', '开发事件');
  setup.developer.ui.components.find(component => component.id === 'note')!.text = '分文件正文';
  await setup.writeDeveloper();
  const bytes = await fs.readFile(setup.copy.projectFile), index = JSON.parse(bytes.toString('utf8'));
  assert.equal(index.pageBlueprintStorageVersion, resourceAssetStorageVersion); assert.ok(!bytes.toString('utf8').includes('分文件正文'));
  const entry = index.pageBlueprints.pages.find((item: { id: string }) => item.id === 'ui:say'); assert.ok(entry);
  const preview = await setup.preview(), request = { packageId: metadata.id, token: preview.token };
  assert.equal(preview.source.project.ui.components.find(component => component.id === 'note')?.text, '分文件正文');
  assert.deepEqual(preview.source.project.blueprints.find(item => item.id === graph.id)?.nodes, graph.nodes);
  const prepared = await setup.mounts.prepare(setup.receiver, setup.work, request, setup.library);
  const snapshot = await setup.mounts.snapshotDirectory(preview.fingerprint);
  const raw = JSON.parse(await fs.readFile(path.join(snapshot, PROJECT_FILENAME), 'utf8'));
  assert.equal(raw.pageBlueprintStorageVersion, undefined); assert.deepEqual((await readExtensionFolder(snapshot)).project, prepared.source.project);
  const before = await fs.readFile(setup.receiver);
  await fs.appendFile(path.join(setup.copy.directory, entry.file), '\n');
  assert.deepEqual(await fs.readFile(setup.copy.projectFile), bytes);
  await assert.rejects(prepared.assertCurrent(), /界面蓝图/);
  await assert.rejects(setup.preview(), /界面蓝图/);
  assert.deepEqual(await fs.readFile(setup.receiver), before); assert.deepEqual((await readExtensionFolder(snapshot)).project, prepared.source.project);
});

test('发行包即便重新计算了清单摘要，也不会把只有工作工程索引的目录当作完整扩展安装', async context => {
  const setup = await fixture(context), output = path.join(setup.directory, 'index-only');
  await fs.mkdir(output);
  const indexBytes = await fs.readFile(setup.copy.projectFile); assert.equal(JSON.parse(indexBytes.toString('utf8')).pageBlueprintStorageVersion, 1);
  await fs.writeFile(path.join(output, PROJECT_FILENAME), indexBytes);
  const manifestFile = path.join(output, 'extension.vns.json'); await fs.writeFile(manifestFile, JSON.stringify({ ...setup.release.manifest, project: sha256(indexBytes) }));
  await assert.rejects(readExtensionFolder(output), /便携工程.*重新导出/);
  const fresh = new ExtensionLibrary(path.join(setup.directory, 'empty-library'), path.join(setup.directory, 'empty-bundled'));
  await assert.rejects(fresh.add(manifestFile), /便携工程.*重新导出/);
  assert.deepEqual(await fresh.list(), []);
});

test('同版本开发快照更新页面并记录发行来源；作品没有本机路径', async context => {
  const setup = await fixture(context);
  setup.developer.ui.components.find(item => item.id === 'note')!.text = '开发正文';
  await setup.writeDeveloper();
  const preview = await setup.preview(), candidate = await setup.confirm(setup.work, preview), installed = candidate.extensions!.installed[0];
  assert.equal(text(candidate), '开发正文');
  assert.equal(installed.version, metadata.version);
  assert.equal(installed.development?.fingerprint, preview.fingerprint);
  assert.deepEqual(installed.development?.release, setup.release.manifest);
  assert.equal((await setup.mounts.status(setup.receiver, candidate, metadata.id)).state, 'current');
  assert.ok(!JSON.stringify(candidate).includes(setup.directory.replaceAll('\\', '\\\\')));
  assert.ok((await fs.readFile(setup.configFile, 'utf8')).includes(setup.copy.projectFile.replaceAll('\\', '\\\\')));
  assert.equal(candidate.schemaVersion, 13);
  const native = nativeImagePage('frame');
  native.assets = setup.release.project.assets;
  const release = packageSource(metadata.id, metadata.version, native, [sayPage('page_say')]);
  const installedNative = expectCandidate(install(createProject(), release));
  assert.ok(installedNative.schemaVersion < 11);
  const mountedNative = expectCandidate(planExtension(installedNative, { kind: 'install', packageId: metadata.id }, release,
    { fingerprint: preview.fingerprint, release: release.manifest }));
  assert.equal(mountedNative.schemaVersion, 11);
  const again = await setup.preview(candidate);
  assert.equal(planExtension(candidate, { kind: 'install', packageId: metadata.id }, again.source, { fingerprint: again.fingerprint, release: again.release }).changed, false);
});

test('后续开发修改只提示；默认保留本地改稿，显式勾选才替换', async context => {
  const setup = await fixture(context);
  let work = await setup.confirm(setup.work, await setup.preview());
  const note = noteControl(work);
  note.text = '作品自己的正文';
  setup.developer.ui.components.find(item => item.id === 'note')!.text = '第二次开发正文';
  await setup.writeDeveloper();
  assert.equal((await setup.mounts.status(setup.receiver, work, metadata.id)).state, 'changed');
  work = await setup.confirm(work, await setup.preview(work));
  assert.equal(text(work), '作品自己的正文');
  assert.equal(extensionResourceModified(work, metadata.id, 'page_say'), true);
  work = await setup.confirm(work, await setup.preview(work), ['page_say']);
  assert.equal(text(work), '第二次开发正文');
  assert.equal(extensionResourceModified(work, metadata.id, 'page_say'), false);
});

for (const kind of ['project', 'settings', 'media'] as const) test(`${kind} 在预览后变化，拒绝确认且不写工程或挂载配置`, async context => {
  const setup = await fixture(context), before = await fs.readFile(setup.receiver), preview = await setup.preview();
  if (kind === 'project') { setup.developer.ui.components.find(item => item.id === 'note')!.text = '预览后的修改'; await setup.writeDeveloper(); }
  else if (kind === 'settings') await saveExtensionDevelopmentSettings(setup.copy.projectFile, setup.developer, selection, { ...metadata, description: '预览后的制作配置' });
  else await fs.appendFile(path.join(setup.copy.directory, setup.developer.assets[0].path), 'new-media');
  await assert.rejects(setup.mounts.prepare(setup.receiver, setup.work, { packageId: metadata.id, token: preview.token }, setup.library), /预览后已变化/);
  assert.deepEqual(await fs.readFile(setup.receiver), before);
  await assert.rejects(fs.stat(setup.configFile), { code: 'ENOENT' });
  assert.deepEqual(await fs.readdir(setup.snapshotRoot), []);
});

test('快照冻结后、写入前再次检查开发源；工程变化使旧令牌失效', async context => {
  const setup = await fixture(context), preview = await setup.preview();
  const changed = structuredClone(setup.work); changed.name = '编辑中的作品';
  await assert.rejects(setup.mounts.prepare(setup.receiver, changed, { packageId: metadata.id, token: preview.token }, setup.library), /预览已过期/);
  const prepared = await setup.mounts.prepare(setup.receiver, setup.work, { packageId: metadata.id, token: preview.token }, setup.library);
  setup.developer.name = '开发源再次保存'; await setup.writeDeveloper();
  await assert.rejects(prepared.assertCurrent(), /预览后已变化/);
  await assert.rejects(fs.stat(setup.configFile), { code: 'ENOENT' });
});

test('开发源失联时保留快照；另存含当前与基准素材，脱离缓存仍能读', async context => {
  const setup = await fixture(context);
  await fs.appendFile(path.join(setup.copy.directory, setup.developer.assets[0].path), 'development-image');
  const work = await setup.confirm(setup.work, await setup.preview());
  const file = work.assets.find(item => item.id === work.extensions!.installed[0].idMap.frame)!;
  const bytes = await fs.readFile(assetSourcePath(path.dirname(setup.receiver), file, file.path));
  assert.notEqual(sha256(bytes), sha256(image));
  await fs.rename(setup.copy.directory, path.join(setup.directory, 'offline-development'));
  assert.equal((await setup.mounts.status(setup.receiver, work, metadata.id)).state, 'missing');
  await verifyProjectExtensionMedia(path.dirname(setup.receiver), work.assets.flatMap(assetFiles));
  const portableFile = path.join(setup.directory, 'portable', PROJECT_FILENAME);
  const saved = await saveProject(portableFile, work, path.dirname(setup.receiver));
  setup.mounts.dispose(); setup.disableLibrary();
  const portableRoot = path.dirname(portableFile), allFiles = [...saved.project.assets.flatMap(assetFiles), ...saved.project.extensions!.installed.flatMap(item => item.resources.flatMap(resource => resource.kind === 'asset' ? assetFiles(resource.baseline) : []))];
  await verifyProjectExtensionMedia(portableRoot, allFiles);
  assert.deepEqual(await fs.readFile(assetSourcePath(portableRoot, file, file.path)), bytes);
  assert.deepEqual((await loadProject(portableFile)).project.extensions, saved.project.extensions);
});

test('回发行版仍预览并保本地修改，完成后解除本机关联', async context => {
  const setup = await fixture(context);
  setup.developer.ui.components.find(item => item.id === 'note')!.text = '开发正文'; await setup.writeDeveloper();
  let work = await setup.confirm(setup.work, await setup.preview());
  noteControl(work).text = '本地正文';
  const releasePreview = await setup.mounts.preview(setup.receiver, work, metadata.id, setup.library, 'release');
  work = await setup.confirm(work, releasePreview);
  assert.equal(text(work), '本地正文');
  assert.equal(work.extensions!.installed[0].development, undefined);
  assert.deepEqual(JSON.parse(await fs.readFile(setup.configFile, 'utf8')).mounts, {});
  assert.equal((await setup.mounts.status(setup.receiver, work, metadata.id)).state, 'unmounted');
});

test('未安装发行包不能挂载；其他编号配置、无效配置和失联源明确拒绝', async context => {
  const setup = await fixture(context);
  await assert.rejects(setup.mounts.preview(setup.receiver, createProject(), metadata.id, setup.library, 'development', setup.copy.projectFile), /先安装发行版本/);
  await saveExtensionDevelopmentSettings(setup.copy.projectFile, setup.developer, selection, { ...metadata, id: 'author.other' });
  await assert.rejects(setup.preview(), /编号与当前扩展不同/);
  await fs.writeFile(path.join(setup.copy.directory, extensionDevelopmentSettingsFile), '{invalid');
  await assert.rejects(setup.preview());
  await fs.unlink(path.join(setup.copy.directory, extensionDevelopmentSettingsFile));
  await assert.rejects(setup.preview(), { code: 'ENOENT' });
});

test('重启可读取固定快照；损坏的本机挂载配置不静默重建', async context => {
  const setup = await fixture(context), work = await setup.confirm(setup.work, await setup.preview());
  setup.mounts.dispose();
  const restarted = new ExtensionDevelopmentMounts(setup.configFile, setup.snapshotRoot);
  context.after(() => restarted.dispose());
  await restarted.initialize();
  assert.equal((await restarted.status(setup.receiver, work, metadata.id)).state, 'current');
  await fs.writeFile(setup.configFile, '{bad');
  assert.equal((await restarted.status(setup.receiver, work, metadata.id)).state, 'invalid');
  await assert.rejects(restarted.preview(setup.receiver, work, metadata.id, setup.library, 'release'), /不会自动重置/);
  assert.equal(await fs.readFile(setup.configFile, 'utf8'), '{bad');
});

test('源位置改变但内容一致时仅重新关联，不要求制造一次工程内容更新', async context => {
  const setup = await fixture(context), work = await setup.confirm(setup.work, await setup.preview());
  const moved = path.join(setup.directory, 'moved-development');
  await fs.rename(setup.copy.directory, moved);
  const projectFile = path.join(moved, PROJECT_FILENAME), preview = await setup.mounts.preview(setup.receiver, work, metadata.id, setup.library, 'development', projectFile);
  assert.equal(preview.relink, true);
  const plan = planExtension(work, { kind: 'install', packageId: metadata.id }, preview.source, { fingerprint: preview.fingerprint, release: preview.release });
  assert.equal(plan.canApply, true);
  assert.equal(plan.changed, false);
  const before = await fs.readFile(setup.receiver);
  const prepared = await setup.mounts.prepare(setup.receiver, work, { packageId: metadata.id, token: preview.token }, setup.library);
  await prepared.assertCurrent(); await prepared.finish();
  assert.equal((await setup.mounts.status(setup.receiver, work, metadata.id)).state, 'current');
  assert.equal((await setup.mounts.status(setup.receiver, work, metadata.id)).projectFile, projectFile);
  assert.deepEqual(await fs.readFile(setup.receiver), before);
});

test('首次初始化不存在的本机profile只读完成，不创建目录', async context => {
  const setup = await fixture(context), profile = path.join(setup.directory, 'absent', 'profile');
  const mounts = new ExtensionDevelopmentMounts(path.join(profile, 'mounts.json'), path.join(profile, 'snapshots'));
  context.after(() => mounts.dispose());
  await mounts.initialize();
  await assert.rejects(fs.stat(profile), { code: 'ENOENT' });
});

for (const mode of ['development', 'release'] as const) test(`冻结完成后篡改${mode}素材，最终保存仍拒绝且接收作品不变`, async context => {
  const setup = await fixture(context);
  await fs.appendFile(path.join(setup.copy.directory, setup.developer.assets[0].path), 'development-media');
  let work = setup.work;
  if (mode === 'release') work = await setup.confirm(work, await setup.preview(work));
  const preview = mode === 'release' ? await setup.mounts.preview(setup.receiver, work, metadata.id, setup.library, 'release') : await setup.preview(work);
  const prepared = await setup.mounts.prepare(setup.receiver, work, { packageId: metadata.id, token: preview.token }, setup.library);
  const candidate = expectCandidate(planExtension(work, { kind: 'install', packageId: metadata.id }, prepared.source, prepared.development));
  await prepared.assertCurrent();
  await verifyProjectExtensionMedia(path.dirname(setup.receiver), candidate.assets.flatMap(assetFiles));
  const file = prepared.source.manifest.files[0];
  const target = mode === 'development' ? path.join(setup.snapshotRoot, preview.fingerprint, file.path)
    : path.join(await setup.library.getDirectory(metadata.id, metadata.version), extensionMediaPath(file.sha256, file.path));
  await fs.appendFile(target, 'changed-after-preparation');
  const original = await fs.readFile(setup.receiver);
  await assert.rejects(saveProject(setup.receiver, candidate, path.dirname(setup.receiver), async () => {
    await prepared.assertCurrent();
    await verifyProjectExtensionMedia(path.dirname(setup.receiver), candidate.assets.flatMap(assetFiles));
  }), /固定开发快照的素材已变化|文件校验未通过|扩展素材缺失/);
  assert.deepEqual(await fs.readFile(setup.receiver), original);
});

for (const mode of ['development', 'release', 'relink'] as const) test(`${mode}完成后本机配置失败有明确提交状态，不丢失已保存作品`, async context => {
  const setup = await fixture(context);
  let work = setup.work;
  if (mode !== 'development') {
    setup.developer.ui.components.find(item => item.id === 'note')!.text = '开发正文'; await setup.writeDeveloper();
    work = await setup.confirm(work, await setup.preview(work));
  }
  let preview: ExtensionMountPreview;
  if (mode === 'release') preview = await setup.mounts.preview(setup.receiver, work, metadata.id, setup.library, 'release');
  else if (mode === 'relink') {
    const moved = path.join(setup.directory, 'moved-source'); await fs.rename(setup.copy.directory, moved);
    preview = await setup.mounts.preview(setup.receiver, work, metadata.id, setup.library, 'development', path.join(moved, PROJECT_FILENAME));
  } else preview = await setup.preview(work);
  const prepared = await setup.mounts.prepare(setup.receiver, work, { packageId: metadata.id, token: preview.token }, setup.library);
  const plan = planExtension(work, { kind: 'install', packageId: metadata.id }, prepared.source, prepared.development);
  assert.equal(plan.canApply, true);
  if (plan.changed) await saveProject(setup.receiver, expectCandidate(plan), path.dirname(setup.receiver), prepared.assertCurrent);
  const committed = await fs.readFile(setup.receiver);
  await fs.writeFile(setup.configFile, '{invalid-config');
  const expected = mode === 'release' ? /作品已切回发行版本，本机开发源关联未能清除/ : mode === 'relink' ? /作品快照保持不变，本机开发源关联未能保存/ : /作品快照已保存，本机开发源关联未能保存/;
  await assert.rejects(prepared.finish(!plan.changed), expected);
  assert.deepEqual(await fs.readFile(setup.receiver), committed);
  assert.equal(await fs.readFile(setup.configFile, 'utf8'), '{invalid-config');
});
