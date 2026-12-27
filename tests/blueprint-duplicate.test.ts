import test from 'node:test';
import assert from 'node:assert/strict';
import { blueprintNodeDefaults } from '../src/core/blueprint';
import { blueprintGraphSchema, createProject, projectSchema, type BlueprintGraph, type BlueprintNode } from '../src/core/model';
import { duplicateBlueprintSelection } from '../src/core/blueprint-duplicate';
import { mutateProject } from '../src/core/project-mutation';
import { validateBlueprints } from '../src/core/blueprint-validation';

function node(id: string, type: BlueprintNode['type'] = 'delay', x = 0, y = 0): BlueprintNode {
  return { ...blueprintNodeDefaults(type), id, x, y };
}
function graph(nodes: BlueprintNode[], links: BlueprintGraph['links'] = []): BlueprintGraph {
  return blueprintGraphSchema.parse({ id: 'duplicate', name: '复制测试', kind: 'function', nodes, links, exposedInputs: [], exposedOutputs: [] });
}
const wire = (id: string, fromNodeId: string, fromPinId: string, toNodeId: string, toPinId: string) => ({ id, fromNodeId, fromPinId, toNodeId, toPinId });

function fixture() {
  return graph([node('entry', 'event'), node('first', 'delay', 100, 50), node('second', 'return', 400, 100), node('route', 'uiComponentRoute', 1000, 400)], [
    wire('start', 'entry', 'exec', 'first', 'exec_in'), wire('inner', 'first', 'exec_out', 'second', 'exec_in'),
  ]);
}

test('multiple selected nodes preserve internal wiring and omit protected entry/route nodes', () => {
  const g = fixture(), before = structuredClone(g), originalNodes = [...g.nodes], originalLinks = [...g.links];
  const result = duplicateBlueprintSelection(g, ['entry', 'second', 'route', 'first', 'first']);
  assert.equal(result.omittedEvent, true); assert.equal(result.omittedRouteCount, 1);
  assert.equal(result.nodeIds.length, 2); assert.equal(result.linkIds.length, 1);
  const copies = result.nodeIds.map(id => g.nodes.find(item => item.id === id)!);
  assert.deepEqual(copies.map(item => [item.type, item.x, item.y]), [['delay', 148, 98], ['return', 448, 148]]);
  const edge = g.links.find(item => item.id === result.linkIds[0])!;
  assert.deepEqual({ ...edge, id: 'inner' }, { ...before.links[1], fromNodeId: copies[0].id, toNodeId: copies[1].id });
  assert.deepEqual(g.nodes.slice(0, 4), before.nodes); assert.deepEqual(g.links.slice(0, 2), before.links);
  originalNodes.forEach((item, index) => assert.equal(g.nodes[index], item));
  originalLinks.forEach((item, index) => assert.equal(g.links[index], item));
  assert.ok(result.nodeIds.every(id => id.startsWith('bpnode_'))); assert.ok(result.linkIds.every(id => id.startsWith('bplink_')));
  assert.equal(new Set([...g.nodes, ...g.links].map(item => item.id)).size, g.nodes.length + g.links.length);
  assert.deepEqual(blueprintGraphSchema.parse(JSON.parse(JSON.stringify(g))), g);
});

test('copied pins, nested values and resource references are detached but not reinterpreted', () => {
  const source = node('source', 'makeUiTransform');
  source.properties.value = { x: 20, opacity: .8 }; source.pins[0].defaultValue = { x: 5 };
  source.properties.assetId = 'stable_asset';
  const g = graph([source]), result = duplicateBlueprintSelection(g, ['source']);
  const copy = g.nodes.find(item => item.id === result.nodeIds[0])!;
  assert.equal(copy.properties.assetId, 'stable_asset');
  assert.notEqual(copy.properties, g.nodes[0].properties); assert.notEqual(copy.pins, g.nodes[0].pins);
  (copy.properties.value as { x: number }).x = 99; (copy.pins[0].defaultValue as { x: number }).x = 77;
  assert.deepEqual(g.nodes[0].properties.value, { x: 20, opacity: .8 }); assert.deepEqual(g.nodes[0].pins[0].defaultValue, { x: 5 });
});

test('boundary edges and edges to omitted nodes are never copied', () => {
  const g = fixture(), result = duplicateBlueprintSelection(g, ['entry', 'first']);
  assert.equal(result.nodeIds.length, 1); assert.deepEqual(result.linkIds, []); assert.equal(g.links.length, 2);
});

test('all-filtered, empty and stale selections reject atomically', () => {
  const g = fixture(), before = structuredClone(g);
  for (const [ids, message] of [[[], /先选中/], [['entry', 'route'], /不支持复制/], [['first', 'gone'], /已变化/]] as const) {
    assert.throws(() => duplicateBlueprintSelection(g, ids), message); assert.deepEqual(g, before);
  }
});

test('512 node limit accepts the boundary and rejects overflow without partial mutation', () => {
  const g = graph(Array.from({ length: 511 }, (_, index) => node('item_' + index, 'comment', index * 100, 0)));
  const accepted = duplicateBlueprintSelection(g, ['item_0']); assert.equal(accepted.nodeIds.length, 1); assert.equal(g.nodes.length, 512);
  const before = structuredClone(g);
  assert.throws(() => duplicateBlueprintSelection(g, ['item_1']), /512.*2048/); assert.deepEqual(g, before);
});

function linkCapacityGraph(count: number): BlueprintGraph {
  const a = node('a', 'sequence'), b = node('b'), c = node('c');
  const input = a.pins[0], base = a.pins[1];
  a.pins = [input, ...Array.from({ length: count }, (_, index) => ({ ...base, id: 'then_' + index, name: '出口 ' + index }))];
  return graph([a, b, c], Array.from({ length: count }, (_, index) => wire('wire_' + index, 'a', 'then_' + index, index === 0 ? 'b' : 'c', 'exec_in')));
}

test('2048 link limit counts only duplicated internal edges and refuses a full graph atomically', () => {
  const g = linkCapacityGraph(2047);
  const result = duplicateBlueprintSelection(g, ['a', 'b']);
  assert.equal(result.linkIds.length, 1); assert.equal(g.links.length, 2048);
  const before = structuredClone(g);
  assert.throws(() => duplicateBlueprintSelection(g, ['a', 'b']), /2048/); assert.deepEqual(g, before);
  assert.equal(duplicateBlueprintSelection(g, ['b']).linkIds.length, 0, 'no internal edges do not consume the link budget');
});

test('placement avoids exact original-node collisions while preserving relative layout', () => {
  const g = graph([node('a', 'comment', 0, 0), node('b', 'comment', 100, 20), node('obstacle', 'comment', 48, 48)]);
  const result = duplicateBlueprintSelection(g, ['a', 'b']);
  const [a, b] = result.nodeIds.map(id => g.nodes.find(item => item.id === id)!);
  assert.deepEqual([a.x, a.y], [72, 72]); assert.deepEqual([b.x - a.x, b.y - a.y], [100, 20]);
  const repeated = duplicateBlueprintSelection(g, ['a'], { x: 0, y: 0 });
  assert.deepEqual(g.nodes.filter(item => repeated.nodeIds.includes(item.id)).map(item => [item.x, item.y]), [[24, 24]]);
});

test('invalid offsets, overflow and invalid internal ports leave the original graph intact', () => {
  const g = fixture(), before = structuredClone(g);
  for (const offset of [{ x: NaN, y: 0 }, { x: 0, y: Infinity }, { x: Number.MAX_SAFE_INTEGER, y: 0 }]) {
    assert.throws(() => duplicateBlueprintSelection(g, ['first', 'second'], offset), /偏移|位置/); assert.deepEqual(g, before);
  }
  g.links[1].fromPinId = 'deleted'; const malformed = structuredClone(g);
  assert.throws(() => duplicateBlueprintSelection(g, ['first', 'second']), /失效连线/); assert.deepEqual(g, malformed);
});

test('ID collision after detached preparation cannot append half a duplicate', context => {
  const id = 'bpnode_00000000000040008000000000000001', g = graph([node(id)]), before = structuredClone(g);
  context.mock.method(globalThis.crypto, 'randomUUID', () => '00000000-0000-4000-8000-000000000001');
  assert.throws(() => duplicateBlueprintSelection(g, [id]), /标识.*冲突/); assert.deepEqual(g, before);
});

test('native/script and timeline authoring cannot be changed as an ordinary node-only duplicate', () => {
  const g = fixture();
  for (const patch of [{ native: { packageId: 'author.package', entryId: 'entry' } }, { timelineComponent: true }, { timeline: { tracks: [], clips: [] } }]) {
    const candidate = { ...g, ...patch }, before = structuredClone(candidate);
    assert.throws(() => duplicateBlueprintSelection(candidate, ['first']), /代码入口|时间轴/); assert.deepEqual(candidate, before);
  }
});

test('legal authoring fixture survives Immer transaction, full diagnostics and save parsing', () => {
  const project = createProject('复制事务'), g = fixture();
  g.nodes = g.nodes.filter(item => item.id !== 'route');
  project.blueprints = [g];
  assert.deepEqual(validateBlueprints(project), []); assert.equal(projectSchema.safeParse(project).success, true);
  const before = structuredClone(project);
  const changed = mutateProject(project, draft => { duplicateBlueprintSelection(draft.blueprints[0], ['first', 'second']); });
  assert.deepEqual(project, before); assert.equal(changed.blueprints[0].nodes.length, 5);
  assert.deepEqual(validateBlueprints(changed), []);
  assert.deepEqual(projectSchema.parse(JSON.parse(JSON.stringify(changed))).blueprints, changed.blueprints);
});
