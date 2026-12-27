import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { createProject } from '../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../src/core/project-format';
import { createUiEventGraph } from '../src/core/ui-logic';
import { addUiAnimationTrack, createUiAnimationClip } from '../src/core/ui-animation-clips';
import { autosaveProject, loadProject, parseProject, PROJECT_FILENAME, saveProject, UnsupportedProjectFormatError } from '../src/desktop/project-store';
import { isPageAssetIndex, pageBlueprintDiskFormat, readPageAssetProject } from '../src/desktop/ui-page-asset-store';
import { MAX_PROJECT_BYTES } from '../src/desktop/project-disk-revision';
import { readPublishedProjectSource } from '../src/desktop/published-project-source';
import { isResourceAssetIndex, locateResourceAsset } from '../src/desktop/resource-asset-store';

const sha = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');
const read = async (file: string) => JSON.parse(await fs.readFile(file, 'utf8'));

async function fixture(context: TestContext) {
  const parent = await fs.realpath(process.env.VNS_TEST_TEMP_ROOT ?? os.tmpdir());
  const root = await fs.mkdtemp(path.join(parent, 'page-asset-store-'));
  context.after(async () => {
    assert.equal(await fs.realpath(root), path.join(parent, path.basename(root)));
    await fs.rm(root, { recursive: true, force: true });
  });
  const project = createProject('分文件保存');
  const pageId = 'inventory';
  project.ui.customPages.push({ id: pageId, name: '背包', modal: true, components: [
    { id: 'item_caption', name: '数量', objectId: 'item_owner', page: 'custom', kind: 'text', text: '本页专用文字', x: 0, y: 0, width: 1, height: 1 },
    { id: 'item_owner', objectRoot: true, kind: 'panel', page: 'custom', text: '', x: 0, y: 0, width: 1, height: 1 },
  ] });
  const graph = createUiEventGraph(project, pageId, '背包');
  const clip = createUiAnimationClip(project, pageId);
  addUiAnimationTrack(clip, project.ui.customPages[0].components[1], 'x');
  requireProjectFormat(project, pageAndBindingFormat(project));
  return { file: path.join(root, PROJECT_FILENAME), root, pageId, project, graph, clip };
}

test('一次保存把此页、图和动画放入同一文件，主索引不含正文；移动整部工程后能够无损打开', async context => {
  const { root, project, pageId, graph, clip } = await fixture(context);
  const dir = path.join(root, '旧位置'), file = path.join(dir, PROJECT_FILENAME);
  const saved = await saveProject(file, project);
  const index = await read(file), ref = index.pageBlueprints.pages.find((item: { id: string }) => item.id === pageId);
  assert.equal(index.schemaVersion, pageBlueprintDiskFormat);
  assert.ok(ref);
  const bytes = await fs.readFile(path.join(dir, ref.file)), document = JSON.parse(bytes.toString('utf8'));
  assert.equal(bytes.length, ref.bytes); assert.equal(sha(bytes), ref.sha256);
  assert.equal(document.kind, 'vns-ui-blueprint'); assert.equal(document.pageId, pageId);
  assert.equal(document.custom.components[0].text, '本页专用文字');
  assert.equal(document.blueprints[0].id, graph.id); assert.equal(document.animations[0].id, clip.id);
  assert.doesNotMatch(JSON.stringify(index), /本页专用文字/);
  assert.equal(index.blueprints.length, 0); assert.equal(index.ui.customPages.length, 0);
  assert.throws(() => parseProject(index), UnsupportedProjectFormatError);
  const moved = path.join(root, '新位置'); await fs.rename(dir, moved);
  assert.deepEqual((await loadProject(path.join(moved, PROJECT_FILENAME))).project, saved.project);
});

test('打开旧单文件不改盘；主动保存才分片，原单文件作为 previous；另存便携文件仍可独立读取', async context => {
  const { root, file, project } = await fixture(context);
  const legacy = JSON.stringify(project, null, 2); await fs.writeFile(file, legacy);
  const opened = await loadProject(file);
  assert.equal(await fs.readFile(file, 'utf8'), legacy);
  assert.deepEqual(await fs.readdir(root), [PROJECT_FILENAME]);
  const saved = await saveProject(file, opened.project, undefined, undefined, opened.diskRevision);
  assert.ok(isPageAssetIndex(await read(file))); assert.equal(await fs.readFile(file + '.previous', 'utf8'), legacy);
  const portable = path.join(root, '便携', PROJECT_FILENAME);
  await saveProject(portable, saved.project, root, undefined, null, undefined, { portable: true });
  const raw = await read(portable);
  assert.equal(isPageAssetIndex(raw), false); assert.deepEqual(parseProject(raw).project, saved.project);
  assert.equal((await fs.readdir(path.dirname(portable))).includes('界面蓝图'), false);
});

test('只有改过的页面生成新版本；上一版索引仍引用原页面，缺页可回到整批上一版', async context => {
  const { file, root, project, pageId } = await fixture(context);
  const original = await saveProject(file, project), previous = await read(file);
  const first = previous.pageBlueprints.pages as { id: string; file: string }[];
  const edit = structuredClone(original.project); edit.ui.customPages[0].components[0].text = '第二版';
  await saveProject(file, edit, undefined, undefined, original.diskRevision);
  const index = await read(file), pages = index.pageBlueprints.pages as typeof first;
  assert.equal(pages.length, first.length);
  assert.deepEqual(pages.filter(item => item.id !== pageId), first.filter(item => item.id !== pageId));
  const changed = pages.find(item => item.id === pageId)!;
  assert.notEqual(changed.file, first.find(item => item.id === pageId)!.file);
  assert.deepEqual(await read(file + '.previous'), previous);
  await fs.unlink(path.join(root, changed.file));
  const recovered = await loadProject(file);
  assert.equal(recovered.recovered, true); assert.deepEqual(recovered.project, original.project);
  assert.match(recovered.compatibilityNotice ?? '', /上一份/);
  assert.deepEqual(await read(file), index);
});

test('发布前遇到页面外部改写：不轮换主文件、previous 或 autosave，也不覆盖外部改写', async context => {
  const { file, root, project, pageId } = await fixture(context);
  const saved = await saveProject(file, project);
  const before = await fs.readFile(file), expected = (await read(file)).pageBlueprints.pages.find((item: {id: string}) => item.id === pageId);
  const pageFile = path.join(root, expected.file);
  await fs.writeFile(file + '.previous', 'old backup'); await fs.writeFile(file + '.autosave', 'recovery');
  let step = 0;
  const guard = async () => { if (++step === 2) await fs.writeFile(pageFile, '外部内容'); };
  await assert.rejects(saveProject(file, { ...saved.project, name: '新名字' }, undefined, guard, saved.diskRevision), /保存期间被外部修改/);
  assert.deepEqual(await fs.readFile(file), before); assert.equal(await fs.readFile(pageFile, 'utf8'), '外部内容');
  assert.equal(await fs.readFile(file + '.previous', 'utf8'), 'old backup'); assert.equal(await fs.readFile(file + '.autosave', 'utf8'), 'recovery');
  await assert.rejects(saveProject(file, saved.project, undefined, undefined, saved.diskRevision), /界面蓝图/);
});

test('索引拒绝任意路径、重复页面和未来容器协议；没有完整备份时绝不当成空页面打开', async context => {
  const { file, project } = await fixture(context);
  await saveProject(file, project);
  const index = await read(file), bad = structuredClone(index);
  bad.pageBlueprints.pages[0].file = '../outside.vnsui.json';
  await assert.rejects(readPageAssetProject(file, bad), /稳定标识/);
  const repeated = structuredClone(index); repeated.pageBlueprints.pages.push(repeated.pageBlueprints.pages[0]);
  await assert.rejects(readPageAssetProject(file, repeated), /重复/);
  await fs.copyFile(file, file + '.previous');
  await fs.writeFile(file, JSON.stringify({ ...index, pageBlueprintStorageVersion: 99 }));
  await assert.rejects(loadProject(file), UnsupportedProjectFormatError);
  await fs.unlink(file + '.previous'); await fs.writeFile(file, JSON.stringify(index));
  await fs.unlink(path.join(path.dirname(file), index.pageBlueprints.pages[0].file));
  await assert.rejects(loadProject(file), /无法核对界面蓝图/);
});

test('缺页时不混用另一作品的恢复稿或旧备份，同作品的完整恢复稿则可独立打开', async context => {
  const { file, project, root, pageId } = await fixture(context);
  const saved = await saveProject(file, project);
  const entry = (await read(file)).pageBlueprints.pages.find((item: { id: string }) => item.id === pageId);
  await fs.unlink(path.join(root, entry.file));
  const other = createProject('同位置的另一部作品');
  await fs.writeFile(file + '.previous', JSON.stringify(other));
  await autosaveProject(file, other);
  await assert.rejects(loadProject(file), /无法核对界面蓝图/);
  await assert.rejects(loadProject(file, other.id), /无法核对界面蓝图/);
  const own = { ...saved.project, name: '本作品最新恢复内容' };
  await autosaveProject(file, own);
  const recovered = await loadProject(file);
  assert.equal(recovered.recovered, true); assert.deepEqual(recovered.project, own);
  assert.equal((await read(file)).name, saved.project.name);
});

test('原生界面作品也有内置页面和参数集的磁盘位置，保留原内容版本', async context => {
  const { file, root } = await fixture(context);
  const saved = await saveProject(file, createProject('原生布局'));
  const index = await read(file);
  assert.equal(isResourceAssetIndex(index), true);
  assert.equal(index.pageBlueprints.contentVersion, saved.project.schemaVersion);
  const snapshotRoot = path.join(root, 'snapshots');
  const location = await locateResourceAsset(saved.project, 'parameterSet:parameters_story', { projectFile: file, snapshotRoot });
  assert.equal(location.temporary, false);
  assert.match(location.file, /故事状态/);
  assert.ok(!(await fs.readdir(root)).includes('界面蓝图'));
  assert.deepEqual((await loadProject(file)).project, saved.project);
});

test('分片与主索引合计的读取上限按原始字节计算，便携来源与 previous 同样遵守', async context => {
  const { file, project } = await fixture(context);
  await saveProject(file, project);
  const index = await fs.readFile(file);
  const raw = JSON.parse(index.toString('utf8'));
  const bodyBytes = [...raw.pageBlueprints.pages, ...raw.resourceAssets.entries].reduce((total: number, entry: { bytes: number }) => total + entry.bytes, 0);
  const padded = Buffer.concat([index, Buffer.alloc(MAX_PROJECT_BYTES + 1 - bodyBytes - index.length, 32)]);
  await fs.writeFile(file, padded);
  await assert.rejects(readPublishedProjectSource(file), /32 MiB/);
  await assert.rejects(loadProject(file), /32 MiB/);
  await fs.rename(file, file + '.previous');
  await assert.rejects(loadProject(file), /项目文件不存在/);
  assert.equal((await fs.stat(file + '.previous')).size, padded.length);
});
