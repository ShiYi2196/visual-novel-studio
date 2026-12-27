import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import type { PreviewOptions, RuntimeEvent } from '../src/core/bridge';
import { defaultShowCharacter } from '../src/core/character-presets';
import { addGameFlowStep, flowEntry } from '../src/core/game-flow-graph';
import { setGameFlowTransition } from '../src/core/game-flow-transitions';
import { addLineTrack, createLinePerformance, putLineCue } from '../src/core/line-performance';
import { blueprintFromPerformance } from '../src/core/blueprint-authoring';
import { validateProject } from '../src/core/validate';
import { createDialoguePreview, observeEditorPreview, prepareDialogueFixture, type GodotPreviewRun } from './lib/module-dialogue-workflow';
import { captureAuthorUiPage, closeAuthorUiElectron, launchAuthorUiElectron, readyAuthorUiWindow, saveAuthorUiFixture, type AuthorUiProcess } from './lib/author-ui-desktop-fixture';

const root = await fs.realpath('.'), parent = path.join(root, 'artifacts');
assert.ok((await fs.readFile('package.json', 'utf8')).includes('"visual-novel-studio"'));
await fs.mkdir(parent, { recursive: true });
assert.equal(await fs.realpath(parent), parent);
const output = await fs.mkdtemp(path.join(parent, 'play-workspace-'));
const scratch = path.join(output, 'scratch');
console.log(output);
for (const key of ['APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOME', 'TEMP', 'TMP', 'TMPDIR']) {
  const directory = path.join(scratch, key);
  await fs.mkdir(directory, { recursive: true });
  process.env[key] = directory;
}
const lines = ['雨停了，我们去哪儿？', '我想先去河边，听听水声。', '好，一起走吧。'];
const fixture = await saveAuthorUiFixture(scratch, '试玩位置', async context => {
  const project = await prepareDialogueFixture(context);
  project.assets.push({ id: 'invalid_intro', kind: 'video', name: '旧片头', path: 'assets/intro.avi' });
  addGameFlowStep(project, 'beforeTitle', { id: 'intro', kind: 'video', assetId: 'invalid_intro' });
  setGameFlowTransition(project, flowEntry.beforeTitle, { mode: 'color', outDuration: .2, hold: .1, inDuration: .2, color: '#123456' });
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.name = '雨后的街角';
  project.variables.push({ id: 'favor', name: '好感度', type: 'number', initial: 0, persistent: false });
  project.variables.push({ id: 'met', name: '见过阿宁', type: 'boolean', initial: false, persistent: false });
  passage.lines = lines.map((text, index) => ({ id: 'dialogue_' + index, text, speakerId: index === 1 ? undefined : 'heroine', actions: [] }));
  passage.lines[0].actions.push({ kind: 'background', assetId: 'road', transition: 'none' }, defaultShowCharacter({ characterId: 'heroine', expressionId: 'everyday', lifetime: 'persistent' }));
  const performance = createLinePerformance();
  putLineCue(performance, addLineTrack(performance, 'command').id, 0, { kind: 'storyCue', command: { operation: 'set', variableId: 'favor', value: 2, mode: 'add' } });
  passage.lines[1].actions.push(performance);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  return project;
});
const display = { width: 1370, height: 840, theme: 'codexDark', scale: 1 } as const;
const record: AuthorUiProcess = { normalCloseRequested: false, closeObserved: false, fallback: false };
const app = await launchAuthorUiElectron(root, fixture, display, record);
const errors: string[] = [], events: RuntimeEvent[] = [];
app.context().on('weberror', event => errors.push(event.error().message));
const page = await app.firstWindow();
const passage = fixture.project.nodes.find(node => node.kind === 'passage')!;
const workspace = page.locator('.play-workspace');
const current = workspace.locator('.play-current-line');
const origin = workspace.getByRole('note', { name: '预览起点' });
const watch = workspace.locator('.play-watch');
const favorValue = watch.locator('.play-variable').filter({ hasText: '好感度' }).locator('output');
const watchButton = (name: string) => watch.getByRole('button', { name, exact: true });
const recent = (count: number) => watchButton(`最近变化 · ${count}`);
const history = watch.locator('.play-variable-history');
const changes = history.locator('.play-variable-change');
const controls = workspace.getByRole('group', { name: '阅读控制' });
const reading = (name: string) => controls.getByRole('button', { name, exact: true });
const button = (name: string) => page.getByRole('button', { name, exact: true });
const settings = () => page.evaluate(id => JSON.parse(localStorage.getItem('vns:preview-settings:' + id) ?? '{}') as PreviewOptions, fixture.project.id);
const status = (phase: string) => expect(workspace).toHaveAttribute('data-preview-state', phase, { timeout: 15_000 });

async function expectPreviewFailure(editor: Page, preview: Awaited<ReturnType<typeof observeEditorPreview>>, launch: () => Promise<void>,
  issue: { code: string; message: string; nodeId?: string; lineId?: string }) {
  const { sessionId, sessionEvents } = await preview.begin(launch);
  await expect.poll(() => sessionEvents().find(event => event.phase === 'failed'), { timeout: 30_000 }).toBeDefined();
  await expect.poll(() => sessionEvents().flatMap(event => event.diagnostics ?? []))
    .toContainEqual(expect.objectContaining({ ...issue, message: expect.stringContaining(issue.message) }));
  const view = editor.locator('.play-workspace');
  await expect(view).toHaveAttribute('data-preview-state', 'failed');
  await expect(view.getByRole('alert')).toContainText(issue.message);
  await expect(view.getByLabel('试玩显示方式', { exact: true })).toHaveValue('embedded');
  await expect(view.getByRole('button', { name: '重试试玩', exact: true })).toBeEnabled();
  await expect(editor.locator('#workbench-problems')).toHaveCount(0);
  return sessionId;
}

async function verifyStoryFailure() {
  const isolated = await saveAuthorUiFixture(path.join(scratch, 'story-failure'), '试玩问题定位', async context => {
    const project = await prepareDialogueFixture(context);
    const passage = project.nodes.find(node => node.kind === 'passage')!;
    passage.name = '河边的路灯';
    const sheet = createLinePerformance();
    const graph = blueprintFromPerformance(project, [{ kind: 'pause', seconds: .25 }], '灯光变化');
    project.blueprints.push(graph);
    putLineCue(sheet, addLineTrack(sheet, 'command').id, 0, { kind: 'blueprint', blueprintId: graph.id });
    passage.lines = [
      { id: 'before', text: '河边亮起了灯。', actions: [] },
      { id: 'caption', text: '第二章 · 沿河而行', actions: [sheet] },
    ];
    assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
    return project;
  });
  const processRecord: AuthorUiProcess = { normalCloseRequested: false, closeObserved: false, fallback: false };
  const editor = await launchAuthorUiElectron(root, isolated, display, processRecord);
  const window = await editor.firstWindow();
  const view = window.locator('.play-workspace');
  const action = (name: string) => window.getByRole('button', { name, exact: true });
  try {
    await readyAuthorUiWindow(editor, window, root, isolated, display, processRecord);
    const preview = await observeEditorPreview(window);
    const passage = isolated.project.nodes.find(node => node.kind === 'passage')!;
    const issue = { code: 'preview.godot.story', message: '秒处的蓝图', nodeId: passage.id, lineId: 'caption' };
    await action('模块编辑').click();
    await window.locator('#line-caption .dialogue-input').click();
    const location = view.getByRole('group', { name: '问题位置' }).getByRole('button');
    for (const label of ['从本句', '重试试玩']) {
      await expectPreviewFailure(window, preview, () => action(label).click(), issue);
      await expect(view.locator('.play-origin')).toContainText('从本句开始');
      await expect(view.locator('.play-origin')).toContainText('河边的路灯 · 第 2 行');
      await expect(location).toContainText('河边的路灯 · 第 2 行');
      await expect(action('仅试玩剧情')).toHaveCount(0);
    }
    const { png } = await captureAuthorUiPage(editor, window, window, root, isolated);
    await fs.writeFile(path.join(output, 'story-failure.png'), png, { flag: 'wx' });
    await location.click();
    await expect(view).toHaveCount(0);
    await expect(window.locator('#line-caption.selected .dialogue-input')).toBeInViewport();
    await expectPreviewFailure(window, preview, () => action('从本句').click(), issue);
    await action('返回编辑并查看问题').click();
    await expect(view).toHaveCount(0);
    await expect(window.locator('#workbench-problems')).toContainText(issue.message);
    console.log('Godot 内嵌试玩的原句重试、蓝图触发点问题定位和返回编辑查看问题通过。');
  } finally {
    if (!processRecord.closeObserved) await closeAuthorUiElectron(editor, processRecord);
  }
}
const shot = async (name: string) => {
  const { png } = await captureAuthorUiPage(app, page, page, root, fixture);
  await fs.writeFile(path.join(output, name + '.png'), png, { flag: 'wx' });
};
const checkWidth = async () => {
  const overflow = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('body, .play-toolbar, .play-session, .play-watch, .play-watch-filters, .play-variable-change, .play-reading-controls')]
    .filter(element => element.scrollWidth > element.clientWidth + 1).map(element => [element.className, element.scrollWidth, element.clientWidth]));
  assert.deepEqual(overflow, []);
};
const checkRollbackHistory = async (run: GodotPreviewRun) => {
  const pin = watchButton('关注「好感度」');
  const unpin = watchButton('取消关注「好感度」');
  const other = watchButton('关注「见过阿宁」');
  const pinnedOnly = watchButton('只看关注 · 1');
  const openHistory = async () => {
    await recent(2).click();
    await expect(recent(2)).toHaveAttribute('aria-pressed', 'true');
    await expect(history).toBeVisible();
    await expect(changes).toHaveCount(2);
    await expect(changes).toContainText(['好感度', '好感度']);
    await expect(changes.locator('output')).toHaveText(['2 → 0', '0 → 2']);
    await expect(changes.getByRole('button')).toHaveText([/第 1 行/, /第 2 行/]);
  };
  await expect(recent(2)).toBeVisible();
  await expect(other).toBeVisible();
  await pin.click();
  await expect(unpin).toHaveAttribute('aria-pressed', 'true');
  await pinnedOnly.click();
  await expect(pinnedOnly).toHaveAttribute('aria-pressed', 'true');
  await expect(watch.locator('.play-variable')).toHaveCount(1);
  await expect(favorValue).toHaveText('0');
  await expect(unpin).toBeInViewport();
  await expect(other).toBeHidden();
  await checkWidth();
  await run.shot('variable-pinned');
  await pinnedOnly.click();
  await expect(other).toBeVisible();
  await workspace.getByRole('button', { name: '蓝图调试', exact: true }).click();
  await expect(workspace.locator('.play-debug-pane')).toBeVisible();
  await expect(watch).toBeHidden();
  await workspace.getByRole('button', { name: '运行状态', exact: true }).click();
  await expect(unpin).toBeVisible();
  await openHistory();
  const previous = changes.nth(1);
  await previous.scrollIntoViewIfNeeded();
  await expect(changes.first()).toBeInViewport({ ratio: .99 });
  await expect(previous).toBeInViewport({ ratio: .99 });
  await checkWidth();
  await run.shot('variable-history');
  await previous.getByRole('button', { name: /第 2 行/ }).click();
  await expect(workspace).toHaveCount(0);
  await run.phase('paused');
  await expect(page.locator('#line-dialogue_1')).toHaveClass(/selected/);
  await expect(page.locator('#line-dialogue_1 .dialogue-input')).toBeInViewport();
  await shot('variable-location');
  await page.locator('#line-dialogue_0 .dialogue-input').click();
  await expect(page.locator('#line-dialogue_0')).toHaveClass(/selected/);
  await button('返回试玩画面').click();
  await run.phase('running');
  await status('running');
  await run.line(passage, 0);
  await expect(unpin).toBeVisible();
  await openHistory();
  await recent(2).click();
  await expect(history).toBeHidden();
  await unpin.click();
  await expect(pin).toBeVisible();
  await expect(watchButton('只看关注 · 0')).toBeVisible();
};
const checkGameState = async (run: GodotPreviewRun) => {
  const checkLine = async (index: number, favor: number) => {
    await run.line(passage, index);
    await expect.poll(() => run.position()?.variables).toMatchObject({ favor, met: false });
    await expect(favorValue).toHaveText(favor === 0 ? '0' : `0 → ${favor}`);
  };
  await expect(origin).toHaveAttribute('data-preview-origin', 'story');
  await checkLine(0, 0);
  await expect(current).toContainText('阿宁');
  await expect(recent(0)).toBeVisible();
  await expect(reading('回退')).toBeDisabled();
  await expect(reading('读快存')).toBeDisabled();
  await reading('快存').click();
  await expect.poll(() => run.reading()?.canLoad).toBe(true);
  await run.advance();
  await checkLine(1, 2);
  await expect(watch.locator('.play-variable[data-changed=true]')).toContainText('好感度');
  await expect(recent(1)).toBeVisible();
  await reading('回退').click();
  await checkLine(0, 0);
  await checkRollbackHistory(run);
  await run.advance();
  await checkLine(1, 2);
  await reading('读快存').click();
  await checkLine(0, 0);
  await expect(recent(4)).toBeVisible();
  await run.advance();
  await checkLine(1, 2);
  await watchButton('只看变化 · 1').click();
  await expect(watch.locator('.play-variable')).toHaveCount(1);
  await expect(favorValue).toHaveText('0 → 2');
  await watchButton('只看变化 · 1').click();
  await reading('回顾').click();
  await run.phase('paused');
  await expect.poll(() => run.reading()?.reviewing).toBe(true);
  await expect(reading('快存')).toBeDisabled();
  await run.shot('history');
  await reading('回顾').click();
  await run.phase('running');
  for (const mode of ['auto', '']) {
    await reading('自动').click();
    await expect.poll(() => run.reading()?.mode).toBe(mode);
  }
  await checkLine(1, 2);
  await page.keyboard.press('F6');
  await run.phase('paused');
  await status('paused');
  await expect(reading('回退')).toBeDisabled();
  await run.shot('paused');
  await checkWidth();
  await button('继续').click();
  await run.phase('running');
  await status('running');
  await run.shot('workspace');
  await button('定位到剧本').click();
  await expect(workspace).toHaveCount(0);
  await run.phase('paused');
  await expect(page.locator('#line-dialogue_1.selected .dialogue-input')).toBeInViewport();
  await shot('return-to-line');
};

try {
  await readyAuthorUiWindow(app, page, root, fixture, display, record);
  const preview = await createDialoguePreview(app, page, fixture, record, root, output, events);
  await button('模块编辑').click();
  const first = page.locator('#line-dialogue_0 .dialogue-input');
  await expect(first).toHaveValue(lines[0]);
  await button('作品设置').click();
  await button('试玩设置').click();
  const mode = page.getByLabel('试玩方式', { exact: true });
  await expect(mode).toBeEnabled();
  await expect(mode).toHaveValue('embedded');
  await mode.selectOption('window');
  await expect(mode).toHaveValue('window');
  await mode.selectOption('embedded');
  await button('完成').click();
  expect(await settings()).toMatchObject({ engine: 'godot', mode: 'embedded' });
  const startupFailure = await expectPreviewFailure(page, preview, () => button('试玩').click(), {
    code: 'preview.godot.startup', message: '暂不支持视频素材「旧片头」的格式',
  });
  await expect(origin).toHaveAttribute('data-preview-origin', 'launch');
  await expect(button('仅试玩剧情')).toBeEnabled();
  await shot('startup-failure');
  const opening = await preview.godot(() => button('仅试玩剧情').click());
  await expect(origin).toHaveAttribute('data-preview-origin', 'story');
  await opening.line(passage, 0);
  await opening.shot('story-opening');
  await page.keyboard.press('F6');
  await opening.phase('paused');
  await status('paused');
  await button('返回编辑').click();
  await expect(first).toBeVisible();
  await button('返回试玩画面').click();
  await opening.phase('running');
  await status('running');
  await opening.line(passage, 0);
  await opening.stop();
  await first.click();
  const story = await preview.godot(() => button('试玩本段').click());
  await checkGameState(story);
  const updated = '趁雨停了，我们走吧。';
  await first.fill(updated);
  await button('返回试玩画面').click();
  await story.phase('running');
  await status('running');
  await expect(workspace.locator('.play-modified')).toBeVisible();
  await story.line(passage, 1);
  await expect(recent(5)).toBeVisible();
  await page.keyboard.press('F6');
  await story.phase('paused');
  await status('paused');
  const restarted = await preview.godot(() => button('重新运行').press('F5'));
  assert.notEqual(restarted.sessionId, story.sessionId);
  await restarted.line(passage, 0, updated);
  await expect.poll(() => restarted.position()?.variables?.favor).toBe(0);
  await recent(0).click();
  await expect(history).toBeVisible();
  await expect(changes).toHaveCount(0);
  await restarted.shot('variable-history-reset');
  await recent(0).click();
  await expect(history).toBeHidden();
  await expect(workspace.locator('.play-modified')).toHaveCount(0);
  await expect(origin).toHaveAttribute('data-preview-origin', 'story');
  assert.equal((await settings()).entryId, undefined);
  assert.equal((await settings()).mode, 'embedded');
  await button('定位到剧本').click();
  await restarted.phase('paused');
  await expect(page.locator('#line-dialogue_0.selected .dialogue-input')).toHaveValue(updated);
  await button('返回试玩画面').click();
  await restarted.phase('running');
  await status('running');
  await page.keyboard.press('Shift+F5');
  await restarted.phase('idle');
  await expect(workspace).toHaveCount(0);
  await page.keyboard.press('Control+s');
  await expect(page.locator('.workbench-save-state')).toHaveText('已保存');
  await page.evaluate(() => localStorage.setItem('vns:editor-theme', 'codexLight'));
  await page.reload();
  await preview.subscribe();
  await expect(first).toHaveValue(updated);
  await expect(page.locator('html')).toHaveAttribute('data-editor-light', 'true');
  const handle = await app.browserWindow(page);
  await handle.evaluate(window => window.setContentSize(1040, 680)).finally(() => handle.dispose());
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1040);
  expect(await settings()).toMatchObject({ engine: 'godot', mode: 'embedded' });
  await page.locator('#line-dialogue_2 .dialogue-input').click();
  const light = await preview.godot(() => button('从本句').click());
  await expect(origin).toContainText('从本句开始');
  await expect(origin).toContainText('雨后的街角 · 第 3 行');
  await light.line(passage, 2);
  expect(light.firstPosition()).toMatchObject({ nodeId: passage.id, lineId: passage.lines[2].id, variables: { favor: 2 } });
  await expect(favorValue).toHaveText('0 → 2');
  await checkWidth();
  await light.shot('workspace-light');
  await light.stop();
  assert.equal((await settings()).lineId, undefined);
  assert.equal((await settings()).entryId, undefined);
  const cancelled = await preview.begin(() => button('从本句').click());
  await expect.poll(() => cancelled.sessionEvents().some(event => event.phase === 'starting')).toBe(true);
  await workspace.getByRole('button', { name: '停止试玩（Shift+F5）', exact: true }).click();
  await expect(workspace).toHaveCount(0);
  await expect.poll(() => cancelled.sessionEvents().some(event => event.phase === 'idle')).toBe(true);
  await expect(button('试玩')).toBeEnabled({ timeout: 30_000 });
  await expect.poll(async () => (await fs.readdir(path.join(fixture.profile, 'temp'))).filter(file => file.startsWith('vns-godot-')), { timeout: 15_000 }).toEqual([]);
  assert.ok(!cancelled.sessionEvents().some(event => event.phase === 'running'));
  assert.deepEqual(events.filter(event => event.phase === 'failed').map(event => event.sessionId), [startupFailure]);
  assert.deepEqual(errors, []);
  console.log('Godot 内嵌试玩的启动限制、仅试玩剧情、暂停恢复、回退快存、变量定位、F5 重跑、从本句还原前文和启动取消通过。');
  await closeAuthorUiElectron(app, record);
  await verifyStoryFailure();
} catch (error) {
  console.error(events.slice(-6), errors);
  if (!record.closeObserved) await shot('failure').catch(() => undefined);
  throw error;
} finally {
  if (!record.closeObserved) await closeAuthorUiElectron(app, record);
  if (record.closeObserved && !record.fallback) {
    assert.equal(await fs.realpath(scratch), path.join(output, 'scratch'));
    assert.equal(path.dirname(await fs.realpath(output)), parent);
    await fs.rm(scratch, { recursive: true, maxRetries: 5 });
  }
}
