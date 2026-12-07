import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { addUiObjectPageMedia, insertUiObject } from '../src/core/ui-objects';
import { PROJECT_FILENAME, loadProject, saveProject } from '../src/desktop/project-store';
import { pythonLiteral as py } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { configureDialogueIndicatorParameter, dialogueIndicatorAssertionHelpers, dialogueIndicatorParameterCase, indicatorDialogueLine } from './lib/dialogue-indicator-parameter-acceptance';
import { finishFlowNativeVerification, flowRuntimeOutput, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { gameRuntimeComponentsFixture, gameRuntimeLines } from './lib/game-runtime-components-fixture';
import { measureSdkWindow } from './lib/game-runtime-window-control';
import { isolateRenpySaves } from './lib/renpy-saves';
import { nativeHeader, nativeSuite } from './lib/ui-preset-native-cases';

const evidence = path.resolve(process.env.VNS_EVIDENCE_ROOT ?? 'artifacts/game-runtime-components-2026-12-03');
const selectedRoot = path.resolve(process.env.VNS_ARTIFACT_ROOT ?? path.join(evidence, 'runtime'));
const relative = path.relative(evidence, selectedRoot);
if (relative.startsWith('..') || path.isAbsolute(relative) || process.env.VNS_INSTALLED_EXE) throw new Error('游戏运行验收只允许本轮独立证据目录与开发构建。');
process.env.VNS_ARTIFACT_ROOT = selectedRoot;

function fixture() {
  const project = gameRuntimeComponentsFixture();
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const [first, second, third] = passage.lines, end = passage.next;
  passage.lines = [{ ...first, text: indicatorDialogueLine }];
  passage.next = 'set_second_sound';
  project.nodes.push(
    { id: 'set_second_sound', sceneId: passage.sceneId, name: '第二句前音量', x: 0, y: 240, kind: 'set', operation: 'set', variableId: 'story_sound', value: .32, next: 'second_passage' },
    { ...passage, id: 'second_passage', name: '第二句', x: 240, y: 240, lines: [second], next: 'set_third_sound' },
    { id: 'set_third_sound', sceneId: passage.sceneId, name: '第三句前音量', x: 0, y: 470, kind: 'set', operation: 'set', variableId: 'story_sound', value: .81, next: 'third_passage' },
    { ...passage, id: 'third_passage', name: '第三句', x: 240, y: 470, lines: [third], next: end },
  );
  project.ui.pages = { say: { layout: 'custom', showQuickMenu: false } };
  const words = insertUiObject(project, 'ui:say', 'text', { name: '正文', x: .1, y: .65, width: .8, height: .25 });
  const text = project.ui.components.find(component => component.objectId === words.id)!;
  const owner = insertUiObject(project, 'ui:say', undefined, { name: '对白行为' });
  owner.controller = { version: 1, routes: [{ kind: 'text', binding: 'dialogue', targetId: text.id }] };
  const cue = addUiObjectPageMedia(project, 'ui:say', owner.id, 'indicator');
  project.ui.components.push({ id: 'qa_game_sound_choice', page: 'preferences', kind: 'preferenceChoice', text: '音效选项', parameterId: 'story_sound', selector: { optionsSource: 'component', options: [{ label: '原音量', value: .45 }, { label: '较轻音量', value: .21 }] }, x: .62, y: .12, width: .28, height: .065 });
  return { project, assets: configureDialogueIndicatorParameter(project, cue, text) };
}

function nativeCases(output: string, expectedWindowSize: [number, number]) {
  const header = nativeHeader(output, `${dialogueIndicatorAssertionHelpers}
init -750 python:
    if not persistent.qa_game_seeded:
        persistent._preference_default = dict(persistent._preference_default or {}, volume={'music': .9})
        _preferences.set_volume('music', .23 ** 2 if config.quadratic_volumes else 10 ** ((.23 - 1.) * config.volume_db_range / 20.))
        persistent.__dict__.pop('vn_var_kept_music', None)
        persistent.vn_game_inherited_parameters = set()
        persistent.qa_game_seeded = True

init python:
    def qa_state(mount, name):
        return vn_component_instances[('game', '@game_runtime', 1, 'system_session', mount)]['state'][name]
    def qa_level(key, expected, character=None):
        mixer = vn_preference_mixers.get(key)
        actual = MixerValue(mixer).get_mixer() / (1. if config.quadratic_volumes else config.volume_db_range) if mixer else GetCharacterVolume(vn_voice_tags[character])
        return abs(actual - expected) < .000001
    def qa_rejected(function, *args):
        try: function(*args)
        except Exception: return True
        return False
    qa_resize_requests = []
    qa_sdk_size = tuple(${py(expectedWindowSize)})
    qa_original_resize = renpy.set_physical_size
    def qa_resize(size):
        qa_resize_requests.append(tuple(size))
        return qa_original_resize(size)
    renpy.set_physical_size = qa_resize
    def qa_quit_record():
        if renpy.session.get('qa_game_verified'):
            qa_trace('after-real-quit', launches=vn_parameter_get('launch_count'), exits=vn_parameter_get('exit_count'), active=vn_game_host_running, remaining=sum(key[0] == 'game' for key in vn_component_instances))
init 1700 python:
    def qa_lifecycle_wrap(callback, name):
        def observe():
            records = renpy.session.setdefault('qa_lifecycle', [])
            records.append(dict(event=name + ':before', running=vn_game_host_running, mounts=sum(key[0] == 'game' for key in vn_component_instances), retained=len(renpy.session.get('_vn_game_component_restart', {})), launches=vn_parameter_get('launch_count')))
            try: return callback()
            finally:
                records.append(dict(event=name + ':after', running=vn_game_host_running, mounts=sum(key[0] == 'game' for key in vn_component_instances), retained=len(renpy.session.get('_vn_game_component_restart', {})), launches=vn_parameter_get('launch_count')))
                qa_trace('lifecycle', events=list(records))
        return observe
    for qa_callbacks, qa_callback, qa_name in ((config.start_callbacks, vn_game_host_start, 'start'), (config.after_load_callbacks, vn_game_host_loaded, 'load'), (config.at_exit_callbacks, vn_game_host_restarting, 'restart'), (config.quit_callbacks, vn_game_host_quit, 'quit')):
        qa_callbacks[qa_callbacks.index(qa_callback)] = qa_lifecycle_wrap(qa_callback, qa_name)
    config.quit_callbacks.append(qa_quit_record)
`);
  const title = 'pause until screen "main_menu"';
  const enter = ['click id "vn_main_start" pos (.5, .5)', `pause until ${py(indicatorDialogueLine)}`];
  const second = py(gameRuntimeLines[1]), third = py(gameRuntimeLines[2]);
  const suite = nativeSuite([
    ['a_bootstrap_settings_and_session', [title,
      'assert eval tuple(qa_engine.version_tuple[:3]) == (8, 5, 3)',
      'assert eval vn_game_host_running and qa_state("counter", "starts") == 1 and qa_state("listener", "received") and vn_parameter_get("launch_count") == 1',
      'assert eval abs(vn_parameter_get("kept_music") - .23) < .000001 and qa_level("musicVolume", .23)',
      'assert eval qa_level("soundVolume", .45) and qa_level("voiceVolume", .28) and qa_level("characterVolume", .73, "guest")',
      'assert eval qa_rejected(vn_parameter_set_many, {"kept_music": .12, "story_sound": 2}) and qa_level("musicVolume", .23) and qa_level("soundVolume", .45)',
      'assert eval qa_rejected(vn_preference_set, "voiceVolume", .85) and not VnSetPreference("voiceVolume", .85).get_sensitive()',
      'click id "vn_main_preferences" pos (.5, .5)', 'pause until screen "preferences"',
      'click id "vn_component_qa_game_sound_choice_choice" pos (.5, .5)', 'pause until screen "vn_preference_popup"', 'screenshot "00-component-options.png"',
      'click id "vn_preference_option_1" pos (.5, .5)', 'assert eval vn_parameter_get("story_sound") == .21 and qa_level("soundVolume", .21)',
      '$ qa_ticks_before = qa_state("counter", "ticks")', 'pause until eval qa_state("counter", "ticks") > qa_ticks_before',
      'run Function(vn_preference_set, "musicVolume", .37)', 'run Function(vn_parameter_set_many, {"story_sound": .52, "guest_level": .41})',
      'assert eval vn_preference_get("musicVolume") == vn_parameter_get("kept_music") == .37 and qa_level("musicVolume", .37)',
      'assert eval qa_level("soundVolume", .52) and qa_level("characterVolume", .41, "guest")',
      'run Function(vn_reset_preferences)', 'assert eval qa_level("musicVolume", .66) and qa_level("soundVolume", .52) and qa_level("characterVolume", .41, "guest") and qa_level("voiceVolume", .28)',
      'screenshot "01-settings.png"', 'keysym "K_ESCAPE"', title,
      'assert eval vn_parameter_get("launch_count") == 1 and qa_state("counter", "starts") == 1 and vn_parameter_get("exit_count") == 0',
      '$ qa_trace("boot-and-settings", starts=qa_state("counter", "starts"), ticks=qa_state("counter", "ticks"), message=qa_state("listener", "received"), inherited=vn_game_prior_settings.get(("musicVolume", None)))',
    ]],
    ['b_restore_rollback_and_new_game', [title, ...enter, 'assert eval qa_level("soundVolume", .45)',
      `advance until ${second}`, 'assert eval vn_parameter_get("story_sound") == .32 and qa_level("soundVolume", .32)',
      'run FileSave("game-runtime-mid", confirm=False, slot=True)', 'assert eval renpy.can_load("game-runtime-mid")',
      `advance until ${third}`, 'assert eval qa_level("soundVolume", .81)', 'run Function(vn_parameter_set, "kept_music", .59)',
      `run Rollback() until ${second}`, 'assert eval vn_parameter_get("story_sound") == .32 and qa_level("soundVolume", .32) and qa_level("musicVolume", .59)',
      `advance until ${third}`, 'run Function(vn_parameter_set, "kept_music", .47)', 'run FileLoad("game-runtime-mid", confirm=False, slot=True)', `pause until ${second}`,
      'assert eval vn_parameter_get("story_sound") == .32 and qa_level("soundVolume", .32) and vn_parameter_get("kept_music") == .47 and qa_level("musicVolume", .47)',
      'assert eval qa_state("listener", "received") and vn_parameter_get("launch_count") == 1', 'screenshot "02-after-load.png"',
      'run MainMenu(confirm=False)', title, ...enter,
      'assert eval vn_parameter_get("launch_count") == 1 and vn_parameter_get("exit_count") == 0 and qa_level("soundVolume", .45) and qa_level("musicVolume", .47)',
      '$ qa_trace("restored-and-new-game", sound=vn_parameter_get("story_sound"), music=vn_parameter_get("kept_music"), launches=vn_parameter_get("launch_count"))',
    ]],
    ['c_external_window_changes', [title, 'run Function(renpy.toggle_fullscreen)',
      'pause until eval _preferences.fullscreen and renpy.display.interface.fullscreen and vn_parameter_get("window_full") is True', 'assert eval vn_preference_get("fullscreen") is True',
      'run Function(renpy.toggle_fullscreen)', 'pause until eval not _preferences.fullscreen and not renpy.display.interface.fullscreen and vn_parameter_get("window_full") is False',
      '$ qa_resize_before = len(qa_resize_requests)', 'run Function(renpy.set_physical_size, (864, 486))', 'pause 0.5',
      'assert eval tuple(renpy.get_physical_size()) == qa_sdk_size and vn_parameter_get("window_size") == "%dx%d" % qa_sdk_size and len(qa_resize_requests) == qa_resize_before + 1',
      'pause 0.5', 'assert eval tuple(renpy.get_physical_size()) == qa_sdk_size and vn_preference_get("windowSize") == "%dx%d" % qa_sdk_size and len(qa_resize_requests) == qa_resize_before + 1',
      'assert eval vn_parameter_get("launch_count") == 1 and qa_state("counter", "starts") == 1',
      '$ qa_trace("external-window", fullscreen=_preferences.fullscreen, sdkBaseline=list(qa_sdk_size), actual=list(renpy.get_physical_size()), requestedPreference=list(_preferences.physical_size), parameter=vn_parameter_get("window_size"), resizeCalls=qa_resize_requests[qa_resize_before:])',
      'screenshot "03-externally-resized.png"', '$ renpy.session["qa_game_verified"] = True',
    ]],
  ], header);
  return { count: suite.count + 1, source: suite.source + '\n' + dialogueIndicatorParameterCase };
}

async function verify() {
  const output = flowRuntimeOutput('game-runtime'), source = path.join(output, 'source'), game = path.join(output, 'game');
  const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? 'E:/Tools/renpy-8.5.3-sdk'), previousSaves = process.env.RENPY_PATH_TO_SAVES;
  const report: Record<string, unknown> = { status: 'running', sdk, output };
  let failure: unknown;
  try {
    await isolateRenpySaves(output);
    const { project, assets } = fixture();
    await fs.mkdir(path.join(source, 'assets'), { recursive: true });
    for (const asset of assets) await fs.writeFile(path.join(source, asset.path), asset.bytes);
    const file = path.join(source, PROJECT_FILENAME);
    await saveProject(file, project, source, undefined, null);
    const saved = await loadProject(file);
    const sdkWindowControl = await measureSdkWindow(sdk, output, source);
    report.sdkWindowControl = sdkWindowControl;
    const native = nativeCases(output, sdkWindowControl.state.actual);
    for (const [id, prior] of [['qa_cue_a', 'assets/indicator-a.png'], ['qa_cue_b', 'assets/indicator-b.png']]) native.source = native.source.replaceAll(prior, saved.project.assets.find(asset => asset.id === id)!.path.replaceAll('\\', '/'));
    await fs.writeFile(path.join(output, 'testcases.rpy'), native.source);
    const built = await buildProject({ project: saved.project, projectDir: source, outputDir: game, sdkRoot: sdk, development: true, freshGame: true });
    await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
    assert.ok(built.ok, built.log + JSON.stringify(built.diagnostics));
    await fs.writeFile(path.join(game, 'game/zz_check_game_runtime.rpy'), native.source);
    const result = await runRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], { savedir: path.join(output, 'saves'), timeoutMs: 215000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' } });
    await fs.writeFile(path.join(output, 'native.log'), result.log);
    recordFlowNativeResult(report, native.source, result, native.count);
    const window = JSON.parse(await fs.readFile(path.join(output, 'traces/external-window.json'), 'utf8'));
    assert.deepEqual(window.values.actual, sdkWindowControl.state.actual);
    assert.equal(window.values.resizeCalls.length, 1);
    report.externalWindow = window.values;
    const quit = JSON.parse(await fs.readFile(path.join(output, 'traces/after-real-quit.json'), 'utf8'));
    assert.deepEqual(quit.values, { launches: 1, exits: 1, active: false, remaining: 0 });
    report.quit = quit.values;
    report.status = 'passed';
  } catch (error) {
    failure = error;
    report.status = 'failed';
    report.error = error instanceof Error ? error.stack : String(error);
  } finally {
    const cleanup = await finishFlowNativeVerification(output, game, report, previousSaves);
    failure ??= cleanup;
  }
  if (failure) throw failure;
}

await verify();
