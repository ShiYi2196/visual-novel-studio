import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintFromPerformance } from '../src/core/blueprint-authoring';
import { compositionObject, setCompositionVariableMode } from '../src/core/composition-timeline';
import { addProjectGraphs } from '../src/core/project-resources';
import { createProject, projectSchema } from '../src/core/model';
import { applyVisualInputs, createVisualObject, visualPose } from '../src/core/visual-object';
import { withAuthorWorkflowFormat } from '../src/core/project-format';
import { exposeVisualClipVariable } from '../src/renderer/timeline-variable-authoring';

test('visual numeric variables combine with mixed additive and fixed keyframes', () => {
  const object = createVisualObject('text');
  object.keyframes.push({ ...object.keyframes[0], x: .75, duration: 1 });
  object.variableFields = ['pose_x'];
  object.variableModes = { pose_x: 'add' };
  object.curves = { x: [
    { at: 0, value: .05, easing: 'linear', mode: 'add' },
    { at: 1, value: .1, easing: 'linear', mode: 'fixed' },
  ] };
  const added = applyVisualInputs(object, { pose_x: .1 });
  assert.deepEqual(added.keyframes.map(frame => Number(frame.x.toFixed(8))), [.6, .85]);
  assert.equal(Number(visualPose(added, 0).x.toFixed(8)), .65);
  assert.equal(visualPose(added, 1).x, .1);

  const fixed = applyVisualInputs({ ...object, variableModes: { pose_x: 'fixed' } }, { pose_x: .1 });
  assert.deepEqual(fixed.keyframes.map(frame => frame.x), [.1, .1]);
  assert.equal(Number(visualPose(fixed, 0).x.toFixed(8)), .15);
  assert.equal(visualPose(fixed, 1).x, .1);
});

test('exposing an already animated composition property keeps the link and selects additive mode', () => {
  const project = createProject('演出变量关键帧');
  const object = createVisualObject('text');
  object.curves = { x: [{ at: 0, value: .5, easing: 'linear' }, { at: 1, value: .8, easing: 'linear' }] };
  const graph = blueprintFromPerformance(project, [object]); addProjectGraphs(project, graph);
  const node = graph.nodes.find(item => item.type === 'savedAction')!;
  exposeVisualClipVariable(project, graph, node.id, object.instanceId, { key: 'pose_x' });
  assert.equal(graph.exposedInputs.length, 1);
  const raw = JSON.parse(String(node.properties.action));
  assert.deepEqual(raw.variableFields, ['pose_x']);
  assert.equal(raw.variableModes.pose_x, 'add');
  graph.exposedInputs[0].defaultValue = .1;
  assert.equal(compositionObject(project, graph, node.id, object.instanceId).action.keyframes[0].x, .6);
  assert.equal(compositionObject(project, graph, node.id, object.instanceId).action.curves?.x?.[0].value, 0);

  setCompositionVariableMode(project, graph, node.id, object.instanceId, ['keyframes', 0, 'x'], 'fixed');
  const changed = compositionObject(project, graph, node.id, object.instanceId).action;
  assert.equal(changed.keyframes[0].x, .1);
  assert.equal(changed.curves?.x?.[0].value, 0);
  assert.equal(visualPose(changed, 0).x, .1);
  const reopened = projectSchema.parse(JSON.parse(JSON.stringify(withAuthorWorkflowFormat(project))));
  const reopenedGraph = reopened.blueprints.find(item => item.id === graph.id)!;
  assert.equal(compositionObject(reopened, reopenedGraph, node.id, object.instanceId).action.keyframes[0].x, .1);
});

test('non-numeric fields never acquire additive semantics', () => {
  const object = createVisualObject('text');
  object.variableFields = ['text'];
  object.variableModes = { text: 'add' };
  const result = applyVisualInputs(object, { text: '新的文字' });
  assert.equal(result.text, '新的文字');
});

