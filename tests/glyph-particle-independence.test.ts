import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { chapterParticle, chapterParticleFrame, chapterSource } from '../src/core/chapter';
import { glyphCurveDisplacement, glyphParticleSeed, glyphPoints, prepareGlyphParticleMotion, type GlyphParticleMotionProfile } from '../src/core/glyph-particle-motion';
import { legacyGlyphParticleClock, legacyGlyphParticleCount, legacyGlyphParticleProfile, legacyGlyphParticleProjection } from '../src/core/legacy-glyph-particle-profile';
import { createProject } from '../src/core/model';
import { createVisualObject } from '../src/core/visual-object';
import { prepareVisualGlyphParticles } from '../src/core/visual-glyph-particles';
import { createChapterRuntime } from '../src/runtime/chapter-runtime';
import { compileProject } from '../src/runtime/compiler';
import { createGlyphParticlesRuntime } from '../src/runtime/glyph-particles-runtime';
import { pythonLiteral } from '../src/runtime/literals';
import { visualObjectRuntime } from '../src/runtime/visual-objects';

test('独立兼容参数完整保留原字形粒子实际使用的数值', () => {
  const { particle, timing, projection } = chapterSource;
  assert.deepEqual(legacyGlyphParticleProfile, {
    rate: particle.rate, emissionDuration: particle.emissionDuration, lifetime: particle.lifetime, simulationSpeed: timing.simulationSpeed,
    size: particle.size, forceSampleRate: 120,
    force: Object.fromEntries((['x', 'y'] as const).map(axis => [axis, {
      multiplier: particle.force[axis].multiplier,
      ...Object.fromEntries((['min', 'max'] as const).map(bound => [bound, particle.force[axis][bound].map(({ time, value, inSlope, outSlope }) => ({ time, value, inSlope, outSlope }))])),
    }])),
    noise: { strength: particle.noise.strength, frequency: particle.noise.frequency, damping: particle.noise.damping },
  });
  assert.deepEqual(legacyGlyphParticleProjection, { worldHeight: projection.cameraOrthographicSize * 2, spritePixelsPerUnit: projection.spritePixelsPerUnit });
  assert.deepEqual(legacyGlyphParticleClock, { span: timing.duration, preRoll: [timing.move, timing.holdTitle] });
  assert.equal(legacyGlyphParticleCount, particle.rate * particle.emissionDuration);
});

test('通用内核接受独立寿命、模拟速度和力曲线，不读取章节效果', () => {
  const force = (value: number) => [{ time: 0, value, inSlope: 0, outSlope: 0 }, { time: 1, value, inSlope: 0, outSlope: 0 }];
  const profile: GlyphParticleMotionProfile = {
    rate: 3, emissionDuration: 2, lifetime: 2, simulationSpeed: 4, size: [2, 3], forceSampleRate: 120,
    force: { x: { multiplier: 1, min: force(2), max: force(2) }, y: { multiplier: 1, min: force(-1), max: force(-1) } },
    noise: { strength: 0, frequency: 1, damping: false },
  };
  const particle = glyphParticleSeed(profile, 3, 41, 1.25), motion = prepareGlyphParticleMotion(profile);
  assert.equal(particle.delay, 1.5);
  assert.equal(particle.life, 2);
  assert.ok(particle.size >= 2 && particle.size <= 3);
  assert.deepEqual(motion.frame(particle, 1.25), { dx: 0, dy: 0, alpha: 0 });
  assert.deepEqual(motion.frame(particle, 1.75), { dx: 1, dy: .5, alpha: 1 });
  assert.deepEqual(motion.frame(particle, 2), { dx: 0, dy: 0, alpha: 0 });
  assert.equal(glyphCurveDisplacement(force(2), 1, 2), 1);
});

test('通用字形采样与章节配置修改相互独立', () => {
  const config = { count: 20, seed: 71, emissionStart: .375, timeScale: 3.5, sizeScale: .8, motionScale: .7, rect: { x: .12, y: .2, width: .7, height: .4 } };
  const sample = () => prepareVisualGlyphParticles(config, '#aabbcc', [[.3, .4]], 64, 32, 1920, 1080)(1.125);
  const expected = sample(), saved = structuredClone(chapterSource);
  try {
    chapterSource.timing.move = 17;
    chapterSource.timing.duration = 300;
    chapterSource.timing.simulationSpeed = .03;
    chapterSource.particle.rate = 1;
    chapterSource.particle.lifetime = 22;
    chapterSource.particle.noise.strength = .95;
    chapterSource.projection.cameraOrthographicSize = 30;
    assert.deepEqual(sample(), expected);
  } finally {
    Object.assign(chapterSource, saved);
  }
});

test('通用字形入口不再导入章节源，运行时可单独生成', () => {
  for (const relative of ['src/core/glyph-particle-motion.ts', 'src/core/legacy-glyph-particle-profile.ts', 'src/core/visual-glyph-particles.ts',
    'src/renderer/GlyphParticlesPreview.tsx', 'src/renderer/text-glyph.ts', 'src/runtime/glyph-particles-runtime.ts', 'src/runtime/visual-objects.ts']) {
    const source = readFileSync(path.resolve(relative), 'utf8');
    assert.doesNotMatch(source, /from\s+['"][^'"]*\/chapter(?:-source\.json)?['"]|\bchapterSource\b/, relative);
  }
  assert.doesNotMatch(visualObjectRuntime, /vn_chapter_(?:seeded_particles|particle_frame|force_samples|gradient_noise)|vn\.chapter_particle/);
  const project = createProject(), source = createGlyphParticlesRuntime(project), compiled = compileProject(project);
  assert.doesNotMatch(source, /chapter|哀鸿|TheLamentingGeese/);
  assert.equal(compiled.files['game/00-vn-glyph-particles.rpy'], source);
  assert.equal(compiled.diagnostics.filter(item => item.severity === 'error').length, 0);
});

function pythonInit(source: string) {
  return source.split('\n').slice(1).map(line => line.startsWith('    ') ? line.slice(4) : line).join('\n');
}

function pythonFunction(source: string, name: string) {
  const lines = source.split('\n'), start = lines.findIndex(line => line.startsWith('    def ' + name + '('));
  assert.ok(start >= 0, name);
  let end = start + 1;
  while (end < lines.length && (!lines[end].trim() || lines[end].startsWith('        '))) end++;
  return lines.slice(start, end).map(line => line.slice(4)).join('\n');
}

test('独立 Python 粒子保留网格和旧章节适配，文字与图片的采样结果匹配编辑器', () => {
  const project = createProject();
  project.assets.push({ id: 'mesh', name: '网格', kind: 'image', path: 'assets\\mesh.png', emissionMesh: { vertices: [[0, 0], [1, 0], [0, 1]], triangles: [[0, 1, 2]] } });
  const pixels = new Uint8Array(8 * 10 * 4);
  pixels[(3 * 8 + 2) * 4 + 3] = 255; pixels[(7 * 8 + 5) * 4 + 3] = 255; pixels[(1 * 8 + 1) * 4 + 3] = 80;
  const points = glyphPoints(pixels, 8, 10), times = [0, .125, .375, 1.125, 4.5, 8];
  const cases = [0, 17, 1000000].flatMap((seed, index) => (['image', 'text'] as const).map(source => {
    const object = createVisualObject('particles');
    object.text = '字形'; object.color = '#aabbcc';
    object.glyphParticles = { source, count: [7, 200, 128][index], seed, emissionStart: .375, timeScale: [1, .25, 3.5][index], sizeScale: .8, motionScale: .7, rect: { x: .12, y: .2, width: .7, height: .4 } };
    if (seed === 17) object.glyphParticles.lifeCurves = { size: [{ at: 0, value: .3, easing: 'linear' }, { at: 1, value: 1, easing: 'linear' }],
      forceX: [{ at: 0, value: .1, easing: 'linear' }], opacity: [{ at: 0, value: 1, easing: 'linear' }, { at: 1, value: 0, easing: 'linear' }], red: [{ at: 0, value: 200, easing: 'linear' }] };
    const sample = prepareVisualGlyphParticles(object.glyphParticles, object.color, points, 8, 10, 1920, 1080);
    return { data: { ...object, glyphPath: 'glyph.png' }, samples: times.map(time => sample(time)) };
  }));
  const chapterCases = [0, 17, 1000000].map(seed => {
    const particles = Array.from({ length: legacyGlyphParticleCount }, (_, index) => chapterParticle(index, seed));
    return { seed, particles, samples: times.map(time => particles.map(particle => chapterParticleFrame(particle, time / chapterSource.timing.duration))) };
  });
  const functions = ['vn_visual_glyph_seeds', 'vn_visual_glyph_motion', 'vn_visual_glyph_particles', 'vn_visual_curve', 'vn_particle_force_sampler', 'vn_particle_life_color'];
  const script = `from types import SimpleNamespace
import math as vn_visual_math
from builtins import list as vn_visual_list, dict as vn_visual_dict
class Surface:
    def get_size(self):
        return (8, 10)
    def get_at(self, point):
        return (255, 255, 255, 255 if point in ((2, 3), (5, 7)) else 80)
surface = Surface()
renpy = SimpleNamespace(register_shader=lambda *args, **kwargs: None, load_surface=lambda *args: surface, render_to_surface=lambda *args, **kwargs: surface)
vn_visual_text = lambda *args: None
vn_visual_glyph_cache = {}
${pythonInit(createGlyphParticlesRuntime(project))}
${functions.map(name => pythonFunction(visualObjectRuntime, name)).join('\n')}
assert not any(name.startswith('vn_chapter') for name in globals())
assert len(vn_emission_mesh_points['assets/mesh.png']) == 2048
assert vn_glyph_points(surface) == [tuple(point) for point in ${pythonLiteral(points)}]
times = ${pythonLiteral(times)}
for case in ${pythonLiteral(cases)}:
    for time, expected in zip(times, case['samples']):
        actual = vn_visual_glyph_particles(case['data'], time, 1920, 1080)
        assert len(actual) == len(expected), (len(actual), len(expected))
        for particle, expected_particle in zip(actual, expected):
            assert particle['color'] == expected_particle['color']
            for key in ('x', 'y', 'size', 'opacity'):
                assert abs(particle[key] - expected_particle[key]) < 1e-7, (key, time, particle[key], expected_particle[key])
        visible = vn_visual_glyph_particles(case['data'], time, 1920, 1080, visible_only=True)
        assert visible == [particle for particle in actual if particle['opacity'] > 0]
assert len(vn_visual_glyph_seeds(.375, 1, 0, 237)) == 200
${pythonInit(createChapterRuntime(project).split('    def vn_chapter_particles_for(')[0])}
for case in ${pythonLiteral(chapterCases)}:
    actual = vn_chapter_seeded_particles(case['seed'])
    assert actual == case['particles']
    for time, expected in zip(times, case['samples']):
        for particle, expected_frame in zip(actual, expected):
            frame = vn_chapter_particle_frame(particle, time / 7)
            assert frame[2] == expected_frame['alpha']
            assert abs(frame[0] - expected_frame['dx']) < 1e-7
            assert abs(frame[1] - expected_frame['dy']) < 1e-7
`;
  const python = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(python, ['-I', '-B', '-'], { input: script, encoding: 'utf8', windowsHide: true, timeout: 15000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
});
