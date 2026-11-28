import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { projectSchema, type Project } from '../src/core/model';
import { uiControllerReuseProjectFormat } from '../src/core/project-format';
import { uiControllerRouteKey } from '../src/core/ui-controller-routes';
import type { UiControllerRoute } from '../src/core/ui-controller-schema';
import { saveProject } from '../src/desktop/project-store';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { openUiPageSettings } from './lib/ui-design-controls';
import { uiObjectsDigest } from './lib/ui-objects-fixture';
import { controllerQa, createUiPageControllerFixture, createUiPageControllerRunDirectory, textInspectorQa, textReceiverQa, uiTextInspectorEvidence } from './lib/ui-page-controller-fixture';
import { openUiPreviewWindow, showUiPreviewTestData } from './lib/ui-preview-window';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const textInspector = process.argv.includes('--text-inspector');
const { root, output, scratch } = await createUiPageControllerRunDirectory('editor', textInspector ? uiTextInspectorEvidence : undefined);
const projectFile = path.join(scratch, 'project', 'project.vns.json');
const profile = path.join(scratch, 'profile'), content = path.join(scratch, 'content'), temp = path.join(scratch, 'temp');
const isolated = { VNS_CONTENT_ROOT: content, TEMP: temp, TMP: temp };
const previous = Object.fromEntries(Object.keys(isolated).map(key => [key, process.env[key]]));
const { ids, title, parameter, customName } = controllerQa;
const checks: string[] = [], errors: string[] = [];
const processes: { pid?: number; code: number | null; signal: string | null; normal: boolean }[] = [];
const evidence: Record<string, unknown> = {};
let app: ElectronApplication | undefined, page: Page | undefined, preview: Page | undefined;
let failure: unknown, phase = '准备隔离工程';

function editor() { assert.ok(page); return page; }
const button = (name: string) => editor().getByRole('button', { name, exact: true });
const hierarchy = (id: string) => editor().locator(`[data-hierarchy-id="${id}"]`);
const inspector = () => editor().locator('.ui-inspector');
const group = (name: string) => inspector().locator(`[data-ui-inspector-group="${name}"]`);
const controller = (id: string) => inspector().locator(`[data-ui-page-controller="${id}"]`);
const row = (owner: string, key: string) => controller(owner).locator(`[data-ui-controller-route=${JSON.stringify(key)}]`);
const target = (owner: string, key: string) => row(owner, key).getByRole('combobox');
const notice = () => inspector().getByRole('note', { name: '控制器来源' });
const read = async () => projectSchema.parse(JSON.parse(await fs.readFile(projectFile, 'utf8')));
const rawComponents = (project: Project) => [...project.ui.components, ...project.ui.customPages.flatMap(custom => custom.components)];
function component(project: Project, id: string) { const found = rawComponents(project).find(item => item.id === id); assert.ok(found, id); return found; }
const report = (status: string) => fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ suite: textInspector ? 'text-inspector' : 'page-controller', status, phase, checks, errors, processes, evidence, ...(failure ? { error: failure instanceof Error ? failure.stack : String(failure) } : {}) }, null, 2));

async function check(name: string, run: () => Promise<void>) {
  phase = name; await run(); checks.push(name); await report('running'); console.log('通过：' + name);
}

async function capture(name: string, window = editor()) {
  const file = path.join(output, name + '.png');
  await window.screenshot({ path: file });
  return { file: path.basename(file), sha256: await uiObjectsDigest(file) };
}

async function design(value: string) {
  const picker = editor().getByLabel('设计页面', { exact: true });
  await picker.selectOption(value); await expect(picker).toHaveValue(value);
  await editor().getByLabel('画面缩放比例', { exact: true }).selectOption('50');
}

async function launch() {
  app = await launchDesktopFixture({ root, projectFile, profile });
  processes.push({ pid: app.process().pid, code: null, signal: null, normal: false });
  page = await app.firstWindow();
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(15000);
  await app.evaluate(({ BrowserWindow }) => {
    const owner = BrowserWindow.getAllWindows()[0];
    if (owner.isMaximized()) owner.unmaximize();
    owner.setContentSize(1500, 930); owner.webContents.setBackgroundThrottling(false);
  });
  await expect(page.locator('.project-title strong')).toHaveText(title, { timeout: 45000 });
  assert.equal(path.relative(path.join(root, 'dist/index.html'), fileURLToPath(page.url())), '', '必须使用本轮统一构建。');
  await page.locator('[data-workspace-tab="ui"]').click();
  await page.getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '设计', exact: true }).click();
  await design('main');
}

async function closePreview() {
  if (!preview || preview.isClosed()) return;
  const owned = preview;
  await owned.getByRole('button', { name: '关闭预览', exact: true }).click();
  await expect.poll(() => owned.isClosed()).toBe(true);
  preview = undefined; await editor().bringToFront();
}

async function openPreview(pageName: string) {
  assert.ok(app);
  preview = await openUiPreviewWindow(app, editor()); preview.setDefaultTimeout(15000);
  preview.on('pageerror', error => errors.push(error.message));
  await preview.bringToFront();
  await preview.getByLabel('画面缩放比例', { exact: true }).selectOption('fit');
  await expect(preview.getByLabel('当前预演页面', { exact: true })).toHaveText(pageName);
  return preview;
}

async function closeEditor() {
  await closePreview(); assert.ok(app);
  const owned = app, child = owned.process(), windows = owned.windows(), record = processes.at(-1)!;
  await owned.evaluate(({ BrowserWindow }, url) => {
    const window = BrowserWindow.getAllWindows().find(candidate => candidate.webContents.getURL() === url);
    if (!window) throw new Error('验收窗口已不存在。');
    setImmediate(() => window.close());
  }, editor().url());
  await expect.poll(() => windows.every(window => window.isClosed()), { timeout: 30000 }).toBe(true);
  await expect.poll(() => child.exitCode !== null || child.signalCode !== null, { timeout: 30000 }).toBe(true);
  record.code = child.exitCode; record.signal = child.signalCode; app = undefined; page = undefined;
  assert.equal(record.code, 0); assert.equal(record.signal, null); record.normal = true;
}

async function save() {
  if (await button('保存界面').isEnabled()) await button('保存界面').click();
  await expect(editor().locator('.ui-save-status')).toHaveText('已保存', { timeout: 30000 });
  return read();
}

async function select(id: string) {
  await hierarchy(id).locator('.ui-hierarchy-caption').click();
  await expect(hierarchy(id)).toHaveAttribute('aria-selected', 'true');
}

async function openGroup(name: string) {
  const targetGroup = group(name);
  await expect(targetGroup).toHaveCount(1);
  if (await targetGroup.getAttribute('open') === null) await targetGroup.locator(':scope > summary').click();
  await expect(targetGroup).toHaveJSProperty('open', true);
  return targetGroup;
}

async function install(owner: string, name: string) {
  await select(owner);
  await (await openGroup('object-components')).getByRole('button', { name: '为当前对象添加组件', exact: true }).click();
  const menu = inspector().getByRole('group', { name: '可添加的对象组件', exact: true });
  await menu.getByRole('button', { name: `添加${name}控制器`, exact: true }).click();
  await expect(controller(owner)).toBeVisible();
}

async function addRoute(owner: string, key: string, id?: string) {
  await controller(owner).getByLabel('控制器来源或动作', { exact: true }).selectOption(key);
  await controller(owner).getByRole('button', { name: '添加槽位', exact: true }).click();
  await expect(target(owner, key)).toHaveValue('');
  if (id) { await target(owner, key).selectOption(id); await expect(target(owner, key)).toHaveValue(id); }
  await expect(controller(owner).getByRole('alert')).toHaveCount(0);
}

function expectRoutes(project: Project, owner: string, ...routes: UiControllerRoute[]) {
  assert.deepEqual(component(project, owner).controller, { version: 1, routes });
}

async function checkTextInspector(baseline: Project, customId: string) {
  const { speakerTarget, port, standalone, attached, prefix } = textInspectorQa;
  const textField = () => group('content').getByRole('textbox', { name: '文字', exact: true });
  const detach = () => group('content').getByRole('button', { name: '解除旧绑定', exact: true });
  const previewText = (window: Page, id: string) => window.locator(`[data-preview-component="${id}"] .ui-text-content`);
  const editController = async (owner: string) => { await select(owner); await openGroup('object-components'); await openGroup('page-controller'); };
  const locateTarget = async (owner: string, key: string) => row(owner, key).getByRole('button', { name: '定位目标', exact: true }).click();
  const oldBinding = component(baseline, ids.body);
  const withoutBinding = { ...oldBinding }; delete withoutBinding.binding;
  const portRoute = { kind: 'pageInput', pageId: customId, parameterId: port.id, targetId: port.target, property: 'text' } as const;
  const portKey = uiControllerRouteKey(portRoute);

  async function contentWithoutSourceSelector() {
    const content = await openGroup('content');
    await expect(inspector().locator('select[aria-label="文字内容"]')).toHaveCount(0);
    await expect(inspector().getByText(/^(默认)?文字来源$/)).toHaveCount(0);
    for (const name of ['文字来源', '默认文字来源', '文字内容']) await expect(inspector().getByRole('combobox', { name, exact: true })).toHaveCount(0);
    return content;
  }

  async function nonEditableText() {
    const content = await contentWithoutSourceSelector();
    await expect(content.locator('input[aria-label="文字"]:not([readonly]):not([disabled]), textarea[aria-label="文字"]:not([readonly]):not([disabled]), [contenteditable="true"]')).toHaveCount(0);
    if (await textField().count()) await expect(textField()).not.toBeEditable();
  }

  async function checkControlled(source: string, owner: string, ownerName: string) {
    await nonEditableText();
    await expect(detach()).toHaveCount(0);
    await expect(notice()).toContainText(source);
    await notice().getByRole('button', { name: `定位${ownerName}`, exact: true }).click();
    await expect(hierarchy(owner)).toHaveAttribute('aria-selected', 'true');
    await openGroup('object-components'); await openGroup('page-controller');
    await expect(controller(owner)).toBeVisible();
  }

  async function configureAlternate() {
    await select(ids.alternateObject);
    const components = await openGroup('object-components');
    await components.locator(`[data-ui-object-component="${ids.alternate}"]`).getByRole('button', { name: /^配置.+组件$/ }).click();
    await expect(inspector()).toHaveAttribute('data-ui-object-attachment', ids.alternateObject);
  }

  await check('未接线的独立与对象文字仅编辑文字字段，添加菜单不提供旧系统文字绑定', async () => {
    await design('say'); await select(ids.speaker);
    await button('创建对象').click();
    const menu = editor().getByLabel('创建对象菜单', { exact: true });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('button', { name: '文字', exact: true })).toBeVisible();
    for (const name of ['当前对白', '当前说话人', '按钮悬停提示']) await expect(menu.getByRole('button', { name, exact: true })).toHaveCount(0);
    await menu.getByLabel('搜索可创建的对象', { exact: true }).press('Escape');
    await expect(menu).toBeHidden();
    await contentWithoutSourceSelector();
    await expect(textField()).toBeEditable(); await textField().fill(standalone);
    await expect(detach()).toHaveCount(0); await expect(notice()).toHaveCount(0);
    await configureAlternate(); await contentWithoutSourceSelector();
    await expect(textField()).toBeEditable(); await textField().fill(attached);
    await expect(detach()).toHaveCount(0); await expect(notice()).toHaveCount(0);
    const saved = await save();
    assert.deepEqual(component(saved, ids.speaker), { ...component(baseline, ids.speaker), text: standalone });
    assert.deepEqual(component(saved, ids.alternate), { ...component(baseline, ids.alternate), text: attached });
    evidence.unwired = await capture('01-unwired-attached-text');
  });

  await check('右键“文字”可关联参数，移除重复来源下拉但保留固定设计值', async () => {
    await select(ids.speaker);
    const content = await contentWithoutSourceSelector();
    await content.locator('.field[data-ui-property="text"] .field-label').click({ button: 'right' });
    await editor().getByRole('menu', { name: '属性控制菜单', exact: true }).getByRole('menuitem', { name: '关联参数…', exact: true }).click();
    const dialog = editor().getByRole('dialog', { name: '属性控制设置', exact: true });
    await dialog.getByLabel('控制方式', { exact: true }).selectOption('follow');
    await dialog.getByLabel('来源参数', { exact: true }).selectOption(parameter.id);
    await dialog.getByLabel('设置显示格式', { exact: true }).check();
    await dialog.getByLabel('显示文字前缀', { exact: true }).fill(prefix);
    await dialog.getByRole('button', { name: '应用设置', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await nonEditableText();
    await expect(content.getByRole('button', { name: '文字控制来源', exact: true })).toContainText(parameter.name);
    const saved = component(await save(), ids.speaker);
    assert.equal(saved.binding, undefined); assert.equal(saved.text, standalone);
    assert.equal(saved.propertyControls?.text?.mode, 'follow'); assert.equal(saved.propertyControls?.text?.parameterId, parameter.id);
    assert.equal(saved.propertyControls?.text?.format?.prefix, prefix);
    evidence.property = await capture('02-property-source');
  });

  await check('旧对白只读显示来源，显式解绑可撤销并保持其他属性关联', async () => {
    await select(ids.body); await nonEditableText();
    const content = group('content');
    const legacyField = content.locator('.field').filter({ has: editor().locator('.field-label').filter({ hasText: /^文字$/ }) });
    await expect(legacyField).toHaveCount(1);
    await expect(legacyField).toContainText('当前对白');
    await expect(detach()).toBeEnabled();
    evidence.legacy = await capture('03-legacy-dialogue');
    await detach().click(); await expect(textField()).toBeEditable(); await expect(textField()).toHaveValue(oldBinding.text);
    await expect(detach()).toHaveCount(0);
    await expect((await openGroup('property-binding')).locator('[data-linked-property="opacity"]')).toContainText(textInspectorQa.opacity.name);
    await button('撤销').click(); await nonEditableText(); await expect(detach()).toBeVisible();
    assert.deepEqual(component(await save(), ids.body), oldBinding);
    await closeEditor(); await launch(); await design('say'); await select(ids.body);
    await nonEditableText(); await expect(detach()).toBeVisible();
    assert.deepEqual(component(await read(), ids.body), oldBinding);
    const window = await openPreview('对话');
    await expect(previewText(window, ids.body)).toHaveText(controllerQa.first);
    await expect(previewText(window, ids.alternate)).toHaveText(attached);
    await closePreview();
  });

  await check('新建姓名接线与旧正文接管均只显示控制器来源，可定位且换目标恢复设计文字', async () => {
    await install(ids.say, '对话');
    await addRoute(ids.say, 'text:speaker', speakerTarget);
    await locateTarget(ids.say, 'text:speaker');
    await expect(hierarchy(speakerTarget)).toHaveAttribute('aria-selected', 'true');
    await checkControlled('当前说话人', ids.say, '对白路由对象');

    const settings = await openUiPageSettings(editor());
    await settings.getByRole('button', { name: '接管剩余配置', exact: true }).click();
    const review = settings.getByRole('list', { name: '将接管的页面联动', exact: true });
    await expect(review).toContainText('原正文文字 · 当前对白');
    await expect(review).not.toContainText('独立姓名文字');
    await settings.getByRole('button', { name: '确认接管剩余配置', exact: true }).click();
    await expect(hierarchy(ids.say)).toHaveAttribute('aria-selected', 'true');
    await openGroup('object-components'); await openGroup('page-controller');
    await expect(target(ids.say, 'text:dialogue')).toHaveValue(ids.body);
    const takenOver = await save();
    const connected = component(takenOver, ids.say).controller!;
    assert.ok(connected.routes.some(route => route.kind === 'text' && route.binding === 'speaker' && route.targetId === speakerTarget));
    assert.deepEqual(component(takenOver, ids.body), withoutBinding);
    await locateTarget(ids.say, 'text:dialogue');
    await expect(hierarchy(ids.body)).toHaveAttribute('aria-selected', 'true');
    await checkControlled('当前对白', ids.say, '对白路由对象');

    await target(ids.say, 'text:dialogue').selectOption(ids.alternate);
    await expect(target(ids.say, 'text:dialogue')).toHaveValue(ids.alternate);
    await locateTarget(ids.say, 'text:dialogue');
    await expect(inspector()).toHaveAttribute('data-ui-object-attachment', ids.alternateObject);
    await expect(hierarchy(ids.alternateObject)).toHaveAttribute('aria-selected', 'true');
    await nonEditableText();
    evidence.retarget = await capture('04-controller-owned-text');
    await checkControlled('当前对白', ids.say, '对白路由对象');
    await select(ids.body); await contentWithoutSourceSelector();
    await expect(textField()).toBeEditable(); await expect(textField()).toHaveValue(oldBinding.text);
    await expect(detach()).toHaveCount(0); await expect(notice()).toHaveCount(0);
    const saved = await save();
    assert.deepEqual(component(saved, ids.say).controller, { ...connected, routes: connected.routes.map(route => route.kind === 'text' && route.binding === 'dialogue' ? { ...route, targetId: ids.alternate } : route) });
    for (const id of [ids.speaker, ids.body, ids.alternate, ids.alternateObject, speakerTarget]) assert.deepEqual(component(saved, id), component(takenOver, id));
    assert.deepEqual(saved.nodes, baseline.nodes);
  });

  await check('控制器变量及“本次页面输入 → 文字”接线不出现无效编辑框', async () => {
    await design(customId); await install(ids.custom, customName);
    const variableKey = `display:text:${parameter.id}`;
    await addRoute(ids.custom, variableKey, ids.customText);
    await addRoute(ids.custom, portKey, port.target);
    await locateTarget(ids.custom, variableKey);
    await expect(hierarchy(ids.customText)).toHaveAttribute('aria-selected', 'true');
    await checkControlled(`${parameter.name} → 文字`, ids.custom, '登记路由对象');
    await locateTarget(ids.custom, portKey);
    await expect(hierarchy(port.target)).toHaveAttribute('aria-selected', 'true');
    await nonEditableText();
    evidence.pageInput = await capture('05-page-input-owned-text');
    await checkControlled(`${port.name} → 文字`, ids.custom, '登记路由对象');
    const saved = await save();
    expectRoutes(saved, ids.custom, { kind: 'display', property: 'text', parameterId: parameter.id, targetId: ids.customText }, portRoute);
    for (const id of [ids.customText, port.target]) assert.deepEqual(component(saved, id), component(baseline, id));
  });

  await check('点击行为按组件编号写指定同名文字，不改另一份或两份设计值', async () => {
    const { button: buttonId, graph, graphName, other, target: receiver, otherText, targetText, written } = textReceiverQa;
    assert.equal(component(baseline, buttonId).scriptBehaviors, undefined);
    await design('main'); await select(buttonId);
    await inspector().getByRole('button', { name: '为当前控件添加组件', exact: true }).click();
    await inspector().getByRole('group', { name: '可添加的组件', exact: true })
      .getByRole('button', { name: `添加自定义组件：${graphName}`, exact: true }).click();
    const behavior = inspector().locator('.ui-script-behavior').filter({ has: editor().getByLabel('target 来源', { exact: true }) });
    await expect(behavior.getByLabel('触发事件', { exact: true })).toHaveValue('click');
    const receiverPicker = behavior.getByLabel('target 组件', { exact: true });
    await expect(receiverPicker).toHaveValue('');
    const otherOption = receiverPicker.locator(`option[value="${other}"]`), receiverOption = receiverPicker.locator(`option[value="${receiver}"]`);
    const optionLabel = `脚本文字空对象 / ${textReceiverQa.name}（文字）`;
    await expect(otherOption).toHaveText(`${optionLabel} #1`);
    await expect(receiverOption).toHaveText(`${optionLabel} #2`);
    await expect(otherOption).toBeEnabled();
    await expect(receiverOption).toBeEnabled();
    await receiverPicker.selectOption(receiver); await expect(receiverPicker).toHaveValue(receiver);
    await behavior.getByLabel('value 值', { exact: true }).fill(written);
    const saved = await save();
    const [savedBehavior] = component(saved, buttonId).scriptBehaviors ?? [];
    assert.ok(savedBehavior);
    assert.equal(savedBehavior.graphId, graph); assert.equal(savedBehavior.definition, true); assert.equal(savedBehavior.event, 'click');
    assert.deepEqual(savedBehavior.inputs, { target: { source: 'component', componentId: receiver }, value: { source: 'constant', value: written } });
    for (const id of [other, receiver]) assert.deepEqual(component(saved, id), component(baseline, id));
    const window = await openPreview('标题');
    await expect(previewText(window, other)).toHaveText(otherText);
    await expect(previewText(window, receiver)).toHaveText(targetText);
    await window.locator(`[data-preview-component="${buttonId}"]`).click();
    await expect(previewText(window, receiver)).toHaveText(written);
    await expect(previewText(window, other)).toHaveText(otherText);
    assert.deepEqual(await read(), saved);
    evidence.scriptReceiver = { screenshot: await capture('08-script-text-receiver', window), componentId: receiver };
    await closePreview();
    await behavior.getByRole('button', { name: '打开定义', exact: true }).click();
    const definition = editor().getByRole('region', { name: '脚本编辑器', exact: true });
    await expect(definition.getByRole('textbox', { name: '组件定义名称', exact: true })).toHaveValue(graphName);
    await expect(definition.locator(`[data-ui-behavior-definition="${graph}"]`).getByLabel('作为界面组件', { exact: true })).toBeChecked();
    await editor().locator('[data-workspace-tab="ui"]').click();
    await design('main');
  });

  await check('重开后接线、台词与设计值不变，预演对话、关联参数及页面输入均按来源显示', async () => {
    const saved = await save(), digest = await uiObjectsDigest(projectFile);
    await closeEditor(); await launch();
    await design('say'); await editController(ids.say);
    await expect(target(ids.say, 'text:dialogue')).toHaveValue(ids.alternate);
    await expect(target(ids.say, 'text:speaker')).toHaveValue(speakerTarget);
    await locateTarget(ids.say, 'text:dialogue');
    await checkControlled('当前对白', ids.say, '对白路由对象');
    let window = await openPreview('对话');
    await expect(previewText(window, ids.alternate)).toHaveText(controllerQa.first);
    await expect(previewText(window, speakerTarget)).toHaveText(controllerQa.actor);
    await expect(previewText(window, ids.body)).toHaveText(oldBinding.text);
    await showUiPreviewTestData(window);
    await window.getByLabel(`预演参数 ${parameter.name}`, { exact: true }).fill(parameter.entered);
    await expect(previewText(window, ids.speaker)).toHaveText(prefix + parameter.entered);
    evidence.dialoguePreview = await capture('06-dialogue-preview', window);
    await closePreview();

    await design(customId); await editController(ids.custom);
    await expect(target(ids.custom, portKey)).toHaveValue(port.target);
    await locateTarget(ids.custom, portKey);
    await checkControlled(`${port.name} → 文字`, ids.custom, '登记路由对象');
    window = await openPreview(customName);
    await expect(previewText(window, port.target)).toHaveText(port.initial);
    await showUiPreviewTestData(window);
    await window.getByLabel(`预演页面输入 ${port.name}`, { exact: true }).fill(port.changed);
    await expect(previewText(window, port.target)).toHaveText(port.changed);
    await window.getByLabel(`预演参数 ${parameter.name}`, { exact: true }).fill(parameter.entered);
    await expect(previewText(window, ids.customText)).toHaveText(parameter.entered);
    assert.equal(await uiObjectsDigest(projectFile), digest);
    assert.deepEqual(await read(), saved);
    evidence.reopened = { sha256: digest, preview: await capture('07-page-input-preview', window) };
    await fs.copyFile(projectFile, path.join(output, 'saved-project.vns.json'));
    await closeEditor();
  });
}

async function checkPageControllers(baseline: Project, customId: string) {
  await check('由标题空对象添加控制器，未连接的槽位保存但不改按钮', async () => {
    await install(ids.title, '标题');
    await expect(hierarchy(ids.title).locator('[data-ui-hierarchy-summary]')).toContainText('标题控制器');
    await expect(group('object-components').locator(':scope > summary')).toContainText('标题控制器');
    await addRoute(ids.title, 'action:start');
    const saved = await save();
    assert.equal(saved.schemaVersion, uiControllerReuseProjectFormat);
    assert.deepEqual(component(saved, ids.title).controller, { version: 1, routes: [], openSlots: [{ kind: 'action', action: 'start' }] });
    assert.deepEqual(component(saved, ids.start), component(baseline, ids.start));
    await closeEditor(); await launch(); await select(ids.title); await openGroup('object-components'); await openGroup('page-controller');
    await expect(target(ids.title, 'action:start')).toHaveValue('');
    await expect(target(ids.title, 'action:start').locator(`option[value="${ids.speaker}"]`)).toHaveCount(0);
    await target(ids.title, 'action:start').selectOption(ids.start);
    expectRoutes(await save(), ids.title, { kind: 'action', action: 'start', targetId: ids.start });
    assert.deepEqual(component(await read(), ids.start), component(baseline, ids.start));
    evidence.title = await capture('01-title-route');
  });

  await check('标题目标换绑和解绑，旧按钮保留原内容，定位能双向跳转', async () => {
    await target(ids.title, 'action:start').selectOption(ids.spare);
    expectRoutes(await save(), ids.title, { kind: 'action', action: 'start', targetId: ids.spare });
    await row(ids.title, 'action:start').getByRole('button', { name: '定位目标', exact: true }).click();
    await expect(hierarchy(ids.spare)).toHaveAttribute('aria-selected', 'true');
    await expect(notice()).toContainText('「开始游戏」由标题控制器驱动');
    await notice().getByRole('button', { name: '定位标题路由对象', exact: true }).click();
    await expect(hierarchy(ids.title)).toHaveAttribute('aria-selected', 'true');
    await row(ids.title, 'action:start').getByRole('button', { name: '解除关联', exact: true }).click();
    await expect(target(ids.title, 'action:start')).toHaveValue('');
    const unlinked = await save();
    assert.deepEqual(component(unlinked, ids.title).controller, { version: 1, routes: [], openSlots: [{ kind: 'action', action: 'start' }] });
    for (const id of [ids.start, ids.spare]) assert.deepEqual(component(unlinked, id), component(baseline, id));
    await target(ids.title, 'action:start').selectOption(ids.start); await save();
  });

  await check('对白控制器可跨同页独立对象关联，并定位到所选对象的文字组件', async () => {
    await design('say'); await install(ids.say, '对话');
    await addRoute(ids.say, 'text:speaker', ids.speaker);
    await addRoute(ids.say, 'text:dialogue', ids.body);
    await expect(controller(ids.say).getByLabel('控制器来源或动作', { exact: true }).locator('option[value="stage"]')).toHaveCount(0);
    await controller(ids.say).getByRole('button', { name: '粘贴控制器逻辑', exact: true }).click();
    const oldLogic = editor().getByRole('dialog', { name: '粘贴页面控制器逻辑', exact: true });
    await oldLogic.getByLabel('控制器分享文本').fill(JSON.stringify({ format: 'vns-ui-controller-logic', version: 1, page: 'say', slots: [{ kind: 'stage' }], dependencies: [] }));
    await oldLogic.getByRole('button', { name: '核对依赖', exact: true }).click();
    await oldLogic.getByRole('button', { name: '导入为未连接槽位', exact: true }).click();
    await expect(target(ids.say, 'stage')).toHaveValue('');
    await target(ids.say, 'stage').selectOption(ids.stage);
    await target(ids.say, 'text:dialogue').selectOption(ids.alternate);
    const saved = await save();
    expectRoutes(saved, ids.say, { kind: 'text', binding: 'speaker', targetId: ids.speaker }, { kind: 'text', binding: 'dialogue', targetId: ids.alternate }, { kind: 'stage', targetId: ids.stage });
    for (const id of [ids.body, ids.alternate, ids.alternateObject, ids.speaker, ids.stage]) assert.deepEqual(component(saved, id), component(baseline, id));
    assert.deepEqual(saved.nodes, baseline.nodes, '改变界面路由不应改写台词。');
    assert.deepEqual(saved.ui.pages?.say, baseline.ui.pages?.say, '控制器不应把演出区域写回旧页面设置。');
    await row(ids.say, 'text:dialogue').getByRole('button', { name: '定位目标', exact: true }).click();
    await expect(inspector()).toHaveAttribute('data-ui-object-attachment', ids.alternateObject);
    await expect(hierarchy(ids.alternateObject)).toHaveAttribute('aria-selected', 'true');
    await expect(hierarchy(ids.alternate)).toHaveCount(0);
    await expect(notice()).toContainText('由对话控制器驱动');
    evidence.dialogueTarget = await capture('02-independent-dialogue-component');
  });

  await check('设置滑条、存读档区域和自定义页变量显示都能关联', async () => {
    await design('main'); await select(ids.title);
    await addRoute(ids.title, 'action:preferences', ids.preferences);
    await design('preferences'); await install(ids.settings, '设置');
    await addRoute(ids.settings, 'preference:musicVolume', ids.slider);
    await addRoute(ids.settings, 'action:return', ids.settingsBack);
    await addRoute(ids.settings, `input:${parameter.id}`, ids.customInput);
    await design('save'); await install(ids.saves, '存读档');
    await addRoute(ids.saves, 'view:saveSlots', ids.slots);
    await addRoute(ids.saves, 'action:return', ids.savesBack);
    await expect(editor().locator(`.ui-canvas [data-component-id="${ids.slots}"] .ui-collection-preview-item`)).toHaveCount(4);
    await design(customId); await install(ids.custom, customName);
    await addRoute(ids.custom, `display:text:${parameter.id}`, ids.customText);
    const saved = await save();
    expectRoutes(saved, ids.settings, { kind: 'preference', preference: 'musicVolume', targetId: ids.slider }, { kind: 'action', action: 'return', targetId: ids.settingsBack }, { kind: 'input', parameterId: parameter.id, targetId: ids.customInput });
    expectRoutes(saved, ids.saves, { kind: 'view', view: 'saveSlots', targetId: ids.slots }, { kind: 'action', action: 'return', targetId: ids.savesBack });
    expectRoutes(saved, ids.custom, { kind: 'display', property: 'text', parameterId: parameter.id, targetId: ids.customText });
    for (const id of [ids.slider, ids.slots, ids.customText]) assert.deepEqual(component(saved, id), component(baseline, id));
    evidence.custom = await capture('03-custom-display-controller');
  });

  await check('页面设置预审并接管旧按钮动作，不移动目标或改按钮标题', async () => {
    await design('history');
    const settings = await openUiPageSettings(editor());
    await settings.getByRole('button', { name: '从当前页面建立控制器', exact: true }).click();
    await expect(settings.getByRole('list', { name: '将接管的页面联动', exact: true })).toContainText('旧版历史返回按钮');
    assert.deepEqual(component(await read(), ids.historyBack), component(baseline, ids.historyBack));
    const review = await capture('04-takeover-review');
    await settings.getByRole('button', { name: '确认接管并编辑', exact: true }).click();
    await expect(inspector().getByRole('tab', { name: '对象设置', exact: true })).toHaveAttribute('aria-selected', 'true');
    const owner = await editor().locator('[data-hierarchy-id][aria-selected="true"]').getAttribute('data-hierarchy-id');
    assert.ok(owner);
    await expect(target(owner, 'action:return')).toHaveValue(ids.historyBack);
    const saved = await save();
    expectRoutes(saved, owner, { kind: 'action', action: 'return', targetId: ids.historyBack });
    const { action, ...before } = component(baseline, ids.historyBack);
    assert.equal(action, 'return'); assert.deepEqual(component(saved, ids.historyBack), before);
    evidence.takeover = { owner, review, panel: await capture('05-takeover-controller') };
  });

  await check('接管剩余旧按钮动作保留原槽位和未连接槽，一步撤销还原整组', async () => {
    await design('say'); await select(ids.say); await openGroup('object-components'); await openGroup('page-controller');
    await addRoute(ids.say, 'action:hideInterface');
    const before = await save(), previous = component(before, ids.say).controller!;
    assert.deepEqual(previous.openSlots, [{ kind: 'action', action: 'hideInterface' }]);
    let settings = await openUiPageSettings(editor());
    const review = () => settings.getByRole('list', { name: '将接管的页面联动', exact: true });
    const owner = () => settings.getByLabel('接管到页面控制器', { exact: true });
    const begin = () => settings.getByRole('button', { name: '接管剩余配置', exact: true }).click();
    await begin();
    await expect(owner()).toHaveValue(ids.say);
    await expect(review().getByRole('listitem')).toHaveCount(3);
    await expect(review()).toContainText('打开渡口登记');
    await expect(review()).toContainText('打开渡口存档');
    await expect(review()).toContainText('打开渡口设置');
    await settings.getByRole('button', { name: '取消', exact: true }).click();
    assert.deepEqual(await save(), before);
    await begin();
    const captureReview = await capture('08-remaining-takeover-review');
    await settings.getByRole('button', { name: '确认接管剩余配置', exact: true }).click();
    await expect(hierarchy(ids.say)).toHaveAttribute('aria-selected', 'true');
    const graphId = component(before, ids.openCustom).blueprintId; assert.ok(graphId);
    const keys = [`action:blueprint:${graphId}`, 'action:save', 'action:preferences'];
    for (const key of keys) await expect(row(ids.say, key)).toHaveCount(1);
    await button('撤销').click();
    for (const key of keys) await expect(row(ids.say, key)).toHaveCount(0);
    assert.deepEqual(await read(), before);
    await button('重做').click();
    for (const key of keys) await expect(row(ids.say, key)).toHaveCount(1);
    const saved = await save();
    const expected = { ...previous, routes: [...previous.routes,
      { kind: 'action', action: 'blueprint', blueprintId: graphId, targetId: ids.openCustom },
      { kind: 'action', action: 'save', targetId: ids.openSave }, { kind: 'action', action: 'preferences', targetId: ids.openSettings }] };
    assert.deepEqual(component(saved, ids.say).controller, expected);
    assert.equal(saved.schemaVersion, before.schemaVersion);
    for (const id of [ids.openCustom, ids.openSave, ids.openSettings]) {
      const { action, blueprintId: _blueprintId, ...old } = component(before, id); assert.ok(action);
      assert.deepEqual(component(saved, id), old);
    }
    assert.deepEqual(component(saved, ids.title), component(before, ids.title));
    settings = await openUiPageSettings(editor()); await begin();
    await expect(settings.getByText('没有剩余可接管的配置。现有槽位及原配置保持不变。', { exact: true })).toBeVisible();
    await settings.getByRole('button', { name: '取消', exact: true }).click();
    evidence.remainingTakeover = { review: captureReview, controller: expected };
  });

  await check('真实独立预演点击关联的标题按钮，保存后重新启动仍能定位换绑结果', async () => {
    const saved = await save(), digest = await uiObjectsDigest(projectFile);
    await design('main');
    const window = await openPreview('标题');
    await window.locator(`[data-preview-component="${ids.preferences}"]`).click();
    await expect(window.getByLabel('当前预演页面', { exact: true })).toHaveText('设置');
    const previewImage = await capture('06-controller-preview', window);
    await closeEditor(); await launch();
    await design('say'); await select(ids.say); await openGroup('object-components'); await openGroup('page-controller');
    await expect(target(ids.say, 'text:dialogue')).toHaveValue(ids.alternate);
    await expect(target(ids.say, 'stage')).toHaveValue(ids.stage);
    assert.equal(await uiObjectsDigest(projectFile), digest);
    assert.deepEqual(await read(), saved);
    evidence.reopened = { sha256: digest, preview: previewImage, panel: await capture('07-reopened-controller') };
    await fs.copyFile(projectFile, path.join(output, 'saved-project.vns.json'));
    await closeEditor();
  });
}

try {
  for (const directory of [temp, path.join(content, 'templates'), path.join(content, 'extensions')]) await fs.mkdir(directory, { recursive: true });
  Object.assign(process.env, isolated);
  const { project, custom } = createUiPageControllerFixture(textInspector ? 'text-inspector' : 'editor');
  await saveProject(projectFile, project);
  const baseline = await read();
  assert.equal(baseline.schemaVersion, 14, '工程已含待接线的滑条和输入组件。');
  assert.ok(rawComponents(baseline).every(item => !item.controller), '所有控制器须在真实编辑界面创建。');
  await launch();
  const bundles = await editor().locator('script[type="module"][src], link[rel="stylesheet"][href]').evaluateAll(nodes => nodes.map(node => node instanceof HTMLScriptElement ? node.src : (node as HTMLLinkElement).href));
  evidence.bundles = await Promise.all(bundles.map(async url => ({ file: path.basename(fileURLToPath(url)), sha256: await uiObjectsDigest(fileURLToPath(url)) })));
  assert.ok(bundles.some(url => url.endsWith('.js')) && bundles.some(url => url.endsWith('.css')));

  if (textInspector) await checkTextInspector(baseline, custom.id);
  else await checkPageControllers(baseline, custom.id);
  assert.deepEqual(errors, []);
} catch (error) {
  failure = error;
  if (page && !page.isClosed()) await capture('failure-editor', page).catch(() => undefined);
  if (preview && !preview.isClosed()) await capture('failure-preview', preview).catch(() => undefined);
} finally {
  if (app) {
    const child = app.process(), record = processes.at(-1)!;
    try {
      await app.close();
      await expect.poll(() => child.exitCode !== null || child.signalCode !== null, { timeout: 15000 }).toBe(true);
    } catch (error) { errors.push(String(error)); failure ??= error; }
    record.code = child.exitCode; record.signal = child.signalCode;
  }
  for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  try {
    assert.ok(processes.every(record => record.code !== null || record.signal !== null), '自有进程仍在运行，保留本次隔离目录。');
    const cleanup = await cleanVerificationDirectories(output, ['scratch']); evidence.cleanup = cleanup;
    assert.deepEqual(cleanup.errors, []);
  } catch (error) { evidence.cleanupError = String(error); failure ??= error; }
  await report(failure ? 'failed' : 'passed'); console.log(path.join(output, 'report.json'));
}
if (failure) throw failure;
