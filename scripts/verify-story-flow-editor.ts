import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { projectSchema, type PassageNode, type Project, type StoryLine } from '../src/core/model';
import { defaultStoryPassageCardSize, minStoryPassageCardSize } from '../src/core/story-passage-card';
import { storyChapterNodeId } from '../src/core/story-graph';
import { storySceneNodeId } from '../src/core/story-groups';
import { saveProject } from '../src/desktop/project-store';
import { compileProject } from '../src/runtime/compiler';
import { storyFlowEditorFixture, storyFlowVoicePath, storyFlowVoiceWav } from '../tests/fixtures/story-flow-editor';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { cleanVerificationDirectories, type VerificationCleanup } from './lib/verification-cleanup';

if (process.env.VNS_INSTALLED_EXE) throw new Error('仅在统一构建后的开发版验收。');

const root = path.resolve('.');
const runId = `${new Date().toISOString().replaceAll(':', '-')}-${randomUUID().slice(0, 8)}`;
const output = path.join(root, 'artifacts/story-passage-cards-2026-11-27/editor', `run-${runId}`);
const projectDirectory = path.join(output, 'fixture');
const projectFile = path.join(projectDirectory, 'project.vns.json');
const profile = path.join(output, 'profile');
const fixture = storyFlowEditorFixture();
const openingId = 'arrival_open';
const voicedId = 'arrival_voiced';
const repeatedId = 'arrival_repeat';
const narrationId = 'arrival_narration';
const lastLineId = 'arrival_extra';
const duplicateWords = '灯还亮着。';
const flowWords = '灯还亮着，我们走近些。';
const moduleWords = '灯还亮着，我们走近些。请沿栏杆走。';
const textWords = '灯还亮着，我们走近些。请沿右侧栏杆走。';
const persistedSize = { width: defaultStoryPassageCardSize.width + 64, height: defaultStoryPassageCardSize.height + 68 };

type Point = { x: number; y: number };
type ProcessRecord = { pid?: number; exited: boolean; normal: boolean; exitCode?: number | null; signal?: NodeJS.Signals | null };
const report = {
  status: 'running' as 'running' | 'passed' | 'failed',
  runId,
  phase: '建立隔离夹具',
  checks: [] as { name: string; durationMs: number }[],
  screenshots: [] as string[],
  processes: [] as ProcessRecord[],
  pageErrors: [] as string[],
  evidence: {} as Record<string, unknown>,
  errors: [] as string[],
  cleanup: undefined as VerificationCleanup | undefined,
};
let app: ElectronApplication | undefined;
let page: Page;
let failure: unknown;
let baseline: Project;

const flow = () => page.getByRole('region', { name: '剧本流程编辑', exact: true });
const canvas = () => flow().getByRole('region', { name: '流程图', exact: true });
const mode = (name: string) => page.getByRole('group', { name: '剧本编辑模式' }).getByRole('button', { name, exact: true });
const button = (name: string) => canvas().getByRole('button', { name, exact: true });
const directory = () => page.getByRole('complementary', { name: '剧情目录', exact: true });
const chapterLink = (name: string) => directory().getByRole('button', { name, exact: true });
const sceneLink = (name: string) => directory().locator('.scene-row').getByRole('button', { name: new RegExp(`^${name}`) });
const passageLink = (name: string) => directory().locator('.tree-node').filter({ hasText: name });
const frame = (name: string) => canvas().getByRole('region', { name: `小章节分区：${name}`, exact: true });
const node = (id: string) => canvas().locator(`.react-flow__node[data-id="${id}"]`);
const opening = () => node(openingId);
const cardInput = () => opening().getByRole('textbox', { name: '段落台词', exact: true });
const cardEditButton = () => opening().getByRole('button', { exact: true, name: '编辑段落台词' });
const cardResize = () => opening().getByRole('button', { exact: true, name: '调整段落卡大小' });
const cardSize = () => opening().locator('.graph-node').evaluate((element: HTMLElement) => ({ width: element.offsetWidth, height: element.offsetHeight }));
const preview = () => flow().locator('.story-preview-content');
const voice = () => preview().getByLabel('试听配音：练习配音', { exact: true });
const edge = (id: string) => canvas().locator(`.react-flow__edge[data-id="${id}"]`);
const inspector = () => flow().getByRole('complementary', { name: '连线过渡属性', exact: true });
const targetField = () => inspector().getByLabel('跳转目标', { exact: true });
const transitionField = () => inspector().getByLabel('过渡方式', { exact: true });
const dirty = () => page.locator('.dirty-dot');
const read = async () => projectSchema.parse(JSON.parse(await fs.readFile(projectFile, 'utf8')));
const writeReport = () => fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));

function storyNode(project: Project, id: string) {
  const result = project.nodes.find(item => item.id === id);
  assert.ok(result, `未保存剧情节点：${id}`);
  return result;
}

function openingPassage(project: Project): PassageNode {
  const result = storyNode(project, openingId);
  assert.ok(result.kind === 'passage');
  return result;
}

function line(project: Project, id: string): StoryLine {
  const result = openingPassage(project).lines.find(item => item.id === id);
  assert.ok(result, `未保存台词标识：${id}`);
  return result;
}

function choice(project: Project) {
  const result = storyNode(project, 'choose_route');
  assert.ok(result.kind === 'choice');
  return result;
}

function assertLinePreservation(project: Project, words: string) {
  assert.deepEqual(openingPassage(project).lines.map(item => item.id), openingPassage(baseline).lines.map(item => item.id));
  assert.deepEqual(line(project, voicedId), { ...line(baseline, voicedId), text: words });
  assert.deepEqual(line(project, repeatedId), line(baseline, repeatedId));
  for (const id of ['light_cue', 'pier_tide']) {
    assert.deepEqual({ ...storyNode(project, id), x: undefined, y: undefined }, { ...storyNode(baseline, id), x: undefined, y: undefined });
  }
  assert.deepEqual(project.characters, baseline.characters);
  assert.deepEqual(project.variables, baseline.variables);
  assert.deepEqual(project.assets, baseline.assets);
}

async function check(name: string, work: () => Promise<void>) {
  report.phase = name;
  console.log(`开始：${name}`);
  await writeReport();
  const start = Date.now();
  await work();
  const durationMs = Date.now() - start;
  report.checks.push({ name, durationMs });
  await writeReport();
  console.log(`通过：${name}（${durationMs} ms）`);
}

async function launch() {
  app = await launchDesktopFixture({ root, profile, projectFile });
  report.processes.push({ pid: app.process().pid, exited: false, normal: false });
  page = await app.firstWindow({ timeout: 45000 });
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => report.pageErrors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (window.isMaximized()) window.unmaximize();
    window.setContentSize(1600, 1000);
    window.webContents.setBackgroundThrottling(false);
    window.focus();
  });
  await expect(page.locator('.project-title strong')).toHaveText(fixture.name, { timeout: 45000 });
  assert.equal(path.resolve(fileURLToPath(page.url())), path.join(root, 'dist/index.html'));
  report.evidence.renderer = page.url();
}

async function close() {
  if (!app) return;
  const owned = app;
  const child = owned.process();
  const record = report.processes.at(-1)!;
  const exited = () => child.exitCode !== null || child.signalCode !== null;
  try {
    if (!exited()) {
      await owned.evaluate(({ BrowserWindow }) => { for (const window of BrowserWindow.getAllWindows()) window.close(); }).catch(() => undefined);
      await expect.poll(exited, { timeout: 12000 }).toBe(true);
    }
    record.normal = child.exitCode === 0 && child.signalCode === null;
    assert.ok(record.normal, '验收 Electron 未能正常退出。');
  } catch (error) {
    if (!exited()) await owned.close().catch(fallback => report.errors.push(`关闭独立验收窗：${String(fallback)}`));
    throw error;
  } finally {
    record.exited = exited();
    record.exitCode = child.exitCode;
    record.signal = child.signalCode;
    if (record.exited) app = undefined;
  }
}

async function screenshot(name: string) {
  const data = await app!.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
  assert.ok(data.length > 0, '截图为空。');
  const file = `${name}.png`;
  await fs.writeFile(path.join(output, file), Buffer.from(data, 'base64'));
  report.screenshots.push(file);
}

async function save() {
  await page.getByRole('button', { name: '保存工程', exact: true }).click();
  await expect(dirty()).toHaveCount(0);
  return read();
}

async function scope(value: string) {
  await expect(canvas()).toHaveAttribute('data-flow-scope', value);
}

async function settleViewport() {
  await canvas().evaluate(async container => {
    let previous = '', steady = 0;
    for (let frame = 0; frame < 90 && steady < 8; frame++) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      const current = container.querySelector('.react-flow__viewport')?.getAttribute('style') ?? '';
      steady = current && current === previous ? steady + 1 : 0;
      previous = current;
    }
    if (steady < 8) throw new Error('画布视口未稳定。');
  });
}

async function viewport() {
  return canvas().locator('.react-flow__viewport').evaluate(element => {
    const matrix = new DOMMatrix(getComputedStyle(element).transform);
    return [matrix.a, matrix.e, matrix.f];
  });
}

async function nodePosition(id: string): Promise<Point> {
  return node(id).evaluate(element => {
    const matrix = new DOMMatrix(getComputedStyle(element).transform);
    return { x: matrix.e, y: matrix.f };
  });
}

function expectPosition(actual: Point, expected: Point) {
  expect(actual.x).toBeCloseTo(expected.x, 0);
  expect(actual.y).toBeCloseTo(expected.y, 0);
}

async function fit() {
  await button('适应全图').click();
  await settleViewport();
}

async function locateOpening() {
  await chapterLink('潮岸').click();
  await scope('chapter:coast');
  await passageLink('潮边问候').click();
  await expect(opening()).toHaveClass(/selected/);
  await settleViewport();
}

async function selectRow(id: string) {
  const row = openingPassage(baseline).lines.findIndex(line => line.id === id);
  assert.ok(row >= 0);
  const text = await cardInput().inputValue();
  const start = text.split('\n').slice(0, row).reduce((offset, item) => offset + item.length + 1, 0);
  await cardInput().evaluate((input: HTMLTextAreaElement, offset) => { input.focus(); input.setSelectionRange(offset, offset); }, start);
  await cardInput().press('ArrowRight');
  await expect(cardInput()).toHaveAttribute('data-active-line-id', id);
  await expect(preview()).toHaveAttribute('data-preview-key', `${openingId}/${id}`);
}

async function enterCard() {
  if (await cardEditButton().count()) await cardEditButton().click();
  else await cardInput().focus();
  await expect(cardInput()).toBeFocused();
}

async function resizeCard(deltaWidth: number, deltaHeight: number) {
  const zoom = (await viewport())[0];
  const grip = await cardResize().boundingBox();
  assert.ok(grip, '段落卡没有尺寸手柄。');
  const start = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
  await drag(start, { x: start.x + deltaWidth * zoom, y: start.y + deltaHeight * zoom });
}

async function selectWords(input: Locator, words: string, occurrence = 0) {
  const text = await input.inputValue();
  let start = -1;
  for (let index = 0; index <= occurrence; index++) {
    start = text.indexOf(words, start + 1);
    assert.ok(start >= 0, `找不到第 ${occurrence + 1} 次出现的「${words}」。`);
  }
  await input.focus();
  await input.evaluate((element: HTMLTextAreaElement, range) => element.setSelectionRange(range.start, range.end), { start, end: start + words.length });
  return { text, start, end: start + words.length };
}

async function replaceWords(input: Locator, words: string, replacement: string, occurrence = 0) {
  const { text, start, end } = await selectWords(input, words, occurrence);
  await page.keyboard.insertText(replacement);
  await expect(input).toHaveValue(text.slice(0, start) + replacement + text.slice(end));
}

async function selectWire(wire: Locator) {
  const curve = wire.locator('.react-flow__edge-path');
  await expect(curve).toBeAttached();
  const point = await curve.evaluate(element => {
    const path = element as SVGPathElement;
    const transform = path.getScreenCTM();
    const owner = path.closest('.react-flow__edge');
    if (!transform || !owner) return null;
    for (const fraction of [.5, .42, .58, .34, .66, .25, .75, .2, .8]) {
      const point = path.getPointAtLength(path.getTotalLength() * fraction);
      const hit = new DOMPoint(point.x, point.y).matrixTransform(transform);
      if (document.elementFromPoint(hit.x, hit.y)?.closest('.react-flow__edge') === owner) return { x: hit.x, y: hit.y };
    }
    return null;
  });
  assert.ok(point, `未找到实际可点击的连线中心：${await wire.getAttribute('data-id')}`);
  await page.mouse.click(point.x, point.y);
  await expect(wire).toHaveClass(/selected/);
  return point;
}

async function expectConnection(source: string, port: string, target: string) {
  await expect(inspector()).toHaveAttribute('data-flow-transition-source', source);
  await expect(inspector()).toHaveAttribute('data-flow-transition-port', port);
  await expect(targetField()).toHaveValue(target);
}

async function drag(start: Point, end: Point) {
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 14 });
  await page.mouse.up();
}

await fs.mkdir(output, { recursive: true });
try {
  const audioFile = path.join(projectDirectory, storyFlowVoicePath);
  await fs.mkdir(path.dirname(audioFile), { recursive: true });
  await fs.writeFile(audioFile, storyFlowVoiceWav());
  await saveProject(projectFile, fixture);
  baseline = await read();
  await fs.copyFile(projectFile, path.join(output, 'initial-project.json'));

  await check('从剧本的流程编辑按钮进入两章总览', async () => {
    await launch();
    await page.locator('.view-tabs').getByRole('button', { name: '剧本', exact: true }).click();
    await mode('流程编辑').click();
    await expect(mode('流程编辑')).toHaveAttribute('aria-pressed', 'true');
    await scope('content');
    await fit();
    await expect(node(storyChapterNodeId('coast')).locator('.graph-node-title')).toContainText('潮岸');
    await expect(node(storyChapterNodeId('harbor')).locator('.graph-node-title')).toContainText('归港');
    await expect(canvas().locator('.react-flow__node-story')).toHaveCount(0);
    await expect(dirty()).toHaveCount(0);
    await screenshot('01-chapter-overview');
  });

  await check('双击进入章节，看见小章节分区、段落、分支和静默演出', async () => {
    await node(storyChapterNodeId('coast')).locator('.graph-node-title strong').dblclick();
    await scope('chapter:coast');
    await fit();
    await expect(frame('抵达海岸')).toBeVisible();
    await expect(frame('灯塔小径')).toBeVisible();
    await expect(opening()).toContainText('潮边问候');
    await expect(node('choose_route')).toContainText('海岸岔路');
    await expect(node('light_cue')).toContainText('独立演出');
    await expect(node('light_cue').getByRole('textbox')).toHaveCount(0);
    await expect(node('pier_story')).toHaveCount(0);
    await expect(dirty()).toHaveCount(0);
    await screenshot('02-chapter-canvas');
  });

  await check('卡片直接显示完整正文；同词台词按各自行标识预览和配音', async () => {
    await locateOpening();
    await expect(cardEditButton()).toBeVisible();
    const rows = (await cardInput().inputValue()).split('\n');
    assert.equal(rows.length, 4);
    assert.equal(rows[0], `旁白：${line(baseline, narrationId).text}`);
    assert.equal(rows[1], `守灯人：${duplicateWords}`);
    assert.equal(rows[3], `旁白：${line(baseline, lastLineId).text}`);
    await selectRow(narrationId);
    await expect(preview().locator('.ui-dialogue-preview')).toContainText(line(baseline, narrationId).text);
    await selectRow(voicedId);
    await expect(preview().locator('.ui-dialogue-preview')).toContainText('守灯人');
    await expect(preview().locator('.ui-dialogue-preview')).toContainText(duplicateWords);
    await expect.poll(() => voice().evaluate((element: HTMLAudioElement) => element.duration)).toBeCloseTo(.25, 2);
    await screenshot('03-voiced-line-preview');
    await selectRow(repeatedId);
    await expect(preview().locator('.ui-dialogue-preview')).toContainText(duplicateWords);
    await expect(voice()).toHaveCount(0);
  });

  await check('未进入编辑也能滚动全文，单击精确落点且不会平移缩放或误拖', async () => {
    await cardInput().press('Escape');
    await locateOpening();
    const precedingSize = await cardSize(), originalPosition = await nodePosition(openingId);
    assert.deepEqual(precedingSize, defaultStoryPassageCardSize);
    await resizeCard(0, -140);
    await expect.poll(cardSize).toEqual({ width: precedingSize.width, height: minStoryPassageCardSize.height });
    expectPosition(await nodePosition(openingId), originalPosition);
    await cardInput().hover();
    const before = await viewport();
    const scrollTop = () => cardInput().evaluate((input: HTMLTextAreaElement) => input.scrollTop);
    await page.mouse.wheel(0, 240);
    await expect.poll(scrollTop).toBeGreaterThan(12);
    await expect(cardEditButton()).toBeVisible();
    expect(await viewport()).toEqual(before);
    await page.mouse.wheel(0, -240);
    await expect.poll(scrollTop).toBe(0);
    expect(await viewport()).toEqual(before);
    const click = await cardInput().evaluate((input: HTMLTextAreaElement) => {
      const bounds = input.getBoundingClientRect(), style = getComputedStyle(input);
      const context = document.createElement('canvas').getContext('2d')!;
      context.font = `${style.fontSize} ${style.fontFamily}`;
      const zoom = bounds.width / input.offsetWidth;
      const prefix = '旁白：潮水';
      return { offset: prefix.length,
        x: bounds.left + (parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft) + context.measureText(prefix).width + 1) * zoom,
        y: bounds.top + (parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop) + .5 * parseFloat(style.lineHeight)) * zoom };
    });
    await page.mouse.click(click.x, click.y);
    await expect(cardInput()).toBeFocused();
    await expect(cardInput()).toHaveAttribute('data-active-line-id', narrationId);
    const selection = await cardInput().evaluate((input: HTMLTextAreaElement) => [input.selectionStart, input.selectionEnd]);
    assert.deepEqual(selection, [click.offset, click.offset]);
    await page.keyboard.insertText('悄悄');
    await expect(cardInput()).toHaveValue(/旁白：潮水悄悄漫过石阶。/);
    await expect(preview().locator('.ui-dialogue-preview')).toContainText('潮水悄悄漫过石阶。');
    await cardInput().press('Control+z');
    await expect(cardInput()).not.toHaveValue(/潮水悄悄漫过石阶。/);
    await cardInput().press('Escape');
    await expect(cardEditButton()).toBeFocused();
    await cardResize().dblclick();
    await expect.poll(cardSize).toEqual(precedingSize);
    await expect(dirty()).toHaveCount(0);
    assert.deepEqual(await read(), baseline);
  });

  await check('在同一个段落输入框连续改词，保留配音、动作、角色和状态引用', async () => {
    await enterCard();
    assert.equal((await cardInput().inputValue()).split('\n').length, 4);
    await replaceWords(cardInput(), duplicateWords, flowWords);
    await expect(cardInput()).toBeFocused();
    await replaceWords(cardInput(), line(baseline, lastLineId).text, '远处再次传来船铃。');
    await expect(cardInput()).toBeFocused();
    await screenshot('04-inline-multiline-editor');
    await cardInput().press('Escape');
    await expect(cardEditButton()).toBeFocused();
    const edited = await save();
    assertLinePreservation(edited, flowWords);
    assert.equal(line(edited, lastLineId).text, '远处再次传来船铃。');
    assert.deepEqual(choice(edited), choice(baseline));
  });

  await check('文本框内的撤销、重做是工程历史，重开编辑后保持正文与配音', async () => {
    await enterCard();
    const before = await cardInput().inputValue();
    await replaceWords(cardInput(), flowWords, '需要撤销的试改。');
    const after = await cardInput().inputValue();
    await cardInput().press('Control+z');
    await expect(cardInput()).toHaveValue(before);
    await cardInput().press('Control+y');
    await expect(cardInput()).toHaveValue(after);
    await cardInput().press('Control+z');
    await expect(cardInput()).toHaveValue(before);
    await cardInput().press('Escape');
    assertLinePreservation(await save(), flowWords);
  });

  await check('Chromium 中文合成候选不修改工程，合成结束只写入目标行', async () => {
    await enterCard();
    const original = line(baseline, narrationId).text;
    const { text, start, end } = await selectWords(cardInput(), original);
    const prefix = text.slice(0, start), suffix = text.slice(end);
    const firstCandidate = '潮声', secondCandidate = '潮声又近了', committed = '潮声又近了。';
    const cdp = await page.context().newCDPSession(page);
    const savedBefore = await fs.readFile(projectFile);
    try {
      await cdp.send('Input.imeSetComposition', { text: firstCandidate, selectionStart: firstCandidate.length, selectionEnd: firstCandidate.length });
      await expect(cardInput()).toHaveValue(prefix + firstCandidate + suffix);
      await expect(dirty()).toHaveCount(0);
      await cdp.send('Input.imeSetComposition', { text: secondCandidate, selectionStart: secondCandidate.length, selectionEnd: secondCandidate.length });
      await expect(cardInput()).toHaveValue(prefix + secondCandidate + suffix);
      await expect(dirty()).toHaveCount(0);
      assert.deepEqual(await fs.readFile(projectFile), savedBefore);
      await cdp.send('Input.insertText', { text: committed });
      await expect(cardInput()).toHaveValue(prefix + committed + suffix);
      await expect(dirty()).toHaveCount(1);
    } finally {
      await cdp.detach();
    }
    await cardInput().press('Escape');
    const edited = await save();
    assert.equal(line(edited, narrationId).text, committed);
    assertLinePreservation(edited, flowWords);
  });

  await check('目录定位章、小章节和段落；折叠分区和目录可各自展开', async () => {
    await chapterLink('归港').click();
    await scope('chapter:harbor');
    await fit();
    await expect(frame('石码头')).toBeVisible();
    await expect(frame('夜航渡口')).toBeVisible();
    await directory().getByRole('button', { name: '收起目录章节：归港', exact: true }).click();
    await expect(sceneLink('夜航渡口')).toHaveCount(0);
    await directory().getByRole('button', { name: '展开目录章节：归港', exact: true }).click();
    await expect(sceneLink('夜航渡口')).toBeVisible();
    await frame('夜航渡口').getByRole('button', { name: '收起小章节：夜航渡口', exact: true }).click();
    await expect(frame('夜航渡口')).toHaveCount(0);
    await fit();
    await expect(node(storySceneNodeId('ferry')).locator('.graph-node-title')).toContainText('夜航渡口');
    await expect(node('ferry_story')).toHaveCount(0);
    await sceneLink('夜航渡口').click();
    await scope('chapter:harbor');
    await expect(frame('夜航渡口')).toBeVisible();
    await passageLink('登上夜船').click();
    await expect(node('ferry_story')).toHaveClass(/selected/);
    await expect(passageLink('登上夜船')).toHaveClass(/active/);
    await expect(preview()).toHaveAttribute('data-preview-key', 'ferry_story/ferry_words');
    await directory().getByRole('button', { name: '收起剧情目录', exact: true }).click();
    await page.getByRole('button', { name: '展开剧情目录', exact: true }).click();
    await expect(chapterLink('归港')).toBeVisible();
    await expect(dirty()).toHaveCount(0);
  });

  await check('流程、模块、文本三种编辑方式同步台词和当前行', async () => {
    await locateOpening();
    await selectRow(voicedId);
    await mode('模块编辑').click();
    const moduleLine = page.locator(`#line-${voicedId}`);
    const input = moduleLine.locator('textarea.dialogue-input');
    await expect(moduleLine).toHaveClass(/selected/);
    await expect(input).toHaveValue(flowWords);
    await replaceWords(input, flowWords, moduleWords);
    await mode('流程编辑').click();
    await scope('chapter:coast');
    await expect(cardInput()).toHaveValue(new RegExp(moduleWords));
    await expect(cardInput()).toHaveAttribute('data-active-line-id', voicedId);
    await mode('文本编辑').click();
    const source = page.getByRole('textbox', { name: '中文文本剧本', exact: true });
    await expect(source).toBeVisible();
    await replaceWords(source, moduleWords, textWords);
    await page.getByRole('button', { name: '应用到项目', exact: true }).click();
    const textSaved = await save();
    assertLinePreservation(textSaved, textWords);
    assert.ok(textSaved.scriptText?.content.includes(textWords));
    await mode('流程编辑').click();
    await scope('chapter:coast');
    await expect(cardInput()).toHaveValue(new RegExp(textWords));
    await expect(preview()).toHaveAttribute('data-preview-key', `${openingId}/${voicedId}`);
    await expect(cardInput()).toHaveValue(new RegExp(duplicateWords));
  });

  await check('已有文本稿时，从段落卡改词仍同步保存正文', async () => {
    await enterCard();
    await replaceWords(cardInput(), '远处再次传来船铃。', '远处有人敲响了船铃。');
    await cardInput().press('Escape');
    const saved = await save();
    assert.equal(line(saved, lastLineId).text, '远处有人敲响了船铃。');
    assert.ok(saved.scriptText?.content.includes('远处有人敲响了船铃。'));
    assertLinePreservation(saved, textWords);
    assert.deepEqual(choice(saved), choice(baseline));
  });

  await check('在画布点击两条分支连线，属性绑定各自真实出口', async () => {
    await fit();
    const lightPoint = await selectWire(edge('choose_route:take_light'));
    await expectConnection('choose_route', 'take_light', 'light_story');
    await expect(transitionField()).toHaveValue('dissolve');
    const pierPoint = await selectWire(edge('choose_route:take_pier'));
    await expectConnection('choose_route', 'take_pier', 'pier_story');
    await expect(transitionField()).toHaveValue('none');
    await expect(inspector()).toContainText('去码头');
    report.evidence.branchPointerHits = { lightPoint, pierPoint };
    await expect(dirty()).toHaveCount(0);
  });

  await check('总览合并线路可选择具体路线并单独改接和调整过渡', async () => {
    await button('返回上一级').click();
    await scope('content');
    await fit();
    const bundle = canvas().locator('.react-flow__edge[data-id^="story:bundle:"]');
    await expect(bundle).toHaveCount(1);
    await selectWire(bundle);
    const routes = flow().getByLabel('选择章节间的具体路线', { exact: true });
    await expect(routes.locator('option')).toHaveCount(3);
    await routes.selectOption('light_cue:next');
    await expectConnection('light_cue', 'next', 'pier_story');
    await routes.selectOption('choose_route:take_pier');
    await expectConnection('choose_route', 'take_pier', 'pier_story');
    const before = await read();
    await targetField().selectOption('ferry_story');
    await expectConnection('choose_route', 'take_pier', 'ferry_story');
    await expect(transitionField()).toHaveValue('none');
    await transitionField().selectOption('dissolve');
    const seconds = inspector().getByLabel('总时长（秒）', { exact: true });
    await seconds.fill('0.45');
    await seconds.press('Tab');
    const saved = await save();
    assert.deepEqual(choice(saved).choices.map(option => [option.id, option.target]), [['take_light', 'light_story'], ['take_pier', 'ferry_story']]);
    assert.deepEqual(choice(saved).transitions, { take_light: { mode: 'dissolve', duration: .3 }, take_pier: { mode: 'dissolve', duration: .45 } });
    assert.deepEqual(storyNode(saved, 'light_cue'), storyNode(before, 'light_cue'));
    assert.deepEqual(storyNode(saved, 'pier_tide'), storyNode(before, 'pier_tide'));
    await screenshot('05-cross-chapter-connection');
    await inspector().getByRole('button', { name: /登上夜船/ }).click();
    await scope('chapter:harbor');
    await expect(node('ferry_story')).toHaveClass(/selected/);
  });

  await check('真实拖动段落只修改位置，剧情脚本和连线语义不变', async () => {
    await locateOpening();
    const before = await read();
    const rect = await opening().locator('.graph-node-title strong').boundingBox();
    assert.ok(rect, '段落标题不可拖动。');
    const start = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    await drag(start, { x: start.x + 66, y: start.y + 42 });
    await expect(dirty()).toHaveCount(1);
    const after = await save();
    const initialPosition = openingPassage(before);
    const moved = openingPassage(after);
    assert.notDeepEqual({ x: moved.x, y: moved.y }, { x: initialPosition.x, y: initialPosition.y });
    assert.deepEqual(after.nodes.map(item => item.id === openingId ? { ...item, x: initialPosition.x, y: initialPosition.y } : item), before.nodes);
    assert.equal(after.entryId, before.entryId);
    const storyBefore = compileProject(before).files['game/story.rpy'];
    const storyAfter = compileProject(after).files['game/story.rpy'];
    assert.ok(storyBefore, '未生成运行时剧情脚本。');
    assert.equal(storyAfter, storyBefore);
    report.evidence.movedPassage = { from: { x: initialPosition.x, y: initialPosition.y }, to: { x: moved.x, y: moved.y }, compiledStoryUnchanged: true };
    await fs.writeFile(path.join(output, 'generated-story.rpy'), storyAfter);
    await screenshot('06-moved-passage');
  });

  await check('整理章节后两个小章节分区不重叠，原节点和运行连接保留', async () => {
    await locateOpening();
    const before = await read();
    await button('整理当前布局').click();
    await expect(button('整理当前布局')).toBeEnabled({ timeout: 30000 });
    await expect(dirty()).toHaveCount(1);
    await fit();
    const arrival = await frame('抵达海岸').boundingBox();
    const lighthouse = await frame('灯塔小径').boundingBox();
    assert.ok(arrival && lighthouse && arrival.width && arrival.height && lighthouse.width && lighthouse.height);
    const overlapWidth = Math.min(arrival.x + arrival.width, lighthouse.x + lighthouse.width) - Math.max(arrival.x, lighthouse.x);
    const overlapHeight = Math.min(arrival.y + arrival.height, lighthouse.y + lighthouse.height) - Math.max(arrival.y, lighthouse.y);
    assert.ok(overlapWidth <= .5 || overlapHeight <= .5, '整理后两个小章节分区仍重叠。');
    await expect(opening()).toBeVisible();
    await expect(node('light_story')).toBeVisible();
    const after = await save();
    const content = (project: Project) => project.nodes.map(item => ({ ...item, x: undefined, y: undefined }));
    assert.deepEqual(content(after), content(before));
    assert.equal(after.entryId, before.entryId);
    report.evidence.arrangedFrames = { arrival, lighthouse };
    await screenshot('07-arranged-chapter');
  });

  await check('收起后可选中及拖动小章节卡，重新展开保留新位置', async () => {
    const id = storySceneNodeId('lighthouse');
    const before = await read();
    const expandedPosition = await nodePosition(id);
    await frame('灯塔小径').getByRole('button', { name: '收起小章节：灯塔小径', exact: true }).click();
    const card = node(id).locator('.story-container-node.scene');
    await expect(card).toBeVisible();
    await expect(node('light_story')).toHaveCount(0);
    const collapsedPosition = await nodePosition(id);
    expectPosition(collapsedPosition, expandedPosition);
    await fit();
    const title = card.locator('.graph-node-title strong');
    await title.click();
    await expect(node(id)).toHaveClass(/selected/);
    const rect = await title.boundingBox();
    assert.ok(rect, '收起的小章节卡片没有可拖动标题。');
    const start = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    await drag(start, { x: start.x + 46, y: start.y + 28 });
    await expect(dirty()).toHaveCount(1);
    const movedPosition = await nodePosition(id);
    assert.ok(Math.hypot(movedPosition.x - collapsedPosition.x, movedPosition.y - collapsedPosition.y) > 15);
    await screenshot('08-moved-collapsed-scene');
    await title.dblclick();
    await scope('chapter:coast');
    await expect(frame('灯塔小径')).toBeVisible();
    await fit();
    await expect(node('light_story')).toBeVisible();
    const reopenedPosition = await nodePosition(id);
    expectPosition(reopenedPosition, movedPosition);
    const after = await save();
    assert.deepEqual(after.nodes, before.nodes);
    assert.equal(after.entryId, before.entryId);
    report.evidence.sceneFrameMovement = { expandedPosition, collapsedPosition, movedPosition, reopenedPosition };
    const childBefore = await nodePosition('light_story');
    const header = await frame('灯塔小径').locator('header strong').boundingBox();
    assert.ok(header, '展开的小章节没有可拖动标题。');
    const headerStart = { x: header.x + header.width / 2, y: header.y + header.height / 2 };
    await drag(headerStart, { x: headerStart.x + 34, y: headerStart.y + 26 });
    await expect(dirty()).toHaveCount(1);
    const frameAfter = await nodePosition(id), childAfter = await nodePosition('light_story');
    const movement = { x: frameAfter.x - reopenedPosition.x, y: frameAfter.y - reopenedPosition.y };
    assert.ok(Math.hypot(movement.x, movement.y) > 15, '展开的小章节没有响应拖动。');
    expectPosition(childAfter, { x: childBefore.x + movement.x, y: childBefore.y + movement.y });
    assert.deepEqual((await save()).nodes, after.nodes);
    report.evidence.expandedSceneMovement = { from: reopenedPosition, to: frameAfter, childBefore, childAfter };
  });

  await check('离开流程后在模块切换章节，返回时定位新的段落与预览', async () => {
    await locateOpening();
    await mode('模块编辑').click();
    await sceneLink('夜航渡口').click();
    await mode('流程编辑').click();
    await scope('chapter:harbor');
    await expect(node('ferry_story')).toHaveClass(/selected/);
    await expect(preview()).toHaveAttribute('data-preview-key', 'ferry_story/ferry_words');
  });

  await check('在两个缩放级别拖动尺寸，保留段落位置、连线和工程正文', async () => {
    await locateOpening();
    const before = await save(), position = await nodePosition(openingId);
    const startSize = await cardSize(), firstZoom = (await viewport())[0];
    const checkSize = async (width: number, height: number) => {
      await expect.poll(async () => {
        const actual = await cardSize();
        return Math.abs(actual.width - width) <= 2 && Math.abs(actual.height - height) <= 2;
      }).toBe(true);
    };
    await resizeCard(40, 36);
    await checkSize(startSize.width + 40, startSize.height + 36);
    await canvas().locator('.react-flow__controls-zoomout').click();
    await settleViewport();
    const secondZoom = (await viewport())[0];
    assert.ok(secondZoom < firstZoom);
    await resizeCard(24, 32);
    await checkSize(persistedSize.width, persistedSize.height);
    expectPosition(await nodePosition(openingId), position);
    await expect(edge('arrival_open:next')).toBeVisible();
    await expect(cardInput()).toHaveValue(new RegExp(textWords));
    await expect(dirty()).toHaveCount(0);
    assert.deepEqual(await save(), before);
    report.evidence.passageCardResize = { firstZoom, secondZoom, startSize, savedSize: await cardSize() };
    await screenshot('09-resized-passage-card');
  });

  await check('重开恢复流程模式、章节、选择、视口和静态台词预览', async () => {
    const expectedCardSize = await cardSize();
    await chapterLink('归港').click();
    await scope('chapter:harbor');
    await passageLink('登上夜船').click();
    await expect(node('ferry_story')).toHaveClass(/selected/);
    await settleViewport();
    await canvas().locator('.react-flow__controls-zoomout').click();
    await settleViewport();
    const oldViewport = await viewport();
    const saved = await save();
    await close();
    await launch();
    await expect(mode('流程编辑')).toHaveAttribute('aria-pressed', 'true');
    await scope('chapter:harbor');
    await expect(node('ferry_story')).toHaveClass(/selected/);
    await expect(preview()).toHaveAttribute('data-preview-key', 'ferry_story/ferry_words');
    await expect(preview().locator('.ui-dialogue-preview')).toContainText('夜船从渡口慢慢驶离。');
    await settleViewport();
    await expect(preview()).toHaveAttribute('data-preview-phase', 'idle');
    await expect(preview().getByRole('button', { name: '播放预览', exact: true })).toBeEnabled();
    const reopenedViewport = await viewport();
    expect(reopenedViewport[0]).toBeCloseTo(oldViewport[0], 2);
    expect(reopenedViewport[1]).toBeCloseTo(oldViewport[1], 0);
    expect(reopenedViewport[2]).toBeCloseTo(oldViewport[2], 0);
    assert.deepEqual(await read(), saved);
    assertLinePreservation(saved, textWords);
    await expect(dirty()).toHaveCount(0);
    report.evidence.reopenedViewport = { before: oldViewport, after: reopenedViewport };
    await fs.copyFile(projectFile, path.join(output, 'saved-project.json'));
    await screenshot('10-reopened-view');
    await locateOpening();
    await expect.poll(cardSize).toEqual(expectedCardSize);
    await expect(cardInput()).toHaveValue(new RegExp(textWords));
  });

  assert.deepEqual(report.pageErrors, []);
  report.status = 'passed';
} catch (error) {
  failure = error;
  report.status = 'failed';
  report.errors.push(error instanceof Error ? error.stack ?? error.message : String(error));
  console.error(`失败：${report.phase}`, error);
  await fs.copyFile(projectFile, path.join(output, 'last-saved-project.json')).catch(copyError => report.errors.push(`保留最后保存快照：${String(copyError)}`));
  if (app) await screenshot('failure').catch(captureError => report.errors.push(`捕获失败截图：${String(captureError)}`));
} finally {
  try {
    await close();
  } catch (error) {
    failure ??= error;
    report.errors.push(`退出验收窗口：${String(error)}`);
  }
  try {
    assert.ok(!app && report.processes.every(process => process.exited), '验收进程未退出，保留该进程的隔离工程及配置。');
    report.cleanup = await cleanVerificationDirectories(output, ['fixture', 'profile']);
    assert.deepEqual(report.cleanup.errors, []);
  } catch (error) {
    failure ??= error;
    report.errors.push(`清理验收临时目录：${String(error)}`);
  }
  if (failure) report.status = 'failed';
  await writeReport();
  console.log(`${report.status === 'passed' ? '通过' : '失败'}：${path.join(output, 'report.json')}`);
}
if (failure) process.exitCode = 1;
