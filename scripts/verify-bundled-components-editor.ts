import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { effectiveUiComponents, type Project, type UiComponent } from '../src/core/model';
import { projectGraphs } from '../src/core/project-resources';
import { builtinUiPages, type BuiltinUiPage } from '../src/core/ui-page-catalog';
import { samePage, visiblePage } from '../src/core/extension-pages';
import { extensionManifestFile, readExtensionFolder } from '../src/desktop/extension-library';
import { confirmObjects, digest, inputAction, inside, isolate, newRun, pageParts, presenterFields, presenterInstance, presenterName, projectFile, readProject, readSavedComponentProject, skins, stageContent, stagedComponentTemplate, templates, verifySources, type DesktopSkin, type Fingerprints, type Template } from './lib/bundled-components-fixture';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { retiredExtensionFixtureDirectory } from './lib/retired-extension-fixtures';
import { isRetiredTemplateFixture } from './lib/retired-template-fixtures';
import { readSavedProjectSource } from './lib/saved-project-data';
import { openUiPreviewWindow } from './lib/ui-preview-window';
import { cleanVerificationDirectories } from './lib/verification-cleanup';
import { checkEngineComponentScriptEditor } from './lib/engine-component-script-editor';

const run = await newRun('editor'), isolation = await isolate(run.scratch), work = inside(run.scratch, 'projects'), profiles = inside(run.scratch, 'profiles');
const stagedTemplate = (id: Template) => stagedComponentTemplate(isolation.env.VNS_CONTENT_ROOT, profiles, id);
const snapshots: Partial<Record<Template, DesktopSkin>> = {}, checks: string[] = [], errors: string[] = [], observations: Record<string, unknown> = {}, shots: Record<string, string> = {};
const processes: { pid?: number; normal: boolean; code?: number | null; signal?: string | null }[] = [];
const report: Record<string, unknown> = { suite: 'bundled-components-editor', status: 'running', checks, errors, processes, snapshots, observations, shots };
const scriptName = '航标文字脚本', graphName = '航程蓝图组件', badgeName = '港口验收署名', labelFirst = '泊位甲', labelSecond = '泊位乙';
let app: ElectronApplication | undefined, page: Page | undefined, secondary: Page | undefined, file = '', phase = '准备只读样品', failure: unknown;
let sources: Fingerprints = {};
const editor = () => { assert.ok(page); return page; };
const button = (name: string, surface: Page | Locator = editor()) => surface.getByRole('button', { name, exact: true });
const byId = (id: string) => editor().locator(`[data-hierarchy-id="${id}"]`);
const summary = (id: string) => byId(id).locator(`[data-ui-hierarchy-summary="${id}"]`);
const inspector = () => editor().locator('.ui-inspector');
const projectDirty = () => editor().locator('.project-title .dirty-dot[title="未保存"]');
const load = () => readSavedComponentProject(file);
const writeReport = () => fs.writeFile(inside(run.output, 'report.json'), JSON.stringify({ ...report, phase }, null, 2));
async function check(name: string, task: () => Promise<void>) { phase = name; await task(); checks.push(name); await writeReport(); console.log('通过：' + name); }
async function shot(name: string, surface = editor()) { const target = inside(run.output, name + '.png'); await surface.screenshot({ path: target }); shots[path.basename(target)] = await digest(target); }
function watch(surface: Page) { surface.setDefaultTimeout(20000); surface.on('pageerror', error => errors.push(error.message)); }

async function launch(profile: string, project?: string) {
  assert.ok(!app); app = await launchDesktopFixture({ root: run.root, profile: inside(profiles, profile), projectFile: project, confirmClose: true, projectHub: !project });
  processes.push({ pid: app.process().pid, normal: false }); app.process().stderr?.on('data', chunk => { const text = String(chunk); if (/Error occurred in handler for 'studio:(?:autosave|save)'|ZodError:|UnhandledPromiseRejection/i.test(text)) errors.push(text); });
  page = await app.firstWindow(); watch(page); await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; if (win.isMaximized()) win.unmaximize(); win.setContentSize(1500, 930); win.webContents.setBackgroundThrottling(false); });
  if (project) { const source = await readSavedComponentProject(project); await expect(page.locator('.project-title strong')).toHaveText(source.name, { timeout: 90000 }); file = project; }
  else await expect(page.getByRole('main', { name: '项目窗口', exact: true })).toBeVisible({ timeout: 90000 });
  assert.equal(path.relative(inside(run.root, 'dist/index.html'), fileURLToPath(page.url())), '');
  if (!report.bundles) {
    const urls = await page.locator('script[type="module"][src], link[rel="stylesheet"][href]').evaluateAll(items => items.map(item => item instanceof HTMLScriptElement ? item.src : (item as HTMLLinkElement).href));
    assert.ok(urls.some(url => url.endsWith('.js')) && urls.some(url => url.endsWith('.css'))); report.bundles = await Promise.all(urls.map(async url => ({ file: path.basename(fileURLToPath(url)), sha256: await digest(fileURLToPath(url)) })));
  }
}

async function close() {
  assert.ok(app); assert.ok(!secondary || secondary.isClosed()); const worker = app.process(), record = processes.at(-1)!, windows = app.windows();
  await expect(editor().locator('.project-title strong')).toBeVisible(); await expect(projectDirty()).toHaveCount(0);
  await app.evaluate(({ BrowserWindow }, url) => { const main = BrowserWindow.getAllWindows().find(win => win.webContents.getURL() === url); if (!main) throw Error('缺少本次主窗口。'); setImmediate(() => main.close()); }, editor().url());
  await expect.poll(() => windows.every(window => window.isClosed()), { timeout: 45000 }).toBe(true);
  await expect.poll(() => worker.exitCode !== null || worker.signalCode !== null, { timeout: 45000 }).toBe(true); record.code = worker.exitCode; record.signal = worker.signalCode;
  assert.equal(record.code, 0); assert.equal(record.signal, null); record.normal = true; app = undefined; page = undefined; secondary = undefined;
}

async function create(template: Template | 'blank') {
  const name = '隔离组件验收 ' + template, source = template === 'blank' ? '空白项目' : (await readProject(inside(stagedTemplate(template), projectFile))).name;
  await button('新建项目', editor().getByRole('navigation', { name: '项目操作', exact: true })).click();
  const templatesList = editor().getByRole('group', { name: '选择项目模板', exact: true }); await templatesList.getByRole('button').filter({ has: editor().getByText(source, { exact: true }) }).click();
  await editor().getByLabel('新项目名称', { exact: true }).fill(name); await editor().getByLabel('新项目保存位置', { exact: true }).fill(work); await button('创建并打开项目').click();
  await expect(editor().locator('.project-title strong')).toHaveText(name, { timeout: 180000 }); file = inside(work, name, projectFile); return load();
}

async function design(key: string) {
  await editor().locator('[data-workspace-tab="ui"]').click(); await button('设计', editor().getByLabel('界面编辑模式', { exact: true })).click();
  const picker = editor().getByLabel('设计页面', { exact: true }); await expect(picker).toBeVisible();
  if (await picker.locator('option').evaluateAll((options, key) => options.some(option => (option as HTMLOptionElement).value === key), key)) await picker.selectOption(key);
  else {
    assert.ok(Object.hasOwn(builtinUiPages, key), `页面选择器找不到 ${key}`); await button('更多内置页面').click(); const menu = editor().getByRole('dialog', { name: '更多内置页面', exact: true });
    if (key === 'chapterTitle') { await menu.locator('summary').filter({ hasText: '旧版章节布局' }).click(); await button('编辑旧版章节布局', menu).click(); }
    else await button('编辑' + builtinUiPages[key as BuiltinUiPage].name, menu).click();
  }
  await expect(picker).toHaveValue(key);
  await editor().getByLabel('画面缩放比例', { exact: true }).selectOption('50');
}
async function select(id: string) { await byId(id).locator('.ui-hierarchy-caption').click(); await expect(byId(id)).toHaveAttribute('aria-selected', 'true'); }
async function group(id: string) { const section = inspector().locator(`[data-ui-inspector-group="${id}"]`); if (await section.getAttribute('open') === null) await section.locator(':scope > summary').click(); await expect(section).toHaveJSProperty('open', true); return section; }
async function saveUi() { const control = button('保存界面'), status = editor().locator('.ui-save-status'); if (await control.isEnabled()) await control.click(); await expect(status).toHaveText('已保存', { timeout: 60000 }); await expect(status).toHaveAttribute('data-dirty', 'false'); return load(); }
async function projectSave() { await expect(projectDirty()).toBeVisible(); await button('保存工程').click(); await expect(projectDirty()).toHaveCount(0, { timeout: 45000 }); return load(); }
async function configure(part: UiComponent) { assert.ok(part.objectId); await select(part.objectId); const row = (await group('object-components')).locator(`[data-ui-object-component="${part.id}"]`); await row.locator('.ui-object-component-configure').click(); await expect(inspector()).toHaveAttribute('data-ui-object-attachment', part.objectId); }
async function assetSet(asset: NonNullable<Project['assets'][number]>) {
  const stored = (await load()).assets.find(item => item.id === asset.id); assert.ok(stored?.kind === 'image');
  const name = '图片素材', input = (await group('content')).getByRole('combobox', { name, exact: true }); await input.fill(stored.name);
  const menu = editor().getByRole('listbox', { name: name + '搜索结果', exact: true }), option = menu.getByRole('option').filter({ has: editor().getByText(stored.path, { exact: true }) });
  await expect(option).toHaveCount(1); await option.click(); await expect(input).toHaveValue(stored.name);
}
async function currentOwner() { const row = editor().locator('[data-hierarchy-id][aria-selected="true"]'); await expect(row).toHaveCount(1); const id = await row.getAttribute('data-hierarchy-id'); assert.ok(id); return id; }
async function createText(name: string) { await button('创建对象').click(); await editor().getByLabel('创建对象菜单', { exact: true }).locator('[data-ui-create-kind="text"]').click(); const id = await currentOwner(); await byId(id).focus(); await byId(id).press('F2'); const input = byId(id).getByRole('textbox', { name: '对象名称', exact: true }); await input.fill(name); await input.press('Enter'); await expect(byId(id).locator('.ui-hierarchy-caption > span')).toHaveText(name); return id; }

async function auditHierarchy(project: Project, key: Template) {
  const parts = confirmObjects(project), pages = [...new Set(parts.map(item => item.page))]; let checkedRows = 0;
  for (const category of pages) {
    if (category === 'custom' || project.ui.disabledPages?.includes(category)) continue;
    await design(category); const rows = editor().locator('[data-ui-hierarchy-summary]'); await expect(rows.first()).toBeAttached();
    const displayed = await rows.evaluateAll(nodes => nodes.map(node => ({ id: node.getAttribute('data-ui-hierarchy-summary'), text: node.textContent ?? '' })));
    assert.ok(displayed.every(row => !row.text.includes('旧版') && parts.find(item => item.id === row.id)?.objectRoot), `${key}/${category} 出现旧层级`); checkedRows += displayed.length;
  }
  await design('main'); const start = inputAction(project, 'main', 'start'), settings = inputAction(project, 'main', 'preferences'); assert.ok(start.objectId && settings.objectId);
  const search = editor().getByRole('textbox', { name: '搜索对象或组件', exact: true }); await search.fill('点击交互'); await expect(summary(start.objectId)).toContainText('点击交互'); await expect(byId(start.id)).toHaveCount(0);
  await search.press('Control+a'); await search.press('Backspace'); await select(start.objectId); await byId(settings.objectId).locator('.ui-hierarchy-caption').click({ modifiers: ['Control'] });
  const selectedRows = editor().getByRole('tree', { name: '界面对象树', exact: true }).locator('[data-hierarchy-id][aria-selected="true"]');
  await expect(selectedRows).toHaveCount(2); assert.deepEqual((await selectedRows.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-hierarchy-id')))).sort(), [start.objectId, settings.objectId].sort());
  await byId(settings.objectId).locator('.ui-hierarchy-caption').click({ modifiers: ['Control'] }); await expect(selectedRows).toHaveCount(1); await expect(byId(start.objectId)).toHaveAttribute('aria-selected', 'true');
  const members = await group('object-components'); await expect(members.locator(`[data-ui-object-component="${start.id}"]`)).toBeVisible(); await shot(key + '-owned');
  observations[key + '-hierarchy'] = { pages, savedObjects: parts.filter(item => item.objectRoot).length, savedAttachments: parts.filter(item => item.objectId).length, displayedRows: checkedRows, input: start.id };
}

async function skinInteraction(project: Project, key: Template) {
  const settings = inputAction(project, 'main', 'preferences'), parts = effectiveUiComponents(project.ui), siblings = parts.filter(item => item.objectId === settings.objectId);
  const visual = siblings.find(item => key === 'aihong' ? item.kind === 'image' && !!item.skin?.hover : item.kind === 'text'); assert.ok(visual && settings.objectId);
  await select(settings.objectId); const row = (await group('object-components')).locator(`[data-ui-object-component="${visual.id}"]`);
  const remove = row.getByRole('button', { name: /^移除.+组件$/ }); await expect(remove).toBeEnabled(); await remove.click(); await expect(row).toHaveCount(0);
  const input = (await group('object-components')).locator(`[data-ui-object-component="${settings.id}"]`); await expect(input).toBeVisible();
  assert.ok(app); secondary = await openUiPreviewWindow(app, editor()); const preview = secondary; watch(preview); await preview.bringToFront();
  await expect(preview).toHaveTitle('UI 预览 · 标题 · ' + project.name);
  await preview.getByLabel('画面缩放比例', { exact: true }).selectOption('fit'); const current = preview.getByLabel('当前预演页面', { exact: true }); await expect(current).toHaveText('标题');
  await expect(preview.locator(`[data-preview-component="${visual.id}"]`)).toHaveCount(0); await preview.locator(`[data-preview-component="${settings.id}"]`).click(); await expect(current).toHaveText('设置');
  await shot(key + '-removed-visual-navigation', preview); await button('关闭预览', preview).click(); await expect.poll(() => preview.isClosed()).toBe(true); secondary = undefined; await editor().bringToFront();
  await button('撤销').click(); await select(settings.objectId); await expect((await group('object-components')).locator(`[data-ui-object-component="${visual.id}"]`)).toBeVisible();
  if (key === 'aihong') {
    const original = project.assets.find(asset => asset.id === visual.assetId), hover = project.assets.find(asset => asset.id === visual.skin?.hover); assert.ok(original && hover && original.id !== hover.id);
    await configure(visual); await assetSet(hover); const swapped = await saveUi(); assert.equal(effectiveUiComponents(swapped.ui).find(part => part.id === visual.id)?.assetId, hover.id); assert.deepEqual(inputAction(swapped, 'main', 'preferences'), settings);
    await configure(visual); await assetSet(original); const restored = await saveUi(); assert.equal(effectiveUiComponents(restored.ui).find(part => part.id === visual.id)?.assetId, original.id); assert.deepEqual(inputAction(restored, 'main', 'preferences'), settings);
  }
}

async function verifyPresenter(project: Project, key: Template | 'adopted-neutral') {
  await design('say'); const { host, instance, graph } = presenterInstance(project); await select(host); await expect(summary(host)).toContainText(presenterName);
  const firstInput = inspector().locator(`[data-ui-behavior-instance="${instance.id}"] [data-ui-behavior-pin="dialogue"] select`);
  await expect(firstInput).toBeInViewport({ ratio: 1 });
  const firstScreen = await firstInput.evaluate(input => {
    const panel = input.closest('.inspector-scroll') as HTMLElement, rect = input.getBoundingClientRect();
    return { scroll: panel.scrollTop, top: rect.top, bottom: rect.bottom, hit: input.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)) };
  });
  assert.equal(firstScreen.scroll, 0, '首次选中逻辑对象不应向下滚动才能看到接线。'); assert.ok(firstScreen.hit, '台词目标应能直接点到。');
  await shot(key + '-presenter-first-screen');
  const section = await group('script-behavior-' + instance.id), article = section.locator(`[data-ui-behavior-instance="${instance.id}"]`);
  await expect(section.locator(':scope > summary')).toContainText('页面联动'); await expect(article.locator('header > small')).toHaveText('蓝图组件');
  await expect(article.getByLabel('触发事件', { exact: true })).toHaveCount(0); await expect(article.getByLabel('事件来源', { exact: true })).toHaveCount(0);
  await expect(article).not.toContainText('页面显示时由挂载对象触发'); await expect(article.getByLabel('组件定义', { exact: true })).toHaveValue(graph.id);
  assert.deepEqual((await article.locator('[data-ui-behavior-pin]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-ui-behavior-pin')))).sort(), [...presenterFields].sort());
  const local = effectiveUiComponents(project.ui).filter(part => part.page === 'say');
  const fields = new Map<string, Locator>(), choices = new Map<string, string[]>();
  for (const pin of graph.exposedInputs) {
    const field = article.locator(`[data-ui-behavior-pin="${pin.id}"]`), input = field.getByRole('combobox', { name: pin.name + ' 组件', exact: true }); fields.set(pin.id, input);
    await expect(field).toContainText('页面功能：'); await expect(field.getByRole('combobox')).toHaveCount(1); await expect(input.locator('option[value=""]')).toBeEnabled();
    const selected = instance.inputs[pin.id]; await expect(input).toHaveValue(selected?.source === 'component' ? selected.componentId : '');
    const offered = await input.locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value).filter(Boolean)); choices.set(pin.id, offered);
    assert.ok(offered.every(id => local.some(part => part.id === id && !part.objectRoot && (pin.id === 'stage_display' ? !!part.objectId && part.kind === 'panel' && !!part.stageDisplay : part.kind === 'text'))), pin.name + ' 只能列出能力匹配的同页组件。');
  }
  const original = instance.inputs.dialogue, who = instance.inputs.speaker; assert.ok(original?.source === 'component' && who?.source === 'component' && original.componentId !== who.componentId);
  const body = fields.get('dialogue')!, speaker = fields.get('speaker')!, stage = fields.get('stage_display')!, stageTarget = await stage.inputValue();
  if (key === 'adopted-neutral') {
    const pkg = project.extensions?.installed.find(entry => entry.id === 'studio.neutral'), resource = pkg?.resources.find(entry => entry.kind === 'page' && entry.slot === 'say'); assert.ok(pkg && resource);
    const respond = async (allow: boolean) => {
      const response = editor().waitForEvent('dialog', { timeout: 12000 }).then(async dialog => {
        const message = dialog.message();
        try {
          assert.equal(dialog.type(), 'confirm'); assert.ok(message.startsWith('确认修改扩展内容？')); assert.ok(message.includes(`「${pkg.name}」· 页面「${resource.name}」`));
          assert.ok(message.includes('基准 v' + resource.baselineVersion)); assert.match(message, /本地修改/); assert.match(message, /更新.*覆盖/);
        } catch (error) { await dialog.dismiss(); throw error; }
        if (allow) await dialog.accept(); else await dialog.dismiss(); return message;
      });
      const [message] = await Promise.all([response, body.selectOption('')]); return message;
    };
    const before = await digest(file), undo = button('撤销'); await expect(undo).toBeDisabled();
    const cancelled = await respond(false); await expect(body).toHaveValue(original.componentId); await expect(speaker).toHaveValue(who.componentId); await expect(stage).toHaveValue(stageTarget);
    await expect(undo).toBeDisabled(); await expect(projectDirty()).toHaveCount(0); assert.equal(await digest(file), before);
    const accepted = await respond(true); assert.equal(accepted, cancelled); await expect(undo).toBeEnabled(); await expect(projectDirty()).toBeVisible(); assert.equal(await digest(file), before);
    observations.packageEditConfirmation = { packageId: pkg.id, resourceId: resource.id, cancelled, accepted };
  } else await body.selectOption('');
  await expect(body).toHaveValue(''); await expect(speaker).toHaveValue(who.componentId); await expect(stage).toHaveValue(stageTarget);
  await button('撤销').click(); await expect(body).toHaveValue(original.componentId); await expect(speaker).toHaveValue(who.componentId); await expect(stage).toHaveValue(stageTarget);
  if (key === 'adopted-neutral') { await expect(projectDirty()).toHaveCount(0); await expect(button('保存界面')).toBeDisabled(); }
  const render = pageParts(project, 'say'); assert.equal(render.find(part => part.id === original.componentId)?.binding, 'dialogue'); assert.equal(render.find(part => part.id === who.componentId)?.binding, 'speaker');
  await shot(key + '-presenter'); observations[key + '-presenter'] = { host, instance: instance.id, definition: graph.id, body: original.componentId, speaker: who.componentId, stage: stageTarget, candidates: Object.fromEntries(choices), firstScreen };
}

async function graphDefinitions() {
  await editor().locator('[data-workspace-tab="blueprint"]').click(); const picker = editor().getByRole('combobox', { name: '新建组件或脚本', exact: true }); await picker.selectOption('script');
  const script = editor().getByRole('region', { name: '脚本实现', exact: true }); await expect(script).toBeVisible();
  const name = script.getByRole('textbox', { name: '组件定义名称', exact: true }); await name.fill(scriptName); await name.press('Enter');
  await checkEngineComponentScriptEditor(editor(), name => shot(name));
  const source = script.getByRole('textbox', { name: '脚本源码', exact: true }); await source.fill('function on_event(target: component, caption: string): void { setText(target, caption); }'); await button('检查并应用接口', script).click();
  const def = script.locator('[data-ui-behavior-definition]'); await expect(def.getByLabel('作为界面组件', { exact: true })).toBeChecked(); await def.getByLabel('target的目标类型', { exact: true }).selectOption('text');
  await picker.selectOption('blueprint'); const blue = editor().locator('[data-ui-behavior-definition]:visible'); const toggle = blue.getByLabel('作为界面组件', { exact: true }); await expect(toggle).toBeChecked(); await toggle.uncheck(); await expect(toggle).not.toBeChecked(); await toggle.check();
  const settings = editor().locator('details.blueprint-graph-settings:visible'); if (await settings.getAttribute('open') === null) await settings.locator(':scope > summary').click();
  const graphTitle = settings.getByRole('textbox', { name: '组件定义名称', exact: true }); await graphTitle.fill(graphName); await graphTitle.press('Enter');
  const saved = await projectSave(), graphs = projectGraphs(saved), first = graphs.find(item => item.name === scriptName), second = graphs.find(item => item.name === graphName);
  assert.equal(first?.componentDefinition?.targets?.target, 'text'); assert.ok(first?.script && second?.componentDefinition && !second.script);
  assert.equal(second.nodes.filter(node => node.type === 'event').length, 1); assert.equal(second.componentDefinition.routes, undefined);
  return { scriptId: first.id, blueprintId: second.id };
}

async function customInstances(title: string, targetId: string) {
  const members = await group('object-components'); await button('为当前对象添加组件', members).click(); const menu = inspector().getByRole('group', { name: '可添加的对象组件', exact: true });
  await button('添加自定义组件：' + title, menu).click();
  const stored = await saveUi(), part = effectiveUiComponents(stored.ui).find(item => item.id === targetId), graph = projectGraphs(stored).find(item => item.name === title); assert.ok(part && graph);
  const instance = part.scriptBehaviors?.filter(instance => instance.graphId === graph.id).at(-1); assert.ok(instance?.definition); return instance.id;
}

async function authorBehaviors() {
  const { scriptId, blueprintId } = await graphDefinitions(); await design('main'); const host = await createText(badgeName); const initial = await saveUi(), members = effectiveUiComponents(initial.ui);
  const text = members.find(item => item.objectId === host && item.kind === 'text'); assert.ok(text);
  const other = await createText('第二座港灯'), next = await saveUi(), otherText = effectiveUiComponents(next.ui).find(item => item.objectId === other && item.kind === 'text'); assert.ok(otherText);
  for (const [owner, left] of [[host, '5'], [other, '73']]) {
    await select(owner); const geometry = (await group('layout')).locator('.ui-inspector-geometry');
    await geometry.getByLabel('位置尺寸单位', { exact: true }).selectOption('percent');
    for (const [label, value] of [['横向位置', left], ['纵向位置', '8'], ['宽度', '20'], ['高度', '9']]) {
      const field = geometry.getByLabel(label + ' %', { exact: true }); await field.fill(value); await field.press('Tab');
    }
  }
  const ids: string[] = [];
  for (const [owner, target, caption] of [[host, text.id, labelFirst], [other, otherText.id, labelSecond]]) {
    await select(owner); const id = await customInstances(scriptName, owner); ids.push(id); const instance = (await group('script-behavior-' + id)).locator(`[data-ui-behavior-instance="${id}"]`);
    await instance.getByLabel('触发事件', { exact: true }).selectOption('show'); await expect(instance).toContainText('页面显示时由挂载对象触发');
    await instance.getByLabel('实例名称', { exact: true }).fill(caption + '的署名逻辑'); await instance.getByLabel('target 组件', { exact: true }).selectOption(target);
    await instance.getByLabel('caption 来源', { exact: true }).selectOption('constant'); await instance.getByLabel('caption 值', { exact: true }).fill(caption); await saveUi();
  }
  assert.notEqual(ids[0], ids[1]); await select(host); const blueprint = await customInstances(graphName, host); const settings = await group('script-behavior-' + blueprint);
  const source = inputAction(next, 'main', 'preferences').id;
  await settings.getByLabel('实例名称', { exact: true }).fill('调度逻辑'); await settings.getByLabel('触发事件', { exact: true }).selectOption('click');
  await settings.getByLabel('事件来源', { exact: true }).selectOption(source); const saved = await saveUi();
  const observed = [host, other].map(owner => effectiveUiComponents(saved.ui).find(part => part.id === owner)?.scriptBehaviors?.find(instance => instance.graphId === scriptId));
  assert.deepEqual(observed.map(instance => instance?.inputs.caption), [{ source: 'constant', value: labelFirst }, { source: 'constant', value: labelSecond }]);
  assert.deepEqual(observed.map(instance => instance?.inputs.target), [{ source: 'component', componentId: text.id }, { source: 'component', componentId: otherText.id }]);
  const eventMount = effectiveUiComponents(saved.ui).find(part => part.id === host)?.scriptBehaviors?.find(instance => instance.id === blueprint);
  assert.ok(eventMount?.definition && eventMount.graphId === blueprintId && eventMount.event === 'click' && eventMount.sourceId === source);
  assert.ok(app); secondary = await openUiPreviewWindow(app, editor()); const preview = secondary; watch(preview); await preview.bringToFront();
  await preview.getByLabel('画面缩放比例', { exact: true }).selectOption('fit');
  const first = preview.locator(`[data-preview-component="${text.id}"]`), second = preview.locator(`[data-preview-component="${otherText.id}"]`);
  await expect(first).toHaveText(labelFirst); await expect(second).toHaveText(labelSecond);
  await expect(first).toBeInViewport({ ratio: .95 }); await expect(second).toBeInViewport({ ratio: .95 });
  const firstBox = await first.boundingBox(), secondBox = await second.boundingBox(); assert.ok(firstBox && secondBox && firstBox.x + firstBox.width < secondBox.x, '两份脚本实例的实际显示区域应相互独立');
  await shot('independent-instances', preview);
  await button('关闭预览', preview).click(); await expect.poll(() => preview.isClosed()).toBe(true); secondary = undefined; await editor().bringToFront();
  return { ids, host, other, scriptId, blueprintId, blueprintInstance: blueprint, source, text: text.id, otherText: otherText.id };
}

async function installPage() {
  const original = await load(); assert.ok(app); const pending = app.waitForEvent('window'); await button('扩展').click(); secondary = await pending; const extension = secondary;
  watch(extension); await extension.waitForURL('**#extensions'); await expect(extension).toHaveTitle('扩展 · ' + original.name); const manager = extension.getByRole('dialog', { name: '扩展', exact: true });
  const directory = retiredExtensionFixtureDirectory(run.root, 'studio.neutral-1.0.3'), selected = inside(directory, extensionManifestFile);
  const { manifest } = await readExtensionFolder(directory);
  const fingerprints = new Map<string, string>();
  for (const relative of [extensionManifestFile, projectFile, ...manifest.files.map(file => file.path)]) {
    const file = inside(directory, relative); fingerprints.set(file, await digest(file));
  }
  const catalog = manager.getByRole('region', { name: '扩展列表', exact: true }), card = catalog.locator(`[data-extension-id="${manifest.id}"]`);
  await expect(catalog.locator('.extension-catalog-heading')).not.toContainText('正在读取'); await expect(card).toHaveCount(0);
  await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, selected);
  await button('选择本地扩展…', manager).click(); await expect(card).toBeVisible(); await card.click();
  const details = manager.getByRole('region', { name: '扩展详情', exact: true }), impact = manager.getByRole('region', { name: '影响预览', exact: true });
  const submit = async (name: string) => { const confirm = button(name, impact); await expect(confirm).toBeEnabled(); await confirm.click(); await expect(manager.locator('section[aria-label="影响预览"]')).toHaveCount(0, { timeout: 60000 }); await expect(details).toBeVisible(); };
  await button('添加到项目', details).click(); await submit('确认添加'); const installed = await load(), record = installed.extensions?.installed.find(item => item.id === manifest.id); assert.ok(record);
  assert.equal(record.manifest.version, manifest.version); assert.equal(record.manifest.project, manifest.project); assert.equal(manifest.project, fingerprints.get(inside(directory, projectFile)));
  const pageResource = record.resources.find(resource => resource.kind === 'page' && resource.slot === 'say'); assert.ok(pageResource?.kind === 'page');
  assert.ok(samePage(visiblePage(installed, 'base', 'say'), visiblePage(original, 'base', 'say'))); await details.locator(`[data-extension-resource="${pageResource.id}"]`).getByRole('button', { name: /^用作/ }).click(); await submit('确认采用');
  const adopted = await load(); assert.deepEqual(adopted.nodes, original.nodes); assert.ok(adopted.extensions?.adoptions.some(item => item.packageId === record.id && item.resourceId === pageResource.id));
  assert.ok(samePage(visiblePage(adopted, 'base', 'say'), pageResource.baseline)); presenterInstance(adopted); await shot('package-adopted', extension);
  for (const [file, hash] of fingerprints) assert.equal(await digest(file), hash);
  observations.package = { id: record.id, version: record.manifest.version, resource: pageResource.id, definition: presenterInstance(adopted).graph.id, sourceHashes: Object.fromEntries(fingerprints) };
  await button('关闭扩展', manager).click(); await expect.poll(() => extension.isClosed()).toBe(true); secondary = undefined; await editor().bringToFront();
}

try {
  sources = await stageContent(run.root, isolation.env.VNS_CONTENT_ROOT, profiles); await fs.mkdir(work); const manifest = inside(run.output, 'sources.json'); await fs.writeFile(manifest, JSON.stringify(sources, null, 2)); report.sourcesSha256 = await digest(manifest);
  for (const key of templates) {
    const source = stagedTemplate(key), original = await readProject(inside(source, projectFile)); let fileBefore = ''; let project: Project;
    await check(`${key}：${key === 'aihong' ? '打开旧研究工程的隔离副本' : '从项目窗口创建真实模板'}，逐页检查对象层级与 Ctrl 多选`, async () => {
      if (key === 'aihong') {
        const derived = inside(work, key);
        await fs.cp(source, derived, { recursive: true, errorOnExist: true, force: false });
        file = inside(derived, projectFile); await launch(key, file); project = await load();
        assert.equal(project.id, original.id);
      } else {
        await launch(key);
        const catalog = await editor().evaluate(() => window.studio!.getProjectHub!());
        const offered = catalog.templates.find(item => item.id === `builtin:${key}`);
        assert.ok(offered?.available); assert.equal(offered.builtin, !isRetiredTemplateFixture(key));
        if (isRetiredTemplateFixture(key)) assert.ok(offered.customized);
        project = await create(key); assert.notEqual(project.id, original.id);
      }
      assert.deepEqual(project.nodes, original.nodes); fileBefore = await digest(file); await auditHierarchy(project, key); assert.equal(await digest(file), fileBefore);
    });
    await check(`${key}：分开卸载和恢复外观，保留原点击操作`, async () => { await skinInteraction(await load(), key); });
    if (skins.some(item => item === key)) await check(`${key}：对白呈现分别连接同页姓名、台词与独立显示对象`, async () => { await verifyPresenter(await load(), key); });
    let authored: Awaited<ReturnType<typeof authorBehaviors>> | undefined;
    if (key === 'studio-neutral') await check('从蓝图工作区新建脚本及蓝图组件，改变两份实例的目标与文字并实际运行', async () => { authored = await authorBehaviors(); observations.instances = authored; });
    await check(`${key}：正常关闭重开，校验运行时输入与文件指纹`, async () => {
      const saved = await saveUi(), before = await digest(file); await close(); await launch(key, file); await design('main'); await expect(summary(inputAction(saved, 'main', 'start').objectId!)).toContainText('点击交互');
      if (authored) { for (const [index, host] of [authored.host, authored.other].entries()) { await select(host); const settings = await group('script-behavior-' + authored.ids[index]); await expect(settings.getByLabel('caption 值', { exact: true })).toHaveValue(index === 0 ? labelFirst : labelSecond); } }
      await close(); assert.equal(await digest(file), before);
      const published = await readSavedProjectSource(file), name = key + '.vns.json', snapshot = inside(run.output, name);
      await fs.writeFile(snapshot, published.externalPages ? JSON.stringify(published.value, null, 2) + '\n' : published.bytes, { flag: 'wx' });
      assert.deepEqual(await readProject(snapshot), saved);
      snapshots[key] = { project: name, template: key, sha256: await digest(snapshot), publishedSha256: before, sourceSha256: sources['templates/' + key + '/' + projectFile] };
    });
  }
  await check('新作品从独立扩展窗口导入、添加并采用退役中性对白页，重开复查接线', async () => { await launch('receiver'); await create('blank'); await installPage(); const hash = await digest(file); await close(); await launch('receiver', file); await verifyPresenter(await load(), 'adopted-neutral'); await close(); assert.equal(await digest(file), hash); });
  await verifySources(run.root, sources); assert.deepEqual(errors, []); assert.ok(processes.every(item => item.normal));
} catch (error) { failure = error; if (page && !page.isClosed()) await shot('failure-editor').catch(() => undefined); if (secondary && !secondary.isClosed()) await shot('failure-secondary', secondary).catch(() => undefined); }
finally {
  if (app) { const worker = app.process(); try { await app.close(); await expect.poll(() => worker.exitCode !== null || worker.signalCode !== null).toBe(true); } catch (error) { failure ??= error; } const record = processes.at(-1); if (record) { record.code = worker.exitCode; record.signal = worker.signalCode; } }
  isolation.restore();
  try { assert.ok(processes.every(item => item.code != null || item.signal != null), '本轮进程没有完全退出，保留 scratch。'); const cleanup = await cleanVerificationDirectories(run.output, ['scratch']); report.cleanup = cleanup; assert.deepEqual(cleanup.errors, []); } catch (error) { failure ??= error; report.cleanupError = String(error); }
  report.status = failure ? 'failed' : 'passed'; if (failure) report.error = failure instanceof Error ? failure.stack : String(failure); await writeReport(); console.log(inside(run.output, 'report.json'));
}
if (failure) throw failure;
