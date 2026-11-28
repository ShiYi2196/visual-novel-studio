import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { effectiveUiComponents, projectSchema, type Project, type UiComponent } from '../src/core/model';
import { pythonLiteral } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { containedStoragePath, storageDigest, storageTreeHashes } from './lib/extension-storage-fixture';
import { isolateRenpySaves } from './lib/renpy-saves';
import { findScreenshot, preserveRenpyScreenshots } from './lib/text-typography';
import { renderedScreenTextHelper } from './lib/renpy-screen-test';
import { martialGrowthIds, martialGrowthProject, martialGrowthText } from './lib/martial-growth-sample';
import { wayfarerStarterProject } from './lib/wayfarer-kit';

if (process.env.VNS_INSTALLED_EXE) throw new Error('样品验收仅使用源码开发版。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const parent = path.resolve(process.env.VNS_ARTIFACT_ROOT ?? path.join(root, 'artifacts/package-generalization-2026-11-25/samples-runtime'));
await fs.mkdir(parent, { recursive: true });
assert.equal((await fs.realpath(parent)).toLowerCase(), parent.toLowerCase());
const output = await fs.mkdtemp(path.join(parent, 'run-'));
const scratch = path.join(output, 'scratch'), sdk = path.resolve(process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime'));
await fs.mkdir(scratch); assert.equal((await fs.realpath(scratch)).toLowerCase(), scratch.toLowerCase());
const previousSaves = process.env.RENPY_PATH_TO_SAVES;
const runs: Record<string, unknown>[] = [], report: Record<string, unknown> = { status: 'running', output, runs };
const games: { directory: string; report: string }[] = [];
const quote = pythonLiteral;

function baseline(directory: string) {
  return `${flowRuntimeTraceSource(directory)}
${renderedScreenTextHelper}
init -999 python:
    import renpy as qa_samples_engine
    qa_samples_engine.safe_mode_checked = True
init python:
    import types as qa_sample_types
    qa_sample_state = qa_sample_types.SimpleNamespace(result=None)
    def qa_samples_text(screen, widget):
        target = renpy.get_widget(screen, widget)
        if target is None:
            return None
        if isinstance(target, renpy.text.text.Text):
            return target.get_all_text().replace("{{", "{")
        texts = []
        def collect(child):
            if isinstance(child, renpy.text.text.Text):
                texts.append(child.get_all_text().replace("{{", "{"))
        target.visit_all(collect)
        return "".join(texts)
testsuite global:
    before testcase:
        $ _test.timeout = 30
        $ _test.transition_timeout = .05
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
        $ preferences.afm_enable = False
        $ qa_trace("process", pid=qa_trace_os.getpid(), savedir=config.savedir)
    teardown:
        exit
`;
}

function component(project: Project, name: string, kind: UiComponent['kind'] = 'text') {
  const components = effectiveUiComponents(project.ui), owner = components.find(component => component.name === name && component.objectRoot);
  const value = components.find(component => component.kind === kind && (owner ? component.objectId === owner.id : component.name === name)); assert.ok(value, name); return value;
}

function wayfarerSource(project: Project, directory: string, savedir: string) {
  const music = component(project, '音乐音量', 'preference'), sound = component(project, '音效音量', 'preference'), musicText = component(project, '音乐读数'), soundText = component(project, '音效读数');
  const rendered = (id: string) => `qa_samples_text("preferences", ${quote('vn_component_' + id)})`;
  const line = (id: string) => {
    for (const node of project.nodes) if (node.kind === 'passage') { const found = node.lines.find(line => line.id === id); if (found) return quote(found.text); }
    throw new Error(id);
  };
  return `${baseline(directory)}
testcase wayfarer_story_and_settings:
    pause until screen "main_menu"
    assert eval config.screen_width == 1600 and config.screen_height == 900
    assert eval renpy.get_widget("main_menu", "vn_component_wayfarer_main_action_start") is not None
    screenshot "title.png"
    click id "vn_component_wayfarer_main_action_preferences" pos (0.5, 0.5)
    pause until screen "preferences"
    pause .25
    $ qa_trace("initial-volumes", music=vn_preference_get("musicVolume"), sound=vn_preference_get("soundVolume"), musicValue=vn_ui_get(${quote(music.id)}, "numberValue"), soundValue=vn_ui_get(${quote(sound.id)}, "numberValue"), musicText=vn_ui_get(${quote(musicText.id)}, "text"), soundText=vn_ui_get(${quote(soundText.id)}, "text"), musicRendered=${rendered(musicText.id)}, soundRendered=${rendered(soundText.id)}, visibleTexts=vns_test_rendered_texts("preferences"), afterRollback=bool(renpy.game.after_rollback))
    screenshot "initial-volume-rows.png"
    assert eval ${rendered(musicText.id)} == "42%" and ${rendered(soundText.id)} == "68%"
    assert eval qa_samples_text("preferences", "vn_component_wayfarer_setting_readout_3") == "立即显示" and qa_samples_text("preferences", "vn_component_wayfarer_setting_readout_4") == "15 秒"
    assert eval renpy.get_widget("preferences", ${quote('vn_component_' + music.id + '_control')}) is not None
    assert eval renpy.get_widget("preferences", ${quote('vn_component_' + sound.id + '_control')}) is not None
    run Function(vn_ui_control_set, ${quote(music.id)}, 0)
    pause .15
    run Function(vn_ui_control_set, ${quote(sound.id)}, .42)
    pause .15
    assert eval vn_preference_get("musicVolume") == 0 and abs(vn_preference_get("soundVolume") - .42) < .001
    assert eval ${rendered(musicText.id)} == "静音" and ${rendered(soundText.id)} == "42%"
    screenshot "independent-volume-rows.png"
    click id "vn_component_wayfarer_preferences_reset" pos (0.5, 0.5)
    pause until screen "confirm"
    click id "vn_component_wayfarer_messagebox_yes" pos (0.5, 0.5)
    pause until screen "preferences"
    pause .25
    assert eval ${rendered(musicText.id)} == "42%" and ${rendered(soundText.id)} == "68%"
    assert eval qa_samples_text("preferences", "vn_component_wayfarer_setting_readout_3") == "35 字/秒" and qa_samples_text("preferences", "vn_component_wayfarer_setting_readout_4") == "15 秒"
    screenshot "restored-setting-readouts.png"
    $ preferences.text_cps = 0
    click id "vn_component_wayfarer_preferences_back" pos (0.5, 0.5)
    pause until screen "main_menu"
    click id "vn_component_wayfarer_main_action_start" pos (0.5, 0.5)
    pause until ${line('wayfarer_line_arrival')}
    assert eval vn_current_line == "wayfarer_line_arrival"
    screenshot "first-dialogue.png"
    advance until ${line('wayfarer_line_question')}
    click id "vn_component_wayfarer_say_quick_history" pos (0.5, 0.5)
    pause until screen "history"
    assert eval any(${line('wayfarer_line_arrival')} in text for text in vns_test_rendered_texts("history"))
    screenshot "history.png"
    click id "vn_component_wayfarer_history_back" pos (0.5, 0.5)
    pause until ${line('wayfarer_line_question')}
    click id "vn_component_wayfarer_say_quick_save" pos (0.5, 0.5)
    pause until screen "save"
    assert eval renpy.get_widget("save", "vn_file_slot_1") is not None
    screenshot "save.png"
    run FileSave("1-wayfarer", confirm=False, slot=True)
    assert eval renpy.can_load("1-wayfarer")
    click id "vn_component_wayfarer_save_back" pos (0.5, 0.5)
    pause until ${line('wayfarer_line_question')}
    advance until screen "choice"
    screenshot "choices.png"
    click "走山路，送到旧书院"
    pause until ${line('wayfarer_line_mountain')}
    assert eval vn_current_line == "wayfarer_line_mountain"
    screenshot "mountain-branch.png"
    click id "vn_component_wayfarer_say_quick_load" pos (0.5, 0.5)
    pause until screen "load"
    assert eval renpy.get_widget("load", "vn_file_slot_1") is not None
    screenshot "load.png"
    run FileLoad("1-wayfarer", confirm=False, slot=True)
    pause until ${line('wayfarer_line_question')}
    assert eval vn_current_line == "wayfarer_line_question"
    advance until screen "choice"
    click "去渡口，赶上早班船"
    pause until ${line('wayfarer_line_ferry')}
    assert eval vn_current_line == "wayfarer_line_ferry"
    screenshot "ferry-branch.png"
    advance until ${line('wayfarer_line_farewell')}
    assert eval vn_current_line == "wayfarer_line_farewell"
    assert eval qa_trace_os.path.normcase(config.savedir) == qa_trace_os.path.normcase(${quote(savedir)})
    $ qa_trace("wayfarer", line=vn_current_line, savedir=config.savedir, music=vn_preference_get("musicVolume"), sound=vn_preference_get("soundVolume"))
`;
}

const martialTuple = '(vn_var_martial_day, vn_var_martial_courage, vn_var_martial_skill, vn_var_martial_roll, vn_var_martial_score, vn_var_martial_passed, vn_var_martial_settled, vn_var_martial_settlements, vn_var_martial_state_version, vn_var_martial_result_text)';

function martialReadouts(project: Project) {
  return '(' + ['日程数值', '胆识数值', '身法数值'].map(name => `qa_samples_text("say", ${quote('vn_component_' + component(project, name).id)})`).join(', ') + ')';
}

function martialSource(project: Project, directory: string, savedir: string) {
  return `${baseline(directory)}
testcase martial_saved_state:
    pause until screen "main_menu"
    click id "vn_component_wayfarer_main_action_start" pos (0.5, 0.5)
    pause until ${quote(martialGrowthText.introduction)}
    assert eval vn_var_martial_day == 1 and vn_var_martial_courage == 3 and vn_var_martial_skill == 2
    assert eval vn_var_martial_settled is False and vn_var_martial_settlements == 0 and vn_var_martial_roll == 0
    screenshot "initial-cards.png"
    assert eval ${martialReadouts(project)} == ("1", "3", "2")
    advance until screen "choice"
    click "守夜巡山（胆识＋2）"
    pause until ${quote(martialGrowthText.training)}
    assert eval vn_current_line == "martial_line_courage"
    assert eval vn_var_martial_day == 2 and vn_var_martial_courage == 5 and vn_var_martial_skill == 2
    assert eval ${martialReadouts(project)} == ("2", "5", "2")
    advance until ${quote(martialGrowthText.result)}
    assert eval vn_var_martial_settled is True and vn_var_martial_settlements == 1
    assert eval isinstance(vn_var_martial_roll, (int, float)) and int(vn_var_martial_roll) == vn_var_martial_roll and 1 <= vn_var_martial_roll <= 6
    assert eval vn_var_martial_score == vn_var_martial_courage + vn_var_martial_skill + vn_var_martial_roll
    assert eval vn_var_martial_passed is (vn_var_martial_score >= 10)
    assert eval renpy.get_widget("say", "vn_component_martial_trial_caption") is not None
    $ qa_sample_state.result = ${martialTuple}
    run FileSave("1-martial-result", confirm=False, slot=True)
    assert eval renpy.can_load("1-martial-result")
    screenshot "first-settlement.png"
    assert eval ${martialReadouts(project)} == ("2", "5", "2")
    assert eval qa_samples_text("say", "vn_component_martial_trial_caption") == vn_var_martial_result_text
    assert eval qa_samples_text("say", "vn_component_martial_trial_total") == str(int(vn_var_martial_score))
    advance until ${quote(martialGrowthText.revisit)}
    assert eval ${martialTuple} == qa_sample_state.result
    assert eval vn_var_martial_settlements == 1
    run FileSave("1-martial-revisit", confirm=False, slot=True)
    assert eval renpy.can_load("1-martial-revisit")
    $ qa_trace("martial-saved", state=list(qa_sample_state.result), savedir=config.savedir, result_filename="1-martial-result" + renpy.savegame_suffix, revisit_filename="1-martial-revisit" + renpy.savegame_suffix)
    screenshot "revisited-result.png"
    run Rollback() until ${quote(martialGrowthText.introduction)}
    assert eval vn_var_martial_day == 1 and vn_var_martial_courage == 3 and vn_var_martial_skill == 2
    assert eval vn_var_martial_settled is False and vn_var_martial_settlements == 0
    pause .15
    screenshot "rolled-back-training.png"
    assert eval ${martialReadouts(project)} == ("1", "3", "2")
    advance until screen "choice"
    click "溪边练步（身法＋2）"
    pause until ${quote(martialGrowthText.training)}
    assert eval vn_current_line == "martial_line_skill"
    assert eval vn_var_martial_day == 2 and vn_var_martial_courage == 3 and vn_var_martial_skill == 4
    advance until ${quote(martialGrowthText.result)}
    assert eval vn_var_martial_settlements == 1 and vn_var_martial_score == vn_var_martial_courage + vn_var_martial_skill + vn_var_martial_roll
    screenshot "alternate-training.png"
    assert eval ${martialReadouts(project)} == ("2", "3", "4")
    assert eval qa_samples_text("say", "vn_component_martial_trial_total") == str(int(vn_var_martial_score))
    assert eval qa_trace_os.path.normcase(config.savedir) == qa_trace_os.path.normcase(${quote(savedir)})
`;
}

function reopenedSource(project: Project, directory: string, savedir: string, expected: unknown[], variant: string) {
  return `${baseline(directory)}
testcase martial_${variant}_reopened:
    pause until screen "main_menu"
    assert eval renpy.can_load("1-martial-result") and renpy.can_load("1-martial-revisit")
    run VnUiMenu("load")
    pause until screen "load"
    run FileLoad("1-martial-result", confirm=False, slot=True)
    pause until ${quote(martialGrowthText.result)}
    assert eval list(${martialTuple}) == ${quote(expected)}
    assert eval vn_var_martial_settlements == 1
    pause .15
    screenshot "${variant}-loaded-result.png"
    assert eval qa_samples_text("say", "vn_component_martial_trial_caption") == vn_var_martial_result_text
    assert eval qa_samples_text("say", "vn_component_martial_trial_total") == str(int(vn_var_martial_score))
    assert eval ${martialReadouts(project)} == ("2", "5", "2")
    advance until ${quote(martialGrowthText.revisit)}
    assert eval list(${martialTuple}) == ${quote(expected)}
    run VnUiMenu("load")
    pause until screen "load"
    run FileLoad("1-martial-revisit", confirm=False, slot=True)
    pause until ${quote(martialGrowthText.revisit)}
    assert eval list(${martialTuple}) == ${quote(expected)}
    screenshot "${variant}-loaded-revisit.png"
    assert eval qa_samples_text("say", "vn_component_martial_trial_caption") == vn_var_martial_result_text
    assert eval qa_samples_text("say", "vn_component_martial_trial_total") == str(int(vn_var_martial_score))
    assert eval qa_trace_os.path.normcase(config.savedir) == qa_trace_os.path.normcase(${quote(savedir)})
    $ qa_trace("${variant}-loaded", state=list(${martialTuple}), savedir=config.savedir)
`;
}

function incompatibleSource(directory: string, initial: unknown[]) {
  return `${baseline(directory)}
testcase martial_unknown_version:
    pause until screen "main_menu"
    click id "vn_component_wayfarer_main_action_start" pos (0.5, 0.5)
    pause until ${quote(martialGrowthText.introduction)}
    assert eval list(${martialTuple}) == ${quote(initial)}
    assert eval qa_samples_text("say", "vn_component_martial_incompatible_text") == ${quote(martialGrowthText.incompatible)}
    screenshot "unknown-version-banner.png"
    advance until screen "choice"
    click "守夜巡山（胆识＋2）"
    pause until screen "confirm"
    assert eval any(${quote(martialGrowthText.incompatible)} in text for text in vns_test_rendered_texts("confirm"))
    screenshot "unknown-version-day-warning.png"
    click id "vn_component_wayfarer_messagebox_yes" pos (0.5, 0.5)
    pause until ${quote(martialGrowthText.training)}
    assert eval list(${martialTuple}) == ${quote(initial)}
    advance until screen "confirm"
    assert eval any(${quote(martialGrowthText.incompatible)} in text for text in vns_test_rendered_texts("confirm"))
    click id "vn_component_wayfarer_messagebox_no" pos (0.5, 0.5)
    pause until ${quote(martialGrowthText.result)}
    assert eval list(${martialTuple}) == ${quote(initial)}
    assert eval vn_var_martial_settled is False and vn_var_martial_settlements == 0
    screenshot "unknown-version-no-write.png"
    $ qa_trace("unknown-version", state=list(${martialTuple}))
`;
}

async function ordinaryDirectory(target: string) {
  const info = await fs.lstat(target);
  assert.ok(info.isDirectory() && !info.isSymbolicLink(), target);
  assert.equal((await fs.realpath(target)).toLowerCase(), target.toLowerCase());
}

async function preserveDiagnostics(game: string, directory: string) {
  for (const relative of ['traceback.txt', 'errors.txt', 'log.txt', 'game/traceback.txt', 'game/errors.txt', 'test-report.html']) {
    const bytes = await fs.readFile(path.join(game, relative)).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; });
    if (bytes) { const target = path.join(directory, relative); await fs.mkdir(path.dirname(target), { recursive: true }); await fs.writeFile(target, bytes); }
  }
}

async function build(project: Project, name: string) {
  project = projectSchema.parse(project);
  const source = containedStoragePath(scratch, path.join(scratch, 'source', name));
  const game = containedStoragePath(scratch, path.join(scratch, 'games', name));
  const directory = path.join(output, name); await fs.mkdir(source, { recursive: true }); await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(source, 'project.vns.json'), JSON.stringify(project, null, 2));
  const sourceHash = await storageDigest(path.join(source, 'project.vns.json'));
  const result = await buildProject({ project, projectDir: source, sdkRoot: sdk, outputDir: game, development: true });
  await fs.writeFile(path.join(directory, 'build.log'), result.log + '\n' + JSON.stringify(result.diagnostics));
  assert.ok(result.ok, result.log + JSON.stringify(result.diagnostics));
  assert.equal(await storageDigest(path.join(source, 'project.vns.json')), sourceHash);
  await fs.copyFile(path.join(game, 'build-manifest.json'), path.join(directory, 'build-manifest.json'));
  games.push({ directory: game, report: directory }); return { game, directory, project, sourceHash };
}

async function play(built: Awaited<ReturnType<typeof build>>, phase: string, savedir: string, makeTests: (directory: string) => string, expectedImages: string[]) {
  const directory = path.join(built.directory, phase), screenshots = path.join(directory, 'screenshots');
  await fs.mkdir(directory, { recursive: true }); await fs.mkdir(savedir, { recursive: true });
  const tests = makeTests(directory), run: Record<string, unknown> = { sample: built.project.name, phase, directory, savedir }; runs.push(run);
  await fs.writeFile(path.join(directory, 'testcases.rpy'), tests); await fs.writeFile(path.join(built.game, 'game/testcases.rpy'), tests);
  try {
    const result = await runRenpy(sdk, built.game, ['test', '--report-detailed'], { savedir, timeoutMs: 180_000, env: { RENPY_RENDERER: 'gl2' } });
    await fs.writeFile(path.join(directory, 'runtime.log'), result.log); recordFlowNativeResult(run, tests, result, 1);
    const processInfo = JSON.parse(await fs.readFile(path.join(directory, 'traces/process.json'), 'utf8')).values as { pid: number; savedir: string };
    assert.ok(Number.isInteger(processInfo.pid) && processInfo.pid > 0);
    assert.equal(path.resolve(processInfo.savedir), path.resolve(savedir));
    run.process = processInfo;
  } finally {
    await preserveRenpyScreenshots(built.game, screenshots); await preserveDiagnostics(built.game, path.join(directory, 'diagnostics'));
  }
  const images = [];
  for (const name of expectedImages) {
    const file = await findScreenshot(screenshots, name); assert.ok(file, name);
    const bitmap = PNG.sync.read(await fs.readFile(file)); assert.ok(bitmap.width >= 800 && bitmap.height >= 450);
    images.push({ file: path.relative(output, file), width: bitmap.width, height: bitmap.height, sha256: await storageDigest(file) });
  }
  run.images = images; console.log('通过真实游戏：' + built.project.name + '/' + phase); return directory;
}

try {
  await isolateRenpySaves(scratch);
  const sourceHashes = await storageTreeHashes(path.join(root, 'src'));
  report.sourceFingerprint = sourceHashes;
  const wayfarer = wayfarerStarterProject(); wayfarer.playerDefaults = { musicVolume: .42, soundVolume: .68, windowSize: '1280x720', fullscreen: false };
  const story = await build(wayfarer, 'wayfarer'), wayfarerSaves = path.join(scratch, 'saves', 'wayfarer');
  await play(story, 'story', wayfarerSaves, directory => wayfarerSource(story.project, directory, wayfarerSaves),
    ['title.png', 'initial-volume-rows.png', 'independent-volume-rows.png', 'restored-setting-readouts.png', 'first-dialogue.png', 'history.png', 'save.png', 'choices.png', 'mountain-branch.png', 'load.png', 'ferry-branch.png']);
  const martial = martialGrowthProject(); martial.playerDefaults = { windowSize: '1280x720', fullscreen: false };
  const paper = await build(martial, 'martial-paper'), martialSaves = path.join(scratch, 'saves', 'martial');
  const savedRun = await play(paper, 'story', martialSaves, directory => martialSource(paper.project, directory, martialSaves),
    ['initial-cards.png', 'first-settlement.png', 'revisited-result.png', 'rolled-back-training.png', 'alternate-training.png']);
  const trace = JSON.parse(await fs.readFile(path.join(savedRun, 'traces/martial-saved.json'), 'utf8')).values as { state: unknown[]; savedir: string; result_filename: string; revisit_filename: string };
  assert.equal(trace.state.length, 10); assert.equal(path.resolve(trace.savedir), martialSaves);
  const saved = [];
  for (const filename of [trace.result_filename, trace.revisit_filename]) {
    assert.equal(path.basename(filename), filename); assert.match(filename, /^1-martial-(result|revisit).*\.save$/);
    const file = containedStoragePath(martialSaves, path.join(martialSaves, filename)); saved.push({ file, sha256: await storageDigest(file) });
  }
  await play(paper, 'reopened', martialSaves, directory => reopenedSource(paper.project, directory, martialSaves, trace.state, 'paper'), ['paper-loaded-result.png', 'paper-loaded-revisit.png']);
  const night = structuredClone(martial); night.ui.activeInstanceId = martialGrowthIds.night;
  const changed = await build(night, 'martial-night');
  await play(changed, 'reopened', martialSaves, directory => reopenedSource(changed.project, directory, martialSaves, trace.state, 'night'), ['night-loaded-result.png', 'night-loaded-revisit.png']);
  for (const save of saved) assert.equal(await storageDigest(save.file), save.sha256, '重开与换皮肤不能改写原存档。');
  const future = structuredClone(martial); future.variables.find(variable => variable.id === martialGrowthIds.version)!.initial = 9;
  const futureBuild = await build(future, 'martial-future');
  await play(futureBuild, 'incompatible', path.join(scratch, 'saves', 'martial-future'), directory => incompatibleSource(directory, [1, 3, 2, 0, 0, false, false, 0, 9, '尚未进行山门检定']),
    ['unknown-version-banner.png', 'unknown-version-day-warning.png', 'unknown-version-no-write.png']);
  assert.deepEqual(await storageTreeHashes(path.join(root, 'src')), sourceHashes, '验收期间源码改变，必须在最终构建后重验。');
  report.savedState = trace.state; report.savedFiles = saved; report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error); console.error(report.error); process.exitCode = 1;
} finally {
  if (previousSaves === undefined) delete process.env.RENPY_PATH_TO_SAVES; else process.env.RENPY_PATH_TO_SAVES = previousSaves;
  let preserved = true;
  for (const game of games) try {
    await preserveRenpyScreenshots(game.directory, path.join(game.report, 'screenshots-final'));
    await preserveDiagnostics(game.directory, path.join(game.report, 'diagnostics-final'));
  } catch (error) { preserved = false; report.evidenceError = String(error); report.status = 'failed'; process.exitCode = 1; }
  const cleanup: { removed: string[]; errors: string[] } = { removed: [], errors: [] };
  try {
    assert.ok(preserved, '报告未保全，保留本轮临时工程。');
    await ordinaryDirectory(root); await ordinaryDirectory(parent); await ordinaryDirectory(output); await ordinaryDirectory(scratch);
    assert.equal(path.dirname(output).toLowerCase(), parent.toLowerCase()); assert.match(path.basename(output), /^run-[^\/]+$/);
    assert.equal(containedStoragePath(output, scratch), path.join(output, 'scratch'));
    const visit = async (directory: string): Promise<void> => {
      for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
        const child = containedStoragePath(scratch, path.join(directory, entry.name)); assert.ok(!entry.isSymbolicLink(), child);
        if (entry.isDirectory()) { await ordinaryDirectory(child); await visit(child); } else assert.ok(entry.isFile(), child);
      }
    };
    await visit(scratch); await ordinaryDirectory(scratch); await fs.rm(scratch, { recursive: true, force: false, maxRetries: 0 }); cleanup.removed.push(scratch);
  } catch (error) { cleanup.errors.push(String(error)); report.status = 'failed'; process.exitCode = 1; }
  report.cleanup = cleanup;
  await fs.writeFile(path.join(output, 'cleanup.json'), JSON.stringify(cleanup, null, 2));
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(output);
}
