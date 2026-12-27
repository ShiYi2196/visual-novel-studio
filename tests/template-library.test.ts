import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createProject } from '../src/core/model';
import { requireProjectFormat } from '../src/core/project-format';
import { createUiEventGraph } from '../src/core/ui-logic';
import { publishedProjectComparison } from '../src/desktop/project-comparison';
import { retiredBundledTemplateIds, TemplateLibrary } from '../src/desktop/template-library';
import { autosaveProject, loadProject, saveProject } from '../src/desktop/project-store';
import { resourceAssetStorageVersion } from '../src/desktop/resource-asset-store';
import { control, objectControls } from './helpers/extension-packages';

async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'vns-templates-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const bundled = path.join(root, 'bundled'), library = new TemplateLibrary(path.join(root, 'templates'), bundled);
  await saveProject(path.join(bundled, 'neutral', 'project.vns.json'), createProject('中性示例'));
  return { root, bundled, library };
}

test('templates can be created, saved, reopened and copied with separate identities', async t => {
  const { library } = await fixture(t);
  assert.deepEqual((await library.list()).map(item => item.id), ['builtin:neutral']);
  const original = await library.create('自制模板');
  original.project.variables.push({ id: 'score', name: '积分', type: 'number', initial: 42, persistent: false });
  original.project.name = '已改名的模板';
  await saveProject(original.path!, original.project);
  assert.equal((await library.open(original.template!.id)).project.variables.find(variable => variable.id === 'score')!.initial, 42);
  assert.equal((await library.list()).find(item => item.id === original.template!.id)?.name, '已改名的模板');
  const copied = await library.create('模板副本', original.template!.id);
  assert.notEqual(copied.project.id, original.project.id);
  assert.notEqual(copied.template!.id, original.template!.id);
  assert.equal(copied.project.variables.find(variable => variable.id === 'score')!.initial, 42);
  copied.project.variables.find(variable => variable.id === 'score')!.initial = 11; await saveProject(copied.path!, copied.project);
  assert.equal((await library.open(original.template!.id)).project.variables.find(variable => variable.id === 'score')!.initial, 42);
  assert.deepEqual(library.identify(original.path), original.template);
});

test('editing built-in template creates a local version and future projects use it', async t => {
  const { root, library, bundled } = await fixture(t);
  const before = await fs.readFile(path.join(bundled, 'neutral', 'project.vns.json'), 'utf8');
  const editable = await library.open('builtin:neutral');
  editable.project.version = '2.0.0'; await saveProject(editable.path!, editable.project);
  const next = await library.createProject('新项目', 'builtin:neutral', path.join(root, 'projects'));
  assert.equal(next.project.version, '2.0.0');
  assert.notEqual(next.project.id, editable.project.id);
  assert.equal(next.template, undefined);
  assert.equal(library.identify(next.path), undefined);
  assert.equal(await fs.readFile(path.join(bundled, 'neutral', 'project.vns.json'), 'utf8'), before);
  assert.equal((await library.list())[0].customized, true);
});

test('template copies and independent works retain saved pages in their own readable resource files', async context => {
  const { root, library } = await fixture(context), source = await library.create('来源模板');
  const file = source.path!, id = source.template!.id, project = source.project;
  project.ui.components.push(...objectControls(control('caption', 'say', 'text', { text: '已保存正文', x: 0, y: 0, width: 1, height: .1 })));
  requireProjectFormat(project, 13);
  const graph = createUiEventGraph(project, 'ui:say', '更新正文');
  const stored = await saveProject(file, project), index = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.equal(index.pageBlueprintStorageVersion, resourceAssetStorageVersion);
  assert.ok(!JSON.stringify(index).includes('已保存正文'));
  const entry = index.pageBlueprints.pages.find((page: { id: string }) => page.id === 'ui:say'); assert.ok(entry);
  const savedBody = path.join(path.dirname(file), entry.file);
  assert.match(await publishedProjectComparison(stored.project, file, { value: index }), /结构化内容相同/);
  const copy = await library.create('模板副本', id), rawCopy = JSON.parse(await fs.readFile(copy.path!, 'utf8'));
  assert.equal(rawCopy.pageBlueprintStorageVersion, resourceAssetStorageVersion);
  assert.equal(rawCopy.pageBlueprints.contentVersion, stored.project.schemaVersion);
  assert.deepEqual(copy.project.ui.components, stored.project.ui.components);
  assert.deepEqual(copy.project.blueprints.find(item => item.id === graph.id), stored.project.blueprints.find(item => item.id === graph.id));
  const copiedPage = rawCopy.pageBlueprints.pages.find((page: { id: string }) => page.id === 'ui:say');
  assert.equal(path.basename(copiedPage.location), '对话.vnsui.json');
  assert.equal(JSON.parse(await fs.readFile(path.join(path.dirname(copy.path!), copiedPage.location), 'utf8')).base.components.some((item: { text?: string }) => item.text === '已保存正文'), true);
  const game = await library.createProjectFile('独立项目', id, path.join(root, 'projects', 'independent.vns.json'));
  const gameIndex = JSON.parse(await fs.readFile(game.path!, 'utf8')); assert.equal(gameIndex.pageBlueprintStorageVersion, resourceAssetStorageVersion);
  await fs.appendFile(savedBody, '\n');
  assert.match(await publishedProjectComparison(stored.project, file, { value: index }), /磁盘文件无法作为工程比较[\s\S]*界面蓝图/);
  assert.deepEqual((await loadProject(game.path!)).project.ui.components, stored.project.ui.components);
  assert.deepEqual((await library.open(copy.template!.id)).project.blueprints, stored.project.blueprints);
  assert.equal((await library.list()).find(item => item.id === id)?.available, false);
  await assert.rejects(library.create('损坏不能克隆为空模板', id), /界面蓝图/);
});

test('copies materialize referenced assets and preserve independent files', async t => {
  const { root, library } = await fixture(t);
  const template = await library.create('素材模板');
  const external = path.join(root, 'external.ogg'); await fs.writeFile(external, 'original audio');
  template.project.assets.push({ id: 'audio', name: '外部音乐', kind: 'audio', path: 'assets/audio.ogg', externalPath: external });
  await saveProject(template.path!, template.project);
  const copy = await library.create('素材副本', template.template!.id);
  const asset = copy.project.assets[0];
  assert.equal(asset.externalPath, undefined);
  assert.equal(asset.externalFiles, undefined);
  await fs.writeFile(external, 'changed original');
  const copiedFile = path.join(path.dirname(copy.path!), asset.path);
  assert.equal(await fs.readFile(copiedFile, 'utf8'), 'original audio');
  const game = await library.createProject('独立游戏', copy.template!.id, path.join(root, 'projects'));
  await fs.writeFile(copiedFile, 'changed template');
  assert.equal(await fs.readFile(path.join(path.dirname(game.path!), game.project.assets[0].path), 'utf8'), 'original audio');
});

test('only saved changes are used for creation while editor restores recovery drafts', async t => {
  const { root, library } = await fixture(t);
  const template = await library.create('已保存模板');
  const draft = { ...template.project, version: '9.0.0' };
  await autosaveProject(template.path!, draft);
  // Ensure the autosave is newer even on coarse filesystem clocks.
  await fs.utimes(template.path!, new Date(0), new Date(0));
  assert.equal((await library.open(template.template!.id)).project.version, '9.0.0');
  const game = await library.createProject('只用已保存版本', template.template!.id, path.join(root, 'projects'));
  assert.equal(game.project.version, template.project.version);
});

test('neutral installations omit the missing legacy template and preserve portable shared extension media', async t => {
  const { root } = await fixture(t);
  const library = new TemplateLibrary(path.join(root, 'neutral-templates'), path.join(root, 'not-installed'));
  assert.deepEqual(await library.list(), []);
  const template = await library.create('本地界面');
  const bytes = Buffer.from('same payload');
  const media = `vns-extension-media/${createHash('sha256').update(bytes).digest('hex')}.png`;
  const source = path.dirname(template.path!);
  await fs.mkdir(path.join(source, 'vns-extension-media'));
  await fs.writeFile(path.join(source, media), bytes);
  for (const id of ['backdrop', 'panel']) template.project.assets.push({ id, kind: 'image', name: id, category: 'ui', path: media });
  await saveProject(template.path!, template.project);
  const copy = await library.createProject('副本', template.template!.id, root);
  assert.deepEqual(copy.project.assets.map(asset => asset.path), [media, media]);
  assert.deepEqual(await fs.readFile(path.join(path.dirname(copy.path!), media)), bytes);
});

test('bundled templates are discovered from ordinary project folders without a game-specific list', async t => {
  const { root } = await fixture(t);
  const bundled = path.join(root, 'catalog'), library = new TemplateLibrary(path.join(root, 'local'), bundled);
  await saveProject(path.join(bundled, 'neutral', 'project.vns.json'), createProject('中性默认工程'));
  await saveProject(path.join(bundled, 'another-game', 'project.vns.json'), createProject('另一套工程'));
  await saveProject(path.join(bundled, 'not a slug', 'project.vns.json'), createProject('不应出现'));
  await saveProject(path.join(bundled, '.hidden', 'project.vns.json'), createProject('隐藏工程'));
  await fs.mkdir(path.join(bundled, 'broken'));
  await fs.writeFile(path.join(bundled, 'broken', 'project.vns.json'), '{broken');
  const templates = await library.list();
  assert.deepEqual(templates.map(item => item.id), ['builtin:another-game', 'builtin:broken', 'builtin:neutral']);
  assert.equal(templates.find(item => item.id === 'builtin:neutral')?.name, '中性默认工程');
  assert.equal(templates.find(item => item.id === 'builtin:broken')?.available, false);
  assert.ok(templates.every(item => item.builtin));
  const created = await library.createProject('新作品', 'builtin:another-game', path.join(root, 'projects'));
  assert.equal(created.project.name, '新作品');
  assert.equal(created.project.extensions, undefined);
  assert.equal(created.template, undefined);
});

test('generic built-in templates keep local saved changes and recovery drafts after the bundled copy disappears', async t => {
  const { root } = await fixture(t);
  const bundled = path.join(root, 'catalog'), library = new TemplateLibrary(path.join(root, 'local'), bundled);
  const original = await saveProject(path.join(bundled, 'neutral', 'project.vns.json'), createProject('中性默认工程'));
  const editable = await library.open('builtin:neutral');
  assert.deepEqual(library.identify(editable.path), { id: 'builtin:neutral' });
  editable.project.name = '本机改名';
  editable.project.version = '2.0.0';
  await saveProject(editable.path!, editable.project);
  await autosaveProject(editable.path!, { ...editable.project, version: '9.0.0' });
  await fs.utimes(editable.path!, new Date(0), new Date(0));
  await fs.rename(path.dirname(original.path!), path.join(root, 'removed-bundle'));
  const [listed] = await library.list();
  assert.equal(listed.id, 'builtin:neutral');
  assert.equal(listed.name, '本机改名');
  assert.equal(listed.customized, true);
  assert.equal((await library.open('builtin:neutral')).project.version, '9.0.0');
  const copied = await library.createProject('保存版作品', 'builtin:neutral', path.join(root, 'projects'));
  assert.equal(copied.project.version, '2.0.0');
  assert.notEqual(copied.project.id, editable.project.id);
});

test('the aihong source and legacy local template share one listed identity without acquiring an extension record', async t => {
  const { root } = await fixture(t);
  const bundled = path.join(root, 'catalog'), local = path.join(root, 'local'), library = new TemplateLibrary(local, bundled);
  await saveProject(path.join(bundled, 'aihong', 'project.vns.json'), createProject('哀鸿示例工程'));
  assert.deepEqual((await library.list()).map(({ id, builtin, customized, available }) => ({ id, builtin, customized, available })),
    [{ id: 'aihong', builtin: true, customized: false, available: true }]);
  const templateCopy = await library.create('哀鸿副本', 'builtin:aihong');
  assert.equal(templateCopy.project.name, '哀鸿副本');
  const project = createProject('我的旧模板');
  project.version = '3.0.0';
  project.variables.push({ id: 'score', name: '我的积分', type: 'number', initial: 17, persistent: false });
  const saved = await saveProject(path.join(local, 'aihong', 'project.vns.json'), project);
  assert.deepEqual(library.identify(saved.path), { id: 'aihong' });
  const listed = (await library.list()).find(item => item.builtin)!;
  assert.equal(listed.id, 'aihong');
  assert.equal(listed.name, '我的旧模板');
  assert.equal(listed.customized, true);
  for (const id of ['aihong', 'builtin:aihong'] as const) {
    const opened = await library.open(id);
    assert.equal(opened.path, saved.path);
    assert.equal(opened.project.id, project.id);
    assert.equal(opened.project.extensions, undefined);
    const copied = await library.createProject('副本-' + id.replace(':', '-'), id, path.join(root, 'projects'));
    assert.equal(copied.project.variables[0].initial, 17);
    assert.equal(copied.project.version, '3.0.0');
    assert.equal(copied.project.extensions, undefined);
  }
  await fs.rename(path.join(bundled, 'aihong'), path.join(root, 'removed-legacy-bundle'));
  assert.deepEqual((await library.list()).filter(item => item.builtin).map(item => item.id), ['aihong']);
  assert.equal((await library.open('builtin:aihong')).project.id, project.id);
});

test('the old single-project template root still opens explicitly but is not advertised', async t => {
  const { root } = await fixture(t);
  const bundled = path.join(root, 'legacy-single'), library = new TemplateLibrary(path.join(root, 'legacy-profile'), bundled);
  await saveProject(path.join(bundled, 'project.vns.json'), createProject('旧研究工程'));
  assert.deepEqual(await library.list(), []);
  assert.equal((await library.open('aihong')).project.name, '旧研究工程');
  assert.equal((await library.list())[0].id, 'aihong');
});

test('an unreadable local built-in template never silently falls back to the bundled version', async t => {
  const { root } = await fixture(t);
  const bundled = path.join(root, 'catalog'), library = new TemplateLibrary(path.join(root, 'local'), bundled);
  await saveProject(path.join(bundled, 'neutral', 'project.vns.json'), createProject('发行工程'));
  const local = await library.open('builtin:neutral');
  await autosaveProject(local.path!, { ...local.project, name: '本机恢复内容' });
  await fs.writeFile(local.path!, '{invalid');
  await fs.utimes(local.path!, new Date(0), new Date(0));
  assert.equal((await library.list())[0].available, false);
  await assert.rejects(library.createProject('拒绝悄悄换版', 'builtin:neutral', root));
  const recovered = await library.open('builtin:neutral');
  assert.equal(recovered.project.name, '本机恢复内容');
  assert.equal(recovered.recovered, true);
});

test('a built-in template with a missing primary file opens its local recovery without replacing it from the bundle', async t => {
  const { root } = await fixture(t);
  const bundled = path.join(root, 'catalog'), library = new TemplateLibrary(path.join(root, 'local'), bundled);
  const shipped = await saveProject(path.join(bundled, 'neutral', 'project.vns.json'), createProject('发行工程'));
  const local = await library.open('builtin:neutral');
  await autosaveProject(local.path!, { ...local.project, name: '本机尚未保存的内容' });
  await fs.unlink(local.path!);
  const recovered = await library.open('builtin:neutral');
  assert.equal(recovered.project.id, local.project.id);
  assert.equal(recovered.project.name, '本机尚未保存的内容');
  assert.notEqual(recovered.project.id, shipped.project.id);
  await assert.rejects(fs.access(local.path!), { code: 'ENOENT' });
});

test('invalid template identifiers and existing project directories never overwrite files', async t => {
  const { root, library } = await fixture(t);
  for (const id of ['branching', '../escape', 'user:../../escape', 'user:C:\\escape', 'builtin:../escape', 'builtin:a/b', 'builtin:a..b', 'builtin:C:\\escape']) {
    await assert.rejects(library.create('无效模板', id as never), /模板不存在/);
  }
  await assert.rejects(library.create('  '), /名称/);
  const game = await library.createProject('重名', 'blank', root);
  const before = await fs.readFile(game.path!, 'utf8');
  await assert.rejects(library.createProject('重名', 'builtin:neutral', root), /同名文件夹/);
  assert.equal(await fs.readFile(game.path!, 'utf8'), before);
  assert.equal(library.identify(path.join(root, 'project.vns.json')), undefined);
});

test('failed asset copying removes only its own new folder and leaves source intact', async t => {
  const { root, library } = await fixture(t);
  const template = await library.create('缺失素材');
  template.project.assets.push({ id: 'missing', name: '缺失', kind: 'audio', path: 'assets/missing.ogg' });
  await saveProject(template.path!, template.project);
  const before = await fs.readFile(template.path!, 'utf8');
  await assert.rejects(library.createProject('未完成工程', template.template!.id, root));
  await assert.rejects(fs.access(path.join(root, '未完成工程')));
  assert.equal(await fs.readFile(template.path!, 'utf8'), before);
});

test('the editor save dialog creates from a template in an existing folder without overwriting projects', async t => {
  const { root, library } = await fixture(t);
  const template = await library.create('保存对话框模板');
  const folder = path.join(root, 'existing'); await fs.mkdir(folder);
  const file = path.join(folder, 'project.vns.json');
  const saved = await library.createProjectFile('新工程', template.template!.id, file);
  assert.equal(saved.project.name, '新工程');
  assert.notEqual(saved.project.id, template.project.id);
  const before = await fs.readFile(file, 'utf8');
  await assert.rejects(library.createProjectFile('不能覆盖', template.template!.id, file), /已有工程文件/);
  assert.equal(await fs.readFile(file, 'utf8'), before);
  assert.deepEqual(await fs.readdir(path.join(library.root, '.staging')), []);
});

test('retired templates are skipped before reading while similar names remain discoverable', async context => {
  const { root } = await fixture(context);
  const bundled = path.join(root, 'catalog'), library = new TemplateLibrary(path.join(root, 'local'), bundled);
  for (const slug of retiredBundledTemplateIds) {
    await fs.mkdir(path.join(bundled, slug), { recursive: true });
    await fs.writeFile(path.join(bundled, slug, 'project.vns.json'), '{invalid retired content');
  }
  await saveProject(path.join(bundled, 'studio-wayfarer-gameplay', 'project.vns.json'), createProject('独立玩法模板'));
  assert.deepEqual((await library.list()).map(item => item.id), ['builtin:studio-wayfarer-gameplay']);
  for (const slug of retiredBundledTemplateIds) {
    await assert.rejects(library.open(`builtin:${slug}`), /内置模板已撤下/);
    await assert.rejects(library.createProject('旧入口', `builtin:${slug}`, root), /内置模板已撤下/);
  }
});

test('saved retired templates remain personal templates with independent copies and local recovery', async context => {
  const { root } = await fixture(context);
  const local = path.join(root, 'local'), library = new TemplateLibrary(local, path.join(root, 'missing-bundled'));
  for (const slug of retiredBundledTemplateIds) {
    const project = createProject(`我改过的${slug}`);
    project.version = '2.3.4';
    const saved = await saveProject(path.join(local, `builtin-${slug}`, 'project.vns.json'), project);
    await autosaveProject(saved.path!, { ...project, name: '我尚未保存的修改' });
    await fs.utimes(saved.path!, new Date(0), new Date(0));
    const listed = (await library.list()).find(item => item.id === `builtin:${slug}`)!;
    assert.equal(listed.builtin, false);
    assert.equal(listed.customized, true);
    assert.equal(listed.name, project.name);
    assert.match(listed.description, /原示例已不再随附/);
    const copied = await library.createProject(`独立副本-${slug}`, `builtin:${slug}`, root);
    assert.equal(copied.project.version, '2.3.4');
    assert.notEqual(copied.project.id, project.id);
    assert.equal((await library.open(`builtin:${slug}`)).project.name, '我尚未保存的修改');
    await fs.unlink(saved.path!);
    assert.equal((await library.open(`builtin:${slug}`)).project.id, project.id);
    await assert.rejects(fs.access(saved.path!), { code: 'ENOENT' });
  }
});

test('the current example catalog lists only aihong and a locally installed hungry lamb without requiring a template for blank creation', async context => {
  const { root } = await fixture(context);
  const library = new TemplateLibrary(path.join(root, 'actual-library'), path.resolve('resources/templates'));
  const lambFile = path.join(library.root, 'builtin-hungry-lamb', 'project.vns.json');
  await fs.mkdir(path.dirname(lambFile), { recursive: true });
  assert.deepEqual((await library.list()).map(item => item.id), ['aihong']);
  const lamb = createProject('饿殍模板');
  await saveProject(lambFile, lamb);
  assert.deepEqual((await library.list()).map(item => item.id), ['aihong', 'builtin:hungry-lamb']);
  assert.ok((await library.list()).every(item => item.available && item.builtin));
  assert.deepEqual(library.identify(lambFile), { id: 'builtin:hungry-lamb' });
  const copy = await library.createProject('饿殍作品', 'builtin:hungry-lamb', root);
  assert.notEqual(copy.project.id, lamb.id);
  const blank = await library.createProject('空白起点', 'blank', root);
  assert.equal(blank.project.assets.length, 0);
  assert.equal(blank.project.extensions, undefined);
  assert.equal(blank.project.nodes.filter(node => node.kind === 'passage').flatMap(node => node.lines).some(line => line.text), false);
});

test('并存的新模板供目录、编辑与新建共同使用，旧版和恢复稿分开保留', async context => {
  const { root, library } = await fixture(context);
  const id = 'builtin:hungry-lamb';
  const originalFile = path.join(library.root, 'builtin-hungry-lamb', 'project.vns.json');
  const revisionFile = path.join(library.root, 'builtin-hungry-lamb@current', 'project.vns.json');
  await saveProject(originalFile, createProject('原模板'));
  const originalBytes = await fs.readFile(originalFile);
  await fs.mkdir(path.dirname(revisionFile));
  assert.equal((await library.open(id)).path, originalFile);
  await saveProject(revisionFile, createProject('新版模板'));
  assert.equal(library.identify(revisionFile)?.id, id);
  assert.deepEqual((await library.list()).filter(item => item.id === id).map(item => item.name), ['新版模板']);
  const revision = await library.open(id);
  assert.equal(revision.path, revisionFile);
  revision.project.version = '2.0.0';
  await saveProject(revisionFile, revision.project);
  assert.equal((await library.createProject('独立作品', id, root)).project.version, '2.0.0');
  await fs.unlink(revisionFile);
  assert.equal((await library.list()).find(item => item.id === id)?.available, false);
  assert.equal((await library.open(id)).project.id, revision.project.id);
  assert.deepEqual(await fs.readFile(originalFile), originalBytes);
});
