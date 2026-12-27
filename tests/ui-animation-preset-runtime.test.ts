import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { validateBlueprints } from '../src/core/blueprint-validation';
import { createProject } from '../src/core/model';
import { uiAnimationPresetProjectFormat } from '../src/core/project-format';
import { uiAnimationPresetClosePlan } from '../src/core/ui-animation-preset-close';
import { createUiEventGraph, ensureUiPageEvent } from '../src/core/ui-logic';
import { previewUiLogic } from '../src/core/ui-logic-preview';

test('关闭请求沿函数调用识别动画预设，定位不能续接的节点和入口', () => {
  const project = createProject('关闭时退场');
  project.schemaVersion = uiAnimationPresetProjectFormat;
  project.ui.components.push({ id: 'target', page: 'say', kind: 'panel', objectRoot: true, text: '', x: 0, y: 0, width: .4, height: .3 });
  const { graph, node: entry } = ensureUiPageEvent(project, 'ui:say', '对白', 'closeRequested');
  const called = createBlueprintGraph('function', '可复用退场');
  const other = createBlueprintGraph('function', '后续操作');
  project.blueprints.push(called, other);
  const nested = blueprintNodeDefaults('playUiAnimationPreset', 1);
  Object.assign(nested.properties, { presetId: 'builtin_scale_out', componentId: 'target' });
  called.nodes.push(nested);
  assert.equal(connectBlueprintPins(called, called.nodes[0].id, 'exec', nested.id, 'exec_in'), undefined);
  const call = blueprintNodeDefaults('callFunction', 1); call.properties.graphId = called.id;
  graph.nodes.push(call);
  synchronizeBlueprintSignatures(project);
  assert.deepEqual(uiAnimationPresetClosePlan(project), { entries: [], problems: [] });
  assert.equal(connectBlueprintPins(graph, entry.id, 'exec', call.id, 'exec_in'), undefined);
  const valid = { entries: [[graph.id, entry.id]], problems: [] };
  assert.deepEqual(uiAnimationPresetClosePlan(project), valid);

  function expectRejected(nodeId: string) {
    const plan = uiAnimationPresetClosePlan(project);
    assert.deepEqual(plan.entries, []);
    assert.deepEqual(plan.problems.map(problem => problem.nodeId), [nodeId]);
    assert.match(plan.problems[0].message, /保存并续接/);
    assert.ok(validateBlueprints(project).some(issue => issue.severity === 'error' && issue.nodeId === nodeId && issue.message === plan.problems[0].message));
  }
  for (const type of ['confirmMessage', 'showUiPage', 'startTask', 'waitTask'] as const) {
    const invalid = blueprintNodeDefaults(type, 2);
    if (type === 'startTask' || type === 'waitTask') invalid.properties.graphId = other.id;
    if (type === 'showUiPage') invalid.properties.pageId = 'ui:preferences';
    called.nodes.push(invalid);
    assert.equal(connectBlueprintPins(called, nested.id, 'exec_out', invalid.id, 'exec_in'), undefined);
    expectRejected(invalid.id);
    called.nodes.pop(); called.links.pop();
  }
  const follow = blueprintNodeDefaults('callFunction', 2); follow.properties.graphId = other.id;
  called.nodes.push(follow);
  assert.equal(connectBlueprintPins(called, nested.id, 'exec_out', follow.id, 'exec_in'), undefined);
  assert.deepEqual(uiAnimationPresetClosePlan(project), valid);
  other.native = { packageId: 'probe', entryId: 'probe' };
  expectRejected(entry.id);
  delete other.native;
  other.timeline = { tracks: [], clips: [] };
  expectRejected(entry.id);
});

test('没有动画预设的旧作品不生成关闭续接入口', () => {
  const legacy = createProject('原生旧作品');
  assert.deepEqual(uiAnimationPresetClosePlan(legacy), { entries: [], problems: [] });
});

test('仅添加未调用的预设不会把蓝图属性读取从底值切换为显示修饰值', () => {
  const project = createProject('观察有效底值'); project.schemaVersion = uiAnimationPresetProjectFormat;
  project.ui.components.push({ id: 'observed_panel', page: 'say', kind: 'panel', text: '', x: 0, y: 0, width: .4, height: .3, style: { opacity: .7 } });
  project.variables.push({ id: 'observed_value', name: '记录透明度', type: 'number', initial: 0, persistent: false });
  const graph = createUiEventGraph(project, 'ui:say', '记录属性');
  const read = blueprintNodeDefaults('getUiProperty', 1), write = blueprintNodeDefaults('setVariable', 2);
  Object.assign(read.properties, { componentId: 'observed_panel', property: 'opacity' }); write.properties.variableId = 'observed_value';
  graph.nodes.push(read, write); synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', write.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, read.id, 'value', write.id, 'value'), undefined);
  function observedOpacity() {
    const result = previewUiLogic(project, project.ui.components, 'ui:say', {}, [], { timed: true, host: 'story' });
    assert.equal(result.incomplete, false);
    return result.variables.observed_value;
  }
  assert.equal(observedOpacity(), .7);
  project.ui.animationPresets = [{ id: 'unused', name: '未调用', duration: 1, tracks: [
    { property: 'opacity', keys: [{ time: 0, value: 0, easing: 'linear' }] },
  ] }];
  assert.equal(observedOpacity(), .7);
});
