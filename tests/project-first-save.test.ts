import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { storageMetadata, storageTreeHashes } from '../scripts/lib/extension-storage-fixture';
import { readSavedProjectSource } from '../scripts/lib/saved-project-data';
import { createProject } from '../src/core/model';
import { ExtensionLibrary } from '../src/desktop/extension-library';
import { prepareExtensionDraft } from '../src/desktop/extension-prepare';
import { saveNewProject } from '../src/desktop/project-first-save';
import { autosaveProject, loadProject, parseProject, saveProject } from '../src/desktop/project-store';
import { pageBlueprintDiskFormat } from '../src/desktop/ui-page-asset-store';
import { resolveSharedExtensionMedia } from '../src/desktop/shared-extension-media';
import { control, objectControls } from './helpers/extension-packages';
import { createStorageFixture } from './helpers/extension-storage';

async function setup(context: TestContext) {
  const parent = path.resolve(process.env.VNS_TEST_TEMP_ROOT ?? 'artifacts/package-workflow-2026-11-27', 'first-save-unit');
  await fs.mkdir(parent, { recursive: true });
  const directory = await fs.mkdtemp(path.join(parent, 'run-'));
  let release: (() => void) | undefined;
  context.after(async () => {
    release?.();
    assert.equal(await fs.realpath(directory), path.join(await fs.realpath(parent), path.basename(directory)));
    await fs.rm(directory, { recursive: true, force: true });
  });
  const fixture = await createStorageFixture(directory);
  const library = new ExtensionLibrary(path.join(directory, 'cache'), path.join(directory, 'empty-bundled'));
  const manifest = await library.add(path.join(fixture.folder, 'extension.vns.json'));
  release = await library.enableSharedMedia();
  const project = (await prepareExtensionDraft(createProject('尚未保存的作品'), { kind: 'install', packageId: storageMetadata.id }, library, manifest)).project;
  const target = path.join(directory, 'new-work', 'project.vns.json');
  const recovery = path.join(directory, 'profile', 'draft.vns.json');
  await autosaveProject(recovery, project);
  return { directory, project, target, recovery, disconnect: () => release?.() };
}

test('新作首次保存校验共享扩展素材，保存后可重开且不复制包库', async context => {
  const { project, target } = await setup(context);
  const marker = '首次保存的页面正文不能留在主文件内';
  project.ui.customPages.push({ id: 'first_page', name: '旅行手记', modal: false,
    components: objectControls(control('first_text', 'custom', 'text', { text: marker, y: .2, width: .3, height: .1 })) });
  const snapshot = structuredClone(project);
  const saved = await saveNewProject(target, project);
  assert.equal(saved.path, target);
  assert.equal(saved.recovered, false);
  assert.equal(saved.project.schemaVersion, 13);
  assert.deepEqual(project, snapshot);
  const published = await readSavedProjectSource(target), index = JSON.parse(published.bytes.toString('utf8'));
  assert.equal(index.schemaVersion, pageBlueprintDiskFormat);
  assert.equal(index.pageBlueprints.contentVersion, saved.project.schemaVersion);
  assert.equal(published.externalPages, true);
  assert.equal(published.bytes.includes(Buffer.from(marker)), false);
  assert.deepEqual(parseProject(published.value).project, saved.project);
  assert.deepEqual((await loadProject(target)).project.extensions, project.extensions);
  for (const asset of project.assets) await assert.rejects(fs.stat(path.join(path.dirname(target), asset.path)), { code: 'ENOENT' });
});

test('首次保存遇到包库失联不创建目标工程，自动恢复及内存草稿保留', async context => {
  const { project, target, recovery, disconnect } = await setup(context);
  const before = structuredClone(project), recoveryBefore = await fs.readFile(`${recovery}.autosave`);
  disconnect();
  await assert.rejects(saveNewProject(target, project), /扩展素材缺失、已改变或不可读取/);
  await assert.rejects(fs.stat(path.dirname(target)), { code: 'ENOENT' });
  assert.deepEqual(await fs.readFile(`${recovery}.autosave`), recoveryBefore);
  assert.deepEqual(project, before);
});

test('首次保存的目标目录有损坏同名媒体时，不覆盖工程、备份或恢复草稿', async context => {
  const { project, target, recovery } = await setup(context);
  const relative = project.assets[0].path;
  const collision = path.join(path.dirname(target), relative);
  await fs.mkdir(path.dirname(collision), { recursive: true });
  await fs.writeFile(collision, '与扩展不同的文件');
  await fs.writeFile(target, '原有目标工程');
  await fs.writeFile(`${target}.previous`, '原有备份');
  await fs.writeFile(`${target}.autosave`, '原有恢复内容');
  const before = await storageTreeHashes(path.dirname(target));
  const recoveryBefore = await fs.readFile(`${recovery}.autosave`);
  await assert.rejects(saveNewProject(target, project), /扩展素材缺失、已改变或不可读取/);
  assert.deepEqual(await storageTreeHashes(path.dirname(target)), before);
  assert.deepEqual(await fs.readFile(`${recovery}.autosave`), recoveryBefore);
});

test('首次保存可使用已核验的目标目录媒体，包库离线也能保存', async context => {
  const { project, target, disconnect } = await setup(context);
  for (const asset of project.assets) {
    const shared = resolveSharedExtensionMedia(asset.path);
    assert.ok(shared);
    const destination = path.join(path.dirname(target), asset.path);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.copyFile(shared, destination);
  }
  disconnect();
  const saved = await saveNewProject(target, project);
  assert.equal(saved.path, target);
  assert.equal((await loadProject(target)).project.id, project.id);
});

test('当前素材已替换时，首次保存仍校验扩展更新基准所需媒体', async context => {
  const { project, target, recovery, disconnect } = await setup(context);
  project.assets[0].path = 'assets/replacement.png';
  const recoveryBefore = await fs.readFile(`${recovery}.autosave`);
  disconnect();
  await assert.rejects(saveNewProject(target, project), /扩展素材缺失、已改变或不可读取/);
  await assert.rejects(fs.stat(path.dirname(target)), { code: 'ENOENT' });
  assert.deepEqual(await fs.readFile(`${recovery}.autosave`), recoveryBefore);
});

test('已成功添加的共享素材后来损坏时，首次保存失败且恢复草稿不变', async context => {
  const { project, target, recovery } = await setup(context);
  const shared = resolveSharedExtensionMedia(project.assets[0].path);
  assert.ok(shared);
  const recoveryBefore = await fs.readFile(`${recovery}.autosave`);
  await fs.writeFile(shared, '已改变的包库文件');
  await assert.rejects(saveNewProject(target, project), /扩展素材缺失、已改变或不可读取/);
  await assert.rejects(fs.stat(path.dirname(target)), { code: 'ENOENT' });
  assert.deepEqual(await fs.readFile(`${recovery}.autosave`), recoveryBefore);
});

test('保存末次校验失败保留旧工程、旧备份和恢复文件，暂存备份会清理', async context => {
  const { project, target } = await setup(context);
  await saveNewProject(target, project);
  await fs.writeFile(`${target}.previous`, '更早的工程备份');
  await autosaveProject(target, { ...project, name: '未保存修改' });
  const before = await storageTreeHashes(path.dirname(target));
  let checks = 0;
  await assert.rejects(saveProject(target, { ...project, name: '准备保存的修改' }, path.dirname(target), async () => {
    checks++;
    if (checks === 2) throw new Error('末次校验时共享盘已离线');
  }), /末次校验时共享盘已离线/);
  assert.equal(checks, 2);
  assert.deepEqual(await storageTreeHashes(path.dirname(target)), before);
  assert.equal((await loadProject(target)).project.name, '未保存修改');
});
