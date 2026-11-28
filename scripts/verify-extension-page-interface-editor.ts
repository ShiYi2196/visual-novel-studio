import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { createProject, type Project, type UiPageInterface } from '../src/core/model';
import { readExtensionFolder } from '../src/desktop/extension-library';
import { parseProject, saveProject } from '../src/desktop/project-store';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { openUiPageSettings } from './lib/ui-design-controls';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (installedExecutable) throw new Error('本验收只使用当前源码的隔离开发构建。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const parent = path.join(root, 'artifacts/extension-page-interface/desktop');
await fs.mkdir(parent, { recursive: true });
const output = await fs.mkdtemp(path.join(parent, 'run-')), scratch = path.join(output, 'scratch');
const authorFile = path.join(scratch, 'author/project.vns.json'), readerFile = path.join(scratch, 'reader/project.vns.json');
const packages = path.join(scratch, 'packages'), address = 'ui:say';
const sent = { version: 1, inputs: [{ id: 'reading_scale', name: '对白缩放倍率', direction: 'input', dataType: 'number', defaultValue: 1.25, required: false }],
  outputs: [{ id: 'acknowledged', name: '已看完提示', direction: 'output', dataType: 'boolean', defaultValue: false, required: false }] } satisfies UiPageInterface;
const kept = { version: 1, inputs: [{ id: 'reader_note', name: '本作旁注', direction: 'input', dataType: 'string', defaultValue: '接收作品自己的默认旁注', required: false }],
  outputs: [{ id: 'reader_slot', name: '本作栏位', direction: 'output', dataType: 'number', defaultValue: 17, required: false }] } satisfies UiPageInterface;
const checks: string[] = [], errors: string[] = [], evidence: Record<string, unknown> = {}, renderer = new Set<string>();
let app: ElectronApplication | undefined, page: Page | undefined, phase = '准备', failure = '';

function authorFixture() {
  const project = createProject('制作方：对白阅读页');
  project.id = 'qa_page_interface_author';
  project.ui.pages = { say: { layout: 'custom', showQuickMenu: false } };
  project.ui.pageInterfaces = { [address]: structuredClone(sent), 'ui:preferences': { version: 1, inputs: [
    { id: 'private_scene', name: '制作方的开场场景', direction: 'input', dataType: 'scene', defaultValue: project.scenes[0].id, required: false },
  ], outputs: [] } };
  project.ui.components.push(
    { id: 'author_line', kind: 'text', page: 'say', binding: 'dialogue', name: '对白正文', text: '', x: .08, y: .72, width: .82, height: .17 },
    { id: 'author_history', kind: 'button', page: 'say', action: 'history', name: '查看来时对白', text: '回顾', x: .8, y: .61, width: .12, height: .08 },
  );
  return project;
}

function readerFixture() {
  const project = createProject('接收方：自己的短篇');
  project.id = 'qa_page_interface_reader';
  project.ui.pageInterfaces = { [address]: structuredClone(kept) };
  project.ui.components.push({ id: 'reader_label', name: '本作的旁注', text: '原有旁注', kind: 'text', page: 'say', x: .1, y: .7, width: .7, height: .09 });
  project.variables.push({ id: 'reader_mark', name: '自己的通关记录', type: 'boolean', initial: true, persistent: true });
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage?.kind === 'passage'); passage.lines[0].text = '这是接收方的台词，替换界面不能改变它。';
  return project;
}

const read = async (file: string) => parseProject(JSON.parse(await fs.readFile(file, 'utf8'))).project;
const story = (project: Project) => ({ nodes: project.nodes, chapters: project.chapters, scenes: project.scenes, characters: project.characters, variables: project.variables, entry: project.entryId });
const shot = (name: string) => page!.screenshot({ path: path.join(output, name + '.png') });
const record = (message: string) => { checks.push(message); console.log('通过：' + message); };
const choose = (selected: string) => app!.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, selected);
const button = (scope: Locator, name: string) => scope.getByRole('button', { name, exact: true });

async function openEditor(file: string, profile: string, title: string) {
  app = await launchDesktopFixture({ root, profile: path.join(scratch, profile), projectFile: file });
  page = await app.firstWindow(); page.setDefaultTimeout(12_000);
  page.on('pageerror', error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; if (window.isMaximized()) window.unmaximize(); window.setContentSize(1420, 940); });
  await expect(page.locator('.project-title strong')).toHaveText(title, { timeout: 45_000 });
  assert.equal(fileURLToPath(page.url()), path.join(root, 'dist/index.html'));
  for (const src of await page.locator('script[type="module"][src]').evaluateAll(nodes => nodes.map(node => (node as HTMLScriptElement).src))) renderer.add(src.split('/').pop()!);
}

async function closeEditor() {
  if (!app) return;
  const child = app.process(); await app.close();
  await expect.poll(() => child.exitCode !== null || child.signalCode !== null).toBe(true);
  app = undefined; page = undefined;
}

async function openManager() {
  await page!.getByRole('button', { name: '扩展', exact: true }).click();
  const manager = page!.getByRole('dialog', { name: '扩展', exact: true });
  await expect(manager).toBeVisible(); return manager;
}

async function pageCapabilities() {
  await page!.locator('[data-workspace-tab="ui"]').click();
  await page!.getByLabel('设计页面', { exact: true }).selectOption('say');
  const settings = await openUiPageSettings(page!);
  await expect(settings).toHaveAttribute('data-page-id', address);
  const summary = settings.locator('details.ui-inspector-group > summary').filter({ has: page!.locator('.ui-group-title', { hasText: /数据.*操作|页面能力|接收.*发出/ }) });
  await expect(summary).toHaveCount(1);
  const group = summary.locator('..');
  if (await group.getAttribute('open') === null) await summary.click();
  return group;
}

async function extensionContract(scope: Locator) {
  const contract = scope.locator('[data-extension-page-contract]');
  await expect(contract).toHaveCount(1);
  if (await contract.evaluate(element => element instanceof HTMLDetailsElement && !element.open)) await contract.locator(':scope > summary').click();
  const inputs = contract.locator('[data-extension-page-inputs]'), results = contract.locator('[data-extension-page-outputs]'), actions = contract.locator('[data-extension-page-actions]');
  const reads = contract.getByRole('heading', { name: '已配置读取', exact: true }).locator('..');
  for (const field of [inputs, results, actions, reads]) await expect(field).toBeVisible();
  await expect(inputs).toContainText(sent.inputs[0].name); await expect(inputs).toContainText('数值');
  await expect(inputs).toContainText('默认：1.25');
  await expect(results).toContainText(sent.outputs[0].name); await expect(results).toContainText('开关');
  await expect(results).toContainText('默认：关');
  await expect(actions).toContainText('打开对白历史'); await expect(actions).toContainText('查看来时对白');
  await expect(reads).toContainText('本句台词'); await expect(reads).toContainText('对白正文');
  await expect(inputs).not.toContainText(sent.outputs[0].name); await expect(results).not.toContainText(sent.inputs[0].name);
  return { inputs: await inputs.innerText(), results: await results.innerText(), actions: await actions.innerText(), reads: await reads.innerText() };
}

async function preview(manager: Locator, operation: string, confirm: string) {
  await button(manager, operation).click();
  const review = manager.getByRole('region', { name: '影响预览', exact: true });
  await expect(review).toBeVisible(); await expect(button(review, confirm)).toBeEnabled(); return review;
}

async function confirm(manager: Locator, operation: string, label: string) {
  const review = await preview(manager, operation, label);
  await button(review, label).click(); await expect(review).toBeHidden();
}

try {
  await fs.mkdir(packages, { recursive: true });
  const author = (await saveProject(authorFile, authorFixture())).project;
  const reader = (await saveProject(readerFile, readerFixture())).project;
  await openEditor(authorFile, 'author-profile', author.name);
  const authorBefore = await fs.readFile(authorFile);
  phase = '页面设置中的收发能力';
  const group = await pageCapabilities();
  for (const word of ['本句台词', sent.inputs[0].name, '数值', sent.outputs[0].name, '开关', '打开对白历史']) await expect(group).toContainText(word);
  await expect(group).not.toContainText('制作方的开场场景');
  await group.scrollIntoViewIfNeeded(); await shot('01-author-page');
  record('作者在对话页能看到实际输入、结果的名称和类型，以及已配置的历史按钮操作；没有混入另一页的数据。');

  phase = '拒绝制作方私有场景';
  const authorManager = await openManager(); await button(authorManager, '制作扩展…').click();
  const form = page!.getByRole('dialog', { name: '制作扩展', exact: true });
  for (const [label, value] of [['扩展名称', '对白阅读页'], ['作者', '隔离验收'], ['许可', '仅用于本机验收']]) await form.getByLabel(label, { exact: true }).fill(value);
  const privatePage = form.getByRole('checkbox', { name: /设置页/ });
  await privatePage.check(); await button(form, '检查内容').click();
  await expect(form.getByRole('alert')).toContainText('制作方的开场场景');
  await expect(form.getByRole('alert')).toContainText('不能随包带走');
  await expect(button(form, '选择文件夹并保存')).toBeDisabled();
  assert.deepEqual(await fs.readdir(packages), []); await shot('02-unsupported-default');
  await button(form, '返回修改').click(); await privatePage.uncheck();
  record('原生设置页只定义接口也能进入制作向导；默认值引用制作方私有场景时说明原因，不允许导出。');

  phase = '制作、预览和读回扩展';
  await form.getByRole('checkbox', { name: /对话页/ }).check(); await button(form, '检查内容').click();
  const authorPreview = form.getByRole('region', { name: '导出预览', exact: true });
  evidence.author = await extensionContract(authorPreview); await shot('03-author-export');
  await choose(packages); await button(form, '选择文件夹并保存').click();
  await expect(form.getByRole('heading', { name: '扩展已保存' })).toBeVisible();
  assert.deepEqual(await fs.readFile(authorFile), authorBefore); await closeEditor();
  const folders = await fs.readdir(packages); assert.equal(folders.length, 1);
  const folder = path.join(packages, folders[0]), shared = await readExtensionFolder(folder);
  assert.deepEqual(shared.project.ui.pageInterfaces, { [address]: author.ui.pageInterfaces![address] });
  assert.deepEqual(shared.manifest.bindings, []); assert.deepEqual(shared.manifest.files, []);
  assert.equal(shared.project.ui.components.find(control => control.name === '查看来时对白')?.action, 'history');
  record('导出预览把页面的输入、结果和实际操作分开显示；写出的普通工程只含所选页面的接口，保留默认值，不要求绑定作品变量。');

  phase = '接收方预览、取消和仅安装';
  await openEditor(readerFile, 'reader-profile', reader.name); const manager = await openManager();
  const original = await read(readerFile), originalBytes = await fs.readFile(readerFile);
  await choose(path.join(folder, 'extension.vns.json')); await button(manager, '选择本地扩展…').click();
  await manager.locator(`[data-extension-id="${shared.manifest.id}"]`).click();
  const firstPreview = await preview(manager, '添加到项目', '确认添加');
  evidence.beforeInstall = await extensionContract(firstPreview);
  assert.deepEqual(await fs.readFile(readerFile), originalBytes);
  await shot('04-reader-install-preview'); await button(firstPreview, '取消').click(); await expect(firstPreview).toBeHidden();
  assert.deepEqual(await fs.readFile(readerFile), originalBytes);
  await confirm(manager, '添加到项目', '确认添加');
  const added = await read(readerFile), addedBytes = await fs.readFile(readerFile);
  assert.ok(added.extensions?.installed.some(item => item.id === shared.manifest.id));
  assert.equal(added.extensions?.adoptions.length, 0); assert.deepEqual(added.ui, original.ui); assert.deepEqual(story(added), story(original));
  evidence.installed = await extensionContract(manager.getByRole('region', { name: '扩展详情', exact: true }));
  record('接收方在确认添加之前和添加之后均可查看页面的三类能力；取消安装时文件字节不变，确认添加不会接管页面、写入页面参数或改动剧情。');

  phase = '采用时补充、恢复时归还';
  const adopt = await preview(manager, '用作对话页', '确认采用');
  assert.deepEqual(await fs.readFile(readerFile), addedBytes); await shot('05-reader-adopt-preview');
  await button(adopt, '取消').click(); await expect(adopt).toBeHidden(); assert.deepEqual(await fs.readFile(readerFile), addedBytes);
  await confirm(manager, '用作对话页', '确认采用');
  const adopted = await read(readerFile), merged = adopted.ui.pageInterfaces?.[address]; assert.ok(merged);
  assert.equal(adopted.extensions?.adoptions.find(item => item.slot === 'say')?.packageId, shared.manifest.id);
  assert.equal(adopted.ui.components.find(control => control.name === '查看来时对白')?.action, 'history');
  for (const direction of ['inputs', 'outputs'] as const) {
    const expected = sent[direction][0], local = kept[direction][0];
    const fromPackage: UiPageInterface['inputs'][number] | undefined = merged[direction].find(field => field.name === expected.name); assert.ok(fromPackage);
    assert.equal(fromPackage.direction, expected.direction); assert.equal(fromPackage.dataType, expected.dataType);
    assert.equal(fromPackage.defaultValue, expected.defaultValue); assert.equal(fromPackage.required, expected.required);
    assert.deepEqual(merged[direction].find(field => field.id === local.id), original.ui.pageInterfaces![address][direction][0]);
    assert.equal(merged[direction].length, 2);
  }
  assert.deepEqual(story(adopted), story(original)); evidence.adopted = merged;
  await button(manager, '关闭扩展').click();
  const adoptedPanel = await pageCapabilities();
  for (const name of [sent.inputs[0].name, sent.outputs[0].name, kept.inputs[0].name, kept.outputs[0].name, '打开对白历史']) await expect(adoptedPanel).toContainText(name);
  await adoptedPanel.scrollIntoViewIfNeeded(); await shot('06-reader-adopted-page');
  const installedManager = await openManager(); await button(installedManager, '本项目使用').click();
  await installedManager.locator(`[data-extension-id="${shared.manifest.id}"]`).click();
  await confirm(installedManager, '恢复原对话页', '确认恢复');
  const restored = await read(readerFile); assert.deepEqual(restored.ui, original.ui); assert.deepEqual(story(restored), story(original));
  assert.equal(restored.extensions?.adoptions.length, 0); assert.ok(restored.extensions?.installed.some(item => item.id === shared.manifest.id));
  record('采用后作者接口和作品原有接口共存，数值与开关默认值没有丢失；恢复后原控件、页面定义和剧情与初始磁盘数据相同。');
  await closeEditor(); assert.deepEqual(errors, []); phase = '完成';
} catch (error) {
  failure = error instanceof Error ? error.stack ?? error.message : String(error); process.exitCode = 1;
  if (page && !page.isClosed()) await shot('failure').catch(() => undefined);
} finally {
  try { await closeEditor(); } catch (error) { failure += '\n' + String(error); process.exitCode = 1; }
  const cleanup = await cleanVerificationDirectories(output, ['scratch']);
  if (cleanup.errors.length) process.exitCode = 1;
  const report = { passed: !failure && !cleanup.errors.length, phase, failure, checks, errors, renderer: [...renderer], evidence, cleanup };
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ output, ...report }, null, 2));
}
