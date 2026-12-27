import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import type { NewGameOptions } from '../src/core/new-game-schema';
import { uiButtonClickPlan, uiClickPlanRows } from '../src/core/ui-click-plan-structure';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { godotNewGame } from '../src/runtime/godot-new-game';
import { compileGodotStory } from '../src/runtime/godot-story';
import { uiEventProject } from './fixtures/godot-ui-events';
import { uiWaitsProject } from './fixtures/godot-ui-waits';

test('标题开始和结束页重开复用同一初始化蓝图，入口、设计值、传入值和默认值分别保留', () => {
  const project = uiWaitsProject();
  const original = structuredClone(project);
  const options = project.ui.components.find(item => item.id === 'island_entry')!.newGame!;
  const { book, warnings, diagnostics } = compileGodotStory(project, { flowStart: 'title', variables: { counter: 73 } }, 'button-games');
  assert.deepEqual([...warnings, ...diagnostics], []);
  const title = book.title!;
  const island = title.items.find(item => item.id === 'island_entry')!.button!;
  const again = title.ending!.items.find(item => item.id === 'again')!.button!;
  assert.equal(title.items.find(item => item.id === 'depart')!.button!.newGame, undefined);
  assert.equal(island.action, 'start');
  assert.equal(again.action, 'start');
  assert.equal(again.newGame, 0);
  assert.notEqual(again.newGame, island.newGame);
  assert.equal(book.variables.counter, 73);
  assert.equal(title.newGameDefaults!.counter, 0);
  assert.ok(!Object.hasOwn(title.newGameDefaults!, 'custom_runs'));
  assert.equal(title.newGames!.length, 5);
  const game = title.newGames![island.newGame!];
  assert.equal(game.entryId, 'island_start');
  assert.equal(game.ending, false);
  assert.equal(game.resetParameters, false);
  assert.deepEqual(game.transition, { mode: 'color', outDuration: .5, hold: 0, inDuration: .5, color: '#125567' });
  assert.deepEqual(game.initializer, { kind: 'blueprint', blueprintId: options.graphId, inputs: { seed: 0, hard: false, nickname: '' }, allowSkip: false });
  assert.ok(book.programs[game.initializer!.blueprintId]);
  assert.ok(book.nodes.island_start && book.nodes.island_passage && book.nodes.island_end);
  const replay = title.newGames![again.newGame!];
  assert.equal(replay.entryId, project.entryId);
  assert.equal(replay.ending, true);
  assert.equal(replay.resetParameters, true);
  assert.equal(replay.initializer!.blueprintId, options.graphId);
  assert.deepEqual(replay.initializer!.inputs, { seed: 42, hard: true, nickname: '主线' });
  const view = previewUiLogic(project, project.ui.components, 'ui:main', {}, [
    { kind: 'parameter', id: 'counter', value: 40 }, { kind: 'click', componentId: 'island_entry' },
  ], { host: 'title' });
  assert.equal(view.incomplete, false);
  assert.equal(view.storyPlayback?.nodeId, 'island_passage');
  assert.equal(view.stage.sample.transition?.type, 'fade');
  assert.equal(view.variables.started_with, 40);
  assert.deepEqual([view.variables.seed_value, view.variables.hard_mode, view.variables.nickname], [0, false, '']);
  assert.deepEqual([view.variables.default_runs, view.variables.custom_runs], [0, 1]);
  assert.deepEqual(project, original);
});

test('询问取消不启动，确认后按条件独立选择作品流程加叠化或指定的等待初始化', () => {
  const project = uiWaitsProject();
  const { book, warnings, diagnostics } = compileGodotStory(project, { flowStart: 'title' }, 'route-games');
  assert.deepEqual([...warnings, ...diagnostics], []);
  const title = book.title!;
  const button = title.items.find(item => item.id === 'route_entry')!.button!;
  assert.equal(button.newGame, undefined);
  const dialog = button.clickPlan!.steps[0];
  assert.equal(dialog.kind, 'dialog');
  assert.equal(dialog.branches.find(branch => branch.value === 'cancel')!.steps[0].kind, 'stop');
  const condition = dialog.branches.find(branch => branch.value === 'confirm')!.steps[0];
  assert.equal(condition.kind, 'condition');
  const game = (value: boolean) => {
    const step = condition.branches.find(branch => branch.value === value)!.steps[0];
    assert.equal(step.kind, 'builtin');
    assert.equal(step.action, 'start');
    return title.newGames![step.newGame!];
  };
  assert.equal(game(true).entryId, 'island_passage');
  assert.equal(game(true).initializer, undefined);
  assert.deepEqual(game(true).transition, { mode: 'dissolve', duration: .5 });
  assert.equal(game(false).entryId, project.entryId);
  assert.deepEqual(game(false).transition, { mode: 'none' });
  const delayed = game(false).initializer!;
  assert.ok(book.programs[delayed.blueprintId].blocks.some(block => block.statements.some(item => item.kind === 'suspend' && item.suspendKind === 'time')));
  const open: UiPreviewEvent = { kind: 'click', componentId: 'route_entry' };
  const simulate = (...events: UiPreviewEvent[]) => previewUiLogic(project, project.ui.components, 'ui:main', {}, [open, ...events], { host: 'title' });
  const requestId = simulate().layers.at(-1)!.instance;
  const cancelled = simulate({ kind: 'confirm', value: false, requestId });
  assert.equal(cancelled.storyPlayback, undefined);
  assert.equal(cancelled.variables.default_runs, 0);
  const confirm: UiPreviewEvent = { kind: 'confirm', value: true, requestId };
  assert.equal(simulate(confirm).pageId, 'departure_notice');
  const accepted = simulate(confirm, { kind: 'click', componentId: 'sail' });
  assert.equal(accepted.storyPlayback?.nodeId, 'island_passage');
  assert.equal(accepted.stage.sample.transition?.type, 'dissolve');
  assert.equal(accepted.variables.default_runs, 1);
  assert.equal(accepted.variables.custom_runs, 0);
});

test('没有作品开场流程时也按初始化实参收集素材，从剧情直接试玩不携带标题依赖', () => {
  const { project } = uiEventProject();
  for (const id of ['dawn', 'night']) project.assets.push({ id, name: id, kind: 'image', path: 'assets/' + id + '.png' });
  const setup = createBlueprintGraph('function', '按入口设置开场图');
  setup.exposedInputs = [blueprintPin('cover', '封面', 'input', 'asset', 'dawn')];
  const input = blueprintNodeDefaults('getInput');
  input.properties.inputId = 'cover';
  const background = blueprintNodeDefaults('showBackground');
  background.properties.transition = 'none';
  setup.nodes.push(input, background);
  project.blueprints.push(setup);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(setup, setup.nodes[0].id, 'exec', background.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(setup, input.id, 'value', background.id, 'assetId'), undefined);
  project.ui.components.find(item => item.id === 'depart')!.newGame = { graphId: setup.id, inputs: { cover: 'night' },
    transition: { mode: 'dissolve', duration: .5, color: '#000000' } };
  const launch = compileGodotStory(project, { flowStart: 'launch' }, 'cover-game');
  assert.deepEqual([...launch.warnings, ...launch.diagnostics], []);
  assert.ok(launch.book.programs[setup.id]);
  assert.deepEqual([...launch.media.keys()], ['night']);
  const direct = compileGodotStory(project, { entryId: project.entryId }, 'direct-game');
  assert.equal(direct.book.title, undefined);
  assert.equal(direct.book.programs[setup.id], undefined);
  assert.equal(direct.media.size, 0);
});

test('初始化按调用复制变换与必填空文字，不接受旧实例或未授权能力', () => {
  const project = uiWaitsProject();
  const options = project.ui.components.find(item => item.id === 'island_entry')!.newGame!;
  const graph = project.blueprints.find(item => item.id === options.graphId)!;
  graph.exposedInputs.find(port => port.id === 'nickname')!.required = true;
  const transform = { x: 0, y: 120, opacity: 0 };
  graph.exposedInputs.push(blueprintPin('position', '初始位置', 'input', 'uiTransform', transform));
  const inputs = godotNewGame(project, options, false).initializer!.inputs;
  assert.equal(inputs.nickname, '');
  assert.deepEqual(inputs.position, transform);
  assert.notEqual(inputs.position, transform);
  graph.exposedInputs.push(blueprintPin('caller', '旧按钮', 'input', 'uiObject'));
  assert.throws(() => godotNewGame(project, options, false), /旧实例/);
  graph.exposedInputs.pop();
  graph.requiredCapabilities = ['minigame'];
  assert.throws(() => godotNewGame(project, options, false), /新游戏初始化不能使用/);
});

test('入口、参数或转场失效时停用整个按钮，不启动默认游戏、不登记残留分支', () => {
  const base = uiWaitsProject();
  const graphId = base.ui.components.find(item => item.id === 'island_entry')!.newGame!.graphId!;
  const invalid: NewGameOptions[] = [{ target: { kind: 'passage', id: 'missing' } }, { graphId: 'missing' },
    { graphId, inputs: { seed: '零' } }, { graphId, inputs: { removed: 1 } }, { inputs: { seed: 1 } },
    { transition: { mode: 'fade', duration: -1, color: '#000000' } }];
  for (const options of invalid) {
    const project = structuredClone(base);
    project.ui.components.find(item => item.id === 'island_entry')!.newGame = options;
    const { book, warnings } = compileGodotStory(project, { flowStart: 'title' }, 'invalid-game');
    assert.equal(book.title!.items.find(item => item.id === 'island_entry')!.button!.action, 'unsupported');
    assert.ok(warnings.some(issue => issue.ui?.componentId === 'island_entry'));
    assert.equal(book.title!.newGames!.length, 4);
  }
  const button = base.ui.components.find(item => item.id === 'route_entry')!;
  const plan = uiButtonClickPlan(base.ui, button)!.plan!;
  const last = [...uiClickPlanRows(plan)].find(step => step.id === 'with_receipt')!;
  assert.equal(last.kind, 'builtin');
  last.newGame!.transition!.color = '错误颜色';
  const { book, warnings } = compileGodotStory(base, { flowStart: 'title' }, 'partial-game');
  assert.equal(book.title!.items.find(item => item.id === 'route_entry')!.button!.action, 'unsupported');
  assert.ok(warnings.some(issue => issue.ui?.componentId === 'route_entry'));
  assert.equal(book.title!.newGames!.length, 3);
  assert.ok(!book.title!.newGames!.some(game => game.entryId === 'island_passage'));
});
