import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, createBlueprintGraph } from '../src/core/blueprint';
import { blueprintCardSummary } from '../src/core/blueprint-card-summary';
import { captureBlueprintFragment } from '../src/core/blueprint-clipboard';
import { blueprintFragmentWarnings } from '../src/core/blueprint-clipboard-references';
import { defaultShowCharacter } from '../src/core/character-presets';
import { createProject, type BlueprintGraph } from '../src/core/model';
import { stageObjectOptions } from '../src/core/stage-object-options';
import { stageObjectId, type StageObjectMount, type StageObjectTarget } from '../src/core/stage-object-schema';
import { createVisualObject } from '../src/core/visual-object';

function fixture() {
  const project = createProject('舞台组件宿主');
  project.assets.push({ id: 'guide_art', name: '向导', kind: 'image', path: 'assets/guide.png' });
  project.characters.push({ id: 'guide', name: '向导', color: '#ffffff', expressions: [{ id: 'idle', name: '默认', assetId: 'guide_art' }] });
  const actor = { kind: 'actor', characterId: 'guide', instanceId: '2' } as const;
  const lantern = { kind: 'visual', instanceId: 'lantern' } as const;
  const tree = { kind: 'visual', instanceId: 'tree' } as const;
  const other = { kind: 'visual', instanceId: 'other' } as const;
  project.scenes[0].entryActions = [
    defaultShowCharacter({ characterId: actor.characterId, instanceId: actor.instanceId, expressionId: 'idle' }),
    ...[lantern, tree, other, { instanceId: 'unmounted' }].map(target => ({
      ...createVisualObject('solid'), instanceId: target.instanceId, name: target === tree ? '树木' : '灯笼',
    })),
  ];
  function component() {
    const graph = createBlueprintGraph('function', '同名舞台组件');
    graph.componentDefinition = { version: 2, fields: {}, events: [{ id: 'show', event: 'show', entryNodeId: graph.nodes[0].id }] };
    project.blueprints.push(graph);
    return graph;
  }
  function mount(target: StageObjectTarget, ...graphs: BlueprintGraph[]): StageObjectMount {
    return { target, components: graphs.map((graph, index) => ({
      id: `mount_${target.instanceId}_${index}`, graphId: graph.id, version: 2, definition: true, event: 'show', inputs: {},
    })) };
  }
  function game(id: string, name: string, stageObjects: StageObjectMount[]) {
    const logic = createBlueprintGraph('minigame', name), page = createBlueprintGraph('ui', name);
    page.uiPageId = `${id}_page`;
    project.ui.customPages.push({ id: page.uiPageId, name, modal: true, components: [] });
    project.blueprints.push(logic, page);
    project.minigames.push({ id, name, mode: 'blueprint', blueprintId: logic.id, uiPageId: page.uiPageId, stageObjects });
    return { logic, page, stageObjects };
  }
  const shared = component(), local = component(), unrelated = component();
  const harbor = game('harbor', '港口', [mount(lantern, shared, local), mount(actor, shared), mount({ kind: 'visual', instanceId: 'deleted' })]);
  const woods = game('woods', '林地', [mount(tree, shared), mount(actor)]);
  game('market', '集市', [mount(other, unrelated)]);
  const ids = (graph: BlueprintGraph) => stageObjectOptions(project, graph).map(object => object.id).sort();
  return { project, shared, local, unrelated, harbor, woods, actor, lantern, tree, other, game, ids };
}

test('复用组件取全部挂载宿主的对象并集，包含同场其他对象，排除失效挂载和无关小游戏', () => {
  const { project, shared, local, unrelated, actor, lantern, tree, other, ids } = fixture();
  const before = structuredClone(project);
  assert.deepEqual(ids(shared), [actor, lantern, tree].map(stageObjectId).sort());
  assert.deepEqual(ids(local), [actor, lantern].map(stageObjectId).sort());
  assert.deepEqual(ids(unrelated), [stageObjectId(other)]);
  const get = blueprintNodeDefaults('getStageObject');
  get.properties.stageObjectId = stageObjectId(lantern);
  assert.equal(blueprintCardSummary(project, shared, get), '灯笼');
  get.properties.stageObjectId = stageObjectId(other);
  assert.equal(blueprintCardSummary(project, shared, get), '舞台对象引用已失效');
  assert.deepEqual(project, before);
});

test('逻辑图和页面沿用绑定范围，已绑定的空场景不回退，未绑定函数仍可选择全工程已配置对象', () => {
  const { harbor, woods, local, actor, lantern, tree, other, game, ids } = fixture();
  assert.deepEqual(ids(harbor.logic), ids(local));
  assert.deepEqual(ids(harbor.page), ids(local));
  assert.deepEqual(ids(woods.page), [tree, actor].map(stageObjectId).sort());
  const empty = game('empty', '空场景', []);
  assert.deepEqual(ids(empty.logic), []);
  assert.deepEqual(ids(empty.page), []);
  assert.deepEqual(ids(createBlueprintGraph('function', '公共函数')), [actor, lantern, tree, other].map(stageObjectId).sort());
});

test('粘贴按同一组宿主逐个核对对象，跨图回调与固定对象保持各自的提示', () => {
  const { project, shared, local, harbor, woods, actor, lantern, ids } = fixture();
  const get = blueprintNodeDefaults('getStageObject'), current = blueprintNodeDefaults('getCurrentStageObject');
  get.properties.stageObjectId = stageObjectId(lantern);
  local.nodes.push(get, current);
  const fixed = captureBlueprintFragment(project, local, [get.id]);
  const callback = captureBlueprintFragment(project, local, [current.id]);
  assert.deepEqual(blueprintFragmentWarnings(project, harbor.logic, fixed), []);
  assert.match(blueprintFragmentWarnings(project, harbor.logic, callback).join('\n'), /舞台组件回调/);
  const warnings = blueprintFragmentWarnings(project, shared, fixed).join('\n');
  assert.match(warnings, /小游戏会话/);
  assert.match(warnings, /目标小游戏「林地」未配置舞台对象「灯笼」/);
  assert.doesNotMatch(warnings, /集市|不存在|等 \d+ 项/);
  get.properties.stageObjectId = stageObjectId(actor);
  const common = captureBlueprintFragment(project, local, [get.id]);
  assert.doesNotMatch(blueprintFragmentWarnings(project, shared, common).join('\n'), /未配置|不存在/);
  woods.stageObjects[0].components = [];
  assert.deepEqual(ids(shared), ids(local));
  assert.deepEqual(blueprintFragmentWarnings(project, shared, fixed), []);
});
