import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlueprintGraph } from '../src/core/blueprint';
import { blueprintNameError } from '../src/core/blueprint-names';
import { insertCreatorInteraction } from '../src/core/creator-interaction';
import { insertInteractionBlueprint, interactionBlueprintCall } from '../src/core/interaction-blueprint';
import { changeInteractionRequirement } from '../src/core/interaction-stage-edit';
import { linePreviewSnapshot } from '../src/core/line-preview';
import { createProject, type Project } from '../src/core/model';
import { bindObjectEvent, unbindObjectEvent } from '../src/core/object-event';
import { gameParametersId, storyParametersId } from '../src/core/parameter-sets';
import { matches } from '../src/core/preview-route';
import { storyEventBlueprintProblem } from '../src/core/story-event-blueprint';
import { prepareStoryEventStarter, storyEventParameters, storyEventStarterProblem, type StoryEventStarter } from '../src/core/story-event-starter';
import { validateProject } from '../src/core/validate';
import { createVisualObject } from '../src/core/visual-object';
import { parseProject } from '../src/desktop/project-store';
import { ProjectEditHistory } from '../src/renderer/project-edit-history';
import { compileGodotStory } from '../src/runtime/godot-story';

const counter = { kind: 'counter', name: '王生好感', value: 2 } as const;
const flag = { kind: 'flag', name: '已查看字条', value: true } as const;

function example() {
  const project = createProject('读信');
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const line = passage.lines[0];
  line.text = '我又读了一遍信。';
  const letter = createVisualObject('text');
  letter.text = '早些回家';
  line.actions = [letter, { kind: 'hideVisual', instanceId: letter.instanceId }];
  const selection = { nodeId: passage.id, lineId: line.id };
  const request = (index = 0) => ({ ...selection, index, expected: structuredClone(line.actions[index]) });
  const values = (source: Project, count: number) => linePreviewSnapshot(source, selection, count).context.variables;
  return { project, passage, line, request, values };
}

test('从示例创建普通函数蓝图，使用独立的故事参数，不改变工程对后续新参数的默认行为', () => {
  const { project, request, values } = example();
  project.parameterSets = [{ id: storyParametersId, kind: 'story', name: '故事状态', defaults: { persistent: true, resetWithSettings: true } }];
  const graphId = bindObjectEvent(project, { ...request(), starter: counter });
  const graph = project.blueprints[0], variable = project.variables[0];
  assert.equal(graph.id, graphId);
  assert.deepEqual([graph.kind, graph.name, graph.exposedInputs[0].name, graph.exposedInputs[0].defaultValue], ['function', '累计王生好感', '本次增量', 2]);
  assert.equal(storyEventBlueprintProblem(project, graph), undefined);
  assert.deepEqual([variable.parameterSetId, variable.type, variable.initial, variable.persistent, variable.resetWithSettings], [storyParametersId, 'number', 0, false, false]);
  assert.equal(project.parameterSets[0].defaults?.persistent, true);
  bindObjectEvent(project, { ...request(1), graphId, inputs: { [graph.exposedInputs[0].id]: -3.5 } });
  assert.deepEqual([0, 1, 2].map(count => values(project, count)[variable.id]), [0, 2, -1.5]);
  const saved = parseProject(JSON.parse(JSON.stringify(project))).project;
  assert.deepEqual(validateProject(saved).filter(issue => issue.severity === 'error'), []);
  assert.deepEqual(compileGodotStory(saved, {}, 'events').diagnostics, []);
  assert.equal(values(saved, 2)[variable.id], -1.5);
  unbindObjectEvent(project, request(1));
  assert.equal(values(project, 2)[variable.id], 2);
  assert.equal(project.blueprints.length, 1);
  assert.equal(project.variables.length, 1);
});

test('开关蓝图能读出 true 和单次覆盖 false，取消绑定不删除参数', () => {
  const { project, request, values } = example();
  const graphId = bindObjectEvent(project, { ...request(), starter: flag });
  const pin = project.blueprints[0].exposedInputs[0];
  assert.equal(pin.name, '设为');
  bindObjectEvent(project, { ...request(1), graphId, inputs: { [pin.id]: false } });
  const variableId = project.variables[0].id;
  assert.deepEqual([0, 1, 2].map(count => values(project, count)[variableId]), [false, true, false]);
  assert.equal(project.blueprints[0].nodes.length, 3);
  assert.deepEqual(compileGodotStory(project, {}, 'flag').diagnostics, []);
  assert.throws(() => bindObjectEvent(project, { ...request(), starter: counter }), /已有蓝图/);
  assert.equal(project.variables.length, 1);
});

test('点击后按示例创建的演出只连选中区域，图、绑定和参数可以一次撤销重做', () => {
  const { project, passage } = example();
  const nodeId = insertCreatorInteraction(project, passage.id);
  const interaction = project.nodes.find(node => node.id === nodeId);
  assert.ok(interaction?.kind === 'interaction');
  const [left, right] = interaction.hotspots;
  const history = new ProjectEditHistory(project, { allow: () => true, reset() {} }, () => {});
  history.commit('从示例创建互动蓝图', draft => {
    insertInteractionBlueprint(draft, { nodeId, hotspotId: left.id, expectedTarget: left.target, starter: flag });
  }, { separate: true });
  const created = history.project;
  const changed = created.nodes.find(node => node.id === nodeId);
  assert.ok(changed?.kind === 'interaction');
  assert.deepEqual(changed.hotspots[1], right);
  const call = interactionBlueprintCall(created.nodes.find(node => node.id === changed.hotspots[0].target));
  assert.ok(call && call.node.next === left.target && call.graphId === created.blueprints[0].id);
  assert.equal(created.variables[0].name, flag.name);
  assert.deepEqual(compileGodotStory(created, {}, 'click').diagnostics, []);
  history.undo();
  assert.deepEqual(history.project, project);
  history.redo();
  assert.deepEqual(history.project, created);
});

test('复用故事数值只新增一张图，保留原有初始值，默认增量为零时不被替换', () => {
  const { project, request, values } = example();
  project.variables.push({ id: 'favor', name: counter.name, type: 'number', persistent: false, initial: -4 });
  project.blueprints.push(createBlueprintGraph('function', '累计王生好感'));
  const starter = { ...counter, variableId: 'favor', value: 0 };
  const graphId = bindObjectEvent(project, { ...request(), starter });
  assert.equal(project.variables.length, 1);
  const graph = project.blueprints.find(item => item.id === graphId)!;
  assert.equal(graph.name, '累计王生好感 2');
  assert.equal(graph.exposedInputs[0].defaultValue, 0);
  assert.equal(values(project, 1).favor, -4);
  assert.equal(blueprintNameError(project, graph.id, graph.name), undefined);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
});

test('一次点击在原有任选条件外增加独立开关，保存、撤销和重做均保留原出口', () => {
  const { project, passage } = example();
  project.variables.push({ id: 'score', name: '好感', type: 'number', initial: 3, persistent: false });
  const nodeId = insertCreatorInteraction(project, passage.id);
  const interaction = project.nodes.find(node => node.id === nodeId);
  assert.ok(interaction?.kind === 'interaction');
  const [spot, other] = interaction.hotspots;
  spot.condition = { kind: 'any', conditions: [
    { kind: 'compare', variableId: 'score', operator: 'gte', value: 3 },
    { kind: 'compare', variableId: 'score', operator: 'eq', value: -1 },
  ] };
  const history = new ProjectEditHistory(project, { allow: () => true, reset() {} }, () => {});
  history.commit('仅可点击一次', draft => {
    insertInteractionBlueprint(draft, { nodeId, hotspotId: spot.id, expectedTarget: spot.target, starter: flag, once: { expectedCondition: spot.condition } });
  }, { separate: true });
  const created = history.project;
  const saved = parseProject(JSON.parse(JSON.stringify(created))).project;
  const added = saved.nodes.find(node => node.id === nodeId);
  assert.ok(added?.kind === 'interaction');
  const condition = added.hotspots[0].condition;
  const variable = saved.variables.find(item => item.name === flag.name)!;
  assert.ok(condition?.kind === 'all');
  assert.deepEqual(condition.conditions, [spot.condition, { kind: 'compare', variableId: variable.id, operator: 'eq', value: false }]);
  for (const score of [-1, 0, 2, 3, 5]) {
    assert.equal(matches(condition, { score, [variable.id]: false }), score === -1 || score >= 3);
    assert.equal(matches(condition, { score, [variable.id]: true }), false);
  }
  assert.deepEqual(added.hotspots[1], other);
  const call = interactionBlueprintCall(saved.nodes.find(node => node.id === added.hotspots[0].target));
  assert.equal(call?.node.next, spot.target);
  assert.deepEqual(compileGodotStory(saved, {}, 'once').diagnostics, []);
  history.undo();
  assert.deepEqual(history.project, project);
  history.redo();
  assert.deepEqual(history.project, created);
});

test('仅可点击一次拒绝复用可能已开启的参数、关闭开关、数字示例和已失效的条件', () => {
  const { project, passage } = example();
  project.variables.push({ id: 'existing', type: 'boolean', name: '共享开关', initial: true, persistent: false });
  const nodeId = insertCreatorInteraction(project, passage.id);
  const interaction = project.nodes.find(node => node.id === nodeId);
  assert.ok(interaction?.kind === 'interaction');
  const [spot] = interaction.hotspots;
  const request = { nodeId, hotspotId: spot.id, expectedTarget: spot.target, once: {} };
  const before = structuredClone(project);
  for (const starter of [counter, { ...flag, value: false }, { ...flag, name: '共享开关', variableId: 'existing' }]) {
    assert.throws(() => insertInteractionBlueprint(project, { ...request, starter }), /仅可点击一次/);
    assert.deepEqual(project, before);
  }
  assert.throws(() => insertInteractionBlueprint(project, { ...request, starter: { ...flag, name: '共享开关' } }), /同名/);
  assert.deepEqual(project, before);
  const stale = structuredClone(spot);
  changeInteractionRequirement(interaction, stale, { condition: { kind: 'compare', variableId: 'existing', operator: 'eq', value: false } });
  const changed = structuredClone(project);
  assert.throws(() => insertInteractionBlueprint(project, { ...request, starter: flag }), /条件已改变/);
  changeInteractionRequirement(interaction, stale, { characterId: 'missing', condition: undefined });
  assert.deepEqual(project, changed);
  changeInteractionRequirement(interaction, structuredClone(spot), { condition: undefined });
  assert.deepEqual(project, before);
});

test('排除本机、设置、只读和类型错误的参数，检测过期选项、无效数字及重名，失败时不写入', () => {
  const { project, request } = example();
  for (const key of ['valid', 'player', 'settings', 'readOnly', 'wrong']) {
    project.variables.push({ id: key, name: key, persistent: key === 'player', type: key === 'wrong' ? 'string' : 'number',
      initial: key === 'wrong' ? '' : 0, parameterSetId: key === 'settings' ? gameParametersId : storyParametersId });
  }
  Object.assign(project.variables[3], { source: 'saveCount' });
  assert.deepEqual(storyEventParameters(project, 'counter').map(item => item.id), ['valid']);
  assert.deepEqual(storyEventParameters(project, 'flag'), []);
  const before = structuredClone(project);
  const invalid: StoryEventStarter[] = [{ ...counter, name: 'valid' }, { ...counter, name: '  ' }, { ...counter, value: NaN },
    { ...counter, value: Infinity }, { ...counter, variableId: 'valid' }, { ...counter, variableId: 'deleted' },
    ...project.variables.slice(1).map(item => ({ ...counter, variableId: item.id, name: item.name }))];
  for (const starter of invalid) {
    assert.ok(storyEventStarterProblem(project, starter));
    assert.throws(() => bindObjectEvent(project, { ...request(), starter }));
  }
  assert.throws(() => bindObjectEvent(project, { ...request(), starter: counter, inputs: { amount: 3 } }), /同时指定/);
  assert.throws(() => bindObjectEvent(project, { ...request(), starter: counter, graphId: 'another' }), /同时指定/);
  assert.deepEqual(project, before);
});

test('预备示例不修改原工程，特殊参数名也生成合法图名，容量不足不会留下参数', () => {
  const { project, request } = example();
  const prepared = prepareStoryEventStarter(project, { ...counter, name: '【分数】' + '𠀀'.repeat(51) + '@#' });
  assert.equal(blueprintNameError(project, prepared.graph.id, prepared.graph.name), undefined);
  assert.equal(project.variables.length, 0);
  assert.equal(project.blueprints.length, 0);
  project.blueprints = Array.from({ length: 256 }, (_, index) => createBlueprintGraph('function', `图${index}`));
  assert.throws(() => bindObjectEvent(project, { ...request(), starter: flag }), /256/);
  assert.equal(project.variables.length, 0);
  assert.equal(project.blueprints.length, 256);
});
