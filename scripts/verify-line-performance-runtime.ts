import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { addLineTrack, createLinePerformance, putLineCue } from '../src/core/line-performance';
import { createProject, projectSchema, type LineCueAction } from '../src/core/model';
import { lineAuthoringProjectFormat } from '../src/core/project-format';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';

const output = path.join(path.resolve(process.env.VNS_ARTIFACT_ROOT ?? 'artifacts/creator-backlog-2026-12-01/line-performance'), 'runtime', `run-${new Date().toISOString().replaceAll(':', '-')}-${randomUUID().slice(0, 8)}`);
const source = path.join(output, 'source'), game = path.join(output, 'game'), saves = path.join(output, 'saves');
const sdk = process.env.VNS_RENPY_SDK ?? path.resolve('resources/runtime');
const previousSaves = process.env.RENPY_PATH_TO_SAVES;
const raw = createProject('Line performance verification');
raw.width = 800; raw.height = 450;
raw.variables.push({ id: 'order', name: 'Cue order', type: 'string', initial: '', persistent: false });
raw.assets.push({ id: 'voice_sample', name: 'Voice sample', kind: 'audio', path: 'voice_sample.wav' });
const sheet = (id: string, waitForEnd: boolean, cues: Array<[number, LineCueAction]>) => {
  const performance = createLinePerformance(id);
  performance.waitForEnd = waitForEnd;
  for (const [offset, action] of cues) {
    const track = addLineTrack(performance, action.kind === 'lineText' ? 'dialogue' : action.kind === 'lineVoice' ? 'voice' : 'command');
    putLineCue(performance, track.id, offset, action);
  }
  return performance;
};
const record = (value: string): LineCueAction => ({ kind: 'storyCue', command: { operation: 'set', variableId: 'order', mode: 'set', value } });
const passage = raw.nodes.find(node => node.kind === 'passage')!;
passage.lines = [
  { id: 'legacy', text: 'Legacy words.', voiceId: 'voice_sample', actions: [] },
  { id: 'split', text: 'Voice before words.', voiceId: 'voice_sample', actions: [
    { kind: 'pause', seconds: .45 },
    sheet('lead', false, [[.08, { kind: 'lineVoice' }], [.55, { kind: 'lineText' }], [1.45, record('first')]]),
    sheet('same_tick', false, [[1.45, record('second')], [3.5, record('cancelled')]]),
  ] },
  { id: 'held', text: 'Words before voice and a held ending.', voiceId: 'voice_sample', actions: [
    { kind: 'startDialogue' },
    sheet('held_sheet', true, [[.8, { kind: 'lineVoice' }], [1.55, record('held')]]),
    sheet('following_sheet', false, [[.3, record('following')]]),
  ] },
  { id: 'done', text: 'Done.', actions: [] },
];

const tests = `
init -999 python:
    import renpy as qa_engine
    qa_engine.safe_mode_checked = True
${flowRuntimeTraceSource(output)}
init python:
    def qa_click():
        renpy.test.testmouse.click_mouse(1, 760, 85)

testsuite global:
    before testcase:
        $ _test.timeout = 25
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 5
        $ preferences.afm_enable = False
    teardown:
        exit

testcase split_channels_and_click_advance:
    pause until screen "main_menu"
    click id "vn_main_start"
    pause until "Legacy words."
    assert eval _last_voice_play == "voice_sample.wav"
    $ qa_click()
    pause .08
    $ qa_click()
    pause until eval vn_current_line == "split"
    $ line_start = vn_stage_clock()
    pause .24
    assert eval not vn_line_voice_started and vn_line_dialogue.get("started") is None
    $ qa_click()
    pause until eval vn_line_voice_started
    assert eval vn_stage_clock() - line_start >= .45 and vn_line_dialogue.get("started") is None
    assert eval _last_voice_play == "voice_sample.wav"
    pause until eval vn_line_dialogue.get("started") is not None
    $ shown = vn_stage_clock()
    $ qa_click()
    pause .2
    assert eval vn_current_line == "split" and vn_line_dialogue.get("revealed") and vn_parameter_get("order") == ""
    screenshot "01-revealed-before-tail.png"
    pause until eval vn_parameter_get("order") == "second"
    assert eval vn_stage_clock() - shown >= .65
    run Function(qa_trace, "split", clock=vn_stage_clock(), text=vn_line_dialogue.get("started"), order=vn_parameter_get("order"))
    $ qa_click()
    pause until eval vn_current_line == "held"
    assert eval vn_parameter_get("order") == "second" and not vn_line_voice_started
    $ qa_click()
    pause .08
    $ qa_click()
    pause .25
    assert eval vn_current_line == "held" and vn_parameter_get("order") == "second"
    pause until eval vn_line_voice_started
    assert eval vn_current_line == "held" and vn_parameter_get("order") == "second"
    $ qa_click()
    pause until eval vn_parameter_get("order") == "held"
    assert eval vn_current_line == "held"
    $ hold_end = vn_stage_clock()
    pause until eval vn_parameter_get("order") == "following"
    assert eval vn_stage_clock() - hold_end >= .23
    run Function(qa_trace, "held", clock=vn_stage_clock(), order=vn_parameter_get("order"))
    screenshot "02-held-ending.png"
    $ qa_click()
    pause until "Done."
    assert eval vn_parameter_get("order") == "following"
`;

function voiceSample(): Buffer {
  const sampleRate = 16000, samples = sampleRate * 2, bytes = samples * 2;
  const wav = Buffer.alloc(44 + bytes);
  wav.write('RIFF', 0); wav.writeUInt32LE(bytes + 36, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24); wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(bytes, 40);
  for (let sample = 0; sample < samples; sample++) wav.writeInt16LE(Math.round(Math.sin(sample * Math.PI * 440 / sampleRate) * 900), 44 + sample * 2);
  return wav;
}

const report: Record<string, unknown> = { status: 'running', output, temporaryPaths: [source, game, saves, path.join(output, 'renpy-saves')] };
let failure: unknown;
try {
  await fs.mkdir(source, { recursive: true });
  await isolateRenpySaves(output);
  const project = projectSchema.parse({ ...raw, schemaVersion: lineAuthoringProjectFormat });
  await fs.writeFile(path.join(source, 'voice_sample.wav'), voiceSample());
  await fs.writeFile(path.join(output, 'fixture.vns.json'), JSON.stringify(project, null, 2));
  await fs.writeFile(path.join(output, 'testcases.rpy'), tests);
  const built = await buildProject({ project, projectDir: source, outputDir: game, sdkRoot: sdk, development: true });
  await fs.writeFile(path.join(output, 'build.json'), JSON.stringify(built, null, 2));
  assert.equal(built.ok, true, JSON.stringify(built.diagnostics));
  await fs.copyFile(path.join(game, 'game/story.rpy'), path.join(output, 'generated-story.rpy'));
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: saves, timeoutMs: 180000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' }, onData: text => process.stdout.write(text) });
  await fs.writeFile(path.join(output, 'run.log'), result.log);
  recordFlowNativeResult(report, tests, result, 1);
  report.status = 'passed';
} catch (error) {
  failure = error; report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error);
} finally {
  const cleanup = await finishFlowNativeVerification(output, game, report, previousSaves);
  failure ??= cleanup;
}
if (failure) throw failure;
