import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { pageInterfacePng } from '../scripts/lib/ui-page-interface-fixture';
import { createProject, type Project } from '../src/core/model';
import { legacyTemplateUiCount } from '../src/core/project-templates';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';
import { uiTitleBackgroundSlot } from '../src/core/ui-page-media';
import { parseProject, PROJECT_FILENAME } from '../src/desktop/project-store';
import { TemplateLibrary } from '../src/desktop/template-library';

const templateId = 'aihong';
const assetPath = 'assets/harbor.png';
const png = Buffer.from(pageInterfacePng, 'base64');
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const serialize = (project: Project) => Buffer.from(JSON.stringify(project, null, '\t').replaceAll('\n', '\r\n') + '\r\n \t\n');
const backupName = (revision: string) => `${PROJECT_FILENAME}.before-ui-objects-${revision}.json`;

async function fixture(context: TestContext, unsupported = false) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-template-ui-upgrade-'));
  context.after(() => fs.rm(root, { recursive: true, force: true }));
  const library = new TemplateLibrary(path.join(root, 'templates'), path.join(root, 'bundled'));
  const directory = path.join(library.root, templateId), file = path.join(directory, PROJECT_FILENAME);
  const project = createProject('作者保存的港湾模板');
  project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  const passage = project.nodes.find(node => node.kind === 'passage'); assert.ok(passage);
  passage.lines[0].text = '作者添加了自己的开场对白。';
  project.variables.push({ id: 'author_score', name: '作者积分', type: 'number', initial: 42, persistent: false });
  project.assets.push({ id: 'harbor', kind: 'image', name: '作者的港湾图', category: 'ui', path: assetPath, width: 1, height: 1 });
  project.ui.pages = { main: { layout: 'custom' }, say: { layout: 'custom' } };
  project.ui.menuBackgroundId = 'harbor';
  project.ui.components = [
    { id: 'sail', kind: 'button', page: 'main', text: '启程', assetId: 'harbor', action: 'start', x: .2, y: .3, width: .4, height: .1 },
    { id: 'line', kind: 'text', page: 'say', text: '', binding: 'dialogue', x: .1, y: .8, width: .8, height: .1 },
  ];
  if (unsupported) {
    project.schemaVersion = 2;
    project.ui.components.push({ id: 'old_template', name: '不可拆分的旧按钮', kind: 'button', page: 'main', template: { kind: 'imageButton' }, text: '旧模板', x: .1, y: .1, width: .3, height: .15 });
  }
  const original = serialize(project), previous = serialize({ ...project, version: '0.9.0' });
  await fs.mkdir(path.join(directory, 'assets'), { recursive: true });
  await fs.writeFile(file, original);
  await fs.writeFile(file + '.previous', previous);
  await fs.writeFile(path.join(directory, assetPath), png);
  const snapshot = async () => ({ entries: (await fs.readdir(directory)).sort(), bytes: await fs.readFile(file), previous: await fs.readFile(file + '.previous'), image: await fs.readFile(path.join(directory, assetPath)), modified: (await fs.stat(file)).mtimeMs });
  return { root, library, directory, file, project, original, previous, snapshot };
}

test('本机旧模板的目录提示与升级预览只读，版本令牌来自主文件原始字节', async context => {
  const { library, original, snapshot } = await fixture(context);
  const before = await snapshot();
  const [item] = await library.list();
  assert.equal(item.id, templateId);
  assert.equal(item.legacyUiCount, 2);
  assert.ok(item.customized && item.available && !item.builtin);
  const preview = await library.previewUpgrade(templateId);
  assert.equal(preview.id, templateId);
  assert.equal(preview.revision, hash(original));
  assert.deepEqual(preview.project, parseProject(JSON.parse(original.toString('utf8'))).project);
  const { scope, legacyCount, buttonSplitCount, controlCount, pages, skipped, legacyMediaItems, canApply } = preview.summary;
  assert.deepEqual({ scope, legacyCount, buttonSplitCount, controlCount, skipped, canApply }, { scope: 'all', legacyCount: 2, buttonSplitCount: 1, controlCount: 1, skipped: [], canApply: true });
  assert.deepEqual(pages.map(page => page.pageId).sort(), ['ui:main', 'ui:say']);
  assert.deepEqual(legacyMediaItems.map(item => item.kind), ['background']);
  assert.deepEqual(await library.previewUpgrade(templateId), preview);
  assert.deepEqual(await snapshot(), before);
});

test('升级保留主文件原字节备份、旧恢复副本和作者内容，只有以后新建的独立工程使用新结构', async context => {
  const { root, library, directory, file, original, previous } = await fixture(context);
  const projects = path.join(root, 'projects');
  const earlier = await library.createProject('先前的作品', templateId, projects);
  assert.equal(legacyTemplateUiCount(earlier.project), 2);
  const earlierBytes = await fs.readFile(earlier.path!);
  const { project: source, revision } = await library.previewUpgrade(templateId);
  const upgraded = await library.upgrade(templateId, revision);
  assert.equal(upgraded.path, file);
  assert.deepEqual(upgraded.template, { id: templateId });
  assert.equal(upgraded.recovered, false);
  const backup = path.join(directory, backupName(revision));
  assert.ok(upgraded.compatibilityNotice?.includes(backup));
  assert.deepEqual(await fs.readFile(backup), original);
  assert.deepEqual(await fs.readFile(file + '.previous'), previous);
  assert.deepEqual(await fs.readFile(path.join(directory, assetPath)), png);
  assert.notDeepEqual(await fs.readFile(file), original);
  const persisted = parseProject(JSON.parse(await fs.readFile(file, 'utf8'))).project;
  assert.deepEqual(persisted, upgraded.project);
  const saved = (await library.open(templateId)).project;
  assert.deepEqual(saved.ui, persisted.ui);
  assert.equal(saved.id, source.id);
  assert.equal(saved.name, source.name);
  assert.deepEqual(saved.nodes, source.nodes);
  assert.deepEqual(saved.variables, source.variables);
  assert.deepEqual(saved.assets, source.assets);
  assert.equal(legacyTemplateUiCount(saved), 0);
  assert.equal(saved.ui.menuBackgroundId, undefined);
  assert.equal(saved.ui.components.find(component => component.nativeSlot === uiTitleBackgroundSlot)?.assetId, 'harbor');
  const ownerId = saved.ui.components.find(component => component.id === 'sail')?.objectId;
  assert.ok(ownerId && saved.ui.components.find(component => component.id === ownerId)?.objectRoot);
  const members = saved.ui.components.filter(component => component.objectId === ownerId);
  assert.equal(members.find(component => component.kind === 'image')?.assetId, 'harbor');
  assert.equal(members.find(component => component.kind === 'text')?.text, '启程');
  const main = resolveUiControllerPage(saved, saved.ui.components.filter(component => component.page === 'main'), 'ui:main');
  assert.equal(main.components.find(component => component.id === 'sail')?.action, 'start');
  assert.equal(saved.ui.components.find(component => component.id === 'line')?.binding, undefined);
  const say = resolveUiControllerPage(saved, saved.ui.components.filter(component => component.page === 'say'), 'ui:say');
  assert.deepEqual(say.problems, []);
  assert.equal(say.components.find(component => component.id === 'line')?.binding, 'dialogue');
  assert.equal((await library.list())[0].legacyUiCount ?? 0, 0);

  const current = await library.previewUpgrade(templateId);
  const savedBytes = await fs.readFile(file);
  assert.equal(current.revision, hash(savedBytes));
  assert.equal(current.summary.canApply, false);
  await assert.rejects(library.upgrade(templateId, revision), /预览后发生了变化/);
  await assert.rejects(library.upgrade(templateId, current.revision), /无需升级/);
  assert.deepEqual((await fs.readdir(directory)).filter(name => name.includes('.before-ui-objects-')), [backupName(revision)]);
  assert.deepEqual(await fs.readFile(file), savedBytes);

  const next = await library.createProject('升级后新建的作品', templateId, projects);
  assert.notEqual(next.project.id, saved.id);
  assert.equal(next.template, undefined);
  assert.equal(library.identify(next.path), undefined);
  assert.deepEqual(next.project.nodes, saved.nodes);
  assert.deepEqual(next.project.ui, saved.ui);
  const copiedAsset = next.project.assets.find(asset => asset.id === 'harbor'); assert.ok(copiedAsset);
  const copiedFile = path.join(path.dirname(next.path!), copiedAsset.path);
  assert.notEqual(copiedFile, path.join(directory, assetPath));
  assert.deepEqual(await fs.readFile(copiedFile), png);
  await fs.writeFile(copiedFile, '仅更改新工程的文件');
  assert.deepEqual(await fs.readFile(path.join(directory, assetPath)), png);
  assert.deepEqual(await fs.readFile(earlier.path!), earlierBytes);
  assert.deepEqual(await fs.readFile(file), savedBytes);
});

test('预览后即使只有文件编码布局改变，旧令牌也不能写入或留下备份', async context => {
  const { library, file, original, snapshot } = await fixture(context);
  const preview = await library.previewUpgrade(templateId);
  await fs.writeFile(file, Buffer.concat([original, Buffer.from('\r\n')]));
  const changed = await snapshot();
  const latest = await library.previewUpgrade(templateId);
  assert.notEqual(latest.revision, preview.revision);
  assert.deepEqual(latest.project, preview.project);
  await assert.rejects(library.upgrade(templateId, preview.revision), /预览后发生了变化/);
  assert.deepEqual(await snapshot(), changed);
});

test('旧设置按钮的控制器接线经过 JSON 保存后仍保留偏好动作和值', async context => {
  const { library, file, project, original } = await fixture(context);
  project.ui.components.push({ id: 'fullscreen', kind: 'button', page: 'preferences', text: '全屏', action: 'setPlayerPreference', preference: 'fullscreen', preferenceValue: true, x: .1, y: .1, width: .2, height: .1 });
  await fs.writeFile(file, serialize(project));
  const before = await fs.readFile(file);
  assert.notDeepEqual(before, original);
  const preview = await library.previewUpgrade(templateId);
  const session = await library.upgrade(templateId, preview.revision);
  const stored = parseProject(JSON.parse(await fs.readFile(file, 'utf8'))).project;
  assert.deepEqual(stored, parseProject(JSON.parse(JSON.stringify(session.project))).project);
  assert.deepEqual(await fs.readFile(file + '.before-ui-objects-' + preview.revision + '.json'), before);
  const resolved = resolveUiControllerPage(stored, stored.ui.components.filter(component => component.page === 'preferences'), 'ui:preferences');
  assert.deepEqual(resolved.problems, []);
  const control = resolved.components.find(component => component.id === 'fullscreen');
  assert.equal(control?.action, 'setPlayerPreference');
  assert.equal(control?.preference, 'fullscreen');
  assert.equal(control?.preferenceValue, true);
});

test('预览后出现的自动恢复稿也阻止升级，主文件、恢复稿和既有备份都不写', async context => {
  const { library, file, project, snapshot } = await fixture(context);
  const { revision } = await library.previewUpgrade(templateId);
  const recovery = file + '.autosave';
  await fs.writeFile(recovery, JSON.stringify({ savedAt: 1, project: { ...project, version: '3.0.0' } }));
  const before = await snapshot(), draft = await fs.readFile(recovery);
  await assert.rejects(library.previewUpgrade(templateId), /自动恢复.*保存/);
  await assert.rejects(library.upgrade(templateId, revision), /自动恢复.*保存/);
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(await fs.readFile(recovery), draft);
});

test('仍有跳过项时，即使其他控件可转换也不允许部分保存', async context => {
  const { library, snapshot } = await fixture(context, true);
  const before = await snapshot();
  const { revision, summary } = await library.previewUpgrade(templateId);
  assert.equal(summary.canApply, true);
  assert.equal(summary.legacyCount, 3);
  assert.equal(summary.skipped.length, 1);
  assert.equal(summary.skipped[0].componentId, 'old_template');
  assert.match(summary.skipped[0].reason, /模板/);
  await assert.rejects(library.upgrade(templateId, revision), /未迁移作品|不能无损/);
  assert.deepEqual(await snapshot(), before);
});

test('同名升级备份内容不匹配时，不覆盖备份或模板', async context => {
  const { library, directory, snapshot } = await fixture(context);
  const { revision } = await library.previewUpgrade(templateId);
  const backup = path.join(directory, backupName(revision)), different = Buffer.from('已存在的备份');
  await fs.writeFile(backup, different);
  const before = await snapshot();
  await assert.rejects(library.upgrade(templateId, revision), /备份已存在且内容不同/);
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(await fs.readFile(backup), different);
});

test('随附模板和越界模板 ID 均不能通过升级来复制或改写', async context => {
  const { library, root, original, snapshot } = await fixture(context);
  const bundled = path.join(library.bundledRoot, 'example'), outside = path.join(root, 'outside');
  for (const directory of [bundled, outside]) {
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, PROJECT_FILENAME), original);
  }
  const before = await snapshot(), revision = hash(original);
  assert.equal((await library.list()).find(item => item.id === 'builtin:example')?.customized, false);
  await assert.rejects(library.previewUpgrade('builtin:example'), /本机模板/);
  await assert.rejects(library.upgrade('builtin:example', revision), /本机模板/);
  await assert.rejects(library.previewUpgrade('builtin:../outside'), /模板不存在/);
  await assert.rejects(library.upgrade('builtin:../outside', revision), /模板不存在/);
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(await fs.readdir(library.root), [templateId]);
  for (const directory of [bundled, outside]) {
    assert.deepEqual(await fs.readdir(directory), [PROJECT_FILENAME]);
    assert.deepEqual(await fs.readFile(path.join(directory, PROJECT_FILENAME)), original);
  }
});

test('本机模板目录链接不能把升级重定向到外部工程', async context => {
  const { library, root, original } = await fixture(context);
  const outside = path.join(root, 'external-project'), externalFile = path.join(outside, PROJECT_FILENAME);
  await fs.mkdir(outside);
  await fs.writeFile(externalFile, original);
  try { await fs.symlink(outside, path.join(library.root, 'builtin-linked'), process.platform === 'win32' ? 'junction' : 'dir'); }
  catch (error) {
    if (!['EPERM', 'EACCES', 'ENOTSUP', 'ENOSYS'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    context.skip('此环境不允许创建目录链接。');
    return;
  }
  await assert.rejects(library.previewUpgrade('builtin:linked'), /不能通过链接修改外部文件/);
  await assert.rejects(library.upgrade('builtin:linked', hash(original)), /不能通过链接修改外部文件/);
  assert.deepEqual(await fs.readdir(outside), [PROJECT_FILENAME]);
  assert.deepEqual(await fs.readFile(externalFile), original);
});
