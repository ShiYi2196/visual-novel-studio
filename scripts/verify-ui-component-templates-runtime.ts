import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildProject, runRenpy } from '../src/runtime/service';
import { templateRuntimeFixture } from './lib/ui-component-template-runtime-fixture';
import { uiFixturePng } from './lib/ui-fixture-image';
import { writeTestTone } from './lib/test-tone';
import type { VerificationCleanup } from './lib/verification-cleanup';
import { isolateRenpySaves } from './lib/renpy-saves';

const output = path.resolve('artifacts/ui-inspector-fixes-2026-11-19', 'native-' + randomUUID().slice(0, 8));
await fs.mkdir(output, { recursive: true });
const tempParent = await fs.realpath(tmpdir()), tempPrefix = 'vns-ui-hints-';
const work = await fs.mkdtemp(path.join(tempParent, tempPrefix));
const game = path.join(work, 'game'), sdk = path.resolve('resources/runtime');
const source = path.join(work, 'source'), saves = path.join(work, 'saves');
const privateProfile = path.join(work, 'profile');
const report: Record<string, unknown> = { status: 'running' };
const profileFolders = { APPDATA: 'roaming', LOCALAPPDATA: 'local', TEMP: 'temp', TMP: 'temp' };
const previousEnvironment = new Map(['RENPY_PATH_TO_SAVES', ...Object.keys(profileFolders)].map(key => [key, process.env[key]]));
function failed(error: unknown) {
  report.status = 'failed';
  report.error = [report.error, String(error)].filter(Boolean).join('\n');
  process.exitCode = 1;
}

function cases(f: ReturnType<typeof templateRuntimeFixture>) {
  const q = JSON.stringify;
  const id = (component: string, suffix = '') => q('vn_component_' + component + suffix);
  const bar = (component: string) => id(component, '_control');
  const page = q(f.pageId);
  const parts = f.parts;
  const hints = parts.captionHints;
  const start = `    pause until screen "main_menu"
    click id "vn_main_start"
    pause until eval ${page} in vn_ui_open_pages
    move pos (5, 5)`;
  return `init -999 python:
    import renpy as _qa_engine
    _qa_engine.safe_mode_checked = True

init python:
    def qa_percentage(component_id):
        widget = renpy.get_widget("preferences", "vn_component_" + component_id + "_percentage")
        return widget.get_all_text() if widget is not None else None

    def qa_screen_texts(name="preferences"):
        result = set()
        def record(d):
            if isinstance(d, renpy.text.text.Text):
                result.add(d.get_all_text())
        screen = renpy.get_screen(name)
        if screen is not None:
            screen.visit_all(record)
        return result

    def qa_percentage_matches(component_id, key):
        return qa_percentage(component_id) == str(round(vn_preference_get(key) * 100)) + "%"

    def qa_sound():
        return renpy.music.get_playing(channel="vn_ui_feedback") or ""

testsuite global:
    before testcase:
        $ _test.timeout = 15.0
        $ _test.transition_timeout = 0.05
        $ preferences.text_cps = 0
        $ _test.screenshot_directory = "tests/screenshots"
    after testcase:
        if screen "preferences":
            run Return()
        if eval not main_menu:
            run MainMenu(confirm=False)
        pause until screen "main_menu"
    teardown:
        exit

testcase volume_drag_shared_source_native_slots:
    run ShowMenu("preferences")
    pause until screen "preferences"
    assert eval {"音乐音量", "音效音量", "配乐", "效果声", "同一配乐"} <= qa_screen_texts()
    assert eval "环境音量" not in qa_screen_texts()
    assert eval qa_percentage(${q(f.musicId)}) == "65%" and qa_percentage(${q(f.linkedId)}) == "65%"
    assert eval qa_percentage(${q(f.soundId)}) == "35%"
    move id ${bar(f.musicId)} pos (.25, .5)
    $ renpy.test.testmouse.press_mouse(1)
    pause .1
    $ qa_drag_start = vn_preference_get("musicVolume")
    move id ${bar(f.musicId)} pos (.76, .5)
    pause .1
    assert eval vn_preference_get("musicVolume") > qa_drag_start + .15
    assert eval qa_percentage_matches(${q(f.musicId)}, "musicVolume") and qa_percentage_matches(${q(f.linkedId)}, "musicVolume")
    $ renpy.test.testmouse.release_mouse(1)
    pause .1
    assert eval qa_percentage(${q(f.soundId)}) == "35%" and abs(vn_preference_get("soundVolume") - .35) < .00001
    $ qa_dragged_music = vn_preference_get("musicVolume")
    click id ${bar(f.soundId)} pos (.72, .5)
    assert eval .60 < vn_preference_get("soundVolume") < .85 and vn_preference_get("musicVolume") == qa_dragged_music
    assert eval qa_percentage_matches(${q(f.soundId)}, "soundVolume")
    click id ${bar(f.linkedId)} pos (.99, .5)
    assert eval vn_preference_get("musicVolume") < .25 and abs(vn_preference_get("ambientVolume") - .8) < .00001
    assert eval qa_percentage_matches(${q(f.musicId)}, "musicVolume") and qa_percentage_matches(${q(f.linkedId)}, "musicVolume")
    screenshot "volume-rows.png"

testcase image_button_title_icon_copy_and_keyboard:
${start}
    assert eval renpy.loadable("assets/template-icon.png")
    assert eval vn_parameter_get("qa_clicks") == 0 and vn_parameter_get("qa_callbacks") == 0
    click id ${id(f.iconId)} pos (.5, .5)
    pause until eval abs(vn_ui_get(${q(f.iconId)}, "opacity") - .25) < .001
    assert eval vn_parameter_get("qa_clicks") == 1 and vn_parameter_get("qa_callbacks") == 1
    assert eval vn_ui_get(${q(f.copyIconId)}, "opacity") == 1
    click id ${id(f.copyId)} pos (.5, .5)
    pause until eval abs(vn_ui_get(${q(f.copyIconId)}, "opacity") - .25) < .001
    assert eval vn_parameter_get("qa_clicks") == 2 and vn_parameter_get("qa_callbacks") == 2
    keysym "K_RETURN" id ${id(f.buttonId)} pos (.5, .5)
    pause until eval vn_parameter_get("qa_callbacks") >= 3
    assert eval vn_parameter_get("qa_clicks") == 3 and vn_parameter_get("qa_callbacks") == 3
    screenshot "button-icons.png"

testcase early_clicks_and_reopened_page:
${start}
    click id ${id(f.buttonId)} pos (.5, .5)
    click id ${id(f.copyIconId)} pos (.5, .5)
    assert eval vn_parameter_get("qa_clicks") == 2
    pause until eval vn_ui_get(${q(f.iconId)}, "opacity") < .26 and vn_ui_get(${q(f.copyIconId)}, "opacity") < .26
    assert eval vn_parameter_get("qa_callbacks") == 2
    click id ${id(f.iconId)} pos (.5, .5)
    $ qa_old_token = vn_ui_page_token(${page})
    click id "vn_component_qa_close"
    pause until "按钮页已关闭。"
    run Function(vn_ui_open_page, ${page})
    pause until eval ${page} in vn_ui_open_pages
    assert eval vn_ui_page_token(${page}) != qa_old_token
    pause 1.2
    assert eval vn_ui_get(${q(f.iconId)}, "opacity") == 1 and vn_ui_get(${q(f.copyIconId)}, "opacity") == 1

testcase overlapping_shared_callback_is_scoped_to_each_sender:
${start}
    click id ${id(f.senders[0])} pos (.5, .5)
    click id ${id(f.senders[0])} pos (.5, .5)
    click id ${id(f.senders[1])} pos (.5, .5)
    assert eval vn_parameter_get("qa_started") == 2 and vn_parameter_get("qa_finished") == 0
    pause until eval vn_parameter_get("qa_finished") == 2
    assert eval vn_parameter_get("qa_started") == 2

testcase loading_story_restores_story_values_and_keeps_volume:
${start}
    $ renpy.save("template-checkpoint")
    $ vn_parameter_set("qa_story_mark", 1)
    run ShowMenu("preferences")
    click id ${bar(f.musicId)} pos (.58, .5)
    $ qa_percentage_matches.expected = vn_preference_get("musicVolume")
    assert eval .45 < qa_percentage_matches.expected < .62
    run FileLoad("template-checkpoint", confirm=False, slot=True)
    pause until eval vn_parameter_get("qa_story_mark") == 0 and ${page} in vn_ui_open_pages
    assert eval vn_preference_get("musicVolume") == qa_percentage_matches.expected
    run ShowMenu("preferences")
    pause until screen "preferences"
    assert eval qa_percentage_matches(${q(f.musicId)}, "musicVolume") and qa_percentage_matches(${q(f.linkedId)}, "musicVolume")

testcase detached_volume_title_keeps_its_slider:
    run ShowMenu("preferences")
    pause until screen "preferences"
    assert eval renpy.get_widget("preferences", ${id(parts.titleId)}) is None and "已卸下的标题" not in qa_screen_texts()
    assert eval renpy.get_widget("preferences", ${bar(parts.sliderId)}) is not None
    move id ${bar(parts.sliderId)} pos (.8, .5)
    $ renpy.test.testmouse.press_mouse(1)
    pause .1
    $ qa_voice_before = vn_preference_get("voiceVolume")
    move id ${bar(parts.sliderId)} pos (.34, .5)
    pause .1
    assert eval .20 < vn_preference_get("voiceVolume") < .45 and vn_preference_get("voiceVolume") < qa_voice_before - .20
    assert eval qa_percentage_matches(${q(parts.sliderId)}, "voiceVolume")
    $ renpy.test.testmouse.release_mouse(1)

testcase detached_icon_sound_hint_and_shortcut:
${start}
    run Function(vn_ui_open_page, ${q(parts.pageId)})
    pause until eval ${q(parts.pageId)} in vn_ui_open_pages
    assert eval renpy.get_widget("vn_blueprint_pages", ${id(parts.removedIconId)}) is None
    move id ${id(parts.activeId)} pos (.5, .5)
    pause until eval "装回的提示" in str(GetTooltip())
    click id ${id(parts.activeId)} pos (.5, .5)
    pause until eval qa_sound().endswith("qa-beep.wav")
    assert eval vn_parameter_get("qa_active_click") == 1
    $ renpy.music.stop(channel="vn_ui_feedback", fadeout=0)
    pause until eval not qa_sound()
    move id ${id(parts.strippedId)} pos (.5, .5)
    pause .18
    assert eval not GetTooltip()
    click id ${id(parts.strippedId)} pos (.5, .5)
    pause .12
    assert eval vn_parameter_get("qa_stripped_click") == 1 and not qa_sound()
    keysym "K_k"
    pause until eval vn_parameter_get("qa_active_click") == 2
    assert eval vn_parameter_get("qa_stripped_click") == 1 and qa_sound().endswith("qa-beep.wav")

testcase panel_click_removed_and_added_back:
${start}
    run Function(vn_ui_open_page, ${q(parts.pageId)})
    pause until eval ${q(parts.pageId)} in vn_ui_open_pages
    assert eval renpy.get_widget("vn_blueprint_pages", ${id(parts.panels[0].removedId)}) is None and renpy.get_widget("vn_blueprint_pages", ${id(parts.panels[1].removedId)}) is None
    assert eval {"卸掉点击后仍在", "重新装回的按钮"} <= qa_screen_texts("vn_blueprint_pages")
    assert eval renpy.get_widget("vn_blueprint_pages", ${id(parts.panels[0].iconId)}) is not None and vn_ui_get(${q(parts.panels[0].iconId)}, "image") == "qa_icon"
    assert eval "重新装回的按钮" in renpy.get_widget("vn_blueprint_pages", ${id(parts.installedButtonId)})._tts_all(False)
    click id ${id(parts.panels[0].iconId)} pos (.5, .5)
    click id ${id(parts.panels[0].titleId)} pos (.5, .5)
    pause .15
    assert eval vn_parameter_get("qa_panel_click") == 0
    click id ${id(parts.panels[1].iconId)} pos (.5, .5)
    pause until eval vn_parameter_get("qa_panel_click") > 0
    click id ${id(parts.panels[1].titleId)} pos (.5, .5)
    assert eval vn_parameter_get("qa_panel_click") == 2
    click id "vn_component_qa_front_button" pos (.5, .5)
    assert eval vn_parameter_get("qa_front_click") == 1 and vn_parameter_get("qa_panel_click") == 2
    screenshot "detached-components.png"

testcase removing_button_caption_preserves_tooltip_choices:
${start}
    run Function(vn_ui_open_page, ${q(hints.pageId)})
    pause until eval ${q(hints.pageId)} in vn_ui_open_pages
    assert eval {"这段文字只作按钮标题", "带独立提示的标题", "旧按钮的隐藏文字", "不应出现的旧文字"}.isdisjoint(qa_screen_texts("vn_blueprint_pages"))
    move id ${id(hints.custom)} pos (.5, .5)
    pause until eval "作者填写的悬停说明" in qa_screen_texts("vn_ui_tooltip")
    assert eval GetTooltip() == "作者填写的悬停说明"
    move id ${id(hints.plain)} pos (.5, .5)
    pause until eval getattr(renpy.display.focus.get_focused(), "vn_component_id", None) == ${q(hints.plain)}
    pause .18
    assert eval not GetTooltip() and not qa_screen_texts("vn_ui_tooltip")
    assert eval vn_parameter_get("qa_caption_clicks") == 0
    click id ${id(hints.plain)} pos (.5, .5)
    pause .18
    assert eval vn_parameter_get("qa_caption_clicks") == 1
    move id ${id(hints.legacy)} pos (.5, .5)
    pause until eval "旧按钮的隐藏文字" in qa_screen_texts("vn_ui_tooltip")
    assert eval GetTooltip() == "旧按钮的隐藏文字"
    move id ${id(hints.override)} pos (.5, .5)
    pause until eval "替换旧文字的独立提示" in qa_screen_texts("vn_ui_tooltip")
    assert eval GetTooltip() == "替换旧文字的独立提示" and "不应出现的旧文字" not in qa_screen_texts("vn_ui_tooltip")
    screenshot "caption-hover.png"
`;
}

try {
  await fs.mkdir(path.join(source, 'assets'), { recursive: true });
  await isolateRenpySaves(work);
  for (const [key, folder] of Object.entries(profileFolders)) {
    const directory = path.join(privateProfile, folder);
    await fs.mkdir(directory, { recursive: true }); process.env[key] = directory;
  }
  const fixture = templateRuntimeFixture(), tests = cases(fixture), icon = uiFixturePng();
  await fs.writeFile(path.join(source, 'assets/template-icon.png'), icon);
  await writeTestTone(path.join(source, 'assets/qa-beep.wav'), 1.8);
  await fs.writeFile(path.join(output, 'project.vns.json'), JSON.stringify(fixture.project, null, 2));
  await fs.writeFile(path.join(output, 'testcases.rpy'), tests);
  const built = await buildProject({ project: fixture.project, projectDir: source, outputDir: game, sdkRoot: sdk, development: false });
  await fs.writeFile(path.join(output, 'compile.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
  assert.ok(built.ok, JSON.stringify(built.diagnostics));
  assert.deepEqual(await fs.readFile(path.join(game, 'game/assets/template-icon.png')), icon);
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: saves, timeoutMs: 100_000, env: { SDL_VIDEO_WINDOW_POS: '2400,0' } });
  await fs.writeFile(path.join(output, 'runtime.log'), result.log);
  const expected = tests.match(/^testcase /gm)!.length;
  assert.ok(result.code === 0 && new RegExp(`Test cases\\s*:\\s*${expected}\\s*\\|\\s*${expected} passed`).test(result.log), result.log.slice(-6400));
  const assertions = Number(result.log.match(/Assertions\s*:\s*(\d+)/)?.[1]);
  assert.equal(assertions, tests.match(/^    assert /gm)!.length);
  Object.assign(report, { status: 'passed', cases: expected, assertions, exportedIcon: 'assets/template-icon.png' });
} catch (error) {
  failed(error);
} finally {
  for (const [key, value] of previousEnvironment) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  try {
    for (const candidate of [path.join(game, 'tests/screenshots'), path.join(game, 'game/tests/screenshots')]) {
      if (await fs.stat(candidate).then(stat => stat.isDirectory(), () => false)) await fs.cp(candidate, path.join(output, 'screenshots'), { recursive: true });
    }
    for (const name of ['traceback.txt', 'errors.txt']) {
      const file = path.join(game, name);
      if (await fs.stat(file).then(stat => stat.isFile(), () => false)) await fs.copyFile(file, path.join(output, name));
    }
  } catch (error) { failed(error); }
  const cleanup: VerificationCleanup = { removed: [], absent: [], errors: [] };
  try {
    const resolved = await fs.realpath(work);
    assert.equal(path.relative(work, resolved), '');
    assert.equal(path.relative(tempParent, resolved), path.basename(work));
    assert.ok(path.basename(work).startsWith(tempPrefix));
    await fs.rm(work, { recursive: true, maxRetries: 4, retryDelay: 200 });
    cleanup.removed.push(work);
  } catch (error) { cleanup.errors.push({ path: work, error: String(error) }); failed(error); }
  report.cleanup = cleanup;
  await fs.writeFile(path.join(output, 'cleanup.json'), JSON.stringify(cleanup, null, 2));
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(path.join(output, 'report.json'));
  if (report.error) console.error(report.error);
}
