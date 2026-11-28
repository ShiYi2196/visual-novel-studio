import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, connectBlueprintPins } from '../src/core/blueprint';
import { blueprintFromPerformance } from '../src/core/blueprint-authoring';
import { compositionObject, setCompositionField, setCompositionParticleRegion } from '../src/core/composition-timeline';
import { createProject, projectSchema, type VisualObject } from '../src/core/model';
import { particleEmissionRect, withParticleSource, type ParticleEmissionRect } from '../src/core/particle-authoring';
import { addProjectGraphs } from '../src/core/project-resources';
import { createVisualObject } from '../src/core/visual-object';
import { instantiateVisualComposition } from '../src/core/visual-composition';
import { exposeVisualClipVariable } from '../src/renderer/timeline-variable-authoring';

function fixture(particle: VisualObject, nested = false) {
  const project = createProject('发射区域编辑'), root = nested ? { ...createVisualObject('group'), retimeOnDuration: true, children: [particle] } : particle;
  const graph = blueprintFromPerformance(project, [root]); addProjectGraphs(project, graph);
  const node = graph.nodes.find(item => item.type === 'savedAction')!;
  const current = () => compositionObject(project, graph, node.id, particle.instanceId);
  const change = (patch: Partial<ParticleEmissionRect>) => setCompositionParticleRegion(project, graph, node.id, particle.instanceId, patch);
  const expose = (key: string) => exposeVisualClipVariable(project, graph, node.id, particle.instanceId, { key });
  return { project, graph, root, node, current, change, expose };
}

test('one region edit can write timeline, literal and local axes without baking overrides into the emitter', () => {
  const particle = createVisualObject('particles'); particle.variableFields = ['particleRectHeight'];
  const { project, graph, node, current, change, expose } = fixture(particle);
  expose('particleRectWidth'); node.properties.object_particleRectHeight = .6;
  const links = structuredClone(graph.links), original = current().object;
  change({ x: -.15, width: .73, height: .55 });
  assert.deepEqual(current().object, { ...original, particles: { ...original.particles, rect: { x: -.15, y: 0, width: 1, height: 1 } } });
  assert.deepEqual(particleEmissionRect(current().action), { x: -.15, y: 0, width: .73, height: .55 });
  assert.equal(graph.exposedInputs[0].defaultValue, .73); assert.equal(node.properties.object_particleRectHeight, .55);
  assert.deepEqual(graph.links, links); projectSchema.parse(project);
});

test('computed or invalid dimensions reject the complete patch, never just its later axes', () => {
  const particle = createVisualObject('particles'); particle.variableFields = ['particleRectX'];
  const { project, graph, node, current, change, expose } = fixture(particle);
  expose('particleRectWidth');
  const literal = blueprintNodeDefaults('literal'); literal.properties.value = .24; literal.pins[0].dataType = 'number'; graph.nodes.push(literal);
  assert.equal(connectBlueprintPins(graph, literal.id, 'value', node.id, 'object_particleRectX'), undefined);
  const snapshot = structuredClone(project);
  assert.throws(() => change({ y: .3, width: .6, x: .5 }), /蓝图计算/);
  assert.throws(() => change({ width: .6, height: 0 }), /区域高度/);
  assert.throws(() => change({ y: Infinity }), /区域纵向位置/);
  assert.deepEqual(project, snapshot);
  change({ x: .24, y: -.2 }); assert.deepEqual(particleEmissionRect(current().action), { x: .24, y: -.2, width: 1, height: 1 });
});

test('two axes sharing a variable accept one common value but not two incompatible values', () => {
  const particle = createVisualObject('particles'); particle.variableFields = ['particleRectHeight'];
  const { graph, project, node, change, current, expose } = fixture(particle);
  expose('particleRectWidth');
  const reader = graph.nodes.find(item => item.type === 'getInput')!;
  assert.equal(connectBlueprintPins(graph, reader.id, 'value', node.id, 'object_particleRectHeight'), undefined);
  const before = structuredClone(project);
  assert.throws(() => change({ x: .2, width: .4, height: .65 }), /同一变量/); assert.deepEqual(project, before);
  change({ width: .4, height: .4 }); assert.equal(current().object.particles?.rect, undefined);
  assert.deepEqual(particleEmissionRect(current().action), { x: 0, y: 0, width: .4, height: .4 });
});

test('nested retimed text forwards a group variable without changing object pose, clock or other glyph settings', () => {
  const particle = withParticleSource(createVisualObject('particles'), 'text');
  const { root, project, graph, node, current, change, expose } = fixture(particle, true);
  const parameter = expose('glyphRectWidth'); assert.ok(parameter);
  setCompositionField(project, graph, node.id, root.instanceId, ['duration'], 9);
  const before = current(); assert.notEqual(before.scale, 1);
  change({ x: -.3, y: .26, width: .7 });
  const next = current(); assert.deepEqual([next.at, next.until, next.scale], [before.at, before.until, before.scale]);
  assert.deepEqual(next.object, { ...before.object, glyphParticles: { ...before.object.glyphParticles, rect: { x: -.3, y: .26, width: 1, height: 1 } } });
  assert.deepEqual(particleEmissionRect(next.action), { x: -.3, y: .26, width: .7, height: 1 }); assert.equal(graph.exposedInputs.length, 0);
  projectSchema.parse(project);
});

test('a particle inside a referenced resource cannot receive a transient snapshot edit', () => {
  const project = createProject('引用读写'), group = createVisualObject('group'); group.children = [createVisualObject('particles')];
  const resource = blueprintFromPerformance(project, [group]); resource.visualComposition = true; addProjectGraphs(project, resource);
  const wrapper = instantiateVisualComposition(project, resource.id, 'region_instance'), graph = blueprintFromPerformance(project, [wrapper]); addProjectGraphs(project, graph);
  const node = graph.nodes.find(item => item.type === 'savedAction')!, saved = node.properties.action;
  assert.throws(() => setCompositionParticleRegion(project, graph, node.id, wrapper.children![0].children![0].instanceId, { y: .25 }), /请在组合资源/);
  assert.equal(saved, node.properties.action);
});
