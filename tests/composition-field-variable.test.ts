import test from 'node:test';
import assert from 'node:assert/strict';
import { blueprintNodeDefaults, connectBlueprintPins } from '../src/core/blueprint';
import { blueprintFromPerformance } from '../src/core/blueprint-authoring';
import { compositionFieldBinding, compositionObject } from '../src/core/composition-timeline';
import { createProject } from '../src/core/model';
import { addProjectGraphs } from '../src/core/project-resources';
import { createVisualObject } from '../src/core/visual-object';
import { exposeTimelineVariable, exposeVisualClipVariable } from '../src/renderer/timeline-variable-authoring';

function fixture(localOverride?: number) {
  const project = createProject('组合时长变量');
  const child = { ...createVisualObject('text'), startAt: .5, duration: localOverride === undefined ? 2 : 1 };
  const group = { ...createVisualObject('group'), duration: 6, retimeOnDuration: true, children: [child] };
  const graph = blueprintFromPerformance(project, [group]);
  addProjectGraphs(project, graph);
  const node = graph.nodes.find(item => item.type === 'savedAction')!;
  const read = () => compositionObject(project, graph, node.id, child.instanceId);
  const pinId = compositionFieldBinding(graph, read(), ['duration']).pinId!;
  if (localOverride !== undefined) node.properties[pinId] = localOverride;
  exposeTimelineVariable(graph, node.id, 'object_duration');
  graph.exposedInputs[0].defaultValue = 12;
  return { project, graph, node, child, group, pinId, read };
}

for (const localOverride of [undefined, 2]) {
  test(`exposing a retimed child duration preserves its displayed timing (${localOverride === undefined ? 'authored' : 'local override'})`, () => {
    const { project, graph, node, child, group, read } = fixture(localOverride);
    const before = read();
    assert.equal(before.action.duration, 4);
    assert.equal(compositionFieldBinding(graph, before, ['duration']).storedValue, 2);

    const id = exposeVisualClipVariable(project, graph, node.id, child.instanceId, { key: 'duration' });
    assert.ok(id);
    const after = read();
    assert.equal(after.action.duration, 4);
    assert.equal(after.at, before.at);
    assert.equal(after.until, before.until);
    assert.equal(compositionObject(project, graph, node.id, group.instanceId).object.parameters?.find(item => item.id === id)?.defaultValue, 2);
    assert.equal(graph.exposedInputs.length, 1);

    const bound = structuredClone(graph);
    exposeVisualClipVariable(project, graph, node.id, child.instanceId, { key: 'duration' });
    exposeVisualClipVariable(project, graph, node.id, group.instanceId, { key: 'duration' });
    exposeVisualClipVariable(project, graph, node.id, child.instanceId, { key: 'x' });
    assert.deepEqual(graph, bound);
  });
}

test('a computed clip property cannot be replaced by a timeline or composition variable', () => {
  const { project, graph, node, child, pinId, read } = fixture();
  const reader = blueprintNodeDefaults('literal');
  reader.properties.value = 2;
  reader.pins[0].dataType = 'number';
  graph.nodes.push(reader);
  assert.equal(connectBlueprintPins(graph, reader.id, 'value', node.id, pinId), undefined);
  assert.equal(compositionFieldBinding(graph, read(), ['duration']).computed, true);

  const before = structuredClone(graph);
  exposeVisualClipVariable(project, graph, node.id, child.instanceId, { key: 'duration' });
  exposeTimelineVariable(graph, node.id, pinId);
  assert.deepEqual(graph, before);
});
