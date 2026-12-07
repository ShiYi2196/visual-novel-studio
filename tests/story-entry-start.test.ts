import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, blueprintPin, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { blueprintExecutionOutputs } from '../src/core/blueprint-execution-ports';
import { validateBlueprints } from '../src/core/blueprint-validation';
import { createProject, projectSchema } from '../src/core/model';
import { newGameInitialValues, newGameNodeOptions, newGameProblems } from '../src/core/new-game';
import { newGameOptionsSchema } from '../src/core/new-game-schema';
import { previewActionContext, previewActionRunner } from '../src/core/preview-actions';
import { storyEntryProjectFormat, withAuthorWorkflowFormat } from '../src/core/project-format';
import { projectReferences, rewriteScopedProjectIdentity } from '../src/core/project-references';
import { resolveStoryEntry, setStoryEntryTarget } from '../src/core/story-entry';
import { appendUiButtonClickStep } from '../src/core/ui-click-steps-authoring';
import { uiButtonClickPlan } from '../src/core/ui-click-steps';
import { uiFlowTargetKey, uiFlowTargetName, uiPageFlowEvents } from '../src/core/ui-page-flow';
import { uiStoryPlaybackDeletionProblem } from '../src/core/ui-story-playback-target';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { compileProject } from '../src/runtime/compiler';
import { storyEntryExpression } from '../src/runtime/new-game-runtime';
import { storyEntryStartFixture, storyEntryStartIds } from './fixtures/story-entry-start';
import { uiStoryPlaybackFixture } from './fixtures/ui-story-playback';
import { validateProject } from '../src/core/validate';

test('明确的新游戏和剧情调用入口参与可达性检查，真正孤立的段落仍提示', () => {
  const project = storyEntryStartFixture();
  assert.deepEqual(validateProject(project), []);
  const passage = project.nodes.find(node => node.id === 'main_passage')!;
  assert.ok(passage.kind === 'passage');
  project.nodes.push({ ...structuredClone(passage), id: 'unrelated_passage', name: '未接入的内容', lines: [{ id: 'unrelated_line', text: '未接入。', actions: [] }] });
  const diagnostics = validateProject(project);
  assert.deepEqual(diagnostics.filter(issue => issue.severity === 'error'), []);
  assert.deepEqual(diagnostics.filter(issue => issue.code === 'unreachable-node').map(issue => issue.nodeId), ['unrelated_passage']);
});

test('目录目标只解析实际首个入口；空首小章节、多个开始与删除不会静默落到其他位置', () => {
  const project = storyEntryStartFixture();
  assert.equal(resolveStoryEntry(project, { kind: 'chapter', id: 'side_chapter' }).node?.id, 'side_begin');
  assert.equal(resolveStoryEntry(project, { kind: 'scene', id: 'side_scene' }).node?.id, 'side_begin');
  assert.equal(resolveStoryEntry(project, { kind: 'passage', id: 'side_passage' }).node?.id, 'side_passage');
  assert.ok(resolveStoryEntry(project, { kind: 'passage', id: 'side_begin' }).problem);
  project.scenes.unshift({ id: 'empty_first', name: '未写的小章节', chapterId: 'side_chapter' });
  assert.match(resolveStoryEntry(project, { kind: 'chapter', id: 'side_chapter' }).problem ?? '', /没有开始节点/);
  project.scenes.shift();
  const start = project.nodes.find(node => node.id === 'side_begin')!;
  project.nodes.push({ ...start, id: 'ambiguous_start' });
  assert.match(resolveStoryEntry(project, { kind: 'scene', id: 'side_scene' }).problem ?? '', /多个开始/);
  assert.ok(resolveStoryEntry(project, { kind: 'chapter', id: 'missing' }).problem);
});

test('新节点默认跳转，调用才有返回后继续，旧节点原样保留且只按实际新能力升45', () => {
  const legacy = uiStoryPlaybackFixture();
  assert.equal(withAuthorWorkflowFormat(legacy).schemaVersion, 28);
  assert.equal(projectSchema.safeParse(legacy).success, true);
  const project = createProject(), graph = createBlueprintGraph('function', '统一入口');
  project.blueprints.push(graph);
  const enter = blueprintNodeDefaults('playStory');
  setStoryEntryTarget(enter, { kind: 'chapter', id: project.chapters[0].id }); graph.nodes.push(enter);
  synchronizeBlueprintSignatures(project);
  assert.equal(enter.properties.mode, 'jump'); assert.deepEqual(blueprintExecutionOutputs(enter), []);
  enter.properties.mode = 'call'; synchronizeBlueprintSignatures(project);
  assert.equal(enter.pins.find(pin => pin.id === 'exec_out')?.name, '返回后继续');
  assert.equal(withAuthorWorkflowFormat(project).schemaVersion, storyEntryProjectFormat);
  graph.nodes = graph.nodes.filter(node => node.id !== enter.id);
  assert.equal(withAuthorWorkflowFormat(project).schemaVersion, 1);
  graph.nodes.push(blueprintNodeDefaults('startGame'));
  assert.equal(withAuthorWorkflowFormat(project).schemaVersion, 45);
});

test('初始化输入以新契约校验；错误类型、旧实例对象及伪装为任意值的对象均拒绝', () => {
  const project = storyEntryStartFixture(), graph = project.blueprints.find(graph => graph.id === storyEntryStartIds.initializer)!;
  assert.deepEqual(newGameProblems(project, { graphId: graph.id, inputs: { seed: 9, nickname: '番外', hard: false } }), []);
  assert.ok(newGameProblems(project, { graphId: graph.id, inputs: { seed: '9' } }).some(message => message.includes('类型不符')));
  assert.ok(newGameProblems(project, { inputs: { seed: 1 } }).length);
  assert.ok(newGameProblems(project, { graphId: 'missing' }).length);
  graph.exposedInputs.push(blueprintPin('object', '旧对象', 'input', 'uiObject'));
  assert.ok(newGameProblems(project, { graphId: graph.id }, new Set(['object'])).some(message => message.includes('旧实例')));
  graph.exposedInputs.pop();
  graph.exposedInputs.push(blueprintPin('transform', '变换', 'input', 'uiTransform', { x: 20, scaleX: 1.2 }));
  const values = newGameInitialValues(project, { graphId: graph.id, inputs: { hard: false, nickname: '' } });
  assert.equal(values.hard, false); assert.equal(values.nickname, ''); assert.deepEqual(values.transform, { x: 20, scaleX: 1.2 });
  assert.notEqual(values.transform, graph.exposedInputs.at(-1)!.defaultValue);
  assert.equal(newGameOptionsSchema.safeParse({ graphId: graph.id, inputs: { object: { pageId: 'ui:main', instance: 4, objectId: 'button' } } }).success, false);
});

test('新游戏输入、目标、转场在按钮追加操作、引用改名和蓝图输入改名时完整保留', () => {
  const project = storyEntryStartFixture(), before = structuredClone(project.ui.components.find(component => component.id === 'title_main')!.newGame);
  appendUiButtonClickStep(project, 'ui:main', 'title_main', { id: 'unused_after_start', kind: 'stop' });
  const button = project.ui.components.find(component => component.id === 'title_main')!, plan = uiButtonClickPlan(project.ui, button)!.plan!;
  const first = plan.steps[0]; assert.ok(first.kind === 'builtin'); assert.deepEqual(first.newGame, before);
  const renamed = rewriteScopedProjectIdentity(project, { kind: 'chapter', id: 'main_chapter' }, 'renamed_main');
  const firstRenamed = renamed.ui.clickPlans!.find(candidate => candidate.id === plan.id)!.steps[0];
  assert.ok(firstRenamed.kind === 'builtin'); assert.equal(firstRenamed.newGame?.target?.id, 'renamed_main');
  const rewritten = rewriteScopedProjectIdentity(renamed, { kind: 'graphInput', id: 'seed', owner: { kind: 'graph', id: storyEntryStartIds.initializer } }, 'coins_input');
  const configured = rewritten.ui.clickPlans!.find(candidate => candidate.id === plan.id)!.steps[0];
  assert.ok(configured.kind === 'builtin'); assert.equal(configured.newGame?.inputs?.coins_input, 42);
  const start = rewritten.blueprints.find(graph => graph.id === storyEntryStartIds.titleGraph)!.nodes.find(node => node.id === storyEntryStartIds.startNode)!;
  assert.ok(start.pins.some(pin => pin.id === 'arg_coins_input'));
  assert.ok(rewritten.blueprints.find(graph => graph.id === storyEntryStartIds.titleGraph)!.links.some(link => link.toNodeId === start.id && link.toPinId === 'arg_coins_input'));
  assert.ok(projectReferences(rewritten).some(reference => reference.kind === 'graph' && reference.id === storyEntryStartIds.initializer && reference.path.includes('newGame')));
  assert.match(uiStoryPlaybackDeletionProblem(rewritten, new Set(['main_begin'])) ?? '', /引用/);
});

test('蓝图开始游戏预演完整传递变换和空值，不把结构化输入变成标量', () => {
  const project = storyEntryStartFixture(), initializer = project.blueprints.find(graph => graph.id === storyEntryStartIds.initializer)!;
  initializer.exposedInputs.push(blueprintPin('transform', '界面变换', 'input', 'uiTransform', { x: 20, scaleX: 1.2 }));
  const graph = project.blueprints.find(graph => graph.id === storyEntryStartIds.titleGraph)!, start = graph.nodes.find(node => node.type === 'startGame')!;
  start.properties.arg_nickname = ''; start.properties.arg_hard = false;
  synchronizeBlueprintSignatures(project);
  const context = previewActionContext(project), runner = previewActionRunner(project, [{ kind: 'blueprint', blueprintId: graph.id }], context);
  const request = runner.iterator.next();
  assert.equal(request.done, false); assert.equal(request.value?.kind, 'startGame');
  if (request.value?.kind !== 'startGame') assert.fail('应生成开始新游戏请求。');
  assert.deepEqual(request.value.options.inputs?.transform, { x: 20, scaleX: 1.2 });
  assert.equal(request.value.options.inputs?.nickname, ''); assert.equal(request.value.options.inputs?.hard, false);
  assert.equal(context.incomplete, false);
  runner.iterator.return();
});

test('按钮、点击操作与蓝图的流程出口显示各自初始化蓝图和真实目标', () => {
  const project = storyEntryStartFixture();
  const targetFor = (id: string) => uiPageFlowEvents(project, 'ui:main').find(event => event.componentId === id)!.routes.find(route => route.target.kind === 'system' && route.target.action === 'start')!.target;
  assert.match(uiFlowTargetName(project, targetFor('title_default')), /作品新游戏前流程 → 主线入口/);
  assert.match(uiFlowTargetName(project, targetFor('title_main')), /本局初始化 → 主线入口/);
  assert.match(uiFlowTargetName(project, targetFor('title_side')), /本局初始化 → 番外入口/);
  assert.match(uiFlowTargetName(project, targetFor('title_blueprint')), /本局初始化 → 番外入口/);
  assert.notEqual(uiFlowTargetKey(targetFor('title_main')), uiFlowTargetKey(targetFor('title_side')));
  appendUiButtonClickStep(project, 'ui:main', 'title_main', { id: 'after_start', kind: 'stop' });
  assert.match(uiFlowTargetName(project, targetFor('title_main')), /本局初始化 → 主线入口/);
});

for (const [button, nodeId, coins, name, hard, defaultCount, customCount] of [
  ['title_default', 'main_passage', 7, '设计初值', false, 1, 0],
  ['title_main', 'main_passage', 42, '主线入口', true, 0, 1],
  ['title_side', 'side_passage', 88, '番外入口', false, 0, 1],
  ['title_blueprint', 'side_passage', 99, '蓝图入口', false, 0, 1],
  ['title_enter', 'main_passage', 7, '设计初值', false, 1, 0],
] as const) test(`${button}在新一局默认重置之后初始化，覆盖流程只执行一次`, () => {
  const project = storyEntryStartFixture(), snapshot = structuredClone(project);
  const result = previewUiLogic(project, project.ui.components.filter(component => component.page === 'main'), 'ui:main', { coins: 999 }, [{ kind: 'click', componentId: button }], { host: 'title' });
  assert.equal(result.storyPlayback?.nodeId, nodeId); assert.equal(result.variables.coins, coins); assert.equal(result.variables.player_name, name); assert.equal(result.variables.hard_mode, hard);
  assert.equal(result.variables.default_count, defaultCount); assert.equal(result.variables.custom_count, customCount); assert.equal(result.variables.old_stack, 0);
  if (customCount) assert.equal(result.variables.reset_observed, 7);
  assert.equal(result.incomplete, false); assert.deepEqual(project, snapshot);
});

test('新调用不在一句、段尾或跨章返回；结束才继续，跳转和重复新游戏丢弃原调用', () => {
  const project = storyEntryStartFixture(), components = project.ui.components.filter(component => component.page === 'main');
  const events: UiPreviewEvent[] = [{ kind: 'click', componentId: 'title_main' }];
  const state = () => previewUiLogic(project, components, 'ui:main', {}, events, { host: 'title' });
  events.push({ kind: 'click', componentId: 'call_side' });
  let view = state(); assert.equal(view.storyData.dialogue, '番外第一句。'); assert.equal(view.variables.coins, 42);
  for (const text of ['番外第二句。', '跨章后仍在调用中。']) {
    events.push({ kind: 'storyAdvance', pageInstance: view.storyPlayback!.pageInstance }); view = state();
    assert.equal(view.storyData.dialogue, text); assert.equal(view.variables.after_call, 0);
  }
  events.push({ kind: 'storyAdvance', pageInstance: view.storyPlayback!.pageInstance }); view = state();
  assert.equal(view.storyData.dialogue, '主线第一句。'); assert.equal(view.variables.after_call, 1);
  const oldInstance = view.storyPlayback!.pageInstance;
  events.push({ kind: 'click', componentId: 'restart_main', pageInstance: oldInstance }, { kind: 'click', componentId: 'restart_main', pageInstance: oldInstance }); view = state();
  assert.equal(view.variables.coins, 51); assert.equal(view.variables.reset_observed, 7); assert.equal(view.variables.custom_count, 2); assert.equal(view.variables.after_call, 0);
  events.push({ kind: 'click', componentId: 'jump_side' }); view = state();
  assert.equal(view.storyData.dialogue, '番外第一句。'); assert.equal(view.variables.coins, 51);
  for (let index = 0; index < 3; index++) { events.push({ kind: 'storyAdvance', pageInstance: view.storyPlayback!.pageInstance }); view = state(); }
  assert.equal(view.variables.after_call, 0); assert.equal(view.storyPlayback, undefined);
});

test('无效目标拒绝在重置前，旧调用与转场仍有清晰诊断', () => {
  const project = storyEntryStartFixture(), main = project.ui.components.find(component => component.id === 'title_main')!;
  main.newGame!.target = { kind: 'chapter', id: 'deleted' };
  const view = previewUiLogic(project, project.ui.components.filter(component => component.page === 'main'), 'ui:main', { coins: 123 }, [{ kind: 'click', componentId: main.id }], { host: 'title' });
  assert.equal(view.variables.coins, 123); assert.equal(view.variables.custom_count, 0); assert.equal(view.pageId, 'ui:main');
  const graph = project.blueprints.find(graph => graph.id === storyEntryStartIds.titleGraph)!, start = graph.nodes.find(node => node.type === 'startGame')!;
  start.properties.entryTransition = '{"mode":"unexpected"}';
  assert.ok(validateBlueprints(project).some(issue => issue.nodeId === start.id && issue.message.includes('转场配置无效')));
  start.properties.entryTransition = '{"mode":"fade","duration":0.3,"color":"#000000"}';
  assert.equal(newGameNodeOptions(start).transition?.duration, .3);
  const dynamic = blueprintNodeDefaults('playStory');
  assert.equal(storyEntryExpression(dynamic, () => 'dynamic_story()'), 'vn_story_entry_node("passage", dynamic_story())');
});

test('生成运行时使用真正新上下文和session一次性传值，重置只针对本局作者参数', () => {
  const project = storyEntryStartFixture(), compiled = compileProject(project);
  assert.deepEqual(compiled.diagnostics.filter(issue => issue.severity === 'error'), []);
  const source = compiled.files['game/story.rpy'];
  assert.match(source, /renpy\.full_restart\(transition=None, label="start", target="start"\)/);
  assert.match(source, /renpy\.session\.pop\(vn_new_game_key, None\)/);
  assert.doesNotMatch(source, /persistent\.[^\n]*(?:new_game_request|new_game_key)/);
  const start = source.slice(source.indexOf('label start:'), source.indexOf('label vn_node_'));
  assert.ok(start.indexOf('$ vn_var_coins = 7') < start.indexOf('call vn_new_game_initialize'));
  assert.equal(start.match(/call vn_game_flow_before_new_game/g)?.length, 1);
  assert.doesNotMatch(start, /persistent\.vn_var_(?:default_count|custom_count)\s*=/);
  assert.match(source, /def vn_story_return_at_end\(\):/);
  assert.match(source, /if vn_story_return_at_end\(\):\n        return/);
  assert.match(Object.values(compiled.files).join('\n'), /VnStartGame\(/);
});
