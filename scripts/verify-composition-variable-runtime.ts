import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createProject, type VisualObject } from '../src/core/model';
import { lineAuthoringProjectFormat, withAuthorWorkflowFormat } from '../src/core/project-format';
import { applyVisualInputs, createVisualObject, visualPose } from '../src/core/visual-object';
import { buildProject, runRenpy } from '../src/runtime/service';
import { pythonLiteral } from '../src/runtime/literals';
import { finishFlowNativeVerification, flowRuntimeOutput, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';

const sdk = process.env.VNS_RENPY_SDK;
if (!sdk) throw new Error('verify-composition-variable-runtime.ts requires VNS_RENPY_SDK.');

const output = flowRuntimeOutput('composition-variable');
const source = path.join(output, 'source');
const game = path.join(output, 'game');
const previousSaves = process.env.RENPY_PATH_TO_SAVES;

function variablePose(mode: 'add' | 'fixed'): VisualObject {
  const object = createVisualObject('solid');
  object.variableFields = ['pose_x'];
  object.variableModes = { pose_x: mode };
  object.keyframes = [
    { ...object.keyframes[0], x: .25 },
    { ...object.keyframes[0], x: .25, duration: 1 },
  ];
  object.curves = {
    x: [
      { at: 0, value: .05, easing: 'linear', mode: 'add' },
      { at: 1, value: .1, easing: 'linear', mode: 'fixed' },
    ],
  };
  return object;
}

const authored = { add: variablePose('add'), fixed: variablePose('fixed') };
const sampleTimes = [0, .5, 1, 1.5];
const expected = {
  add: sampleTimes.map(time => visualPose(applyVisualInputs(authored.add, { pose_x: .1 }), time).x),
  fixed: sampleTimes.map(time => visualPose(applyVisualInputs(authored.fixed, { pose_x: .1 }), time).x),
};

const project = createProject('变量关键帧运行时验收');
const passage = project.nodes.find(node => node.kind === 'passage');
if (!passage || passage.kind !== 'passage') throw new Error('Missing acceptance passage.');
passage.lines[0].text = '变量与关键帧运行时验收。';
passage.lines[0].actions = [authored.add];
project.entryId = passage.id;
const formattedProject = withAuthorWorkflowFormat(project);
if (formattedProject.schemaVersion !== lineAuthoringProjectFormat) throw new Error(`Variable keyframe fixture must use project format ${lineAuthoringProjectFormat}.`);

const tests = `
init -999 python:
    import copy as qa_copy
    import renpy as qa_engine
    qa_engine.safe_mode_checked = True
${flowRuntimeTraceSource(output)}
init python:
    qa_variable_results = {}
    def qa_sample_variable_poses():
        rows = {
            "add": (${pythonLiteral(authored.add)}, ${pythonLiteral(expected.add)}),
            "fixed": (${pythonLiteral(authored.fixed)}, ${pythonLiteral(expected.fixed)}),
        }
        for mode, row in rows.items():
            data, expected_values = row
            before = qa_copy.deepcopy(data)
            resolved = vn_visual_with_inputs(data, {"pose_x": ["keyframes", 0, "x"]}, {"pose_x": .1})
            values = [vn_visual_pose(resolved, time)["x"] for time in ${pythonLiteral(sampleTimes)}]
            qa_variable_results[mode] = values
            qa_variable_results[mode + "_unchanged"] = data == before
        qa_trace("variable-poses", add=qa_variable_results["add"], fixed=qa_variable_results["fixed"], add_unchanged=qa_variable_results["add_unchanged"], fixed_unchanged=qa_variable_results["fixed_unchanged"])

testsuite global:
    before testcase:
        $ _test.timeout = 30.0
        $ preferences.text_cps = 0
        $ preferences.afm_enable = False
    teardown:
        exit
testcase composition_variable_modes:
    $ qa_sample_variable_poses()
    assert eval tuple(qa_engine.version_tuple[:3]) == (8, 5, 3)
    assert eval all(abs(actual - expected) < 0.000001 for actual, expected in zip(qa_variable_results["add"], ${pythonLiteral(expected.add)}))
    assert eval all(abs(actual - expected) < 0.000001 for actual, expected in zip(qa_variable_results["fixed"], ${pythonLiteral(expected.fixed)}))
    assert eval qa_variable_results["add_unchanged"] and qa_variable_results["fixed_unchanged"]
`;

const report: Record<string, unknown> = { status: 'running', modes: ['add', 'fixed'], sampleTimes, expected };
let failure: unknown;
try {
  await isolateRenpySaves(output);
  await fs.mkdir(source, { recursive: true });
  const built = await buildProject({ project: formattedProject, projectDir: source, outputDir: game, sdkRoot: sdk, development: true, freshGame: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
  assert.ok(built.ok, JSON.stringify(built.diagnostics) + built.log);
  await fs.writeFile(path.join(game, 'game/zz_composition_variable_qa.rpy'), tests);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: path.join(output, 'saves'), timeoutMs: 120000 });
  await fs.writeFile(path.join(output, 'runtime.log'), result.log);
  recordFlowNativeResult(report, tests, result, 1);
  const trace = JSON.parse(await fs.readFile(path.join(output, 'traces/variable-poses.json'), 'utf8')) as { values: Record<string, unknown> };
  report.trace = trace.values;
  report.status = 'passed';
} catch (error) {
  failure = error;
  report.status = 'failed';
  report.error = String(error);
} finally {
  const cleanup = await finishFlowNativeVerification(output, game, report, previousSaves);
  failure ??= cleanup;
}
if (failure) throw failure;
