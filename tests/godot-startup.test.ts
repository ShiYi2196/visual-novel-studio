import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { blueprintFromPerformance, exposePerformanceInputs, performanceInputs } from '../src/core/blueprint-authoring';
import { createCustomUiPage, createPageCall, gameFlowDiagnostics, newStartupPage, startupMenuForPage, startupPageProblem, startupPageTargetProblem } from '../src/core/game-flow';
import { addGameFlowStep, createGameFlowStep, flowNodeIds, flowStepNodeId } from '../src/core/game-flow-graph';
import { gameFlowSchema } from '../src/core/game-flow-schema';
import { createProject, projectSchema } from '../src/core/model';
import { latestProjectFormat } from '../src/core/project-format';
import { addProjectGraphs } from '../src/core/project-resources';
import { updateUiButtonClickPlan } from '../src/core/ui-click-steps-authoring';
import { createUiEventGraph } from '../src/core/ui-logic';
import { assignSystemPage } from '../src/core/ui-system-page-settings';
import { insertUiObject } from '../src/core/ui-objects';
import { flowPageOpening, startupPageOpening, uiPageOpeningPresets } from '../src/core/ui-page-opening';
import { uiPage } from '../src/core/ui-pages';
import { addUiSystemPresenter } from '../src/core/ui-system-presenter-authoring';
import { createVisualObject } from '../src/core/visual-object';
import { createGodotSession } from '../src/desktop/godot-session';
import { compileGodotStory } from '../src/runtime/godot-story';
import { calculate } from './fixtures/godot-ui-events';

const dissolve = { mode: 'dissolve', duration: .4 } as const;
const color = { mode: 'color', color: '#143A68', outDuration: .2, hold: .1, inDuration: .5 } as const;

function fixture() {
  const project = createProject('启航');
  project.schemaVersion = latestProjectFormat;
  project.assets.push(
    { id: 'opening', name: '片头', kind: 'video', path: 'assets/opening.MP4' },
    { id: 'prologue', name: '序章', kind: 'video', path: 'assets/prologue.webm' },
  );
  return project;
}

test('启动按继续连线执行，在两条入口及步骤的实际出口插入过渡，忽略未接入的模块', () => {
  const project = fixture();
  const setup = createBlueprintGraph('function', '准备航行');
  const unused = createBlueprintGraph('function', '未接线');
  addProjectGraphs(project, setup, unused);
  const movie = flowStepNodeId('movie');
  const ready = flowStepNodeId('ready');
  const scene = flowStepNodeId('scene');
  project.gameFlow = gameFlowSchema.parse({
    schemaVersion: 1,
    beforeTitle: { repeat: 'version', revision: '首发 02', steps: [
      { id: 'ready', kind: 'blueprint', graphId: setup.id },
      { id: 'unused', kind: 'blueprint', graphId: unused.id },
      { id: 'draft', kind: 'page', pageId: 'ui:preferences' },
      { id: 'movie', name: '片头动画', kind: 'video', assetId: 'opening', allowSkip: true },
    ] },
    beforeNewGame: [
      { id: 'unused_video', kind: 'video', assetId: 'missing' },
      { id: 'scene', kind: 'video', assetId: 'prologue' },
    ],
    connections: {
      [flowNodeIds.launch]: movie, [movie]: ready, [ready]: flowNodeIds.title,
      [flowNodeIds.newGame]: scene, [scene]: flowNodeIds.story,
    },
    transitions: {
      [flowNodeIds.launch]: dissolve, [movie]: color, [ready]: dissolve,
      [flowNodeIds.newGame]: color, [scene]: dissolve, [flowStepNodeId('unused')]: color,
    },
  });
  const source = projectSchema.parse(project);
  const original = structuredClone(source);
  const { book, media, diagnostics } = compileGodotStory(source, { flowStart: 'launch' }, 'launch');
  assert.deepEqual(diagnostics, []);
  assert.ok(book.title);
  assert.deepEqual(book.startup, {
    entry: 'launch', repeat: 'version', revision: '首发 02',
    beforeTitle: [
      { kind: 'transition', transition: dissolve },
      { id: 'movie', kind: 'video', assetId: 'opening', allowSkip: true },
      { kind: 'transition', transition: color },
      { id: 'ready', kind: 'blueprint', blueprintId: setup.id, allowSkip: false },
      { kind: 'transition', transition: dissolve },
    ],
    beforeNewGame: [
      { kind: 'transition', transition: color },
      { id: 'scene', kind: 'video', assetId: 'prologue', allowSkip: false },
      { kind: 'transition', transition: dissolve },
    ],
  });
  assert.deepEqual(Object.keys(book.programs), [setup.id]);
  assert.deepEqual([...media.keys()], ['opening', 'prologue']);
  assert.equal(media.get('opening')?.extension, 'mp4');
  assert.deepEqual(media.get('prologue')?.location, { gameFlow: { phase: 'beforeNewGame', stepId: 'scene' } });
  assert.deepEqual(source, original);
});

test('从标题或新游戏试玩只为每次进入标题的策略保留片头，新游戏前步骤始终可达', () => {
  const project = fixture();
  const graph = createBlueprintGraph('function', '初始化');
  addProjectGraphs(project, graph);
  addGameFlowStep(project, 'beforeTitle', { id: 'intro', kind: 'video', assetId: 'opening' });
  addGameFlowStep(project, 'beforeNewGame', { id: 'setup', kind: 'blueprint', graphId: graph.id, allowSkip: true });
  project.gameFlow!.transitions = { [flowNodeIds.launch]: dissolve };
  for (const repeat of ['launch', 'profile', 'version', 'title'] as const) {
    project.gameFlow!.beforeTitle.repeat = repeat;
    for (const entry of ['title', 'launch', 'newGame'] as const) {
      const { book, media, diagnostics } = compileGodotStory(project, { flowStart: entry }, entry);
      assert.deepEqual(diagnostics, []);
      const visit = entry === 'launch' || repeat === 'title';
      assert.equal(media.has('opening'), visit);
      assert.deepEqual(book.startup, {
        entry, repeat, revision: '1',
        beforeTitle: visit ? [{ kind: 'transition', transition: dissolve }, { kind: 'video', id: 'intro', assetId: 'opening', allowSkip: false }] : [],
        beforeNewGame: [{ id: 'setup', kind: 'blueprint', blueprintId: graph.id, allowSkip: true }],
      });
    }
  }
});

test('未单独编辑连线时按默认路线执行，重复的视频步骤保留各自的跳过设置', () => {
  const project = fixture();
  project.gameFlow = gameFlowSchema.parse({
    schemaVersion: 1, beforeTitle: { steps: [
      { id: 'first', kind: 'video', assetId: 'opening' },
      { id: 'second', kind: 'video', assetId: 'opening', allowSkip: true },
    ] }, transitions: { [flowStepNodeId('first')]: color },
  });
  const { book, diagnostics, media } = compileGodotStory(project, { flowStart: 'launch' }, 'sequential');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(book.startup?.beforeTitle, [
    { id: 'first', kind: 'video', assetId: 'opening', allowSkip: false },
    { kind: 'transition', transition: color },
    { id: 'second', kind: 'video', assetId: 'opening', allowSkip: true },
  ]);
  assert.deepEqual([...media.keys()], ['opening']);
  assert.deepEqual(media.get('opening')?.location, { gameFlow: { phase: 'beforeTitle', stepId: 'first' } });
});

test('直达剧情跳过两个阶段及相关诊断，标题和新游戏入口跳过仅在启动时执行的失效引用', () => {
  const project = fixture();
  project.assets.push({ id: 'retired', name: '旧素材', kind: 'script', path: 'assets/old.rpy' });
  addGameFlowStep(project, 'beforeTitle', { id: 'bad', kind: 'video', assetId: 'retired' });
  addGameFlowStep(project, 'beforeNewGame', { id: 'scene', kind: 'video', assetId: 'prologue' });
  const title = compileGodotStory(project, { flowStart: 'title' }, 'title');
  assert.deepEqual(title.diagnostics, []);
  assert.deepEqual(title.book.startup?.beforeTitle, []);
  assert.ok(title.media.has('prologue'));
  const preview = compileGodotStory(project, { flowStart: 'newGame' }, 'preview');
  assert.deepEqual(preview.diagnostics, []);
  assert.deepEqual(preview.book.startup?.beforeTitle, []);
  assert.deepEqual([...preview.media.keys()], ['prologue']);
  addGameFlowStep(project, 'beforeNewGame', { id: 'lost', kind: 'blueprint', graphId: 'missing' });
  const issues = compileGodotStory(project, { flowStart: 'newGame' }, 'invalid').diagnostics;
  assert.deepEqual(issues.map(issue => issue.gameFlow), [{ phase: 'beforeNewGame', stepId: 'lost' }]);
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const direct = compileGodotStory(project, { entryId: passage.id, lineId: passage.lines[0].id }, 'direct');
  assert.deepEqual(direct.diagnostics, []);
  assert.equal(Object.hasOwn(direct.book, 'startup'), false);
  assert.equal(direct.book.title, undefined);
  assert.equal(direct.media.size, 0);
  assert.deepEqual(direct.book.programs, {});
});

test('新游戏起点在无流程和空流程时都直接进剧情，接入步骤后保留初始过渡及执行顺序', () => {
  const project = fixture();
  const compile = () => compileGodotStory(project, { flowStart: 'newGame' }, 'game');
  const empty = compile();
  assert.deepEqual(empty.diagnostics, []);
  assert.ok(empty.book.title);
  assert.deepEqual(empty.book.startup, { entry: 'newGame', repeat: 'launch', revision: '1', beforeTitle: [], beforeNewGame: [] });
  assert.equal(project.gameFlow, undefined);
  project.gameFlow = gameFlowSchema.parse({ schemaVersion: 1, beforeTitle: {} });
  assert.deepEqual(compile().book.startup, empty.book.startup);
  addGameFlowStep(project, 'beforeTitle', { id: 'intro', kind: 'video', assetId: 'opening' });
  addGameFlowStep(project, 'beforeNewGame', { id: 'ready', kind: 'video', assetId: 'prologue' });
  addGameFlowStep(project, 'beforeNewGame', { ...newStartupPage(project, 'ui:preferences'), id: 'preferences' });
  project.gameFlow.transitions = { [flowNodeIds.launch]: dissolve, [flowNodeIds.newGame]: color, [flowStepNodeId('ready')]: dissolve };
  const preview = compile();
  assert.deepEqual(preview.diagnostics, []);
  assert.deepEqual([...preview.media.keys()], ['prologue']);
  assert.deepEqual(preview.book.startup?.beforeTitle, []);
  assert.deepEqual(preview.book.startup?.beforeNewGame, [
    { kind: 'transition', transition: color }, { id: 'ready', kind: 'video', assetId: 'prologue', allowSkip: false },
    { kind: 'transition', transition: dissolve }, { id: 'preferences', kind: 'menu', menu: 'preferences' },
  ]);
});

test('常规启动的空流程只在有正时长的有效入口过渡时输出 startup', () => {
  const project = fixture();
  const compile = () => compileGodotStory(project, { flowStart: 'launch' }, 'empty');
  assert.equal(Object.hasOwn(compile().book, 'startup'), false);
  const flow = gameFlowSchema.parse({ schemaVersion: 1, beforeTitle: {} });
  project.gameFlow = flow;
  flow.transitions = { [flowNodeIds.launch]: { mode: 'none' }, [flowNodeIds.newGame]: { mode: 'dissolve', duration: 0 } };
  assert.equal(Object.hasOwn(compile().book, 'startup'), false);
  const hold = { ...color, outDuration: 0, inDuration: 0 };
  flow.transitions = { [flowNodeIds.launch]: { ...hold, hold: 0 }, [flowNodeIds.newGame]: hold };
  assert.deepEqual(compile().book.startup, {
    entry: 'launch', repeat: 'launch', revision: '1', beforeTitle: [], beforeNewGame: [{ kind: 'transition', transition: hold }],
  });
  flow.transitions = { [flowNodeIds.launch]: dissolve };
  assert.deepEqual(compile().book.startup?.beforeTitle, [{ kind: 'transition', transition: dissolve }]);
  assert.equal(Object.hasOwn(compileGodotStory(project, { flowStart: 'title' }, 'title').book, 'startup'), false);
});

test('蓝图按每次调用的实参收集视频，保留零值、空文字、开关和变换，默认值由程序提供', () => {
  const project = fixture();
  project.assets.push({ id: 'placeholder', name: '占位', kind: 'video', path: 'assets/default.ogv' });
  const graph = blueprintFromPerformance(project, [createVisualObject('video', 'placeholder')], '背景动画');
  exposePerformanceInputs(graph, performanceInputs(graph).filter(field => field.pinId === 'object_assetId'));
  const assetKey = graph.exposedInputs[0].id;
  graph.exposedInputs.push(
    blueprintPin('count', '次数', 'input', 'number', 3), blueprintPin('show', '显示', 'input', 'boolean', true),
    blueprintPin('caption', '字幕', 'input', 'string', '启航'), blueprintPin('layout', '位置', 'input', 'uiTransform', { opacity: 1 }),
  );
  addProjectGraphs(project, graph);
  const inputs = { [assetKey]: 'opening', count: 0, show: false, caption: '', layout: { opacity: 0 } };
  addGameFlowStep(project, 'beforeTitle', { id: 'intro', kind: 'blueprint', graphId: graph.id, inputs });
  addGameFlowStep(project, 'beforeNewGame', { id: 'scene', kind: 'blueprint', graphId: graph.id, inputs: { [assetKey]: 'prologue' }, allowSkip: true });
  const { book, diagnostics, media } = compileGodotStory(projectSchema.parse(project), { flowStart: 'launch' }, 'inputs');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(book.startup?.beforeTitle, [{ id: 'intro', kind: 'blueprint', blueprintId: graph.id, inputs, allowSkip: false }]);
  assert.deepEqual(book.startup?.beforeNewGame, [{ id: 'scene', kind: 'blueprint', blueprintId: graph.id, inputs: { [assetKey]: 'prologue' }, allowSkip: true }]);
  assert.equal(book.programs[graph.id].inputDefaults?.count, 3);
  assert.deepEqual(Object.values(book.stageActions).flat().map(({ action }) => action.kind === 'visual' && action.assetId), ['opening', 'prologue']);
  assert.deepEqual([...media.keys()], ['opening', 'prologue']);
  assert.deepEqual(media.get('opening')?.location, { gameFlow: { phase: 'beforeTitle', stepId: 'intro' } });
});

test('视频引用错误定位到素材和步骤，继续收集后续有效视频，剧情错误保持原位置', () => {
  const project = fixture();
  project.assets.push(
    { id: 'poster', name: '海报', kind: 'image', path: 'assets/poster.png' },
    { id: 'trailer', name: '预告', kind: 'video', path: 'assets/trailer.mov' },
  );
  const graph = blueprintFromPerformance(project, [createVisualObject('video', 'lost_clip')], '航行回放');
  addProjectGraphs(project, graph);
  addGameFlowStep(project, 'beforeTitle', { id: 'missing', kind: 'video', assetId: 'lost' });
  addGameFlowStep(project, 'beforeTitle', { id: 'wrong_kind', kind: 'video', assetId: 'poster' });
  addGameFlowStep(project, 'beforeNewGame', { id: 'format', kind: 'video', assetId: 'trailer' });
  addGameFlowStep(project, 'beforeNewGame', { id: 'replay', kind: 'blueprint', graphId: graph.id });
  addGameFlowStep(project, 'beforeNewGame', { id: 'valid', kind: 'video', assetId: 'prologue' });
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines[0].voiceId = 'lost_voice';
  const { diagnostics, media } = compileGodotStory(project, { flowStart: 'launch' }, 'media');
  const issues = diagnostics.filter(issue => issue.code === 'preview.godot.startup');
  assert.deepEqual(issues.map(issue => [issue.gameFlow, issue.assetId]), [
    [{ phase: 'beforeTitle', stepId: 'missing' }, 'lost'],
    [{ phase: 'beforeTitle', stepId: 'wrong_kind' }, 'poster'],
    [{ phase: 'beforeNewGame', stepId: 'format' }, 'trailer'],
    [{ phase: 'beforeNewGame', stepId: 'replay' }, 'lost_clip'],
  ]);
  assert.match(issues[0].message, /标题前.*视频.*lost.*不存在/);
  assert.match(issues[1].message, /海报.*类型不符/);
  assert.match(issues[2].message, /新游戏前.*预告.*格式.*mp4/);
  assert.match(issues[3].message, /航行回放.*视频.*lost_clip/);
  assert.deepEqual([...media.keys()], ['prologue']);
  const voice = diagnostics.find(issue => issue.assetId === 'lost_voice')!;
  assert.deepEqual([voice.code, voice.nodeId, voice.lineId, voice.gameFlow], ['preview.godot.story', passage.id, passage.lines[0].id, undefined]);
});

test('登记成功但视频文件缺失时，实际读取错误仍指向首次使用它的启动步骤', async context => {
  const project = fixture();
  addGameFlowStep(project, 'beforeNewGame', { id: 'clip', kind: 'video', assetId: 'opening' });
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines[0].actions.push(createVisualObject('video', 'opening'));
  const story = compileGodotStory(project, { flowStart: 'title' }, 'file');
  assert.deepEqual(story.diagnostics, []);
  const session = await createGodotSession();
  context.after(() => session.dispose());
  const issues = await session.prepare(path.resolve('resources'), project, session.root, story, context.signal);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].code, 'preview.godot.media');
  assert.equal(issues[0].assetId, 'opening');
  assert.deepEqual(issues[0].gameFlow, { phase: 'beforeNewGame', stepId: 'clip' });
  assert.match(issues[0].message, /视频.*片头/);
});

test('两个启动阶段复用页面的显示和关闭事件，分别保留输入、打开设置和完成方式', () => {
  const project = fixture();
  const page = createCustomUiPage(project, '航线说明');
  const pageId = page.id;
  const graph = project.blueprints.find(item => item.uiPageId === pageId)!;
  project.assets.push({ id: 'chart', name: '航海图', kind: 'image', path: 'assets/chart.png' });
  project.variables.push({ id: 'seen', name: '显示时记录', type: 'number', initial: 1, persistent: false });
  project.ui.pageInterfaces = { [pageId]: { version: 1, outputs: [], inputs: [
    { id: 'count', name: '次数', direction: 'input', dataType: 'number', required: true },
    { id: 'caption', name: '说明', direction: 'input', dataType: 'string', required: false, defaultValue: '启航' },
    { id: 'visible', name: '显示', direction: 'input', dataType: 'boolean', required: false, defaultValue: true },
    { id: 'map', name: '地图', direction: 'input', dataType: 'asset', required: false, defaultValue: 'chart' },
  ] } };
  const read = blueprintNodeDefaults('getPageInput');
  read.properties = { pageId, parameterId: 'count' };
  const write = blueprintNodeDefaults('setVariable');
  write.properties = { variableId: 'seen' };
  graph.nodes.push(read, write);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', write.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, read.id, 'value', write.id, 'value'), undefined);
  const inputs = { count: 0, caption: '', visible: false };
  addGameFlowStep(project, 'beforeTitle', { id: 'welcome', kind: 'page', pageId, inputs });
  addGameFlowStep(project, 'beforeNewGame', { id: 'depart', kind: 'page', pageId, inputs: { count: 7 },
    opening: { presentation: 'overlay', input: 'controls', closeOnEscape: false, autoClose: 1.5 },
    completion: 'auto', duration: 4, cancel: 'title', allowSkip: true });
  const source = projectSchema.parse(project);
  const original = structuredClone(source);
  const { book, diagnostics, media } = compileGodotStory(source, { flowStart: 'launch' }, 'pages');
  assert.deepEqual(diagnostics, []);
  const welcome = book.startup?.beforeTitle[0], depart = book.startup?.beforeNewGame[0];
  assert.ok(welcome?.kind === 'page' && depart?.kind === 'page');
  assert.deepEqual(welcome, { id: 'welcome', kind: 'page', page: welcome.page, completion: 'close', duration: 2, cancel: 'continue', allowSkip: false });
  assert.deepEqual(depart, { id: 'depart', kind: 'page', page: depart.page, completion: 'auto', duration: 4, cancel: 'title', allowSkip: true });
  assert.equal(welcome.page.pageId, pageId);
  assert.deepEqual(welcome.page.inputs, { ...inputs, map: 'chart' });
  assert.deepEqual(depart.page.inputs, { count: 7, caption: '启航', visible: true, map: 'chart' });
  assert.deepEqual(welcome.page.opening, { presentation: 'page', wait: true, input: 'block', lifetime: 'owner', closeOnEscape: true, autoClose: 0 });
  assert.deepEqual(depart.page.opening, { presentation: 'overlay', wait: true, input: 'controls', lifetime: 'owner', closeOnEscape: false, autoClose: 1.5 });
  assert.deepEqual(media.get('chart')?.location, { gameFlow: { phase: 'beforeTitle', stepId: 'welcome' } });
  const statements = (entry: number) => book.uiEvents!.entries[entry].blocks.flatMap(block => block.statements);
  const show = welcome.page.onShow?.[0];
  const close = welcome.page.layers.find(layer => layer.button)?.button?.events?.[0];
  assert.ok(show !== undefined && close !== undefined);
  assert.ok(statements(show).some(item => item.kind === 'effect' && item.effectId === 'setVariable'
    && item.args[1].kind === 'readState' && item.args[1].scope === 'pageInput' && item.args[1].key === 'count'));
  assert.ok(statements(close).some(item => item.kind === 'effect' && item.effectId === 'writePageOutputs' && item.args.length === 4));
  assert.deepEqual(depart.page.onShow, welcome.page.onShow);
  assert.deepEqual(source, original);
});

test('无控件且禁用 Esc 的页面可由确认、计时、跳过或自动关闭完成，普通关闭仍需出口', () => {
  const project = fixture();
  const pageId = 'notice';
  project.ui.customPages.push({ id: pageId, name: '公告', modal: false, components: [], opening: { presentation: 'overlay', closeOnEscape: false } });
  addGameFlowStep(project, 'beforeTitle', { id: 'confirm', kind: 'page', pageId, completion: 'confirm' });
  addGameFlowStep(project, 'beforeTitle', { id: 'timed', kind: 'page', pageId, completion: 'auto', duration: .3, opening: { input: 'none' } });
  addGameFlowStep(project, 'beforeTitle', { id: 'skip', kind: 'page', pageId, allowSkip: true, opening: { input: 'none' } });
  addGameFlowStep(project, 'beforeTitle', { id: 'stuck', kind: 'page', pageId });
  addGameFlowStep(project, 'beforeTitle', { id: 'timeout', kind: 'page', pageId, opening: { autoClose: 2, input: 'none' } });
  addGameFlowStep(project, 'beforeTitle', { id: 'legacy', kind: 'page', pageId, wait: true, modal: true, completion: 'confirm' });
  const openingErrors = gameFlowDiagnostics(project).filter(issue => issue.code === 'gameFlow.beforeTitle');
  assert.deepEqual(openingErrors, []);
  const { book, diagnostics } = compileGodotStory(projectSchema.parse(project), { flowStart: 'launch' }, 'notice');
  assert.deepEqual(diagnostics.map(issue => issue.gameFlow), [{ phase: 'beforeTitle', stepId: 'stuck' }]);
  assert.match(diagnostics[0].message, /公告.*缺少可用的退出操作/);
  assert.deepEqual(book.startup?.beforeTitle.map(step => {
    assert.ok(step.kind === 'page');
    assert.equal(step.page.opening.presentation, 'overlay');
    assert.equal(step.page.opening.closeOnEscape, false);
    return [step.id, step.completion, step.allowSkip, step.page.opening.input, step.page.opening.autoClose];
  }), [
    ['confirm', 'confirm', false, 'controls', 0], ['timed', 'auto', false, 'none', 0], ['skip', 'close', true, 'none', 0],
    ['timeout', 'close', false, 'none', 2], ['legacy', 'confirm', false, 'block', 0],
  ]);
});

test('非等待页面、页面事件图和蓝图内打开页面分别定位到实际调用步骤', () => {
  const project = fixture();
  const page = createCustomUiPage(project, '开场页');
  const events = project.blueprints.find(graph => graph.uiPageId === page.id)!;
  const call = createPageCall(project, page.id, true, true);
  const step = addGameFlowStep(project, 'beforeTitle', { id: 'page', kind: 'page', pageId: page.id, name: page.name, wait: false });
  assert.ok(step.kind === 'page');
  const message = startupPageProblem(project, step);
  assert.equal(message, '启动流程只支持等待关闭的页面，请点击「改为等待关闭」。');
  assert.ok(gameFlowDiagnostics(project).some(issue => issue.gameFlow?.stepId === step.id && issue.message.endsWith(message)));
  addGameFlowStep(project, 'beforeTitle', { id: 'events', kind: 'blueprint', graphId: events.id });
  addGameFlowStep(project, 'beforeNewGame', { id: 'open', kind: 'blueprint', graphId: call.id });
  const { diagnostics, book } = compileGodotStory(project, { flowStart: 'launch' }, 'pages');
  assert.deepEqual(diagnostics.map(issue => issue.gameFlow), [
    { phase: 'beforeTitle', stepId: 'page' }, { phase: 'beforeTitle', stepId: 'events' }, { phase: 'beforeNewGame', stepId: 'open' },
  ]);
  assert.equal(diagnostics[0].message, '标题前流程「开场页」：' + message);
  assert.match(diagnostics[1].message, /页面事件图/);
  assert.match(diagnostics[2].message, /打开页面/);
  assert.equal(Object.hasOwn(book, 'startup'), false);
  assert.deepEqual(Object.values(book.pageCalls ?? {}).flatMap(pageCall => pageCall.variants), []);
  assert.deepEqual(compileGodotStory(project, { entryId: project.entryId }, 'direct').diagnostics, []);
});

test('两个开场入口都只覆盖本次的等待规则，纯展示页有可用的完成方式', () => {
  const project = fixture();
  const page = createCustomUiPage(project, '启航提示');
  page.opening = { ...uiPageOpeningPresets.hud.value, input: 'none' };
  const defaults = structuredClone(page.opening);
  const draft = newStartupPage(project, page.id);
  assert.equal(draft.completion, 'confirm');
  assert.equal(startupPageProblem(project, draft), undefined);
  assert.deepEqual(flowPageOpening(project, draft), { ...defaults, wait: true, lifetime: 'owner' });
  assert.deepEqual(startupPageOpening({ ...defaults, autoClose: 3 }), { ...defaults, wait: true, lifetime: 'owner', autoClose: 3 });
  assert.match(startupPageProblem(project, { ...draft, completion: 'close' })!, /不接收输入/);
  assert.deepEqual(page.opening, defaults);
  addGameFlowStep(project, 'beforeTitle', draft);
  page.opening = { ...uiPageOpeningPresets.notice.value };
  const timed = newStartupPage(project, page.id);
  assert.equal(timed.completion, 'close');
  assert.equal(startupPageProblem(project, timed), undefined);
  addGameFlowStep(project, 'beforeNewGame', timed);
  const story = compileGodotStory(projectSchema.parse(project), { flowStart: 'launch' }, 'opening');
  assert.deepEqual(story.diagnostics, []);
  const step = story.book.startup?.beforeNewGame[0];
  assert.ok(step?.kind === 'page');
  assert.deepEqual(step.page.opening, { ...uiPageOpeningPresets.notice.value, wait: true });
  assert.deepEqual(page.opening, uiPageOpeningPresets.notice.value);
});

test('标题前和新游戏前可按连线打开四种菜单，画廊素材独立于标题按钮', () => {
  const project = fixture();
  project.ui.components = [{ id: 'start_game', page: 'main', kind: 'button', action: 'start', text: '开始游戏', x: 0, y: .2, width: .2, height: .1 }];
  project.ui.pages = { gallery: { layout: 'custom' } };
  project.assets.push({ id: 'harbor', name: '港口', path: 'assets/harbor.png', kind: 'image' });
  insertUiObject(project, 'ui:gallery', 'galleryGrid', {
    name: '海图', x: 0, y: 0, width: 1, height: 1, list: { galleryGroups: [{ id: 'album', name: '港口', assetIds: ['harbor'] }] },
  });
  project.ui.pageVariables = { 'ui:gallery': [{ id: 'shows', name: '显示次数', type: 'number', initial: 0 }] };
  const graph = createUiEventGraph(project, 'ui:gallery', '打开海图');
  calculate(graph, graph.nodes[0], 'shows', 'add', 1, true);
  project.nodes.find(node => node.kind === 'passage')!.flowchart = { visible: true, name: '出港' };
  const phases = ['beforeTitle', 'beforeNewGame'] as const;
  const menus = { preferences: 'preferences', save: 'load', gallery: 'gallery', flowchart: 'flowchart' } as const;
  for (const phase of phases) for (const role of Object.keys(menus)) {
    const draft = newStartupPage(project, 'ui:' + role);
    assert.equal(draft.saveMode, role === 'save' ? 'load' : undefined);
    assert.equal(startupPageProblem(project, draft), undefined);
    addGameFlowStep(project, phase, { id: phase.toLowerCase() + '_' + role, ...draft });
  }
  const { book, diagnostics, media } = compileGodotStory(projectSchema.parse(project), { flowStart: 'launch' }, 'menus');
  assert.deepEqual(diagnostics, []);
  for (const phase of phases) assert.deepEqual(book.startup?.[phase], Object.entries(menus).map(([role, menu]) => ({
    id: phase.toLowerCase() + '_' + role, kind: 'menu', menu,
  })));
  assert.ok(!book.title?.items.some(item => item.action === 'gallery' || item.action === 'flowchart'));
  assert.equal(book.title?.gallery?.[0].variants[0].id, 'harbor');
  assert.equal(book.recordPages?.gallery?.onShow?.length, 1);
  assert.equal(book.recordPages?.gallery?.pageDefaults?.shows, 0);
  assert.ok(book.flowchart);
  assert.ok(media.get('harbor')?.galleryOnly);
  const direct = compileGodotStory(project, { entryId: project.entryId }, 'direct');
  assert.equal(direct.book.startup, undefined);
  assert.ok(!direct.media.has('harbor'));
});

test('开场按有效默认用途识别自定义页，显式接管输入，停用或失效时不误作普通页', () => {
  const project = fixture();
  const page = createCustomUiPage(project, '档案馆');
  const owner = page.components.find(component => component.objectRoot)!;
  addUiSystemPresenter(project, page.id, owner.id, 'save', false);
  assignSystemPage(project, 'save', page.id);
  page.opening = { ...uiPageOpeningPresets.hud.value };
  for (const pageId of [page.id, 'ui:save']) {
    const draft = newStartupPage(project, pageId);
    assert.equal(startupMenuForPage(project, pageId), 'load');
    assert.equal(startupPageProblem(project, draft), undefined);
    assert.deepEqual(flowPageOpening(project, draft), uiPageOpeningPresets.page.value);
    assert.match(startupPageProblem(project, { ...draft, cancel: 'title' })!, /系统菜单/);
    assert.match(startupPageProblem(project, { ...draft, completion: 'auto' })!, /系统菜单/);
    assert.match(startupPageProblem(project, { ...draft, allowSkip: true })!, /系统菜单/);
    assert.match(startupPageProblem(project, { ...draft, inputs: { test: true } })!, /输入参数/);
  }
  addGameFlowStep(project, 'beforeNewGame', { id: 'read', ...newStartupPage(project, page.id) });
  const story = compileGodotStory(project, { flowStart: 'title' }, 'title');
  assert.deepEqual(story.diagnostics, []);
  assert.deepEqual(story.book.startup?.beforeNewGame, [{ kind: 'menu', menu: 'load', id: 'read' }]);
  project.ui.disabledPages = ['save'];
  assert.equal(startupMenuForPage(project, 'ui:save'), undefined);
  assert.equal(startupMenuForPage(project, page.id), undefined);
  assert.ok(startupPageProblem(project, newStartupPage(project, page.id)));
  project.ui.disabledPages = [];
  project.ui.systemPageDefaults!.history = page.id;
  assert.equal(startupMenuForPage(project, page.id), undefined);
  assert.equal(startupMenuForPage(project, 'ui:save'), undefined);
  project.ui.systemPageDefaults = { save: 'missing' };
  assert.ok(startupPageProblem(project, newStartupPage(project, 'ui:save')));
});

test('两个阶段都拒绝保存进度，缺少菜单内容的诊断只指向实际经过的开场步骤', () => {
  const project = fixture();
  project.ui.pages = { gallery: { layout: 'custom' }, flowchart: { layout: 'custom' } };
  project.ui.components = [];
  for (const phase of ['beforeTitle', 'beforeNewGame'] as const) {
    const step = addGameFlowStep(project, phase, { ...newStartupPage(project, 'ui:save'), saveMode: 'save' });
    assert.ok(gameFlowDiagnostics(project).some(issue => issue.gameFlow?.stepId === step.id && /没有可保存/.test(issue.message)));
  }
  addGameFlowStep(project, 'beforeTitle', { id: 'gallery', ...newStartupPage(project, 'ui:gallery') });
  addGameFlowStep(project, 'beforeTitle', { id: 'chart', ...newStartupPage(project, 'ui:flowchart') });
  const launch = compileGodotStory(project, { flowStart: 'launch' }, 'launch');
  assert.equal(launch.diagnostics.filter(issue => /没有可保存/.test(issue.message)).length, 2);
  for (const id of ['gallery', 'chart']) assert.ok(launch.diagnostics.some(issue => issue.code === 'preview.godot.startup'
    && issue.gameFlow?.stepId === id && issue.gameFlow.phase === 'beforeTitle' && /没有可显示/.test(issue.message)));
  const title = compileGodotStory(project, { flowStart: 'title' }, 'title');
  assert.ok(!title.diagnostics.some(issue => issue.gameFlow?.phase === 'beforeTitle'));
  assert.deepEqual(compileGodotStory(project, {}, 'direct').diagnostics, []);
});

test('开场菜单缺少内容时编辑检查与编译给出同一修复提示，补齐图片后两处都恢复', () => {
  const project = fixture();
  project.ui.pages = { gallery: { layout: 'custom' }, flowchart: { layout: 'custom' } };
  project.ui.components = [];
  createGameFlowStep(project, { id: 'draft', ...newStartupPage(project, 'ui:gallery') });
  const issues = () => gameFlowDiagnostics(project).filter(issue => issue.code === 'gameFlow.menuContent');
  assert.deepEqual(issues(), []);
  addGameFlowStep(project, 'beforeTitle', { id: 'first', ...newStartupPage(project, 'ui:gallery') });
  addGameFlowStep(project, 'beforeNewGame', { id: 'second', ...newStartupPage(project, 'ui:gallery') });
  addGameFlowStep(project, 'beforeNewGame', { id: 'map', ...newStartupPage(project, 'ui:flowchart') });
  const compile = () => compileGodotStory(project, { flowStart: 'launch' }, 'menus');
  const original = structuredClone(project);
  const missing = issues();
  assert.deepEqual(missing.map(issue => issue.gameFlow), [
    { phase: 'beforeTitle', stepId: 'first' }, { phase: 'beforeNewGame', stepId: 'second' }, { phase: 'beforeNewGame', stepId: 'map' },
  ]);
  assert.match(missing[0].message, /画廊网格/);
  assert.match(missing[2].message, /玩家剧情图/);
  const compiled = compile();
  for (const issue of missing) {
    const related = compiled.diagnostics.find(item => item.gameFlow?.stepId === issue.gameFlow?.stepId);
    assert.ok(related?.message.endsWith(issue.message.split('：')[1]));
  }
  assert.deepEqual(project, original);
  insertUiObject(project, 'ui:gallery', 'galleryGrid', {
    name: '纪念册', x: 0, y: 0, width: 1, height: 1, list: { galleryGroups: [{ id: 'album', name: '航海', assetIds: ['harbor'] }] },
  });
  assert.match(issues()[0].message, /图片素材/);
  project.assets.push({ id: 'harbor', name: '港口', kind: 'image', path: 'assets/harbor.png' });
  assert.deepEqual(issues().map(issue => issue.gameFlow?.stepId), ['map']);
  assert.equal(compile().book.title?.gallery?.[0].variants[0].id, 'harbor');
  project.ui.pages = { gallery: { layout: 'custom' } };
  assert.deepEqual(issues(), []);
  assert.deepEqual(compile().diagnostics, []);
});

test('启动页面与编辑器共用系统用途、继承的等待方式和打开设置诊断', () => {
  const project = fixture();
  const system = createCustomUiPage(project, '航海日志');
  const owner = system.components.find(component => component.objectRoot)!;
  addUiSystemPresenter(project, system.id, owner.id, 'history', false);
  assignSystemPage(project, 'history', system.id);
  const page = createCustomUiPage(project, '开场选项');
  assert.match(startupPageTargetProblem(project, uiPage(project, system.id)!)!, /系统页面或模板/);
  assert.match(startupPageTargetProblem(project, uiPage(project, 'ui:history')!)!, /系统页面或模板/);
  assert.equal(startupPageTargetProblem(project, uiPage(project, page.id)!), undefined);
  page.opening = { wait: false };
  const pageId = page.id;
  const invalid = [
    addGameFlowStep(project, 'beforeTitle', { id: 'missing', kind: 'page', pageId: 'lost_page' }),
    addGameFlowStep(project, 'beforeTitle', { id: 'template', kind: 'page', pageId: 'ui:history' }),
    addGameFlowStep(project, 'beforeTitle', { id: 'system', kind: 'page', pageId: system.id }),
    addGameFlowStep(project, 'beforeTitle', { id: 'inherit', kind: 'page', pageId }),
    addGameFlowStep(project, 'beforeTitle', { id: 'lifetime', kind: 'page', pageId, opening: { wait: true, lifetime: 'game' } }),
    addGameFlowStep(project, 'beforeTitle', { id: 'passive', kind: 'page', pageId, opening: { wait: true, input: 'none' } }),
  ];
  const valid = addGameFlowStep(project, 'beforeTitle', { id: 'ready', kind: 'page', pageId, opening: { wait: true } });
  assert.ok(valid.kind === 'page');
  assert.equal(startupPageProblem(project, valid), undefined);
  assert.match(startupPageProblem(project, { ...valid, opening: { autoClose: -1 } })!, /打开设置无效/);
  const { book, diagnostics } = compileGodotStory(projectSchema.parse(project), { flowStart: 'launch' }, 'opening');
  assert.deepEqual(diagnostics.map(issue => issue.gameFlow), invalid.map(step => ({ phase: 'beforeTitle', stepId: step.id })));
  const messages = [/lost_page.*不存在/, /系统页面或模板.*对话历史/, /系统页面或模板.*航海日志/, /启动流程只支持等待关闭/, /跟随打开者/, /不接收输入/];
  invalid.forEach((step, index) => {
    assert.ok(step.kind === 'page');
    const message = startupPageProblem(project, step);
    assert.ok(message);
    assert.match(message, messages[index]);
    assert.ok(diagnostics[index].message.endsWith(message));
  });
  assert.deepEqual(book.startup?.beforeTitle.map(step => step.kind), ['page']);
});

test('启动页面输入和背景素材错误保留调用位置，后续有效页面仍能编译', () => {
  const project = fixture();
  const { id: pageId } = createCustomUiPage(project, '船票');
  project.ui.pageInterfaces = { [pageId]: { version: 1, outputs: [], inputs: [
    { id: 'seat', name: '座位', direction: 'input', dataType: 'number', required: true },
    { id: 'photo', name: '照片', direction: 'input', dataType: 'asset', required: false },
  ] } };
  const broken = createCustomUiPage(project, '背景缺失');
  broken.backgroundId = 'missing_background';
  addGameFlowStep(project, 'beforeNewGame', { id: 'required', kind: 'page', pageId });
  addGameFlowStep(project, 'beforeNewGame', { id: 'type', kind: 'page', pageId, inputs: { seat: false } });
  addGameFlowStep(project, 'beforeNewGame', { id: 'stale', kind: 'page', pageId, inputs: { seat: 1, removed: 2 } });
  addGameFlowStep(project, 'beforeNewGame', { id: 'asset', kind: 'page', pageId, inputs: { seat: 1, photo: 'missing_photo' } });
  addGameFlowStep(project, 'beforeNewGame', { id: 'background', kind: 'page', pageId: broken.id });
  addGameFlowStep(project, 'beforeNewGame', { id: 'valid', kind: 'page', pageId, inputs: { seat: 0 } });
  const { book, diagnostics } = compileGodotStory(projectSchema.parse(project), { flowStart: 'title' }, 'inputs');
  assert.ok(diagnostics.every(issue => issue.code === 'preview.godot.startup' && issue.severity === 'error'));
  assert.deepEqual(diagnostics.map(issue => issue.gameFlow), ['required', 'type', 'stale', 'asset', 'background'].map(stepId => ({ phase: 'beforeNewGame', stepId })));
  const messages = [/缺少页面输入.*座位/, /座位.*类型不匹配/, /定义已不存在.*removed/, /照片.*不存在/, /missing_background.*不存在/];
  messages.forEach((pattern, index) => assert.match(diagnostics[index].message, pattern));
  assert.deepEqual(diagnostics.slice(3).map(issue => issue.assetId), ['missing_photo', 'missing_background']);
  assert.deepEqual(book.startup?.beforeNewGame.map(step => step.kind === 'page' && step.id), ['valid']);
});

function startupStoryFixture() {
  const project = fixture();
  const mainIds = project.nodes.map(node => node.id);
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const page = createCustomUiPage(project, '航前准备');
  const pageId = page.id;
  const dialoguePageId = 'log_paper';
  project.ui.customPages.push({ id: dialoguePageId, name: '日志纸页', modal: true, components: [
    { id: 'log_body', page: 'custom', kind: 'text', binding: 'dialogue', text: '', x: .1, y: .7, width: .8, height: .2 },
  ] });
  project.ui.pageInterfaces = { [pageId]: { version: 1, outputs: [], inputs: [
    { id: 'read', name: '查阅日志', direction: 'input', dataType: 'boolean', required: true },
    { id: 'log', name: '航海日志', direction: 'input', dataType: 'story', required: true },
    { id: 'report', name: '海况报告', direction: 'input', dataType: 'story', required: true },
  ] } };
  const steps = [
    { phase: 'beforeTitle', id: 'welcome', inputs: { read: true, log: 'old_log', report: 'tide' } },
    { phase: 'beforeNewGame', id: 'prepare', inputs: { read: false, log: 'new_log', report: 'wind' } },
  ] as const;
  const addPassage = (id: string, text: string, next = passage.next) => {
    project.nodes.push({ ...passage, id, name: text, next, lines: [{ id: `line_${id}`, text, actions: [] }] });
  };
  project.nodes.push({ id: 'back_to_page', kind: 'return', name: '返回航前准备', sceneId: passage.sceneId, x: 580, y: 360 });
  addPassage('shore', '沿岸航行');
  addPassage('ocean', '驶向远洋');
  for (const { phase, id, inputs } of steps) {
    addPassage(inputs.log, '查阅航海日志', 'back_to_page');
    addPassage(inputs.report, '收听海况报告', 'back_to_page');
    addGameFlowStep(project, phase, { id, kind: 'page', pageId, inputs, opening: { closeOnEscape: false } });
  }

  const graph = project.blueprints.find(item => item.uiPageId === pageId)!;
  const click = graph.nodes.find(node => node.type === 'eventClick')!;
  const input = blueprintNodeDefaults('getPageInput');
  input.properties = { pageId, parameterId: 'report' };
  const report = blueprintNodeDefaults('playStory');
  report.properties.mode = 'call';
  const depart = blueprintNodeDefaults('playStory');
  depart.properties.nodeId = 'ocean';
  depart.properties.entryTransition = JSON.stringify({ mode: 'fade', duration: .6, color: color.color });
  graph.nodes.push(input, report, depart);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, click.id, 'exec', report.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, input.id, 'value', report.id, 'nodeId'), undefined);
  assert.equal(connectBlueprintPins(graph, report.id, 'exec_out', depart.id, 'exec_in'), undefined);

  page.components.push({ id: 'log_button', page: 'custom', kind: 'button', text: '查看航线', x: .4, y: .45, width: .2, height: .1 });
  updateUiButtonClickPlan(project, pageId, 'log_button', plan => {
    plan.steps = [{
      id: 'route', kind: 'condition', condition: { version: 1, type: 'boolean', base: { kind: 'pageInput', pageId, parameterId: 'read' } },
      branches: [
        { value: true, steps: [
          { id: 'read_log', kind: 'playStory', mode: 'call', dialoguePageId, transition: { ...dissolve, color: color.color },
            target: { version: 1, type: 'story', base: { kind: 'pageInput', pageId, parameterId: 'log' } } },
          { id: 'finish_reading', kind: 'stop' },
        ] },
        { value: false, steps: [
          { id: 'sail', kind: 'playStory', mode: 'jump', entry: { kind: 'passage', id: 'shore' } },
          { id: 'after_jump', kind: 'stop' },
        ] },
      ],
    }];
  });
  return {
    project: projectSchema.parse(project), steps, pageId, dialoguePageId, mainIds,
    eventButtonId: click.properties.componentId, graphId: graph.id,
  };
}

test('标题前和新游戏前复用同一页面，点击分支和页面蓝图分别编译本次剧情输入、调用返回和直接跳转', () => {
  const { project, steps, pageId, dialoguePageId, eventButtonId } = startupStoryFixture();
  const { book, diagnostics } = compileGodotStory(project, { flowStart: 'launch' }, 'startup-story');
  assert.deepEqual(diagnostics, []);
  for (const { phase, id, inputs } of steps) {
    const step = book.startup?.[phase][0];
    assert.ok(step?.kind === 'page');
    assert.equal(step.id, id);
    assert.equal(step.page.pageId, pageId);
    assert.deepEqual(step.page.inputs, inputs);
    const { layers, playbacks } = step.page;
    assert.ok(playbacks);
    assert.equal(playbacks.length, 4);
    const route = layers.find(layer => layer.id === 'log_button')?.button?.clickPlan?.steps[0];
    assert.ok(route?.kind === 'condition');
    assert.equal(route.value.initial, inputs.read);
    const read = route.branches.find(branch => branch.value)?.steps;
    const sail = route.branches.find(branch => !branch.value)?.steps;
    assert.ok(read?.[0]?.kind === 'story' && sail?.[0]?.kind === 'story');
    assert.deepEqual(read.map(item => item.kind), ['story', 'stop']);
    assert.deepEqual(sail.map(item => item.kind), ['story']);
    assert.deepEqual(playbacks[read[0].playback], { target: inputs.log, mode: 'call', unified: false, dialoguePageId, transition: dissolve });
    assert.deepEqual(playbacks[sail[0].playback], { target: 'shore', mode: 'jump', unified: true });

    const entry = layers.find(layer => layer.id === eventButtonId)?.button?.events?.[0];
    assert.ok(entry !== undefined);
    const blocks = book.uiEvents!.entries[entry].blocks;
    const call = blocks.flatMap(block => block.statements).find(item => item.kind === 'suspend' && item.resumeTarget);
    assert.ok(call?.kind === 'suspend' && call.suspendKind === 'story' && call.resumeTarget);
    const jump = blocks.find(block => block.id === call.resumeTarget)?.statements.find(item => item.kind === 'suspend');
    assert.ok(jump?.kind === 'suspend' && jump.suspendKind === 'story');
    assert.equal(jump.resumeTarget, undefined);
    const report = playbacks.findIndex(play => play.target === inputs.report);
    const depart = playbacks.findIndex(play => play.target === 'ocean');
    assert.deepEqual(call.payload, { owner: pageId, playback: report });
    assert.deepEqual(jump.payload, { owner: pageId, playback: depart });
    assert.deepEqual(playbacks[report], { target: inputs.report, mode: 'call', unified: true });
    assert.deepEqual(playbacks[depart], { target: 'ocean', mode: 'jump', unified: true,
      transition: { mode: 'color', color: color.color, outDuration: .3, hold: 0, inDuration: .3 } });
    for (const target of [inputs.log, inputs.report, 'shore', 'ocean']) assert.equal(book.nodes[target]?.kind, 'passage', target);
  }
  assert.equal(book.nodes.back_to_page?.kind, 'return');
  const dialogue = book.ui.dialogues?.[dialoguePageId];
  assert.equal(dialogue?.pageId, dialoguePageId);
  assert.ok(dialogue?.layers.some(layer => layer.id === 'log_body' && layer.binding === 'dialogue'));
});

test('点击步骤或页面蓝图的剧情目标失效时，错误分别定位到两个阶段的启动节点', () => {
  for (const target of ['shore', 'ocean']) {
    const { project, steps } = startupStoryFixture();
    project.nodes = project.nodes.filter(node => node.id !== target);
    const { book, diagnostics } = compileGodotStory(project, { flowStart: 'launch' }, target);
    assert.deepEqual(diagnostics.map(issue => issue.gameFlow), steps.map(({ phase, id }) => ({ phase, stepId: id })));
    for (const issue of diagnostics) {
      assert.equal(issue.code, 'preview.godot.startup');
      assert.equal(issue.severity, 'error');
      assert.match(issue.message, /航前准备.*剧情段落不存在/);
    }
    assert.equal(book.startup, undefined);
  }
});

test('同页仅标题前的剧情输入失效时，新游戏前仍能进入本次指定的剧情', () => {
  const { project, steps: [welcome, prepare] } = startupStoryFixture();
  project.nodes = project.nodes.filter(node => node.id !== welcome.inputs.log);
  const { book, diagnostics } = compileGodotStory(project, { flowStart: 'launch' }, 'missing-log');
  assert.deepEqual(diagnostics.map(issue => issue.gameFlow), [{ phase: welcome.phase, stepId: welcome.id }]);
  assert.equal(diagnostics[0].code, 'preview.godot.startup');
  assert.match(diagnostics[0].message, /航海日志.*剧情段落不存在/);
  assert.deepEqual(book.startup?.beforeTitle, []);
  const step = book.startup?.beforeNewGame[0];
  assert.ok(step?.kind === 'page' && step.id === prepare.id);
  assert.ok(step.page.playbacks?.some(play => play.target === prepare.inputs.log));
  assert.equal(book.nodes[prepare.inputs.log]?.kind, 'passage');
  assert.equal(book.nodes[welcome.inputs.report], undefined);
});

test('直达主线时跳过启动页面及其独有的剧情、对白页和事件图', () => {
  const { project, mainIds, dialoguePageId, graphId } = startupStoryFixture();
  const { book, diagnostics } = compileGodotStory(project, { entryId: project.entryId }, 'direct');
  assert.deepEqual(diagnostics, []);
  assert.equal(book.startup, undefined);
  assert.deepEqual(new Set(Object.keys(book.nodes)), new Set(mainIds));
  assert.equal(book.ui.dialogues?.[dialoguePageId], undefined);
  assert.ok(!book.uiEvents?.entries.some(entry => entry.graphId === graphId));
});

test('蓝图库的图结构错误保留实际调用步骤，后续可执行的蓝图照常编译', () => {
  const project = fixture();
  const broken = createBlueprintGraph('function', '丢失引脚');
  broken.nodes[0].pins = [];
  const valid = createBlueprintGraph('function', '正常入口');
  addProjectGraphs(project, broken, valid);
  addGameFlowStep(project, 'beforeTitle', { id: 'broken', kind: 'blueprint', graphId: broken.id });
  addGameFlowStep(project, 'beforeTitle', { id: 'ready', kind: 'blueprint', graphId: valid.id, inputs: {} });
  const { book, diagnostics } = compileGodotStory(project, { flowStart: 'launch' }, 'lowering');
  assert.deepEqual(diagnostics.map(issue => issue.gameFlow), [{ phase: 'beforeTitle', stepId: 'broken' }]);
  assert.match(diagnostics[0].message, /丢失引脚.*缺少声明引脚.*exec/);
  assert.deepEqual(Object.keys(book.programs), [valid.id]);
  assert.deepEqual(book.startup?.beforeTitle, [{ id: 'ready', kind: 'blueprint', blueprintId: valid.id, inputs: {}, allowSkip: false }]);
});

test('蓝图按步骤校验入口、执行环境和每次调用的输入，错误不会屏蔽同图的有效调用', () => {
  const project = fixture();
  const empty = createBlueprintGraph('function', '无入口');
  empty.nodes = [];
  const duplicate = createBlueprintGraph('function', '重复入口');
  duplicate.nodes.push(blueprintNodeDefaults('event'));
  const dialogue = createBlueprintGraph('function', '台词效果');
  dialogue.requiredCapabilities = ['dialogue'];
  const graph = createBlueprintGraph('function', '准备');
  graph.exposedInputs.push({ ...blueprintPin('count', '次数', 'input', 'number'), required: true },
    blueprintPin('movie', '片头', 'input', 'asset', 'opening'));
  addProjectGraphs(project, empty, duplicate, dialogue, graph);
  for (const [id, graphId] of [['lost', 'missing'], ['empty', empty.id], ['duplicate', duplicate.id], ['dialogue', dialogue.id]]) {
    addGameFlowStep(project, 'beforeTitle', { id, kind: 'blueprint', graphId });
  }
  addGameFlowStep(project, 'beforeNewGame', { id: 'required', kind: 'blueprint', graphId: graph.id });
  addGameFlowStep(project, 'beforeNewGame', { id: 'type', kind: 'blueprint', graphId: graph.id, inputs: { count: false } });
  addGameFlowStep(project, 'beforeNewGame', { id: 'unknown', kind: 'blueprint', graphId: graph.id, inputs: { count: 0, stale: 1 } });
  addGameFlowStep(project, 'beforeNewGame', { id: 'asset', kind: 'blueprint', graphId: graph.id, inputs: { count: 0, movie: 'missing_clip' } });
  addGameFlowStep(project, 'beforeNewGame', { id: 'valid', kind: 'blueprint', graphId: graph.id, inputs: { count: 0 } });
  const { diagnostics, book } = compileGodotStory(project, { flowStart: 'launch' }, 'invalid');
  assert.ok(diagnostics.every(issue => issue.code === 'preview.godot.startup' && issue.severity === 'error'));
  assert.deepEqual(diagnostics.map(issue => issue.gameFlow), [
    ...['lost', 'empty', 'duplicate', 'dialogue'].map(stepId => ({ phase: 'beforeTitle', stepId })),
    ...['required', 'type', 'unknown', 'asset'].map(stepId => ({ phase: 'beforeNewGame', stepId })),
  ]);
  const messages = [/missing.*不存在/, /无入口.*唯一/, /重复入口.*唯一/, /当前台词/, /缺少输入.*次数/, /次数.*数值/, /没有声明.*stale/, /片头.*素材/];
  messages.forEach((pattern, index) => assert.match(diagnostics[index].message, pattern));
  assert.equal(diagnostics[7].assetId, 'missing_clip');
  assert.deepEqual(book.startup?.beforeNewGame, [{ id: 'valid', kind: 'blueprint', blueprintId: graph.id, inputs: { count: 0 }, allowSkip: false }]);
});

test('断线和循环定位到停止的出口，未连接出口的过渡不执行', () => {
  const project = fixture();
  const clip = flowStepNodeId('clip');
  project.gameFlow = gameFlowSchema.parse({
    schemaVersion: 1, beforeTitle: {}, beforeNewGame: [{ id: 'clip', kind: 'video', assetId: 'opening' }],
    connections: { [flowNodeIds.newGame]: clip, [clip]: clip },
    transitions: { [flowNodeIds.launch]: color, [flowNodeIds.newGame]: dissolve, [clip]: color },
  });
  const { diagnostics, book } = compileGodotStory(project, { flowStart: 'launch' }, 'broken');
  assert.deepEqual(diagnostics.map(issue => issue.gameFlow), [{ phase: 'beforeTitle' }, { phase: 'beforeNewGame', stepId: 'clip' }]);
  assert.match(diagnostics[0].message, /入口.*未连接到标题/);
  assert.match(diagnostics[1].message, /未连接到故事入口.*循环/);
  assert.deepEqual(book.startup?.beforeTitle, []);
  assert.deepEqual(book.startup?.beforeNewGame, [
    { kind: 'transition', transition: dissolve }, { id: 'clip', kind: 'video', assetId: 'opening', allowSkip: false },
  ]);
});

test('只诊断实际经过的无效过渡，入口和步骤出口分别定位', () => {
  const project = fixture();
  addGameFlowStep(project, 'beforeNewGame', { id: 'scene', kind: 'video', assetId: 'prologue' });
  const invalid = { ...dissolve, duration: -1 };
  project.gameFlow!.transitions = { [flowNodeIds.launch]: invalid, [flowStepNodeId('scene')]: invalid, [flowNodeIds.title]: invalid };
  const title = compileGodotStory(project, { flowStart: 'title' }, 'title');
  assert.deepEqual(title.diagnostics.map(issue => issue.gameFlow), [{ phase: 'beforeNewGame', stepId: 'scene' }]);
  assert.deepEqual(title.book.startup?.beforeNewGame, [{ id: 'scene', kind: 'video', assetId: 'prologue', allowSkip: false }]);
  const launch = compileGodotStory(project, { flowStart: 'launch' }, 'launch');
  assert.deepEqual(launch.diagnostics.map(issue => issue.gameFlow), [{ phase: 'beforeTitle' }, { phase: 'beforeNewGame', stepId: 'scene' }]);
  assert.ok(launch.diagnostics.every(issue => issue.message.includes('过渡设置无效')));
});
