import assert from 'node:assert/strict';
import test from 'node:test';
import type { RuntimeEvent } from '../src/core/bridge';
import { currentInteractionLocation } from '../src/core/interaction-location';
import { createProject, newNode } from '../src/core/model';

function fixture() {
  const project = createProject();
  const node = newNode('interaction', project.scenes[0].id);
  assert.ok(node.kind === 'interaction');
  node.hotspots = ['one', 'two', 'three', 'four'].map(id => ({ ...node.hotspots[0], id, name: '同名区域' }));
  project.nodes.push(node);
  const position: RuntimeEvent = { kind: 'position', nodeId: node.id, message: '', hotspots: [
    { id: 'one', status: 'character' }, { id: 'two', status: 'object' }, { id: 'three', status: 'available' }, { id: 'four', status: 'condition' },
  ] };
  return { project, node, position, snapshot: structuredClone(project) };
}

test('互动定位按区域 ID 和上报状态选择舞台字段，可应对重排和同名', () => {
  const { snapshot, project, node, position } = fixture();
  node.hotspots.reverse();
  assert.deepEqual(currentInteractionLocation(snapshot, project, position, 'two'), { nodeId: node.id, hotspotId: 'two', field: 'object' });
  assert.equal(currentInteractionLocation(snapshot, project, position, 'one')?.field, 'condition');
  assert.equal(currentInteractionLocation(snapshot, project, position, 'four')?.field, 'condition');
  assert.equal(currentInteractionLocation(snapshot, project, position, 'three')?.field, 'area');
  assert.equal(currentInteractionLocation(snapshot, project, position, 'missing'), undefined);
});

test('互动定位拒绝已删除、改条件、重复、未上报的区域和其他工程的快照', () => {
  const { snapshot, project, node, position } = fixture();
  const locate = () => currentInteractionLocation(snapshot, project, position, 'one');
  assert.equal(currentInteractionLocation(snapshot, project, { ...position, kind: 'log' }, 'one'), undefined);
  assert.equal(currentInteractionLocation(snapshot, project, { ...position, hotspots: [] }, 'one'), undefined);
  assert.equal(currentInteractionLocation(snapshot, { ...project, id: 'other' }, position, 'one'), undefined);
  node.hotspots.push({ ...node.hotspots[0] });
  assert.equal(locate(), undefined);
  node.hotspots.pop();
  node.hotspots[0].condition = { kind: 'compare', variableId: 'value', operator: 'eq', value: true };
  assert.equal(locate(), undefined);
  node.hotspots.shift();
  assert.equal(locate(), undefined);
});
