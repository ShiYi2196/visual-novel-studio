import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { blueprintFromPerformance, rawSavedBlueprintAction } from '../src/core/blueprint-authoring';
import { compositionObject } from '../src/core/composition-timeline';
import { createProject, projectSchema, type StageAction, type VariableValue } from '../src/core/model';
import { arrangePerformanceTimeline, performanceTimeline } from '../src/core/performance-timeline';
import { expandPreviewActions, previewActionContext } from '../src/core/preview-actions';
import { createVisualObject, visualClipInputFields, visualParticles, visualPose } from '../src/core/visual-object';
import { exposeVisualClipVariable } from '../src/renderer/timeline-variable-authoring';
import { pythonLiteral } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';

const root = path.resolve('.'), sdk = path.join(root, 'resources/runtime');
const output = path.join(root, 'artifacts/timeline-field-variables-runtime', randomUUID().slice(0, 8));
const source = path.join(output, 'source'), game = path.join(output, 'game');
const previousSaves = process.env.RENPY_PATH_TO_SAVES;
const report: Record<string, unknown> = { status: 'running', checks: ['两层组合转发到静态姿态、图片适配和入场过渡', '实际采样多帧水平位置、不透明度和未绑定的纵向动画', '粒子数量影响实际采样并拒绝无效数值', '同一时间轴默认、覆盖、再次默认三次独立调用'] };

async function fixture() {
  const project = createProject('片段属性变量游戏验收');
  project.width = 800; project.height = 450; project.playerDefaults = { textSpeed: 0, masterVolume: 0 };
  const bitmap = new PNG({ width: 32, height: 16 }); bitmap.data.fill(255);
  await fs.writeFile(path.join(source, 'tile.png'), PNG.sync.write(bitmap));
  project.assets = [{ id: 'qa_tile', name: '矩形图', kind: 'image', path: 'tile.png' }];
  const picture = createVisualObject('image', 'qa_tile'), emitter = createVisualObject('particles');
  Object.assign(picture, { width: .25, height: .25, imageFit: 'contain' });
  Object.assign(picture.keyframes[0], { x: .25, y: .25 });
  picture.keyframes.push({ ...picture.keyframes[0], duration: 2, y: .75 });
  picture.visualTransitions = { enter: { mode: 'dissolve', duration: .2 } }; emitter.particles!.count = 4;
  const inner = createVisualObject('group'), outer = createVisualObject('group');
  inner.children = [picture]; outer.children = [inner, emitter]; outer.name = '变量验收组合'; outer.keyframes[0].opacity = .85;
  const graph = blueprintFromPerformance(project, [outer], '同一演出的变量');
  graph.timelineComponent = true; graph.performanceKind = 'standalone'; project.blueprints = [graph];
  const model = performanceTimeline(project, graph); arrangePerformanceTimeline(project, graph, model.clips, model.tracks);
  const nodeId = model.clips[0].nodeId;
  const bind = (owners: string[], path: (string | number)[]) => {
    const before = graph.exposedInputs.length;
    let tail = path;
    for (const [index, id] of owners.entries()) {
      const view = compositionObject(project, graph, nodeId, id);
      const field = visualClipInputFields(view.object).find(item => JSON.stringify(item.path) === JSON.stringify(tail));
      assert.ok(field, `没有可设为变量的属性：${tail.join('/')}`);
      exposeVisualClipVariable(project, graph, nodeId, id, field);
      const parent = owners[index + 1];
      if (parent) {
        const bound = compositionObject(project, graph, nodeId, parent).object.parameters?.find(parameter => parameter.targets.some(target => target.instanceId === id && JSON.stringify(target.path) === JSON.stringify(tail)));
        assert.ok(bound, `组合没有记录目标：${tail.join('/')}`);
        tail = ['parameterValues', bound.id];
      }
    }
    assert.equal(graph.exposedInputs.length, before + 1);
    return graph.exposedInputs.at(-1)!.id;
  };
  const pictureOwners = [picture.instanceId, inner.instanceId, outer.instanceId];
  const overrides: Record<string, VariableValue> = {
    [bind(pictureOwners, ['keyframes', 0, 'x'])]: .75,
    [bind([outer.instanceId], ['keyframes', 0, 'opacity'])]: .4,
    [bind([emitter.instanceId, outer.instanceId], ['particles', 'count'])]: 9,
    [bind(pictureOwners, ['imageFit'])]: 'cover',
    [bind(pictureOwners, ['visualTransitions', 'enter', 'mode'])]: 'move',
    [bind(pictureOwners, ['visualTransitions', 'enter', 'duration'])]: .6,
  };
  const state = (horizontal: number, opacity: number, count: number, fit: string, mode: string, duration: number) => ({ horizontal: [horizontal, horizontal, horizontal], vertical: [.25, .5, .75], opacity, count, fit, mode, duration });
  const defaults = state(.25, .85, 4, 'contain', 'dissolve', .2), changed = state(.75, .4, 9, 'cover', 'move', .6);
  const expected = [defaults, changed, defaults];
  const call = (inputs?: Record<string, VariableValue>): StageAction => ({ kind: 'blueprint', blueprintId: graph.id, inputs });
  const calls = [call(), call(overrides), call()];
  const authored = rawSavedBlueprintAction(graph.nodes.find(node => node.id === nodeId)!)!;
  const samples = calls.map(action => {
    const visual = expandPreviewActions(project, [action], previewActionContext(project)).find(item => item.kind === 'visual');
    assert.ok(visual?.kind === 'visual');
    const image = visual.children![0].children![0], particles = visual.children![1], rule = image.visualTransitions!.enter!;
    const poses = [0, 1, 2].map(time => visualPose(image, time));
    return { horizontal: poses.map(pose => pose.x), vertical: poses.map(pose => pose.y), opacity: visualPose(visual, 1).opacity, count: visualParticles(particles, .5).length, fit: image.imageFit, mode: rule.mode, duration: rule.duration };
  });
  assert.deepEqual(samples, expected); assert.deepEqual(rawSavedBlueprintAction(graph.nodes.find(node => node.id === nodeId)!), authored);
  const passage = project.nodes.find(node => node.kind === 'passage')!; project.entryId = passage.id;
  passage.lines = calls.map((action, index) => ({ id: `qa_fields_${index}`, text: `QA field sample ${index + 1}.`, actions: [action] }));
  report.preview = samples;
  return { project: projectSchema.parse(project), expected };
}

const checks = (index: number) => `
    pause until "QA field sample ${index + 1}."
    assert eval len(qa_field_observations) == ${index + 1}
    assert eval qa_field_observations[${index}]["horizontal"] == qa_field_expected[${index}]["horizontal"]
    assert eval qa_field_observations[${index}]["vertical"] == qa_field_expected[${index}]["vertical"]
    assert eval qa_field_observations[${index}]["opacity"] == qa_field_expected[${index}]["opacity"]
    assert eval qa_field_observations[${index}]["count"] == qa_field_expected[${index}]["count"]
    assert eval qa_field_observations[${index}]["fit"] == qa_field_expected[${index}]["fit"]
    assert eval qa_field_observations[${index}]["mode"] == qa_field_expected[${index}]["mode"]
    assert eval qa_field_observations[${index}]["duration"] == qa_field_expected[${index}]["duration"]`;

async function verify() {
  await isolateRenpySaves(output); await fs.mkdir(source, { recursive: true });
  const { project, expected } = await fixture();
  const built = await buildProject({ project, projectDir: source, outputDir: game, sdkRoot: sdk });
  assert.ok(built.ok, JSON.stringify(built.diagnostics) + built.log);
  const tests = `
init -999 python:
    import renpy as qa_fields_engine
    qa_fields_engine.safe_mode_checked = True
${flowRuntimeTraceSource(output)}
init 100 python:
    qa_field_expected = ${pythonLiteral(expected)}
    qa_field_observations = []
    qa_field_particle = None
    qa_field_show_original = vn_show_visual
    def qa_field_show(data):
        global qa_field_particle
        result = qa_field_show_original(data)
        if data.get("name") == "变量验收组合":
            picture = data["children"][0]["children"][0]
            qa_field_particle = data["children"][1]
            poses = [vn_visual_pose(picture, time) for time in (0, 1, 2)]
            rule = vn_visual_rule(picture, "enter")
            qa_field_observations.append(dict(horizontal=[pose["x"] for pose in poses], vertical=[pose["y"] for pose in poses], opacity=vn_visual_pose(data, 1)["opacity"], count=len(vn_visual_particles(qa_field_particle, .5)), fit=picture["imageFit"], mode=rule["mode"], duration=rule["duration"]))
        return result
    vn_show_visual = qa_field_show
    def qa_field_reject_count(value):
        try:
            vn_visual_with_inputs(qa_field_particle, {"count": ["particles", "count"]}, {"count": value})
        except Exception:
            return True
        return False

testsuite global:
    before testcase:
        $ _test.timeout = 25.0
        $ preferences.text_cps = 0
        $ preferences.afm_enable = False
    teardown:
        exit
testcase timeline_field_variable_calls:
    click id "vn_main_start"
${checks(0)}
    click pos (0.5, 0.8)
${checks(1)}
    click pos (0.5, 0.8)
${checks(2)}
    assert eval all(qa_field_reject_count(value) for value in (0, 1.5, True))
    assert eval qa_field_particle["particles"]["count"] == 4
    $ qa_trace("calls", observations=qa_field_observations)
`;
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: path.join(output, 'saves'), timeoutMs: 80000, env: { SDL_VIDEO_WINDOW_POS: '2400,0' } });
  await fs.writeFile(path.join(output, 'runtime.log'), result.log);
  recordFlowNativeResult(report, tests, result, 1);
  const trace = JSON.parse(await fs.readFile(path.join(output, 'traces/calls.json'), 'utf8'));
  assert.deepEqual(trace.values.observations, expected); report.status = 'passed';
}

await fs.mkdir(output, { recursive: true });
try { await verify(); }
catch (error) { report.status = 'failed'; report.error = String(error); console.error(error); process.exitCode = 1; }
finally { if (await finishFlowNativeVerification(output, game, report, previousSaves)) process.exitCode = 1; }
