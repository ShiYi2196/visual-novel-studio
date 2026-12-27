import assert from 'node:assert/strict';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import type { RuntimeEvent } from '../src/core/bridge';
import { addGameRuntimeObject } from '../src/core/game-runtime';
import { createGameRuntimeBlueprint } from '../src/core/game-runtime-blueprint-authoring';
import { ensureGameRuntimeUiObject } from '../src/core/game-runtime-ui';
import { projectSchema } from '../src/core/model';
import { parameterDisplayValue } from '../src/core/parameter-sets';
import { previewComponentTextLimit } from '../src/core/preview-component-watch';
import { createStoryObjectBlueprint } from '../src/core/story-object-authoring';
import { validateProject } from '../src/core/validate';
import {
  captureAuthorUiPage, closeAuthorUiElectron, createAuthorUiRun, launchAuthorUiElectron, readyAuthorUiWindow, saveAuthorUiFixture,
  type AuthorUiFixture, type AuthorUiProcess, type AuthorUiTheme,
} from './lib/author-ui-desktop-fixture';
import { storyObjectsFixture } from './lib/story-objects-fixture';
import { createEmbeddedGameCapture } from './lib/godot-embedded-acceptance';
import { observeEditorPreview } from './lib/module-dialogue-workflow';
import { openStoryMode } from './lib/story-workspace';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const template = path.join(root, 'resources', 'templates', 'aihong');
const templateFile = path.join(template, 'project.vns.json');
const button = (scope: Locator | Page, name: string) => scope.getByRole('button', { name, exact: true });
const instance = (position: RuntimeEvent | undefined, mountId: string) => position?.componentWatch?.instances.find(item => item.mountId === mountId);

async function prepare({ fixtureDirectory }: AuthorUiFixture) {
  const project = storyObjectsFixture(projectSchema.parse(JSON.parse(await fs.readFile(templateFile, 'utf8'))));
  project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  project.playerDefaults = { textSpeed: 0, autoForwardTime: 2.4 };
  const gate = createStoryObjectBlueprint(project, { kind: 'visual', instanceId: 'banquet_note' }, 'presence');
  assert.ok(gate.variableId);
  const clock = addGameRuntimeObject(project, '更鼓');
  const { graph } = createGameRuntimeBlueprint(project, clock.id, 'timer');
  graph.componentDefinition!.state = [{ id: 'memo', name: '更鼓题记', type: 'string', initial: '夜宴未散，听更鼓。'.repeat(10) }];
  ensureGameRuntimeUiObject(project, clock.id).propertyControls = { active: { mode: 'follow', parameterId: gate.variableId } };
  for (const asset of project.assets) {
    const source = path.resolve(template, asset.path), target = path.resolve(fixtureDirectory, asset.path);
    assert.ok(source.startsWith(path.resolve(template, 'assets') + path.sep));
    assert.ok(target.startsWith(path.resolve(fixtureDirectory, 'assets') + path.sep));
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(source, target, constants.COPYFILE_EXCL);
  }
  return project;
}

async function verify(page: Page, fixture: AuthorUiFixture, shot: (name: string, event: RuntimeEvent) => Promise<void>) {
  const events: RuntimeEvent[] = [];
  const clock = fixture.project.gameRuntime!.objects.find(object => object.name === '更鼓')!.components[0];
  const seconds = clock.behavior!.inputs.seconds;
  assert.ok(seconds.source === 'variable');
  await page.evaluate(id => localStorage.setItem('vns:preview-settings:' + id, JSON.stringify({ engine: 'godot', mode: 'embedded', blueprintDebug: false })), fixture.project.id);
  await page.reload();
  await openStoryMode(page, 'script');
  const preview = await observeEditorPreview(page, events);
  await page.locator('#line-banquet .dialogue-input').click();
  const run = await preview.start(() => button(page, '从本句').click());
  const workspace = page.locator('.play-workspace');
  const { sessionId, position: latest } = run;
  const ticks = (id: string) => instance(latest(), id)?.timers.tick ?? -1;
  const watch = workspace.getByRole('region', { name: '组件监视器', exact: true });
  const toggle = watch.locator('.component-watch-toggle');
  const search = watch.getByRole('searchbox', { name: '搜索组件实例' });
  const rows = watch.getByRole('group', { name: '组件实例' }).getByRole('button');
  const first = rows.filter({ hasText: '第 1 个' }), second = rows.filter({ hasText: '第 2 个' });
  const details = watch.getByRole('region', { name: '组件详情' });
  const value = (name: string) => details.locator('dl > div').filter({ has: page.getByText(name, { exact: true }) }).locator('dd');
  const timer = details.locator('dl[aria-label="计时次数"] dd');
  const auto = button(workspace.getByRole('group', { name: '阅读控制' }), '自动');
  const advance = async (lineId: string) => {
    await auto.click();
    await expect(auto).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => latest()?.lineId, { timeout: 12_000, intervals: [50, 100] }).toBe(lineId);
    await auto.click();
    await expect(auto).toHaveAttribute('aria-pressed', 'false');
    assert.equal(latest()?.lineId, lineId);
  };
  const pause = async () => {
    await button(workspace, '暂停').click();
    await expect(workspace).toHaveAttribute('data-preview-state', 'paused');
    await run.phase('paused');
    return latest()!;
  };
  const resume = async () => {
    await button(workspace, '继续').click();
    await run.phase('running');
    await expect(workspace).toHaveAttribute('data-preview-state', 'running');
  };
  const checkActor = async (position: RuntimeEvent, suffix: 'first' | 'second', base: number, name: string) => {
    const id = 'onstage_' + suffix;
    const sample = instance(position, id);
    assert.ok(sample?.active);
    assert.equal(sample.graphId, 'runtime_counter');
    assert.equal(sample.state.base, base);
    assert.ok(sample.timers.tick > 0);
    assert.equal(sample.state.count, sample.timers.tick);
    assert.equal(position.variables?.['current_' + suffix], base + sample.timers.tick);
    await expect(details).toHaveAttribute('data-watch-mount', id);
    await expect(value('起始值')).toHaveText(String(base));
    await expect(value('累计次数')).toHaveText(String(sample.state.count));
    await expect(timer).toHaveText(`${sample.timers.tick} 次`);
    await expect(value(name + '当前值')).toHaveText(String(base + sample.timers.tick));
    await expect(value(name + '离开次数')).toHaveText('0');
    await expect(details).not.toContainText(/runtime_counter|onstage_|current_|启动消息总和/);
  };
  const capture = async (name: string) => {
    await details.scrollIntoViewIfNeeded();
    await expect(details).toBeInViewport({ ratio: .98 });
    const overflow = await workspace.locator('.play-watch, .component-watch, .component-watch-list, .component-watch-values').evaluateAll(elements =>
      elements.filter(element => element.scrollWidth > element.clientWidth + 1).map(element => element.className));
    assert.deepEqual(overflow, []);
    await shot(name, run.frame);
  };

  await expect.poll(latest).toMatchObject({ lineId: 'banquet', componentWatch: { total: 6 }, variables: { message_sum: 41 } });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toContainText('6 个实例 · 启用 6');
  await expect(search).toHaveCount(0);
  await expect(workspace.locator('.component-watch + h3')).toContainText('剧情状态');
  await toggle.click();
  await search.fill('王生');
  await expect(rows).toHaveCount(2);
  await expect(first).toContainText('活跃');
  await expect(second).toContainText('未在场');
  await first.click();
  await expect.poll(() => ticks(clock.id)).toBeGreaterThan(0);
  const banquet = await pause();
  await expect(first).toContainText('已暂停');
  await checkActor(banquet, 'first', 10, '王生');
  await capture('01-暂停与私有状态');
  await page.waitForTimeout(750);
  assert.deepEqual(latest()?.componentWatch, banquet.componentWatch, '暂停期间计时应保持不变');
  await checkActor(banquet, 'first', 10, '王生');

  await search.fill('常驻计时器');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('常驻 · 更鼓');
  await expect(details).toHaveAttribute('data-watch-mount', clock.id);
  const resident = instance(banquet, clock.id);
  assert.ok(resident?.active && resident.clipped);
  assert.equal(String(resident.state.memo).length, previewComponentTextLimit);
  await expect(details).toContainText('已截断');
  await expect(value('更鼓题记')).toHaveText(String(resident.state.memo));
  await expect(timer).toHaveText(`${resident.timers.tick} 次`);
  const time = banquet.variables?.[seconds.variableId];
  assert.ok(typeof time === 'number' && time >= resident.timers.tick - 1e-6);
  const parameter = fixture.project.variables.find(variable => variable.id === seconds.variableId)!;
  await expect(value('计时秒数')).toHaveText(parameterDisplayValue(fixture.project, parameter, time));
  await capture('02-常驻计时与截断');
  await search.fill('没有这个对象');
  await expect(watch).toContainText('没有匹配的对象或蓝图');
  await expect(details).toHaveCount(0);
  await search.fill('常驻计数器');
  await expect(rows).toHaveCount(5);
  await expect(rows.filter({ hasText: '庭院' })).toContainText('未在场');
  await search.fill('王生');
  await resume();
  await expect.poll(() => ticks('onstage_first')).toBeGreaterThan(instance(banquet, 'onstage_first')!.timers.tick);
  await advance('reflection');
  await expect(toggle).toContainText('7 个实例 · 启用 7');
  await expect(second).toContainText('活跃');
  await expect.poll(() => ticks('onstage_second')).toBeGreaterThan(0);
  const reflection = await pause();
  assert.equal(reflection.variables?.message_sum, 61);
  await checkActor(reflection, 'first', 10, '王生');
  await second.click();
  await expect(second).toHaveAttribute('aria-pressed', 'true');
  await checkActor(reflection, 'second', 20, '倒影');
  await capture('03-同图切换到倒影');
  await first.click();
  await resume();
  await advance('parting');
  await expect(toggle).toContainText('4 个实例 · 启用 3');
  await expect(first).toContainText('未在场');
  await expect(second).toContainText('活跃');
  await expect(details).toHaveAttribute('data-watch-mount', 'onstage_first');
  await expect(details.getByRole('heading', { name: '私有状态', exact: true })).toHaveCount(0);
  await expect(details.getByText('当前没有该实例的私有状态和计时数据。', { exact: true })).toBeVisible();
  await expect(timer).toHaveCount(0);
  await expect(value('王生当前值')).toHaveText('0');
  await expect(value('王生离开次数')).toHaveText('1');
  await capture('04-退场清除实例');
  await search.fill('更鼓');
  await expect(rows).toContainText('已暂停');
  assert.equal(instance(latest(), clock.id)?.active, false);
  const frozen = ticks(clock.id), running = ticks('onstage_second');
  assert.ok(frozen > 0 && running > 0);
  await expect.poll(() => ticks('onstage_second')).toBeGreaterThanOrEqual(running + 3);
  assert.equal(ticks(clock.id), frozen);
  await expect(timer).toHaveText(`${frozen} 次`);
  await search.fill('王生');
  await second.click();
  await expect(details).toHaveAttribute('data-watch-mount', 'onstage_second');
  await expect(value('起始值')).toHaveText('20');
  await capture('05-倒影仍在计时');
  await button(details, '定位蓝图').click();
  await expect(workspace).toHaveCount(0);
  await expect(page.getByLabel('蓝图节点画布', { exact: true })).toHaveAttribute('data-graph-id', 'runtime_counter', { timeout: 30_000 });
  await run.phase('paused');
  await button(page, '返回试玩画面').click();
  await run.phase('running');
  await expect(workspace).toHaveAttribute('data-preview-state', 'running');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await run.stop();
  await expect.poll(async () => (await fs.readdir(path.join(fixture.profile, 'temp'))).filter(name => name.startsWith('vns-godot-')), { timeout: 15_000 }).toEqual([]);
  assert.deepEqual(events.filter(event => event.phase === 'compiling').map(event => event.sessionId), [sessionId]);
  assert.deepEqual(events.filter(event => event.phase === 'failed' || event.kind === 'diagnostics'), []);
}

assert.deepEqual(process.argv.slice(2), []);
assert.equal(process.platform, 'win32', '需要 Windows 内嵌 Godot 试玩。');
assert.ok(!process.env.VNS_INSTALLED_EXE && !process.env.VNS_DEV_URL, '只验收本仓库开发构建。');
const original = await fs.readFile(templateFile);
const output = await createAuthorUiRun(root);
const scratch = path.join(output, 'scratch');
const environment = new Map<string, string | undefined>();
const records: AuthorUiProcess[] = [];

async function run(theme: AuthorUiTheme) {
  const label = theme === 'codexDark' ? '深色' : '浅色';
  const fixture = await saveAuthorUiFixture(path.join(scratch, theme), '哀鸿 · 组件监视', prepare);
  assert.deepEqual(validateProject(fixture.project).filter(issue => issue.severity === 'error'), []);
  const saved = await fs.readFile(fixture.projectFile);
  const display = { width: theme === 'codexDark' ? 1440 : 1060, height: 900, scale: 1, theme };
  const record: AuthorUiProcess = { normalCloseRequested: false, closeObserved: false, fallback: false };
  records.push(record);
  const errors: string[] = [];
  const app = await launchAuthorUiElectron(root, fixture, display, record);
  try {
    app.context().on('weberror', event => errors.push(event.error().message));
    const page = await app.firstWindow({ timeout: 30_000 });
    const native = await readyAuthorUiWindow(app, page, root, fixture, display, record);
    assert.ok(record.mainWindowId);
    const capture = await createEmbeddedGameCapture(root, path.join(scratch, theme), app, record.mainWindowId, native.pid);
    await verify(page, fixture, async (name, event) => {
      const { png } = await captureAuthorUiPage(app, page, page, root, fixture);
      await fs.writeFile(path.join(output, `${label}-${name}.png`), await capture(png, event), { flag: 'wx' });
    });
  } finally {
    await closeAuthorUiElectron(app, record);
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(await fs.readFile(fixture.projectFile), saved, '试玩不应改写隔离工程。');
  console.log(`${label}主题通过 Godot 组件监视、计时、切换、暂停、搜索、截断和蓝图定位检查。`);
}

try {
  for (const key of ['APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOME', 'TEMP', 'TMP', 'TMPDIR']) {
    environment.set(key, process.env[key]);
    const directory = path.join(scratch, key);
    await fs.mkdir(directory, { recursive: true });
    process.env[key] = directory;
  }
  for (const theme of ['codexDark', 'codexLight'] as const) await run(theme);
  assert.deepEqual(await fs.readFile(templateFile), original);
} finally {
  for (const [key, value] of environment) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  assert.ok(records.every(record => record.pid === undefined || record.closeObserved), '进程尚未退出，保留临时目录 ' + scratch);
  assert.equal(path.relative(output, await fs.realpath(output)), '', '验收目录发生变化，拒绝清理。');
  const cleanup = await cleanVerificationDirectories(output, ['scratch']);
  assert.deepEqual(cleanup.errors, []);
  console.log('组件监视器截图目录 ' + output);
}
