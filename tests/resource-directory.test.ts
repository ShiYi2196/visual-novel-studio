import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { createProject } from '../src/core/model';
import { createContentFolder, moveContentSelection } from '../src/core/content-browser';
import { resourceDocumentLocations, resourceFolderPaths } from '../src/core/resource-directory';
import { AssetDiscovery } from '../src/desktop/asset-discovery';
import { locateResourceAsset } from '../src/desktop/resource-asset-store';
import { loadProject, saveProject } from '../src/desktop/project-store';
import { prepareResourceDirectory } from '../src/desktop/resource-directory-publish';
import { assetDocumentDigest } from '../src/desktop/project-asset-files';

async function fixture(context: TestContext) {
  const parent = await fs.realpath(process.env.VNS_TEST_TEMP_ROOT ?? os.tmpdir());
  const root = await fs.mkdtemp(path.join(parent, 'vns-directory-'));
  context.after(async () => {
    assert.equal(await fs.realpath(root), path.join(parent, path.basename(root)));
    assert.equal((await fs.lstat(root)).isSymbolicLink(), false);
    await fs.rm(root, { recursive: true, force: true });
  });
  const file = path.join(root, 'project.vns.json'), project = createProject('统一目录');
  const folder = createContentFolder(project, '同一文件夹')!;
  project.assets.push({ id: 'cover', name: '封面', kind: 'image', path: 'input.svg', category: 'ui' });
  project.ui.customPages.push({ id: 'inventory', name: '背包', modal: true, components: [] });
  project.parameterSets = [{ id: 'inventory', name: '背包参数', kind: 'story' }];
  moveContentSelection(project, ['asset:cover', 'ui-page:inventory', 'parameterSet:inventory'], folder);
  await fs.writeFile(path.join(root, 'input.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><path fill="red" d="M0 0h8v8H0z"/></svg>');
  return { root, file, project, folder, snapshotRoot: path.join(root, 'snapshots') };
}

test('同文件夹的素材和资源正文使用相同目录，移动、改名、再次保存和旧备份保持身份', async context => {
  const { root, file, project, folder, snapshotRoot } = await fixture(context);
  const first = await saveProject(file, project);
  const location = await locateResourceAsset(first.project, 'ui-page:inventory', { projectFile: file, snapshotRoot });
  assert.equal(location.file, path.join(root, 'assets', '同一文件夹', '背包.vnsui.json'));
  assert.equal(path.dirname(path.join(root, first.project.assets[0].path)), path.dirname(location.file));
  assert.deepEqual((await fs.readdir(path.dirname(location.file))).sort(), ['封面.svg', '背包.vnsui.json', '背包参数.vnsres.json'].sort());
  const changed = structuredClone(first.project);
  changed.contentBrowser!.folders.find(item => item.id === folder)!.name = '整理完成';
  changed.ui.customPages[0].name = '物品栏';
  const staged = await locateResourceAsset(changed, 'ui-page:inventory', { projectFile: file, snapshotRoot });
  assert.equal(staged.temporary, false);
  assert.equal(staged.file, location.file);
  assert.equal(staged.modified, true);
  assert.equal(staged.pendingFile, path.join(root, 'assets', '整理完成', '物品栏.vnsui.json'));
  await assert.rejects(fs.stat(snapshotRoot), { code: 'ENOENT' });
  const next = await saveProject(file, changed, undefined, undefined, first.diskRevision);
  assert.equal((await locateResourceAsset(next.project, 'folder:' + folder, { projectFile: file, snapshotRoot })).file, path.join(root, 'assets', '整理完成'));
  await assert.rejects(fs.stat(location.file), { code: 'ENOENT' });
  assert.equal((await loadProject(file + '.previous')).project.ui.customPages[0].name, '背包');
  const undone = await saveProject(file, first.project, undefined, undefined, next.diskRevision);
  assert.equal((await locateResourceAsset(undone.project, 'ui-page:inventory', { projectFile: file, snapshotRoot })).file, location.file);
  assert.deepEqual((await loadProject(file)).project, JSON.parse(JSON.stringify(undone.project)));
});

test('外部修改在发布前拦截且不覆盖文件、主索引、previous和autosave', async context => {
  const { file, project, snapshotRoot } = await fixture(context);
  const saved = await saveProject(file, project);
  const location = await locateResourceAsset(saved.project, 'ui-page:inventory', { projectFile: file, snapshotRoot });
  const initial = await fs.readFile(file);
  await fs.writeFile(location.file, '外部编辑内容');
  await fs.writeFile(file + '.previous', '保留备份');
  await fs.writeFile(file + '.autosave', '保留恢复');
  await assert.rejects(saveProject(file, saved.project, undefined, undefined, saved.diskRevision), /外部修改|同名文件/);
  assert.deepEqual(await fs.readFile(file), initial);
  assert.equal(await fs.readFile(location.file, 'utf8'), '外部编辑内容');
  assert.equal(await fs.readFile(file + '.previous', 'utf8'), '保留备份');
  assert.equal(await fs.readFile(file + '.autosave', 'utf8'), '保留恢复');
});

test('同名、大小写和非法字符冲突得到稳定可读名称，不生成哈希目录', () => {
  const folders = [{ id: 'first', name: 'UI:设置' }, { id: 'second', name: 'UI_设置' }];
  const paths = resourceFolderPaths(folders);
  assert.equal(paths.get('first'), 'UI_设置'); assert.equal(paths.get('second'), 'UI_设置 (2)');
  const items = [{ key: 'a', name: '背包', folderId: 'first', suffix: '.vnsui.json' }, { key: 'b', name: '背包', folderId: 'first', suffix: '.vnsui.json' }];
  const locations = resourceDocumentLocations('assets', folders, items);
  assert.equal(locations.get('a'), 'assets/UI_设置/背包.vnsui.json');
  assert.equal(locations.get('b'), 'assets/UI_设置/背包 (2).vnsui.json');
  assert.deepEqual(resourceDocumentLocations('assets', [...folders].reverse(), [...items].reverse()), locations);
  assert.throws(() => resourceDocumentLocations('../assets', folders, items));
});

test('目录同步中断可重新发布，未登记同名文件不能被覆盖', async context => {
  const { root } = await fixture(context);
  const bytes = Buffer.from('{"test":1}\n');
  const files = [{ label: '测试', bytes, entry: { file: '.studio/test.json', location: 'assets/一个文件.vnsres.json', sha256: assetDocumentDigest(bytes), bytes: bytes.length } }];
  const prepared = await prepareResourceDirectory(root, 'test', 'manifest', files);
  await fs.mkdir(path.join(root, 'assets'), { recursive: true });
  await fs.writeFile(path.join(root, files[0].entry.location), '后来出现的文件');
  await assert.rejects(prepared.publish(), /外部修改/);
  assert.equal(await fs.readFile(path.join(root, files[0].entry.location), 'utf8'), '后来出现的文件');
});

test('自动发现遵循真实子目录，不再强行加未分类或用途类别', async context => {
  const { root, project } = await fixture(context);
  await fs.mkdir(path.join(root, 'assets', '自定义', '配图'), { recursive: true });
  await fs.writeFile(path.join(root, 'assets', '自定义', '配图', '新图.webp'), Buffer.from('fixture'));
  const discovered = await new AssetDiscovery().scan(root, project);
  assert.ok(discovered);
  const asset = discovered.assets.find(item => item.name === '新图')!;
  const folder = discovered.contentBrowser!.folders.find(item => item.id === discovered.contentBrowser!.assignments['asset:' + asset.id])!;
  assert.equal(folder.name, '配图');
  assert.equal(discovered.contentBrowser!.folders.find(item => item.id === folder.parentId)?.name, '自定义');
});

test('重命名分类目录后不在根目录重建旧分类名', async context => {
  const { root, file, project } = await fixture(context);
  project.contentBrowser!.folders.push({ id: 'custom_scene', name: '我的背景', category: 'scene' });
  await saveProject(file, project);
  assert.ok((await fs.stat(path.join(root, 'assets', '我的背景'))).isDirectory());
  await assert.rejects(fs.stat(path.join(root, 'assets', '场景')), { code: 'ENOENT' });
});
