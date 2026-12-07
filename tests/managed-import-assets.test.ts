import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { assetFiles, createProject, type Asset } from '../src/core/model';
import { managedImportDirectoryName } from '../src/desktop/managed-import-assets';
import { draftWorkspaceDirectory } from '../src/desktop/project-working-directory';
import { MAX_PROJECT_BYTES, ProjectSaveConflictError } from '../src/desktop/project-disk-revision';
import { assetSourcePath, loadProject, PROJECT_FILENAME, saveProject } from '../src/desktop/project-store';
import { locateResourceAsset } from '../src/desktop/resource-asset-store';
import { exportResourceShare, importResourceShare } from '../src/desktop/resource-share';
import { ProjectEditHistory } from '../src/renderer/project-edit-history';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+Wap0AAAAASUVORK5CYII=', 'base64');

async function fixture(context: TestContext) {
  const parent = await fs.realpath(process.env.VNS_TEST_TEMP_ROOT ?? os.tmpdir());
  const root = await fs.mkdtemp(path.join(parent, 'vns-managed-import-'));
  const created = await fs.lstat(root);
  context.after(async () => {
    const current = await fs.lstat(root);
    assert.equal(await fs.realpath(root), path.join(parent, path.basename(root)));
    assert.ok(current.isDirectory() && !current.isSymbolicLink());
    assert.deepEqual([current.dev, current.ino], [created.dev, created.ino]);
    await fs.rm(root, { recursive: true });
  });
  const author = createProject('资源作者'), project = createProject('资源接收方');
  project.resourceSettings!.syncFolders = false;
  const external = path.join(root, 'external.png');
  await fs.writeFile(external, png);
  author.assets.push({ id: 'author_picture', name: '分享图片', kind: 'image', path: 'assets/author.png', externalPath: external });
  const externalAsset: Asset = { id: 'external_picture', name: '用户外部引用', kind: 'image', path: 'assets/external.png', externalPath: external, externalFiles: { 'assets/external.png': external } };
  project.assets.push(externalAsset);
  const draft = draftWorkspaceDirectory(root, project.id), managedSourceDirectory = path.join(draft, managedImportDirectoryName);
  const archive = path.join(root, 'media.vnsresource');
  await exportResourceShare(archive, author, root, ['asset:author_picture']);
  const imported = (await importResourceShare(archive, project, managedSourceDirectory)).project;
  const asset = imported.assets.find(item => item.id !== externalAsset.id)!;
  asset.externalFiles = Object.fromEntries(assetFiles(asset).map(file => [file, path.join(managedSourceDirectory, ...file.split('/'))]));
  asset.externalPath = asset.externalFiles[asset.path];
  return { root, project, imported, asset, externalAsset, draft, options: { managedSourceDirectory }, file: path.join(root, 'work', PROJECT_FILENAME) };
}

test('分享包导入是单次撤销重做；正式保存物化素材，移动后仍可读取', async context => {
  const { root, project, imported, asset, externalAsset, draft, options, file } = await fixture(context);
  const history = new ProjectEditHistory(project, { allow: () => true, reset() {} }, () => {});
  history.commitPrepared('导入资源包', () => imported, { separate: true });
  assert.deepEqual(history.getProject().assets.map(item => item.id), [externalAsset.id, asset.id]);
  history.undo();
  assert.deepEqual(history.getProject().assets, [externalAsset]);
  assert.equal(history.canUndo, false);
  history.redo();
  const submitted = history.getProject();
  assert.equal(submitted.assets.find(item => item.id === asset.id)?.externalPath, asset.externalPath);
  const saved = await saveProject(file, submitted, draft, undefined, null, undefined, options);
  const accepted = history.acceptAssetRelocations(submitted, saved.assetRelocations, saved.project.schemaVersion);
  history.markSaved(accepted, saved.diskRevision);
  assert.equal(history.isDirty(), false);
  history.undo(); history.redo();
  const liveAsset = history.getProject().assets.find(item => item.id === asset.id)!;
  assert.equal(liveAsset.externalPath, undefined);
  assert.equal(liveAsset.externalFiles, undefined);
  assert.deepEqual(history.getProject().assets.find(item => item.id === externalAsset.id), externalAsset);
  await fs.rename(draft, path.join(root, 'offline-draft'));
  const moved = path.join(root, 'moved-work');
  await fs.rename(path.dirname(file), moved);
  const opened = await loadProject(path.join(moved, PROJECT_FILENAME));
  const localized = opened.project.assets.find(item => item.id === asset.id)!;
  assert.equal(localized.externalPath, undefined);
  assert.equal(localized.externalFiles, undefined);
  assert.deepEqual(await fs.readFile(assetSourcePath(moved, localized)), png);
  assert.deepEqual(opened.project.assets.find(item => item.id === externalAsset.id), externalAsset);
});

test('开启目录同步后，分享素材首次保存就进入作者文件夹并一次回写历史路径', async context => {
  const { imported, asset, draft, options, file } = await fixture(context);
  imported.resourceSettings!.syncFolders = true;
  imported.contentBrowser ??= { folders: [], assignments: {}, favorites: [] };
  imported.contentBrowser!.folders.push({ id: 'shared_target', name: '朋友的资源' });
  imported.contentBrowser!.assignments['asset:' + asset.id] = 'shared_target';
  const history = new ProjectEditHistory(imported, { allow: () => true, reset() {} }, () => {});
  const submitted = history.getProject();
  const saved = await saveProject(file, submitted, draft, undefined, null, undefined, options);
  const accepted = history.acceptAssetRelocations(submitted, saved.assetRelocations, saved.project.schemaVersion);
  history.markSaved(accepted, saved.diskRevision);
  const live = history.getProject().assets.find(item => item.id === asset.id)!;
  assert.equal(live.path, 'assets/朋友的资源/分享图片.png');
  assert.equal(live.externalPath, undefined); assert.equal(live.externalFiles, undefined);
  assert.equal(history.isDirty(), false);
  assert.deepEqual(await fs.readFile(assetSourcePath(path.dirname(file), live)), png);
  assert.equal(saved.assetRelocations!.filter(item => item.assetId === asset.id).length, 1);
});

test('保存已存在的工程时拒绝暂存边界以外的来源、同名文件冲突与超限内容', async context => {
  const { file, root, project, imported, asset, options } = await fixture(context);
  const saved = await saveProject(file, project);
  const primary = await fs.readFile(file), previous = Buffer.from('原有 previous'), recovery = Buffer.from('原有恢复副本');
  await fs.writeFile(file + '.previous', previous);
  await fs.writeFile(file + '.autosave', recovery);
  const destination = path.join(path.dirname(file), asset.path), outside = path.join(root, 'shared-imports-outside.png');
  await fs.writeFile(outside, png);
  const forged = structuredClone(imported);
  const forgedAsset = forged.assets.find(item => item.id === asset.id)!;
  forgedAsset.externalPath = outside;
  forgedAsset.externalFiles![asset.path] = outside;
  await assert.rejects(saveProject(file, forged, undefined, undefined, saved.diskRevision, undefined, options), /路径与导入位置不符/);
  await assert.rejects(fs.stat(destination), { code: 'ENOENT' });
  const oversize = { ...imported, scriptText: { format: 'vns-text-1' as const, content: '汉'.repeat(Math.ceil(MAX_PROJECT_BYTES / 3)) } };
  await assert.rejects(saveProject(file, oversize, undefined, undefined, saved.diskRevision, undefined, options), /32 MiB/);
  await assert.rejects(fs.stat(destination), { code: 'ENOENT' });
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await fs.writeFile(destination, '现有文件');
  await assert.rejects(saveProject(file, imported, undefined, undefined, saved.diskRevision, undefined, options), /不同的同名素材/);
  assert.equal(await fs.readFile(destination, 'utf8'), '现有文件');
  assert.deepEqual(await fs.readFile(file), primary);
  assert.deepEqual(await fs.readFile(file + '.previous'), previous);
  assert.deepEqual(await fs.readFile(file + '.autosave'), recovery);
});

test('发布前出现主文件冲突时，只撤回本次物化的文件', async context => {
  const { file, project, imported, asset, options } = await fixture(context);
  const saved = await saveProject(file, project);
  const destination = path.join(path.dirname(file), asset.path);
  const conflict = Buffer.from('外部保存'), retained = Buffer.from('已有恢复');
  await fs.writeFile(file + '.autosave', retained);
  let checkpoints = 0;
  await assert.rejects(saveProject(file, imported, undefined, async () => {
    if (++checkpoints !== 2) return;
    assert.deepEqual(await fs.readFile(destination), png);
    await fs.writeFile(file, conflict);
  }, saved.diskRevision, undefined, options), ProjectSaveConflictError);
  assert.deepEqual(await fs.readFile(file), conflict);
  assert.deepEqual(await fs.readFile(file + '.autosave'), retained);
  await assert.rejects(fs.stat(destination), { code: 'ENOENT' });
  assert.deepEqual(await fs.readFile(asset.externalPath!), png);
});

test('物化与草稿定位拒绝符号链接及目录联接', async context => {
  const { file, root, imported, asset, options } = await fixture(context);
  const actual = path.dirname(asset.externalPath!), moved = path.join(root, 'linked-source');
  await fs.rename(actual, moved);
  try { await fs.symlink(moved, actual, 'junction'); }
  catch (error) {
    if (!['ENOSYS', 'EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    context.skip('当前文件系统不能建立目录链接。');
    return;
  }
  await assert.rejects(saveProject(file, imported, undefined, undefined, null, undefined, options), /不能经过链接/);
  await assert.rejects(fs.stat(path.dirname(file)), { code: 'ENOENT' });
  await assert.rejects(locateResourceAsset(imported, 'parameterSet:parameters_story', { snapshotRoot: path.join(actual, 'resource-snapshots') }), /不能经过链接/);
  await assert.rejects(fs.stat(path.join(moved, 'resource-snapshots')), { code: 'ENOENT' });
});
