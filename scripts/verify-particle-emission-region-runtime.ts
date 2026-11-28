import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { blueprintFromPerformance, rawSavedBlueprintAction } from '../src/core/blueprint-authoring';
import { createProject, projectSchema, type ParticleEmissionRect, type VisualObject } from '../src/core/model';
import { createVisualObject } from '../src/core/visual-object';
import { exposeVisualClipVariable } from '../src/renderer/timeline-variable-authoring';
import { pythonLiteral } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';

const output = path.resolve('artifacts/particle-emission-region-runtime', randomUUID().slice(0, 8));
const source = path.join(output, 'source'), game = path.join(output, 'game'), sdk = path.join(source, 'sdk');
const profile = path.join(source, 'profile');
const privateEnvironment: NodeJS.ProcessEnv = { APPDATA: profile, LOCALAPPDATA: profile, TEMP: profile, TMP: profile,
  RENPY_MULTIPERSISTENT: profile, RENPY_SEARCHPATH: undefined, RENPY_LOG_BASE: undefined };
const previousEnvironment = Object.fromEntries(Object.keys(privateEnvironment).map(key => [key, process.env[key]]));
const previousSaves = process.env.RENPY_PATH_TO_SAVES;
const screenshot = 'emission-regions.png';
const checks: string[] = [];
const report: Record<string, unknown> = { status: 'running', checks };
const unit = { x: 0, y: 0, width: 1, height: 1 };
const authoredRect = { x: .56, y: .49, width: .24, height: .24 };
const boundRect = { ...unit, width: authoredRect.width };
const project = createProject('普通粒子发射区域游戏验收'); project.width = 800; project.height = 480;
project.playerDefaults = { textSpeed: 0, fullscreen: false, masterVolume: 0 };
const emitter = (name: string, x: number, y: number, rect?: ParticleEmissionRect): VisualObject => {
  const object = { ...createVisualObject('particles'), name, width: .375, height: .375, duration: 30, color: '#26e7d8' };
  Object.assign(object.keyframes[0], { x, y });
  object.particles = { count: 96, seed: 127, lifetime: 1.6, direction: 35, spread: 40, speed: .065, size: 9, endSize: 4,
    lifeCurves: { forceX: [{ at: 0, value: .018, easing: 'linear' }], forceY: [{ at: 0, value: -.016, easing: 'linear' }] }, ...(rect && { rect }) };
  return object;
};
const variants = {
  legacy: emitter('旧普通粒子', .25, .25), explicit: emitter('显式完整区域', .75, .25, unit),
  authored: emitter('平移并收缩区域', .25, .75, authoredRect), bound: emitter('仅宽度变量', .75, .75),
};
const graph = blueprintFromPerformance(project, [variants.bound], '区域变量验收'); project.blueprints = [graph];
const node = graph.nodes.find(item => item.type === 'savedAction')!;
exposeVisualClipVariable(project, graph, node.id, variants.bound.instanceId, { key: 'particleRectWidth' });
const widthInput = graph.exposedInputs[0]; assert.equal(widthInput?.defaultValue, 1);
const saved = rawSavedBlueprintAction(node); assert.ok(saved?.kind === 'visual' && !saved.particles?.rect);
const passage = project.nodes.find(node => node.kind === 'passage')!;
const ready = 'Particle emission fixtures ready.';
passage.lines = [{ id: 'qa_particle_regions', text: ready, actions: [
  { ...createVisualObject('solid'), layer: 0, color: '#151b29', duration: 30 }, variants.legacy, variants.explicit, variants.authored,
  { kind: 'blueprint', blueprintId: graph.id, inputs: { [widthInput.id]: boundRect.width } },
] }];

const tests = `
init -999 python:
    import renpy as qa_particle_engine
    qa_particle_engine.safe_mode_checked = True
init 100 python:
    import math as qa_particle_math
    qa_particle_tags = ${pythonLiteral(Object.fromEntries(Object.entries(variants).map(([name, item]) => [name, 'vn_visual_' + item.instanceId])))}
    def qa_emitter(name):
        return vn_visual_instances[qa_particle_tags[name]]["data"]
    def qa_freeze_particles():
        global vn_interface_visible, quick_menu
        vn_interface_visible = False
        quick_menu = False
        renpy.hide_screen("say")
        for name in qa_particle_tags:
            vn_visual_freeze_frame(qa_emitter(name), .49)
        renpy.restart_interaction()
    def qa_birth_only(name):
        legacy = qa_emitter("legacy")
        resting = dict(legacy, particles=dict(legacy["particles"], speed=0, lifeCurves={}))
        births = vn_visual_particles(resting, 0)
        changed = qa_emitter(name)
        rect = changed["particles"]["rect"]
        for time in (.12, .49):
            baseline = vn_visual_particles(legacy, time)
            result = vn_visual_particles(changed, time)
            if len(baseline) != 96 or len(result) != len(baseline) or len(births) != len(baseline):
                return False
            if not any(abs(before["x"] - birth["x"]) > .025 and abs(before["y"] - birth["y"]) > .012 for before, birth in zip(baseline, births)):
                return False
            for birth, before, after in zip(births, baseline, result):
                if any(before[key] != after[key] for key in ("size", "opacity", "color")):
                    return False
                for axis, length in (("x", "width"), ("y", "height")):
                    if not qa_particle_math.isclose(after[axis] - before[axis], rect[axis] + birth[axis] * (rect[length] - 1), abs_tol=1e-9):
                        return False
        return True

testsuite global:
    before testcase:
        $ _test.timeout = 20
        $ preferences.transitions = 0
        $ preferences.text_cps = 0
    teardown:
        exit
testcase particle_emission_regions:
    click id "vn_main_start"
    pause until ${pythonLiteral(ready)}
    assert eval all(renpy.showing(tag, layer="master") for tag in qa_particle_tags.values())
    run Function(qa_freeze_particles)
    pause .2
    screenshot ${pythonLiteral(screenshot)}
    assert eval "rect" not in qa_emitter("legacy")["particles"]
    assert eval qa_emitter("explicit")["particles"]["rect"] == ${pythonLiteral(unit)}
    assert eval qa_emitter("authored")["particles"]["rect"] == ${pythonLiteral(authoredRect)}
    assert eval qa_emitter("bound")["particles"]["rect"] == ${pythonLiteral(boundRect)}
    assert eval all(qa_birth_only(name) for name in ("explicit", "authored", "bound"))
`;

function applyEnvironment(values: NodeJS.ProcessEnv) {
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

async function verify() {
  await isolateRenpySaves(output);
  await fs.mkdir(profile, { recursive: true });
  applyEnvironment(privateEnvironment);
  const bundled = path.resolve('resources/runtime');
  await fs.mkdir(path.join(sdk, 'lib'), { recursive: true });
  const runtimeFiles = ['renpy.py', 'LICENSE.txt', 'sdk-fonts', 'renpy', 'lib/py3-windows-x86_64', 'lib/python3.12'];
  for (const file of runtimeFiles) await fs.cp(path.join(bundled, file), path.join(sdk, file), { recursive: true, dereference: true });
  const built = await buildProject({ project: projectSchema.parse(project), projectDir: source, outputDir: game, sdkRoot: sdk });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
  assert.ok(built.ok, built.log || JSON.stringify(built.diagnostics));
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: path.join(output, 'saves'), timeoutMs: 65000,
    env: { RENPY_RENDERER: 'gl2', RENPY_LOG_BASE: game, SDL_VIDEO_WINDOW_POS: '2400,0' } });
  await fs.writeFile(path.join(output, 'runtime.log'), result.log);
  recordFlowNativeResult(report, tests, result, 1);
  checks.push('真实游戏显示四个对象，仅宽度变量为旧对象补齐单位区域，固定两帧只改变出生点');

  const pixels = PNG.sync.read(await fs.readFile(path.join(game, 'tests/screenshots', screenshot)));
  const scale = pixels.width / project.width;
  assert.equal(scale, pixels.height / project.height); assert.equal(pixels.width % 2 + pixels.height % 2, 0);
  const tileWidth = pixels.width / 2, tileHeight = pixels.height / 2;
  let baselineDelta = 0, yellowPixels = 0;
  const [legacy, explicit, authored, bound] = Object.keys(variants).map((_, index) => {
    const left = index % 2 * tileWidth, top = Math.floor(index / 2) * tileHeight;
    const bounds = { count: 0, minX: tileWidth, minY: tileHeight, maxX: -1, maxY: -1 };
    for (let row = 0; row < tileHeight; row++) for (let column = 0; column < tileWidth; column++) {
      const offset = ((top + row) * pixels.width + left + column) * 4;
      const red = pixels.data[offset], green = pixels.data[offset + 1], blue = pixels.data[offset + 2];
      if (red > 80 && green > 80 && red > blue + 22 && green > blue + 22) yellowPixels++;
      if (!index) for (let channel = 0; channel < 3; channel++) baselineDelta = Math.max(baselineDelta, Math.abs(pixels.data[offset + channel] - pixels.data[offset + tileWidth * 4 + channel]));
      if (green > 75 && green > red * 1.7 && blue > red * 1.7) {
        bounds.count++; bounds.minX = Math.min(bounds.minX, column); bounds.minY = Math.min(bounds.minY, row);
        bounds.maxX = Math.max(bounds.maxX, column); bounds.maxY = Math.max(bounds.maxY, row);
      }
    }
    return { count: bounds.count, minX: bounds.minX / scale, maxX: bounds.maxX / scale, minY: bounds.minY / scale, maxY: bounds.maxY / scale };
  });
  report.pixels = { width: pixels.width, height: pixels.height, scale, legacy, explicit, authored, bound, baselineDelta, yellowPixels };
  assert.ok([legacy, explicit, authored, bound].every(bounds => bounds.count > 150), '四组粒子都应实际渲染');
  assert.ok(baselineDelta <= 2 && legacy.minX < 100 && legacy.maxX > 300 && legacy.minY < 72 && legacy.maxY > 168, '旧数据与完整矩形像素一致，且覆盖对象两轴');
  assert.ok(authored.minX > 205 && authored.maxX < 350 && authored.minY > 104 && authored.maxY < 193, '直接写入的矩形应把粒子移至较小的右下区域');
  assert.ok(bound.minX < 100 && bound.maxX < 175 && Math.abs(bound.minY - legacy.minY) <= 3 && Math.abs(bound.maxY - legacy.maxY) <= 3, '仅绑定宽度应收缩横向分布，保留纵向分布');
  assert.equal(yellowPixels, 0, '游戏画面不应绘制编辑器黄色辅助线');
  checks.push('真实截图中旧版与显式完整区域像素等价；缩小和平移生效，无黄色发射辅助线');
  report.status = 'passed';
}

await fs.mkdir(output, { recursive: true });
try { await verify(); }
catch (error) { report.status = 'failed'; report.error = String(error); console.error(error); process.exitCode = 1; }
finally {
  applyEnvironment(previousEnvironment);
  if (await finishFlowNativeVerification(output, game, report, previousSaves)) process.exitCode = 1;
}
