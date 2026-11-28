import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import type { ProjectHubInfo, ProjectSession } from '../src/core/bridge';
import { assetFiles, createProject, effectiveUiComponents, type Project } from '../src/core/model';
import { legacyTemplateUiCount } from '../src/core/project-templates';
import { migrateLegacyUiProject } from '../src/core/ui-project-migration';
import { assetSourcePath, parseProject, PROJECT_FILENAME } from '../src/desktop/project-store';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { pageInterfacePng } from './lib/ui-page-interface-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

assert.ok(!installedExecutable, '本专项只使用独立的开发构建。');
const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)));
assert.equal(path.relative(root, await fs.realpath('.')), '', '请从 editor 目录执行。');
let parent = root;
for (const segment of ['artifacts', 'template-ui-upgrade-2026-11-28', 'editor']) {
  parent = path.join(parent, segment);
  await fs.mkdir(parent).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; });
  const stat = await fs.lstat(parent);
  assert.ok(stat.isDirectory() && !stat.isSymbolicLink());
  assert.equal(path.relative(parent, await fs.realpath(parent)), '', '证据路径不能经过重解析点。');
}
const output = await fs.mkdtemp(path.join(parent, 'run-'));
const scratch = path.join(output, 'scratch'), profile = path.join(scratch, 'profile');
const projects = path.join(scratch, 'projects'), content = path.join(scratch, 'content');
const templateName = '作者的旧港湾模板', copyName = '使用新界面创建的工程';
const templateDirectory = path.join(profile, 'templates', 'aihong'), templateFile = path.join(templateDirectory, PROJECT_FILENAME);
const relativeImage = 'assets/harbor.png', imageFile = path.join(templateDirectory, relativeImage);
const image = Buffer.from(pageInterfacePng, 'base64');
const buttonId = 'sail_button', lineId = 'dialogue_caption';
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const dirEntries = async (directory: string) => (await fs.readdir(directory)).sort();
const read = async (file: string) => parseProject(JSON.parse(await fs.readFile(file, 'utf8'))).project;
const sameFile = (left: string | null, right: string) => !!left && path.relative(left, right) === '';
const annotate = (project: Project) => Buffer.from(JSON.stringify(project, null, '\t').replaceAll('\n', '\r\n') + '\r\n\t\n');
const checks: string[] = [], screenshots: string[] = [], errors: string[] = [];
const processes: { pid: number | undefined; exitCode: number | null; signal: string | null }[] = [];
let app: ElectronApplication | undefined, page: Page | undefined, failure = '';
let fixtureRevision: string | undefined;
let actualSource: { path: string; originalSha256: string; afterSha256?: string; legacyCount?: number; mediaFiles?: number } | undefined;

const editor = () => { assert.ok(page); return page; };
const hub = () => editor().getByRole('main', { name: '项目窗口', exact: true });
const dialog = () => editor().getByRole('dialog', { name: '升级模板界面', exact: true });
const card = (name: string) => hub().getByRole('article', { name: `模板 ${name}`, exact: true });
const button = (name: string) => editor().getByRole('button', { name, exact: true });
const upgradeButton = (name: string) => card(name).getByRole('button', { name: '升级界面结构…', exact: true });
const hubInfo = (): Promise<ProjectHubInfo> => editor().evaluate(async (): Promise<ProjectHubInfo> => window.studio!.getProjectHub!());
const current = (): Promise<ProjectSession> => editor().evaluate(async (): Promise<ProjectSession> => window.studio!.getInitial());
const record = (text: string) => { checks.push(text); console.log('通过：' + text); };

async function shot(name: string) {
  const file = name + '.png';
  await editor().screenshot({ path: path.join(output, file) });
  screenshots.push(file);
}

async function open(directory = profile) {
  app = await launchDesktopFixture({ root, profile: directory, projectHub: true });
  page = await app.firstWindow();
  page.setDefaultTimeout(15_000);
  page.on('pageerror', error => errors.push(error.message));
  await expect(hub()).toBeVisible({ timeout: 45_000 });
}

async function close() {
  if (!app) return;
  const running = app, child = running.process();
  if (child.exitCode === null && child.signalCode === null) {
    await running.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows().find(item => !item.webContents.getURL().includes('#'));
      if (!window) throw new Error('主窗口不存在');
      setTimeout(() => window.close(), 100);
    });
    await expect.poll(() => child.exitCode !== null || child.signalCode !== null, { timeout: 20_000 }).toBe(true);
  }
  processes.push({ pid: child.pid, exitCode: child.exitCode, signal: child.signalCode });
  app = undefined; page = undefined;
  assert.equal(child.exitCode, 0);
}

async function showLibrary() {
  await hub().getByRole('button', { name: '模板库', exact: true }).click();
  await expect(hub().getByRole('heading', { name: '管理你的模板', exact: true })).toBeVisible();
}

async function showTemplate(name: string) {
  await card(name).getByRole('button', { name: '打开编辑', exact: true }).click();
  await expect(editor().locator('.project-title strong')).toHaveText(name, { timeout: 45_000 });
  await expect(editor().locator('.template-editing-badge')).toHaveText('模板编辑');
}

async function enterInterface() {
  const problems = button('关闭问题面板');
  if (await problems.isVisible()) await problems.click();
  await editor().locator('.view-tabs').getByRole('button', { name: '界面', exact: true }).click();
  await editor().getByLabel('界面编辑模式').getByRole('button', { name: '设计', exact: true }).click();
}

async function selectObject(project: Project, slot: 'main' | 'say', memberId: string) {
  const components = effectiveUiComponents(project.ui);
  const member = components.find(item => item.id === memberId && item.page === slot);
  const owner = member?.objectId && components.find(item => item.id === member.objectId && item.objectRoot);
  assert.ok(member && owner, `缺少 ${slot} 的对象及组件 ${memberId}`);
  const picker = editor().getByLabel('设计页面', { exact: true });
  await picker.selectOption(slot);
  const tree = editor().getByRole('tree', { name: '界面对象树', exact: true });
  const row = tree.locator(`[data-hierarchy-id=${JSON.stringify(owner.id)}]`);
  await row.locator('.ui-hierarchy-caption').click();
  await expect(row).toHaveAttribute('aria-selected', 'true');
  const memberCard = editor().locator(`.ui-inspector:visible [data-ui-object-component=${JSON.stringify(member.id)}]`);
  await expect(memberCard).toBeVisible();
  await expect(editor().locator('.ui-legacy-page-note')).toHaveCount(0);
  if (member.kind === 'button') {
    await expect(memberCard).not.toContainText('旧式按钮的内置外观');
    await expect(memberCard).not.toContainText('按钮底图与边框');
  }
}

async function returnToLibrary() {
  await button('保存并返回模板库').click();
  await expect(hub().getByRole('heading', { name: '管理你的模板', exact: true })).toBeVisible();
}

async function inspectReadOnlySource(file: string) {
  assert.ok(path.isAbsolute(file) && path.basename(file) === PROJECT_FILENAME, '请提供旧模板项目文件的绝对路径。');
  const input = await fs.lstat(file);
  assert.ok(input.isFile() && !input.isSymbolicLink(), '只读取普通的模板文件。');
  const bytes = await fs.readFile(file);
  actualSource = { path: file, originalSha256: sha256(bytes) };
  const source = parseProject(JSON.parse(bytes.toString('utf8'))).project;
  const { project: candidate, summary } = migrateLegacyUiProject(source, { scope: 'all', includePageMedia: true, skipUnsupported: false });
  assert.ok(summary.canApply && summary.legacyCount > 0, '请在升级真实本机模板前获取本组证据。');
  assert.equal(legacyTemplateUiCount(candidate), 0);
  actualSource.legacyCount = summary.legacyCount;
  const files = new Set<string>();
  candidate.assets = candidate.assets.map(asset => {
    const paths = Object.fromEntries(assetFiles(asset).map(relative => {
      const sourceFile = assetSourcePath(path.dirname(file), asset, relative);
      files.add(sourceFile);
      return [relative, sourceFile];
    }));
    return { ...asset, externalPath: paths[asset.path], externalFiles: paths };
  });
  actualSource.mediaFiles = files.size;
  candidate.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  const actualProfile = path.join(scratch, 'actual-profile');
  const stagedFile = path.join(actualProfile, 'templates', '35a2d670-7b22-4d60-8b82-0cb4a90cbb2a', PROJECT_FILENAME);
  await fs.mkdir(path.dirname(stagedFile), { recursive: true });
  await fs.writeFile(stagedFile, annotate(candidate));
  await open(actualProfile);
  await showLibrary();
  await showTemplate(candidate.name);
  const opened = await current();
  assert.ok(sameFile(opened.path, stagedFile));
  assert.deepEqual(opened.project.nodes, source.nodes);
  assert.equal(legacyTemplateUiCount(opened.project), 0, '实际打开模板后的兼容修复不能重新生成旧控件。');
  await enterInterface();
  const components = effectiveUiComponents(opened.project.ui);
  for (const [slot, kind] of [['main', 'image'], ['say', 'text']] as const) {
    const member = components.find(item => item.page === slot && item.kind === kind && item.objectId && !item.editor?.hidden && components.some(owner => owner.id === item.objectId && owner.objectRoot && !owner.parentId && !owner.editor?.hidden));
    assert.ok(member, `真实模板的 ${slot} 页没有可选的${kind}组件。`);
    await selectObject(opened.project, slot, member.id);
    await shot(slot === 'main' ? '05-actual-title-objects' : '06-actual-dialogue-objects');
  }
  const actualButton = components.find(item => item.page === 'main' && item.kind === 'button' && item.objectId);
  assert.ok(actualButton);
  await selectObject(opened.project, 'main', actualButton.id);
  await shot('07-actual-button-components');
  await close();
  assert.equal(sha256(await fs.readFile(file)), actualSource.originalSha256);
  record('只读迁移实际旧模板，在隔离编辑器中打开标题和对话对象及组件；原模板字节未动。');
}

try {
  const temporary = path.join(scratch, 'temp');
  await Promise.all([projects, path.join(content, 'templates'), path.join(content, 'extensions'), path.dirname(imageFile), temporary].map(directory => fs.mkdir(directory, { recursive: true })));
  Object.assign(process.env, { VNS_CONTENT_ROOT: content, VNS_TEST_ROOT: projects, TEMP: temporary, TMP: temporary });
  const fixture = createProject(templateName);
  fixture.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  const passage = fixture.nodes.find(node => node.kind === 'passage'); assert.ok(passage);
  passage.lines[0].text = '这句是作者保留的开场。';
  fixture.variables.push({ id: 'author_score', name: '作者积分', type: 'number', initial: 42, persistent: false });
  fixture.assets.push({ id: 'harbor', name: '作者的港湾图', kind: 'image', category: 'ui', path: relativeImage, width: 1, height: 1 });
  fixture.ui.pages = { main: { layout: 'custom' }, say: { layout: 'custom' } };
  fixture.ui.components = [
    { id: buttonId, name: '图文启程按钮', kind: 'button', page: 'main', text: '启程', assetId: 'harbor', action: 'start', x: .2, y: .3, width: .4, height: .1 },
    { id: lineId, name: '对白正文', kind: 'text', page: 'say', text: '', binding: 'dialogue', x: .1, y: .8, width: .8, height: .1 },
  ];
  const original = annotate(fixture), previous = annotate({ ...fixture, version: '0.9.0' });
  fixtureRevision = sha256(original);
  const backup = `${templateFile}.before-ui-objects-${fixtureRevision}.json`;
  await fs.writeFile(templateFile, original);
  await fs.writeFile(templateFile + '.previous', previous);
  await fs.writeFile(imageFile, image);
  const initialEntries = await dirEntries(templateDirectory), initialMtime = (await fs.stat(templateFile)).mtimeMs;

  await open();
  const info = (await hubInfo()).templates.find(item => item.id === 'aihong');
  assert.ok(info?.customized && info.available && !info.builtin);
  assert.equal(info.legacyUiCount, 2);
  await showLibrary();
  await expect(card(templateName)).toContainText('旧版控件 2 个');
  await upgradeButton(templateName).click();
  await expect(dialog().getByRole('status')).toContainText('旧版控件 2 个');
  await expect(dialog().getByRole('status')).toContainText('拆分图文按钮 1 个');
  await expect(dialog().getByRole('status')).toContainText('转换其他控件 1 个');
  await shot('01-preview');
  await dialog().getByRole('button', { name: '取消', exact: true }).click();
  await expect(dialog()).toHaveCount(0);
  assert.deepEqual(await dirEntries(templateDirectory), initialEntries);
  assert.equal((await fs.stat(templateFile)).mtimeMs, initialMtime);
  assert.deepEqual(await fs.readFile(templateFile), original);
  assert.deepEqual(await fs.readFile(templateFile + '.previous'), previous);
  assert.deepEqual(await fs.readFile(imageFile), image);
  record('模板卡提示旧版控件，预览显示拆分数量，取消后主文件、旧备份和素材都没有写入。');

  await upgradeButton(templateName).click();
  await dialog().getByRole('button', { name: '备份并升级', exact: true }).click();
  await expect(editor().locator('.project-title strong')).toHaveText(templateName, { timeout: 45_000 });
  await expect(editor().locator('.template-editing-badge')).toHaveText('模板编辑');
  const session = await current();
  const upgraded = await read(templateFile);
  assert.ok(sameFile(session.path, templateFile));
  assert.deepEqual(session.template, { id: 'aihong' });
  assert.ok(session.compatibilityNotice?.includes(backup));
  assert.equal(upgraded.id, fixture.id);
  assert.equal(legacyTemplateUiCount(upgraded), 0);
  assert.deepEqual(upgraded.nodes, fixture.nodes);
  assert.deepEqual(upgraded.variables, fixture.variables);
  assert.deepEqual(upgraded.assets, fixture.assets);
  assert.deepEqual(await fs.readFile(backup), original);
  assert.deepEqual(await fs.readFile(templateFile + '.previous'), previous);
  assert.deepEqual(await fs.readFile(imageFile), image);
  await enterInterface();
  await selectObject(upgraded, 'main', buttonId);
  await shot('02-upgraded-title');
  record('确认升级先备份原始字节，保留作者剧情、变量、素材及旧恢复副本，打开后的标题页能选到对象与组件。');

  await button('作品设置').click();
  const settings = editor().getByRole('dialog', { name: '作品设置', exact: true });
  await settings.getByLabel('版本', { exact: true }).fill('2.1.0');
  await settings.getByRole('button', { name: '完成', exact: true }).click();
  await button('保存模板').click();
  await expect.poll(async () => (await read(templateFile)).version).toBe('2.1.0');
  await returnToLibrary();
  await expect(upgradeButton(templateName)).toHaveCount(0);
  await close();
  await open();
  assert.equal((await hubInfo()).templates.find(item => item.id === 'aihong')?.legacyUiCount ?? 0, 0);
  await showLibrary();
  await expect(card(templateName)).not.toContainText('旧版控件');
  await showTemplate(templateName);
  const reopened = (await current()).project;
  assert.equal(reopened.version, '2.1.0');
  assert.deepEqual(reopened.ui, upgraded.ui);
  await enterInterface();
  await selectObject(reopened, 'say', lineId);
  await shot('03-reopened-dialogue');
  assert.deepEqual(await fs.readFile(backup), original);
  record('普通保存后正常退出并重启，升级提示消失，版本及对话页对象结构保留，升级备份仍为原字节。');

  await returnToLibrary();
  await hub().getByRole('button', { name: '新建项目', exact: true }).click();
  const source = hub().getByRole('group', { name: '选择项目模板', exact: true }).getByRole('button').filter({ hasText: templateName });
  await expect(source).not.toContainText('旧版控件');
  await source.click();
  await hub().getByLabel('新项目名称', { exact: true }).fill(copyName);
  await hub().getByLabel('新项目保存位置', { exact: true }).fill(projects);
  const beforeCopy = await fs.readFile(templateFile);
  await hub().getByRole('button', { name: '创建并打开项目', exact: true }).click();
  await expect(editor().locator('.project-title strong')).toHaveText(copyName, { timeout: 45_000 });
  await expect(editor().locator('.template-editing-badge')).toHaveCount(0);
  const copyFile = path.join(projects, copyName, PROJECT_FILENAME), copy = await read(copyFile);
  assert.notEqual(copy.id, upgraded.id);
  assert.equal(copy.version, '2.1.0');
  assert.equal(legacyTemplateUiCount(copy), 0);
  assert.deepEqual(copy.ui, reopened.ui);
  assert.deepEqual(copy.nodes, reopened.nodes);
  assert.deepEqual(copy.variables, reopened.variables);
  const copiedAsset = copy.assets.find(asset => asset.id === 'harbor'); assert.ok(copiedAsset);
  assert.ok(!copiedAsset.externalPath && !copiedAsset.externalFiles);
  assert.deepEqual(await fs.readFile(path.join(path.dirname(copyFile), copiedAsset.path)), image);
  assert.deepEqual(await fs.readFile(templateFile), beforeCopy);
  assert.deepEqual(await fs.readFile(imageFile), image);
  await shot('04-new-project');
  await close();
  record('在项目窗口选择已升级模板创建独立工程，使用保存的新版本和对象结构，独立复制素材，不回写模板。');

  if (process.env.VNS_TEMPLATE_UI_SOURCE) await inspectReadOnlySource(process.env.VNS_TEMPLATE_UI_SOURCE);
  assert.deepEqual(errors, []);
} catch (error) {
  failure = error instanceof Error ? error.stack ?? error.message : String(error);
  if (page && !page.isClosed()) await shot('failure').catch(() => undefined);
} finally {
  if (app) await close().catch(error => { failure += '\n关闭失败：' + String(error); });
  if (actualSource) {
    const source = actualSource;
    await fs.readFile(source.path).then(bytes => {
      source.afterSha256 = sha256(bytes);
      assert.equal(source.afterSha256, source.originalSha256);
    }).catch(error => { failure += '\n实际模板只读校验失败：' + String(error); });
  }
  const cleanup = app ? { removed: [], absent: [], errors: [{ path: scratch, error: '进程未结束，保留现场。' }] }
    : await cleanVerificationDirectories(output, ['scratch']).catch(error => ({ removed: [], absent: [], errors: [{ path: scratch, error: String(error) }] }));
  const report = { success: !failure && errors.length === 0 && cleanup.errors.length === 0, checks, screenshots, errors, failure, processes, cleanup, fixtureRevision, actualSource };
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ report: path.join(output, 'report.json'), success: report.success, checks: checks.length }));
  if (!report.success) process.exitCode = 1;
}
