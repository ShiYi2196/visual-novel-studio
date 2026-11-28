import assert from 'node:assert/strict';
import { openExtensionDisclosure } from './lib/extension-disclosure';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import type { ExtensionMetadata, ExtensionSelection } from '../src/core/extension-authoring';
import type { ExtensionSource } from '../src/core/extension-package';
import type { ExtensionOrigin } from '../src/core/extension-state';
import { pageName } from '../src/core/extension-pages';
import { extensionThemeIds, extensionThemeNames } from '../src/core/extension-theme';
import type { Project } from '../src/core/model';
import { exportExtension } from '../src/desktop/extension-export';
import { readExtensionFolder } from '../src/desktop/extension-library';
import { parseProject, saveProject } from '../src/desktop/project-store';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import {
  assertProvenanceAdopted, assertProvenancePackage, assertProvenanceSources, cleanProvenanceScratch, createProvenanceAuthor, createProvenanceRecipient, createProvenanceRun,
  originFields, provenanceDigest, provenanceGraphName, provenanceMetadata, provenanceNarrative, provenancePages, provenanceSaveInputName, provenanceSelection,
  provenanceStyleName, provenanceThemes,
} from './lib/extension-provenance-fixture';

if (installedExecutable) throw new Error('来源继承桌面验收仅使用隔离的源码开发构建。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const { output, scratch } = await createProvenanceRun(root, 'editor');
const authorFile = path.join(scratch, 'author/project.vns.json');
const middleFile = path.join(scratch, 'middle/project.vns.json');
const recipientFile = path.join(scratch, 'recipient/project.vns.json');
const packages = path.join(scratch, 'packages');
const previousContentRoot = process.env.VNS_CONTENT_ROOT;
const checks: string[] = [], screenshots: string[] = [], rendererErrors: string[] = [];
const renderers = new Set<string>(), sourceHashes = new Map<string, string>();
const processes: { pid?: number; exited: boolean; forced?: boolean }[] = [];
const evidence: Record<string, unknown> = {};
let app: ElectronApplication | undefined, page: Page | undefined, phase = '准备隔离工程', failure = '';

const read = async (file: string) => parseProject(JSON.parse(await fs.readFile(file, 'utf8'))).project;
const button = (scope: Locator, name: string) => scope.getByRole('button', { name, exact: true });
const record = (message: string) => { checks.push(message); console.log('通过：' + message); };
const choose = (file: string) => app!.evaluate(({ dialog }, selected) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selected] }); }, file);

async function shot(name: string) {
  const filename = name + '.png';
  await page!.screenshot({ path: path.join(output, filename) }); screenshots.push(filename);
}

async function rememberSource(file: string) { sourceHashes.set(file, await provenanceDigest(file)); }

async function rememberPackage(folder: string) {
  for (const name of ['extension.vns.json', 'project.vns.json']) await rememberSource(path.join(folder, name));
}

async function assertSourcesUntouched() {
  for (const [file, hash] of sourceHashes) assert.equal(await provenanceDigest(file), hash, '制作和安装不得改动来源原稿：' + file);
}

async function openEditor(file: string, profile: string, name: string) {
  app = await launchDesktopFixture({ root, profile: path.join(scratch, profile), projectFile: file, devUrl: '' });
  processes.push({ pid: app.process().pid, exited: false });
  page = await app.firstWindow(); page.setDefaultTimeout(15_000);
  page.on('pageerror', error => rendererErrors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (window.isMaximized()) window.unmaximize();
    window.setContentSize(1600, 1000); window.webContents.setBackgroundThrottling(false);
  });
  await expect(page.locator('.project-title strong')).toHaveText(name, { timeout: 45_000 });
  assert.equal(path.resolve(fileURLToPath(page.url())), path.join(root, 'dist/index.html'));
  for (const source of await page.locator('script[type="module"][src]').evaluateAll(nodes => nodes.map(node => (node as HTMLScriptElement).src))) renderers.add(path.posix.basename(source));
}

async function closeEditor() {
  if (!app) return;
  const owned = app, child = owned.process(), processRecord = processes.find(item => item.pid === child.pid)!;
  app = undefined; page = undefined;
  const exited = () => child.exitCode !== null || child.signalCode !== null;
  try { await owned.close(); await expect.poll(exited, { timeout: 15_000 }).toBe(true); }
  catch (error) {
    if (!exited()) { processRecord.forced = true; child.kill(); await expect.poll(exited, { timeout: 15_000 }).toBe(true); }
    throw error;
  } finally { processRecord.exited = exited(); }
}

async function openManager() {
  const manager = page!.getByRole('dialog', { name: '扩展', exact: true });
  if (!await manager.isVisible()) await page!.getByRole('button', { name: '扩展', exact: true }).click();
  await expect(manager).toBeVisible(); return manager;
}

async function sourcePreview(scope: Locator, expected: readonly ExtensionOrigin[], name: string) {
  const sources = scope.locator('[aria-label="内容来源"]');
  await expect(sources).toHaveCount(1); await expect(sources).toBeVisible();
  await expect(sources.locator('[data-extension-source]')).toHaveCount(expected.length);
  for (const source of expected) for (const value of [source.id, source.name, source.version, source.author, source.license]) await expect(sources).toContainText(value);
  if (!expected.some(source => source.id === provenanceMetadata.unrelated.id)) for (const value of [provenanceMetadata.unrelated.name, provenanceMetadata.unrelated.author, provenanceMetadata.unrelated.license]) await expect(sources).not.toContainText(value);
  evidence[name] = await sources.innerText();
  await sources.scrollIntoViewIfNeeded();
}

async function prepareAuthor(metadata: ExtensionMetadata, selection: ExtensionSelection, project: Project) {
  const manager = await openManager(); await button(manager, '制作扩展…').click();
  const form = page!.getByRole('dialog', { name: '制作扩展', exact: true }); await expect(form).toBeVisible();
  for (const [name, value] of [['扩展名称', metadata.name], ['作者', metadata.author], ['许可', metadata.license], ['简介', metadata.description ?? '']]) await form.getByLabel(name, { exact: true }).fill(value);
  const advanced = form.locator('details.extension-author-advanced');
  if (!await advanced.evaluate(element => (element as HTMLDetailsElement).open)) await advanced.locator(':scope > summary').click();
  await form.getByLabel('扩展编号', { exact: true }).fill(metadata.id);
  await form.getByLabel('版本号', { exact: true }).fill(metadata.version);
  const pageChoices = form.locator('.extension-author-items[aria-label="要分享的页面"]');
  for (const slot of selection.pages) await pageChoices.getByRole('checkbox', { name: new RegExp(pageName(slot)) }).check();
  for (const slot of selection.themes ?? []) await form.locator(`[data-extension-theme-choice="${slot}"]`).check();
  for (const graphId of selection.blueprints) {
    const graph = project.blueprints.find(item => item.id === graphId); assert.ok(graph);
    await form.getByRole('group', { name: '要分享的蓝图', exact: true }).getByRole('checkbox', { name: graph.name, exact: true }).check();
  }
  for (const presetId of selection.flowStyles ?? []) await form.locator(`[data-extension-flow-style-choice="${presetId}"]`).check();
  await expect(form.locator('input[type="checkbox"]:checked')).toHaveCount(6);
  await expect(pageChoices).toContainText('系统默认内容');
  await expect(pageChoices).toContainText('演出区域');
  await expect(pageChoices).toContainText('页面接口');
  await button(form, '检查内容').click();
  const review = form.getByRole('region', { name: '导出预览', exact: true }); await expect(review).toBeVisible();
  await expect(button(form, '选择文件夹并保存')).toBeEnabled();
  await expect(review.locator('[data-extension-theme-preview="dialogueHeight"]')).toContainText('45%');
  await expect(review.locator('[data-extension-theme-preview="dialogueOpacity"]')).toContainText('0%');
  const saveContract = review.locator('[data-extension-page-contract="page_save"]');
  if (await saveContract.getAttribute('open') === null) await saveContract.locator(':scope > summary').click();
  await expect(saveContract.locator('[data-extension-page-inputs]')).toContainText(provenanceSaveInputName);
  return { form, review };
}

async function createWithUi(file: string, metadata: ExtensionMetadata, expected: readonly ExtensionOrigin[], name: string, cancelPreview = false) {
  const project = await read(file), selection = provenanceSelection(project), before = await fs.readFile(file);
  const existingFolders = await fs.readdir(packages);
  let { form, review } = await prepareAuthor(metadata, selection, project);
  await sourcePreview(review, expected, name + 'Sources'); await shot(name + '-制作预览');
  if (cancelPreview) {
    await button(form, '关闭制作扩展').click(); await expect(form).toBeHidden();
    assert.deepEqual(await fs.readFile(file), before); assert.deepEqual(await fs.readdir(packages), existingFolders);
    record(metadata.name + '的制作预览可取消，工程字节和输出目录均不变。');
    ({ form, review } = await prepareAuthor(metadata, selection, project));
    await sourcePreview(review, expected, name + 'ConfirmedSources');
  }
  await choose(packages); await button(form, '选择文件夹并保存').click();
  await expect(form.getByRole('heading', { name: '扩展已保存', exact: true })).toBeVisible();
  assert.deepEqual(await fs.readFile(file), before, '制作扩展不应保存或改写制作方原稿。');
  await button(form, '完成').click(); await expect(form).toBeHidden();
  const folder = path.join(packages, metadata.id + '-' + metadata.version), source = await readExtensionFolder(folder);
  assertProvenancePackage(source, expected); await rememberPackage(folder); await assertSourcesUntouched();
  evidence[name + 'Package'] = { metadata: source.manifest, sources: source.project.extensions?.credits, selection };
  return { folder, source };
}

async function preview(scope: Locator, operation: Locator, label: string) {
  await operation.click();
  const review = scope.getByRole('region', { name: '影响预览', exact: true });
  await expect(review).toBeVisible(); await expect(button(review, label)).toBeEnabled(); return review;
}

async function finish(review: Locator, label: string) {
  await button(review, label).click(); await expect(review).toBeHidden();
}

async function installWithUi(file: string, folder: string, source: ExtensionSource, expected: readonly ExtensionOrigin[], name: string) {
  const manager = await openManager(), before = await fs.readFile(file), narrative = provenanceNarrative(await read(file));
  await choose(path.join(folder, 'extension.vns.json')); await button(manager, '选择本地扩展…').click();
  await manager.locator(`[data-extension-id="${source.manifest.id}"]`).click();
  const add = () => preview(manager, button(manager, '添加到项目'), '确认添加');
  const review = await add(); await sourcePreview(review, [...expected, source.manifest], name + 'InstallSources'); await shot(name + '-安装预览');
  await finish(review, '取消'); assert.deepEqual(await fs.readFile(file), before);
  await finish(await add(), '确认添加');
  const installed = await read(file), record = installed.extensions?.installed.find(item => item.id === source.manifest.id); assert.ok(record);
  assert.deepEqual(provenanceNarrative(installed), narrative);
  for (const resource of record.resources) assertProvenanceSources(resource, expected);
  assert.equal(installed.extensions?.adoptions.filter(item => item.packageId === source.manifest.id).length, 0);
  if (expected.length) assert.equal(installed.schemaVersion, 9);
  else assert.equal(installed.schemaVersion, 8);
  await expect(button(manager, '本项目使用')).toHaveAttribute('aria-pressed', 'true');
  evidence[name + 'Installed'] = record;
  return manager;
}

async function adoptWithUi(file: string, manager: Locator, source: ExtensionSource, name: string) {
  const narrative = provenanceNarrative(await read(file));
  for (const slot of provenancePages) {
    const resource = source.manifest.provides.find(item => item.kind === 'page' && item.slot === slot); assert.ok(resource);
    const row = manager.locator(`[data-extension-resource="${resource.id}"]`);
    const adopt = () => preview(manager, button(row, '用作' + pageName(slot)), '确认采用');
    if (slot === 'say') {
      const before = await fs.readFile(file); await finish(await adopt(), '取消'); assert.deepEqual(await fs.readFile(file), before);
    }
    await finish(await adopt(), '确认采用');
  }
  for (const slot of provenanceThemes) {
    const row = manager.locator(`[data-extension-resource="${extensionThemeIds[slot]}"]`);
    await finish(await preview(manager, button(row, '采用' + extensionThemeNames[slot]), '确认采用'), '确认采用');
  }
  const adopted = await read(file); assertProvenanceAdopted(adopted); assert.deepEqual(provenanceNarrative(adopted), narrative);
  assert.equal(adopted.extensions?.adoptions.filter(item => item.packageId === source.manifest.id).length, 2);
  await shot(name + '-页面和数值主题分别采用');
  record(name + '采用了零控件原生对话、保存页接口及两项数值主题，自己的剧情和变量保持不变。');
}

async function saveAndReopen(file: string, profile: string, name: string) {
  const manager = await openManager(); await button(manager, '关闭扩展').click();
  const before = await read(file), modified = (await fs.stat(file)).mtimeMs;
  await page!.keyboard.press('Control+s');
  await expect.poll(async () => (await fs.stat(file)).mtimeMs, { timeout: 15_000 }).not.toBe(modified);
  assert.deepEqual(await read(file), before);
  await closeEditor(); await openEditor(file, profile, name);
  const reopened = await read(file); assert.deepEqual(reopened, before); return reopened;
}

try {
  await fs.mkdir(packages, { recursive: true });
  const contentRoot = path.join(scratch, 'content-root');
  await fs.mkdir(path.join(contentRoot, 'extensions'), { recursive: true }); await fs.mkdir(path.join(contentRoot, 'templates'), { recursive: true });
  process.env.VNS_CONTENT_ROOT = contentRoot;
  const author = (await saveProject(authorFile, createProvenanceAuthor())).project;
  const middle = (await saveProject(middleFile, createProvenanceRecipient('middle'))).project;
  const recipient = (await saveProject(recipientFile, createProvenanceRecipient('recipient'))).project;
  await rememberSource(authorFile);

  phase = '真实制作甲包及未采用的无关包';
  await openEditor(authorFile, 'author-profile', author.name);
  const originalPackage = await createWithUi(authorFile, provenanceMetadata.original, [], '01-甲');
  await closeEditor();
  phase = '直接打开包工程再制作时保留自身来源';
  const packageFile = path.join(originalPackage.folder, 'project.vns.json'), packageBytes = await fs.readFile(packageFile);
  await openEditor(packageFile, 'original-package-profile', originalPackage.source.project.name);
  const packageForm = await prepareAuthor(provenanceMetadata.reshared, provenanceSelection(originalPackage.source.project), originalPackage.source.project);
  await sourcePreview(packageForm.review, [provenanceMetadata.original], 'openedPackageSources'); await shot('01b-直接打开原包工程制作预览');
  await button(packageForm.form, '关闭制作扩展').click(); assert.deepEqual(await fs.readFile(packageFile), packageBytes); await closeEditor();
  const unrelatedFolder = await exportExtension(author, path.dirname(authorFile), packages, { pages: [], blueprints: [], themes: ['dialogueOpacity'] }, provenanceMetadata.unrelated);
  const unrelatedSource = await readExtensionFolder(unrelatedFolder); await rememberPackage(unrelatedFolder);
  record('甲包通过制作界面只分享两张零控件页面、数值主题、普通蓝图和外观；私人剧情、变量、未选资源均未进入包。');

  phase = '乙安装采用甲包后直接再次制作';
  await openEditor(middleFile, 'middle-profile', middle.name);
  const middleManager = await installWithUi(middleFile, originalPackage.folder, originalPackage.source, [], '02-乙');
  await adoptWithUi(middleFile, middleManager, originalPackage.source, '03-乙');
  const adoptedMiddle = await read(middleFile);
  assert.ok(adoptedMiddle.extensions?.installed.some(item => item.id === provenanceMetadata.original.id));
  const resharedPackage = await createWithUi(middleFile, provenanceMetadata.reshared, [provenanceMetadata.original], '04-乙再分享', true);
  assert.ok((await read(middleFile)).extensions?.installed.some(item => item.id === provenanceMetadata.original.id));
  await closeEditor();
  record('已安装的页面、蓝图、外观和主题可以直接勾选再次制作；乙包每项内容完整继承甲的编号、版本、作者和许可。');

  phase = '丙安装无关包而不采用，再安装采用乙包';
  await openEditor(recipientFile, 'recipient-profile', recipient.name);
  await installWithUi(recipientFile, unrelatedFolder, unrelatedSource, [], '05-丙无关包');
  const recipientManager = await installWithUi(recipientFile, resharedPackage.folder, resharedPackage.source, [provenanceMetadata.original], '06-丙乙包');
  await adoptWithUi(recipientFile, recipientManager, resharedPackage.source, '07-丙');
  const reopened = await saveAndReopen(recipientFile, 'recipient-fresh-profile', recipient.name);
  assert.equal(reopened.schemaVersion, 9); assertProvenanceAdopted(reopened);
  const installedReshared = reopened.extensions?.installed.find(item => item.id === provenanceMetadata.reshared.id); assert.ok(installedReshared);
  for (const resource of installedReshared.resources) assertProvenanceSources(resource, [provenanceMetadata.original]);
  record('丙安装预览可查看甲的上游来源，取消添加和采用均不改文件；保存并在全新配置重开后，工程格式 9 与来源记录保持。');

  phase = '丙解除乙包关联，保留零控件页与零值主题的来源';
  const detachedManager = await openManager(); await button(detachedManager, '本项目使用').click();
  await detachedManager.locator(`[data-extension-id="${provenanceMetadata.reshared.id}"]`).click();
  const beforeDetach = await fs.readFile(recipientFile), beforeNarrative = provenanceNarrative(await read(recipientFile));
  const detach = async () => { await openExtensionDisclosure(detachedManager, '管理已添加的内容'); return preview(detachedManager, button(detachedManager, '解除关联'), '确认解除关联'); };
  const detachPreview = await detach(); await shot('08-解除关联预览'); await finish(detachPreview, '取消'); assert.deepEqual(await fs.readFile(recipientFile), beforeDetach);
  await finish(await detach(), '确认解除关联');
  const detached = await read(recipientFile); assertProvenanceAdopted(detached); assert.deepEqual(provenanceNarrative(detached), beforeNarrative);
  assert.equal(detached.extensions?.installed.some(item => item.id === provenanceMetadata.reshared.id), false);
  assert.ok(detached.extensions?.installed.some(item => item.id === provenanceMetadata.unrelated.id));
  const credits = detached.extensions?.credits ?? [];
  assert.deepEqual(credits.map(originFields).sort((left, right) => left.id.localeCompare(right.id)), [provenanceMetadata.original, provenanceMetadata.reshared].map(originFields).sort((left, right) => left.id.localeCompare(right.id)));
  const graphId = detached.blueprints.find(item => item.name === provenanceGraphName)!.id;
  const styleId = detached.ui.flowStyles!.find(item => item.name === provenanceStyleName)!.id;
  for (const credit of credits) {
    for (const slot of provenancePages) assert.ok(credit.pages?.some(address => address.schemeId === 'base' && address.slot === slot), '零控件页面需要独立页面地址保存来源。');
    for (const slot of provenanceThemes) assert.ok(credit.themes?.includes(slot), '纯数值和零值主题需要独立主题地址保存来源。');
    for (const id of [graphId, styleId]) assert.ok(credit.resourceIds.includes(id));
  }
  evidence.detachedCredits = credits;
  const detachedReopened = await saveAndReopen(recipientFile, 'detached-fresh-profile', recipient.name);
  assert.deepEqual(detachedReopened.extensions?.credits, credits);
  record('解除关联可取消；确认后页面、主题、蓝图、外观和剧情都保留，甲与乙的署名通过 pages、themes、resourceIds 保存并经重开保持。');

  phase = '解除关联后真实制作丁包';
  const detachedPackage = await createWithUi(recipientFile, provenanceMetadata.detached, [provenanceMetadata.original, provenanceMetadata.reshared], '09-丁再分享', true);
  assert.equal(detachedPackage.source.project.schemaVersion, 9);
  assert.ok(!JSON.stringify(detachedPackage.source.project).includes(provenanceMetadata.unrelated.id));
  await assertSourcesUntouched();
  await closeEditor(); assert.deepEqual(rendererErrors, []); assert.equal(renderers.size, 1);
  evidence.sourceHashes = Object.fromEntries([...sourceHashes].map(([file, hash]) => [path.relative(scratch, file), hash]));
  record('丁包再次制作与预览保留甲和乙的完整来源，未采用的无关包不进入来源；原始工程和所有来源包哈希保持不变。');
  phase = '完成';
} catch (error) {
  failure = error instanceof Error ? error.stack ?? error.message : String(error); process.exitCode = 1;
  if (page && !page.isClosed()) await shot('failure').catch(() => undefined);
} finally {
  try { await closeEditor(); } catch (error) { failure += '\n' + String(error); process.exitCode = 1; }
  if (previousContentRoot === undefined) delete process.env.VNS_CONTENT_ROOT; else process.env.VNS_CONTENT_ROOT = previousContentRoot;
  let cleanup: Awaited<ReturnType<typeof cleanProvenanceScratch>> | undefined;
  try { cleanup = await cleanProvenanceScratch(root, output, scratch); if (cleanup.errors.length) process.exitCode = 1; }
  catch (error) { failure += '\n' + String(error); process.exitCode = 1; }
  const report = { passed: !failure && !!cleanup && !cleanup.errors.length, phase, failure, checks, screenshots, rendererErrors, renderers: [...renderers], processes, evidence, cleanup };
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(path.join(output, 'report.json'));
}
