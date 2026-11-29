import assert from 'node:assert/strict';
import { openExtensionDisclosure } from './lib/extension-disclosure';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import type { ProjectSession } from '../src/core/bridge';
import { extensionDevelopmentSettingsFile } from '../src/core/extension-mount';
import { pageName } from '../src/core/extension-pages';
import type { ExtensionManifest } from '../src/core/extension-state';
import type { Project } from '../src/core/model';
import { preferenceInfo } from '../src/core/preferences';
import { projectFolderName, type ProjectTemplateInfo } from '../src/core/project-templates';
import { sameProjectValue } from '../src/core/project-history';
import { extensionManifestFile, readExtensionFolder } from '../src/desktop/extension-library';
import { containedStoragePath, storageDigest, storageNarrative, storageTreeHashes } from './lib/extension-storage-fixture';
import { isRetiredTemplateFixture, stageRetiredLocalTemplate, templateFixtureDirectory } from './lib/retired-template-fixtures';
import { openUiPreviewWindow } from './lib/ui-preview-window';
import {
  cleanPackageGeneralizationScratch, closeGeneralizationEditorNormally, chooseGeneralizationFile,
  createPackageGeneralizationFixture, createPackageGeneralizationRun, generalizationBuildIdentity,
  generalizationFingerprints, generalizationIds, generalizationMetadata, generalizationNames,
  generalizationNativeState, installGeneralizationNativeProbe, launchGeneralizationEditor,
  readGeneralizationProject, releaseGeneralizationChooser, stopGeneralizationEditor,
  writeGeneralizationPicture, type GeneralizationEditor, type GeneralizationRun,
} from './lib/package-generalization-fixture';

type PrefabInstance = NonNullable<Project['ui']['prefabInstances']>[number];
type Fixture = Awaited<ReturnType<typeof createPackageGeneralizationFixture>>;
type ExtensionContext = { project: Project; sessionKey: string; revision: number; blockedReason?: string; canSave: boolean };
type Check = { id: string; name: string; status: 'running' | 'passed' | 'failed'; evidence: Record<string, unknown>; error?: string };
type Row = { root: string; title: string; slider: string; readout: string; instance: string };
type Harness = {
  run: GeneralizationRun; fixture: Fixture; editors: GeneralizationEditor[]; checks: Check[];
  author: GeneralizationEditor; authorExtensions: Page; recipient?: GeneralizationEditor; recipientExtensions?: Page;
  prefab?: string; first?: Row; second?: Row; wayfarerFile?: string;
};

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const formatterSource = [
  'function format_volume(value: number): string {',
  '  if (value === 0) {',
  '    return "静音";',
  '  }',
  '  return String(round(clamp(value, 0, 1) * 100)) + "%";',
  '}',
].join('\n');
const prefabMetadata = { ...generalizationMetadata, id: 'verification.package-generalization-prefab', name: '综合验收 · 仅设置行预制体' };
const releaseMetadata = { ...generalizationMetadata, id: 'verification.package-generalization-page', name: '综合验收 · 开发挂载对白页' };
const templateCases = [
  { slug: 'studio-wayfarer', name: '行旅入门 · 山口的两封信', copyName: 'Qa Wayfarer', prefab: 'wayfarer_volume_row', instanceCount: 2 },
  { slug: 'studio-martial-growth', name: '松风手札 · 一日入门', copyName: 'Qa Martial Growth', prefab: 'martial_attribute_card', instanceCount: 3 },
] as const;
const buildHarness = ['scripts/verify-package-generalization-editor.ts', 'scripts/lib/package-generalization-fixture.ts', 'scripts/lib/retired-template-fixtures.ts', 'scripts/lib/ui-preview-window.ts'];

function failure(error: unknown) { return error instanceof Error ? error.stack ?? error.message : String(error); }

async function saveJson(run: GeneralizationRun, name: string, value: unknown) {
  assert.match(name, /^[a-z0-9-]+\.json$/);
  await fs.writeFile(path.join(run.output, name), JSON.stringify(value, null, 2) + '\n', 'utf8');
}

async function screenshot(harness: Harness, page: Page, name: string) {
  assert.match(name, /^[a-z0-9-]+$/);
  const file = path.join(harness.run.output, name + '.png');
  await page.screenshot({ path: file, fullPage: true });
  return file;
}

async function check(harness: Harness, id: string, name: string, action: (evidence: Record<string, unknown>) => Promise<void>) {
  const entry: Check = { id, name, status: 'running', evidence: {} }; harness.checks.push(entry);
  await saveJson(harness.run, 'report.json', { scope: 'Electron 源码开发版综合验收；不代替真实 Ren’Py 游戏验收', checks: harness.checks });
  try { await action(entry.evidence); entry.status = 'passed'; }
  catch (error) {
    entry.status = 'failed'; entry.error = failure(error);
    for (const editor of harness.editors) for (const [index, page] of editor.app.windows().entries()) {
      if (!page.isClosed()) await screenshot(harness, page, 'failure-' + id + '-' + editor.role + '-' + index).catch(() => undefined);
    }
    throw error;
  } finally { await saveJson(harness.run, 'report.json', { scope: 'Electron 源码开发版综合验收；不代替真实 Ren’Py 游戏验收', checks: harness.checks }); }
}

async function openExtensions(editor: GeneralizationEditor) {
  let page = editor.app.windows().find(candidate => candidate.url().endsWith('#extensions'));
  if (!page) {
    const opened = editor.app.waitForEvent('window', { predicate: candidate => candidate !== editor.main });
    await editor.main.getByRole('button', { name: '扩展', exact: true }).click(); page = await opened;
  }
  await expect(page).toHaveURL(/#extensions$/);
  await expect(page.getByRole('dialog', { name: '扩展', exact: true })).toBeVisible();
  await page.evaluate('globalThis.__name = value => value');
  return page;
}

async function extensionContext(page: Page): Promise<ExtensionContext> {
  return page.evaluate(async () => {
    const bridge = (window as unknown as { studio: { getExtensionWindowContext: () => Promise<ExtensionContext> } }).studio;
    return bridge.getExtensionWindowContext();
  });
}

async function draft(page: Page) { return (await extensionContext(page)).project; }

async function design(editor: GeneralizationEditor, slot = 'preferences') {
  await editor.main.bringToFront();
  await editor.main.locator('[data-workspace-tab="ui"]').click();
  await editor.main.getByLabel('界面编辑模式').getByRole('button', { name: '设计', exact: true }).click();
  await editor.main.getByLabel('设计页面', { exact: true }).selectOption(slot);
}

async function selectComponent(editor: GeneralizationEditor, componentId: string) {
  await editor.main.locator('[data-hierarchy-id="' + componentId + '"] .ui-hierarchy-caption').click();
}

async function propertyGroup(editor: GeneralizationEditor, id: string) {
  const group = editor.main.locator('details[data-ui-inspector-group="' + id + '"]:visible');
  await expect(group).toBeVisible();
  if ((await group.getAttribute('open')) === null) await group.locator(':scope > summary').click();
  return group;
}

async function revealDetails(parent: Locator, name: string) {
  const summary = parent.locator('summary').filter({ hasText: name });
  const details = summary.locator('..');
  if ((await details.getAttribute('open')) === null) await summary.click();
}

async function editText(editor: GeneralizationEditor, field: string, value: string) {
  const input = editor.main.getByLabel(field, { exact: true });
  await input.fill(value); await input.press('Tab');
}

async function confirmed(page: Page, button: Locator, expected: string) {
  await page.evaluate(text => {
    const probe = window as Window & { __restoreGeneralizationConfirm?: () => string[] };
    const original = window.confirm, messages: string[] = [];
    probe.__restoreGeneralizationConfirm = () => { window.confirm = original; delete probe.__restoreGeneralizationConfirm; return messages; };
    window.confirm = (message = '') => { messages.push(message); return message.includes(text); };
  }, expected);
  let messages: string[] | undefined;
  try { await button.click(); }
  finally {
    messages = await page.evaluate(() => (window as Window & { __restoreGeneralizationConfirm?: () => string[] }).__restoreGeneralizationConfirm?.());
  }
  assert.ok(messages?.length === 1);
  assert.ok(messages[0].includes(expected));
}

async function saveEditor(editor: GeneralizationEditor, extensions: Page, file: string, run: GeneralizationRun) {
  await expect.poll(async () => {
    const current = await extensionContext(extensions);
    return !current.blockedReason || current.canSave;
  }).toBe(true);
  const context = await extensionContext(extensions);
  if (context.canSave) await extensions.getByRole('button', { name: '保存作品并刷新', exact: true }).click();
  await expect.poll(async () => {
    const current = await extensionContext(extensions), disk = await readGeneralizationProject(run, file);
    return !current.blockedReason && sameProjectValue(current.project, disk) && await editor.main.locator('.project-title .dirty-dot').count() === 0;
  }, { timeout: 30_000, message: '保存必须合并当前界面草稿并落到本轮工程。' }).toBe(true);
  return { before: context.revision, after: (await extensionContext(extensions)).revision };
}

function rowFor(project: Project, instance: PrefabInstance): Row {
  const part = (name: string) => {
    const source = instance.baseline.components.find(component => component.name === name);
    assert.ok(source, '实例基准缺少内部控件：' + name);
    const id = instance.ids[source.id]; assert.ok(id && project.ui.components.some(component => component.id === id)); return id;
  };
  return { root: instance.rootId, instance: instance.id, title: part(generalizationNames.title), slider: part(generalizationNames.slider), readout: part(generalizationNames.readout) };
}

function prefabOf(project: Project, id: string) { const prefab = project.ui.prefabs?.find(item => item.id === id); assert.ok(prefab); return prefab; }
function instanceOf(project: Project, id: string) { const instance = project.ui.prefabInstances?.find(item => item.id === id); assert.ok(instance); return instance; }
function componentOf(project: Project, id: string) { const component = project.ui.components.find(item => item.id === id); assert.ok(component); return component; }

async function insertPrefab(editor: GeneralizationEditor, extensions: Page, prefabId: string, parameterId: string) {
  const before = new Set((await draft(extensions)).ui.prefabInstances?.map(instance => instance.id));
  await editor.main.getByRole('button', { name: '预制体库…', exact: true }).click();
  const library = editor.main.getByRole('dialog', { name: '预制体库', exact: true });
  await library.locator('[data-prefab-id="' + prefabId + '"]').click();
  const source = prefabOf(await draft(extensions), prefabId);
  assert.ok(source.bindings.length, '本夹具必须通过显式作品变量绑定实例化。');
  const place = library.getByRole('button', { name: '放入当前页面', exact: true });
  await expect(place).toBeDisabled();
  for (const binding of source.bindings) {
    const select = library.getByLabel('预制体变量 ' + binding.name, { exact: true });
    await expect(select.locator(`option[value="${generalizationIds.incompatibleAlpha}"]`)).toHaveCount(0);
    await select.selectOption(parameterId);
  }
  await place.click();
  await expect(library).toBeHidden();
  await expect.poll(async () => (await draft(extensions)).ui.prefabInstances?.filter(instance => !before.has(instance.id)).length).toBe(1);
  const project = await draft(extensions), instance = project.ui.prefabInstances!.find(instance => !before.has(instance.id))!;
  assert.equal(instance.prefabId, prefabId); assert.equal(instance.pageId, 'ui:preferences');
  for (const binding of source.bindings) assert.equal(instance.bindings[binding.id], parameterId);
  return rowFor(project, instance);
}

async function updateInstance(editor: GeneralizationEditor, row: Row) {
  await selectComponent(editor, row.root); const group = await propertyGroup(editor, 'prefab');
  await group.getByRole('button', { name: '检查预制体更新', exact: true }).click();
  await group.getByRole('button', { name: '应用预制体更新', exact: true }).click();
}

async function verifyPrefabCreation(harness: Harness, evidence: Record<string, unknown>) {
  await design(harness.author); await selectComponent(harness.author, generalizationIds.row);
  await harness.author.main.getByRole('button', { name: '预制体库…', exact: true }).click();
  const library = harness.author.main.getByRole('dialog', { name: '预制体库', exact: true });
  await library.getByLabel('新预制体名称', { exact: true }).fill(generalizationNames.prefab);
  await library.getByRole('button', { name: '从选中控件创建', exact: true }).click();
  await expect.poll(async () => (await draft(harness.authorExtensions)).ui.prefabs?.length).toBe(1);
  const source = (await draft(harness.authorExtensions)).ui.prefabs![0]; harness.prefab = source.id;
  assert.equal(source.name, generalizationNames.prefab); assert.equal(source.components.length, 4);
  assert.ok(source.graphs.length && source.animations.length && source.bindings.length);
  await library.getByRole('button', { name: '关闭预制体库', exact: true }).click();
  harness.first = await insertPrefab(harness.author, harness.authorExtensions, source.id, generalizationIds.alpha);
  harness.second = await insertPrefab(harness.author, harness.authorExtensions, source.id, generalizationIds.alpha);
  const project = await draft(harness.authorExtensions), first = instanceOf(project, harness.first.instance), second = instanceOf(project, harness.second.instance);
  const firstIds = new Set(Object.values(first.ids)), secondIds = new Set(Object.values(second.ids));
  assert.ok(firstIds.size >= source.components.length + source.graphs.length + source.animations.length);
  assert.ok([...firstIds].every(id => !secondIds.has(id) && !source.components.some(component => component.id === id)));
  for (const row of [harness.first, harness.second]) {
    assert.equal(componentOf(project, row.slider).parentId, row.root);
    assert.equal(componentOf(project, row.readout).parentId, row.root);
    assert.equal(componentOf(project, row.root).propertyControls?.opacity?.parameterId, generalizationIds.alpha);
  }
  assert.equal(componentOf(project, generalizationIds.title).text, '音乐');
  evidence.source = source; evidence.instances = [first, second];
  evidence.screenshot = await screenshot(harness, harness.author.main, '01-prefab-independent-instances');
}

async function verifyPrefabFields(harness: Harness, evidence: Record<string, unknown>) {
  const first = harness.first!, second = harness.second!;
  await selectComponent(harness.author, first.title); let group = await propertyGroup(harness.author, 'prefab');
  await revealDetails(group, '公开当前控件字段');
  await group.getByLabel('公开的控件字段', { exact: true }).selectOption('text');
  await group.getByLabel('公开字段名称', { exact: true }).fill('设置行标题');
  await group.getByRole('button', { name: '添加公开字段', exact: true }).click();
  await updateInstance(harness.author, first); await updateInstance(harness.author, second);
  await selectComponent(harness.author, second.root); group = await propertyGroup(harness.author, 'prefab');
  const field = group.getByLabel('公开字段 设置行标题', { exact: true });
  await expect(field).toHaveValue('音乐');
  const states: unknown[] = [{ state: '跟随来源', value: componentOf(await draft(harness.authorExtensions), second.title).text }];
  await field.fill(''); await field.press('Tab');
  await expect.poll(async () => componentOf(await draft(harness.authorExtensions), second.title).text).toBe('');
  states.push({ state: '显式空值', value: componentOf(await draft(harness.authorExtensions), second.title).text });
  await field.fill('音效 · 本地标题'); await field.press('Tab');
  await expect.poll(async () => componentOf(await draft(harness.authorExtensions), second.title).text).toBe('音效 · 本地标题');
  states.push({ state: '本地覆盖', value: componentOf(await draft(harness.authorExtensions), second.title).text });
  await revealDetails(group, '本地覆盖');
  const override = group.locator('.ui-prefab-override').filter({ hasText: generalizationNames.title + ' · text' });
  await override.getByRole('button', { name: '恢复此字段', exact: true }).click();
  await expect(field).toHaveValue('音乐');
  await expect.poll(async () => componentOf(await draft(harness.authorExtensions), second.title).text).toBe('音乐');
  states.push({ state: '恢复跟随', value: componentOf(await draft(harness.authorExtensions), second.title).text });
  await field.fill('音效 · 本地标题'); await field.press('Tab');
  await selectComponent(harness.author, first.readout); await editText(harness.author, '文字', '来源更新后的读数');
  group = await propertyGroup(harness.author, 'prefab');
  await confirmed(harness.author.main, group.getByRole('button', { name: '写回来源', exact: true }), '写回来源');
  const beforeUpdate = await draft(harness.authorExtensions);
  assert.equal(componentOf(beforeUpdate, second.readout).text, '42%');
  const position = { x: componentOf(beforeUpdate, second.root).x, y: componentOf(beforeUpdate, second.root).y };
  await updateInstance(harness.author, second);
  await expect.poll(async () => componentOf(await draft(harness.authorExtensions), second.readout).text).toBe('来源更新后的读数');
  assert.equal(componentOf(await draft(harness.authorExtensions), second.title).text, '音效 · 本地标题');
  assert.deepEqual({ x: componentOf(await draft(harness.authorExtensions), second.root).x, y: componentOf(await draft(harness.authorExtensions), second.root).y }, position);
  await harness.author.main.getByRole('button', { name: '撤销', exact: true }).click();
  await expect.poll(async () => componentOf(await draft(harness.authorExtensions), second.readout).text).toBe('42%');
  await harness.author.main.getByRole('button', { name: '重做', exact: true }).click();
  await expect.poll(async () => componentOf(await draft(harness.authorExtensions), second.readout).text).toBe('来源更新后的读数');
  await selectComponent(harness.author, second.root); group = await propertyGroup(harness.author, 'prefab');
  await confirmed(harness.author.main, group.getByRole('button', { name: '恢复整个实例', exact: true }), '恢复来源的所有字段');
  await expect.poll(async () => componentOf(await draft(harness.authorExtensions), second.title).text).toBe('音乐');
  assert.equal(componentOf(await draft(harness.authorExtensions), second.readout).text, '来源更新后的读数');
  evidence.fieldStates = states; evidence.position = position;
  evidence.screenshot = await screenshot(harness, harness.author.main, '02-prefab-fields-update-undo');
}

async function verifyDeletionProtection(harness: Harness, evidence: Record<string, unknown>) {
  await saveEditor(harness.author, harness.authorExtensions, harness.fixture.authorFile, harness.run);
  const before = await draft(harness.authorExtensions), fileHash = await storageDigest(harness.fixture.authorFile);
  await selectComponent(harness.author, generalizationIds.readout);
  await harness.author.main.getByRole('button', { name: '删除控件', exact: true }).click();
  await expect(harness.author.main.getByRole('alert').filter({ hasText: /蓝图|动画|引用/ })).toBeVisible();
  assert.deepEqual(await draft(harness.authorExtensions), before);
  assert.equal(await storageDigest(harness.fixture.authorFile), fileHash);
  evidence.referenceGraph = before.blueprints.find(graph => graph.id === generalizationIds.referenceGraph);
  evidence.animation = before.ui.animations?.find(animation => animation.id === generalizationIds.animation);
  evidence.fileSha256 = fileHash; evidence.screenshot = await screenshot(harness, harness.author.main, '03-reference-deletion-blocked');
}

async function verifyTextSource(harness: Harness, evidence: Record<string, unknown>) {
  const { main } = harness.author, extensions = harness.authorExtensions;
  await main.locator('[data-workspace-tab="blueprint"]').click();
  await main.getByRole('combobox', { name: '新建组件或脚本', exact: true }).selectOption('function');
  const script = main.getByRole('region', { name: '脚本实现', exact: true });
  const source = script.getByRole('textbox', { name: '脚本源码', exact: true });
  const apply = script.getByRole('button', { name: '检查并应用接口', exact: true });
  const status = script.getByRole('status');
  const name = script.getByRole('textbox', { name: '脚本名称', exact: true });
  await name.fill(generalizationNames.function); await name.press('Enter');
  await source.fill(formatterSource); await apply.click();
  await expect(status).toContainText('函数接口已同步');
  const getGraph = async () => (await draft(extensions)).blueprints.find(graph => graph.name === generalizationNames.function);
  await expect.poll(async () => (await getGraph())?.exposedOutputs[0]?.dataType).toBe('string');
  const previous = await getGraph(); assert.ok(previous?.script);
  const badSource = 'function format_volume(other: number): string {\n  return missingFunction(other);\n}';
  await source.fill(badSource); await apply.click();
  await expect(status).toContainText(/第 2 行，第 \d+ 列.*不支持调用/);
  await expect(source).toBeFocused();
  const offset = badSource.indexOf('missingFunction');
  const selected = await source.evaluate((element: HTMLTextAreaElement) => [element.selectionStart, element.selectionEnd]);
  assert.deepEqual(selected, [offset, offset + 1]);
  await expect.poll(async () => (await getGraph())?.script?.source).toBe(badSource);
  const invalid = await getGraph(); assert.ok(invalid);
  assert.deepEqual(invalid.exposedInputs, previous.exposedInputs); assert.deepEqual(invalid.exposedOutputs, previous.exposedOutputs);
  evidence.diagnostic = await status.innerText(); evidence.selected = selected;
  evidence.screenshot = await screenshot(harness, main, '04-text-source-diagnostic');
  await source.fill(formatterSource); await apply.click();
  await expect(status).toContainText('函数接口已同步');
  await expect.poll(async () => (await getGraph())?.script?.source).toBe(formatterSource);
  evidence.graphId = previous.id;
  evidence.save = await saveEditor(harness.author, extensions, harness.fixture.authorFile, harness.run);
}

function manager(page: Page) { return page.getByRole('dialog', { name: '扩展', exact: true }); }
function extensionDetail(page: Page) { return manager(page).getByRole('region', { name: '扩展详情', exact: true }); }
function extensionReview(page: Page) { return manager(page).getByRole('region', { name: '影响预览', exact: true }); }
function mountPanel(page: Page) { return extensionDetail(page).getByRole('region', { name: '开发包挂载', exact: true }); }
function button(parent: Page | Locator, name: string) { return parent.getByRole('button', { name, exact: true }); }

async function authorPackage(harness: Harness, metadata: typeof generalizationMetadata, selection: 'prefab' | 'say') {
  const { author, authorExtensions: extensions, fixture, run } = harness;
  await extensions.bringToFront(); await button(manager(extensions), '制作扩展…').click();
  const form = extensions.getByRole('dialog', { name: '制作扩展', exact: true });
  for (const [label, value] of [['扩展名称', metadata.name], ['作者', metadata.author], ['许可', metadata.license], ['简介', metadata.description]]) {
    await form.getByLabel(label, { exact: true }).fill(value);
  }
  await revealDetails(form, '高级设置');
  await form.getByLabel('扩展编号', { exact: true }).fill(metadata.id);
  await form.getByLabel('版本号', { exact: true }).fill(metadata.version);
  if (selection === 'prefab') await form.locator(`[data-extension-prefab-choice="${harness.prefab}"]`).check();
  else await form.getByRole('group', { name: '要分享的页面', exact: true }).getByRole('checkbox', { name: new RegExp('^' + pageName('say')) }).check();
  await expect(form.locator('input[type=checkbox]:checked')).toHaveCount(1);
  await button(form, '检查内容').click();
  const review = form.getByRole('region', { name: '导出预览', exact: true });
  await expect(review).toBeVisible();
  if (selection === 'prefab') {
    await expect(review).toContainText('1 个控件预制体');
    await expect(review).toContainText('1 个变量接口');
  } else {
    await button(review, '保存制作配置').click();
    await expect(form.getByText(/制作配置已保存/)).toBeVisible();
    const settings = JSON.parse(await fs.readFile(path.join(fixture.authorDirectory, extensionDevelopmentSettingsFile), 'utf8'));
    assert.equal(settings.metadata.id, metadata.id); assert.deepEqual(settings.selection.pages, ['say']);
  }
  await chooseGeneralizationFile(author, run, fixture.packages);
  await button(review, '选择文件夹并保存').click();
  await expect(form.getByRole('heading', { name: '扩展已保存', exact: true })).toBeVisible({ timeout: 30_000 });
  const choice = (await generalizationNativeState(author)).calls.at(-1);
  assert.equal(choice?.ownerUrl, extensions.url()); assert.deepEqual(choice?.files, [fixture.packages]);
  await button(form, '完成').click(); await expect(form).toBeHidden();
  const folder = containedStoragePath(run.scratch, path.join(fixture.packages, `${metadata.id}-${metadata.version}`));
  const source = await readExtensionFolder(folder);
  assert.equal(source.manifest.id, metadata.id); assert.equal(source.manifest.version, metadata.version);
  return { folder, source };
}

async function importAndReview(editor: GeneralizationEditor, extensions: Page, run: GeneralizationRun, folder: string, manifest: ExtensionManifest) {
  await extensions.bringToFront();
  await chooseGeneralizationFile(editor, run, path.join(folder, extensionManifestFile));
  await button(manager(extensions), '选择本地扩展…').click();
  await manager(extensions).locator(`[data-extension-id="${manifest.id}"]`).click();
  const detail = extensionDetail(extensions);
  for (const binding of manifest.bindings) {
    const select = detail.getByLabel('作品参数：' + binding.name, { exact: true });
    await expect(select.locator(`option[value="${generalizationIds.incompatibleAlpha}"]`)).toHaveCount(0);
    await select.selectOption(generalizationIds.recipientAlpha);
  }
  await button(detail, '添加到项目').click();
  const review = extensionReview(extensions); await expect(review).toBeVisible(); return review;
}

async function installedOnDisk(harness: Harness, packageId: string) {
  const project = await readGeneralizationProject(harness.run, harness.fixture.recipientFile);
  const record = project.extensions?.installed.find(item => item.id === packageId);
  assert.ok(record, '接收工程没有安装预期扩展：' + packageId);
  return record;
}

async function verifyPrefabPortability(harness: Harness, evidence: Record<string, unknown>) {
  const { fixture, run } = harness;
  const exported = await authorPackage(harness, prefabMetadata, 'prefab');
  assert.deepEqual(exported.source.manifest.provides.map(item => item.kind), ['prefab']);
  assert.deepEqual(exported.source.manifest.bindings, [{ id: generalizationIds.alpha, name: generalizationNames.alpha, type: 'number', access: 'read' }]);
  const originalHash = await storageDigest(fixture.recipientImage);
  const recipient = await launchGeneralizationEditor(run, 'recipient', fixture.recipientFile, harness.editors);
  harness.recipient = recipient; await installGeneralizationNativeProbe(recipient, run);
  const extensions = await openExtensions(recipient); harness.recipientExtensions = extensions;
  const review = await importAndReview(recipient, extensions, run, exported.folder, exported.source.manifest);
  await button(review, '确认添加').click(); await expect(review).toBeHidden();
  const record = await installedOnDisk(harness, prefabMetadata.id);
  assert.equal(record.bindings[generalizationIds.alpha], generalizationIds.recipientAlpha);
  const resource = record.resources.find(item => item.kind === 'prefab');
  assert.ok(resource?.kind === 'prefab');
  const installed = await readGeneralizationProject(run, fixture.recipientFile);
  assert.equal(installed.ui.prefabInstances?.length ?? 0, 0);
  assert.equal(installed.ui.components.length, fixture.recipient.ui.components.length);
  const prefab = prefabOf(installed, resource.projectId);
  assert.deepEqual(prefab.bindings.map(binding => binding.id), [generalizationIds.recipientAlpha]);
  await design(recipient);
  const row = await insertPrefab(recipient, extensions, prefab.id, generalizationIds.alternateAlpha);
  await saveEditor(recipient, extensions, fixture.recipientFile, run);
  const saved = await readGeneralizationProject(run, fixture.recipientFile);
  assert.equal(componentOf(saved, row.root).propertyControls?.opacity?.parameterId, generalizationIds.alternateAlpha);
  assert.equal(componentOf(saved, generalizationIds.recipientCaption).text, '作品自己保留的标题');
  assert.deepEqual(storageNarrative(saved), storageNarrative(fixture.recipient));
  assert.deepEqual(saved.variables, fixture.recipient.variables);
  assert.equal(await storageDigest(fixture.recipientImage), originalHash);
  evidence.manifest = exported.source.manifest; evidence.installBindings = record.bindings; evidence.instance = instanceOf(saved, row.instance);
  evidence.recipientPictureSha256 = originalHash;
  evidence.screenshot = await screenshot(harness, recipient.main, '05-prefab-import-and-binding');
}

async function expectMountState(page: Page, state: string) {
  await openExtensionDisclosure(extensionDetail(page), '开发者选项');
  await expect(mountPanel(page).locator('[data-extension-mount-state]')).toHaveAttribute('data-extension-mount-state', state, { timeout: 20_000 });
  await expect(button(mountPanel(page), state === 'unmounted' ? '选择开发工程…' : '检查修改')).toBeEnabled();
}

async function developmentText(harness: Harness, value: string) {
  await design(harness.author, 'say'); await selectComponent(harness.author, generalizationIds.caption);
  await editText(harness.author, '文字', value);
  await expect.poll(async () => componentOf(await draft(harness.authorExtensions), generalizationIds.caption).text).toBe(value);
  await saveEditor(harness.author, harness.authorExtensions, harness.fixture.authorFile, harness.run);
  assert.equal(componentOf(await readGeneralizationProject(harness.run, harness.fixture.authorFile), generalizationIds.caption).text, value);
}

async function verifyDevelopmentMount(harness: Harness, evidence: Record<string, unknown>) {
  const { fixture, run, recipient: editor, recipientExtensions: extensions } = harness;
  assert.ok(editor && extensions);
  const exported = await authorPackage(harness, releaseMetadata, 'say');
  const exportedHashes = await storageTreeHashes(exported.folder);
  let review = await importAndReview(editor, extensions, run, exported.folder, exported.source.manifest);
  await button(review, '确认添加').click(); await expect(review).toBeHidden();
  const release = await installedOnDisk(harness, releaseMetadata.id);
  const library = containedStoragePath(run.scratch, path.join(run.scratch, 'profiles', editor.role, 'extensions'));
  const libraryHashes = await storageTreeHashes(library);
  assert.ok(Object.keys(libraryHashes).length > 0);
  const readCaption = async () => {
    const page = (await installedOnDisk(harness, releaseMetadata.id)).resources.find(resource => resource.kind === 'page');
    assert.ok(page?.kind === 'page');
    return page.baseline.components.find(item => item.name === generalizationNames.caption)?.text;
  };
  await expectMountState(extensions, 'unmounted');
  const releasedText = '发行版的共享页面文字', changedText = '开发源更新后的对白页';
  assert.equal(await readCaption(), releasedText);
  await chooseGeneralizationFile(editor, run, fixture.authorFile);
  await button(mountPanel(extensions), '选择开发工程…').click();
  review = extensionReview(extensions);
  await expect(review).toBeVisible();
  const choice = (await generalizationNativeState(editor)).calls.at(-1);
  assert.equal(choice?.ownerUrl, extensions.url()); assert.deepEqual(choice?.files, [fixture.authorFile]);
  const beforeFirstConfirm = await storageDigest(fixture.recipientFile);
  assert.equal((await installedOnDisk(harness, releaseMetadata.id)).development, undefined);
  await button(review, '取消').click(); await expect(review).toBeHidden();
  assert.equal(await storageDigest(fixture.recipientFile), beforeFirstConfirm);
  await chooseGeneralizationFile(editor, run, fixture.authorFile);
  await button(mountPanel(extensions), '选择开发工程…').click();
  await button(review, '确认采用开发快照').click(); await expect(review).toBeHidden();
  await expectMountState(extensions, 'current');
  const mounted = await installedOnDisk(harness, releaseMetadata.id); assert.ok(mounted.development);
  assert.equal(mounted.development.release.version, release.version);
  assert.ok(!(await fs.readFile(fixture.recipientFile, 'utf8')).includes(JSON.stringify(fixture.authorFile).slice(1, -1)), '工程不应保存绝对开发源路径。');

  await developmentText(harness, changedText);
  await extensions.bringToFront(); await button(mountPanel(extensions), '检查修改').click();
  await expectMountState(extensions, 'changed'); assert.equal(await readCaption(), releasedText);
  await button(mountPanel(extensions), '预览开发更新').click();
  await expect(button(review, '确认采用开发快照')).toBeEnabled();
  const beforeStale = await storageDigest(fixture.recipientFile);
  await writeGeneralizationPicture(run.scratch, fixture.authorImage, 'changed');
  await button(review, '确认采用开发快照').click();
  const error = manager(extensions).locator('.extension-feedback').getByRole('alert');
  await expect(error).toContainText(/预览后已变化|重新预览/);
  assert.equal(await storageDigest(fixture.recipientFile), beforeStale);
  evidence.rejection = await error.innerText();
  await button(review, '取消').click(); await expect(review).toBeHidden();
  await button(mountPanel(extensions), '预览开发更新').click();
  await button(review, '确认采用开发快照').click(); await expect(review).toBeHidden();
  await expectMountState(extensions, 'current');
  const refreshed = await installedOnDisk(harness, releaseMetadata.id); assert.ok(refreshed.development);
  assert.notEqual(refreshed.development.fingerprint, mounted.development.fingerprint);
  assert.equal(await readCaption(), changedText);

  const config = containedStoragePath(run.scratch, path.join(fixture.authorDirectory, extensionDevelopmentSettingsFile));
  const unavailableConfig = containedStoragePath(run.scratch, path.join(fixture.authorDirectory, 'development-config-unavailable.json'));
  await fs.rename(config, unavailableConfig);
  await button(mountPanel(extensions), '检查修改').click(); await expectMountState(extensions, 'missing');
  await expect(mountPanel(extensions)).toContainText('失联');
  await expect(button(mountPanel(extensions), '预览开发更新')).toBeDisabled();
  assert.equal(await readCaption(), changedText);
  evidence.missing = await screenshot(harness, extensions, '06-development-source-missing');
  await button(mountPanel(extensions), '切回发行版本…').click();
  await expect(button(review, '确认切回发行版本')).toBeEnabled(); assert.equal(await readCaption(), changedText);
  await button(review, '确认切回发行版本').click(); await expect(review).toBeHidden();
  await expectMountState(extensions, 'unmounted');
  assert.equal((await installedOnDisk(harness, releaseMetadata.id)).development, undefined);
  assert.equal(await readCaption(), releasedText);
  assert.deepEqual(await storageTreeHashes(exported.folder), exportedHashes);
  assert.deepEqual(await storageTreeHashes(library), libraryHashes);
  evidence.release = release.version; evidence.fingerprints = [mounted.development.fingerprint, refreshed.development.fingerprint];
  evidence.releaseRestored = await screenshot(harness, extensions, '07-development-return-to-release');
}

async function verifyWindowSession(harness: Harness, evidence: Record<string, unknown>) {
  const { fixture, run, recipient: editor, recipientExtensions: extensions } = harness;
  assert.ok(editor && extensions);
  const review = extensionReview(extensions);
  const before = await extensionContext(extensions), recipientHash = await storageDigest(fixture.recipientFile);
  await openExtensionDisclosure(extensionDetail(extensions), '管理已添加的内容'); await button(extensionDetail(extensions), '移除扩展').click(); await expect(button(review, '确认移除')).toBeEnabled();
  await design(editor, 'main'); await selectComponent(editor, generalizationIds.recipientCaption);
  const replacement = '主窗草稿使旧扩展预览过期';
  await editText(editor, '文字', replacement);
  await expect(manager(extensions).getByRole('status', { name: '作品同步状态' })).toContainText('未保存');
  await expect(review.getByRole('alert')).toContainText('工程已变化');
  await expect(button(review, '确认移除')).toBeDisabled();
  assert.equal(await storageDigest(fixture.recipientFile), recipientHash);
  evidence.stale = await screenshot(harness, extensions, '08-stale-preview-after-main-draft');
  await button(review, '取消').click();
  await saveEditor(editor, extensions, fixture.recipientFile, run);
  assert.equal(componentOf(await readGeneralizationProject(run, fixture.recipientFile), generalizationIds.recipientCaption).text, replacement);
  assert.ok(await installedOnDisk(harness, releaseMetadata.id));

  await openExtensionDisclosure(extensionDetail(extensions), '管理已添加的内容'); await button(extensionDetail(extensions), '移除扩展').click(); await expect(button(review, '确认移除')).toBeEnabled();
  const sameIdHash = await storageDigest(fixture.sameIdFile), currentHash = await storageDigest(fixture.recipientFile);
  await chooseGeneralizationFile(editor, run, fixture.sameIdFile);
  await button(editor.main, '打开工程').click();
  await expect(editor.main.locator('.project-title strong')).toHaveText(fixture.sameId.name);
  await expect(manager(extensions).locator('.extension-project-name')).toHaveText(fixture.sameId.name);
  await expect(review).toBeHidden();
  const after = await extensionContext(extensions); assert.equal(after.project.id, before.project.id);
  assert.notEqual(after.sessionKey, before.sessionKey);
  assert.equal(await storageDigest(fixture.recipientFile), currentHash);
  assert.equal(await storageDigest(fixture.sameIdFile), sameIdHash);
  evidence.sessions = { before: before.sessionKey, after: after.sessionKey, sameProjectId: before.project.id };
}

async function stageTemplates(harnessRoot: string, run: GeneralizationRun, fixture: Fixture) {
  const copies = [];
  for (const template of templateCases) {
    const source = templateFixtureDirectory(harnessRoot, template.slug), retired = isRetiredTemplateFixture(template.slug);
    const hashes = await storageTreeHashes(source);
    assert.ok(hashes['project.vns.json'], '缺少模板样本：' + template.slug);
    const destination = retired
      ? await stageRetiredLocalTemplate(harnessRoot, containedStoragePath(run.scratch, path.join(run.scratch, 'profiles', 'recipient', 'templates')), template.slug)
      : containedStoragePath(run.scratch, path.join(fixture.contentRoot, 'templates', template.slug));
    if (!retired) await fs.cp(source, destination, { recursive: true, force: false, errorOnExist: true });
    assert.deepEqual(await storageTreeHashes(destination), hashes);
    copies.push({ template, project: await readGeneralizationProject(run, path.join(destination, 'project.vns.json')), hashes, retired, source });
  }
  return copies;
}

async function verifyTemplates(harness: Harness, staged: Awaited<ReturnType<typeof stageTemplates>>, evidence: Record<string, unknown>) {
  const editor = harness.recipient; assert.ok(editor);
  const browser = editor.main.getByRole('main', { name: '项目窗口', exact: true });
  const parent = containedStoragePath(harness.run.scratch, path.join(harness.run.scratch, 'template-projects'));
  await fs.mkdir(parent);
  const cases = [];
  for (const { template, project, hashes, retired, source } of staged) {
    await editor.main.bringToFront(); await button(editor.main, '项目窗口').click();
    const catalog: ProjectTemplateInfo[] = await editor.main.evaluate(async (): Promise<ProjectTemplateInfo[]> => (await window.studio!.getProjectHub!()).templates);
    const offered: ProjectTemplateInfo | undefined = catalog.find(item => item.id === `builtin:${template.slug}`);
    assert.ok(offered?.available); assert.equal(offered.builtin, !retired); assert.equal(offered.customized, retired);
    await button(browser.getByRole('navigation', { name: '项目操作' }), '新建项目').click();
    const grid = browser.getByRole('group', { name: '选择项目模板', exact: true });
    for (const { template: discovered } of staged) await expect(grid.getByRole('button').filter({ hasText: discovered.name })).toBeEnabled();
    await grid.getByRole('button').filter({ hasText: template.name }).click();
    await browser.getByLabel('新项目名称', { exact: true }).fill(template.copyName);
    await browser.getByLabel('新项目保存位置', { exact: true }).fill(parent);
    const image = await screenshot(harness, editor.main, '09-template-' + template.slug);
    await button(browser, '创建并打开项目').click();
    await expect(editor.main.locator('.project-title strong')).toHaveText(template.copyName, { timeout: 30_000 });
    await expect(browser).toBeHidden();
    const file = containedStoragePath(harness.run.scratch, path.join(parent, projectFolderName(template.copyName), 'project.vns.json'));
    const opened: ProjectSession = await editor.main.evaluate(() => window.studio!.getInitial());
    assert.equal(opened.path, file); assert.equal(opened.template, undefined);
    const copy = await readGeneralizationProject(harness.run, file);
    assert.notEqual(copy.id, project.id); assert.equal(copy.name, template.copyName);
    assert.deepEqual(storageNarrative(copy), storageNarrative(project));
    assert.equal(copy.ui.prefabInstances?.filter(instance => instance.prefabId === template.prefab).length, template.instanceCount);
    if (template.slug === 'studio-wayfarer') harness.wayfarerFile = file;
    assert.deepEqual(await storageTreeHashes(source), hashes);
    cases.push({ template: 'builtin:' + template.slug, sourceSha256: hashes['project.vns.json'], builtin: offered.builtin, copyId: copy.id, file, image });
  }
  evidence.cases = cases;
}

async function verifyWayfarerSettings(harness: Harness, evidence: Record<string, unknown>) {
  const { run, recipient: editor, wayfarerFile: file } = harness;
  assert.ok(editor && file);
  const project = await readGeneralizationProject(run, file), original = await storageDigest(file);
  await chooseGeneralizationFile(editor, run, file);
  await button(editor.main, '打开工程').click();
  await expect(editor.main.locator('.project-title strong')).toHaveText(project.name);
  await design(editor);
  const preview = await openUiPreviewWindow(editor.app, editor.main);
  const current = preview.getByLabel('当前预演页面', { exact: true });
  await expect(current).toHaveText('设置');
  const target = (id: string) => preview.locator(`[data-preview-component="${id}"]`);
  const channel = (preference: 'musicVolume' | 'soundVolume', title: string) => {
    const control = project.ui.components.find(component => component.kind === 'preference' && component.page === 'preferences' && component.preference === preference);
    assert.ok(control?.objectId);
    const owner = project.ui.components.find(component => component.id === control.objectId && component.objectRoot);
    const shown = owner?.scriptBehaviors?.find(script => script.event === 'show' && script.definition);
    assert.deepEqual(shown?.inputs.slider, { source: 'component', componentId: control.id });
    const text = shown?.inputs.target; assert.ok(text?.source === 'component');
    const readout = project.ui.components.find(component => component.id === text.componentId && component.page === control.page && component.kind === 'text');
    const initial = preferenceInfo(project, preference).initial;
    assert.ok(readout && typeof initial === 'number' && initial > 0);
    return { name: title, slider: target(control.id).locator('input[type=range]'), readout: target(readout.id), initial };
  };
  const music = channel('musicVolume', '音乐'), sound = channel('soundVolume', '音效');
  const expectValue = async (item: typeof music, value: number) => {
    await expect(item.slider).toHaveAttribute('aria-valuenow', String(value));
    await expect(item.readout).toHaveText(value === 0 ? '静音' : `${Math.round(value * 100)}%`);
  };
  await expectValue(music, music.initial); await expectValue(sound, sound.initial);
  await expect(target('wayfarer_setting_readout_3')).toHaveText('35 字/秒');
  await expect(target('wayfarer_setting_readout_4')).toHaveText('15 秒');
  await music.slider.press('Home'); await expectValue(music, 0); await expectValue(sound, sound.initial);
  await sound.slider.press('Home'); await expectValue(music, 0); await expectValue(sound, 0);
  const reset = button(preview, '恢复默认');
  const prompt = preview.getByLabel('确认提示', { exact: true });
  await reset.click(); await expect(prompt).toHaveText('恢复全部初始设置吗？');
  await target('wayfarer_messagebox_no').click(); await expect(prompt).toBeHidden();
  await expectValue(music, 0); await expectValue(sound, 0);
  evidence.cancelled = await screenshot(harness, preview, '10-wayfarer-reset-cancelled');
  await reset.click(); await expect(prompt).toHaveText('恢复全部初始设置吗？');
  await target('wayfarer_messagebox_yes').click(); await expect(prompt).toBeHidden();
  await expect(current).toHaveText('设置');
  await expectValue(music, music.initial); await expectValue(sound, sound.initial);
  assert.equal(await storageDigest(file), original, '预演设置不得写回项目。');
  evidence.confirmed = await screenshot(harness, preview, '10-wayfarer-reset-confirmed');
  evidence.defaults = { music: music.initial, sound: sound.initial, unchangedProject: original };
  await editor.app.evaluate(({ BrowserWindow }, url) => {
    const window = BrowserWindow.getAllWindows().find(candidate => candidate.webContents.getURL() === url);
    if (window) setImmediate(() => window.close());
  }, preview.url());
  await expect.poll(() => preview.isClosed()).toBe(true);
}

async function main() {
  const run = await createPackageGeneralizationRun(root), editors: GeneralizationEditor[] = [], checks: Check[] = [];
  const environment = Object.fromEntries(['VNS_CONTENT_ROOT', 'VNS_TEST_ROOT', 'TEMP', 'TMP'].map(name => [name, process.env[name]]));
  let harness: Harness | undefined, identity: unknown, finalIdentity: unknown, error: unknown;
  try {
    identity = await generalizationBuildIdentity(root, buildHarness);
    const fixture = await createPackageGeneralizationFixture(run);
    const stagedTemplates = await stageTemplates(root, run, fixture);
    process.env.VNS_CONTENT_ROOT = fixture.contentRoot; delete process.env.VNS_TEST_ROOT;
    process.env.TEMP = fixture.temporary; process.env.TMP = fixture.temporary;
    const author = await launchGeneralizationEditor(run, 'author', fixture.authorFile, editors);
    await installGeneralizationNativeProbe(author, run);
    harness = { run, fixture, editors, checks, author, authorExtensions: await openExtensions(author) };
    await check(harness, 'prefab-creation', '实际控件树创建与两个实例的内部标识隔离', evidence => verifyPrefabCreation(harness!, evidence));
    await check(harness, 'prefab-fields', '公开字段三态、写回来源、显式更新、恢复与撤销重做', evidence => verifyPrefabFields(harness!, evidence));
    await check(harness, 'reference-deletion', '被蓝图和动画引用的控件拒绝删除且草稿磁盘不变', evidence => verifyDeletionProtection(harness!, evidence));
    await check(harness, 'text-source', '脚本函数真实编辑、源码行列诊断、不可用源码不静默应用', evidence => verifyTextSource(harness!, evidence));
    await check(harness, 'prefab-portability', '仅预制体分享、跨作品显式同类型绑定与原内容保护', evidence => verifyPrefabPortability(harness!, evidence));
    await check(harness, 'development-mount', '开发挂载与刷新、源过期和失联保护、切回发行版本', evidence => verifyDevelopmentMount(harness!, evidence));
    await check(harness, 'window-session', '主窗草稿及同编号另文件使扩展窗口旧预览失效', evidence => verifyWindowSession(harness!, evidence));
    await check(harness, 'template-discovery', '从随附松风模板以及以前保存的行旅本机模板各自新建', evidence => verifyTemplates(harness!, stagedTemplates, evidence));
    await check(harness, 'wayfarer-settings-preview', '行旅设置预演独立调节两路音量，取消保留静音，确认恢复后读数与滑条同步', evidence => verifyWayfarerSettings(harness!, evidence));
    await check(harness, 'normal-close', '主窗口正常关闭，同时收起扩展窗口并返回退出码 0', async evidence => {
      for (const editor of editors) {
        const extensions = editor === author ? harness!.authorExtensions : harness!.recipientExtensions!;
        const session = await editor.main.evaluate(() => window.studio!.getInitial());
        assert.ok(session.path);
        await saveEditor(editor, extensions, session.path, run);
        assert.deepEqual(editor.errors, [], '本轮窗口不能存在未处理 renderer 异常。');
        assert.ok(!extensions.isClosed());
        await closeGeneralizationEditorNormally(editor);
      }
      assert.ok(editors.length === 2 && editors.every(editor => editor.record.normalClose));
      evidence.processes = editors.map(editor => editor.record);
    });
  } catch (caught) { error = caught; }
  finally {
    for (const editor of editors) {
      if (editor.process.exitCode === null && editor.process.signalCode === null) {
        await releaseGeneralizationChooser(editor).catch(() => undefined);
        await stopGeneralizationEditor(editor).catch(caught => { error ??= caught; });
      }
      try {
        await fs.writeFile(path.join(run.output, editor.role + '-electron.log'), editor.logs.join(''), 'utf8');
        await saveJson(run, editor.role + '-page-errors.json', editor.errors);
      } catch (caught) { error ??= caught; }
    }
    try { finalIdentity = await generalizationBuildIdentity(root, buildHarness); assert.deepEqual(finalIdentity, identity, '验收期间源码和构建必须保持同一版本。'); }
    catch (caught) { error ??= caught; }
    for (const [name, value] of Object.entries(environment)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    const cleanup = await cleanPackageGeneralizationScratch(run, editors);
    if (cleanup.errors.length) error ??= new Error('本轮 scratch 清理失败；保留并停止，不重试：' + cleanup.errors.join('\n'));
    await saveJson(run, 'final-audit.json', { passed: !error, error: error ? failure(error) : undefined, buildBefore: identity, buildAfter: finalIdentity, processes: editors.map(editor => editor.record), cleanup, checks });
    console.log(JSON.stringify({ output: run.output, passed: !error, checks: checks.map(entry => ({ id: entry.id, status: entry.status })), cleanup }, null, 2));
  }
  if (error) throw error;
}

main().catch(error => { console.error(failure(error)); process.exitCode = 1; });
