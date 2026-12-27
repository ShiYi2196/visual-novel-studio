import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import { gameDataStack } from '../src/core/game-data';
import { createProject, type Project, type UiComponent } from '../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../src/core/project-format';
import { sameProjectValue } from '../src/core/project-history';
import type { UiTextFormat } from '../src/core/ui-text-format';
import { validateProject } from '../src/core/validate';
import { parseProject, saveProject } from '../src/desktop/project-store';
import { installedExecutable } from './lib/desktop-fixture';
import { containedStoragePath, storageDigest } from './lib/extension-storage-fixture';
import {
  closeGeneralizationEditorNormally, generalizationBuildIdentity, launchGeneralizationEditor,
  readGeneralizationProject, stopGeneralizationEditor, type GeneralizationEditor, type GeneralizationRun,
} from './lib/package-generalization-fixture';
import { expectWorkbenchSaved, saveWorkbenchProject, workbenchSaveState } from './lib/ui-design-controls';
import { openDisclosureAncestors } from './lib/ui-disclosures';
import { openUiPreviewWindow, showUiPreviewTestData } from './lib/ui-preview-window';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const parent = path.join(root, 'artifacts', 'local-generalization-2026-11-26', 'editor');
const harnessFiles = [
  'scripts/verify-local-generalization-editor.ts', 'scripts/lib/desktop-fixture.ts', 'scripts/lib/extension-storage-fixture.ts',
  'scripts/lib/package-generalization-fixture.ts', 'scripts/lib/ui-design-controls.ts', 'scripts/lib/ui-disclosures.ts', 'scripts/lib/ui-preview-window.ts',
];
const ids = {
  page: 'qa_local_display_page', inputHost: 'qa_local_input_host',
  ratio: 'qa_local_ratio', flag: 'qa_local_flag', caption: 'qa_local_caption',
  percent: 'qa_local_display_percent', decimal: 'qa_local_display_decimal', status: 'qa_local_display_status', words: 'qa_local_display_words',
  flagHost: 'qa_local_flag_host', captionHost: 'qa_local_caption_host', choice: 'qa_local_choice',
  shortChoice: 'qa_local_short_choice', area: 'qa_local_choice_area', row: 'qa_local_choice_row',
};
const names = { page: '显示绑定验收页', ratio: '验收进度', flag: '验收确认', caption: '验收说明' };
const choiceOptions = [
  { id: 'qa_local_option_first', text: '走同名路线' }, { id: 'qa_local_option_second', text: '走同名路线' },
  ...Array.from({ length: 6 }, (_, index) => ({ id: `qa_local_option_${index + 3}`, text: `前往路线 ${index + 3}` })),
];
type Run = GeneralizationRun & { owner: string };
type Check = { id: string; name: string; status: 'running' | 'passed' | 'failed'; evidence: Record<string, unknown>; error?: string };
type BuildIdentity = Awaited<ReturnType<typeof generalizationBuildIdentity>>;
type Fixture = Awaited<ReturnType<typeof createFixture>>;
type Harness = { run: Run; fixture: Fixture; checks: Check[]; editor: GeneralizationEditor; preview: Page };

const failure = (error: unknown) => error instanceof Error ? error.stack ?? error.message : String(error);
const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const view = (page: Page) => page.locator('.ui-inspector .ui-inspector-view:not([hidden])');
const canvas = (page: Page, id: string) => page.locator(`.ui-canvas [data-component-id="${id}"]`);
const previewItem = (page: Page, id: string) => page.locator(`[data-preview-component="${id}"]`);
const hierarchy = (page: Page, id: string) => page.locator(`[data-hierarchy-id="${id}"]`);
const cards = (page: Page, owner: string) => view(page).locator(`[data-ui-object-components="${owner}"]`);
const displayOwner = (id: string) => `${id}_object`;

async function ordinaryDirectory(directory: string) {
  assert.ok(path.isAbsolute(directory));
  const info = await fs.lstat(directory);
  assert.ok(info.isDirectory() && !info.isSymbolicLink(), '验收路径必须是普通目录：' + directory);
  assert.equal((await fs.realpath(directory)).toLowerCase(), directory.toLowerCase(), '验收路径不能经过链接：' + directory);
  return { dev: info.dev, ino: info.ino };
}

async function createRun(): Promise<Run> {
  await ordinaryDirectory(root);
  let directory = root;
  for (const name of ['artifacts', 'local-generalization-2026-11-26', 'editor']) {
    directory = path.join(directory, name);
    await fs.mkdir(directory).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; });
    await ordinaryDirectory(directory);
  }
  assert.equal(directory, parent);
  const output = await fs.mkdtemp(path.join(parent, 'run-'));
  assert.equal(path.dirname(output), parent); assert.match(path.basename(output), /^run-[a-zA-Z0-9]+$/);
  await ordinaryDirectory(output);
  const scratch = containedStoragePath(output, path.join(output, 'scratch')), owner = randomUUID();
  await fs.mkdir(scratch);
  const scratchIdentity = await ordinaryDirectory(scratch);
  await fs.writeFile(path.join(scratch, '.editor-owner'), owner, { flag: 'wx' });
  return { root, parent, output, scratch, scratchIdentity, owner };
}

async function cleanupScratch(run: Run, editors: readonly GeneralizationEditor[]) {
  const result: { removed: string[]; errors: string[] } = { removed: [], errors: [] };
  try {
    assert.ok(editors.every(editor => editor.process.exitCode !== null || editor.process.signalCode !== null), '自有编辑器尚未退出，保留隔离目录。');
    assert.ok(editors.every(editor => editor.record.normalClose), '未确认编辑器正常退出，保留隔离目录。');
    assert.equal(run.root, root); assert.equal(run.parent, parent); assert.equal(path.dirname(run.output), parent);
    assert.match(path.relative(parent, run.output), /^run-[a-zA-Z0-9]+$/);
    await ordinaryDirectory(run.root); await ordinaryDirectory(run.parent);
    await ordinaryDirectory(run.output);
    const target = containedStoragePath(run.output, run.scratch);
    assert.equal(target, path.join(run.output, 'scratch'));
    const verifyIdentity = async () => {
      assert.deepEqual(await ordinaryDirectory(target), run.scratchIdentity, '隔离目录不是本次创建的目录。');
      const marker = path.join(target, '.editor-owner'), info = await fs.lstat(marker);
      assert.ok(info.isFile() && !info.isSymbolicLink(), '验收身份必须是普通文件。');
      assert.equal(await fs.readFile(marker, 'utf8'), run.owner, '隔离目录身份不匹配。');
    };
    const visit = async (directory: string): Promise<void> => {
      await ordinaryDirectory(directory);
      for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
        const item = containedStoragePath(target, path.join(directory, entry.name));
        const info = await fs.lstat(item);
        assert.ok(!info.isSymbolicLink(), '隔离目录出现链接，保留：' + item);
        if (info.isDirectory()) await visit(item);
        else assert.ok(info.isFile(), '隔离目录出现非常规文件，保留：' + item);
      }
    };
    await verifyIdentity(); await visit(target); await verifyIdentity();
    await fs.rm(target, { recursive: true, force: false, maxRetries: 0 });
    await assert.rejects(fs.lstat(target), { code: 'ENOENT' });
    result.removed.push(target);
  } catch (error) { result.errors.push(failure(error)); }
  await writeJson(run, 'cleanup.json', result);
  return result;
}

async function createFixture(run: Run) {
  const project = createProject('本地通用化桌面隔离验收');
  project.id = 'qa_local_generalization_editor';
  project.resourceSettings = { importMode: 'copy', directory: 'assets', ...project.resourceSettings, syncFolders: false };
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage?.kind === 'passage' && passage.next);
  const endId = passage.next;
  passage.lines[0].text = '接着从选项中选择一条路线。';
  passage.next = ids.choice;
  const choiceTargets = choiceOptions.map((option, index) => {
    const target = option.id + '_target';
    project.nodes.push({ id: target, kind: 'passage', sceneId: passage.sceneId, name: `路线 ${index + 1}`, x: 840, y: 120 + index * 170,
      next: index === choiceOptions.length - 1 ? ids.shortChoice : endId, lines: [{ id: target + '_line', text: `已进入路线 ${index + 1}。`, actions: [] }] });
    return { ...option, target };
  });
  project.nodes.push({ id: ids.choice, kind: 'choice', sceneId: passage.sceneId, name: '同名路线身份验收', x: 560, y: 120, prompt: '', choices: choiceTargets });
  project.nodes.push({ id: ids.shortChoice, kind: 'choice', sceneId: passage.sceneId, name: '无需滚动的选项', x: 1120, y: 120, prompt: '', choices: [
    { id: 'qa_local_short_first', text: '走最近的路', target: choiceTargets[0].target },
    { id: 'qa_local_short_second', text: '走安静的路', target: choiceTargets[1].target },
  ] });
  project.variables.push(
    { id: ids.ratio, name: names.ratio, type: 'number', initial: .375, persistent: false, setting: { min: 0, max: 1, step: .005 } },
    { id: ids.flag, name: names.flag, type: 'boolean', initial: false, persistent: false },
    { id: ids.caption, name: names.caption, type: 'string', initial: '初始说明', persistent: false },
  );
  const object = (id: string, page: UiComponent['page'], name: string, x: number, y: number, width: number, height: number): UiComponent => ({
    id, kind: 'panel', objectRoot: true, page, name, text: '', x, y, width, height,
  });
  const bounds = { x: 0, y: 0, width: 1, height: 1 };
  const withBackground = (owner: UiComponent): UiComponent[] => [owner, {
    id: `${owner.id}_background`, objectId: owner.id, page: owner.page, kind: 'image', imageMode: 'color', name: '底色', text: '',
    ...bounds, style: { background: '#24313a' },
  }];
  project.ui.customPages.push({ id: ids.page, name: names.page, modal: true, background: '#151e29', components: [
    ...withBackground(object(ids.inputHost, 'custom', '变量输入对象', .08, .27, .36, .13)),
    ...withBackground(object(ids.flagHost, 'custom', '开关对象', .08, .44, .36, .09)),
    ...withBackground(object(ids.captionHost, 'custom', '文字输入对象', .08, .58, .36, .10)),
    ...[
      { id: ids.percent, name: '百分比读数', base: '原百分比', top: .09 }, { id: ids.decimal, name: '数值读数', base: '原数值', top: .23 },
      { id: ids.status, name: '开关读数', base: '原状态', top: .40 }, { id: ids.words, name: '文字读数', base: '原说明', top: .57 },
    ].flatMap((item): UiComponent[] => [
      object(displayOwner(item.id), 'custom', item.name, .52, item.top, .43, .10),
      { id: item.id, objectId: displayOwner(item.id), kind: 'text', page: 'custom', name: '文字', text: item.base, ...bounds, style: { fontSize: 32, textColor: '#ffffff' } },
    ]),
  ] });
  project.ui.pages = { choice: { layout: 'custom' } };
  project.ui.components.push(
    ...withBackground(object(ids.area, 'choice', '选项列表容器', .12, .12, .75, .43)),
    { ...object(ids.row, 'choice', '要重复的选项行', 0, 0, 1, .28), parentId: ids.area, childLayer: 'foreground' },
  );
  requireProjectFormat(project, pageAndBindingFormat(project));
  const file = containedStoragePath(run.scratch, path.join(run.scratch, 'project', 'project.vns.json'));
  const content = containedStoragePath(run.scratch, path.join(run.scratch, 'content'));
  const temporary = containedStoragePath(run.scratch, path.join(run.scratch, 'temp'));
  const roaming = containedStoragePath(run.scratch, path.join(run.scratch, 'appdata'));
  const local = containedStoragePath(run.scratch, path.join(run.scratch, 'local-appdata'));
  for (const directory of [path.dirname(file), path.join(content, 'templates'), path.join(content, 'extensions'), temporary, roaming, local]) {
    await fs.mkdir(directory, { recursive: true });
  }
  const initial = (await saveProject(file, project)).project;
  return { file, content, temporary, roaming, local, initial, hash: await storageDigest(file) };
}

function component(project: Project, id: string) {
  return [...project.ui.components, ...project.ui.customPages.flatMap(page => page.components)].find(item => item.id === id);
}

async function writeJson(run: Run, name: string, value: unknown) {
  assert.match(name, /^[a-z0-9-]+\.json$/);
  await fs.writeFile(containedStoragePath(run.output, path.join(run.output, name)), JSON.stringify(value, null, 2) + '\n', 'utf8');
}

async function screenshot(run: Run, page: Page, name: string) {
  assert.match(name, /^[a-z0-9-]+$/);
  const file = containedStoragePath(run.output, path.join(run.output, name + '.png'));
  await page.screenshot({ path: file });
  return file;
}

async function check(harness: Harness, id: string, name: string, action: (evidence: Record<string, unknown>) => Promise<void>) {
  const entry: Check = { id, name, status: 'running', evidence: {} };
  harness.checks.push(entry);
  try { await action(entry.evidence); entry.status = 'passed'; }
  catch (error) {
    entry.status = 'failed'; entry.error = failure(error);
    for (const [index, page] of harness.editor.app.windows().entries()) {
      if (!page.isClosed()) await screenshot(harness.run, page, `failure-${id}-${index}`).catch(() => undefined);
    }
    throw error;
  } finally { await writeJson(harness.run, 'checks.json', harness.checks); }
}

async function design(page: Page, id: string) {
  await page.bringToFront();
  await page.locator('[data-workspace-tab="ui"]').click();
  await button(page.getByLabel('界面编辑模式', { exact: true }), '设计').click();
  const picker = page.getByLabel('设计页面', { exact: true });
  if (await picker.inputValue() !== id) await picker.selectOption(id);
  await expect(picker).toHaveValue(id);
}

async function selectObject(page: Page, id: string) {
  await page.bringToFront();
  const item = hierarchy(page, id);
  await item.locator('.ui-hierarchy-caption').click();
  await expect(item).toHaveAttribute('aria-selected', 'true');
  await expect(cards(page, id)).toBeVisible();
}

async function openGroup(disclosure: Locator) {
  await openDisclosureAncestors(disclosure);
  if (await disclosure.getAttribute('open') === null) await disclosure.locator(':scope > summary').click();
  await expect(disclosure).toHaveJSProperty('open', true);
  return disclosure;
}

const memberCard = (page: Page, owner: string, id: string) =>
  openGroup(cards(page, owner).locator(`[data-ui-object-component="${id}"] > details.ui-inline-component-card`));
const repeatGroup = (page: Page) => openGroup(view(page).locator('details[data-ui-inspector-group="repeat"]'));

async function chooseComponent(page: Page, owner: string, option: 'repeat' | 'preference:source') {
  const list = cards(page, owner);
  await button(list, '为当前对象添加组件').click();
  const menu = list.getByRole('group', { name: '可添加的对象组件', exact: true });
  await menu.locator(`[data-ui-add-option="${option}"]`).click();
  return menu;
}

async function draft(preview: Page): Promise<Project> {
  const context = await preview.evaluate(() => window.studio?.getUiPreviewContext?.());
  assert.ok(context, '预演窗口没有接收到当前工程草稿。');
  return context.project;
}

async function draftWhere(preview: Page, predicate: (project: Project) => boolean, message: string) {
  let current: Project | undefined;
  await expect.poll(async () => { current = await draft(preview); return predicate(current); }, { message }).toBe(true);
  assert.ok(current);
  return current;
}

async function closePreview(preview: Page) {
  if (preview.isClosed()) return;
  await button(preview, '关闭预览').click();
  await expect.poll(() => preview.isClosed()).toBe(true);
}

async function saveUi(harness: Harness) {
  const { editor, preview, run, fixture } = harness;
  await editor.main.bringToFront();
  await expect(workbenchSaveState(editor.main)).toHaveAttribute('data-unsaved', 'true');
  const expected = await draft(preview);
  await saveWorkbenchProject(editor.main, 30_000);
  const saved = await readGeneralizationProject(run, fixture.file);
  const normalized = parseProject(JSON.parse(JSON.stringify(expected))).project;
  assert.ok(sameProjectValue(saved, normalized), '磁盘数据必须保留当前界面草稿。');
  assert.deepEqual(validateProject(saved).filter(issue => issue.severity === 'error'), [], '保存的验收作品不能带产品校验错误。');
  assert.deepEqual(saved.nodes, fixture.initial.nodes, '组件和预演操作不得修改故事路线。');
  assert.deepEqual(saved.variables.filter(variable => !variable.source), fixture.initial.variables, '预演的修改不能写回变量初值。');
  return saved;
}

const displayCases: readonly { id: string; source: string; base: string; initial: string; changed: string; format?: UiTextFormat }[] = [
  { id: ids.percent, source: ids.ratio, base: '原百分比', initial: '37.5%', changed: '62.5%', format: { version: 1, number: 'percent', decimals: 1 } },
  { id: ids.decimal, source: ids.ratio, base: '原数值', initial: '0.3750', changed: '0.6250', format: { version: 1, decimals: 4, trimZeros: false } },
  { id: ids.status, source: ids.flag, base: '原状态', initial: '等待确认', changed: '确认完毕', format: { version: 1, trueText: '确认完毕', falseText: '等待确认' } },
  { id: ids.words, source: ids.caption, base: '原说明', initial: '初始说明', changed: '预演修改说明', format: undefined },
];

async function fillField(field: Locator, value: string) {
  await field.fill(value);
  await field.press('Tab');
}

async function previewFor(harness: Harness, name: string) {
  const { preview } = harness;
  await expect(preview.getByLabel('当前预演页面', { exact: true })).toHaveText(name);
  await preview.bringToFront();
  return preview;
}

function verifyDisplayData(project: Project) {
  for (const item of displayCases) {
    const current = component(project, item.id);
    assert.equal(component(project, displayOwner(item.id))?.objectRoot, true);
    assert.equal(current?.objectId, displayOwner(item.id));
    assert.equal(current?.kind, 'text');
    assert.equal(current?.text, item.base, '关联不能改写文字组件的原设计值。');
    assert.ok(sameProjectValue(current?.propertyControls?.text, {
      mode: 'follow', parameterId: item.source, ...(item.format ? { format: item.format } : {}),
    }), `显示绑定没有按预期保存：${item.id}`);
  }
}

async function verifyDisplay(harness: Harness, evidence: Record<string, unknown>) {
  const { editor: { main }, preview, run, fixture } = harness;
  for (const item of displayCases) {
    const owner = displayOwner(item.id);
    await selectObject(main, owner);
    const content = await memberCard(main, owner, item.id);
    const label = content.locator('.field[data-ui-property="text"] .field-label');
    await label.scrollIntoViewIfNeeded();
    await label.click({ button: 'right' });
    await main.getByRole('menu', { name: '属性控制菜单', exact: true }).getByRole('menuitem', { name: '关联参数…', exact: true }).click();
    const dialog = main.getByRole('dialog', { name: '属性控制设置', exact: true });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('控制方式', { exact: true }).selectOption('follow');
    await dialog.getByLabel('来源参数', { exact: true }).selectOption(item.source);
    const format = item.format;
    if (format?.decimals !== undefined) {
      const numberMode = dialog.getByLabel('文字数字形式', { exact: true });
      if (format.number) await numberMode.selectOption(format.number);
      else await expect(numberMode).toHaveValue('decimal');
      await fillField(dialog.getByLabel('文字小数位', { exact: true }), String(format.decimals));
      if (format.trimZeros === false) await dialog.getByLabel('去掉小数末尾的零', { exact: true }).uncheck();
    }
    if (format?.trueText !== undefined && format.falseText !== undefined) {
      await dialog.getByLabel('开启显示文字', { exact: true }).fill(format.trueText);
      await dialog.getByLabel('关闭显示文字', { exact: true }).fill(format.falseText);
    }
    if (format) await expect(dialog.locator('[data-ui-text-format-preview]')).toHaveText(`显示示例：${item.initial}`);
    await button(dialog, '应用设置').click();
    await expect(dialog).toHaveCount(0);
    await expect(canvas(main, item.id)).toHaveText(item.initial);
  }
  const linked = await draftWhere(preview, project => displayCases.every(item => component(project, item.id)?.propertyControls?.text?.parameterId === item.source), '预演收到全部四个文字关联。');
  verifyDisplayData(linked);
  evidence.design = await screenshot(run, main, '01-display-design');
  await previewFor(harness, names.page);
  await showUiPreviewTestData(preview);
  for (const item of displayCases) await expect(previewItem(preview, item.id)).toHaveText(item.initial);
  await fillField(preview.getByLabel('预演参数 ' + names.ratio, { exact: true }), '0.625');
  await preview.getByLabel('预演参数 ' + names.flag, { exact: true }).selectOption('true');
  await fillField(preview.getByLabel('预演参数 ' + names.caption, { exact: true }), '预演修改说明');
  for (const item of displayCases) {
    await expect(previewItem(preview, item.id)).toHaveText(item.changed);
    await expect(canvas(main, item.id)).toHaveText(item.initial);
  }
  evidence.preview = await screenshot(run, preview, '02-display-live-preview');
  evidence.values = displayCases.map(({ id, initial, changed }) => ({ id, initial, changed }));
  assert.deepEqual((await draft(preview)).variables, linked.variables, '预演测试值不得改变界面草稿中的变量初值。');
  assert.equal(await storageDigest(fixture.file), fixture.hash);
}

function rowButton(project: Project) {
  const owners = new Set(project.ui.components.filter(component => component.objectRoot && component.parentId === ids.row).map(component => component.id));
  return project.ui.components.find(component => component.kind === 'button' && component.objectId && owners.has(component.objectId) && component.recordAction === 'activate');
}

function repeatList(preview: Page) {
  return preview.locator(`[data-ui-repeat-preview="${ids.row}"]`).getByRole('list', { name: '当前选项', exact: true });
}

function previewChoice(list: Locator, nodeId: string, optionId: string) {
  return list.locator(`[data-ui-repeat-record="${nodeId}:${optionId}"]`);
}

async function listMetrics(list: Locator, record: Locator) {
  const metrics = await list.evaluate(element => ({ scrollHeight: element.scrollHeight, clientHeight: element.clientHeight, scrollTop: element.scrollTop,
    width: element.getBoundingClientRect().width, right: element.getBoundingClientRect().right, top: element.getBoundingClientRect().top,
    bottom: element.getBoundingClientRect().bottom, scrollbarGutter: getComputedStyle(element).scrollbarGutter }));
  const bounds = await record.evaluate(element => ({ width: element.getBoundingClientRect().width, right: element.getBoundingClientRect().right }));
  return { ...metrics, rowWidth: bounds.width, reserved: metrics.right - bounds.right };
}

async function verifyRepeat(harness: Harness, evidence: Record<string, unknown>) {
  const { editor: { main }, preview, run } = harness;
  await design(main, 'choice');
  await selectObject(main, ids.row);
  await chooseComponent(main, ids.row, 'repeat');
  const repeat = await repeatGroup(main);
  const source = repeat.getByLabel('按数据重复的数据来源', { exact: true });
  await expect(source).toHaveValue('');
  await source.selectOption('choices');
  await expect(repeat.locator('[data-ui-repeat-source="choices"]')).toBeVisible();
  await expect(repeat.locator('[data-ui-repeat-problem]')).toHaveCount(0);
  await expect(repeat.getByLabel('最多显示条数', { exact: true })).toHaveCount(0);
  await button(repeat, '创建本行选项对象').click();
  const project = await draftWhere(preview, current => !!rowButton(current), '预演收到新建的本行操作。');
  const action = rowButton(project);
  assert.ok(action);
  assert.equal(action.kind, 'button');
  assert.equal(action.action, undefined);
  const label = project.ui.components.find(component => component.objectId === action.objectId && component.kind === 'text');
  assert.ok(label && action.skin?.hideText && !action.propertyControls?.text);
  assert.deepEqual(label.propertyControls?.text, { mode: 'follow', stack: gameDataStack('choiceText') });
  assert.deepEqual(action.propertyControls?.enabled, { mode: 'follow', stack: gameDataStack('choiceEnabled') });
  const optionsPageName = await main.getByLabel('设计页面', { exact: true }).locator('option:checked').innerText();
  await previewFor(harness, optionsPageName.trim());
  await showUiPreviewTestData(preview);
  const data = preview.getByLabel('选项测试数据来源', { exact: true });
  await data.selectOption(ids.choice);
  const list = repeatList(preview);
  const first = previewChoice(list, ids.choice, choiceOptions[0].id), second = previewChoice(list, ids.choice, choiceOptions[1].id);
  await expect(first).toHaveText(choiceOptions[0].text);
  await expect(second).toHaveText(choiceOptions[1].text);
  const noGutter = await listMetrics(list, first);
  assert.ok(noGutter.scrollHeight > noGutter.clientHeight && noGutter.scrollTop === 0, '当前选项应该溢出并从第一项打开。');
  await main.bringToFront();
  await repeat.getByLabel('显示滚动条', { exact: true }).check();
  await draftWhere(preview, current => component(current, ids.row)?.repeat?.scrollbar === true, '预演收到显示滚动条的设置。');
  await preview.bringToFront();
  await expect.poll(async () => (await listMetrics(list, first)).scrollbarGutter).toBe('stable');
  const long = await listMetrics(list, first);
  assert.ok(long.reserved > 2 && long.rowWidth < noGutter.rowWidth - 2, '启用滚动条后行内容必须给右侧留出间距。');
  await data.selectOption(ids.shortChoice);
  const shortFirst = previewChoice(list, ids.shortChoice, 'qa_local_short_first');
  await expect(shortFirst).toHaveText('走最近的路');
  const short = await listMetrics(list, shortFirst);
  assert.ok(short.scrollHeight <= short.clientHeight + 1, '短列表不应滚动。');
  assert.ok(Math.abs(long.reserved - short.reserved) < 1 && Math.abs(long.rowWidth - short.rowWidth) < 1, '长短列表应保留同样宽度的固定滚动条空间。');
  await data.selectOption(ids.choice);
  await expect(second).toHaveText(choiceOptions[1].text);
  await list.scrollIntoViewIfNeeded();
  await list.hover();
  await preview.mouse.wheel(0, 1600);
  await expect.poll(() => list.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  const lastOption = choiceOptions.at(-1)!;
  const last = previewChoice(list, ids.choice, lastOption.id);
  await expect(last).toBeInViewport();
  await expect(last).toHaveText(lastOption.text);
  const scrolled = await list.evaluate(element => element.scrollTop);
  evidence.scrolled = await screenshot(run, preview, '03-choice-scroll');
  await preview.mouse.wheel(0, -1600);
  await expect.poll(() => list.evaluate(element => element.scrollTop)).toBe(0);
  const secondButton = button(second, choiceOptions[1].text);
  await expect(secondButton).toHaveAttribute('data-repeat-component', action.id);
  await secondButton.click();
  const result = preview.getByLabel('选项预演结果', { exact: true });
  await expect(result).toHaveText('已选择：走同名路线；后续：路线 2');
  await expect(list.getByRole('listitem')).toHaveCount(0);
  evidence.selected = await screenshot(run, preview, '04-choice-duplicate-result');
  await button(preview, '重新显示本组选项').click();
  await expect(result).toHaveCount(0);
  await expect(first).toHaveText(choiceOptions[0].text);
  await expect(second).toHaveText(choiceOptions[1].text);
  evidence.choice = { componentId: action.id, first: `${ids.choice}:${choiceOptions[0].id}`, second: `${ids.choice}:${choiceOptions[1].id}`, target: `${choiceOptions[1].id}_target`, long, short, scrolled };
}

const inputMember = (project: Project, host: string) =>
  project.ui.customPages.find(page => page.id === ids.page)?.components.find(item => item.objectId === host && item.kind === 'preference');
const inputCases = [
  { host: ids.inputHost, source: ids.ratio, label: `${names.ratio} · 数值` },
  { host: ids.flagHost, source: ids.flag, label: `${names.flag} · 开关` },
  { host: ids.captionHost, source: ids.caption, label: `${names.caption} · 文字` },
] as const;

async function verifyInputBindings(harness: Harness, evidence: Record<string, unknown>) {
  const { editor: { main }, preview, run, fixture } = harness;
  await design(main, ids.page);
  const inputs: UiComponent[] = [];
  for (const item of inputCases) {
    await selectObject(main, item.host);
    const menu = await chooseComponent(main, item.host, 'preference:source');
    const source = menu.getByLabel('对象组件输入来源', { exact: true });
    const value = `parameter:${item.source}`;
    await expect(source.locator(`option[value="${value}"]`)).toHaveText(item.label);
    await source.selectOption(value);
    await button(menu, '添加输入组件').click();
    const configured = await draftWhere(preview, current => inputMember(current, item.host)?.parameterId === item.source, '预演收到具有指定变量来源的新组件。');
    const added = inputMember(configured, item.host);
    assert.ok(added);
    const card = await memberCard(main, item.host, added.id);
    await expect(card.getByLabel('玩家设置', { exact: true })).toHaveValue(value);
    inputs.push(added);
  }
  await previewFor(harness, names.page);
  const slider = previewItem(preview, inputs[0].id).getByRole('slider');
  const toggle = previewItem(preview, inputs[1].id).getByRole('checkbox');
  const text = previewItem(preview, inputs[2].id).locator('input[data-ui-text-input]');
  await expect(slider).toHaveAttribute('aria-valuenow', '0.375');
  await expect(toggle).not.toBeChecked();
  await expect(text).toHaveValue('初始说明');
  await slider.press('End');
  await expect(previewItem(preview, ids.percent)).toHaveText('100%');
  await expect(previewItem(preview, ids.decimal)).toHaveText('1.0000');
  await expect(previewItem(preview, ids.status)).toHaveText('等待确认');
  await toggle.check();
  await expect(previewItem(preview, ids.status)).toHaveText('确认完毕');
  await expect(previewItem(preview, ids.words)).toHaveText('初始说明');
  await text.fill('通过输入控件更新');
  await text.press('Enter');
  await expect(previewItem(preview, ids.words)).toHaveText('通过输入控件更新');
  for (const item of displayCases) await expect(canvas(main, item.id)).toHaveText(item.initial);
  assert.equal(await storageDigest(fixture.file), fixture.hash, '保存之前不能改写隔离工程。');
  evidence.preview = await screenshot(run, preview, '05-inputs-and-formatted-values');
  evidence.inputs = inputs.map(item => ({ id: item.id, objectId: item.objectId, parameterId: item.parameterId }));
}

async function verifyReopened(harness: Harness, saved: Project, hash: string, evidence: Record<string, unknown>) {
  const { editor: { main }, preview, run, fixture } = harness;
  assert.equal(await storageDigest(fixture.file), hash, '重开不得改写工程。');
  await expectWorkbenchSaved(main);
  const restored = await draft(preview);
  verifyDisplayData(restored);
  for (const item of displayCases) {
    await expect(canvas(main, item.id)).toHaveText(item.initial);
    await expect(previewItem(preview, item.id)).toHaveText(item.initial);
  }
  for (const { host, source } of inputCases) {
    const member = inputMember(saved, host);
    assert.ok(member && member.parameterId === source);
    assert.deepEqual(inputMember(restored, host), member);
    await selectObject(main, host);
    const card = await memberCard(main, host, member.id);
    await expect(card.getByLabel('玩家设置', { exact: true })).toHaveValue(`parameter:${source}`);
  }
  evidence.components = await screenshot(run, main, '06-inputs-reopened');
  const savedAction = rowButton(saved);
  assert.ok(savedAction);
  assert.deepEqual(rowButton(restored), savedAction);
  await design(main, 'choice');
  await selectObject(main, ids.row);
  const repeat = await repeatGroup(main);
  await expect(repeat.getByLabel('按数据重复的数据来源', { exact: true })).toHaveValue('choices');
  await expect(repeat.getByLabel('显示滚动条', { exact: true })).toBeChecked();
  await expect(button(previewChoice(repeatList(preview), ids.choice, choiceOptions[1].id), choiceOptions[1].text)).toHaveAttribute('data-repeat-component', savedAction.id);
  assert.equal(await storageDigest(fixture.file), hash);
  evidence.savedHash = hash;
}

async function main() {
  assert.equal(installedExecutable, undefined, '仅验收源码开发版。');
  const run = await createRun(), editors: GeneralizationEditor[] = [], checks: Check[] = [];
  const environment = Object.fromEntries(['VNS_CONTENT_ROOT', 'VNS_TEST_ROOT', 'TEMP', 'TMP', 'APPDATA', 'LOCALAPPDATA'].map(name => [name, process.env[name]]));
  let identity: BuildIdentity | undefined, finalIdentity: BuildIdentity | undefined, error: unknown;
  try {
    identity = await generalizationBuildIdentity(root, harnessFiles);
    const fixture = await createFixture(run);
    process.env.VNS_CONTENT_ROOT = fixture.content;
    delete process.env.VNS_TEST_ROOT;
    process.env.TEMP = process.env.TMP = fixture.temporary;
    process.env.APPDATA = fixture.roaming;
    process.env.LOCALAPPDATA = fixture.local;
    const start = async (role: string): Promise<Harness> => {
      const editor = await launchGeneralizationEditor(run, role, fixture.file, editors);
      await design(editor.main, ids.page);
      const harness = { run, fixture, checks, editor, preview: await openUiPreviewWindow(editor.app, editor.main) };
      await previewFor(harness, names.page);
      return harness;
    };
    const author = await start('author');
    await check(author, 'display', '文字右键关联、格式化与独立预演即时更新', evidence => verifyDisplay(author, evidence));
    await check(author, 'repeat', '重复选项行、同名选项独立身份、滚动与固定空间', evidence => verifyRepeat(author, evidence));
    await check(author, 'input-bindings', '独立预演中的滑条、开关和文字输入分别驱动显示绑定', evidence => verifyInputBindings(author, evidence));
    let saved: Project | undefined, savedHash: string | undefined;
    await check(author, 'save', '保存界面并正常关闭第一个隔离实例', async evidence => {
      saved = await saveUi(author);
      assert.equal(saved.schemaVersion, pageAndBindingFormat(saved));
      verifyDisplayData(saved);
      assert.deepEqual(component(saved, ids.row)?.repeat, { source: 'choices', scrollbar: true });
      assert.equal(rowButton(saved)?.recordAction, 'activate');
      savedHash = await storageDigest(fixture.file);
      assert.notEqual(savedHash, fixture.hash);
      await closePreview(author.preview);
      await closeGeneralizationEditorNormally(author.editor);
      evidence.hash = savedHash;
      evidence.exitCode = author.editor.record.exitCode;
    });
    assert.ok(saved && savedHash);
    const reopened = await start('reopened');
    await check(reopened, 'reopen', '新配置重开，绑定、组件和选项行保留且预演值不写回', evidence => verifyReopened(reopened, saved!, savedHash!, evidence));
    await check(reopened, 'normal-close', '通过真实主窗口关闭，两个进程都以 0 退出', async evidence => {
      await closePreview(reopened.preview);
      await closeGeneralizationEditorNormally(reopened.editor);
      assert.ok(editors.length === 2 && editors.every(editor => editor.record.normalClose && editor.record.exitCode === 0));
      for (const editor of editors) assert.deepEqual(editor.errors, [], '编辑器和预演窗口不能有未处理异常。');
      evidence.processes = editors.map(editor => editor.record);
    });
  } catch (caught) { error = caught; }
  finally {
    for (const editor of editors) {
      if (editor.process.exitCode === null && editor.process.signalCode === null) {
        await stopGeneralizationEditor(editor).catch(caught => { error ??= caught; });
      }
      try {
        const log = containedStoragePath(run.output, path.join(run.output, editor.role + '-electron.log'));
        await fs.writeFile(log, editor.logs.join(''), 'utf8');
        await writeJson(run, editor.role + '-page-errors.json', editor.errors);
      } catch (caught) { error ??= caught; }
    }
    try {
      finalIdentity = await generalizationBuildIdentity(root, harnessFiles);
      assert.deepEqual(finalIdentity, identity, '验收期间源码、脚本和构建必须一致。');
    } catch (caught) { error ??= caught; }
    for (const [name, value] of Object.entries(environment)) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
    const cleanup = await cleanupScratch(run, editors);
    if (cleanup.errors.length) error ??= new Error('清理未完成，保留隔离目录并不重试：' + cleanup.errors.join('\n'));
    const report = { passed: !error, error: error ? failure(error) : undefined, scope: 'Electron 源码开发版的显示绑定和交互列表联合验收。组件装卸和缺素材见 scripts/verify-ui-component-registry-editor.ts。', checks };
    await writeJson(run, 'report.json', report);
    await writeJson(run, 'final-audit.json', { ...report, buildBefore: identity, buildAfter: finalIdentity, processes: editors.map(editor => editor.record), cleanup });
    console.log(JSON.stringify({ output: run.output, passed: !error, checks: checks.map(({ id, status }) => ({ id, status })), cleanup }, null, 2));
  }
  if (error) throw error;
}

main().catch(error => { console.error(failure(error)); process.exitCode = 1; });
