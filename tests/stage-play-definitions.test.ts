import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import { customUiPageRemovalProblem } from '../src/core/game-flow';
import { createProject, newNode, projectSchema, type CustomUiPage, type MinigameDefinition, type Project } from '../src/core/model';
import { pageAndBindingFormat } from '../src/core/project-format';
import { mutateProject } from '../src/core/project-mutation';
import { defaultStageObjectHotspot, stageObjectId } from '../src/core/stage-object-schema';
import { createStagePlayDefinition, removeStagePlayDefinition, stagePlayCreationProblem, stagePlayRemovalProblem } from '../src/core/stage-play-definitions';
import { createUiEventGraph } from '../src/core/ui-logic';
import { createVisualObject } from '../src/core/visual-object';

function fixture() {
  const project = createProject();
  const page: CustomUiPage = { id: 'harbor', name: '港口', modal: true, components: [] };
  const other: CustomUiPage = { id: 'forest', name: '林地', modal: true, components: [] };
  project.ui.customPages.push(page, other);
  const id = createStagePlayDefinition(project, page.id);
  const game = project.minigames.find(item => item.id === id)!;
  const graph = project.blueprints.find(item => item.id === game.blueprintId)!;
  return { project, page, other, game, graph };
}

function expectBlocked(project: Project, game: MinigameDefinition, reason: RegExp) {
  const before = structuredClone(project);
  assert.match(stagePlayRemovalProblem(project, game) ?? '', reason);
  assert.throws(() => removeStagePlayDefinition(project, game), reason);
  assert.deepEqual(project, before);
}

test('创建独立舞台时按工程名称避重，移除只影响选中定义，保留共享蓝图和剧本', () => {
  const { project, page, other, game, graph } = fixture();
  project.scriptText = { format: 'vns-text-1', content: `旁白提到 ${game.id} 和 ${graph.name}。` };
  const nextId = createStagePlayDefinition(project, page.id);
  const next = project.minigames[1];
  assert.equal(next.id, nextId);
  assert.notEqual(next.name, game.name);
  assert.notEqual(next.blueprintId, graph.id);
  assert.deepEqual(next.stageObjects, []);
  assert.equal(project.blueprints[1].kind, 'minigame');
  assert.notEqual(project.blueprints[1].name, graph.name);
  const shared: MinigameDefinition = { id: 'shared', name: game.name, uiPageId: other.id, mode: 'blueprint', blueprintId: graph.id };
  project.minigames.push(shared);
  graph.nodes.push(blueprintNodeDefaults('comment'));
  project.schemaVersion = pageAndBindingFormat(project);
  projectSchema.parse(project);
  const before = structuredClone(project);
  const after = mutateProject(project, draft => removeStagePlayDefinition(draft, game));
  assert.deepEqual(project, before);
  assert.deepEqual(after, { ...before, minigames: [next, shared] });
  assert.equal(after.blueprints, project.blueprints);
  assert.ok(customUiPageRemovalProblem(after, page.id));
  removeStagePlayDefinition(after, next);
  assert.equal(customUiPageRemovalProblem(after, page.id), undefined);
  assert.deepEqual(after, { ...before, minigames: [shared] });
  removeStagePlayDefinition(after, shared);
  assert.deepEqual(after, { ...before, minigames: [] });
  projectSchema.parse(after);
});

test('舞台与旧脚本定义在提交时复查剧情引用，解除后保留脚本素材与其他定义', () => {
  const { project, page, game } = fixture();
  project.assets.push({ id: 'external', kind: 'script', name: '外接逻辑', path: 'scripts/logic.rpy' });
  const legacy: MinigameDefinition = { id: 'legacy', name: game.name, mode: 'script', uiPageId: page.id, script: { assetId: 'external', entry: 'run_game', args: { difficulty: 3 } } };
  project.minigames.push(legacy);
  const story = newNode('minigame', project.scenes[0].id);
  assert.ok(story.kind === 'minigame');
  story.name = '调查线索';
  project.nodes.push(story);
  for (const target of [game, legacy]) {
    const expected = structuredClone(target);
    assert.equal(stagePlayRemovalProblem(project, expected), undefined);
    story.minigameId = target.id;
    expectBlocked(project, expected, /剧情节点「调查线索」/);
    delete story.minigameId;
  }
  const before = structuredClone(project);
  removeStagePlayDefinition(project, legacy);
  assert.deepEqual(project, { ...before, minigames: [game] });
});

test('移除保护扩展映射及署名，引用扩展蓝图的本地定义可独立移除', () => {
  const { project, game, graph } = fixture();
  const origin = { id: 'sample.stage', name: '灯塔扩展', author: '作者', version: '1.0.0', license: '允许使用' };
  const idMap: Record<string, string> = { logic: graph.id, definition: game.id };
  const credit = { ...origin, resourceIds: [graph.id, game.id] };
  project.extensions = {
    formatVersion: 2, adoptions: [], credits: [credit], installed: [{
      id: origin.id, name: origin.name, version: origin.version, idMap, bindings: {},
      manifest: { ...origin, format: 'vns-extension', formatVersion: 2, description: '', files: [], project: '0'.repeat(64), dependencies: [], bindings: [], provides: [{ kind: 'blueprint', id: 'logic', name: graph.name }] },
      resources: [{ id: 'logic', name: graph.name, kind: 'blueprint', projectId: graph.id, baseline: structuredClone(graph), baselineVersion: origin.version }],
    }],
  };
  project.schemaVersion = pageAndBindingFormat(project);
  projectSchema.parse(project);
  expectBlocked(project, game, /灯塔扩展/);
  delete idMap.definition;
  expectBlocked(project, game, /灯塔扩展/);
  credit.resourceIds = [graph.id];
  const before = structuredClone(project);
  removeStagePlayDefinition(project, game);
  assert.deepEqual(project, { ...before, minigames: [] });
});

test('舞台固定对象与对象引脚按蓝图宿主检查，其他页的同一对象不能补足本页引用', () => {
  const { project, game, graph, other } = fixture();
  const visual = createVisualObject('solid');
  project.scenes[0].entryActions = [visual];
  const target = { kind: 'visual' as const, instanceId: visual.instanceId };
  game.stageObjects = [{ target, hotspot: defaultStageObjectHotspot, components: [] }];
  const sibling: MinigameDefinition = { ...game, id: 'sibling', stageObjects: [] };
  const otherId = createStagePlayDefinition(project, other.id);
  const otherGame = project.minigames.find(item => item.id === otherId)!;
  otherGame.stageObjects = structuredClone(game.stageObjects);
  project.minigames.push(sibling);
  const read = blueprintNodeDefaults('getStageObject');
  read.properties.stageObjectId = stageObjectId(target);
  graph.nodes.push(read);
  expectBlocked(project, game, /舞台对象/);
  const hide = blueprintNodeDefaults('hideStageObject');
  hide.properties.object = stageObjectId(target);
  graph.nodes.splice(-1, 1, hide);
  expectBlocked(project, game, /舞台对象/);
  sibling.stageObjects = structuredClone(game.stageObjects);
  const before = structuredClone(project);
  removeStagePlayDefinition(project, game);
  assert.deepEqual(project, { ...before, minigames: before.minigames.slice(1) });
});

test('最后一个定义保护本页蓝图调用和嵌套结算步骤，其他页面的逻辑独立', () => {
  const { project, page, game, other } = fixture();
  const events = createUiEventGraph(project, page.id, '页面显示');
  const logic = createBlueprintGraph('function', '提交结果');
  project.blueprints.push(logic);
  const finish = blueprintNodeDefaults('finishMinigame');
  logic.nodes.push(finish);
  assert.equal(connectBlueprintPins(logic, logic.nodes[0].id, 'exec', finish.id, 'exec_in'), undefined);
  const call = blueprintNodeDefaults('callFunction');
  call.properties.graphId = logic.id;
  events.nodes.push(call);
  assert.equal(connectBlueprintPins(events, events.nodes[0].id, 'exec', call.id, 'exec_in'), undefined);
  expectBlocked(project, game, /提交结果/);
  const legacy = { ...game, id: 'legacy', stageObjects: undefined };
  project.minigames.push(legacy);
  removeStagePlayDefinition(project, game);
  expectBlocked(project, legacy, /提交结果/);
  events.uiPageId = other.id;
  assert.equal(stagePlayRemovalProblem(project, legacy), undefined);
  const button = { id: 'finish', kind: 'button', name: '结算', text: '完成', x: 0, y: 0, width: .2, height: .2, page: 'custom' } as const;
  page.components.push({ ...button, action: 'minigameSuccess' });
  expectBlocked(project, legacy, /结算/);
  project.ui.clickPlans = [{ id: 'plan', name: '嵌套步骤', version: 1, steps: [{ id: 'sequence', kind: 'sequence', steps: [{ id: 'step', kind: 'builtin', action: 'minigameCancel' }] }] }];
  page.components[0] = { ...button, scriptBehaviors: [{ id: 'click', event: 'click', graphId: '', inputs: {}, builtin: { type: 'clickSteps', version: 1, fields: { plan: 'plan' } } }] };
  expectBlocked(project, legacy, /嵌套步骤/);
});

test('过期确认、重复标识和重复移除均拒绝写入', () => {
  const { project, game, other } = fixture();
  const pending = structuredClone(game);
  game.uiPageId = other.id;
  expectBlocked(project, pending, /更改/);
  game.uiPageId = pending.uiPageId;
  project.minigames.push({ ...game, uiPageId: other.id });
  expectBlocked(project, pending, /标识重复/);
  project.minigames.pop();
  removeStagePlayDefinition(project, pending);
  expectBlocked(project, pending, /移除/);
});

test('失效页面、常驻画布和数量上限都在创建前拦截，已有定义仍可移除', () => {
  const { project, game, page, other } = fixture();
  project.gameRuntime = { version: 1, id: 'game_runtime', name: '常驻', pageId: other.id, objects: [] };
  assert.throws(() => createStagePlayDefinition(project, 'missing'), /页面/);
  assert.throws(() => createStagePlayDefinition(project, other.id), /常驻画布/);
  for (let index = 1; index < 128; index++) project.minigames.push({ ...game, id: `game_${index}` });
  const before = structuredClone(project);
  assert.match(stagePlayCreationProblem(project, page.id) ?? '', /上限/);
  assert.throws(() => createStagePlayDefinition(project, page.id), /上限/);
  assert.deepEqual(project, before);
  removeStagePlayDefinition(project, game);
  assert.equal(stagePlayCreationProblem(project, page.id), undefined);
});
