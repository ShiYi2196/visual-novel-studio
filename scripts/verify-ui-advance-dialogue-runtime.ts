import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createProject, type UiComponent } from '../src/core/model';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';

const root = path.resolve('artifacts/ui-controller-reuse-2026-11-26');
await fs.mkdir(root, { recursive: true });
const output = await fs.mkdtemp(path.join(root, 'advance-dialogue-runtime-'));
const source = path.join(output, 'source'), game = path.join(output, 'game'), saves = path.join(output, 'saves');
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? 'E:/Tools/renpy-8.5.3-sdk');
const previous = { saves: process.env.RENPY_PATH_TO_SAVES, temp: process.env.TEMP, tmp: process.env.TMP };
const report: Record<string, unknown> = { status: 'running', sdk };

function button(id: string, text: string, x: number): UiComponent {
  return { id, text, page: 'say', kind: 'button', x, y: .12, width: .18, height: .12, layer: 8 };
}

function fixture() {
  const project = createProject('当前对白推进边界'); project.schemaVersion = 15;
  project.playerDefaults = { fullscreen: false, textSpeed: 35, windowSize: '1280x720' };
  project.ui.pages = { say: { showQuickMenu: false } };
  project.assets.push({ id: 'advance_voice', kind: 'audio', category: 'voice', path: 'assets/voice.wav', name: '本句测试语音' });
  project.ui.components = [
    { id: 'presenter', text: '', kind: 'panel', page: 'say', objectRoot: true, x: 0, y: 0, width: 1, height: 1, controller: {
      version: 1, routes: [{ kind: 'action', action: 'advanceDialogue', targetId: 'next_line' }, { kind: 'text', binding: 'dialogue', targetId: 'body' }],
    } },
    { id: 'body', text: '占位', kind: 'text', page: 'say', x: .12, y: .75, width: .76, height: .13 },
    { ...button('next_line', '继续', .72), shortcut: 'K_j' }, { ...button('ask', '确认测试', .12), action: 'resetPreferences' },
  ];
  const passage = project.nodes.find(node => node.kind === 'passage'); assert.ok(passage?.kind === 'passage');
  passage.lines = [
    { id: 'slow', text: '第一句逐字显示，请先读完，再进入下一句。', actions: [], voiceId: 'advance_voice', textPresentation: { speed: 'duration', duration: 20 } },
    { id: 'guard', text: '第二句旁白测试原生等待。', actions: [], textPresentation: { speed: 'instant', exit: 'fade', exitTotal: 2.5 } },
    { id: 'last', text: '第三句只会出现一次。', actions: [], textPresentation: { speed: 'instant' } },
  ];
  return project;
}

function voice() {
  const rate = 8000, samples = rate * 30, data = Buffer.alloc(44 + samples * 2);
  data.write('RIFF', 0); data.writeUInt32LE(data.length - 8, 4); data.write('WAVEfmt ', 8); data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22); data.writeUInt32LE(rate, 24); data.writeUInt32LE(rate * 2, 28);
  data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34); data.write('data', 36); data.writeUInt32LE(samples * 2, 40);
  for (let sample = 0; sample < samples; sample++) data.writeInt16LE(Math.round(100 * Math.sin(sample * 2 * Math.PI * 220 / rate)), 44 + sample * 2);
  return data;
}

const native = `${flowRuntimeTraceSource(output)}
init -999 python:
    import renpy as qa_advance_engine
    qa_advance_engine.safe_mode_checked = True

default qa_advance_dismiss_allowed = True
default qa_advance_denied = 0

init 999 python:
    qa_advance_old_dismiss = config.say_allow_dismiss
    def qa_advance_dismiss():
        if not store.qa_advance_dismiss_allowed:
            store.qa_advance_denied += 1
            return False
        return qa_advance_old_dismiss() if qa_advance_old_dismiss is not None else True
    config.say_allow_dismiss = qa_advance_dismiss

    def qa_advance_what():
        return renpy.get_displayable("say", "what")

    def qa_advance_voice():
        return (renpy.music.get_playing(channel="voice") or "").endswith("voice.wav")

testsuite global:
    before testcase:
        $ _test.timeout = 22
        $ _test.transition_timeout = .05
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.afm_enable = False
        $ preferences.text_cps = 35
        $ preferences.transitions = 0
    teardown:
        exit

testcase continue_only_the_current_say_interaction:
    pause until screen "main_menu"
    assert eval (not VnAdvanceDialogue().get_sensitive() and VnAdvanceDialogue()() is None)
    click id "vn_main_start" pos (.5, .5)
    pause until eval (vn_current_line == "slow" and qa_advance_what() is not None and qa_advance_what().slow and qa_advance_voice())
    assert eval (renpy.current_interact_type() == "say" and renpy.get_widget("say", "vn_component_next_line").is_sensitive())
    click id "vn_component_next_line" pos (.5, .5)
    pause until eval (vn_current_line == "slow" and not qa_advance_what().slow)
    assert eval (qa_advance_what().get_all_text().find("第一句") >= 0 and not preferences.afm_enable and qa_advance_voice())
    screenshot "01-revealed-same-line.png"
    click id "vn_component_ask" pos (.5, .5)
    pause until screen "confirm"
    assert eval (not VnAdvanceDialogue().get_sensitive() and VnAdvanceDialogue()() is None)
    keysym "K_j"
    assert eval (vn_current_line == "slow" and renpy.get_screen("confirm") is not None)
    screenshot "02-confirm-cannot-advance.png"
    click id "vn_confirm_no" pos (.5, .5)
    pause until eval (renpy.get_screen("confirm") is None and vn_current_line == "slow" and VnAdvanceDialogue().get_sensitive())
    keysym "K_j"
    pause until eval (vn_current_line == "guard" and qa_advance_what() is not None and not qa_advance_what().slow)
    assert eval (not preferences.afm_enable and renpy.get_displayable("say", "who") is None)
    $ qa_advance_dismiss_allowed = False
    click id "vn_component_next_line" pos (.5, .5)
    pause until eval (qa_advance_denied == 1)
    assert eval (vn_current_line == "guard" and not vn_showing_retained)
    $ qa_advance_dismiss_allowed = True
    click id "vn_component_next_line" pos (.5, .5)
    pause until eval (vn_text_exiting and vn_showing_retained and renpy.get_screen("say") is not None)
    assert eval (not VnAdvanceDialogue().get_sensitive() and VnAdvanceDialogue()() is None)
    keysym "K_j"
    assert eval (vn_current_line == "guard" and vn_text_exiting and vn_showing_retained)
    pause until eval (vn_current_line == "last" and qa_advance_what() is not None and not qa_advance_what().slow)
    assert eval (VnAdvanceDialogue().get_sensitive() and not preferences.afm_enable and qa_advance_denied == 1)
    screenshot "03-unobstructed-final.png"
    $ qa_trace("boundaries", denied=qa_advance_denied, final_line=vn_current_line, auto=preferences.afm_enable, pid=qa_trace_os.getpid(), engine=renpy.version_string, saves=config.savedir)
`;

let failure: unknown;
try {
  await fs.mkdir(path.join(source, 'assets'), { recursive: true }); await fs.mkdir(saves);
  process.env.TEMP = source; process.env.TMP = source; await isolateRenpySaves(output);
  const project = fixture();
  await fs.writeFile(path.join(output, 'fixture.project.json'), JSON.stringify(project, null, 2));
  await fs.writeFile(path.join(source, 'assets/voice.wav'), voice());
  const built = await buildProject({ project, projectDir: source, sdkRoot: sdk, outputDir: game, development: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics));
  assert.ok(built.ok, built.log + JSON.stringify(built.diagnostics));
  await fs.writeFile(path.join(output, 'testcases.rpy'), native); await fs.writeFile(path.join(game, 'game/testcases.rpy'), native);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: saves, timeoutMs: 120000, env: { RENPY_RENDERER: 'gl2' } });
  await fs.writeFile(path.join(output, 'runtime.log'), result.log); recordFlowNativeResult(report, native, result, 1);
  const evidence = JSON.parse(await fs.readFile(path.join(output, 'traces/boundaries.json'), 'utf8')).values;
  assert.equal(path.relative(saves, evidence.saves), ''); assert.match(evidence.engine, /8\.5\.3/); assert.deepEqual([evidence.final_line, evidence.denied, evidence.auto], ['last', 1, false]);
  report.status = 'passed'; report.boundaries = evidence;
} catch (error) {
  failure = error; report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error);
} finally {
  for (const [key, value] of [['TEMP', previous.temp], ['TMP', previous.tmp]] as const) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  const finishFailure = await finishFlowNativeVerification(output, game, report, previous.saves);
  failure ??= finishFailure;
}
if (failure) throw failure;
