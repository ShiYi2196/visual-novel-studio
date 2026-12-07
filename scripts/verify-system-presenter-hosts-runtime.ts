import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { projectSchema } from '../src/core/model';
import { builtinUiPages, type BuiltinUiPage } from '../src/core/ui-page-catalog';
import { buildProject, runRenpy } from '../src/runtime/service';
import { systemPresenterFixture } from '../tests/fixtures/system-presenter-hosts';
import { finishFlowNativeVerification, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';

assert.ok(!process.env.VNS_INSTALLED_EXE);
const family = path.resolve('artifacts/system-page-roles-2026-11-30/runtime-hosts');
await fs.mkdir(family, { recursive: true });
const output = await fs.mkdtemp(path.join(family, 'run-')), game = path.join(output, 'game'), source = path.join(output, 'source');
const sdk = path.resolve('E:/Tools/renpy-8.5.3-sdk'), previousSaves = process.env.RENPY_PATH_TO_SAVES;
const report: Record<string, unknown> = { sdk, output, status: 'running' };
const menuRoles: readonly BuiltinUiPage[] = ['preferences', 'voiceSettings', 'history', 'pause', 'gallery', 'musicRoom', 'voiceCollection', 'flowchart', 'chapterSelect', 'staff'];
const menuSteps = menuRoles.map(role => {
  const { menu, name } = builtinUiPages[role], page = 'present_' + role.toLowerCase();
  const suffix = role === 'preferences' || role === 'voiceSettings' ? '_control' : role === 'history' ? '_viewport' : role === 'voiceCollection' ? '_filter' : role === 'pause' ? '_0' : '';
  const control = `vn_component_${page}_widget${suffix}`;
  return `    run VnUiMenu("${menu}")
    pause until eval qa_presenter("${menu}", "${page}")
    screenshot "08-${menu}.png"
    assert eval "系统用途：${name}" in qa_widget_text("${menu}", "vn_component_${page}_mark")
    assert eval renpy.get_displayable("${menu}", "${control}") is not None${role === 'preferences' || role === 'voiceSettings' ? `
    click id "${control}" pos (.35,.5)
    assert eval .25 < vn_preference_get("${role === 'preferences' ? 'musicVolume' : 'characterVolume'}") < .45` : ''}${role === 'history' ? '\n    pause until "这条记录来自上一句。"' : ''}${role === 'staff' ? '\n    assert eval "系统宿主演示制作组" in qa_widget_text("staff_roll", "vn_component_present_staff_widget")' : ''}`;
}).join('\n');
const testcases = `
${flowRuntimeTraceSource(output)}
init -999 python:
    import renpy as presenter_engine
    presenter_engine.safe_mode_checked = True

init python:
    def qa_widget_text(host, identity):
        pending, seen, words = [renpy.get_displayable(host, identity)], set(), []
        while pending:
            item = pending.pop()
            if item is None or id(item) in seen: continue
            seen.add(id(item))
            if isinstance(item, renpy.text.text.Text): words.append(item.get_all_text())
            pending.extend(item.visit())
        qa_trace("text-" + identity, words=words)
        return words

    def qa_presenter(host, page):
        screen = renpy.get_screen(host)
        if screen is None: return False
        token = screen.scope.get("_vn_native_page_tokens", {}).get(page)
        owner = vn_ui_native_page_sessions.get(token)
        if not (owner and owner["didShow"] and owner["page"] == page and vn_ui_native_page_alive(owner) and ("native", page, token) in vn_ui_interface_records): return False
        role = vn_system_host_roles.get(host)
        if not role or (not owner.get("confirmation") and owner.get("systemRole") != role): return False
        if renpy.get_displayable(host, "vn_component_" + page + "_mark") is None: return False
        identity = (host, page, token)
        if identity not in qa_presenter.seen:
            qa_trace(host + "-" + page, host=host, page=page, role=role, token=token)
            qa_presenter.seen.add(identity)
        return True
    qa_presenter.seen = set()

    def qa_ordinary(page):
        owner = vn_ui_page_sessions.get(page)
        if not (owner and owner["didShow"] and ("page", page, owner["token"]) in vn_ui_interface_records): return False
        return not owner.get("systemRole") and not vn_ui_native_page_is_open(page)

label qa_presenter_history:
    "这条记录来自上一句。"
    "正在查看宿主数据。"
    return

label qa_presenter_ending:
    call screen vn_chapter_title("旧章标题验收", subtitle="旧章节专属副标题", duration=2.5, effect="none")
    $ qa_chapter_dismissal = _return
    jump vn_end_return

label qa_presenter_menu:
    menu:
        "第一条分支":
            "分支一已选。"
        "第二条分支":
            "分支二已选。"
    return

label qa_presenter_input:
    $ qa_presenter_result = renpy.input("输入样例", default="a", allow="ab", exclude="b", length=3)
    "原生输入已提交。"
    return

label qa_presenter_confirm:
    call screen confirm("宿主确认", VnUiConfirmationReturn(), VnUiConfirmationReturn())
    $ qa_presenter_answer = dict(_return)
    "确认已返回。"
    return

testsuite global:
    before testcase:
        $ _test.timeout = 18
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
    after testcase:
        if eval not main_menu:
            run MainMenu(confirm=False)
        pause until screen "main_menu"
    teardown:
        exit

testcase presenter_title_choice:
    pause until eval qa_presenter("main_menu", "present_main")
    assert eval not FileSave("fixture", slot=True).get_sensitive()
    screenshot "01-title.png"
    click id "vn_component_present_main_begin" pos (.5,.5)
    pause until "宿主验收起点。"
    assert eval qa_presenter("say", "present_say") and renpy.get_displayable("say", "what") is not None
    run Jump("qa_presenter_menu")
    pause until eval qa_presenter("choice", "present_choice")
    screenshot "02-choice.png"
    click id "vn_component_present_choice_list_choice_1" pos (.5,.5)
    pause until "分支二已选。"
    assert eval renpy.get_screen("choice") is None

testcase presenter_save_and_load:
    pause until eval qa_presenter("main_menu", "present_main")
    click id "vn_component_present_main_begin" pos (.5,.5)
    pause until "宿主验收起点。"
    run VnUiMenu("save")
    pause until eval qa_presenter("save", "present_save")
    assert eval isinstance(renpy.get_displayable("save", "vn_file_slot_1").action, FileSave)
    screenshot "03-save.png"
    click id "vn_file_slot_1" pos (.5,.5)
    pause until eval FileLoadable(1)
    run VnUiMenu("load")
    pause until eval qa_presenter("load", "present_save")
    assert eval isinstance(renpy.get_displayable("load", "vn_file_slot_1").action, FileLoad)
    screenshot "04-load.png"
    click id "vn_file_slot_1" pos (.5,.5)
    pause until eval qa_presenter("confirm", "present_messagebox")
    click id "vn_component_present_messagebox_yes" pos (.5,.5)
    pause until "宿主验收起点。"
    assert eval renpy.get_screen("menu") is None

testcase presenter_keyboard:
    pause until eval qa_presenter("main_menu", "present_main")
    click id "vn_component_present_main_begin" pos (.5,.5)
    pause until "宿主验收起点。"
    run Jump("qa_presenter_input")
    pause until eval qa_presenter("input", "present_keyboard")
    click "a"
    click "b"
    assert eval renpy.get_displayable("input", "input").content == "aa"
    screenshot "05-input.png"
    keysym "K_RETURN"
    pause until "原生输入已提交。"
    assert eval qa_presenter_result == "aa"

testcase presenter_confirm_result:
    pause until eval qa_presenter("main_menu", "present_main")
    click id "vn_component_present_main_begin" pos (.5,.5)
    pause until "宿主验收起点。"
    run Jump("qa_presenter_confirm")
    pause until eval qa_presenter("confirm", "present_messagebox")
    assert eval vn_ui_confirmation_current()["message"] == "宿主确认"
    screenshot "06-confirm.png"
    click id "vn_component_present_messagebox_no" pos (.5,.5)
    pause until "确认已返回。"
    assert eval qa_presenter_answer["reason"] == "cancelled" and not qa_presenter_answer["confirmed"] and qa_presenter_answer["page"] == "present_messagebox"
    run Confirm("恢复全部初始设置吗？", Function(vn_reset_preferences))
    pause until eval qa_presenter("confirm", "present_route")
    assert eval vn_ui_confirmation_current()["message"] == "专用设置确认"
    screenshot "06b-confirm-operation-route.png"
    click id "vn_component_present_route_no" pos (.5,.5)
    pause until eval renpy.get_screen("confirm") is None

testcase ordinary_presenter_is_not_a_system_request:
    pause until eval qa_presenter("main_menu", "present_main")
    run Function(vn_ui_open_page, "present_choice")
    pause until eval "present_choice" in vn_ui_open_pages
    assert eval renpy.get_screen("choice") is None and renpy.get_screen("say") is None and not vn_ui_native_page_is_open("present_choice")
    assert eval vn_ui_page_sessions["present_choice"].get("systemRole") is None
    screenshot "07-ordinary.png"
    run Function(vn_ui_close_page, "present_choice")
    pause until eval "present_choice" not in vn_ui_open_pages
    assert eval qa_presenter("main_menu", "present_main")

testcase presenter_system_menus:
    pause until eval qa_presenter("main_menu", "present_main")
    click id "vn_component_present_main_begin" pos (.5,.5)
    pause until "宿主验收起点。"
    run Jump("qa_presenter_history")
    pause until "这条记录来自上一句。"
    advance
    pause until "正在查看宿主数据。"
${menuSteps}

testcase presenter_legacy_chapter_and_ending:
    pause until eval qa_presenter("main_menu", "present_main")
    click id "vn_component_present_main_begin" pos (.5,.5)
    pause until "宿主验收起点。"
    run Jump("qa_presenter_ending")
    pause until eval qa_presenter("vn_chapter_title", "present_chaptertitle")
    pause until "旧章节专属副标题"
    assert eval renpy.get_displayable("vn_chapter_title", "vn_component_present_chaptertitle_widget") is not None
    screenshot "09-legacy-chapter.png"
    pause until eval qa_presenter("vn_game_over", "present_gameover")
    pause until "重新开始"
    assert eval qa_chapter_dismissal is True and renpy.get_screen("vn_chapter_title") is None and renpy.get_displayable("vn_game_over", "vn_component_present_gameover_widget") is not None
    screenshot "10-game-over.png"

testcase ordinary_settings_and_history_share_no_native_request:
    pause until eval qa_presenter("main_menu", "present_main")
    click id "vn_component_present_main_begin" pos (.5,.5)
    pause until "宿主验收起点。"
    run Jump("qa_presenter_history")
    pause until "这条记录来自上一句。"
    advance
    pause until "正在查看宿主数据。"
    $ qa_say_token = renpy.get_screen("say").scope["_vn_native_page_tokens"]["present_say"]
    run Function(vn_ui_open_page, "ordinary_settings_history")
    pause until eval qa_ordinary("ordinary_settings_history")
    pause until "这条记录来自上一句。"
    assert eval renpy.get_displayable("vn_blueprint_pages", "vn_component_ordinary_history_records_viewport") is not None
    click id "vn_component_ordinary_settings_history_widget_control" pos (.67,.5)
    assert eval .57 < vn_preference_get("musicVolume") < .77
    assert eval all(renpy.get_screen(name) is None for name in ("preferences", "history", "choice", "save", "load", "input", "confirm")) and renpy.get_screen("say").scope["_vn_native_page_tokens"]["present_say"] == qa_say_token
    screenshot "11-ordinary-settings-history.png"
    run Function(vn_ui_close_page, "ordinary_settings_history")
    pause until eval "ordinary_settings_history" not in vn_ui_open_pages
    pause until "正在查看宿主数据。"
`;
let failure: unknown;
try {
  await fs.mkdir(source);
  await isolateRenpySaves(output);
  const project = projectSchema.parse(systemPresenterFixture());
  await fs.writeFile(path.join(output, 'project.json'), JSON.stringify(project, null, 2));
  await fs.writeFile(path.join(output, 'testcases.rpy'), testcases);
  const build = await buildProject({ project, projectDir: source, outputDir: game, sdkRoot: sdk, development: true, freshGame: true });
  await fs.writeFile(path.join(output, 'build.log'), build.log + '\n' + JSON.stringify(build.diagnostics, null, 2));
  assert.ok(build.ok, build.log + '\n' + JSON.stringify(build.diagnostics));
  assert.deepEqual(build.diagnostics.filter(item => item.severity === 'error'), []);
  await fs.writeFile(path.join(game, 'game/zz_presenter_hosts.rpy'), testcases);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], { savedir: path.join(output, 'saves'), timeoutMs: 300000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' }, onData: text => process.stdout.write(text) });
  await fs.writeFile(path.join(output, 'native.log'), result.log);
  recordFlowNativeResult(report, testcases, result, 8);
  const visits = await Promise.all((await fs.readdir(path.join(output, 'traces'))).filter(name => !name.startsWith('text-')).map(async name => JSON.parse(await fs.readFile(path.join(output, 'traces', name), 'utf8')).values as { role: string; host: string; page: string; token: number }));
  for (const [role, info] of Object.entries(builtinUiPages)) for (const host of info.hosts) assert.ok(visits.some(visit => visit.role === role && visit.host === host && visit.page === project.ui.systemPageDefaults?.[role as BuiltinUiPage] && visit.token > 0), `missing native evidence for ${host} (${role})`);
  report.nativeVisits = visits;
  report.status = 'passed';
} catch (error) {
  failure = error; report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error);
} finally {
  const cleanup = await finishFlowNativeVerification(output, game, report, previousSaves);
  failure ??= cleanup;
}
if (failure) throw failure;
