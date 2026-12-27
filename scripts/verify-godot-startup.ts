import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect } from '@playwright/test';
import type { RuntimeEvent } from '../src/core/bridge';
import { createCustomUiPage, newStartupPage } from '../src/core/game-flow';
import { blueprintPin, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { exampleBuilder } from '../src/core/blueprint-examples';
import { addGameFlowStep, flowEntry, flowStepNodeId, gameFlowRoute } from '../src/core/game-flow-graph';
import { setGameFlowTransition } from '../src/core/game-flow-transitions';
import { pageAndBindingFormat, requireProjectFormat } from '../src/core/project-format';
import { insertUiAuthoringObject } from '../src/core/ui-object-recipes';
import { insertUiObject } from '../src/core/ui-objects';
import { flowPageOpening } from '../src/core/ui-page-opening';
import { validateProject } from '../src/core/validate';
import { createGodotSession, godotExecutable } from '../src/desktop/godot-session';
import { compileGodotStory } from '../src/runtime/godot-story';
import { calculate } from '../tests/fixtures/godot-ui-events';
import { authorPlaybackProject } from './lib/author-playback-project';
import { captureAuthorUiPage, closeAuthorUiElectron, launchAuthorUiElectron, readyAuthorUiWindow, saveAuthorUiFixture,
  type AuthorUiFixture, type AuthorUiProcess } from './lib/author-ui-desktop-fixture';
import { createEmbeddedGameCapture } from './lib/godot-embedded-acceptance';
import { editorFixtureWithProbe, viewportProbe } from './lib/godot-release-probe';
import { coverage } from './lib/godot-release-fixture';
import { checkStartupStoryBook, prepareStartupStory, type StartupStoryPlan } from './lib/godot-startup-story-fixture';
import { observeEditorPreview } from './lib/module-dialogue-workflow';
import { openStoryMode } from './lib/story-workspace';
import { uiImageFixturePng } from './lib/ui-image-fixture';
import { writeUiVideoFixtureAssets } from './lib/ui-video-fixture';

function createStartupPage(project: AuthorUiFixture['project']) {
  project.variables.push({ id: 'page_shows', name: '启航须知显示次数', type: 'number', initial: 0, persistent: true });
  const page = createCustomUiPage(project, '启航须知');
  const pageId = page.id;
  project.ui.pageInterfaces ??= {};
  project.ui.pageInterfaces[pageId] = {
    version: 1, outputs: [],
    inputs: [{ id: 'message', name: '航行提示', direction: 'input', dataType: 'string', required: true }],
  };
  insertUiAuthoringObject(project, pageId, 'text', {
    name: '航行提示', text: '', x: .1, y: .4, width: .8, height: .12,
    style: { align: 'center', fontSize: 28, textColor: '#ffda87' },
    propertyControls: { text: { mode: 'follow', stack: { version: 1, type: 'string',
      base: { kind: 'pageInput', pageId, parameterId: 'message' },
    } } },
  });
  const events = project.blueprints.find(graph => graph.uiPageId === pageId)!;
  calculate(events, events.nodes[0], 'page_shows', 'add', 1);
  return { kind: 'page', pageId } as const;
}

function createStartupBlueprint() {
  const graph = createBlueprintGraph('function', '启航准备');
  graph.exposedInputs.push(
    blueprintPin('depart', '开始新游戏', 'input', 'boolean', false),
    blueprintPin('seconds', '等待秒数', 'input', 'number', 1),
  );
  graph.exposedOutputs.push(
    blueprintPin('fare', '票价', 'output', 'number', 5),
    blueprintPin('closed', '封港', 'output', 'boolean', true),
    blueprintPin('message', '公告', 'output', 'string', ''),
    blueprintPin('voyage', '航次', 'output', 'number'),
  );
  const { node, link, chain } = exampleBuilder(graph);
  const phase = node('branch');
  chain(graph.nodes[0], node('setOutput', { outputId: 'closed', value: false }), phase);
  link(node('getInput', { inputId: 'depart' }), 'value', phase, 'condition');
  const seconds = node('getInput', { inputId: 'seconds' });
  const welcome = node('delay');
  link(phase, 'false', welcome, 'exec_in');
  link(seconds, 'value', welcome, 'seconds');
  const gift = calculate(graph, welcome, 'coins', 'add', 1);
  chain(gift, node('setOutput', { outputId: 'message', value: '港口开放' }));

  const free = node('setOutput', { outputId: 'fare', value: 0 });
  link(phase, 'true', free, 'exec_in');
  const count = calculate(graph, free, 'starts', 'add', 1);
  const delay = node('delay');
  chain(count, delay);
  link(seconds, 'value', delay, 'seconds');
  const reward = calculate(graph, delay, 'coins', 'add', 3);
  const voyage = node('setOutput', { outputId: 'voyage' });
  chain(reward, voyage);
  link(node('getVariable', { variableId: 'starts' }), 'value', voyage, 'value');
  return graph;
}

async function prepareFixture({ project, fixtureDirectory }: AuthorUiFixture) {
  await writeUiVideoFixtureAssets(fixtureDirectory);
  project.assets.push(
    { id: 'intro', kind: 'video', category: 'video', name: '开场测试图', path: 'assets/movie-a.webm' },
    { id: 'sea', kind: 'video', category: 'video', name: '蓝色海面', path: 'assets/movie-b.webm' },
  );
  project.variables.push(
    { id: 'starts', name: '累计开局次数', type: 'number', initial: 0, persistent: true },
    { id: 'coins', name: '本局金币', type: 'number', initial: 7, persistent: false },
    { id: 'listed_fare', name: '公示票价', type: 'number', initial: 12, persistent: false },
    { id: 'paid_fare', name: '实付票价', type: 'number', initial: 9, persistent: false },
    { id: 'port_closed', name: '港口关闭', type: 'boolean', initial: true, persistent: false },
    { id: 'bulletin', name: '港口公告内容', type: 'string', initial: '待发布', persistent: false },
    { id: 'voyage_no', name: '本局航次', type: 'number', initial: -1, persistent: false },
  );
  const page = createStartupPage(project);
  const graph = createStartupBlueprint();
  const receivers = { closed: 'port_closed', message: 'bulletin', voyage: 'voyage_no' };
  project.blueprints.push(graph);
  synchronizeBlueprintSignatures(project);

  const intro = addGameFlowStep(project, 'beforeTitle', { kind: 'video', assetId: 'intro', allowSkip: false });
  const sea = { kind: 'video', assetId: 'sea', allowSkip: true } as const;
  addGameFlowStep(project, 'beforeTitle', sea);
  addGameFlowStep(project, 'beforeTitle', {
    ...page, id: 'port_notice', name: '港口公告', inputs: { message: '港口已开放，灯塔信号正常。' },
    completion: 'auto', duration: 2, opening: { wait: true, autoClose: 1, closeOnEscape: false },
  });
  addGameFlowStep(project, 'beforeTitle', {
    ...page, id: 'tide_notice', name: '潮汐预报', inputs: { message: '潮水即将上涨，请留意航标。' },
    completion: 'auto', duration: .5, opening: { wait: true, autoClose: 2 }, allowSkip: true,
  });
  addGameFlowStep(project, 'beforeTitle', {
    id: 'welcome', kind: 'blueprint', graphId: graph.id, allowSkip: false,
    inputs: { depart: false, seconds: .25 }, outputs: { ...receivers, fare: 'listed_fare' },
  });
  setGameFlowTransition(project, flowStepNodeId(intro.id), {
    mode: 'color', color: '#00ff00', outDuration: .25, hold: .5, inDuration: .25,
  });
  addGameFlowStep(project, 'beforeNewGame', {
    id: 'departure', kind: 'blueprint', graphId: graph.id, allowSkip: false,
    inputs: { seconds: .5 }, inputBindings: { depart: 'port_closed' }, outputs: { ...receivers, fare: 'paid_fare' },
  });
  addGameFlowStep(project, 'beforeNewGame', sea, flowEntry.beforeNewGame);
  setGameFlowTransition(project, flowEntry.beforeNewGame, { mode: 'dissolve', duration: .25 });
  const confirm = addGameFlowStep(project, 'beforeNewGame', {
    ...page, id: 'departure_confirm', name: '启航确认', inputs: { message: '航线已确认，请点击继续。' },
    completion: 'confirm', cancel: 'continue',
  });
  const log = addGameFlowStep(project, 'beforeNewGame', {
    ...page, id: 'departure_log', name: '航行日志', inputs: { message: '关闭日志启航，按 Esc 返回标题。' },
    completion: 'close', cancel: 'title', allowSkip: true,
  });
  setGameFlowTransition(project, flowStepNodeId(confirm.id), { mode: 'dissolve', duration: .25 });
  setGameFlowTransition(project, flowStepNodeId(log.id), {
    mode: 'color', color: '#ff00ff', outDuration: .25, hold: .25, inDuration: .25,
  });
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = ['启航准备完成。', '灯塔已在身后。'].map((text, index) => ({
    id: index === 0 ? 'ready' : 'saved', text, textPresentation: { speed: 'instant' }, actions: [],
  }));
  requireProjectFormat(project, pageAndBindingFormat(project));
}

async function prepareMenus({ project, fixtureDirectory }: AuthorUiFixture) {
  await fs.mkdir(path.join(fixtureDirectory, 'assets'), { recursive: true });
  await fs.writeFile(path.join(fixtureDirectory, 'assets', 'chart.png'), uiImageFixturePng(), { flag: 'wx' });
  project.assets.push({ id: 'chart', name: '航道色标', kind: 'image', path: 'assets/chart.png', width: 64, height: 32 });
  project.variables.push({ id: 'departures', name: '读档页关闭后启航次数', type: 'number', initial: 0, persistent: true });
  project.ui.pages = { gallery: { layout: 'custom' } };
  insertUiObject(project, 'ui:gallery', 'galleryGrid', {
    name: '航海图册', x: .1, y: .1, width: .8, height: .8,
    list: { galleryGroups: [{ id: 'charts', name: '航道色标', assetIds: ['chart'],
      unlockWhen: { kind: 'compare', variableId: 'departures', operator: 'eq', value: 0 } }] },
  });
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.flowchart = { visible: true, name: '晨雾中的港口' };
  passage.lines = [
    { id: 'departure', text: '汽笛响起，渡船启航。' },
    { id: 'buoy', text: '船头经过红色航标。' },
    { id: 'island', text: '远处的海岛露出了轮廓。' },
  ].map(line => ({ ...line, textPresentation: { speed: 'instant' }, actions: [] }));
  const depart = createBlueprintGraph('function', '记录启航');
  calculate(depart, depart.nodes[0], 'departures', 'add', 1);
  project.blueprints.push(depart);
  synchronizeBlueprintSignatures(project);

  const settings = addGameFlowStep(project, 'beforeTitle', { ...newStartupPage(project, 'ui:preferences'), id: 'settings' });
  addGameFlowStep(project, 'beforeTitle', { ...newStartupPage(project, 'ui:gallery'), id: 'pictures' });
  addGameFlowStep(project, 'beforeTitle', { ...newStartupPage(project, 'ui:flowchart'), id: 'routes' }, flowStepNodeId(settings.id));
  setGameFlowTransition(project, flowStepNodeId(settings.id), { mode: 'dissolve', duration: .25 });
  const load = addGameFlowStep(project, 'beforeNewGame', { ...newStartupPage(project, 'ui:save'), id: 'resume' });
  assert.ok(load.kind === 'page' && load.saveMode === 'load', '开场存读档页应默认只读档');
  addGameFlowStep(project, 'beforeNewGame', { kind: 'blueprint', graphId: depart.id, id: 'depart' });
  setGameFlowTransition(project, flowStepNodeId(load.id), {
    mode: 'color', color: '#00ffff', outDuration: .25, hold: .25, inDuration: .25,
  });
  requireProjectFormat(project, pageAndBindingFormat(project));
}

async function checkEditor(editorRoot: string, fixture: AuthorUiFixture, mode: 'video' | 'invalid' | 'menus') {
  const invalid = mode === 'invalid';
  const display = { width: 1320, height: 800, theme: invalid ? 'codexLight' : 'codexDark', scale: 1 } as const;
  const record: AuthorUiProcess = { normalCloseRequested: false, closeObserved: false, fallback: false };
  const app = await launchAuthorUiElectron(editorRoot, fixture, display, record);
  const errors: string[] = [];
  app.context().on('weberror', event => errors.push(event.error().message));
  try {
    const page = await app.firstWindow();
    const native = await readyAuthorUiWindow(app, page, editorRoot, fixture, display, record);
    const temp = path.join(fixture.profile, 'temp');
    if (viewportProbe) await app.evaluate((_, options) => {
      process.env.VNS_GODOT_EXE = options.executable;
      process.env.VNS_TEST_VIEWPORT = options.temp;
    }, { executable, temp });
    await openStoryMode(page, 'script');
    const capture = async () => (await captureAuthorUiPage(app, page, page, editorRoot, fixture)).png;
    const events: RuntimeEvent[] = [];
    const preview = await observeEditorPreview(page, events);
    const play = page.getByRole('button', { name: '试玩', exact: true });
    const workspace = page.locator('.play-workspace');
    const reading = workspace.getByRole('group', { name: '阅读控制' });
    const origin = workspace.getByRole('note', { name: '预览起点', exact: true });
    if (invalid) {
      await play.click();
      const failure = workspace.locator('.play-failure');
      await expect(failure).toBeVisible({ timeout: 25000 });
      const location = failure.getByRole('group', { name: '问题位置' }).getByRole('button');
      await expect(location).toContainText('标题前流程 · 开场选项');
      await expect(location).toHaveAttribute('title', /启动流程只支持等待关闭/);
      await fs.writeFile(path.join(output, 'editor-failure.png'), await capture());
      await location.click();
      await expect(workspace).toHaveCount(0);
      await expect(page.getByLabel('流程节点说明')).toHaveValue('开场选项');
      const inspector = page.getByLabel('流程节点属性');
      const settings = inspector.getByLabel('节点设置', { exact: true });
      const repair = inspector.getByRole('button', { name: '改为等待关闭', exact: true });
      await expect(inspector).toContainText('启动流程只支持等待关闭');
      await expect(settings).toContainText('覆盖层 · 显示后继续');
      await expect(repair).toBeVisible();
      await fs.writeFile(path.join(output, 'editor-location.png'), await capture());
      await repair.click();
      await expect(settings).toContainText('覆盖层 · 等待关闭 · 仅本层控件');
      await expect(inspector).not.toContainText('启动流程只支持等待关闭');
      await expect(inspector.getByRole('alert')).toHaveCount(0);
      await expect(repair).toHaveCount(0);
    }
    const run = await preview.start(() => play.click());
    const { frame } = run;
    await expect(reading).toHaveAttribute('data-menu', mode === 'menus' ? 'slots' : invalid ? 'startupPage' : 'startup', { timeout: 40000 });
    if (mode !== 'menus') {
      await expect(reading).toContainText(invalid ? '开场页面' : '启动流程播放中');
      await expect(reading.getByRole('button')).toHaveCount(0);
    }
    if (mode === 'video') {
      await workspace.getByTitle('暂停试玩（F6）').click();
      await expect(reading).toContainText('启动流程已暂停');
    }
    assert.ok(record.mainWindowId);
    const viewport = viewportProbe ? { width: fixture.project.width, height: fixture.project.height } : undefined;
    const embedded = await createEmbeddedGameCapture(root, temp, app, record.mainWindowId, native.pid, viewport);
    if (mode === 'menus') {
      await expect(origin).toHaveAttribute('data-preview-origin', 'launch');
      const close = reading.getByRole('button', { name: '关闭存读档', exact: true });
      await expect(reading.getByRole('button')).toHaveCount(1);
      await expect(close).toBeEnabled();
      await fs.writeFile(path.join(output, 'editor-menu-load.png'), await embedded(await capture(), frame));
      await close.click();
      await expect(reading).toHaveAttribute('data-menu', 'preferences');
      await expect(reading).toContainText('游戏设置');
      await expect(reading.getByRole('button')).toHaveCount(0);
      await fs.writeFile(path.join(output, 'editor-menu-settings.png'), await embedded(await capture(), frame));
    } else if (invalid) {
      const repairedFrame = await embedded(await capture(), frame, game => {
        assert.ok(coverage(game, [.25, .17, .75, .39], '#f5f7f7', 50) > .001, '修正后的开场页面应显示标题文字');
      });
      await fs.writeFile(path.join(output, 'editor-repaired.png'), repairedFrame);
    } else {
      const pausedFrame = await embedded(await capture(), frame, game => {
        assert.ok(coverage(game, [.1, .05, .9, .95], '#ff0000', 48) > .01 && coverage(game, [.1, .05, .9, .95], '#0000ff', 48) > .01,
          '暂停时应显示开场测试视频的红色和蓝色色块');
      });
      await fs.writeFile(path.join(output, 'editor-paused.png'), pausedFrame);
      await workspace.getByTitle('继续试玩（F6）').click();
      await expect(reading).toContainText('空格跳过当前步骤', { timeout: 10000 });
      let skipFrame: Buffer | undefined;
      await expect.poll(async () => {
        let blue = 0;
        skipFrame = await embedded(await capture(), frame, game => { blue = coverage(game, [.1, .1, .9, .9], '#0000ff', 32); });
        return blue;
      }, { timeout: 2400, intervals: [80, 120, 180], message: '色幕淡出后可跳过的视频应显示蓝色画面' }).toBeGreaterThan(.98);
      assert.ok(skipFrame);
      await fs.writeFile(path.join(output, 'editor-skip.png'), skipFrame);
      await expect(reading).toHaveAttribute('data-menu', 'title', { timeout: 12000 });
    }
    await run.stop();
    if (mode === 'menus') {
      const startNewGame = async (launch: () => Promise<void>, screenshot: string) => {
        const session = await preview.start(launch);
        await expect(origin).toHaveAttribute('data-preview-origin', 'newGame');
        await expect(origin).toBeVisible();
        await expect.poll(() => session.reading()?.menu).toBe('flowchart');
        const firstMenu = events.find(event => event.sessionId === session.sessionId
          && event.reading?.menu && event.reading.menu !== 'startup');
        assert.equal(firstMenu?.reading?.menu, 'flowchart', '从新游戏试玩应直接打开新游戏前的剧情流程图');
        await expect(reading).toHaveAttribute('data-menu', 'flowchart');
        await expect(reading).toBeVisible();
        await expect(reading).toContainText('剧情流程图');
        await expect(reading.getByRole('button')).toHaveCount(0);
        const image = await embedded(await capture(), session.frame, game => {
          const panel = coverage(game, [.14, .32, .86, .75], '#131d30', 9);
          const heading = coverage(game, [.06, .06, .47, .17], '#f2f6ff', 50);
          const back = coverage(game, [.79, .05, .94, .18], '#f2f6ff', 65);
          assert.ok(panel > .8 && heading > .005 && back > .002,
            `剧情流程图应显示面板、标题和返回按钮（${panel}、${heading}、${back}）`);
        });
        await fs.writeFile(path.join(output, screenshot), image);
        return session;
      };
      await page.locator('.view-tabs').getByRole('button', { name: '流程图', exact: true }).click();
      const start = page.getByLabel('预览流程起点', { exact: true });
      await expect(start.locator('option[value="newGame"]')).toHaveText('从新游戏试玩');
      const selected = await startNewGame(async () => { await start.selectOption('newGame'); }, 'editor-new-game.png');
      const restart = workspace.getByRole('button', { name: '重新运行', exact: true });
      await expect(restart).toBeEnabled();
      const restarted = await startNewGame(() => restart.press('F5'), 'editor-new-game-restart.png');
      assert.notEqual(restarted.sessionId, selected.sessionId);
      await restarted.stop();

      await page.getByLabel('搜索流程图', { exact: true }).fill('新游戏');
      const results = page.getByRole('region', { name: '流程图搜索结果', exact: true });
      await results.locator('[data-find-node="' + flowEntry.beforeNewGame + '"]').click();
      const inspector = page.getByLabel('流程节点属性', { exact: true });
      const button = inspector.getByRole('button', { name: '从新游戏预览', exact: true });
      const fromNode = await startNewGame(() => button.click(), 'editor-new-game-node.png');
      await fromNode.stop();
      await expect(button).toBeEnabled();
      await expect.poll(async () => (await fs.readdir(temp)).filter(name => name.startsWith('vns-godot-')),
        { timeout: 15000, message: '停止试玩后应释放本轮 Godot 会话目录' }).toEqual([]);
    }
    assert.deepEqual(errors, []);
  } finally {
    await closeAuthorUiElectron(app, record);
  }
}

async function checkPlayer(fixture: AuthorUiFixture, plan?: StartupStoryPlan | 'menus', entry: 'launch' | 'newGame' = 'launch') {
  const project = authorPlaybackProject(fixture.project);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  if (!plan) {
    assert.ok(project.schemaVersion >= 56, '开场蓝图绑定故事变量需要工程格式 56');
    assert.deepEqual(gameFlowRoute(project, 'beforeTitle').steps.map(step => step.kind), ['video', 'video', 'page', 'page', 'blueprint']);
    assert.deepEqual(gameFlowRoute(project, 'beforeNewGame').steps.map(step => step.kind), ['video', 'blueprint', 'page', 'page']);
  }
  const story = compileGodotStory(project, { flowStart: entry }, randomUUID());
  assert.deepEqual(story.diagnostics, []);
  if (plan === 'menus') {
    if (entry === 'launch') {
      assert.ok(story.book.flowchart?.nodes.some(node => node.name === '晨雾中的港口'));
      assert.equal(story.book.title?.gallery?.[0].variants[0].id, 'chart');
    } else {
      assert.equal(story.book.flowchart, undefined);
      assert.equal(story.book.title?.gallery, undefined);
    }
    assert.equal(story.media.has('chart'), entry === 'launch');
    assert.deepEqual(story.book.startup?.beforeTitle, entry === 'newGame' ? [] : [
      { kind: 'menu', id: 'settings', menu: 'preferences' },
      { kind: 'transition', transition: { mode: 'dissolve', duration: .25 } },
      { kind: 'menu', id: 'routes', menu: 'flowchart' },
      { kind: 'menu', id: 'pictures', menu: 'gallery' },
    ]);
    const steps = story.book.startup?.beforeNewGame;
    assert.deepEqual(steps?.map(step => step.kind), ['menu', 'transition', 'blueprint']);
    assert.deepEqual(steps?.[0], { kind: 'menu', id: 'resume', menu: 'load' });
  } else if (plan) checkStartupStoryBook(story.book, plan);
  const sessionProfile = plan === 'menus' ? fixture.profile : profile;
  const session = await createGodotSession(sessionProfile);
  try {
    assert.equal(path.dirname(await fs.realpath(session.root)), scratch);
    assert.deepEqual(await session.prepare(resources, project, fixture.fixtureDirectory, story, new AbortController().signal), []);
    const { startup, quickSave } = JSON.parse(await fs.readFile(session.book, 'utf8'));
    assert.equal(startup?.entry, entry);
    assert.equal(startup.repeat, 'launch');
    for (const phase of ['beforeTitle', 'beforeNewGame'] as const) {
      for (const step of gameFlowRoute(project, phase).steps) {
        const compiled = startup[phase].find((item: { id?: string }) => item.id === step.id);
        if (step.kind === 'blueprint') {
          assert.equal(compiled?.blueprintId, step.graphId, '启动蓝图身份错误 ' + step.id);
          assert.deepEqual(compiled.inputs, step.inputs, '启动蓝图输入错误 ' + step.id);
          assert.deepEqual(compiled.inputBindings, step.inputBindings, '启动蓝图变量绑定错误 ' + step.id);
          assert.deepEqual(compiled.outputs, step.outputs, '启动蓝图接收参数错误 ' + step.id);
          continue;
        }
        if (step.kind !== 'page' || plan === 'menus') continue;
        assert.ok(compiled?.page, '缺少启动页面步骤 ' + step.id);
        const { page, ...settings } = compiled;
        const { id, kind, completion, duration, cancel, allowSkip } = step;
        assert.deepEqual(settings, { id, kind, completion, duration, cancel, allowSkip });
        assert.equal(page.pageId, step.pageId);
        assert.deepEqual(page.inputs, step.inputs);
        assert.deepEqual(page.opening, flowPageOpening(project, step));
      }
    }
    assert.equal(path.dirname(path.resolve(quickSave.file)), path.join(sessionProfile, 'godot-preview-saves'));
    if (plan && plan !== 'menus') await fs.writeFile(path.join(session.root, 'startup-story.json'), JSON.stringify(plan), { flag: 'wx' });
    const script = plan === 'menus' ? 'startup_menus_acceptance.gd' : 'startup_acceptance.gd';
    for (const file of new Set(['startup_acceptance.gd', script])) {
      await fs.copyFile(path.join(root, 'tests/godot', file), path.join(session.player, file), constants.COPYFILE_EXCL);
    }
    const args = ['--path', session.player, '--max-fps', '60', '--log-file', path.join(session.root, 'godot.log'),
      '--script', 'res://' + script, '--', session.book];
    const { stdout, stderr } = await promisify(execFile)(executable, args, {
      cwd: session.root, timeout: 30000, windowsHide: false, maxBuffer: 4000000,
      env: { ...process.env, ...isolatedEnvironment(sessionProfile) },
    });
    const log = stdout + '\n' + stderr;
    assert.doesNotMatch(log, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)|VNS_GODOT:.*"kind":"error"/i);
    if (plan === 'menus') {
      assert.match(stdout, entry === 'newGame' ? /VNS_NEW_GAME_PREVIEW_ACCEPTED/ : /VNS_STARTUP_MENUS_ACCEPTED/);
      assert.ok((await fs.stat(quickSave.file + '.slot-01')).size > 0);
    } else assert.match(stdout, plan ? /VNS_STARTUP_STORY_ACCEPTED/ : /VNS_STARTUP_ACCEPTED/);
    assert.ok((await fs.stat(quickSave.file)).size > 0);
    return quickSave.file as string;
  } finally {
    await session.dispose();
  }
}

const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)));
const resources = path.join(root, 'resources');
const executable = await godotExecutable(resources, true);
const artifacts = path.join(root, 'artifacts');
await fs.mkdir(artifacts, { recursive: true });
assert.equal(await fs.realpath(artifacts), artifacts);
const output = await fs.mkdtemp(path.join(artifacts, 'godot-startup-'));
const scratch = path.join(output, 'scratch');
const profile = path.join(scratch, 'profile');
function isolatedEnvironment(directory: string) {
  return { TEMP: scratch, TMP: scratch, TMPDIR: scratch, APPDATA: directory, LOCALAPPDATA: directory, USERPROFILE: directory,
    HOME: directory, XDG_CONFIG_HOME: directory, XDG_DATA_HOME: directory, XDG_CACHE_HOME: directory,
    ...(process.platform === 'win32' ? { HOMEDRIVE: directory.slice(0, 2), HOMEPATH: directory.slice(2) } : {}) };
}
const isolated = isolatedEnvironment(profile);
const previous = Object.keys(isolated).map(key => [key, process.env[key]] as const);
console.log(output);
await fs.mkdir(scratch);
try {
  Object.assign(process.env, isolated);
  const fixture = await saveAuthorUiFixture(scratch, 'Godot 启动流程', prepareFixture);
  await checkPlayer(fixture);
  console.log('Godot 启动流程通过，覆盖视频与过渡、页面输入与显示事件、计时、确认、关闭、取消回标题、暂停、禁跳、跳过、开场蓝图变量输入与结果接收、开局初始化、重开及读档。');
  let plan: StartupStoryPlan | undefined;
  const storyFixture = await saveAuthorUiFixture(path.join(scratch, 'story'), '开场页进入剧情', ({ project }) => {
    plan = prepareStartupStory(project, createStartupPage(project).pageId);
  });
  assert.ok(plan);
  await checkPlayer(storyFixture, plan);
  console.log('Godot 开场页进入剧情通过，覆盖标题前蓝图调用、叠化、快存快读、返回计时与后续步骤、新游戏前点击跳转及默认航线对照。');
  const menuFixture = await saveAuthorUiFixture(path.join(scratch, 'menus'), '开场系统菜单', prepareMenus);
  const launchSave = await checkPlayer(menuFixture, 'menus');
  const readSlots = (file: string) => Promise.all([fs.readFile(file), fs.readFile(file + '.slot-01')]);
  const original = await readSlots(launchSave);
  const newGameSave = await checkPlayer(menuFixture, 'menus', 'newGame');
  assert.notEqual(newGameSave, launchSave);
  assert.deepEqual(await readSlots(launchSave), original, '新游戏试玩不应修改原起点的快存或普通档');
  console.log('独立窗口从新游戏进入，F5 重跑、读取进度、返回标题和两套存档隔离通过。');
  console.log('Godot 开场系统菜单通过，覆盖标题前设置、流程图、画廊、新游戏前空档与读档、关闭后续接、转场输入拦截和 F5 清理。');
  if (!process.argv.includes('--player-only')) {
    const editorRoot = viewportProbe ? await editorFixtureWithProbe(root, scratch) : root;
    if (viewportProbe) console.log('隔离开发版检查原生窗口位置和 Godot 视口画面。');
    await checkEditor(editorRoot, fixture, 'video');
    const menuEditor = await saveAuthorUiFixture(path.join(scratch, 'menu-editor'), '开场读档', ({ project }) => {
      addGameFlowStep(project, 'beforeTitle', newStartupPage(project, 'ui:save'));
      addGameFlowStep(project, 'beforeTitle', newStartupPage(project, 'ui:preferences'));
      project.chapters[0].flowchart = { visible: true, name: '新游戏航线' };
      addGameFlowStep(project, 'beforeNewGame', newStartupPage(project, 'ui:flowchart'));
    });
    await checkEditor(editorRoot, menuEditor, 'menus');
    console.log('内嵌试玩标题前读档、关闭后进入设置，以及下拉和节点按钮从新游戏进入剧情流程图、F5 重新运行与停止通过。');
    const invalid = await saveAuthorUiFixture(path.join(scratch, 'diagnostics'), '启动步骤定位', ({ project }) => {
      const page = createCustomUiPage(project, '开场选项');
      addGameFlowStep(project, 'beforeTitle', {
        kind: 'page', pageId: page.id, name: page.name,
        opening: { presentation: 'overlay', wait: false, input: 'controls', lifetime: 'game' },
      });
      requireProjectFormat(project, pageAndBindingFormat(project));
    });
    await checkEditor(editorRoot, invalid, 'invalid');
    console.log('内嵌试玩、启动提示、问题步骤定位及改为等待关闭后重试开场页面通过。');
  }
} finally {
  for (const [key, value] of previous) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  assert.equal(await fs.realpath(scratch), scratch);
  await fs.rm(scratch, { recursive: true, maxRetries: 6, retryDelay: 100 });
}
