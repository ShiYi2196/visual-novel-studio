import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { storageIds, storageMetadata, storageNames, storageNarrative, storageTreeHashes } from '../scripts/lib/extension-storage-fixture';
import { createProject, effectiveUiComponents, type Project } from '../src/core/model';
import { requireProjectFormat } from '../src/core/project-format';
import { extensionMediaPath } from '../src/core/extension-package';
import { planExtension } from '../src/core/extensions';
import { createExtensionDevelopmentCopy } from '../src/desktop/extension-development';
import { ExtensionLibrary } from '../src/desktop/extension-library';
import { ExtensionLibraryLocation } from '../src/desktop/extension-library-location';
import { ExtensionDevelopmentMounts } from '../src/desktop/extension-mount';
import { prepareExtensionDraft } from '../src/desktop/extension-prepare';
import { serveUnlistedProjectFile } from '../src/desktop/project-asset-response';
import { loadProject, parseProject, saveProject } from '../src/desktop/project-store';
import { resolveSharedExtensionMedia } from '../src/desktop/shared-extension-media';
import { control, expectCandidate, nativeImagePage, objectControls, objectPageProject, packageSource, sayControls, sayPage } from './helpers/extension-packages';
import { createStorageFixture } from './helpers/extension-storage';

async function setup(testContext: TestContext, author?: Project) {
  const parent = path.resolve(process.env.VNS_TEST_TEMP_ROOT ?? 'artifacts/package-workflow-2026-11-27', 'extension-prepare-unit');
  await fs.mkdir(parent, { recursive: true });
  const directory = await fs.mkdtemp(path.join(parent, 'run-'));
  let release: (() => void) | undefined;
  const teardown: (() => void)[] = [];
  testContext.after(async () => {
    for (const dispose of teardown) dispose();
    release?.();
    assert.equal(await fs.realpath(directory), path.join(await fs.realpath(parent), path.basename(directory)));
    await fs.rm(directory, { recursive: true, force: true });
  });
  const fixture = await createStorageFixture(directory, author);
  const locationFile = path.join(directory, 'extension-library.json');
  const location = new ExtensionLibraryLocation(locationFile, path.join(directory, 'cache'), path.join(directory, 'empty-bundled'));
  const library = location.library;
  const manifest = await library.add(path.join(fixture.folder, 'extension.vns.json'));
  await location.initialize();
  release = await library.enableSharedMedia();
  const mediaFile = manifest.files[0];
  const relative = extensionMediaPath(mediaFile.sha256, mediaFile.path);
  const media = await fs.readFile(path.join(fixture.folder, mediaFile.path));
  return { ...fixture, directory, library, location, locationFile, manifest, relative, media, teardown };
}

const install = { kind: 'install', packageId: storageMetadata.id } as const;
const remove = { kind: 'remove', packageId: storageMetadata.id } as const;
const adopt = { kind: 'adopt', packageId: storageMetadata.id, resourceId: 'page_say' } as const;
const restore = { ...adopt, kind: 'restore' } as const;

async function setupOfflineMount(testContext: TestContext) {
  const { directory, library, manifest, recipient, recipientFile, source, teardown } = await setup(testContext);
  const copies = path.join(directory, 'development');
  await fs.mkdir(copies);
  const copy = await createExtensionDevelopmentCopy(library, manifest, copies);
  const snapshotRoot = path.join(directory, 'snapshots');
  const mounts = new ExtensionDevelopmentMounts(path.join(directory, 'mounts.json'), snapshotRoot);
  teardown.push(() => mounts.dispose());
  await mounts.initialize();
  const installed = expectCandidate(planExtension(recipient, install, source));
  const preview = await mounts.preview(recipientFile, installed, manifest.id, library, 'development', copy.projectFile);
  const prepared = await mounts.prepare(recipientFile, installed, { packageId: manifest.id, token: preview.token }, library);
  const mounted = expectCandidate(planExtension(installed, install, prepared.source, prepared.development));
  await prepared.assertCurrent();
  await saveProject(recipientFile, mounted);
  await prepared.finish();
  const projectRoot = path.dirname(recipientFile), project = (await loadProject(recipientFile)).project;
  const record = project.extensions?.installed.find(entry => entry.id === manifest.id);
  assert.equal(record?.development?.fingerprint, preview.fingerprint);
  const file = prepared.source.manifest.files[0];
  const relative = extensionMediaPath(file.sha256, file.path);
  const snapshotFile = path.join(snapshotRoot, preview.fingerprint, file.path);
  await assert.rejects(fs.stat(path.join(projectRoot, relative)), { code: 'ENOENT' });
  await fs.rename(library.root, path.join(directory, 'offline-cache'));
  assert.equal(resolveSharedExtensionMedia(relative), snapshotFile);
  return { project, projectRoot, library, manifest, snapshotFile, relative };
}

test('可为尚无工程目录的新作准备扩展素材，作品草稿仍未写盘', async testContext => {
  const { library, manifest, relative, media, folder } = await setup(testContext);
  const sourceBefore = await storageTreeHashes(folder);
  const draft = parseProject(createProject('尚未保存的接收作品')).project;
  const before = structuredClone(draft);
  const { project, message } = await prepareExtensionDraft(draft, install, library, manifest);
  const record = project.extensions?.installed[0];
  assert.ok(record);
  assert.equal(record.id, manifest.id);
  assert.equal(project.assets.find(asset => asset.id === record.idMap[storageIds.asset])?.path, relative);
  assert.ok(project.schemaVersion >= 10);
  assert.deepEqual(project.extensions?.adoptions, []);
  assert.deepEqual(storageNarrative(project), storageNarrative(before));
  assert.deepEqual(draft, before);
  assert.match(message, /可撤销.*尚未保存/);
  const resolved = resolveSharedExtensionMedia(relative);
  assert.ok(resolved);
  assert.equal(resolved, path.join(await library.getDirectory(manifest.id, manifest.version), relative));
  assert.deepEqual(await fs.readFile(resolved), media);
  assert.deepEqual(await storageTreeHashes(folder), sourceBefore);
});

test('编辑中的作品和界面随草稿保留，添加、采用和移除不写磁盘，显式保存才持久化', async testContext => {
  const { library, manifest, recipient, recipientFile, relative, media } = await setup(testContext);
  const projectRoot = path.dirname(recipientFile);
  const onDisk = await storageTreeHashes(projectRoot);
  const draft = structuredClone(recipient);
  draft.name = '未保存的作品名称';
  const passage = draft.nodes.find(node => node.kind === 'passage');
  assert.ok(passage?.kind === 'passage');
  passage.lines[0].text = '未保存的剧情正文。';
  draft.ui.pages = { ...draft.ui.pages, main: { layout: 'custom' } };
  draft.ui.components.push(...objectControls(control('workflow_local_text', 'main', 'text', { name: '作品文字', text: '未保存的界面草稿。', width: .8, height: .1 })));
  requireProjectFormat(draft, 13);
  const before = structuredClone(draft);

  const added = (await prepareExtensionDraft(draft, install, library, manifest, projectRoot)).project;
  assert.ok(!recipient.assets.some(asset => asset.path === relative) && added.assets.some(asset => asset.path === relative));
  await assert.rejects(fs.lstat(path.join(projectRoot, relative)), { code: 'ENOENT' });
  const response = await serveUnlistedProjectFile(projectRoot, relative, new Request('https://preview.invalid/asset'));
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), media);
  assert.deepEqual(draft, before);
  assert.equal(added.name, before.name);
  assert.deepEqual(storageNarrative(added), storageNarrative(before));
  assert.deepEqual(effectiveUiComponents(added.ui), effectiveUiComponents(before.ui));
  const adopted = (await prepareExtensionDraft(added, adopt, library, undefined, projectRoot)).project;
  assert.equal(adopted.extensions?.adoptions.find(item => item.slot === 'say')?.packageId, manifest.id);
  assert.ok(effectiveUiComponents(adopted.ui).some(item => item.name === storageNames.image));
  await assert.rejects(prepareExtensionDraft(adopted, remove, library, undefined, projectRoot), /恢复原页/);
  const restored = (await prepareExtensionDraft(adopted, restore, library, undefined, projectRoot)).project;
  const removed = (await prepareExtensionDraft(restored, remove, library, undefined, projectRoot)).project;
  assert.equal(removed.extensions?.installed.some(item => item.id === manifest.id) ?? false, false);
  assert.deepEqual(storageNarrative(removed), storageNarrative(before));
  assert.deepEqual(effectiveUiComponents(removed.ui), effectiveUiComponents(before.ui));
  assert.deepEqual(await storageTreeHashes(projectRoot), onDisk);

  await saveProject(recipientFile, adopted);
  const reopened = (await loadProject(recipientFile)).project;
  assert.equal(reopened.name, before.name);
  assert.deepEqual(storageNarrative(reopened), storageNarrative(before));
  assert.equal(reopened.extensions?.adoptions.find(item => item.slot === 'say')?.packageId, manifest.id);
  assert.equal(effectiveUiComponents(reopened.ui).find(item => item.id === 'workflow_local_text')?.text, '未保存的界面草稿。');
  assert.ok(reopened.assets.some(asset => asset.path === relative));
});

test('过期包清单或缺失的共享素材使扩展草稿失败，不改写作品', async testContext => {
  const { library, manifest, recipient, recipientFile, relative } = await setup(testContext);
  const projectRoot = path.dirname(recipientFile);
  const before = await storageTreeHashes(projectRoot);
  const snapshot = structuredClone(recipient);
  const stale = { ...manifest, description: '已经不是预览时的清单内容。' };
  await assert.rejects(prepareExtensionDraft(recipient, install, library, stale, projectRoot), /来源或版本已变化/);
  await assert.rejects(prepareExtensionDraft(recipient, adopt, library, undefined, projectRoot), /未使用此扩展/);
  assert.deepEqual(recipient, snapshot);
  const added = (await prepareExtensionDraft(recipient, install, library, manifest, projectRoot)).project;
  const addedBefore = structuredClone(added);
  const cached = path.join(await library.getDirectory(manifest.id, manifest.version), relative);
  await fs.unlink(cached);
  await assert.rejects(prepareExtensionDraft(added, adopt, library, undefined, projectRoot), /扩展素材缺失/);
  assert.deepEqual(added, addedBefore);
  assert.deepEqual(await storageTreeHashes(projectRoot), before);
});

test('另一编辑器切换了包库，旧目录素材仍可读也不能跳过包库位置校验', async testContext => {
  const { directory, library, location, locationFile, manifest, recipient, recipientFile, relative, media } = await setup(testContext);
  const projectRoot = path.dirname(recipientFile), before = await storageTreeHashes(projectRoot);
  let libraryChecks = 0;
  const assertLibrary = async () => { libraryChecks++; await location.assertAvailable(); };
  const installed = (await prepareExtensionDraft(recipient, install, library, manifest, projectRoot, assertLibrary)).project;
  const original = structuredClone(installed);
  const active = await prepareExtensionDraft(installed, adopt, library, undefined, projectRoot, assertLibrary);
  assert.equal(active.project.extensions?.adoptions[0]?.resourceId, adopt.resourceId);
  assert.equal(libraryChecks, 2);

  const newLibrary = path.join(directory, 'new-cache');
  await fs.cp(library.root, newLibrary, { recursive: true, errorOnExist: true, force: false });
  const externalSettings = JSON.stringify({ formatVersion: 1, directory: newLibrary });
  await fs.writeFile(locationFile, externalSettings, { flag: 'wx' });
  const staleMedia = path.join(await library.getDirectory(manifest.id, manifest.version), relative);
  assert.equal(resolveSharedExtensionMedia(relative), staleMedia);
  assert.deepEqual(await fs.readFile(staleMedia), media);

  await assert.rejects(prepareExtensionDraft(installed, adopt, library, undefined, projectRoot, assertLibrary), /另一个窗口或外部程序/);
  await assert.rejects(prepareExtensionDraft(installed, adopt, library, undefined, undefined, assertLibrary), /另一个窗口或外部程序/);
  assert.equal(libraryChecks, 4);
  assert.deepEqual(installed, original);
  assert.deepEqual(await storageTreeHashes(projectRoot), before);
  assert.equal(await fs.readFile(locationFile, 'utf8'), externalSettings);
});

test('旧格式工程的哈希素材全在本地，采用和恢复不依赖共享库或升级格式', async testContext => {
  const { library, source, recipient, recipientFile, relative, media } = await setup(testContext, nativeImagePage(storageIds.asset));
  const projectRoot = path.dirname(recipientFile), local = path.join(projectRoot, relative);
  await fs.mkdir(path.dirname(local), { recursive: true });
  await fs.writeFile(local, media, { flag: 'wx' });
  const installed = expectCandidate(planExtension(recipient, install, source));
  assert.ok(installed.schemaVersion < 10);
  await saveProject(recipientFile, installed);
  const old = (await loadProject(recipientFile)).project;
  assert.equal(old.schemaVersion, installed.schemaVersion);
  const before = await storageTreeHashes(projectRoot);
  let libraryChecks = 0;
  const unavailable = async () => { libraryChecks++; throw new Error('隔离验收：共享库不可达。'); };

  const request = new Request('https://preview.invalid/asset'), opened = testContext.mock.method(fs, 'open');
  try {
    const response = await serveUnlistedProjectFile(projectRoot, relative, request);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), media);
    assert.deepEqual(opened.mock.calls.map(call => path.relative(local, String(call.arguments[0]))), ['']);
  } finally { opened.mock.restore(); }
  const denied = testContext.mock.method(fs, 'realpath', async () => { throw Object.assign(new Error('不可访问本地文件'), { code: 'EACCES' }); });
  try { await assert.rejects(serveUnlistedProjectFile(projectRoot, relative, request), { code: 'EACCES' }); }
  finally { denied.mock.restore(); }

  const adopted = (await prepareExtensionDraft(old, adopt, library, undefined, projectRoot, unavailable)).project;
  assert.equal(adopted.extensions?.adoptions[0]?.resourceId, adopt.resourceId);
  assert.equal(adopted.schemaVersion, old.schemaVersion);
  const restored = (await prepareExtensionDraft(adopted, restore, library, undefined, projectRoot, unavailable)).project;
  assert.deepEqual(restored.extensions?.adoptions, []);
  assert.equal(restored.schemaVersion, old.schemaVersion);
  assert.equal(libraryChecks, 0);
  assert.deepEqual(await fs.readFile(local), media);
  assert.deepEqual(await storageTreeHashes(projectRoot), before);
});

test('扩展草稿在探测哈希素材前检查祖先，隐式网络链接不触达文件或包库', async testContext => {
  const root = path.resolve('artifacts/code-review-fixes-2026-11-29', 'simulated-project');
  const relative = extensionMediaPath('a'.repeat(64), 'picture.png'), local = path.join(root, relative), ancestor = path.dirname(local);
  const recipient = createProject('模拟素材来源');
  recipient.assets.push({ id: 'own_picture', kind: 'image', name: '原有图片', path: relative });
  const source = packageSource(storageMetadata.id, storageMetadata.version, objectPageProject(sayControls()), [sayPage(adopt.resourceId)]);
  const installed = expectCandidate(planExtension(recipient, install, source)), before = structuredClone(installed);
  const library = new ExtensionLibrary(path.join(root, 'unused-cache'), path.join(root, 'unused-bundled'));
  const probes: string[] = [];
  testContext.mock.method(fs, 'lstat', async (file: string) => {
    probes.push(file);
    assert.notEqual(file, local);
    return { isSymbolicLink: () => file === ancestor };
  });
  testContext.mock.method(fs, 'readlink', async (file: string) => {
    assert.equal(file, ancestor);
    return '//fixture.invalid/illustrations';
  });
  await assert.rejects(prepareExtensionDraft(installed, adopt, library, undefined, root, async () => assert.fail('不得先查询包库')), /未声明的网络共享/);
  assert.ok(probes.includes(ancestor)); assert.ok(probes.every(file => !file.includes('fixture.invalid')));
  assert.deepEqual(installed, before);
});

test('没有扩展媒体时共享库离线仍可恢复和移除，安装则确实需要库', async testContext => {
  const { directory, recipient, recipientFile } = await setup(testContext);
  const projectRoot = path.dirname(recipientFile);
  const library = new ExtensionLibrary(path.join(directory, 'missing-library'), path.join(directory, 'missing-builtins'));
  const source = packageSource(storageMetadata.id, storageMetadata.version, objectPageProject(sayControls('离线恢复的无素材界面')), [sayPage(adopt.resourceId)]);
  assert.deepEqual(source.manifest.files, []);
  const installed = expectCandidate(planExtension(recipient, install, source));
  const adopted = expectCandidate(planExtension(installed, adopt));
  await saveProject(recipientFile, adopted);
  const before = await storageTreeHashes(projectRoot);
  let libraryChecks = 0;
  const unavailable = async () => { libraryChecks++; throw new Error('隔离验收：共享库不可达。'); };

  const restored = (await prepareExtensionDraft(adopted, restore, library, undefined, projectRoot, unavailable)).project;
  assert.deepEqual(restored.extensions?.adoptions, []);
  assert.deepEqual(effectiveUiComponents(restored.ui), effectiveUiComponents(recipient.ui));
  const removed = (await prepareExtensionDraft(restored, remove, library, undefined, projectRoot, unavailable)).project;
  assert.equal(removed.extensions?.installed.some(entry => entry.id === source.manifest.id) ?? false, false);
  assert.deepEqual(storageNarrative(removed), storageNarrative(recipient));
  assert.equal(libraryChecks, 0);
  await assert.rejects(prepareExtensionDraft(removed, install, library, source.manifest, projectRoot, unavailable), /共享库不可达/);
  assert.equal(libraryChecks, 1);
  assert.deepEqual(await storageTreeHashes(projectRoot), before);
});

test('已挂载开发快照可独立提供素材，常规包库离线仍可采用和恢复页面', async testContext => {
  const { project, projectRoot, library, manifest, snapshotFile, relative } = await setupOfflineMount(testContext);
  const before = await storageTreeHashes(projectRoot), original = structuredClone(project);
  const previousImage = await fs.readFile(snapshotFile);
  let libraryChecks = 0;
  const unavailable = async () => { libraryChecks++; throw new Error('隔离验收：共享库不可达。'); };

  const adopted = (await prepareExtensionDraft(project, adopt, library, undefined, projectRoot, unavailable)).project;
  assert.equal(adopted.extensions?.adoptions[0]?.packageId, manifest.id);
  const image = effectiveUiComponents(adopted.ui).find(component => component.name === storageNames.image);
  assert.ok(image?.assetId);
  assert.equal(adopted.assets.find(asset => asset.id === image.assetId)?.path, relative);
  const restored = (await prepareExtensionDraft(adopted, restore, library, undefined, projectRoot, unavailable)).project;
  assert.deepEqual(restored.extensions?.adoptions, []);
  assert.equal(restored.extensions?.installed[0]?.development?.fingerprint, project.extensions?.installed[0]?.development?.fingerprint);
  assert.equal(libraryChecks, 0);
  assert.deepEqual(project, original);
  assert.deepEqual(await fs.readFile(snapshotFile), previousImage);
  assert.deepEqual(await storageTreeHashes(projectRoot), before);
});

test('开发快照缺失的素材仍需尝试常规包库，不能应用未备齐素材的草稿', async testContext => {
  const { project, projectRoot, library, snapshotFile, relative } = await setupOfflineMount(testContext);
  const before = await storageTreeHashes(projectRoot), original = structuredClone(project);
  await fs.unlink(snapshotFile);
  assert.equal(resolveSharedExtensionMedia(relative), undefined);
  let libraryChecks = 0;
  const unavailable = async () => { libraryChecks++; throw new Error('隔离验收：共享库不可达。'); };

  await assert.rejects(prepareExtensionDraft(project, adopt, library, undefined, projectRoot, unavailable), /共享库不可达/);
  assert.equal(libraryChecks, 1);
  await assert.rejects(prepareExtensionDraft(project, adopt, library, undefined, projectRoot, async () => { libraryChecks++; }), /扩展素材缺失/);
  assert.equal(libraryChecks, 2);
  assert.deepEqual(project, original);
  assert.deepEqual(await storageTreeHashes(projectRoot), before);
});

test('开发快照素材损坏时明确报错，不当成缺文件回退或写入工程', async testContext => {
  const { project, projectRoot, library, snapshotFile } = await setupOfflineMount(testContext);
  const before = await storageTreeHashes(projectRoot), original = structuredClone(project);
  const damaged = Buffer.concat([await fs.readFile(snapshotFile), Buffer.from('损坏的快照内容')]);
  await fs.writeFile(snapshotFile, damaged);
  let libraryChecks = 0;
  const unavailable = async () => { libraryChecks++; throw new Error('隔离验收：共享库不可达。'); };

  await assert.rejects(prepareExtensionDraft(project, adopt, library, undefined, projectRoot, unavailable), /共享扩展素材已被修改或损坏/);
  assert.equal(libraryChecks, 0);
  assert.deepEqual(project, original);
  assert.deepEqual(await fs.readFile(snapshotFile), damaged);
  assert.deepEqual(await storageTreeHashes(projectRoot), before);
});
