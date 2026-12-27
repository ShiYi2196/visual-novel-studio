import test from 'node:test';
import assert from 'node:assert/strict';
import { blueprintNodeDefaults } from '../src/core/blueprint';
import { blueprintGraphSchema, type BlueprintGraph, type BlueprintNode } from '../src/core/model';
import { computeBlueprintAlignment, type BlueprintAlignOperation, type BlueprintNodeBounds } from '../src/core/blueprint-align';
import { blueprintMeasuredNodeSize } from '../src/core/blueprint-node-layout';

function node(id: string, x: number, y: number): BlueprintNode { return { ...blueprintNodeDefaults('delay'), id, x, y }; }
function graph(nodes: BlueprintNode[], links: BlueprintGraph['links'] = []): BlueprintGraph {
  return blueprintGraphSchema.parse({ id: 'alignment', name: '排列测试', kind: 'function', nodes, links, exposedInputs: [], exposedOutputs: [] });
}
function fixture() {
  const g = graph([node('a', 0, 20), node('b', 200, 100), node('c', 600, 300)]);
  const bounds = new Map<string, BlueprintNodeBounds>([
    ['a', { x: 0, y: 20, width: 100, height: 60 }],
    ['b', { x: 200, y: 100, width: 200, height: 100 }],
    ['c', { x: 600, y: 300, width: 100, height: 80 }],
  ]);
  return { g, bounds, selection: { nodeIds: ['c', 'a', 'b'] } };
}
const link = (id: string, from: string, to: string) => ({ id, fromNodeId: from, fromPinId: 'exec_out', toNodeId: to, toPinId: 'exec_in' });

for (const [operation, axis, expected] of [
  ['alignLeft', 'x', [0, 0, 0]], ['alignCenterX', 'x', [300, 250, 300]], ['alignRight', 'x', [600, 500, 600]],
  ['alignTop', 'y', [20, 20, 20]], ['alignMiddleY', 'y', [170, 150, 160]], ['alignBottom', 'y', [320, 280, 300]],
] as const) test('measured node geometry: ' + operation, () => {
  const { g, bounds, selection } = fixture(), before = structuredClone(g), measurement = structuredClone(bounds);
  const result = computeBlueprintAlignment(g, selection, operation, bounds);
  assert.equal(result.changed, true);
  assert.deepEqual(g.nodes.map(item => (result.positions.get(item.id) ?? item)[axis]), expected);
  const other = axis === 'x' ? 'y' : 'x';
  for (const item of g.nodes) assert.equal((result.positions.get(item.id) ?? item)[other], item[other]);
  assert.deepEqual(g, before); assert.deepEqual(bounds, measurement);
});

for (const [operation, axis, expected] of [
  ['distributeHorizontal', 'x', 250], ['distributeVertical', 'y', 145],
] as const) test('center distribution keeps both endpoints: ' + operation, () => {
  const { g, bounds, selection } = fixture();
  const result = computeBlueprintAlignment(g, selection, operation, bounds);
  assert.deepEqual([...result.positions.keys()], ['b']); assert.equal(result.positions.get('b')![axis], expected);
  assert.equal(result.positions.has('a'), false); assert.equal(result.positions.has('c'), false);
});

test('distribute in spatial order, retain fractional endpoints and round only moved coordinates to half pixels', () => {
  const g = graph([node('c', 501.3, 0), node('b', 40, 10), node('a', .3, 20)]);
  const bounds = new Map(g.nodes.map(item => [item.id, { ...item, width: 100, height: 80 }]));
  const result = computeBlueprintAlignment(g, { nodeIds: ['b', 'a', 'c'] }, 'distributeHorizontal', bounds);
  assert.equal(result.positions.get('b')!.x, 251); assert.equal(result.positions.get('b')!.y, 10);
  assert.equal(result.positions.has('a'), false); assert.equal(result.positions.has('c'), false);
});

test('threshold and selection guards return a no-op without history-worthy positions', () => {
  const g = graph([node('a', 0, 0), node('b', .2, 30)]), bounds = new Map<string, BlueprintNodeBounds>();
  const result = computeBlueprintAlignment(g, { nodeIds: ['a', 'b', 'b'] }, 'alignLeft', bounds);
  assert.equal(result.changed, false); assert.equal(result.positions.size, 0);
  for (const operation of ['alignLeft', 'alignCenterX', 'alignRight', 'alignTop', 'alignMiddleY', 'alignBottom'] as BlueprintAlignOperation[]) {
    assert.match(computeBlueprintAlignment(g, { nodeIds: ['a'] }, operation, bounds).reason!, /至少 2/);
  }
  assert.match(computeBlueprintAlignment(g, { nodeIds: ['a', 'b'] }, 'distributeHorizontal', bounds).reason!, /至少 3/);
  assert.match(computeBlueprintAlignment(g, { nodeIds: ['a', 'missing'] }, 'alignLeft', bounds).reason!, /已变化/);
  assert.match(computeBlueprintAlignment(g, { nodeIds: ['a', 'b'] }, 'straightenConnections', bounds).reason!, /相连/);
});

test('missing and unusable measurements use conservative layout sizes independently', () => {
  const a = node('a', 0, 0), b = { ...blueprintNodeDefaults('comment'), id: 'b', x: 300, y: 300 };
  const g = graph([a, b]);
  const bounds = new Map<string, BlueprintNodeBounds>([['a', { x: 0, y: 0, width: 30, height: NaN }]]);
  const result = computeBlueprintAlignment(g, { nodeIds: ['a', 'b'] }, 'alignRight', bounds);
  assert.equal(result.positions.get('a')!.x, 300 + blueprintMeasuredNodeSize(b).width - 30);
  const height = computeBlueprintAlignment(g, { nodeIds: ['a', 'b'] }, 'alignBottom', bounds);
  assert.equal(height.positions.get('a')!.y, 300 + blueprintMeasuredNodeSize(b).height - blueprintMeasuredNodeSize(a).height);
});

test('straighten a reversed-storage chain in topological order using exact port offsets', () => {
  const g = graph([node('c', 600, 300), node('b', 300, 200), node('a', 0, 0)], [link('bc', 'b', 'c'), link('ab', 'a', 'b')]);
  const before = structuredClone(g);
  const offsets = new Map([['a:exec_out', 40], ['b:exec_in', 20], ['b:exec_out', 60], ['c:exec_in', 30]]);
  const result = computeBlueprintAlignment(g, { nodeIds: ['a', 'b', 'c'] }, 'straightenConnections', new Map(), offsets);
  assert.deepEqual(result.positions.get('b'), { x: 300, y: 20 });
  assert.deepEqual(result.positions.get('c'), { x: 600, y: 50 });
  assert.equal(result.positions.has('a'), false); assert.deepEqual(g, before);
  for (const item of g.nodes) Object.assign(item, result.positions.get(item.id));
  assert.equal(computeBlueprintAlignment(g, { nodeIds: ['a', 'b', 'c'] }, 'straightenConnections', new Map(), offsets).changed, false);
});

test('explicit selected edge moves only its downstream node with per-port midpoint fallback', () => {
  const g = graph([node('a', 0, 0), node('b', 300, 400), node('c', 600, 600)], [link('ab', 'a', 'b'), link('bc', 'b', 'c')]);
  const bounds = new Map<string, BlueprintNodeBounds>([['a', { x: 0, y: 0, width: 100, height: 100 }], ['b', { x: 300, y: 400, width: 100, height: 200 }]]);
  const result = computeBlueprintAlignment(g, { nodeIds: [], linkIds: ['ab'] }, 'straightenConnections', bounds, new Map([['a:exec_out', Infinity]]));
  assert.deepEqual([...result.positions], [['b', { x: 300, y: -50 }]]);
  assert.match(computeBlueprintAlignment(g, { nodeIds: [], linkIds: ['gone'] }, 'straightenConnections', bounds).reason!, /已变化/);
});

test('data links can straighten without changing their value semantics', () => {
  const source = { ...blueprintNodeDefaults('literal'), id: 'a', x: 0, y: 0 };
  source.pins[0].dataType = 'number'; source.properties.value = 3;
  const target = { ...blueprintNodeDefaults('abs'), id: 'b', x: 300, y: 300 };
  const g = graph([source, target], [{ id: 'data', fromNodeId: 'a', fromPinId: 'value', toNodeId: 'b', toPinId: 'value' }]);
  const result = computeBlueprintAlignment(g, { nodeIds: ['a', 'b'] }, 'straightenConnections', new Map(), new Map([['a:value', 25], ['b:value', 50]]));
  assert.deepEqual(result.positions.get('b'), { x: 300, y: -25 });
  assert.equal(g.nodes[0].properties.value, 3); assert.equal(g.links[0].fromPinId, 'value');
});

test('cyclic, conflicting convergence and invalid links reject the whole layout proposal', () => {
  const g = graph([node('a', 0, 0), node('b', 300, 100), node('c', 600, 500)], [link('ac', 'a', 'c'), link('bc', 'b', 'c')]);
  const offsets = new Map(g.nodes.flatMap(item => [[item.id + ':exec_out', 20], [item.id + ':exec_in', 20]] as [string, number][]));
  const before = structuredClone(g), selection = { nodeIds: ['a', 'b', 'c'] };
  const conflict = computeBlueprintAlignment(g, selection, 'straightenConnections', new Map(), offsets);
  assert.equal(conflict.changed, false); assert.equal(conflict.positions.size, 0); assert.match(conflict.reason!, /冲突/); assert.deepEqual(g, before);
  g.links = [link('ab', 'a', 'b'), link('ba', 'b', 'a')];
  assert.match(computeBlueprintAlignment(g, selection, 'straightenConnections', new Map()).reason!, /回路/);
  g.links = [{ ...link('ab', 'a', 'b'), fromPinId: 'missing' }];
  assert.match(computeBlueprintAlignment(g, selection, 'straightenConnections', new Map()).reason!, /端口无效/);
});

test('out-of-range coordinates never produce nonfinite or partial results', () => {
  const { g, selection, bounds } = fixture();
  g.nodes[0].x = Number.MAX_VALUE; bounds.delete('a');
  const result = computeBlueprintAlignment(g, selection, 'alignRight', bounds);
  assert.equal(result.changed, false); assert.equal(result.positions.size, 0); assert.match(result.reason!, /无效/);
});
