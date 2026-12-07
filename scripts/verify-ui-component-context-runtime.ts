import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { projectSchema } from '../src/core/model';
import { uiPageComponents } from '../src/core/ui-logic';
import { previewUiLogic } from '../src/core/ui-logic-preview';
import { buildProject, runRenpy } from '../src/runtime/service';
import { contextDialogueAdvanceId, contextFixtureIds as ids, uiComponentContextFixture, writeUiComponentContextAssets } from './lib/ui-component-context-fixture';
import { finishFlowNativeVerification, flowRuntimeOutput, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';

assert.ok(!process.env.VNS_INSTALLED_EXE);
process.env.VNS_ARTIFACT_ROOT = path.resolve(process.env.VNS_ARTIFACT_ROOT ?? 'artifacts/ui-component-context-2026-12-06/runtime');
const output = flowRuntimeOutput('component-context'), game = path.join(output, 'game'), source = path.join(output, 'source');
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? 'E:/Tools/renpy-8.5.3-sdk'), previousSaves = process.env.RENPY_PATH_TO_SAVES;
const report: Record<string, unknown> = { status: 'running', sdk, output };
let failure: unknown;
try {
  const project = projectSchema.parse(uiComponentContextFixture('通用上下文原生验收', true));
  const advance = contextDialogueAdvanceId(project);
  const testcases = `
init -999 python:
    import renpy as qa_engine
    qa_engine.safe_mode_checked = True
${flowRuntimeTraceSource(output)}
init python:
    def qa_context_click(screen, identity):
        widget = renpy.get_widget(screen, identity)
        if widget is None or renpy.test.testfocus.focus_from_displayable(widget) is None:
            raise AssertionError("控件不可点击：" + identity)
        renpy.test.testmouse.click_mouse(1, *renpy.test.testfocus.find_position(widget, (.5, .5)))

    def qa_context_owner(page, host):
        screen = renpy.get_screen(host)
        if screen is None: return None
        token = screen.scope.get("_vn_native_page_tokens", {}).get(page)
        owner = vn_ui_native_page_sessions.get(token)
        return owner if owner and owner.get("didShow") and vn_ui_native_page_alive(owner) else None

    def qa_context_empty():
        names = ("speaker", "words", "choices", "slots", "keyboard", "chapter")
        hidden = [name for name in names if renpy.get_displayable("vn_blueprint_pages", "vn_component_context_mixed_" + name) is None]
        advance = renpy.get_displayable("vn_blueprint_pages", "vn_component_context_mixed_advance")
        confirm = renpy.get_displayable("vn_blueprint_pages", "vn_component_context_mixed_yes")
        if len(hidden) != len(names) or advance is None or confirm is None: return False
        disabled = not renpy.is_sensitive(advance.action) and not renpy.is_sensitive(confirm.action)
        if not disabled: return False
        qa_trace("ordinary-empty", hidden=hidden, advance=False, confirm=False, role=vn_ui_page_sessions["${ids.mixed}"].get("systemRole"))
        return True

label qa_context_input:
    $ qa_context_input_value = renpy.input("原生输入仍可使用", default="a", length=4)
    "原生输入返回。"
    return

label qa_context_chapter:
    call screen vn_chapter_title("原生章节提示", subtitle="布局自由组合，宿主请求仍保持身份", duration=3, effect="none")
    "原生章节已返回。"
    return

testsuite global:
    before testcase:
        $ _test.timeout = 24
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
        $ preferences.fullscreen = False
    after testcase:
        if eval not main_menu:
            run MainMenu(confirm=False)
        pause until screen "main_menu"
    teardown:
        exit

testcase ordinary_page_has_no_borrowed_request:
    pause until screen "main_menu"
    run Function(vn_ui_open_page, "${ids.mixed}")
    pause until eval "${ids.mixed}" in vn_ui_open_pages
    pause until eval qa_context_empty()
    assert eval all(renpy.get_screen(name) is None for name in ("say", "choice", "save", "load", "input", "confirm")) and not vn_story_jobs
    click id "vn_component_context_mixed_settings_control" pos (.42,.5)
    assert eval .32 < vn_preference_get("musicVolume") < .52
    assert eval renpy.get_displayable("vn_blueprint_pages", "vn_component_context_mixed_history_viewport") is not None
    screenshot "01-ordinary-empty-context.png"
    click id "vn_component_context_mixed_close" pos (.5,.5)
    pause until eval "${ids.mixed}" not in vn_ui_open_pages
    run Function(vn_unlock, "context_picture")
    run Function(renpy.mark_audio_seen, "assets/context-tone.wav")
    run Function(vn_ui_open_page, "${ids.collections}")
    pause until eval "${ids.collections}" in vn_ui_open_pages
    click id "vn_gallery_context_picture" pos (.5,.5)
    pause until screen "vn_gallery_image"
    assert eval renpy.get_displayable("vn_gallery_image", "vn_gallery_full_image") is not None
    click id "vn_gallery_close" pos (.5,.5)
    pause until eval renpy.get_screen("vn_gallery_image") is None
    click id "vn_component_context_music_list_assets/context-tone.wav" pos (.5,.5)
    pause until eval renpy.music.get_playing(channel="vn_musicroom") == "assets/context-tone.wav"
    assert eval vn_ui_page_sessions["${ids.collections}"].get("systemRole") is None and all(renpy.get_screen(name) is None for name in ("gallery", "music_room"))
    screenshot "01b-global-collections.png"
    click id "vn_component_context_collections_close" pos (.5,.5)
    pause until eval "${ids.collections}" not in vn_ui_open_pages

testcase unassigned_dialogue_prefab_receives_explicit_story:
    pause until screen "main_menu"
    click id "vn_main_start" pos (.5,.5)
    pause until "上下文验收起点。"
    run Function(vn_ui_open_page, "${ids.hub}")
    pause until eval "${ids.hub}" in vn_ui_open_pages
    $ qa_hub_token = vn_ui_page_token("${ids.hub}")
    run Function(qa_context_click, "vn_blueprint_pages", "vn_component_context_recall", _update_screens=False)
    pause until "无系统用途的页面正在显示真实对白。"
    assert eval vn_story_dialogue_page == "${ids.dialogue}" and qa_context_owner("${ids.dialogue}", "say") is not None and vn_system_page_targets.get("say") is None
    assert eval renpy.test.testfocus.focus_from_displayable(renpy.get_displayable("say", "vn_component_${advance}")) is not None
    screenshot "02-explicit-dialogue.png"
    click id "vn_component_${advance}" pos (.5,.5)
    pause until "第二句仍属于同一次剧情调用。"
    click id "vn_component_${advance}" pos (.5,.5)
    pause until screen "choice"
    assert eval qa_context_owner("${ids.choice}", "choice") is not None
    screenshot "03-real-choice.png"
    click id "vn_component_context_choice_list_choice_0" pos (.5,.5)
    pause until eval vn_var_context_returned == 1
    assert eval vn_var_context_visited == 1 and vn_ui_page_token("${ids.hub}") == qa_hub_token and vn_story_dialogue_page is None
    run Function(qa_trace, "explicit-story-return", returned=vn_var_context_returned, visited=vn_var_context_visited, owner=qa_hub_token)
    screenshot "04-returned-owner.png"

testcase call_save_load_and_rollback_keep_the_request:
    pause until screen "main_menu"
    click id "vn_main_start" pos (.5,.5)
    pause until "上下文验收起点。"
    run Function(vn_ui_open_page, "${ids.hub}")
    pause until eval "${ids.hub}" in vn_ui_open_pages
    $ qa_hub_token = vn_ui_page_token("${ids.hub}")
    run Function(qa_context_click, "vn_blueprint_pages", "vn_component_context_recall", _update_screens=False)
    pause until "无系统用途的页面正在显示真实对白。"
    advance until "第二句仍属于同一次剧情调用。"
    run Rollback() until "无系统用途的页面正在显示真实对白。"
    advance until "第二句仍属于同一次剧情调用。"
    run FileSave("context-call", confirm=False, slot=True)
    assert eval renpy.can_load("context-call") and qa_context_owner("${ids.dialogue}", "say") is not None
    advance until screen "choice"
    click id "vn_component_context_choice_list_choice_0" pos (.5,.5)
    pause until eval vn_var_context_returned == 1
    run FileLoad("context-call", confirm=False, slot=True)
    pause until "第二句仍属于同一次剧情调用。"
    assert eval vn_var_context_returned == 0 and vn_var_context_visited == 0 and vn_story_dialogue_page == "${ids.dialogue}"
    screenshot "05-restored-dialogue.png"
    advance until screen "choice"
    click id "vn_component_context_choice_list_choice_0" pos (.5,.5)
    pause until eval vn_var_context_returned == 1
    assert eval vn_var_context_visited == 1 and vn_ui_page_token("${ids.hub}") == qa_hub_token and not vn_story_jobs
    run Function(qa_trace, "restored-story-return", returned=vn_var_context_returned, visited=vn_var_context_visited, owner=qa_hub_token)

testcase actual_save_load_controls_keep_native_mode:
    pause until screen "main_menu"
    click id "vn_main_start" pos (.5,.5)
    pause until "上下文验收起点。"
    run VnUiMenu("save")
    pause until eval qa_context_owner("${ids.slots}", "save") is not None
    assert eval isinstance(renpy.get_displayable("save", "vn_file_slot_1").action, FileSave)
    screenshot "06-save-request.png"
    click id "vn_file_slot_1" pos (.5,.5)
    pause until eval FileLoadable(1)
    run VnUiMenu("load")
    pause until eval qa_context_owner("${ids.slots}", "load") is not None
    assert eval isinstance(renpy.get_displayable("load", "vn_file_slot_1").action, FileLoad)
    screenshot "07-load-request.png"
    click id "vn_file_slot_1" pos (.5,.5)
    pause until eval qa_context_owner("${ids.confirm}", "confirm") is not None
    click id "vn_component_context_confirm_yes" pos (.5,.5)
    pause until "上下文验收起点。"
    assert eval renpy.get_screen("confirm") is None and renpy.get_screen("save") is None and renpy.get_screen("load") is None

testcase same_template_plain_page_cannot_answer_native_confirmation:
    pause until screen "main_menu"
    click id "vn_main_start" pos (.5,.5)
    pause until "上下文验收起点。"
    run Function(vn_ui_open_page, "${ids.confirm}")
    pause until eval "${ids.confirm}" in vn_ui_open_pages
    $ qa_plain_token = vn_ui_page_token("${ids.confirm}")
    assert eval not renpy.is_sensitive(renpy.get_displayable("vn_blueprint_pages", "vn_component_context_confirm_yes").action)
    run Confirm("仅此请求可以回答", Function(qa_trace, "unexpected-confirm-yes"))
    pause until eval qa_context_owner("${ids.confirm}", "confirm") is not None
    $ qa_stale_confirm_action = renpy.get_displayable("confirm", "vn_component_context_confirm_yes").action
    assert eval vn_ui_confirmation_current("${ids.confirm}")["message"] == "仅此请求可以回答" and vn_ui_page_token("${ids.confirm}") == qa_plain_token
    screenshot "08-same-page-confirmation.png"
    click id "vn_component_context_confirm_no" pos (.5,.5)
    pause until eval renpy.get_screen("confirm") is None
    assert eval "${ids.confirm}" in vn_ui_open_pages and vn_ui_page_token("${ids.confirm}") == qa_plain_token
    run Function(renpy.run, qa_stale_confirm_action, _update_screens=False)
    assert eval "${ids.confirm}" in vn_ui_open_pages and not renpy.is_sensitive(qa_stale_confirm_action)
    run Function(vn_ui_close_page, "${ids.confirm}")
    pause until "上下文验收起点。"
    run Function(qa_trace, "same-template-isolated", ordinaryToken=qa_plain_token, staleSensitive=renpy.is_sensitive(qa_stale_confirm_action))

testcase native_input_and_chapter_fallback_remain:
    pause until screen "main_menu"
    click id "vn_main_start" pos (.5,.5)
    pause until "上下文验收起点。"
    run Jump("qa_context_input")
    pause until screen "input"
    assert eval renpy.get_displayable("input", "input") is not None
    screenshot "09-native-input.png"
    keysym "K_RETURN"
    pause until "原生输入返回。"
    assert eval qa_context_input_value == "a"
    run Jump("qa_context_chapter")
    pause until screen "vn_chapter_title"
    assert eval renpy.get_screen("vn_chapter_title").scope["title"] == "原生章节提示" and renpy.get_screen("vn_chapter_title").scope["subtitle"] == "布局自由组合，宿主请求仍保持身份"
    screenshot "10-native-chapter.png"
    pause until "原生章节已返回。"
    assert eval renpy.get_screen("input") is None and renpy.get_screen("vn_chapter_title") is None
`;
  await fs.mkdir(source, { recursive: true });
  await writeUiComponentContextAssets(source);
  await isolateRenpySaves(output);
  await fs.writeFile(path.join(output, 'project.json'), JSON.stringify(project, null, 2));
  await fs.writeFile(path.join(output, 'testcases.rpy'), testcases);
  const preview = previewUiLogic(project, uiPageComponents(project, ids.mixed), ids.mixed);
  const expectedHidden = ['speaker', 'words', 'choices', 'slots', 'keyboard', 'chapter'];
  for (const key of expectedHidden) assert.equal(preview.layers[0].components.find(row => row.component.id === 'context_mixed_' + key)?.visible, false, key);
  const built = await buildProject({ project, projectDir: source, outputDir: game, sdkRoot: sdk, development: true, freshGame: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
  assert.ok(built.ok, built.log + '\n' + JSON.stringify(built.diagnostics));
  assert.deepEqual(built.diagnostics.filter(item => item.severity === 'error'), []);
  await fs.writeFile(path.join(game, 'game/zz_component_context.rpy'), testcases);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], { savedir: path.join(output, 'saves'), timeoutMs: 240000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' }, onData: text => process.stdout.write(text) });
  await fs.writeFile(path.join(output, 'native.log'), result.log);
  recordFlowNativeResult(report, testcases, result, 6);
  const trace = JSON.parse(await fs.readFile(path.join(output, 'traces/ordinary-empty.json'), 'utf8')) as { values: { hidden: string[]; advance: boolean; confirm: boolean; role: null } };
  assert.deepEqual(trace.values.hidden, expectedHidden); assert.equal(trace.values.advance, false); assert.equal(trace.values.confirm, false); assert.equal(trace.values.role, null);
  await assert.rejects(fs.access(path.join(output, 'traces/unexpected-confirm-yes.json')));
  report.crossRuntime = { hidden: expectedHidden, ordinaryRole: null, matched: true };
  report.status = 'passed';
} catch (error) {
  failure = error; report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error);
} finally {
  const cleanup = await finishFlowNativeVerification(output, game, report, previousSaves); failure ??= cleanup;
}
if (failure) throw failure;
