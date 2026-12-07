import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { runtimePosition } from '../src/runtime/diagnostics';
import { pythonLiteral as py } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, flowRuntimeOutput, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { persistentStoryText, persistentUiFixture } from './lib/persistent-ui-fixture';
import { isolateRenpySaves } from './lib/renpy-saves';
import { nativeHeader, nativeSuite, nativeWidget } from './lib/ui-preset-native-cases';

const evidence = path.resolve('artifacts/workbench-unification-2026-12-04');
const selectedRoot = path.resolve(process.env.VNS_ARTIFACT_ROOT ?? path.join(evidence, 'runtime'));
const relative = path.relative(evidence, selectedRoot);
if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative) || process.env.VNS_INSTALLED_EXE) throw new Error('常驻对象验收仅支持本轮隔离证据目录和开发构建。');
process.env.VNS_ARTIFACT_ROOT = selectedRoot;

function nativeCases(output: string, fixture: ReturnType<typeof persistentUiFixture>) {
  const page = py(fixture.page.id), visual = py(fixture.visual.id), control = py(fixture.interaction.id), button = py(fixture.button.id), disabled = py(fixture.disabled.id);
  const [first, second, third] = persistentStoryText.map(py);
  const title = 'pause until screen "main_menu"';
  const menuReady = 'pause until eval vn_game_ui_started and renpy.get_screen("vn_game_ui") is not None';
  const clickPaint = `click pos (qa_widget_position("vn_component_" + ${button}))`;
  const begin = ['click id "vn_main_start" pos (.5, .5)', `pause until ${first}`];
  const dialoguePosition = '(470, 420)';
  const advanceTo = (line: string, key?: 'K_SPACE' | 'K_RETURN') => [
    key ? `keysym "${key}" pos ${dialoguePosition}` : `click pos ${dialoguePosition}`, `pause until ${line}`,
  ];
  const header = nativeHeader(output, `
init python:
    def qa_state():
        return vn_component_instances[("page", ${page}, 0, ${control}, "counter_mount")]["state"]
    def qa_disabled_state():
        return vn_component_instances.get(("page", ${page}, 0, ${py(fixture.inactive.id)}, "disabled_mount"), {}).get("state", {})
    def qa_old_state(linked=True):
        host = "click_host" if linked else "unlinked_host"
        mount = "legacy_linked" if linked else "legacy_unlinked"
        return vn_component_instances[("game", "@game_runtime", 1, host, mount)]["state"]
    def qa_record_identity(name):
        qa_trace(name, expected=list(vn_game_ui_key), records=[list(key) for key in vn_ui_interface_records],
            instances=[list(key) for key in vn_component_instances], open=list(vn_ui_open_pages), exits=vn_parameter_get("runtime_exits"))
    def qa_record_exit():
        if renpy.session.get("qa_persistent_verified"):
            qa_trace("after-real-quit", exits=vn_parameter_get("runtime_exits"), active=vn_game_host_running, visualStarted=vn_game_ui_started, remaining=sum(key[0:3] == vn_game_ui_key for key in vn_component_instances))
init 1700 python:
    config.quit_callbacks.append(qa_record_exit)
`);
  return nativeSuite([
    ['persistent_rendering_modal_and_pointer', [title, menuReady,
      'assert eval tuple(qa_engine.version_tuple[:3]) == (8, 5, 3)',
      '$ qa_record_identity("01-title-ownership")',
      `assert eval vn_game_ui_key == ("page", ${page}, 0) and vn_game_ui_key in vn_ui_interface_records and ${page} not in vn_ui_open_pages`,
      `pause until eval vn_ui_get(${py(fixture.image.id)}, "imageStatus") == "loaded"`,
      `assert eval "常驻状态" in vns_test_rendered_texts("vn_game_ui") and not vn_ui_component_visual(${disabled})`,
      'assert eval qa_state()["starts"] == 1 and qa_old_state()["starts"] == qa_old_state(False)["starts"] == 1 and qa_disabled_state().get("ticks", 0) == 0',
      'screenshot "01-persistent-title.png"', ...begin,
      '$ qa_record_identity("02-story-ownership")',
      'assert eval vn_game_ui_key in vn_ui_interface_records and qa_state()["starts"] == 1 and vn_parameter_get("runtime_exits") == 0',
      'run Function(vn_ui_open_page, "ordinary_overlay", False, _update_screens=False)',
      `pause until eval "ordinary_overlay" in vn_ui_open_pages and vn_ui_page_sessions["ordinary_overlay"].get("didShow")`,
      nativeWidget(fixture.underButton.id), 'assert eval vn_parameter_get("overlay_taps") == 1 and qa_state()["clicks"] == 0',
      clickPaint, 'pause until eval qa_state()["clicks"] == 1 and vn_parameter_get("paint_taps") == 1',
      'screenshot "02-transparent-overlay.png"', nativeWidget(fixture.openButton.id),
      'pause until eval "ordinary_modal" in vn_ui_open_pages', `assert eval not vn_ui_component_available(${button})`,
      'click pos (180, 89)', 'assert eval qa_state()["clicks"] == 1', 'keysym "K_ESCAPE"', 'pause until eval "ordinary_modal" not in vn_ui_open_pages',
      'run Confirm("常驻输入阻挡验收", NullAction(), NullAction())', 'pause until screen "confirm"', 'click pos (180, 89)',
      `assert eval qa_state()["clicks"] == 1 and not vn_ui_component_available(${button})`, 'screenshot "03-system-confirm.png"',
      'keysym "K_ESCAPE"', 'pause until eval renpy.get_screen("confirm") is None',
      '$ qa_before_hidden = qa_state()["ticks"]', '$ qa_old_hidden = dict(qa_old_state())', `run Function(vn_ui_set, ${control}, "visible", False)`,
      `run Function(vn_ui_set, ${visual}, "visible", False)`, 'pause until eval qa_state()["ticks"] > qa_before_hidden and qa_old_state()["ticks"] > qa_old_hidden["ticks"] and qa_old_state()["messages"] > qa_old_hidden["messages"]',
      `assert eval not vn_ui_component_visual(${visual}) and not vn_ui_component_available(${button}) and qa_state()["clicks"] == 1`,
      'screenshot "04-hidden-running.png"', `run Function(vn_ui_set, ${visual}, "visible", True)`, `run Function(vn_ui_set, ${control}, "visible", True)`,
      `run Function(vn_ui_set, ${control}, "active", False)`, '$ qa_before_inactive = qa_state()["ticks"]', '$ qa_old_inactive = dict(qa_old_state())', '$ qa_unlinked_inactive = dict(qa_old_state(False))',
      'assert eval vn_game_active_binding(("musicVolume", None)) is None and vn_parameter_get("linked_music") == .58',
      'run Function(vn_preference_set, "musicVolume", .29)', 'assert eval vn_parameter_get("linked_music") == .58 and abs(vn_preference_native_get("musicVolume") - .29) < .0001',
      'run Function(vn_parameter_set, "linked_music", .67)', 'assert eval vn_parameter_get("linked_music") == .67 and abs(vn_preference_native_get("musicVolume") - .29) < .0001',
      'pause until eval qa_old_state(False)["ticks"] >= qa_unlinked_inactive["ticks"] + 2',
      `assert eval not vn_ui_component_visual(${control}) and qa_state()["ticks"] == qa_before_inactive`,
      'assert eval qa_old_state() == qa_old_inactive and qa_old_state(False)["messages"] > qa_unlinked_inactive["messages"]',
      `run Function(vn_ui_set, ${control}, "active", True)`, 'pause until eval qa_state()["ticks"] > qa_before_inactive and qa_old_state()["ticks"] > qa_old_inactive["ticks"] and qa_old_state()["messages"] > qa_old_inactive["messages"]',
      `assert eval qa_state()["starts"] == qa_old_state()["starts"] == 1 and vn_ui_component_available(${button}) and abs(vn_preference_native_get("musicVolume") - .67) < .0001`,
      '$ qa_trace("visibility-and-input", state=qa_state(), disabled=qa_disabled_state(), linkedBefore=qa_old_inactive, linkedAfter=qa_old_state(), unlinked=qa_old_state(False), mixer=vn_preference_native_get("musicVolume"), layerKey=list(vn_game_ui_key))',
    ]],
    ['persistent_state_restores_load_rollback_and_title', [title, menuReady, ...begin,
      '$ qa_open_count = qa_state()["clicks"]', clickPaint, '$ qa_saved_count = qa_state()["clicks"]',
      ...advanceTo(second, 'K_SPACE'), 'assert eval qa_state()["clicks"] == qa_saved_count == qa_open_count + 1',
      'run FileSave("persistent-objects", confirm=False, slot=True)', 'assert eval renpy.can_load("persistent-objects")',
      ...advanceTo(third, 'K_RETURN'), 'assert eval qa_state()["clicks"] == qa_saved_count',
      clickPaint, 'assert eval qa_state()["clicks"] == qa_saved_count + 1', 'screenshot "05-next-chapter.png"',
      `run Rollback() until ${second}`, 'assert eval qa_state()["clicks"] == qa_saved_count and qa_state()["starts"] == 1',
      ...advanceTo(third), clickPaint, 'run FileLoad("persistent-objects", confirm=False, slot=True)', `pause until ${second}`,
      'assert eval qa_state()["clicks"] == qa_saved_count and qa_state()["starts"] == 1 and vn_game_ui_started', 'screenshot "06-loaded.png"',
      '$ renpy.session["qa_persistent_return_count"] = qa_state()["clicks"]', 'run MainMenu(confirm=False)', title, menuReady,
      '$ qa_record_identity("03-restored-title-ownership")',
      'assert eval vn_game_ui_key in vn_ui_interface_records and qa_state()["clicks"] == renpy.session["qa_persistent_return_count"] and qa_state()["starts"] == 1 and vn_parameter_get("runtime_exits") == 0',
      '$ qa_trace("return-to-title", state=qa_state(), realParameter=vn_parameter_get("paint_taps"))', 'screenshot "07-back-title.png"',
      '$ renpy.session["qa_persistent_verified"] = True',
    ]],
  ], header);
}

async function verify() {
  const output = flowRuntimeOutput('persistent-ui'), source = path.join(output, 'source'), game = path.join(output, 'game');
  const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? 'E:/Tools/renpy-8.5.3-sdk'), previousSaves = process.env.RENPY_PATH_TO_SAVES;
  const report: Record<string, unknown> = { status: 'running', sdk, output };
  let failure: unknown;
  try {
    await isolateRenpySaves(output);
    const fixture = persistentUiFixture(), native = nativeCases(output, fixture);
    await fs.mkdir(path.join(source, 'assets'), { recursive: true });
    await fs.writeFile(path.join(source, fixture.project.assets[0].path), fixture.png);
    await fs.writeFile(path.join(output, 'testcases.rpy'), native.source);
    const built = await buildProject({ project: fixture.project, projectDir: source, outputDir: game, sdkRoot: sdk, development: true, freshGame: true });
    await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
    assert.ok(built.ok, built.log + JSON.stringify(built.diagnostics));
    await fs.writeFile(path.join(game, 'game/zz_verify_persistent_ui.rpy'), native.source);
    const result = await runRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], { savedir: path.join(output, 'saves'), timeoutMs: 160000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' } });
    await fs.writeFile(path.join(output, 'native.log'), result.log);
    recordFlowNativeResult(report, native.source, result, native.count);
    const samples = result.log.split(/\r?\n/).flatMap(line => runtimePosition(line) ?? []);
    assert.ok(samples.some(sample => sample.variables?.paint_taps === 1), '试玩位置采样必须包含真正可保存的普通参数');
    report.persistentParameterSamples = [...new Set(samples.flatMap(sample => sample.variables?.paint_taps ?? []))];
    const quit = JSON.parse(await fs.readFile(path.join(output, 'traces/after-real-quit.json'), 'utf8'));
    assert.deepEqual(quit.values, { exits: 1, active: false, visualStarted: false, remaining: 0 });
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
