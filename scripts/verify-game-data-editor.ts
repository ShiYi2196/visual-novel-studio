/**
 * 游戏数据、按数据重复、带逻辑的页面进包：编辑器里的作者操作验收。
 * 用当前源码的编译版本打开一份合成作品，像作者一样点击：
 * - 参数面板的「游戏数据」菜单与只读参数详情；
 * - 右键属性名称 → 关联参数…，从游戏数据里选来源；
 * - 把一个面板设为「按数据重复」，添加默认内容，查看提示与报错；
 * - 「制作扩展…」导出带事件蓝图、页面变量和界面动画的对话页，再添加、采用、恢复、移除。
 * 每一步都读回保存到磁盘的工程文件核对。
 */
import assert from 'node:assert/strict';
import { openExtensionDisclosure } from './lib/extension-disclosure';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintNodeValuePins, synchronizeBlueprintSignatures, type BlueprintNodeType } from '../src/core/blueprint';
import { createBlueprintVariable } from '../src/core/blueprint-state';
import { gameData } from '../src/core/game-data';
import { createProject, type Project, type UiComponent } from '../src/core/model';
import { projectGraphs } from '../src/core/project-resources';
import { addUiAnimationTrack, createUiAnimationClip } from '../src/core/ui-animation-clips';
import { createUiEventGraph, ensureUiClickEvent } from '../src/core/ui-logic';
import { validateProject } from '../src/core/validate';
import { parseProject, saveProject } from '../src/desktop/project-store';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { openDisclosureAncestors } from './lib/ui-disclosures';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (installedExecutable) throw new Error('此验收只使用当前源码的隔离开发构建。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const runId = new Date().toISOString().replaceAll(':', '-') + '-' + Math.random().toString(16).slice(2, 8);
const output = path.join(root, 'artifacts/game-data-sources-2026-11-24/desktop', runId);
const sandbox = path.join(output, 'fixture');
const projectFile = path.join(sandbox, 'work/project.vns.json'), profile = path.join(sandbox, 'profile'), shareRoot = path.join(sandbox, 'share');
const checks: string[] = [], errors: string[] = [], bundles = new Set<string>(), processes: number[] = [];
const evidence: Record<string, unknown> = {};
let app: ElectronApplication | undefined, page: Page | undefined, phase = '准备隔离工程', failure = '';

/** The work the author is in the middle of: a dialogue page that already does something, and a page waiting to become a list. */
function fixture(): Project {
  const project = createProject('游戏数据与列表验收');
  project.id = 'game_data_editor_fixture';
  project.characters.push({ id: 'hero', name: '满穗', color: '#ffd9a0', expressions: [] });
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage?.kind === 'passage');
  passage.lines = [{ id: 'line_1', speakerId: 'hero', text: '我们走吧。', actions: [] }, { id: 'line_2', text: '天色将明。', actions: [] }];
  const on = (page: UiComponent['page']) => (id: string, kind: UiComponent['kind'], name: string, more: Partial<UiComponent>): UiComponent => ({ id, kind, name, page, text: '', x: 0, y: 0, width: .3, height: .08, ...more });
  const say = on('say'), custom = on('custom');
  project.ui.pages = { say: { layout: 'custom' } };
  project.ui.components.push(
    say('say_name', 'text', '名牌', { x: .06, y: .62, width: .2, text: '名牌' }),
    say('say_body', 'text', '台词', { x: .06, y: .72, width: .88, height: .2, binding: 'dialogue' }),
    say('say_note', 'text', '旁注', { x: .06, y: .05, width: .3, text: '旁注' }),
    say('say_go', 'button', '点我', { x: .54, y: .05, width: .14, text: '点我' }),
    say('say_mark', 'text', '记号', { x: .72, y: .05, width: .1, text: '★' }),
  );
  project.ui.customPages.push({ id: 'log_page', name: '台词记录页', modal: true, background: '#0f1518', components: [
    custom('log_title', 'text', '标题', { x: .08, y: .03, width: .5, text: '台词记录' }),
    custom('log_area', 'panel', '记录区域', { x: .08, y: .14, width: .6, height: .7, style: { background: '#1a262c' } }),
    custom('log_row', 'panel', '一条记录', { parentId: 'log_area', childLayer: 'foreground', width: 1, height: .18, style: { background: '#33464f' } }),
    custom('log_inner', 'panel', '行内衬底', { parentId: 'log_row', childLayer: 'foreground', width: 1, height: 1, style: { background: '#3d525c' } }),
    custom('loose_panel', 'panel', '单独的面板', { x: .72, y: .14, width: .2, height: .2, style: { background: '#4a3c2c' } }),
  ] });
  // What the dialogue page already does: its button counts in a page variable and plays the page's animation.
  const count = createBlueprintVariable(project, { scope: 'page', pageId: 'ui:say' }, '点击次数', 'number', 0);
  const clip = createUiAnimationClip(project, 'ui:say');
  clip.name = '记号淡出';
  addUiAnimationTrack(clip, project.ui.components.find(component => component.id === 'say_mark')!, 'opacity').keys.at(-1)!.value = .2;
  const graph = createUiEventGraph(project, 'ui:say', '对话页');
  let previous = ensureUiClickEvent(project, graph, 'say_go', 'ui:say');
  const steps: [BlueprintNodeType, Record<string, string | number | boolean>][] = [
    ['setVariable', { scope: 'page', pageId: 'ui:say', variableId: count.id, value: 1 }], ['playUiAnimation', { animationId: clip.id }]];
  for (const [type, properties] of steps) {
    const node = blueprintNodeDefaults(type);
    Object.assign(node.properties, properties);
    graph.nodes.push(node);
    synchronizeBlueprintNodeValuePins(project, graph, node);
    assert.equal(connectBlueprintPins(graph, previous.id, previous.type.startsWith('event') ? 'exec' : 'exec_out', node.id, 'exec_in'), undefined);
    previous = node;
  }
  synchronizeBlueprintSignatures(project);
  return project;
}

const authored = fixture();
const read = async (): Promise<Project> => parseProject(JSON.parse(await fs.readFile(projectFile, 'utf8'))).project;
const problems = (project: Project) => validateProject(project).filter(issue => issue.severity === 'error').map(issue => issue.message);
const record = (message: string) => { checks.push(message); console.log(`PASS ${checks.length}: ${message}`); };
const shot = (name: string) => page!.screenshot({ path: path.join(output, name + '.png') });
const settle = () => page!.evaluate(async () => { await document.fonts.ready; await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))); });
const pickFromDialog = (selected: string) => app!.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, selected);
const controls = (project: Project, pageId: string) => pageId === 'say' ? project.ui.components.filter(component => component.page === 'say') : project.ui.customPages.find(item => item.id === pageId)!.components;
const control = (project: Project, pageId: string, id: string) => { const found = controls(project, pageId).find(component => component.id === id); assert.ok(found, 'no control ' + id); return found; };
const parameter = (project: Project, source: string) => { const found = project.variables.find(variable => variable.source === source); assert.ok(found, 'no parameter reading ' + source); return found; };

// The parameter workspace.
const workspace = () => page!.locator('.parameter-sets-workspace');
const detail = () => page!.getByRole('complementary', { name: '参数设置', exact: true });
const status = () => workspace().locator('.parameter-status');
async function openStoryParameters() {
  await page!.locator('[data-workspace-tab="variables"]').click();
  await expect(workspace()).toBeVisible();
  const back = workspace().getByRole('button', { name: '参数集', exact: true });
  if (await back.count()) await back.click();
  await workspace().locator('[data-parameter-set-id="parameters_story"]').click();
  await expect(page!.getByRole('region', { name: '参数集配置', exact: true })).toBeVisible();
}
async function gameDataMenu() {
  const menu = workspace().locator('details.toolbar-menu').filter({ has: page!.locator('summary', { hasText: '游戏数据' }) });
  if (!await menu.evaluate(element => (element as HTMLDetailsElement).open)) await menu.locator('summary').click();
  return menu.getByRole('group', { name: '游戏数据', exact: true });
}
async function addGameData(key: string) {
  await (await gameDataMenu()).locator(`[data-game-data="${key}"]`).click();
  await expect(detail()).toHaveAttribute('data-game-data', key);
}

// The interface workspace.
const shell = () => page!.locator('.ui-inspector');
const view = () => shell().locator('.ui-inspector-view:not([hidden])');
const group = (id: string) => view().locator(`[data-ui-inspector-group="${id}"]`);
const field = (property: string) => view().locator(`.field[data-ui-property="${property}"]`);
const canvas = (id: string) => page!.locator(`.ui-canvas [data-component-id="${id}"]`);
const hierarchy = (id: string) => page!.locator(`[data-hierarchy-id="${id}"]`);
const propertyDialog = () => page!.getByRole('dialog', { name: '属性控制设置', exact: true });
const source = () => propertyDialog().getByLabel('来源参数', { exact: true });
async function designPage(id: string) {
  await page!.locator('[data-workspace-tab="ui"]').click();
  await page!.getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '设计', exact: true }).click();
  const picker = page!.getByLabel('设计页面', { exact: true });
  if (await picker.inputValue() !== id) await picker.selectOption(id);
  await settle();
}
async function select(id: string) {
  await hierarchy(id).locator('.ui-hierarchy-caption').click();
  await expect(hierarchy(id)).toHaveAttribute('aria-selected', 'true');
  await settle();
}
async function openGroup(id: string) {
  const target = group(id);
  await expect(target).toHaveCount(1);
  await openDisclosureAncestors(target);
  if (await target.getAttribute('open') === null) await target.locator(':scope > summary').click();
  await expect(target).toHaveJSProperty('open', true);
  return target;
}
/** Right-click the name of the 文字 property and choose 关联参数…, as the hint in the editor says. */
async function linkText() {
  await openGroup('content');
  const target = field('text');
  await expect(target).toHaveCount(1);
  await target.scrollIntoViewIfNeeded();
  await target.locator('.field-label').click({ button: 'right' });
  await page!.getByRole('menu', { name: '属性控制菜单', exact: true }).getByRole('menuitem', { name: '关联参数…', exact: true }).click();
  await expect(propertyDialog()).toBeVisible();
}
/** The sources the dialog offers, group by group. */
const offeredSources = () => source().evaluate(element => Object.fromEntries([...element.querySelectorAll('optgroup')].map(item => [item.label, [...item.querySelectorAll('option')].map(option => option.textContent ?? '')])));
async function applyLink() {
  await propertyDialog().getByRole('button', { name: '应用设置', exact: true }).click();
  await expect(propertyDialog()).toHaveCount(0);
  await settle();
}
async function cancelLink() {
  await propertyDialog().getByRole('button', { name: '取消', exact: true }).click();
  await expect(propertyDialog()).toHaveCount(0);
}
/** The parameters a new display condition of the selected control could compare; the draft is cancelled. */
async function conditionChoices() {
  const rule = (await openGroup('visibility')).locator('[data-ui-inspector-group="interaction-condition-visibleWhen"]');
  await expect(rule).toHaveCount(1);
  await openDisclosureAncestors(rule);
  if (await rule.getAttribute('open') === null) await rule.locator(':scope > summary').click();
  await rule.getByRole('button', { name: '添加显示条件', exact: true }).click();
  const names = await rule.getByLabel('条件状态', { exact: true }).evaluate(element => [...element.querySelectorAll('option:not([disabled])')].map(option => option.textContent ?? ''));
  await rule.getByRole('button', { name: '取消', exact: true }).click();
  return names;
}
async function save() {
  const uiSave = page!.getByRole('button', { name: '保存界面', exact: true });
  if (await uiSave.isVisible() && await uiSave.isEnabled()) await uiSave.click();
  await page!.getByRole('button', { name: '保存工程', exact: true }).click();
  await expect(page!.locator('.dirty-dot')).toHaveCount(0);
  await settle();
  return read();
}
const repeatSource = () => group('repeat').getByLabel('按数据重复的数据来源', { exact: true });

// The extension manager.
const manager = () => page!.getByRole('dialog', { name: '扩展', exact: true });
const review = () => manager().getByRole('region', { name: '影响预览', exact: true });
const button = (name: string) => manager().getByRole('button', { name, exact: true });
async function confirm(action: string, confirmation: string, expected: (string | RegExp)[] = []) {
  if (action === '移除扩展') await openExtensionDisclosure(manager(), '管理已添加的内容');
  await button(action).click();
  await expect(review()).toBeVisible();
  for (const text of expected) await expect(review()).toContainText(text);
  const lines = (await review().innerText()).split('\n').map(line => line.trim()).filter(Boolean);
  await review().getByRole('button', { name: confirmation, exact: true }).click();
  await expect(review()).toBeHidden();
  return lines;
}

async function openEditor() {
  app = await launchDesktopFixture({ root, projectFile, profile });
  page = await app.firstWindow();
  page.setDefaultTimeout(15_000);
  page.on('pageerror', error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => { const editor = BrowserWindow.getAllWindows()[0]; if (editor.isMaximized()) editor.unmaximize(); editor.setContentSize(1500, 950); editor.webContents.setBackgroundThrottling(false); });
  await expect(page.locator('.project-title strong')).toHaveText(authored.name, { timeout: 45_000 });
  assert.equal(fileURLToPath(page.url()), path.join(root, 'dist/index.html'));
  await page.evaluate('globalThis.__name = value => value');
  for (const bundle of await page.locator('script[type="module"][src]').evaluateAll(scripts => scripts.map(script => (script as HTMLScriptElement).src.split('/').pop()!))) bundles.add(bundle);
}
async function closeEditor() {
  if (!app) return;
  const child = app.process();
  await app.close();
  await expect.poll(() => child.exitCode !== null || child.signalCode !== null).toBe(true);
  if (child.pid) processes.push(child.pid);
  app = undefined; page = undefined;
}

try {
  await fs.mkdir(path.dirname(projectFile), { recursive: true });
  await fs.mkdir(shareRoot, { recursive: true });
  assert.deepEqual(problems(authored), []);
  const initial = (await saveProject(projectFile, authored)).project;
  await openEditor();

  phase = '参数面板：游戏数据菜单与只读参数';
  await openStoryParameters();
  const rows = workspace().locator('[data-parameter-id]');
  assert.equal(await rows.count(), 0);
  const offered = await (await gameDataMenu()).locator('button[data-game-data]').evaluateAll(buttons => buttons.map(item => [item.getAttribute('data-game-data'), item.textContent?.trim(), item.getAttribute('title')]));
  assert.deepEqual(offered, gameData.map(entry => [entry.key, entry.name, entry.description]));
  await addGameData('speaker');
  await expect(status()).toContainText('已添加游戏数据。它由游戏提供、只能读取');
  await expect(detail().locator('header small')).toHaveText('游戏数据');
  await expect(detail().locator('.parameter-game-data-note')).toContainText('只能读取，剧情、蓝图和控件都不能修改它');
  await expect(detail().locator('output[aria-label="参数类型"]')).toHaveText('文字');
  // What the game decides is not the author's to set: no type to choose, nothing to save or reset.
  await expect(detail().locator('.parameter-common-fields select')).toHaveCount(0);
  await expect(workspace().locator('[data-parameter-id]').first()).toContainText('游戏提供 · 只读');
  await expect(detail().getByRole('group', { name: '保存与恢复', exact: true })).toHaveCount(0);
  await expect(detail().locator('.parameter-usage')).toContainText('单向跟随参数');
  await expect(detail().locator('[data-game-list]')).toHaveCount(0);
  const sample = detail().getByLabel('示例值', { exact: true });
  await expect(sample).toHaveValue('说话人');
  await sample.fill('某某');
  await sample.press('Tab');
  await shot('01-game-data-parameter');
  // Asking for the same value again shows the one the work has.
  await addGameData('speaker');
  await expect(status()).toContainText('这项游戏数据已经添加，已定位到它。');
  assert.equal(await rows.count(), 1);
  // A record's value explains where it can be read.
  await addGameData('historyDialogue');
  await expect(detail().locator('[data-game-list="history"]')).toContainText('按数据重复');
  await expect(detail().locator('[data-game-list="history"]')).toContainText('行外的控件、剧情和蓝图读不到');
  assert.equal(await rows.count(), 2);
  await shot('02-record-value-parameter');
  const withParameters = await save();
  const speaker = parameter(withParameters, 'speaker'), recordWords = parameter(withParameters, 'historyDialogue');
  assert.deepEqual([speaker.name, speaker.type, speaker.initial, speaker.persistent, speaker.parameterSetId], ['当前说话人', 'string', '某某', false, 'parameters_story']);
  assert.equal(withParameters.variables.length, 2);
  assert.deepEqual(problems(withParameters), []);
  record(`参数面板的「游戏数据」菜单列出全部 ${offered.length} 项并各带说明；添加后是一个只读参数：没有类型选择和保存选项，只有名称和设计时的示例值，重复添加只定位到已有的一项；记录类的数据说明了只能在按数据重复的行里读取。`);

  phase = '属性关联：从游戏数据里选来源';
  await designPage('say');
  await select('say_note');
  await linkText();
  await propertyDialog().getByLabel('控制方式', { exact: true }).selectOption('follow');
  const forNote = await offeredSources();
  // The work's own 当前说话人 is offered as a parameter; values not yet added are offered to be added; a record's value is not offered outside a row.
  assert.deepEqual(forNote['故事状态'], ['当前说话人']);
  assert.deepEqual(forNote['游戏数据（选中后自动添加）'], ['当前台词', '当前章节', '当前场景']);
  assert.ok(!Object.values(forNote).flat().some(name => name.startsWith('记录')), JSON.stringify(forNote));
  await source().selectOption('gamedata:dialogue');
  await expect(propertyDialog().locator('[data-game-data="dialogue"]')).toContainText('只能单向跟随');
  await propertyDialog().getByLabel('控制方式', { exact: true }).selectOption('sync');
  await expect(propertyDialog().getByRole('alert')).toContainText('是游戏数据，只能读取，请改用单向跟随');
  await expect(propertyDialog().getByRole('button', { name: '应用设置', exact: true })).toBeDisabled();
  await shot('03-two-way-refused');
  await propertyDialog().getByLabel('控制方式', { exact: true }).selectOption('follow');
  await expect(propertyDialog().getByRole('alert')).toHaveCount(0);
  await applyLink();
  // The canvas shows the sample, since no game is running.
  await expect(canvas('say_note')).toContainText('这里是当前台词。');
  await select('say_name');
  await linkText();
  await propertyDialog().getByLabel('控制方式', { exact: true }).selectOption('follow');
  await source().selectOption(speaker.id);
  await expect(propertyDialog().locator('[data-game-data="speaker"]')).toBeVisible();
  await applyLink();
  await expect(canvas('say_name')).toContainText('某某');
  await shot('04-dialogue-page-reads-game-data');
  const linked = await save();
  const words = parameter(linked, 'dialogue');
  assert.deepEqual(control(linked, 'say', 'say_note').propertyControls, { text: { mode: 'follow', parameterId: words.id } });
  assert.deepEqual(control(linked, 'say', 'say_name').propertyControls, { text: { mode: 'follow', parameterId: speaker.id } });
  assert.equal(control(linked, 'say', 'say_note').text, '旁注', 'the designed text stays as the default');
  assert.equal(linked.variables.length, 3);
  assert.equal(projectGraphs(linked).length, 1, 'following a value needs no generated graph');
  assert.deepEqual(problems(linked), []);
  record('右键「文字」→ 关联参数…：来源里既有作品已添加的游戏数据，也有可直接选中并自动添加的；选「与参数双向同步」时说明原因且不能应用；应用后画布显示示例值，保存的工程里只多了一个只读参数和一条跟随记录，没有生成蓝图。');

  phase = '按数据重复：把面板变成列表的一行';
  await designPage('log_page');
  await select('log_row');
  await openGroup('repeat');
  await expect(group('repeat').locator(':scope > summary')).toContainText('不重复');
  assert.deepEqual(await repeatSource().evaluate(element => [...element.querySelectorAll('option')].map(option => option.textContent)), ['不重复', '台词记录']);
  await repeatSource().selectOption('history');
  await expect(group('repeat').locator('[data-ui-repeat-source="history"]')).toContainText('「记录的说话人」、「记录有说话人」、「记录的台词」');
  await expect(group('repeat').locator('[data-ui-repeat-problem]')).toHaveCount(0);
  await expect(group('repeat').locator(':scope > summary')).toContainText('每条台词记录一行');
  const add = group('repeat').locator('[data-ui-repeat-add]');
  await expect(add).toHaveText('创建记录的说话人和记录的台词');
  await add.click();
  await expect(group('repeat').locator('[data-ui-repeat-add]')).toHaveCount(0);
  await expect(group('repeat').locator('[data-ui-repeat-growing]')).toContainText('这一行会自动增高');
  const parts = await page!.locator('[data-hierarchy-id][data-parent-id="log_row"]').evaluateAll(items => items.map(item => item.getAttribute('data-hierarchy-id')!));
  assert.equal(parts.length, 3, JSON.stringify(parts));
  // One sample row on the canvas, with the sample of each value.
  const owners = parts.filter(id => id !== 'log_inner'), created = await save();
  assert.ok(owners.every(id => control(created, 'log_page', id).objectRoot));
  const texts = controls(created, 'log_page').filter(part => part.kind === 'text' && part.objectId && owners.includes(part.objectId));
  assert.equal(texts.length, 2);
  const nameTextMember = texts.find(part => part.propertyControls?.text?.parameterId === parameter(created, 'historySpeaker').id)!;
  const wordsTextMember = texts.find(part => part.propertyControls?.text?.parameterId === parameter(created, 'historyDialogue').id)!;
  const nameId = nameTextMember.id, wordsId = wordsTextMember.id;
  for (const [id, sample] of [[nameId, '说话人'], [wordsId, '这里是一条台词记录。']]) {
    await expect(hierarchy(id)).toHaveCount(0);
    await expect(canvas(id).locator('.ui-text-content')).toHaveText(sample);
  }
  const gap = group('repeat').getByLabel('行间距', { exact: true });
  await gap.fill('8');
  await gap.press('Tab');
  const limit = group('repeat').getByLabel('最多显示条数', { exact: true });
  await limit.fill('40');
  await limit.press('Tab');
  await group('repeat').getByLabel('显示滚动条', { exact: true }).check();
  await shot('05-repeat-row');
  // A panel inside the row is part of the row; it cannot be a list of its own.
  await select('log_inner');
  await openGroup('repeat');
  await expect(repeatSource()).toBeDisabled();
  await expect(group('repeat')).toContainText('这个面板已经在按数据重复的「一条记录」里');
  // A panel with no panel around it has nowhere to be a list in: the reason is shown at once, and clearing the choice clears it.
  await select('loose_panel');
  await openGroup('repeat');
  await repeatSource().selectOption('history');
  await expect(group('repeat').locator('[data-ui-repeat-problem]')).toContainText('要放在另一个面板里');
  await shot('06-repeat-problem');
  await repeatSource().selectOption('');
  await expect(group('repeat').locator('[data-ui-repeat-problem]')).toHaveCount(0);
  await expect(group('repeat').locator('[data-ui-repeat-source]')).toHaveCount(0);
  // A record's values are offered to the controls of the row, and to no control outside it.
  await select(wordsTextMember.objectId!);
  await (await openGroup('object-components')).locator(`[data-ui-object-component="${wordsId}"] .ui-object-component-configure`).click();
  await linkText();
  await expect(propertyDialog().getByLabel('控制方式', { exact: true })).toHaveValue('follow');
  const inRow = Object.values(await offeredSources()).flat();
  assert.ok(inRow.includes('记录的台词') && inRow.includes('记录的说话人'), JSON.stringify(inRow));
  await cancelLink();
  await select('log_title');
  await linkText();
  await propertyDialog().getByLabel('控制方式', { exact: true }).selectOption('follow');
  const outside = Object.values(await offeredSources()).flat();
  assert.ok(!outside.some(name => name.startsWith('记录')) && outside.includes('当前说话人'), JSON.stringify(outside));
  await cancelLink();
  // The same holds for display conditions.
  const outsideConditions = await conditionChoices();
  assert.ok(!outsideConditions.some(name => name.startsWith('记录')) && outsideConditions.includes('当前说话人'), JSON.stringify(outsideConditions));
  await select(wordsTextMember.objectId!);
  const inRowConditions = await conditionChoices();
  assert.ok(inRowConditions.includes('记录的台词') && inRowConditions.includes('记录的说话人') && inRowConditions.includes('当前说话人'), JSON.stringify(inRowConditions));
  const listed = await save();
  const row = control(listed, 'log_page', 'log_row');
  assert.deepEqual(row.repeat, { source: 'history', gap: 8, limit: 40, scrollbar: true });
  assert.equal(control(listed, 'log_page', 'loose_panel').repeat, undefined);
  const nameText = control(listed, 'log_page', nameId), wordsText = control(listed, 'log_page', wordsId);
  const followed = [nameText, wordsText].map(part => listed.variables.find(variable => variable.id === part.propertyControls?.text?.parameterId)?.source).sort();
  assert.deepEqual(followed, ['historyDialogue', 'historySpeaker']);
  assert.equal(listed.variables.filter(variable => variable.source === 'historyDialogue').length, 1, 'the value added from the parameter panel is the one the row reads');
  assert.equal(parameter(listed, 'historyDialogue').id, recordWords.id);
  assert.deepEqual(problems(listed), []);
  record('把面板的「按数据重复」选为台词记录：面板成为列表的一行，一键添加说话人和台词两段文字并提示哪一段会让行增高；画布显示一行示例；行内的面板不能再成为列表，没有外层面板时立即说明原因；记录的内容只提供给行里的控件（属性关联和显示条件都是）。保存的工程与界面所选一致。');

  phase = '制作扩展：页面带着自己的逻辑';
  await page!.getByRole('button', { name: '扩展', exact: true }).click();
  await expect(manager()).toBeVisible();
  await button('制作扩展…').click();
  const author = page!.getByRole('dialog', { name: '制作扩展', exact: true });
  await expect(author).toContainText('事件蓝图、页面变量和界面动画随整页一起带上');
  const pages = author.locator('.extension-author-items[aria-label="要分享的页面"] label');
  await expect(pages).toHaveText([/^对话页/]);
  await pages.getByRole('checkbox').check();
  await author.getByLabel('扩展名称', { exact: true }).fill('会动的对话页');
  await author.getByLabel('作者', { exact: true }).fill('验收作者');
  await author.getByLabel('许可', { exact: true }).fill('仅用于本机验收');
  await author.getByRole('button', { name: '检查内容', exact: true }).click();
  const preview = author.getByRole('region', { name: '导出预览', exact: true });
  await expect(preview).toContainText('包含 1 个页面。');
  await expect(preview).toContainText('对话页带有 1 张事件蓝图、1 个页面变量、1 段界面动画。');
  await expect(preview).toContainText(/读取游戏数据：(当前说话人、当前台词|当前台词、当前说话人)。对方的作品会自动对应，不需要另外提供。/);
  await expect(preview).not.toContainText('需要提供这些参数');
  await expect(preview.getByRole('alert')).toHaveCount(0);
  await shot('07-author-preview');
  await pickFromDialog(shareRoot);
  await author.getByRole('button', { name: '选择文件夹并保存' }).click();
  await expect(author.getByRole('heading', { name: '扩展已保存' })).toBeVisible();
  await author.getByRole('button', { name: '完成' }).click();
  const [folder] = await fs.readdir(shareRoot);
  const manifestFile = path.join(shareRoot, folder, 'extension.vns.json');
  const manifest = JSON.parse(await fs.readFile(manifestFile, 'utf8'));
  const held = parseProject(JSON.parse(await fs.readFile(path.join(shareRoot, folder, 'project.vns.json'), 'utf8'))).project;
  assert.deepEqual([manifest.provides, manifest.bindings], [[{ kind: 'page', id: 'page_say', name: '对话页', slot: 'say' }], []]);
  assert.deepEqual(projectGraphs(held).map(graph => [graph.kind, graph.uiPageId]), [['ui', 'ui:say']]);
  assert.deepEqual(Object.values(held.ui.pageVariables ?? {}).flat().map(variable => variable.name), ['点击次数']);
  assert.deepEqual(held.ui.animations?.map(clip => clip.name), ['记号淡出']);
  assert.deepEqual(held.variables.map(variable => variable.source).sort(), ['dialogue', 'speaker']);
  assert.equal(held.ui.customPages.length, 0, 'only the chosen page travels');
  for (const secret of ['我们走吧', '满穗', sandbox, sandbox.replaceAll('\\', '/')]) assert.equal(JSON.stringify(held).includes(secret), false, secret);
  assert.deepEqual(await read(), listed, 'making a package does not change the work');
  evidence.package = { folder, provides: manifest.provides, bindings: manifest.bindings, graphs: projectGraphs(held).length, gameData: held.variables.map(variable => variable.source) };
  record('「制作扩展…」说明页面逻辑随页面带上；导出预览列出这一页带有 1 张事件蓝图、1 个页面变量、1 段界面动画，以及它读取的游戏数据不需要对方提供。写出的包里只有所选页面和它的逻辑，没有剧情、角色名和本机路径；作品文件未改动。');

  phase = '添加、采用、恢复、移除';
  await pickFromDialog(manifestFile);
  await button('选择本地扩展…').click();
  const choice = manager().locator(`[data-extension-id="${manifest.id}"]`);
  await expect(choice).toBeVisible();
  await choice.click();
  const adding = await confirm('添加到项目', '确认添加', ['读取游戏数据：当前说话人（作品已有的“当前说话人”）。', '读取游戏数据：当前台词（作品已有的“当前台词”）。', '“对话页”带有 1 张事件蓝图、1 个页面变量、1 段界面动画，采用时随页面一起生效。']);
  const added = await read();
  assert.deepEqual([added.ui, projectGraphs(added), added.variables], [listed.ui, projectGraphs(listed), listed.variables], 'adding only records');
  assert.deepEqual(added.extensions?.installed[0].gameData, { parameters: Object.fromEntries(held.variables.map(variable => [variable.id, parameter(listed, variable.source!).id])), added: [] });
  await button('本项目使用').click();
  await choice.click();
  const adopting = await confirm('用作对话页', '确认采用', ['这一页带来 1 张事件蓝图、1 个页面变量、1 段界面动画，只在当前界面方案中生效。']);
  await shot('08-adopted');
  const adopted = await read();
  const idMap = adopted.extensions!.installed[0].idMap, own = projectGraphs(listed)[0], brought = projectGraphs(adopted);
  assert.equal(brought.length, 1);
  assert.equal(brought[0].id, idMap[`page_say/graph/${own.id}`]);
  assert.notEqual(brought[0].id, own.id, 'the page\'s own graph was put aside, the package\'s copy runs');
  const click = brought[0].nodes.find(node => node.type === 'eventClick')!, set = brought[0].nodes.find(node => node.type === 'setVariable')!, play = brought[0].nodes.find(node => node.type === 'playUiAnimation')!;
  assert.equal(click.properties.componentId, idMap['page_say/control/say_go']);
  // Page variables belong to the page under every interface scheme, so the work's own one stays and the package's arrives beside it under a free name.
  const ownCount = listed.ui.pageVariables!['ui:say']![0];
  assert.deepEqual(adopted.ui.pageVariables?.['ui:say']?.map(variable => [variable.id, variable.name]), [[ownCount.id, '点击次数'], [set.properties.variableId, '点击次数 2']]);
  assert.notEqual(set.properties.variableId, ownCount.id);
  assert.deepEqual(adopted.ui.animations?.map(clip => [clip.id, clip.name, clip.tracks[0].componentId]), [[play.properties.animationId, '记号淡出', idMap['page_say/control/say_mark']]]);
  // The adopted page reads the work's own parameters.
  const adoptedNote = controls(adopted, 'say').find(component => component.id === idMap['page_say/control/say_note'])!;
  assert.deepEqual(adoptedNote.propertyControls, { text: { mode: 'follow', parameterId: words.id } });
  assert.deepEqual(adopted.variables, listed.variables);
  assert.deepEqual(adopted.ui.customPages, listed.ui.customPages, 'other pages are untouched');
  assert.deepEqual(problems(adopted), []);
  const restoring = await confirm('恢复原对话页', '确认恢复');
  const restored = await read();
  assert.deepEqual([restored.ui, projectGraphs(restored), restored.variables], [listed.ui, projectGraphs(listed), listed.variables], 'restoring gives back the page and what it did');
  const removing = await confirm('移除扩展', '确认移除');
  const removed = await read();
  assert.deepEqual({ ...removed, schemaVersion: listed.schemaVersion }, listed);
  evidence.impacts = { adding, adopting, restoring, removing };
  record('把刚制作的扩展加回作品：预览说明两项游戏数据沿用作品已有的参数、页面带着哪些逻辑；采用后运行的是扩展带来的事件蓝图和界面动画（编号是作品自己的），作品原来那一份被收起；页面变量按页面保存，作品自己的保留，扩展带来的同名变量改名为“点击次数 2”；恢复后原样取回，移除后工程文件与添加前逐项相同。');
  await button('关闭扩展').click();

  phase = '重新打开';
  await closeEditor();
  await openEditor();
  await designPage('log_page');
  await select('log_row');
  await openGroup('repeat');
  await expect(repeatSource()).toHaveValue('history');
  await expect(group('repeat').getByLabel('最多显示条数', { exact: true })).toHaveValue('40');
  await expect(group('repeat').getByLabel('显示滚动条', { exact: true })).toBeChecked();
  await expect(canvas(wordsId)).toContainText('这里是一条台词记录。');
  await openStoryParameters();
  assert.equal(await workspace().locator('[data-parameter-id]').count(), listed.variables.length);
  await shot('09-reopened');
  assert.deepEqual(await read(), removed, 'opening the work again writes nothing');
  record('关闭后重新打开：按数据重复的设置、示例行和游戏数据参数都在，打开过程没有改写工程文件。');
  assert.deepEqual(errors, []);
  assert.notDeepEqual(initial, removed);
} catch (error) {
  failure = error instanceof Error ? error.stack ?? error.message : String(error);
  process.exitCode = 1;
  console.error(`FAILED during ${phase}\n${failure}`);
  if (page && !page.isClosed()) await shot('failure').catch(() => undefined);
} finally {
  try { await closeEditor(); } catch (error) { failure += '\n' + String(error); process.exitCode = 1; }
  const cleanup = await cleanVerificationDirectories(output, ['fixture']);
  if (cleanup.errors.length) process.exitCode = 1;
  const report = { passed: !failure && !cleanup.errors.length, phase, checks, errors, failure, renderer: [...bundles], processes, evidence, cleanup };
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(path.join(output, 'report.json'));
}
