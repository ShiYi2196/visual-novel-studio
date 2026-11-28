import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { blueprintFromPerformance, rawSavedBlueprintAction } from '../src/core/blueprint-authoring';
import { compositionObject, compositionParticleSourceImpact, editCompositionEffects, setCompositionField } from '../src/core/composition-timeline';
import { createProject, projectSchema, type Project, type VisualObject } from '../src/core/model';
import { editedParticleNumber, particleNumberFieldValues, particleNumberSettings, particleRegionKeys, particleSourceClockValue, particleVariableBlockReason, withParticleSource } from '../src/core/particle-authoring';
import { assertTimelineParticleDefault } from '../src/core/particle-variable-values';
import { addProjectGraphs } from '../src/core/project-resources';
import { applyVisualInputs, createVisualObject, visualClipInputFields, visualInputFields, visualParticles } from '../src/core/visual-object';
import { exposeVisualClipVariable } from '../src/renderer/timeline-variable-authoring';
import { createBlueprintRuntime } from '../src/runtime/blueprint-runtime';
import { pythonLiteral } from '../src/runtime/literals';
import { visualObjectRuntime } from '../src/runtime/visual-objects';

function fixture(particle: VisualObject, nested = false) {
  const project = createProject('粒子属性变量'), root = nested ? { ...createVisualObject('group'), retimeOnDuration: true, children: [particle] } : particle;
  const graph = blueprintFromPerformance(project, [root], '粒子演出');
  addProjectGraphs(project, graph);
  const node = graph.nodes.find(item => item.type === 'savedAction')!;
  const view = () => compositionObject(project, graph, node.id, particle.instanceId);
  const expose = (key: string) => exposeVisualClipVariable(project, graph, node.id, particle.instanceId, { key });
  return { project, root, graph, node, view, expose };
}

test('particle variable candidates follow the active source; unused candidates add no blueprint pins', () => {
  const plain = createVisualObject('particles'), glyph = withParticleSource(plain, 'text');
  for (const [object, count, prefix, keyPrefix] of [[plain, 12, 'particles', 'particle'], [glyph, 10, 'glyphParticles', 'glyph']] as const) {
    const candidates = particleNumberFieldValues(object);
    assert.equal(candidates.length, count);
    for (const field of candidates) {
      assert.equal(field.path[0], prefix);
      assert.ok(visualClipInputFields(object).some(item => item.key === field.key));
      assert.equal(visualInputFields(object).some(item => item.key === field.key), field.key === 'glyphSeed');
    }
    const { x, y, width, height } = particleRegionKeys(object);
    assert.deepEqual([x, y, width, height], ['RectX', 'RectY', 'RectWidth', 'RectHeight'].map(tail => keyPrefix + tail));
    assert.deepEqual([x, y, width, height].map(key => candidates.find(field => field.key === key)?.value), [0, 0, 1, 1]);
    assert.equal(particleNumberSettings(['children', 0, prefix, 'rect', 'width'])?.factor, 100);
  }
});

test('ordinary rectangle timeline variables preserve legacy authored defaults and block orphaning links', () => {
  const particle = createVisualObject('particles'), { project, graph, node, view, expose } = fixture(particle);
  const width = ['particles', 'rect', 'width'];
  expose('particleRectWidth');
  const [input] = graph.exposedInputs;
  assert.equal(input.defaultValue, 1);
  assert.equal(input.name, '区域宽度 %');
  assert.ok(node.pins.some(pin => pin.id === 'object_particleRectWidth'));
  assert.equal(view().object.particles?.rect, undefined);
  setCompositionField(project, graph, node.id, particle.instanceId, width, .32);
  assert.deepEqual(view().action.particles?.rect, { x: 0, y: 0, width: .32, height: 1 });
  for (const bad of [0, -1, false, '0.25', Infinity]) assert.throws(() => assertTimelineParticleDefault(graph, input.id, bad), /区域宽度/);
  const next = withParticleSource(view().action, 'text');
  const saved = node.properties.action, links = structuredClone(graph.links);
  assert.match(compositionParticleSourceImpact(graph, view(), next).blocked!, /区域宽度.*时间轴变量/);
  assert.throws(() => editCompositionEffects(project, graph, node.id, particle.instanceId, next), /切换来源/);
  assert.equal(node.properties.action, saved);
  assert.deepEqual(graph.links, links);
  assert.equal(input.defaultValue, .32);
  projectSchema.parse(project);
});

test('particle counts edit the single timeline default and keep the authored emitter unchanged', () => {
  const particle = createVisualObject('particles'), { project, graph, node, view, expose } = fixture(particle);
  expose('particleCount'); expose('particleCount');
  assert.deepEqual(graph.exposedInputs.map(input => [input.name, input.defaultValue]), [['粒子数量', 80]]);
  assert.equal(node.pins.filter(pin => pin.id === 'object_particleCount').length, 1);
  const id = graph.exposedInputs[0].id, tail = ['particles', 'count'];
  for (const bad of [0, 3.5, '24', false]) {
    assert.throws(() => assertTimelineParticleDefault(graph, id, bad), /粒子数量/);
    assert.throws(() => setCompositionField(project, graph, node.id, particle.instanceId, tail, bad), /粒子数量/);
  }
  setCompositionField(project, graph, node.id, particle.instanceId, tail, 24);
  assert.equal(graph.exposedInputs[0].defaultValue, 24);
  assert.equal(visualParticles(view().action, .35).length, 24);
  assert.equal(view().object.particles?.count, 80);
  const next = withParticleSource(view().action, 'text');
  assert.match(compositionParticleSourceImpact(graph, view(), next).blocked!, /粒子数量（时间轴变量）/);
  assert.throws(() => editCompositionEffects(project, graph, node.id, particle.instanceId, next), /切换来源/);
  projectSchema.parse(project);
});

test('particle size and speed use one driver; glyph size multiplier still combines with a size curve', () => {
  const particle = createVisualObject('particles'), { project, graph, node, view, expose } = fixture(particle);
  const curve = [{ at: 0, value: .5, easing: 'linear' as const }];
  let next = view().action;
  next.particles!.lifeCurves = { size: curve, speed: curve };
  editCompositionEffects(project, graph, node.id, particle.instanceId, next);
  for (const key of ['particleSize', 'particleEndSize', 'particleSpeed']) {
    assert.ok(particleVariableBlockReason(view().object, key));
    expose(key);
  }
  assert.equal(graph.exposedInputs.length, 0);
  next = view().action; delete next.particles!.lifeCurves;
  editCompositionEffects(project, graph, node.id, particle.instanceId, next);
  expose('particleSize');
  next = view().action; next.particles!.lifeCurves = { size: curve };
  assert.match(compositionParticleSourceImpact(graph, view(), next).blocked!, /寿命曲线.*初始大小/);
  assert.throws(() => editCompositionEffects(project, graph, node.id, particle.instanceId, next), /先解除关联/);
  const glyph = withParticleSource(createVisualObject('particles'), 'text');
  glyph.glyphParticles!.lifeCurves = { size: curve, forceX: curve };
  assert.equal(particleVariableBlockReason(glyph, 'glyphSizeScale'), undefined);
  assert.equal(particleVariableBlockReason(glyph, 'glyphMotionScale'), undefined);
  glyph.glyphParticles!.lifeCurves.forceY = curve;
  assert.ok(particleVariableBlockReason(glyph, 'glyphMotionScale'));
});

test('nested glyph variables retain source clock and area ratio across retiming', () => {
  const particle = withParticleSource(createVisualObject('particles'), 'text');
  const { project, root, graph, node, view, expose } = fixture(particle, true);
  setCompositionField(project, graph, node.id, root.instanceId, ['duration'], 6);
  const id = expose('glyphTimeScale'), width = expose('glyphRectWidth');
  assert.ok(id && width); assert.deepEqual(graph.exposedInputs, []);
  assert.equal(view().action.glyphParticles!.timeScale, .5);
  setCompositionField(project, graph, node.id, particle.instanceId, ['glyphParticles', 'timeScale'], particleSourceClockValue('glyphTimeScale', 2, view().scale));
  setCompositionField(project, graph, node.id, root.instanceId, ['parameterValues', width], .35);
  assert.equal(view().action.glyphParticles!.timeScale, 2); assert.equal(view().action.glyphParticles!.rect.width, .35);
  assert.equal(view().object.glyphParticles!.timeScale, 1); assert.equal(view().object.glyphParticles!.rect.width, 1);
  assert.throws(() => setCompositionField(project, graph, node.id, root.instanceId, ['parameterValues', width], 0), /区域宽度/);
  assert.equal(view().action.glyphParticles!.rect.width, .35);
  projectSchema.parse(project);
});

test('an unbound region axis can be edited in a legacy composition without baking forwarded axes', () => {
  const particle = createVisualObject('particles'), { project, root, graph, node, view, expose } = fixture(particle, true);
  const width = expose('particleRectWidth'); assert.ok(width);
  const path = ['parameterValues', width];
  setCompositionField(project, graph, node.id, root.instanceId, path, .35);
  setCompositionField(project, graph, node.id, root.instanceId, ['duration'], 6);
  assert.equal(view().object.particles?.rect, undefined);
  assert.deepEqual(view().action.particles?.rect, { x: 0, y: 0, width: .35, height: 1 });
  editCompositionEffects(project, graph, node.id, particle.instanceId, editedParticleNumber(view().action, 'particleRectY', -.28));
  assert.deepEqual(view().object.particles?.rect, { x: 0, y: -.28, width: 1, height: 1 });
  setCompositionField(project, graph, node.id, root.instanceId, path, .53);
  assert.deepEqual(view().action.particles?.rect, { x: 0, y: -.28, width: .53, height: 1 });
  assert.throws(() => setCompositionField(project, graph, node.id, root.instanceId, path, 0), /区域宽度/);
  assert.match(compositionParticleSourceImpact(graph, view(), withParticleSource(view().action, 'text')).blocked!, /区域宽度.*组合变量/);
  projectSchema.parse(project);
});

function pythonFunction(source: string, name: string) {
  const lines = source.split('\n'), index = lines.findIndex(line => line.startsWith('    def ' + name + '('));
  assert.ok(index >= 0, name);
  let end = index + 1;
  while (end < lines.length && (!lines[end].trim() || lines[end].startsWith('        '))) end++;
  return lines.slice(index, end).map(line => line.slice(4)).join('\n');
}

function particleInputPython(project: Project) {
  const definitions = visualObjectRuntime.split('\n').filter(line => /^    vn_visual_(default_particle_rect|particle_inputs) = /.test(line));
  assert.equal(definitions.length, 2);
  return ['import copy as vn_visual_copy', ...definitions.map(line => line.trimStart()), pythonFunction(createBlueprintRuntime(project), 'vn_bp_number'), pythonFunction(visualObjectRuntime, 'vn_visual_with_inputs')];
}

function runParticlePython(script: string) {
  const python = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(python, ['-I', '-B', '-c', script], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
  assert.ifError(result.error); assert.equal(result.status, 0, result.stderr || result.stdout);
}

test('exported particle inputs forward composition slots and accept integral computed numbers in Python', () => {
  const glyph = withParticleSource(createVisualObject('particles'), 'text'), { project, node, root, expose } = fixture(glyph, true), id = expose('glyphCount');
  assert.ok(id);
  const authored = rawSavedBlueprintAction(node); assert.ok(authored?.kind === 'visual');
  const paths = Object.fromEntries(visualInputFields(authored).map(field => [field.key, field.path]));
  const key = 'parameter_' + id, invalid = { [key]: 1.5 };
  assert.equal(applyVisualInputs(authored, { [key]: 9 }).children![0].glyphParticles!.count, 9);
  assert.throws(() => applyVisualInputs(authored, invalid), /字形粒子数量/);
  assert.equal(root.children![0].glyphParticles!.count, 200);
  const script = [...particleInputPython(project),
    `template = ${pythonLiteral(authored)}\npaths = ${pythonLiteral(paths)}\nkey = ${pythonLiteral(key)}`,
    'result = vn_visual_with_inputs(template, paths, {key: 18.0 / 2})',
    'count = result["children"][0]["glyphParticles"]["count"]\nassert len(range(count)) == 9\nassert template["children"][0]["glyphParticles"]["count"] == 200',
    'for bad in (True, "3", 0, 1.5):\n    try:\n        vn_visual_with_inputs(template, paths, {key: bad})\n    except Exception as error:\n        assert "字形粒子数量" in str(error)\n    else:\n        raise AssertionError(bad)',
  ].join('\n');
  runParticlePython(script);
});

test('generated Python samples ordinary rectangle positions and forwarded defaults the same as the editor', () => {
  const particle = createVisualObject('particles');
  particle.particles!.count = 8;
  particle.particles!.lifeCurves = {
    speed: [{ at: 0, value: .12, easing: 'linear' }, { at: 1, value: .35, easing: 'outquad' }],
    forceX: [{ at: 0, value: .4, easing: 'linear' }], forceY: [{ at: 0, value: -.25, easing: 'linear' }],
  };
  const { project, node, expose } = fixture(particle, true), id = expose('particleRectWidth'); assert.ok(id);
  const authored = rawSavedBlueprintAction(node); assert.ok(authored?.kind === 'visual');
  const paths = Object.fromEntries(visualInputFields(authored).map(field => [field.key, field.path]));
  const slot = 'parameter_' + id, values = { [slot]: .27 };
  const resolved = applyVisualInputs(authored, values).children![0];
  assert.deepEqual(resolved.particles?.rect, { x: 0, y: 0, width: .27, height: 1 });
  assert.equal(authored.children![0].particles?.rect, undefined);
  const negative = editedParticleNumber(editedParticleNumber(resolved, 'particleRectX', -.31), 'particleRectHeight', 1.62);
  const times = [0, .63, 2.13];
  const samples = [particle, resolved, negative].map(object => times.map(time => visualParticles(object, time)));
  const script = [...particleInputPython(project), 'import math as vn_visual_math',
    ...['vn_visual_curve', 'vn_particle_force_sampler', 'vn_particle_life_color', 'vn_visual_particles'].map(name => pythonFunction(visualObjectRuntime, name)), `
template = ${pythonLiteral(authored)}
paths = ${pythonLiteral(paths)}
slot = ${pythonLiteral(slot)}
legacy = template["children"][0]
resolved = vn_visual_with_inputs(template, paths, {slot: 27.0 / 100})["children"][0]
assert vn_visual_with_inputs(template, paths, {})["children"][0]["particles"]["rect"] == vn_visual_default_particle_rect
assert "rect" not in legacy["particles"]
assert resolved["particles"]["rect"] == ${pythonLiteral(resolved.particles?.rect)}
for bad in (0, False, "0.25", float("inf")):
    try:
        vn_visual_with_inputs(template, paths, {slot: bad})
    except Exception as error:
        assert "区域宽度" in str(error)
    else:
        raise AssertionError(bad)
for object_data, samples in zip((legacy, resolved, ${pythonLiteral(negative)}), ${pythonLiteral(samples)}):
    for time, expected in zip(${pythonLiteral(times)}, samples):
        actual = vn_visual_particles(object_data, time)
        assert len(actual) == len(expected)
        for particle, expected_particle in zip(actual, expected):
            assert particle["color"] == expected_particle["color"]
            for key in ("x", "y", "size", "opacity"):
                assert abs(particle[key] - expected_particle[key]) < 1e-9, (time, key, particle, expected_particle)
  `].join('\n');
  runParticlePython(script);
});
