import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { createBlueprintGraph } from '../src/core/blueprint';
import { createProject, type UiComponent } from '../src/core/model';
import { gameParametersId, storyParametersId } from '../src/core/parameter-sets';
import { graphResourceKey } from '../src/core/project-resources';
import { joinResourceAssetDocuments, parseResourceAssetDocument, projectResourceDocument, splitResourceAssetDocuments } from '../src/core/resource-asset-document';
import { createUiEventGraph } from '../src/core/ui-logic';
import { newUiAnimationPresetDraft, saveUiAnimationPresetDraft } from '../src/core/ui-animation-preset-authoring';
import { createUiPrefab } from '../src/core/ui-prefab';
import { addUiAnimationTrack, createUiAnimationClip } from '../src/core/ui-animation-clips';
import { indexedResourceAssetFiles, locateResourceAsset, prepareResourceAssetProject, resourceAssetStorageVersion } from '../src/desktop/resource-asset-store';
import { loadProject, parseProject, PROJECT_FILENAME, saveProject, serializeProjectForSave, UnsupportedProjectFormatError } from '../src/desktop/project-store';
import { ensureAssetAssignments } from '../src/core/asset-library';
import { preparePageAssetProject, stagePageAssetFiles } from '../src/desktop/ui-page-asset-store';
import { readPublishedProjectSource } from '../src/desktop/published-project-source';
import { stageProjectAssetFiles } from '../src/desktop/project-asset-files';

const digest = (value: Buffer) => createHash('sha256').update(value).digest('hex');
const readJson = async (file: string) => JSON.parse(await fs.readFile(file, 'utf8'));

function sourceProject() {
  const project = createProject('资源索引');
  project.resourceSettings!.syncFolders = false;
  const title: UiComponent = { id: 'label_owner', objectRoot: true, kind: 'panel', page: 'custom', name: '库存标题', text: '', x: 0, y: 0, width: .3, height: .1 };
  const label: UiComponent = { id: 'label', objectId: title.id, kind: 'text', page: 'custom', text: '库存正文', x: 0, y: 0, width: 1, height: 1 };
  project.ui.customPages.push({ id: 'inventory', name: '背包页', modal: true, components: [label, title] });
  const pageGraph = createUiEventGraph(project, 'inventory', '页内事件');
  const clip = createUiAnimationClip(project, 'inventory');
  addUiAnimationTrack(clip, label, 'opacity');
  const animation = saveUiAnimationPresetDraft(project, newUiAnimationPresetDraft(project));
  const prefab = createUiPrefab(project, 'inventory', [title.id], '标题预制体');
  const blueprint = createBlueprintGraph('function', '作者蓝图'), component = createBlueprintGraph('function', '组件定义');
  component.componentDefinition = { version: 2 };
  const timeline = { ...createBlueprintGraph('effect', '演出时间轴'), timelineComponent: true };
  project.blueprints.push(blueprint, component);
  project.timelinePresets = [timeline];
  project.characters.push({ id: 'lead', name: '主角:秋', color: '#aabbcc', expressions: [] });
  project.parameterSets = [{ id: 'inventory_set', name: '库存参数', kind: 'story' }, { id: gameParametersId, name: '玩家选项', kind: 'settings' }];
  project.variables.push(
    { id: 'implicit_member', name: '旧故事状态', type: 'boolean', initial: false, persistent: false },
    { id: 'stock', name: '库存', type: 'number', initial: 7, persistent: false, parameterSetId: 'inventory_set' },
    { id: 'audio_volume', name: '音乐量', type: 'number', initial: .5, persistent: true, parameterSetId: gameParametersId },
    { id: 'explicit_member', name: '新故事状态', type: 'string', initial: '阶段一', persistent: false, parameterSetId: storyParametersId },
    { id: 'absent_set_member', name: '历史遗留成员', type: 'number', initial: 2, persistent: false, parameterSetId: 'absent_set' },
  );
  project.contentBrowser = { folders: [{ id: 'group', name: '作者资源' }, { id: 'subgroup', name: '组件归档', parentId: 'group' }], assignments: { [graphResourceKey(component)]: 'subgroup' }, favorites: [graphResourceKey(component)] };
  return { project, pageGraph, clip, animation, prefab, blueprint, component, timeline };
}

async function fixture(context: TestContext) {
  const parent = await fs.realpath(process.env.VNS_TEST_TEMP_ROOT ?? os.tmpdir());
  const root = await fs.mkdtemp(path.join(parent, 'vns-resource-asset-'));
  const owned = await fs.lstat(root);
  context.after(async () => {
    const latest = await fs.lstat(root);
    assert.equal(await fs.realpath(root), path.join(parent, path.basename(root)));
    assert.equal(latest.isSymbolicLink(), false);
    assert.deepEqual([latest.dev, latest.ino], [owned.dev, owned.ino]);
    await fs.rm(root, { recursive: true, force: true });
  });
  return { root, file: path.join(root, 'work', PROJECT_FILENAME), snapshotRoot: path.join(root, 'snapshots') };
}

test('资源文档统一标识并且按原样还原参数、页面私有图、各类资源及文件夹顺序', () => {
  const { project, pageGraph, clip, animation, prefab, blueprint, component, timeline } = sourceProject();
  const { project: main, entries, order, pageOrder } = splitResourceAssetDocuments(project);
  const document = (key: string) => entries.get(key)?.document;
  assert.equal(document(graphResourceKey(blueprint))?.type, 'blueprint');
  assert.equal(document(graphResourceKey(component))?.type, 'component');
  assert.equal(document(graphResourceKey(timeline))?.type, 'timeline');
  assert.equal(document(`animationPreset:${animation.id}`)?.type, 'animationPreset');
  assert.equal(document(`prefab:${prefab.id}`)?.type, 'prefab');
  assert.equal(document('character:lead')?.type, 'character');
  assert.equal(document('folder:group')?.type, 'folder');
  assert.deepEqual([main.blueprints, main.timelinePresets, main.characters, main.parameterSets, main.variables, main.ui.customPages, main.ui.prefabs, main.ui.animationPresets, main.contentBrowser?.folders], Array.from({ length: 9 }, () => []));
  const page = document('ui-page:inventory');
  assert.equal(page?.type, 'uiPage');
  if (page?.type !== 'uiPage') throw new Error('缺少界面文档。');
  assert.equal(page.data.blueprints?.[0].id, pageGraph.id);
  assert.equal(page.data.animations?.[0].id, clip.id);
  assert.equal(projectResourceDocument(project, graphResourceKey(pageGraph))?.document.type, 'blueprint');
  const group = document(`parameterSet:${storyParametersId}`);
  assert.equal(group?.type, 'parameterSet');
  if (group?.type !== 'parameterSet') throw new Error('缺少内置参数集文档。');
  assert.equal(group.data.stored, false);
  assert.deepEqual(group.data.variables.map(member => [member.id, member.parameterSetId]), [['implicit_member', undefined], ['explicit_member', storyParametersId], ['absent_set_member', 'absent_set']]);
  const docs = [...entries.values()].map(item => item.document);
  assert.deepEqual(joinResourceAssetDocuments({ project: main, documents: docs, order, pageOrder }), project);
  assert.throws(() => joinResourceAssetDocuments({ project: main, documents: [...docs, group], order, pageOrder }), /重复资源/);
  assert.throws(() => parseResourceAssetDocument({ ...group, key: `parameterSet:${gameParametersId}` }), /稳定标识/);
});

test('可见资源直接使用名称，完整历史正文放入内部目录', () => {
  const { project } = sourceProject();
  const prepared = prepareResourceAssetProject(project);
  const index = JSON.parse(prepared.contents);
  assert.equal(index.pageBlueprintStorageVersion, resourceAssetStorageVersion);
  const names = new Map(splitResourceAssetDocuments(project).entries);
  for (const { entry, bytes } of prepared.files) {
    const key = 'id' in entry ? `ui-page:${entry.id}` : entry.key;
    const name = names.get(key)!.name.trim().replace(/[<>:"/\\|?*\x00-\x1f]/gu, '_');
    const file = path.posix.basename(entry.location!);
    assert.equal(file, name + ('id' in entry ? '.vnsui.json' : entry.type === 'folder' ? '' : '.vnsres.json'), `${key} 文件只用资源名`);
    assert.match(entry.file, /^\.studio\/resource-documents\//);
    assert.equal(entry.sha256, digest(bytes));
    assert.equal(entry.sha256.length, 64);
  }
});

test('同名中文资源、Windows保留名称和特殊字符各自安全命名且不共用路径', () => {
  const { project } = sourceProject();
  const names = ['同名角色', '同名角色', 'CON', 'LPT¹.txt', '人物<>:"/\\|?*', '结尾. ', '🌊'.repeat(35)];
  project.characters = names.map((name, index) => ({ id: `actor_${index}`, name, color: '#ffffff', expressions: [] }));
  const entries = prepareResourceAssetProject(project).files.filter(item => 'key' in item.entry && item.entry.type === 'character').map(item => ({ ...item.entry, file: item.entry.location! }));
  assert.equal(entries.length, names.length);
  assert.equal(new Set(entries.map(entry => entry.file.toLowerCase())).size, names.length);
  for (const entry of entries) for (const part of entry.file.split('/')) {
    assert.doesNotMatch(part, /[<>:"\\|?*\x00-\x1f]|[. ]$/u);
    assert.ok(part.length <= 255);
    assert.equal(part.includes('\ufffd'), false);
  }
  assert.equal(path.posix.basename(entries[2].file), '_CON.vnsres.json');
  assert.equal(path.posix.basename(entries[3].file), '_LPT¹.txt.vnsres.json');
  assert.equal(path.posix.basename(entries[6].file), '🌊'.repeat(35) + '.vnsres.json');
});

for (const storageVersion of [2, 3, 4, 5]) test(`旧协议${storageVersion}定位展开可读目录，保存才改主索引且previous仍完整可读`, async context => {
  const { file, snapshotRoot } = await fixture(context), { project, component } = sourceProject();
  const canonical = parseProject(project).project; ensureAssetAssignments(canonical);
  const prepared = prepareResourceAssetProject(canonical, storageVersion), index = JSON.parse(prepared.contents);
  const oldFiles = prepared.files;
  const directory = path.dirname(file);
  await fs.mkdir(directory);
  await (await stageProjectAssetFiles(directory, oldFiles)).verify();
  const original = JSON.stringify(index, null, 2) + '\n';
  await fs.writeFile(file, original);
  const opened = await loadProject(file);
  const locate = (key: string) => locateResourceAsset(opened.project, key, { projectFile: file, snapshotRoot });
  for (const key of ['ui-page:inventory', 'character:lead', graphResourceKey(component), 'folder:group']) assert.equal((await locate(key)).temporary, false, key);
  assert.equal(path.basename((await locate('ui-page:inventory')).file), '背包页.vnsui.json');
  assert.equal((await locate('ui-page:inventory')).derived, true);
  assert.equal(path.dirname((await locate('folder:subgroup')).file), (await locate('folder:group')).file);
  assert.equal(path.relative((await locate('folder:subgroup')).file, (await locate(graphResourceKey(component))).file).startsWith('..'), false);
  assert.equal(await fs.readFile(file, 'utf8'), original);
  for (const item of oldFiles) assert.deepEqual(await fs.readFile(path.join(directory, item.entry.file)), item.bytes);
  const moved = structuredClone(opened.project);
  moved.contentBrowser!.folders[0].name = '更名的归档';
  const movedLocation = await locateResourceAsset(moved, graphResourceKey(component), { projectFile: file, snapshotRoot });
  assert.equal(movedLocation.temporary, false);
  assert.equal(movedLocation.file, (await locate(graphResourceKey(component))).file);
  assert.equal(movedLocation.modified, true);
  assert.match(movedLocation.pendingFile!, /更名的归档[\\/]组件归档[\\/]组件定义\.vnsres\.json$/);
  await assert.rejects(fs.stat(snapshotRoot), { code: 'ENOENT' });
  const saved = await saveProject(file, opened.project, undefined, undefined, opened.diskRevision);
  assert.equal((await readJson(file)).pageBlueprintStorageVersion, resourceAssetStorageVersion);
  assert.equal(await fs.readFile(file + '.previous', 'utf8'), original);
  assert.deepEqual((await loadProject(file + '.previous')).project, opened.project);
  assert.deepEqual((await loadProject(file)).project, saved.project);
  const current = await locateResourceAsset(saved.project, 'ui-page:inventory', { projectFile: file, snapshotRoot });
  assert.equal(current.temporary, false);
  assert.equal(path.basename(current.file), '背包页.vnsui.json');
  for (const item of oldFiles) assert.deepEqual(await fs.readFile(path.join(directory, item.entry.file)), item.bytes);
});

test('同一名称内容改变保持可见路径，旧正文和整批备份仍可读', async context => {
  const { file, snapshotRoot } = await fixture(context), { project } = sourceProject();
  const initial = await saveProject(file, project);
  const before = await locateResourceAsset(initial.project, 'ui-page:inventory', { projectFile: file, snapshotRoot });
  const bytes = await fs.readFile(before.file);
  const edited = structuredClone(initial.project);
  edited.ui.customPages[0].components[0].text = '更新后的背包正文';
  const pending = await locateResourceAsset(edited, 'ui-page:inventory', { projectFile: file, snapshotRoot });
  assert.deepEqual(pending, { ...before, modified: true });
  assert.deepEqual(await fs.readFile(before.file), bytes);
  await assert.rejects(fs.stat(snapshotRoot), { code: 'ENOENT' });
  const saved = await saveProject(file, edited, undefined, undefined, initial.diskRevision);
  const after = await locateResourceAsset(saved.project, 'ui-page:inventory', { projectFile: file, snapshotRoot });
  assert.equal(path.basename(before.file), '背包页.vnsui.json');
  assert.equal(path.basename(after.file), '背包页.vnsui.json');
  assert.equal(after.file, before.file);
  assert.equal(after.modified, undefined);
  assert.equal(after.pendingFile, undefined);
  assert.notDeepEqual(await fs.readFile(after.file), bytes);
  assert.equal((await loadProject(file + '.previous')).project.ui.customPages[0].components[0].text, '库存正文');
  assert.equal((await loadProject(file)).project.ui.customPages[0].components[0].text, '更新后的背包正文');
});

test('可读名称版本仍严格核对路径，不能伪装为旧文件或改用其他资源名称', () => {
  const { project } = sourceProject(), index = JSON.parse(prepareResourceAssetProject(project).contents);
  const forged = structuredClone(index), entry = forged.pageBlueprints.pages[0];
  entry.file = path.posix.join(path.posix.dirname(entry.file), '0'.repeat(64) + '.vnsui.json');
  assert.throws(() => indexedResourceAssetFiles(forged), /路径与稳定标识/);
  const renamed = structuredClone(index);
  renamed.pageBlueprints.pages[0].file = renamed.pageBlueprints.pages[0].file.replace(/[^/]+$/, '其他页面--' + entry.sha256.slice(0, 16) + '.vnsui.json');
  assert.throws(() => indexedResourceAssetFiles(renamed), /路径与稳定标识/);
});

test('旧页面索引打开无写入，正式保存升级并在 previous 留住原分片', async context => {
  const { file, snapshotRoot } = await fixture(context), { project } = sourceProject();
  const directory = path.dirname(file);
  await fs.mkdir(directory);
  const old = preparePageAssetProject(project, serializeProjectForSave(project));
  await stagePageAssetFiles(directory, old.pages);
  await fs.writeFile(file, old.contents);
  const opened = await loadProject(file);
  const oldLocation = await locateResourceAsset(opened.project, 'ui-page:inventory', { projectFile: file, snapshotRoot });
  assert.equal(oldLocation.temporary, false);
  assert.match(oldLocation.file, /assets[\\/]背包页\.vnsui\.json$/);
  assert.equal(oldLocation.derived, true);
  const edited = structuredClone(opened.project);
  edited.ui.customPages[0].components[0].text = '未保存的库存正文';
  const editedLocation = await locateResourceAsset(edited, 'ui-page:inventory', { projectFile: file, snapshotRoot });
  assert.equal(editedLocation.temporary, false);
  assert.equal(editedLocation.file, oldLocation.file);
  assert.equal(editedLocation.modified, true);
  assert.equal(editedLocation.pendingFile, undefined);
  assert.equal((await readJson(editedLocation.file)).custom.components[0].text, '库存正文');
  await assert.rejects(fs.stat(snapshotRoot), { code: 'ENOENT' });
  assert.equal(await fs.readFile(file, 'utf8'), old.contents);
  const saved = await saveProject(file, opened.project, undefined, undefined, opened.diskRevision);
  const after = await readJson(file);
  assert.equal(after.pageBlueprintStorageVersion, resourceAssetStorageVersion);
  assert.equal(after.pageBlueprints.contentVersion, opened.project.schemaVersion);
  assert.deepEqual((await loadProject(file)).project, saved.project);
  assert.equal(await fs.readFile(file + '.previous', 'utf8'), old.contents);
  assert.equal((await readPublishedProjectSource(file + '.previous')).externalPages, true);
  assert.equal((await loadProject(file + '.previous')).project.id, opened.project.id);
});

test('已有资源与文件夹修改仍定位磁盘原件，只有未发布资源生成临时副本', async context => {
  const { root, file, snapshotRoot } = await fixture(context), { project, component, timeline, clip, animation } = sourceProject();
  const saved = await saveProject(file, project);
  const raw = await fs.readFile(file), index = JSON.parse(raw.toString('utf8'));
  assert.equal(index.pageBlueprintStorageVersion, resourceAssetStorageVersion);
  assert.doesNotMatch(raw.toString('utf8'), /库存正文|旧故事状态|implicit_member/);
  assert.deepEqual(index.characters, []);
  assert.deepEqual(index.blueprints, []);
  const located = async (key: string) => locateResourceAsset(saved.project, key, { projectFile: file, snapshotRoot });
  for (const { entry } of indexedResourceAssetFiles(index)) {
    const bytes = await fs.readFile(path.join(path.dirname(file), entry.file));
    assert.equal(bytes.length, entry.bytes);
    assert.equal(digest(bytes), entry.sha256);
  }
  const character = await located('character:lead'), folder = await located('folder:group'), childFolder = await located('folder:subgroup'), componentLocation = await located(graphResourceKey(component));
  assert.equal(character.temporary, false);
  assert.match(character.file, /assets[\\/]主角_秋\.vnsres\.json$/);
  assert.equal(folder.directory, true);
  assert.equal(path.dirname(childFolder.file), folder.file);
  assert.equal(path.relative(childFolder.file, componentLocation.file).startsWith('..'), false);
  assert.equal((await located(graphResourceKey(timeline))).temporary, false);
  assert.deepEqual(await located(`animation:${clip.id}`), await located('ui-page:inventory'));
  assert.equal((await located(`animationPreset:${animation.id}`)).temporary, false);
  const edit = structuredClone(saved.project);
  edit.characters[0].name = '草稿角色';
  edit.contentBrowser!.folders.find(item => item.id === 'subgroup')!.name = '草稿子目录';
  const staged = await locateResourceAsset(edit, 'character:lead', { projectFile: file, snapshotRoot });
  assert.equal(staged.temporary, false);
  assert.equal(staged.file, character.file);
  assert.equal(staged.modified, true);
  assert.match(staged.pendingFile!, /assets[\\/]草稿角色\.vnsres\.json$/);
  assert.equal((await readJson(staged.file)).data.name, '主角:秋');
  const folderSnapshot = await locateResourceAsset(edit, 'folder:group', { projectFile: file, snapshotRoot });
  assert.equal(folderSnapshot.temporary, false);
  assert.equal(folderSnapshot.file, folder.file);
  assert.equal(folderSnapshot.modified, true);
  assert.ok((await fs.readdir(folderSnapshot.file)).includes('组件归档'));
  await assert.rejects(fs.stat(snapshotRoot), { code: 'ENOENT' });
  assert.deepEqual(await fs.readFile(file), raw);
  await assert.rejects(fs.stat(file + '.autosave'), { code: 'ENOENT' });
  const unsaved = createProject('未保存');
  const stagedGroup = await locateResourceAsset(unsaved, `parameterSet:${storyParametersId}`, { snapshotRoot });
  assert.equal(stagedGroup.temporary, true);
  assert.equal(stagedGroup.pendingFile, undefined);
  assert.equal((await readJson(stagedGroup.file)).data.set.id, storyParametersId);
  assert.deepEqual((await fs.readdir(root)).sort(), ['snapshots', 'work']);
});

test('已保存作品的新资源使用当前草稿副本并给出未来位置，父文件夹仍打开磁盘目录', async context => {
  const { file, snapshotRoot } = await fixture(context), { project } = sourceProject();
  const saved = await saveProject(file, project), original = await fs.readFile(file);
  const changed = structuredClone(saved.project);
  changed.characters.push({ id: 'new_actor', name: '未保存角色', color: '#ffffff', expressions: [] });
  changed.contentBrowser!.assignments['character:new_actor'] = 'subgroup';
  const folder = await locateResourceAsset(changed, 'folder:group', { projectFile: file, snapshotRoot });
  assert.equal(folder.temporary, false);
  assert.equal(folder.modified, true);
  await assert.rejects(fs.stat(snapshotRoot), { code: 'ENOENT' });
  const location = await locateResourceAsset(changed, 'character:new_actor', { projectFile: file, snapshotRoot });
  assert.equal(location.temporary, true);
  assert.equal(location.pendingFile, path.join(path.dirname(file), 'assets', '作者资源', '组件归档', '未保存角色.vnsres.json'));
  assert.equal((await readJson(location.file)).data.id, 'new_actor');
  await assert.rejects(fs.stat(location.pendingFile!), { code: 'ENOENT' });
  assert.deepEqual(await fs.readFile(file), original);
  await assert.rejects(fs.stat(file + '.autosave'), { code: 'ENOENT' });
});

test('未保存修改不能绕过已保存资源的内容校验，也不能定位另一个工程的同键文件', async context => {
  const { file, snapshotRoot } = await fixture(context), { project } = sourceProject();
  const saved = await saveProject(file, project);
  const original = await locateResourceAsset(saved.project, 'character:lead', { projectFile: file, snapshotRoot });
  const changed = structuredClone(saved.project); changed.characters[0].name = '未保存改名';
  const bytes = await fs.readFile(original.file), main = await fs.readFile(file);
  await fs.writeFile(original.file, '外部改写');
  await assert.rejects(locateResourceAsset(changed, 'character:lead', { projectFile: file, snapshotRoot }), /无法核对/);
  assert.equal(await fs.readFile(original.file, 'utf8'), '外部改写');
  await assert.rejects(fs.stat(snapshotRoot), { code: 'ENOENT' });
  await fs.writeFile(original.file, bytes);
  changed.id = 'different_project';
  const other = await locateResourceAsset(changed, 'character:lead', { projectFile: file, snapshotRoot });
  assert.equal(other.temporary, true);
  assert.notEqual(other.file, original.file);
  assert.equal(other.pendingFile, undefined);
  assert.deepEqual(await fs.readFile(file), main);
  assert.deepEqual(await fs.readFile(original.file), bytes);
});

test('资源在发布前被外部改写时保留主索引、旧备份和自动恢复，缺失的新版本可整批回退', async context => {
  const { file } = await fixture(context), { project } = sourceProject();
  const original = await saveProject(file, project);
  const primary = await fs.readFile(file);
  const body = JSON.parse(primary.toString('utf8')).resourceAssets.entries.find((entry: { key: string }) => entry.key === 'character:lead');
  const bodyFile = path.join(path.dirname(file), body.file), contents = await fs.readFile(bodyFile);
  await fs.writeFile(file + '.previous', '保留的旧备份');
  await fs.writeFile(file + '.autosave', '保留的恢复记录');
  let step = 0;
  const changed = structuredClone(original.project); changed.characters[0].name = '更新角色';
  await assert.rejects(saveProject(file, changed, undefined, async () => {
    if (++step === 2) await fs.writeFile(bodyFile, '外部改写');
  }, original.diskRevision), /保存期间被外部修改/);
  assert.deepEqual(await fs.readFile(file), primary);
  assert.equal(await fs.readFile(file + '.previous', 'utf8'), '保留的旧备份');
  assert.equal(await fs.readFile(file + '.autosave', 'utf8'), '保留的恢复记录');
  assert.equal(await fs.readFile(bodyFile, 'utf8'), '外部改写');
  await fs.writeFile(bodyFile, contents);
  await fs.unlink(file + '.autosave');
  await saveProject(file, changed, undefined, undefined, original.diskRevision);
  const after = await readJson(file), newBody = after.resourceAssets.entries.find((entry: { key: string }) => entry.key === 'character:lead');
  assert.notEqual(newBody.file, body.file);
  await fs.unlink(path.join(path.dirname(file), newBody.file));
  const recovered = await loadProject(file);
  assert.equal(recovered.recovered, true);
  assert.deepEqual(recovered.project, original.project);
  assert.deepEqual(await readJson(file), after);
});

test('资源索引拒绝任意路径、重复稳定键与较新的协议', async context => {
  const { project } = sourceProject(), { file } = await fixture(context);
  const storage = prepareResourceAssetProject(project), index = JSON.parse(storage.contents);
  const escaped = structuredClone(index);
  escaped.resourceAssets.entries[0].file = '../elsewhere.vnsres.json';
  assert.throws(() => indexedResourceAssetFiles(escaped), /路径与稳定标识/);
  const repeated = structuredClone(index);
  repeated.resourceAssets.entries.push(repeated.resourceAssets.entries[0]);
  assert.throws(() => indexedResourceAssetFiles(repeated), /重复/);
  const future = { ...index, pageBlueprintStorageVersion: resourceAssetStorageVersion + 1 };
  await fs.mkdir(path.dirname(file));
  await fs.writeFile(file, JSON.stringify(future));
  await fs.writeFile(file + '.previous', serializeProjectForSave(project));
  await assert.rejects(loadProject(file), UnsupportedProjectFormatError);
});

test('工程资源路径拒绝经过目录链接，即使正文及摘要完全正确', async context => {
  const { project } = sourceProject(), { file, root } = await fixture(context);
  const saved = await saveProject(file, project);
  const index = await readJson(file), resource = indexedResourceAssetFiles(index).find(({ entry }) => 'key' in entry && entry.key === 'character:lead')!;
  const location = path.join(path.dirname(file), path.dirname(resource.entry.file)), linked = path.join(root, 'moved-resource-directory');
  await fs.rename(location, linked);
  try { await fs.symlink(linked, location, 'junction'); }
  catch (error) {
    if (!['ENOSYS', 'EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    context.skip('当前文件系统不能建立目录链接。');
    return;
  }
  await assert.rejects(readPublishedProjectSource(file), /无法核对角色/);
  await assert.rejects(saveProject(file, saved.project, undefined, undefined, saved.diskRevision), /无法核对角色/);
});
