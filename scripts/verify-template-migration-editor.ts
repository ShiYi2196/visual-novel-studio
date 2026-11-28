import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { samePage, visiblePage } from '../src/core/extension-pages';
import { createProject } from '../src/core/model';
import { extensionManifestFile } from '../src/desktop/extension-library';
import { autosaveProject, saveProject } from '../src/desktop/project-store';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { stageRetiredLocalTemplate } from './lib/retired-template-fixtures';
import { openStoryMode } from './lib/story-workspace';
import { assertMigrationSourcesUnchanged, assertNeutralProject, createMigrationRun, emptyMigrationContent, migrationDigest, migrationWorkData,
  neutralMigrationContent, neutralPackageId, neutralTemplateId, neutralTemplateSlug, readMigrationProject } from './lib/template-migration-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const { root, output, scratch } = await createMigrationRun('desktop');
const checks: string[] = [], errors: string[] = [], screenshots: string[] = [], renderers = new Set<string>();
const evidence: Record<string, unknown> = {};
const previousContent = process.env.VNS_CONTENT_ROOT;
let app: ElectronApplication | undefined, page: Page | undefined, extensionPage: Page | undefined, phase = '准备隔离内容根', failure = '';
const record = (message: string) => { checks.push(message); console.log('通过：' + message); };
const button = (name: string) => page!.getByRole('button', { name, exact: true });
const current = () => page!.evaluate(() => window.studio!.getInitial());
const hub = () => page!.evaluate(() => window.studio!.getProjectHub!());
const manager = () => extensionPage!.getByRole('dialog', { name: '扩展', exact: true });
const browser = () => manager().getByRole('region', { name: '扩展列表', exact: true });
const detail = () => manager().getByRole('region', { name: '扩展详情', exact: true });
const review = () => manager().getByRole('region', { name: '影响预览', exact: true });
const templateCard = (name: string) => page!.getByRole('article', { name: '模板 ' + name, exact: true });
const extensionCard = () => browser().locator(`[data-extension-id="${neutralPackageId}"]`);

async function shot(name: string, surface = page!) {
  await surface.screenshot({ path: path.join(output, name + '.png') }); screenshots.push(name + '.png');
}

async function open(content: string, profile: string, projectFile?: string) {
  assert.equal(app, undefined);
  process.env.VNS_CONTENT_ROOT = content;
  app = await launchDesktopFixture({ root, profile, projectFile, projectHub: !projectFile });
  page = await app.firstWindow(); page.setDefaultTimeout(15_000); page.on('pageerror', error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; window.setContentSize(1440, 960); window.webContents.setBackgroundThrottling(false); });
  if (projectFile) await expect(page.locator('.project-title strong')).toBeVisible({ timeout: 60_000 });
  else await expect(page.getByRole('main', { name: '项目窗口', exact: true })).toBeVisible({ timeout: 60_000 });
  assert.equal(path.resolve(fileURLToPath(page.url())), path.join(root, 'dist/index.html'));
  assert.equal(path.resolve(await app.evaluate(() => process.env.VNS_CONTENT_ROOT!)), path.resolve(content));
  for (const source of await page.locator('script[type="module"][src]').evaluateAll(nodes => nodes.map(node => (node as HTMLScriptElement).src))) renderers.add(path.posix.basename(source));
}

async function close() {
  if (!app) return;
  const child = app.process(); await app.close();
  await expect.poll(() => child.exitCode !== null || child.signalCode !== null).toBe(true);
  app = undefined; page = undefined; extensionPage = undefined;
}

async function setting(label: string, value: string) {
  await button('作品设置').click();
  await page!.getByRole('dialog', { name: '作品设置', exact: true }).getByLabel(label, { exact: true }).fill(value);
  await button('完成').click();
}

async function enterHub() {
  if (!await page!.getByRole('main', { name: '项目窗口', exact: true }).isVisible()) await button('项目窗口').click();
  await expect(page!.getByRole('main', { name: '项目窗口', exact: true })).toBeVisible();
}

async function createWork(templateName: string, name: string, destination: string) {
  await enterHub();
  await page!.getByRole('navigation', { name: '项目操作', exact: true }).getByRole('button', { name: '新建项目', exact: true }).click();
  await page!.getByRole('group', { name: '选择项目模板', exact: true }).getByRole('button').filter({ has: page!.getByText(templateName, { exact: true }) }).click();
  await page!.getByLabel('新项目名称', { exact: true }).fill(name);
  await page!.getByLabel('新项目保存位置', { exact: true }).fill(destination);
  await button('创建并打开项目').click();
  await expect(page!.locator('.project-title strong')).toHaveText(name, { timeout: 90_000 });
  return path.join(destination, name, 'project.vns.json');
}

async function editAndSave(marker: string) {
  await openStoryMode(page!, 'text');
  await page!.getByLabel('中文文本剧本', { exact: true }).fill(`# 章节：验收章节\n# 小章节：车站\n@开始\n# 段落：来信\n旁白：${marker}`);
  await button('保存工程').click(); await expect(page!.locator('.dirty-dot')).toHaveCount(0, { timeout: 45_000 });
}

async function openExtensions() {
  const opened = app!.waitForEvent('window', { predicate: candidate => candidate !== page });
  await button('扩展').click(); extensionPage = await opened;
  await extensionPage.waitForURL('**#extensions'); extensionPage.setDefaultTimeout(15_000);
  extensionPage.on('pageerror', error => errors.push(error.message));
  await expect(manager()).toBeVisible(); await expect(browser()).toBeVisible();
  await expect(browser().locator('.extension-catalog-heading')).not.toContainText('正在读取');
}

async function confirm(name: string) {
  await expect(review()).toBeVisible();
  const submit = review().getByRole('button', { name, exact: true });
  await expect(submit).toBeEnabled(); await submit.click(); await expect(review()).toBeHidden();
}

async function saveTemplateAndReturn() {
  await button('保存并返回模板库').click();
  await expect(page!.getByRole('heading', { name: '管理你的模板', exact: true })).toBeVisible();
}

try {
  const neutral = await neutralMigrationContent(scratch), empty = await emptyMigrationContent(scratch);
  const profile = path.join(scratch, 'neutral-profile'), projects = path.join(scratch, 'projects');
  evidence.content = { root: neutral.content, fixtureFiles: neutral.files, emptyRoot: empty, sourceHashes: Object.fromEntries(neutral.hashes) };
  await open(neutral.content, profile); assert.deepEqual((await hub()).templates, []); await close();
  const localDirectory = await stageRetiredLocalTemplate(root, path.join(profile, 'templates'), neutralTemplateSlug);
  await open(neutral.content, profile);
  const catalog = (await hub()).templates;
  assert.deepEqual(catalog.map(item => item.id), [neutralTemplateId]);
  const offered = catalog[0]; assert.ok(offered.available && offered.customized && !offered.builtin);
  await shot('01-neutral-template-only');
  record('隔离内容根没有随附模板或扩展；放入以前保存的中性模板后，仅在本机模板列表可见。');

  phase = '中性模板编辑保存重开';
  await button('模板库').click(); await templateCard(offered.name).getByRole('button', { name: '打开编辑', exact: true }).click();
  await expect(page!.locator('.template-editing-badge')).toBeVisible();
  const editable = await current(); assert.equal(editable.template?.id, neutralTemplateId); assert.ok(editable.path);
  assert.equal(path.dirname(path.resolve(editable.path)), path.resolve(localDirectory));
  await setting('版本', '2.6.25'); await saveTemplateAndReturn();
  await expect(templateCard(offered.name)).toContainText('我的模板');
  const savedTemplate = await readMigrationProject(editable.path); assert.equal(savedTemplate.version, '2.6.25');
  await close(); await open(neutral.content, profile); await button('模板库').click();
  await templateCard(offered.name).getByRole('button', { name: '打开编辑', exact: true }).click();
  await expect(page!.locator('.template-editing-badge')).toBeVisible();
  const reopenedTemplate = await current();
  assert.equal(reopenedTemplate.project.id, savedTemplate.id); assert.equal(reopenedTemplate.project.version, '2.6.25');
  assert.equal(reopenedTemplate.template?.id, neutralTemplateId); await saveTemplateAndReturn();
  const neutralFile = await createWork(offered.name, '从中性模板建立的作品', projects);
  const copied = await readMigrationProject(neutralFile); assert.notEqual(copied.id, savedTemplate.id);
  assert.equal(copied.version, '2.6.25'); assertNeutralProject(copied);
  await editAndSave('中性模板创建后，保存与重开都保留这句原创台词。');
  const edited = await readMigrationProject(neutralFile); assert.deepEqual(edited.ui, copied.ui);
  await close(); await open(neutral.content, profile, neutralFile);
  await openStoryMode(page!, 'text');
  await expect(page!.getByLabel('中文文本剧本', { exact: true })).toHaveValue(/保存与重开都保留这句原创台词/);
  assert.equal((await current()).project.id, copied.id); await shot('02-neutral-edited-reopened');
  evidence.neutralTemplate = { sourceId: neutral.template.id, localId: savedTemplate.id, projectId: copied.id, version: edited.version, templateFile: editable.path, projectFile: neutralFile };
  record('中性模板建立本机副本后可编辑、保存和重开；新建作品获得独立编号并继承本机修改，编辑后的台词与界面重开仍保留。');

  phase = '中性扩展列表添加采用恢复';
  const recipientFile = await createWork('空白项目', '中性扩展接收作品', projects);
  const original = await readMigrationProject(recipientFile);
  assert.deepEqual(original.extensions?.installed ?? [], []); assert.equal(original.assets.length, 0);
  await openExtensions();
  await expect(browser().locator('.extension-card')).toHaveCount(0);
  await app!.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, path.join(neutral.packageDirectory, extensionManifestFile));
  await manager().getByRole('button', { name: '选择本地扩展…', exact: true }).click();
  await expect(extensionCard()).toBeVisible();
  assert.deepEqual(await browser().locator('.extension-card').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-extension-id'))), [neutralPackageId]);
  await shot('03-neutral-extension-list', extensionPage); await extensionCard().click(); await expect(detail()).toBeVisible();
  await detail().getByRole('button', { name: '添加到项目', exact: true }).click(); await confirm('确认添加');
  const installed = await readMigrationProject(recipientFile), packageRecord = installed.extensions?.installed.find(item => item.id === neutralPackageId);
  assert.ok(packageRecord); assert.deepEqual(installed.extensions!.installed.map(item => item.id), [neutralPackageId]);
  assert.deepEqual(migrationWorkData(installed), migrationWorkData(original));
  const pages = packageRecord.resources.filter(item => item.kind === 'page'); assert.ok(pages.length > 0, '中性扩展需要至少提供一张可采用页面。');
  for (const resource of pages) {
    assert.ok(samePage(visiblePage(installed, 'base', resource.slot), visiblePage(original, 'base', resource.slot)));
    await detail().locator(`[data-extension-resource="${resource.id}"]`).getByRole('button', { name: /^用作/ }).click(); await confirm('确认采用');
    const adopted = await readMigrationProject(recipientFile);
    assert.ok(adopted.extensions?.adoptions.some(item => item.packageId === neutralPackageId && item.resourceId === resource.id));
    assert.ok(samePage(visiblePage(adopted, 'base', resource.slot), resource.baseline), '采用后页面不符：' + resource.slot);
    assert.deepEqual(migrationWorkData(adopted), migrationWorkData(original));
  }
  await shot('04-neutral-pages-adopted', extensionPage); await close(); await open(neutral.content, profile, recipientFile);
  await openExtensions(); await manager().getByRole('button', { name: '本项目使用', exact: true }).click();
  await extensionCard().click();
  const reopened = await readMigrationProject(recipientFile); assert.equal(reopened.extensions?.adoptions.length, pages.length);
  for (const resource of [...pages].reverse()) {
    await detail().locator(`[data-extension-resource="${resource.id}"]`).getByRole('button', { name: /^恢复原/ }).click(); await confirm('确认恢复');
    assert.ok(samePage(visiblePage(await readMigrationProject(recipientFile), 'base', resource.slot), visiblePage(original, 'base', resource.slot)));
  }
  const restored = await readMigrationProject(recipientFile); assert.deepEqual(restored.extensions?.adoptions, []);
  assert.deepEqual(migrationWorkData(restored), migrationWorkData(original)); assert.deepEqual(restored.ui, original.ui);
  evidence.extension = { manifest: neutral.source.manifest, pages: pages.map(resource => ({ id: resource.id, slot: resource.slot })), recipientId: restored.id };
  await shot('05-neutral-pages-restored', extensionPage); await close();
  record('手动导入的退役中性包可在本机列表添加；每张页面逐一采用、保存重开和恢复，接收方剧情、编号与原界面均保持。');

  phase = '无任何内容包的空白工程';
  const emptyProfile = path.join(scratch, 'empty-profile'); await open(empty, emptyProfile);
  assert.deepEqual((await hub()).templates, []);
  const blankFile = await createWork('空白项目', '完全无包的空白作品', projects);
  const blank = await readMigrationProject(blankFile); assert.equal(blank.assets.length, 0); assert.deepEqual(blank.extensions?.installed ?? [], []);
  await openExtensions(); await expect(browser().locator('.extension-card')).toHaveCount(0);
  await expect(browser().getByRole('heading', { name: '本机暂无可用扩展', exact: true })).toBeVisible(); await shot('06-empty-content-catalog', extensionPage);
  await manager().getByRole('button', { name: '关闭扩展', exact: true }).click();
  await editAndSave('没有任何内置模板或扩展，也可以正常创作。');
  await close(); await open(empty, emptyProfile, blankFile); await openStoryMode(page!, 'text');
  await expect(page!.getByLabel('中文文本剧本', { exact: true })).toHaveValue(/没有任何内置模板或扩展/);
  assert.equal((await current()).project.id, blank.id); assert.deepEqual((await readMigrationProject(blankFile)).extensions?.installed ?? [], []);
  await shot('07-empty-content-reopened'); await close();
  record('templates 与 extensions 都为空时仍可建立空白作品、编辑保存和重开，扩展列表正确显示空态且没有自动装包。');

  phase = '旧本机模板与恢复草稿';
  const legacyProfile = path.join(scratch, 'legacy-profile'), legacyFile = path.join(legacyProfile, 'templates/aihong/project.vns.json');
  const legacy = createProject('旧本机模板的自定义名称'); legacy.id = 'qa_migration_legacy_local'; legacy.version = '6.2.1';
  legacy.variables.push({ id: 'qa_migration_legacy_value', name: '旧模板作者参数', type: 'number', initial: 37, persistent: true });
  const passage = legacy.nodes.find(node => node.kind === 'passage'); assert.ok(passage?.kind === 'passage');
  passage.lines[0].text = '这是本机旧模板已经保存的作者改稿。';
  legacy.ui.components.push({ id: 'qa_legacy_title', page: 'main', kind: 'text', name: '旧模板自制标题', text: '作者保存的标题', x: .1, y: .1, width: .7, height: .1 });
  await saveProject(legacyFile, legacy);
  const legacySaved = await readMigrationProject(legacyFile), savedHash = await migrationDigest(legacyFile), recoveryBase = structuredClone(legacySaved);
  recoveryBase.version = '6.2.2';
  const recoveryPassage = recoveryBase.nodes.find(node => node.kind === 'passage'); assert.ok(recoveryPassage?.kind === 'passage');
  recoveryPassage.lines[0].text = '关闭前尚未保存的旧模板剧情修改。';
  const draft = structuredClone(recoveryBase);
  draft.ui.components.find(component => component.id === 'qa_legacy_title')!.text = '尚未保存的旧模板界面草稿';
  await fs.utimes(legacyFile, new Date(Date.now() - 5000), new Date(Date.now() - 5000));
  await autosaveProject(legacyFile, recoveryBase, true, { uiDraft: draft, projectDirty: true });
  await open(neutral.content, legacyProfile); const legacyInfo = (await hub()).templates.find(item => item.id === 'aihong');
  assert.ok(legacyInfo?.available && legacyInfo.customized); assert.equal(legacyInfo.name, legacy.name);
  const fromSavedFile = await createWork(legacy.name, '从旧本机保存版本新建', projects);
  const fromSaved = await readMigrationProject(fromSavedFile); assert.notEqual(fromSaved.id, legacy.id);
  assert.equal(fromSaved.version, legacy.version); assert.equal(fromSaved.ui.components.find(component => component.id === 'qa_legacy_title')?.text, '作者保存的标题');
  assert.deepEqual(fromSaved.extensions?.installed ?? [], []); assert.equal(await migrationDigest(legacyFile), savedHash);
  await enterHub(); await button('模板库').click(); await templateCard(legacy.name).getByRole('button', { name: '打开编辑', exact: true }).click();
  await expect(page!.locator('.template-editing-badge')).toBeVisible(); const recovered = await current();
  assert.equal(recovered.template?.id, 'aihong'); assert.equal(recovered.project.id, legacy.id); assert.equal(recovered.recovered, true);
  assert.equal(recovered.recoveredProjectDirty, true); assert.deepEqual(recovered.project, recoveryBase);
  assert.equal(recovered.uiDraft?.ui.components.find(component => component.id === 'qa_legacy_title')?.text, '尚未保存的旧模板界面草稿');
  await page!.locator('[data-workspace-tab="ui"]').click();
  await page!.getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '设计', exact: true }).click();
  await page!.getByLabel('设计页面', { exact: true }).selectOption('main'); await page!.locator('[data-hierarchy-id="qa_legacy_title"]').click();
  await expect(page!.getByLabel('文字', { exact: true })).toHaveValue('尚未保存的旧模板界面草稿'); await shot('08-legacy-ui-draft-recovered');
  await button('保存界面').click(); await expect(page!.locator('.dirty-dot')).toHaveCount(0, { timeout: 45_000 });
  const legacyAfter = await readMigrationProject(legacyFile);
  assert.equal(legacyAfter.id, legacy.id); assert.equal(legacyAfter.version, recoveryBase.version); assert.deepEqual(legacyAfter.nodes, recoveryBase.nodes);
  assert.deepEqual(legacyAfter.variables, legacySaved.variables); assert.deepEqual(legacyAfter.extensions?.installed ?? [], []);
  assert.equal(legacyAfter.ui.components.find(component => component.id === 'qa_legacy_title')?.text, '尚未保存的旧模板界面草稿');
  await close(); await open(neutral.content, legacyProfile, legacyFile);
  const legacyReopened = await current(); assert.equal(legacyReopened.template?.id, 'aihong'); assert.equal(legacyReopened.project.id, legacy.id);
  assert.deepEqual(legacyReopened.project, legacyAfter); assert.equal(legacyReopened.uiDraft, undefined);
  evidence.legacy = { templateId: legacyReopened.template?.id, projectId: legacyAfter.id, version: legacyAfter.version, variable: legacyAfter.variables[0], savedHash, copiedProjectId: fromSaved.id, recoveredDraft: true, automaticPackages: legacyAfter.extensions?.installed ?? [] };
  await shot('09-legacy-saved-reopened'); await close();
  record('没有内置哀鸿目录时仍优先使用旧本机 aihong 模板；新建取已保存内容，编辑可同时恢复剧情修改与界面草稿，保存重开保持旧编号、作者修改与参数且不自动安装扩展。');

  await assertMigrationSourcesUnchanged(neutral.hashes); assert.deepEqual(errors, []);
  record('中性来源模板和扩展全部文件哈希不变，桌面没有未处理的页面脚本错误。'); phase = '完成';
} catch (error) {
  failure = error instanceof Error ? error.stack ?? error.message : String(error); process.exitCode = 1;
  if (page && !page.isClosed()) await shot('failure').catch(() => undefined);
} finally {
  try { await close(); } catch (error) { failure += '\n' + String(error); process.exitCode = 1; }
  if (previousContent === undefined) delete process.env.VNS_CONTENT_ROOT; else process.env.VNS_CONTENT_ROOT = previousContent;
  const cleanup = await cleanVerificationDirectories(output, ['scratch']); if (cleanup.errors.length) process.exitCode = 1;
  const report = { status: !failure && !cleanup.errors.length ? 'passed' : 'failed', phase, failure, checks, errors, screenshots, renderers: [...renderers], evidence, cleanup };
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify({ output, ...report }, null, 2));
}
