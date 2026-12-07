import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintFromPerformance, rawSavedBlueprintAction } from '../src/core/blueprint-authoring';
import { removeCompositionParameter } from '../src/core/composition-authoring';
import { compositionFieldBinding, compositionObject, editCompositionEffects, setCompositionCurve, setCompositionField, setCompositionPose, toggleCompositionKeyframe } from '../src/core/composition-timeline';
import { createProject, projectSchema, type VisualObject } from '../src/core/model';
import { addProjectGraphs, projectGraphs } from '../src/core/project-resources';
import { useTimelineDefault } from '../src/core/timeline-component';
import { applyVisualInputs, createVisualObject, visualClipInputFields, visualInputFields, visualPose, visualTransformProperties } from '../src/core/visual-object';
import { exposeVisualClipVariable } from '../src/renderer/timeline-variable-authoring';

function fixture(root: VisualObject) {
  const project = createProject('静态变换变量'), graph = blueprintFromPerformance(project, [root]);
  addProjectGraphs(project, graph);
  const node = graph.nodes.find(item => item.type === 'savedAction')!;
  const read = (id = root.instanceId) => compositionObject(project, graph, node.id, id);
  const expose = (key: string, id = root.instanceId) => exposeVisualClipVariable(project, graph, node.id, id, { key });
  return { project, graph, node, read, expose };
}

test('old clips advertise static pose candidates without materializing pins, including optional axes', () => {
  const object = createVisualObject('image'), { expose, graph, node } = fixture(object);
  const before = structuredClone(node);
  for (const key of visualTransformProperties) assert.ok(visualClipInputFields(object).some(field => field.key === 'pose_' + key));
  assert.ok(!visualInputFields(object).some(field => field.key.startsWith('pose_')));
  assert.deepEqual(node, before);
  expose('pose_scaleX');
  assert.deepEqual(node.pins.filter(pin => pin.id.startsWith('object_pose_')).map(pin => pin.id), ['object_pose_scaleX']);
  assert.equal(graph.exposedInputs.length, 1); assert.equal(graph.exposedInputs[0].defaultValue, 1);
  const raw = rawSavedBlueprintAction(node); assert.ok(raw?.kind === 'visual'); assert.deepEqual(raw.variableFields, ['pose_scaleX']);
  assert.equal(raw.keyframes[0].scaleX, undefined);
  expose('pose_scaleX'); assert.equal(graph.exposedInputs.length, 1);
});

test('a bound axis edits the default across every static frame while preserving the authored track and unrelated animation', () => {
  const object = createVisualObject('text');
  object.keyframes.push({ ...object.keyframes[0], y: .8, duration: 2 });
  const { project, graph, node, expose, read } = fixture(object);
  expose('pose_x'); graph.exposedInputs[0].defaultValue = .73;
  const original = read(); assert.deepEqual(original.action.keyframes.map(frame => frame.x), [.73, .73]);
  assert.equal(visualPose(original.action, 1).y, .65);
  setCompositionPose(project, graph, node.id, object.instanceId, 1, { x: .42 });
  assert.equal(graph.exposedInputs[0].defaultValue, .42);
  assert.deepEqual(read().object.keyframes, object.keyframes);
  const before = structuredClone(graph);
  const next = read().action; next.keyframes[0].x = .15;
  assert.throws(() => editCompositionEffects(project, graph, node.id, object.instanceId, next), /解除关联/);
  assert.throws(() => toggleCompositionKeyframe(project, graph, node.id, object.instanceId, 1, 'x'), /解除关联/);
  assert.throws(() => setCompositionCurve(project, graph, node.id, object.instanceId, 'x', [{ at: 0, value: .7, easing: 'linear' }]), /解除关联/);
  assert.deepEqual(graph, before);
  const edited = read().action; edited.keyframes.push({ ...edited.keyframes[1], y: .9, duration: 1 });
  editCompositionEffects(project, graph, node.id, object.instanceId, edited);
  assert.deepEqual(read().object.keyframes.map(frame => frame.x), [.5, .5, .5]);
  assert.deepEqual(read().action.keyframes.map(frame => frame.x), [.42, .42, .42]);
  const reopened = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  const restored = projectGraphs(reopened).find(item => item.id === graph.id)!;
  assert.deepEqual(compositionObject(reopened, restored, node.id, object.instanceId).action.keyframes, read().action.keyframes);
  useTimelineDefault(graph, node.id, 'object_pose_x'); assert.equal(graph.exposedInputs.length, 0);
  assert.equal(read().object.variableFields, undefined); assert.deepEqual(read().object.keyframes.map(frame => frame.x), [.42, .42, .42]);
  toggleCompositionKeyframe(project, graph, node.id, object.instanceId, 1, 'x');
  assert.ok(read().object.curves?.x?.length);
  expose('pose_x'); assert.equal(graph.exposedInputs.length, 1);
  assert.equal(read().object.variableModes?.pose_x, 'add');
});

test('nested variables bind only the selected object and preserve an existing curve', () => {
  const group = createVisualObject('group'), first = createVisualObject('text'), second = createVisualObject('text');
  first.curves = { rotation: [{ at: 0, value: 0, easing: 'linear' }] }; group.children = [first, second];
  const { project, graph, node, expose, read } = fixture(group);
  const id = expose('pose_x', first.instanceId);
  assert.ok(id); assert.equal(graph.exposedInputs.length, 0);
  const firstView = read(first.instanceId);
  assert.ok(compositionFieldBinding(graph, firstView, ['keyframes', 0, 'x']).publicPath);
  assert.deepEqual(read().object.parameters![0].targets, [{ instanceId: first.instanceId, path: ['keyframes', 0, 'x'] }]);
  setCompositionField(project, graph, node.id, group.instanceId, ['parameterValues', id], .28);
  assert.equal(read(first.instanceId).action.keyframes[0].x, .28); assert.equal(read(second.instanceId).action.keyframes[0].x, .5);
  setCompositionPose(project, graph, node.id, first.instanceId, 0, { x: .2, y: .6 });
  assert.equal(read(first.instanceId).action.keyframes[0].x, .2); assert.equal(read(first.instanceId).object.keyframes[0].x, .5);
  assert.equal(read(first.instanceId).object.keyframes[0].y, .6);
  assert.throws(() => toggleCompositionKeyframe(project, graph, node.id, first.instanceId, 0, 'x'), /解除关联/);
  const rotation = expose('pose_rotation', first.instanceId);
  assert.ok(rotation); assert.equal(read(first.instanceId).object.variableModes?.pose_rotation, 'add');
  assert.equal(visualPose(read(first.instanceId).action, 0).rotation, 0);
});

test('wrong variable types do not corrupt resolved poses, opacity remains within its drawing range', () => {
  const object = createVisualObject('text'); object.variableFields = ['pose_x', 'pose_opacity'];
  for (const invalid of [NaN, Infinity, true, '0.9']) assert.equal(applyVisualInputs(object, { pose_x: invalid }).keyframes[0].x, .5);
  assert.equal(applyVisualInputs(object, { pose_opacity: 2 }).keyframes[0].opacity, 1);
  assert.equal(applyVisualInputs(object, { pose_opacity: -1 }).keyframes[0].opacity, 0);
});

test('removing a composition variable keeps only its value without baking a sibling or disconnecting a parent', () => {
  const group = createVisualObject('group'), child = createVisualObject('text'); group.children = [child];
  const { project, graph, node, read, expose } = fixture(group);
  const horizontal = expose('pose_x', child.instanceId)!, vertical = expose('pose_y', child.instanceId)!;
  setCompositionField(project, graph, node.id, group.instanceId, ['parameterValues', horizontal], .4);
  setCompositionField(project, graph, node.id, group.instanceId, ['parameterValues', vertical], .8);
  removeCompositionParameter(project, graph, node.id, group.instanceId, horizontal);
  const current = read(child.instanceId);
  assert.equal(current.object.keyframes[0].x, .4); assert.equal(current.action.keyframes[0].y, .8);
  assert.equal(current.object.keyframes[0].y, .5); assert.deepEqual(current.object.variableFields, ['pose_y']);
  toggleCompositionKeyframe(project, graph, node.id, child.instanceId, 0, 'x');
  expose('parameter_' + vertical);
  const before = structuredClone(graph);
  assert.throws(() => removeCompositionParameter(project, graph, node.id, group.instanceId, vertical), /上一级/);
  assert.deepEqual(graph, before);
});
