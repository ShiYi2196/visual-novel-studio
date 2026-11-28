import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { createProject, projectSchema, type UiComponent, type UiPropertyControl, type VariableValue } from '../src/core/model';
import { addGameDataParameter } from '../src/core/game-data';
import { setUiPropertyControl } from '../src/core/ui-property-control';
import { validateProject } from '../src/core/validate';
import { buildProject, runRenpy } from '../src/runtime/service';
import { pythonLiteral } from '../src/runtime/literals';
import { flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { containedStoragePath, storageDigest, storageTreeHashes } from './lib/extension-storage-fixture';
import { isolateRenpySaves } from './lib/renpy-saves';
import { findScreenshot, preserveRenpyScreenshots } from './lib/text-typography';
import { renderedScreenTextHelper } from './lib/renpy-screen-test';

if (process.env.VNS_INSTALLED_EXE) throw new Error('显示绑定验收仅使用源码开发版。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const parent = path.join(root, 'artifacts/local-generalization-2026-11-26/display-runtime');
await fs.mkdir(parent, { recursive: true });
assert.equal((await fs.realpath(parent)).toLowerCase(), parent.toLowerCase());
const output = await fs.mkdtemp(path.join(parent, 'run-'));
const scratch = path.join(output, 'scratch');
await fs.mkdir(scratch);
assert.equal((await fs.realpath(scratch)).toLowerCase(), scratch.toLowerCase());
const source = path.join(scratch, 'source'), game = path.join(scratch, 'game'), savedir = path.join(scratch, 'saves');
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime'));
const previousSaves = process.env.RENPY_PATH_TO_SAVES;
const runs: Record<string, unknown>[] = [];
const report: Record<string, unknown> = { status: 'running', output, sdk, runs };
const quote = pythonLiteral;
const lines = { first: '第一句：直接显示当前数据。', second: '第二句：剧情更新了数值和两份文字。', third: '第三句：现在可以回退检查之前的数据。' };
const textIds = ['display_number', 'display_ratio', 'display_flag', 'display_music', 'display_sound', 'display_character', 'display_first', 'display_second', 'display_speaker'];
const initialText = ['数值 -1.3 点', '比例 42.0%', '状态：未解锁', '音乐 68%', '音效 42%', '角色 35%', '尚未输入甲', '尚未输入乙', '叙述：旁白'];
const changedText = ['数值 8.8 点', '比例 12.5%', '状态：已解锁', '音乐 75%', '静音', '角色 66%', '甲：ALPHA', '乙：BETA', '叙述：旁白'];
const checkpointText = ['数值 21.3 点', '比例 87.5%', '状态：未解锁', '音乐 75%', '静音', '角色 66%', '甲：剧情甲', '乙：剧情乙', '叙述：角色'];
const rollbackText = [...initialText.slice(0, 3), ...changedText.slice(3, 6), ...initialText.slice(6)];
const initialValues = [-1.25, .42, false, '', ''];
const checkpointValues = [21.25, .875, false, '剧情甲', '剧情乙'];

function fixture() {
  const project = createProject('直接显示与格式化原生验收');
  project.id = 'qa_display_binding';
  project.playerDefaults = { textSpeed: 0, musicVolume: .68, soundVolume: .42, characterVolume: .35, fullscreen: false, windowSize: '1280x720' };
  project.characters.push({ id: 'display_actor', name: '对照角色', color: '#b4d7ec', expressions: [] });
  for (const [id, name, type, initial] of [
    ['display_amount', '数值', 'number', -1.25], ['display_fraction', '比例', 'number', .42], ['display_unlocked', '解锁', 'boolean', false],
    ['display_input_a', '输入甲', 'string', ''], ['display_input_b', '输入乙', 'string', ''],
  ] satisfies [string, string, 'number' | 'boolean' | 'string', VariableValue][]) project.variables.push({ id, name, type, initial, persistent: false });
  const gameSource = addGameDataParameter(project, 'hasSpeaker');
  project.ui.background = '#16202c';
  project.ui.pages = { say: { layout: 'custom', showQuickMenu: false } };
  const text = (id: string, value: string, x: number, y: number, width = .28): UiComponent => ({ id, kind: 'text', page: 'say', name: value, text: value, x, y, width, height: .06, style: { fontSize: 25, textColor: '#eaf2ff' } });
  const input = (id: string, text: string, parameterId: string, x: number): UiComponent => ({ id, kind: 'preferenceChoice', page: 'say', text, parameterId, x, y: .54, width: .43, height: .065, input: { maxLength: 40, placeholder: text }, style: { fontSize: 24 } });
  const setting = (id: string, preference: NonNullable<UiComponent['preference']>, preferenceValue: number, text: string, x: number): UiComponent => ({ id, kind: 'button', page: 'say', text, action: 'setPlayerPreference', preference, preferenceValue, x, y: .43, width: .27, height: .055, style: { fontSize: 20 }, ...(preference === 'characterVolume' ? { preferenceCharacterId: 'display_actor' } : {}) });
  project.ui.components = [
    { ...text('display_heading', '直接显示绑定 · 无轮询蓝图', .04, .025, .9), style: { fontSize: 30, textColor: '#b4d7ec' } },
    text(textIds[0], '设计数值', .04, .12), text(textIds[1], '设计比例', .36, .12), text(textIds[2], '设计状态', .68, .12),
    { id: 'display_amount_control', kind: 'preference', page: 'say', text: '', parameterId: 'display_amount', x: .04, y: .21, width: .27, height: .055, controlRange: { min: -100, max: 100, step: .25 } },
    { id: 'display_fraction_control', kind: 'preference', page: 'say', text: '', parameterId: 'display_fraction', x: .36, y: .21, width: .27, height: .055, controlRange: { min: 0, max: 1, step: .005 } },
    { id: 'display_flag_control', kind: 'preferenceChoice', page: 'say', text: '解锁开关', parameterId: 'display_unlocked', x: .68, y: .21, width: .27, height: .06 },
    text(textIds[3], '设计音乐', .04, .34), text(textIds[4], '设计音效', .36, .34), text(textIds[5], '设计角色', .68, .34),
    setting('display_music_control', 'musicVolume', .75, '音乐设为 75%', .04), setting('display_sound_control', 'soundVolume', 0, '音效设为静音', .36), setting('display_character_control', 'characterVolume', .66, '角色设为 66%', .68),
    input('display_first_control', '输入甲', 'display_input_a', .04), input('display_second_control', '输入乙', 'display_input_b', .53),
    text(textIds[6], '设计文字甲', .04, .63, .43), text(textIds[7], '设计文字乙', .53, .63, .43), text(textIds[8], '设计叙述', .04, .73, .9),
    { ...text('display_dialogue', '', .04, .84, .92), binding: 'dialogue', height: .13, style: { fontSize: 25, textColor: '#ffffff' } },
  ];
  const follow = (id: string, source: Omit<UiPropertyControl, 'mode'>) => setUiPropertyControl(project, id, 'ui:say', 'text', { mode: 'follow', ...source });
  follow(textIds[0], { parameterId: 'display_amount', format: { version: 1, decimals: 1, trimZeros: false, prefix: '数值 ', suffix: ' 点' } });
  follow(textIds[1], { parameterId: 'display_fraction', format: { version: 1, number: 'percent', decimals: 1, trimZeros: false, prefix: '比例 ' } });
  follow(textIds[2], { parameterId: 'display_unlocked', format: { version: 1, prefix: '状态：', trueText: '已解锁', falseText: '未解锁' } });
  follow(textIds[3], { preference: 'musicVolume', format: { version: 1, number: 'percent', decimals: 0, prefix: '音乐 ' } });
  follow(textIds[4], { preference: 'soundVolume', format: { version: 1, number: 'percent', decimals: 0, prefix: '音效 ', zeroText: '静音' } });
  follow(textIds[5], { preference: 'characterVolume', preferenceCharacterId: 'display_actor', format: { version: 1, number: 'percent', decimals: 0, prefix: '角色 ' } });
  follow(textIds[6], { parameterId: 'display_input_a', format: { version: 1, prefix: '甲：', emptyText: '尚未输入甲' } });
  follow(textIds[7], { parameterId: 'display_input_b', format: { version: 1, prefix: '乙：', emptyText: '尚未输入乙' } });
  follow(textIds[8], { parameterId: gameSource, format: { version: 1, prefix: '叙述：', trueText: '角色', falseText: '旁白' } });
  const sceneId = project.scenes[0].id;
  const changes: [string, VariableValue][] = [['display_amount', 21.25], ['display_fraction', .875], ['display_unlocked', false], ['display_input_a', '剧情甲'], ['display_input_b', '剧情乙']];
  project.entryId = 'display_start';
  project.nodes = [
    { kind: 'start', id: project.entryId, sceneId, name: '开始', x: 0, y: 0, next: 'display_intro' },
    { kind: 'passage', id: 'display_intro', sceneId, name: '输入与格式', x: 300, y: 0, lines: [{ id: 'display_line_first', text: lines.first, actions: [] }], next: 'display_change_0' },
    ...changes.map(([variableId, value], index) => ({ kind: 'set' as const, id: 'display_change_' + index, sceneId, name: '剧情更新 ' + variableId, x: 600 + index * 300, y: 0, operation: 'set' as const, variableId, value, next: index === changes.length - 1 ? 'display_checkpoint' : 'display_change_' + (index + 1) })),
    { kind: 'passage', id: 'display_checkpoint', sceneId, name: '保存检查点', x: 2100, y: 0, lines: [{ id: 'display_line_second', speakerId: 'display_actor', text: lines.second, actions: [] }, { id: 'display_line_third', text: lines.third, actions: [] }], next: 'display_end' },
    { kind: 'end', id: 'display_end', sceneId, name: '返回标题', x: 2400, y: 0 },
  ];
  const parsed = projectSchema.parse(project);
  assert.equal(parsed.schemaVersion, 12);
  assert.equal(parsed.blueprints.length, 0, '读数无需创建任何蓝图或计时器。');
  assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
  return { project: parsed, gameSource };
}

function baseline(directory: string, gameSource: string) {
  return `${flowRuntimeTraceSource(directory)}
${renderedScreenTextHelper}
init -999 python:
    import renpy as qa_display_engine
    qa_display_engine.safe_mode_checked = True
init python:
    def qa_display_text(identity):
        widget = renpy.get_widget("say", "vn_component_" + identity)
        if widget is None:
            return None
        if isinstance(widget, renpy.text.text.Text):
            return widget.get_all_text().replace("{{", "{")
        words = []
        def collect(child):
            if isinstance(child, renpy.text.text.Text):
                words.append(child.get_all_text().replace("{{", "{"))
        widget.visit_all(collect)
        return "".join(words)

    def qa_display_texts():
        return [qa_display_text(identity) for identity in ${quote(textIds)}]

    def qa_display_values():
        return [vn_parameter_get(identity) for identity in ["display_amount", "display_fraction", "display_unlocked", "display_input_a", "display_input_b"]]

    def qa_display_preferences():
        return [round(value, 12) for value in [vn_preference_get("musicVolume"), vn_preference_get("soundVolume"), vn_preference_get("characterVolume", "display_actor")]]

    def qa_display_timer_actions():
        actions = []
        screen = renpy.get_screen("say")
        def collect(displayable):
            if isinstance(displayable, renpy.display.behavior.Timer) and displayable.repeat:
                action = displayable.function
                actions.append(getattr(getattr(action, "function", None), "__name__", type(action).__name__))
        if screen is not None:
            screen.visit_all(collect)
        return actions

    def qa_display_read_only():
        before = [qa_display_values(), qa_display_preferences(), vn_parameter_get(${quote(gameSource)})]
        rejected = []
        for identity in ["display_number", "display_flag", "display_sound", "display_speaker"]:
            for mode in ["override", "source"]:
                try:
                    vn_ui_set(identity, "text", "不得写入", write_mode=mode)
                except Exception as error:
                    if "单向跟随" not in str(error):
                        raise
                    rejected.append([identity, mode, str(error)])
                else:
                    raise Exception("单向文字意外接受了写入：" + identity)
        try:
            vn_parameter_set(${quote(gameSource)}, not before[2])
        except Exception as error:
            if "只能读取" not in str(error):
                raise
            rejected.append(["game-data", "source", str(error)])
        else:
            raise Exception("游戏来源意外接受了写入。")
        after = [qa_display_values(), qa_display_preferences(), vn_parameter_get(${quote(gameSource)})]
        return {"rejected": rejected, "unchanged": before == after, "before": before, "after": after}

testsuite global:
    before testcase:
        $ _test.timeout = 25
        $ _test.transition_timeout = .05
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
        $ preferences.afm_enable = False
        $ qa_trace("process", pid=qa_trace_os.getpid(), savedir=config.savedir)
    teardown:
        exit
`;
}

function firstRun(directory: string, gameSource: string) {
  return `${baseline(directory, gameSource)}
testcase direct_display_inputs_save_and_rollback:
    pause until screen "main_menu"
    click id "vn_main_start" pos (0.5, 0.5)
    pause until ${quote(lines.first)}
    move pos (8, 8)
    assert eval vn_current_line == "display_line_first"
    assert eval qa_display_values() == ${quote(initialValues)}
    assert eval qa_display_texts() == ${quote(initialText)}
    assert eval all(text in vns_test_rendered_texts("say") for text in qa_display_texts())
    assert eval "vn_run_blueprint" not in qa_display_timer_actions()
    $ qa_trace("initial", values=qa_display_values(), rendered=qa_display_texts(), timers=qa_display_timer_actions(), preferences=qa_display_preferences())
    screenshot "01-initial-formats.png"
    run Function(vn_ui_control_set, "display_amount_control", 8.75)
    run Function(vn_ui_control_set, "display_fraction_control", .125)
    click id "vn_component_display_flag_control_toggle" pos (0.5, 0.5)
    click id "vn_component_display_music_control" pos (0.5, 0.5)
    click id "vn_component_display_sound_control" pos (0.5, 0.5)
    click id "vn_component_display_character_control" pos (0.5, 0.5)
    assert eval qa_display_texts()[:6] == ${quote(changedText.slice(0, 6))}
    assert eval qa_display_preferences() == [0.75, 0, 0.66]
    click id "vn_component_display_first_control_edit" pos (0.5, 0.5)
    type "ALPHA" id "vn_component_display_first_control"
    assert eval vn_parameter_get("display_input_a") == "ALPHA" and vn_parameter_get("display_input_b") == ""
    assert eval qa_display_text("display_first") == "甲：ALPHA" and qa_display_text("display_second") == "尚未输入乙"
    keysym "K_RETURN" id "vn_component_display_first_control"
    assert eval vn_current_line == "display_line_first" and vn_ui_get("display_first_control", "focused") is False
    click id "vn_component_display_second_control_edit" pos (0.5, 0.5)
    type "BETA" id "vn_component_display_second_control"
    assert eval vn_parameter_get("display_input_a") == "ALPHA" and vn_parameter_get("display_input_b") == "BETA"
    keysym "K_RETURN" id "vn_component_display_second_control"
    assert eval vn_current_line == "display_line_first" and vn_ui_get("display_second_control", "focused") is False
    assert eval qa_display_texts() == ${quote(changedText)}
    assert eval all(text in vns_test_rendered_texts("say") for text in qa_display_texts())
    $ qa_display_probe = qa_display_read_only()
    assert eval qa_display_probe["unchanged"] and len(qa_display_probe["rejected"]) == 9
    assert eval qa_display_texts() == ${quote(changedText)}
    assert eval "vn_run_blueprint" not in qa_display_timer_actions()
    $ qa_trace("independent-inputs", values=qa_display_values(), rendered=qa_display_texts(), preferences=qa_display_preferences(), readOnly=qa_display_probe, timers=qa_display_timer_actions())
    screenshot "02-independent-inputs.png"
    move pos (8, 8)
    advance until ${quote(lines.second)}
    assert eval vn_current_line == "display_line_second"
    assert eval qa_display_values() == ${quote(checkpointValues)}
    assert eval qa_display_texts() == ${quote(checkpointText)}
    assert eval vn_parameter_get(${quote(gameSource)}) is True
    assert eval all(text in vns_test_rendered_texts("say") for text in qa_display_texts())
    run FileSave("1-display-checkpoint", confirm=False, slot=True)
    assert eval renpy.can_load("1-display-checkpoint")
    $ renpy.save_persistent()
    $ qa_trace("checkpoint", values=qa_display_values(), rendered=qa_display_texts(), preferences=qa_display_preferences(), savedir=config.savedir, filename="1-display-checkpoint" + renpy.savegame_suffix)
    screenshot "03-saved-checkpoint.png"
    advance until ${quote(lines.third)}
    assert eval qa_display_values() == ${quote(checkpointValues)}
    assert eval qa_display_text("display_speaker") == "叙述：旁白"
    run Rollback() until ${quote(lines.first)}
    assert eval vn_current_line == "display_line_first"
    assert eval qa_display_values() == ${quote(initialValues)}
    assert eval qa_display_preferences() == [0.75, 0, 0.66]
    assert eval qa_display_texts() == ${quote(rollbackText)}
    assert eval vn_parameter_get(${quote(gameSource)}) is False
    assert eval all(text in vns_test_rendered_texts("say") for text in qa_display_texts())
    $ qa_trace("rollback", values=qa_display_values(), rendered=qa_display_texts(), preferences=qa_display_preferences())
    screenshot "04-rolled-back.png"
    run FileLoad("1-display-checkpoint", confirm=False, slot=True)
    pause until ${quote(lines.second)}
    assert eval qa_display_values() == ${quote(checkpointValues)}
    assert eval qa_display_texts() == ${quote(checkpointText)}
    assert eval vn_parameter_get(${quote(gameSource)}) is True
    assert eval qa_trace_os.path.normcase(config.savedir) == qa_trace_os.path.normcase(${quote(savedir)})
    $ qa_trace("same-process-load", values=qa_display_values(), rendered=qa_display_texts(), preferences=qa_display_preferences())
    screenshot "05-loaded-same-process.png"
`;
}

function restartedRun(directory: string, gameSource: string) {
  return `${baseline(directory, gameSource)}
testcase restarted_load_keeps_display_sources:
    pause until screen "main_menu"
    assert eval renpy.can_load("1-display-checkpoint")
    assert eval qa_display_preferences() == [0.75, 0, 0.66]
    run FileLoad("1-display-checkpoint", confirm=False, slot=True)
    pause until ${quote(lines.second)}
    assert eval vn_current_line == "display_line_second"
    assert eval qa_display_values() == ${quote(checkpointValues)}
    assert eval qa_display_texts() == ${quote(checkpointText)}
    assert eval all(text in vns_test_rendered_texts("say") for text in qa_display_texts())
    assert eval "vn_run_blueprint" not in qa_display_timer_actions()
    assert eval vn_parameter_get(${quote(gameSource)}) is True
    $ qa_trace("restarted-load", values=qa_display_values(), rendered=qa_display_texts(), preferences=qa_display_preferences())
    screenshot "06-restarted-load.png"
    run Function(vn_preference_set, "musicVolume", .12)
    assert eval qa_display_text("display_music") == "音乐 12%"
    assert eval qa_display_text("display_sound") == "静音" and qa_display_text("display_character") == "角色 66%"
    assert eval qa_display_values() == ${quote(checkpointValues)}
    run Function(vn_ui_control_set, "display_first_control", "")
    assert eval qa_display_text("display_first") == "尚未输入甲" and qa_display_text("display_second") == "乙：剧情乙"
    assert eval vn_parameter_get("display_input_b") == "剧情乙"
    $ qa_display_probe = qa_display_read_only()
    assert eval qa_display_probe["unchanged"] and len(qa_display_probe["rejected"]) == 9
    run FileLoad("1-display-checkpoint", confirm=False, slot=True)
    pause until ${quote(lines.second)}
    assert eval qa_display_values() == ${quote(checkpointValues)}
    assert eval qa_display_texts() == ${quote([...checkpointText.slice(0, 3), '音乐 12%', ...checkpointText.slice(4)])}
    assert eval qa_display_preferences() == [0.12, 0, 0.66]
    assert eval all(text in vns_test_rendered_texts("say") for text in qa_display_texts())
    assert eval qa_trace_os.path.normcase(config.savedir) == qa_trace_os.path.normcase(${quote(savedir)})
    $ qa_trace("reloaded-current-preferences", values=qa_display_values(), rendered=qa_display_texts(), preferences=qa_display_preferences())
    screenshot "07-reloaded-current-preferences.png"
`;
}

async function ordinaryDirectory(directory: string) {
  const info = await fs.lstat(directory);
  assert.ok(info.isDirectory() && !info.isSymbolicLink(), directory);
  assert.equal((await fs.realpath(directory)).toLowerCase(), directory.toLowerCase());
}

async function preserveDiagnostics(directory: string) {
  for (const relative of ['traceback.txt', 'errors.txt', 'log.txt', 'game/traceback.txt', 'game/errors.txt', 'test-report.html']) {
    const bytes = await fs.readFile(path.join(game, relative)).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; });
    if (bytes) { const target = path.join(directory, relative); await fs.mkdir(path.dirname(target), { recursive: true }); await fs.writeFile(target, bytes); }
  }
}

async function play(phase: string, tests: (directory: string) => string, images: readonly string[]) {
  const directory = path.join(output, phase), screenshots = path.join(directory, 'screenshots');
  await fs.mkdir(directory);
  const body = tests(directory), run: Record<string, unknown> = { phase, directory, savedir };
  runs.push(run);
  await fs.writeFile(path.join(directory, 'testcases.rpy'), body);
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), body);
  try {
    const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir, timeoutMs: 180_000, env: { RENPY_RENDERER: 'gl2' } });
    await fs.writeFile(path.join(directory, 'runtime.log'), result.log);
    recordFlowNativeResult(run, body, result, 1);
  } finally {
    await preserveRenpyScreenshots(game, screenshots);
    await preserveDiagnostics(path.join(directory, 'diagnostics'));
  }
  const processInfo = JSON.parse(await fs.readFile(path.join(directory, 'traces/process.json'), 'utf8')).values as { pid: number; savedir: string };
  assert.ok(Number.isSafeInteger(processInfo.pid) && processInfo.pid > 0);
  assert.equal(path.resolve(processInfo.savedir), savedir);
  run.process = processInfo;
  const evidence = [];
  for (const name of images) {
    const file = await findScreenshot(screenshots, name);
    assert.ok(file, name);
    const bitmap = PNG.sync.read(await fs.readFile(file));
    assert.ok(bitmap.width >= 800 && bitmap.height >= 450, name);
    evidence.push({ file: path.relative(output, file), width: bitmap.width, height: bitmap.height, sha256: await storageDigest(file) });
  }
  run.images = evidence;
  console.log('通过真实显示验收：' + phase);
  return { directory, pid: processInfo.pid };
}

try {
  await isolateRenpySaves(scratch);
  await fs.mkdir(source);
  await fs.mkdir(savedir);
  const { project, gameSource } = fixture();
  const original = structuredClone(project), sourceHashes = await storageTreeHashes(path.join(root, 'src'));
  report.sourceFingerprint = sourceHashes;
  await fs.writeFile(path.join(source, 'project.vns.json'), JSON.stringify(project, null, 2));
  const sourceHash = await storageDigest(path.join(source, 'project.vns.json'));
  await fs.writeFile(path.join(output, 'fixture.vns.json'), JSON.stringify(project, null, 2));
  const built = await buildProject({ project, projectDir: source, sdkRoot: sdk, outputDir: game, development: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
  assert.ok(built.ok, built.log + JSON.stringify(built.diagnostics));
  assert.deepEqual(project, original);
  await fs.copyFile(path.join(game, 'build-manifest.json'), path.join(output, 'build-manifest.json'));
  const first = await play('first', directory => firstRun(directory, gameSource), ['01-initial-formats.png', '02-independent-inputs.png', '03-saved-checkpoint.png', '04-rolled-back.png', '05-loaded-same-process.png']);
  const checkpoint = JSON.parse(await fs.readFile(path.join(first.directory, 'traces/checkpoint.json'), 'utf8')).values as { values: unknown[]; rendered: string[]; filename: string; savedir: string };
  assert.deepEqual(checkpoint.values, checkpointValues);
  assert.deepEqual(checkpoint.rendered, checkpointText);
  assert.equal(path.resolve(checkpoint.savedir), savedir);
  assert.equal(path.basename(checkpoint.filename), checkpoint.filename);
  assert.match(checkpoint.filename, /^1-display-checkpoint.*\.save$/);
  const saveFile = containedStoragePath(savedir, path.join(savedir, checkpoint.filename)), saveHash = await storageDigest(saveFile);
  const restarted = await play('restarted', directory => restartedRun(directory, gameSource), ['06-restarted-load.png', '07-reloaded-current-preferences.png']);
  assert.notEqual(first.pid, restarted.pid, '重启验收必须来自第二个实际游戏进程。');
  assert.equal(await storageDigest(saveFile), saveHash, '读档和玩家设置变化不得改写被读取的存档文件。');
  assert.equal(await storageDigest(path.join(source, 'project.vns.json')), sourceHash);
  assert.deepEqual(await storageTreeHashes(path.join(root, 'src')), sourceHashes, '运行时验收期间源码发生变化，需要在最终构建后重验。');
  report.savedFile = { file: saveFile, sha256: saveHash };
  report.fixtureSha256 = sourceHash;
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error);
  console.error(report.error); process.exitCode = 1;
} finally {
  if (previousSaves === undefined) delete process.env.RENPY_PATH_TO_SAVES; else process.env.RENPY_PATH_TO_SAVES = previousSaves;
  let preserved = true;
  try {
    await preserveRenpyScreenshots(game, path.join(output, 'screenshots-final'));
    await preserveDiagnostics(path.join(output, 'diagnostics-final'));
  } catch (error) { preserved = false; report.evidenceError = String(error); report.status = 'failed'; process.exitCode = 1; }
  const cleanup: { removed: string[]; errors: string[] } = { removed: [], errors: [] };
  try {
    assert.ok(preserved, '原生证据未保全，保留本轮临时目录。');
    await ordinaryDirectory(root); await ordinaryDirectory(parent); await ordinaryDirectory(output); await ordinaryDirectory(scratch);
    assert.equal(path.dirname(output).toLowerCase(), parent.toLowerCase());
    assert.match(path.basename(output), /^run-[^\/]+$/);
    assert.equal(containedStoragePath(output, scratch), path.join(output, 'scratch'));
    const visit = async (directory: string): Promise<void> => {
      for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
        const child = containedStoragePath(scratch, path.join(directory, entry.name));
        assert.ok(!entry.isSymbolicLink(), child);
        if (entry.isDirectory()) { await ordinaryDirectory(child); await visit(child); } else assert.ok(entry.isFile(), child);
      }
    };
    await visit(scratch); await ordinaryDirectory(scratch);
    await fs.rm(scratch, { recursive: true, force: false, maxRetries: 0 }); cleanup.removed.push(scratch);
  } catch (error) { cleanup.errors.push(String(error)); report.status = 'failed'; process.exitCode = 1; }
  report.cleanup = cleanup;
  await fs.writeFile(path.join(output, 'cleanup.json'), JSON.stringify(cleanup, null, 2));
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(output);
}
