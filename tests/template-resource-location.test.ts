import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { templateResourceLocationFixture } from '../scripts/lib/template-resource-location-fixture';
import { splitResourceAssetDocuments } from '../src/core/resource-asset-document';
import { locateResourceAsset, prepareResourceAssetProject, resourceAssetStorageVersion } from '../src/desktop/resource-asset-store';
import { loadProject, saveProject, serializeProjectForSave } from '../src/desktop/project-store';
import { TemplateLibrary } from '../src/desktop/template-library';
import { readPublishedProjectSource } from '../src/desktop/published-project-source';

async function fixture(context: TestContext) {
  const parent = await fs.realpath(process.env.VNS_TEST_TEMP_ROOT ?? os.tmpdir());
  const root = await fs.mkdtemp(path.join(parent, 'vns-template-location-'));
  context.after(async () => {
    assert.equal(await fs.realpath(root), path.join(parent, path.basename(root)));
    assert.equal((await fs.lstat(root)).isSymbolicLink(), false);
    await fs.rm(root, { recursive: true, force: true });
  });
  const source = templateResourceLocationFixture();
  const library = new TemplateLibrary(path.join(root, 'templates'), path.join(root, 'bundle'));
  const file = path.join(library.root, 'aihong@current', 'project.vns.json');
  const saved = await saveProject(file, source.project, undefined, undefined, null, undefined, { portable: true });
  const snapshotRoot = path.join(root, 'snapshots');
  return { ...source, root, file, library, saved, snapshotRoot };
}

test('从真实模板入口打开便携工程：所有资源展开到对应目录，不提交草稿或改写备份', async context => {
  const { file, library, folder, keys, snapshotRoot } = await fixture(context);
  const opened = await library.open('aihong');
  const main = await fs.readFile(file);
  await fs.writeFile(file + '.previous', '旧备份不可改');
  await fs.writeFile(file + '.autosave', '恢复稿不可改');
  const live = structuredClone(opened.project);
  live.ui.customPages[0].components.find(item => item.id === 'confirm_label')!.text = '尚未保存的确认文字';
  live.characters[0].name = '未保存角色名';
  live.variables[0].initial = 99;
  const reports = [];
  for (const key of [...keys, 'folder:' + folder]) {
    const result = await locateResourceAsset(live, key, { projectFile: file, snapshotRoot });
    assert.equal(result.temporary, false, key);
    assert.equal(result.derived, true, key);
    assert.ok(result.file.startsWith(path.join(path.dirname(file), 'assets', '界面与逻辑')), key);
    assert.ok(!result.file.includes('resource-snapshots'));
    assert.equal((await fs.stat(result.file)).isDirectory(), key.startsWith('folder:'));
    if (!result.directory) reports.push(JSON.parse(await fs.readFile(result.file, 'utf8')));
  }
  assert.deepEqual(new Set(reports.map(document => document.type ?? 'uiPage')), new Set(['uiPage', 'parameterSet', 'character', 'blueprint', 'component', 'timeline', 'prefab', 'animationPreset', 'editorPage', 'gameRuntime']));
  assert.equal(reports.find(document => document.pageId === 'confirmation_fixture').custom.components.find((item: { id: string }) => item.id === 'confirm_label').text, '磁盘中的确认文字');
  assert.equal(reports.find(document => document.type === 'character').data.name, '主角');
  assert.equal(reports.find(document => document.type === 'parameterSet').data.variables[0].initial, 7);
  assert.deepEqual(await fs.readFile(file), main);
  assert.equal(await fs.readFile(file + '.previous', 'utf8'), '旧备份不可改');
  assert.equal(await fs.readFile(file + '.autosave', 'utf8'), '恢复稿不可改');
  await assert.rejects(fs.stat(snapshotRoot), { code: 'ENOENT' });
});

test('展开目录可重复定位，正式保存直接接续同一路径并保留旧便携备份', async context => {
  const { file, library, snapshotRoot } = await fixture(context);
  const opened = await library.open('aihong'), main = await fs.readFile(file);
  const original = await locateResourceAsset(opened.project, 'ui-page:confirmation_fixture', { projectFile: file, snapshotRoot });
  const stat = await fs.stat(original.file);
  assert.deepEqual(await locateResourceAsset(opened.project, 'ui-page:confirmation_fixture', { projectFile: file, snapshotRoot }), original);
  assert.equal((await fs.stat(original.file)).mtimeMs, stat.mtimeMs);
  opened.project.ui.customPages[0].name = '确认内容';
  opened.project.ui.customPages[0].components.find(item => item.id === 'confirm_label')!.text = '正式保存正文';
  const edited = await locateResourceAsset(opened.project, 'ui-page:confirmation_fixture', { projectFile: file, snapshotRoot });
  assert.equal(edited.file, original.file);
  assert.equal(edited.modified, true);
  assert.equal(path.basename(edited.pendingFile!), '确认内容.vnsui.json');
  const saved = await saveProject(file, opened.project, undefined, undefined, opened.diskRevision);
  assert.deepEqual(await fs.readFile(file + '.previous'), main);
  assert.equal(JSON.parse(await fs.readFile(file, 'utf8')).pageBlueprintStorageVersion, resourceAssetStorageVersion);
  const after = await locateResourceAsset(saved.project, 'ui-page:confirmation_fixture', { projectFile: file, snapshotRoot });
  assert.equal(after.file, edited.pendingFile);
  assert.equal(after.derived, undefined);
  assert.equal(after.modified, undefined);
  assert.equal(JSON.parse(await fs.readFile(after.file, 'utf8')).custom.components.find((item: { id: string }) => item.id === 'confirm_label').text, '正式保存正文');
  await assert.rejects(fs.stat(original.file), { code: 'ENOENT' });
  assert.deepEqual((await readPublishedProjectSource(file + '.previous')).value, JSON.parse(main.toString('utf8')));
  assert.deepEqual((await library.open('aihong')).project, saved.project);
});

test('未保存新资源和没有磁盘工程仍用暂存，不把同键的其他工程当作来源', async context => {
  const { file, saved, snapshotRoot } = await fixture(context);
  saved.project.characters.push({ id: 'new_character', name: '新角色', color: '#ffffff', expressions: [] });
  const original = await fs.readFile(file);
  const pending = await locateResourceAsset(saved.project, 'character:new_character', { projectFile: file, snapshotRoot });
  assert.equal(pending.temporary, true);
  assert.ok(pending.pendingFile?.startsWith(path.dirname(file) + path.sep));
  await assert.rejects(fs.stat(pending.pendingFile!), { code: 'ENOENT' });
  const unsaved = await locateResourceAsset(saved.project, 'character:lead', { snapshotRoot });
  assert.equal(unsaved.temporary, true);
  assert.equal(unsaved.pendingFile, undefined);
  saved.project.id = 'another_project';
  const different = await locateResourceAsset(saved.project, 'character:lead', { projectFile: file, snapshotRoot });
  assert.equal(different.temporary, true);
  assert.equal(different.pendingFile, undefined);
  assert.deepEqual(await fs.readFile(file), original);
});

test('展开不覆盖原目录同名文件，展开后外部修改也不回退到临时副本掩盖冲突', async context => {
  const { file, saved, snapshotRoot } = await fixture(context);
  const original = await fs.readFile(file);
  const item = prepareResourceAssetProject(saved.project).files.find(item => 'key' in item.entry && item.entry.key === 'character:lead')!;
  const target = path.join(path.dirname(file), item.entry.location!);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, '外部同名文件');
  await assert.rejects(locateResourceAsset(saved.project, 'character:lead', { projectFile: file, snapshotRoot }), /外部修改|同名/);
  assert.equal(await fs.readFile(target, 'utf8'), '外部同名文件');
  assert.deepEqual(await fs.readFile(file), original);
  await fs.unlink(target);
  const expanded = await locateResourceAsset(saved.project, 'character:lead', { projectFile: file, snapshotRoot });
  await fs.writeFile(expanded.file, '展开后外部修改');
  saved.project.characters[0].name = '未保存改名';
  await assert.rejects(locateResourceAsset(saved.project, 'character:lead', { projectFile: file, snapshotRoot }), /无法核对/);
  await assert.rejects(saveProject(file, saved.project, undefined, undefined, saved.diskRevision), /外部修改|同名/);
  assert.equal(await fs.readFile(expanded.file, 'utf8'), '展开后外部修改');
  assert.deepEqual(await fs.readFile(file), original);
  await assert.rejects(fs.stat(snapshotRoot), { code: 'ENOENT' });
});

test('定位取消和读取期间外部替换主文件不得发布资源', async context => {
  const { file, saved, snapshotRoot } = await fixture(context);
  const original = await fs.readFile(file);
  await assert.rejects(locateResourceAsset(saved.project, 'character:lead', { projectFile: file, snapshotRoot, guard() { throw new Error('作品已切换'); } }), /作品已切换/);
  assert.deepEqual(await fs.readFile(file), original);
  let calls = 0;
  const changed = serializeProjectForSave({ ...saved.project, version: '9.9.9' });
  await assert.rejects(locateResourceAsset(saved.project, 'character:lead', { projectFile: file, snapshotRoot, async guard() {
    if (++calls === 2) await fs.writeFile(file, changed);
  } }), /已保存工程发生变化/);
  assert.equal(await fs.readFile(file, 'utf8'), changed);
  await assert.rejects(fs.stat(path.join(path.dirname(file), '.studio')), { code: 'ENOENT' });
  await assert.rejects(fs.stat(snapshotRoot), { code: 'ENOENT' });
});

test('新模板和模板副本默认都有资源文件，显式便携导出仍保持单文件', async context => {
  const { root, library, saved } = await fixture(context);
  const copy = await library.create('模板副本', 'aihong');
  const index = JSON.parse(await fs.readFile(copy.path!, 'utf8'));
  assert.equal(index.pageBlueprintStorageVersion, resourceAssetStorageVersion);
  for (const { document } of splitResourceAssetDocuments(copy.project).entries.values()) {
    const location = await locateResourceAsset(copy.project, document.key, { projectFile: copy.path!, snapshotRoot: path.join(root, 'unneeded') });
    assert.equal(location.temporary, false, document.key);
    assert.equal(location.derived, undefined, document.key);
  }
  const portable = path.join(root, 'export', 'project.vns.json');
  await saveProject(portable, saved.project, undefined, undefined, null, undefined, { portable: true });
  assert.equal(JSON.parse(await fs.readFile(portable, 'utf8')).pageBlueprintStorageVersion, undefined);
  assert.deepEqual((await loadProject(portable)).project, JSON.parse(serializeProjectForSave(saved.project)));
  await assert.rejects(fs.stat(path.join(path.dirname(portable), '.studio')), { code: 'ENOENT' });
});
