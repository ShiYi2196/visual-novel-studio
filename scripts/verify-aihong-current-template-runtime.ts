import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { projectSchema } from '../src/core/model';
import { gameRuntimeSlots } from '../src/core/game-runtime';
import { galleryEntries } from '../src/core/gallery';
import { musicCollectionView } from '../src/core/music-preview';
import { resolveUiControllerProject } from '../src/core/ui-controller-project';
import { readPublishedProjectSource } from '../src/desktop/published-project-source';
import { saveProject } from '../src/desktop/project-store';
import { buildProject, runRenpy } from '../src/runtime/service';
import { pythonLiteral as py } from '../src/runtime/literals';
import { finishFlowNativeVerification, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { nativeHeader, nativeSuite, nativeWidget } from './lib/ui-preset-native-cases';
import { isolateRenpySaves } from './lib/renpy-saves';

const root = path.resolve('artifacts/aihong-template-current-2026-12-04');
const family = path.join(root, 'runtime');
await fs.mkdir(family, { recursive: true });
const output = await fs.mkdtemp(path.join(family, 'aihong-'));
const source = path.join(output, 'source'), game = path.join(output, 'game');
const sdk = path.resolve('E:/Tools/renpy-8.5.3-sdk'), previous = process.env.RENPY_PATH_TO_SAVES;
const report: Record<string, unknown> = { status: 'running', sdk, output };
let failure: unknown;
try {
  await fs.mkdir(source);
  await isolateRenpySaves(output);
  const candidateDirectory = path.join(root, 'candidate');
  const candidate = projectSchema.parse((await readPublishedProjectSource(path.join(candidateDirectory, 'project.vns.json'))).value);
  const saved = await saveProject(path.join(source, 'project.vns.json'), candidate, candidateDirectory, undefined, null);
  const project = saved.project;
  const resolved = resolveUiControllerProject(project).project;
  const gallery = resolved.ui.components.find(component => component.id === 'ai_gallery_items')!;
  const music = resolved.ui.components.find(component => component.id === 'ai_musicroom_items')!;
  const picture = galleryEntries(resolved, gallery).find(entry => entry.assetIds.length)!;
  const track = musicCollectionView(resolved, music).entries[0];
  assert.ok(picture && track);
  const opening = project.nodes.find(node => node.id === 'opening');
  assert.ok(opening?.kind === 'passage' && opening.lines.length >= 2);
  const first = opening.lines[0].text, second = opening.lines[1].text;
  const sound = gameRuntimeSlots(project).find(slot => slot.key === 'soundVolume')!;
  const fullscreen = gameRuntimeSlots(project).find(slot => slot.key === 'fullscreen')!;
  assert.ok(sound.binding.source === 'parameter' && fullscreen.binding.source === 'parameter');
  const image = project.variables.find(variable => variable.id === 'ai_dialogue_continue_image')!;
  const indicator = project.ui.components.find(component => component.dialogueIndicator?.parameterId === image.id)!;
  const header = nativeHeader(output, `
init python:
    def qa_set_sound(value):
        vn_ui_control_set("ai_settings_soundvolume", value)
    def qa_gallery_close_color():
        pending = [renpy.get_widget("vn_gallery_image", "vn_gallery_close")]
        visited = set()
        while pending:
            displayable = pending.pop()
            if displayable is None or id(displayable) in visited: continue
            visited.add(id(displayable))
            if isinstance(displayable, qa_engine.text.text.Text):
                color = Color(displayable.style.color).hexcode
                qa_trace("gallery-close", color=color)
                return color
            pending.extend(displayable.visit())
        raise AssertionError("close button text not found")
    def qa_click_after_layer_transition(identity):
        interface = renpy.display.interface
        remaining = list(interface.ongoing_transition)
        assert all(interface.get_ongoing_transition(layer) is None for layer in remaining)
        horizontal, vertical = qa_widget_position(identity)
        qa_trace("finished-layer-click", layers=[str(layer) for layer in remaining], target=identity, position=[horizontal, vertical])
        renpy.test.testmouse.click_mouse(1, horizontal, vertical)
`).replace('$ _test.transition_timeout = .05', '$ _test.transition_timeout = 2')
    .replace('    after testcase:\n        if eval not main_menu:', '    after testcase:\n        if eval main_menu and renpy.get_screen("main_menu") is None:\n            run Return()\n        if eval not main_menu:');
  const title = 'pause until screen "main_menu"';
  const suite = nativeSuite([
    ['a_original_title_start_dialogue_and_indicator', [title,
      'assert eval tuple(qa_engine.version_tuple[:3]) == (8, 5, 3)',
      'assert eval vn_game_host_running and not renpy.has_screen("pause_menu") and not renpy.has_screen("voice_settings")',
      'screenshot "01-title.png"', nativeWidget('ai_title_start'), `pause until ${py(first)}`,
      `assert eval vn_parameter_get(${py(image.id)}) == ${py(image.initial)}`,
      'assert eval renpy.get_screen("say") is not None', 'pause 1.5', 'screenshot "02-dialogue-narration.png"',
      `advance until ${py(second)}`, 'assert eval renpy.get_screen("say") is not None', 'pause 1.5', 'screenshot "03-dialogue-speaker.png"',
      `run Function(vn_parameter_set, ${py(image.id)}, "")`, `assert eval vn_parameter_get(${py(image.id)}) == ""`,
      `run Function(vn_parameter_set, ${py(image.id)}, ${py(image.initial)})`,
      'pause .3',
      `$ qa_trace("dialogue", indicator=${py(indicator.id)}, parameter=vn_parameter_get(${py(image.id)}), line=vn_current_line)`,
      'run Function(qa_click_after_layer_transition, "vn_component_ai_dialogue_history")', 'pause until screen "history"',
      `assert eval any(${py(first.slice(0, 8))} in text for text in vns_test_rendered_texts("history"))`, 'screenshot "04-history.png"',
    ]],
    ['b_ordinary_settings_and_confirmation', [title, nativeWidget('ai_title_settings'), 'pause until screen "preferences"',
      nativeWidget('ai_settings_isnotfullscreen_fullscreen'), `pause until eval vn_parameter_get(${py(fullscreen.binding.parameterId)}) is True`,
      'assert eval vn_preference_get("fullscreen") is True',
      'assert eval not renpy.get_widget("preferences", "vn_component_ai_settings_resolution_choice").is_sensitive()',
      nativeWidget('ai_settings_isnotfullscreen_window'), `pause until eval vn_parameter_get(${py(fullscreen.binding.parameterId)}) is False`,
      'click id "vn_component_ai_settings_resolution_choice" pos (.5,.5)', 'pause until screen "vn_preference_popup"',
      'assert eval renpy.get_screen("vn_preference_popup").scope["options"]["itemTextColor"] == "#ffffff"',
      'screenshot "05-resolution-popup.png"', 'click id "vn_preference_option_3" pos (.5,.5)',
      'pause until eval vn_preference_get("windowSize") == "1280x720"', 'assert not screen "vn_preference_popup"',
      'run Function(qa_set_sound, .31)', `assert eval abs(vn_parameter_get(${py(sound.binding.parameterId)}) - .31) < .000001 and abs(_preferences.get_mixer("sfx") - .31) < .000001`,
      'screenshot "06-settings.png"', nativeWidget('ai_settings_buttonendgame'), 'pause until screen "confirm"',
      'assert eval renpy.get_screen("confirm") is not None', 'screenshot "07-quit-confirmation.png"', nativeWidget('ai_confirm_no'),
      'pause until eval renpy.get_screen("confirm") is None', 'assert screen "preferences"',
      `$ qa_trace("settings", sound=vn_parameter_get(${py(sound.binding.parameterId)}), window=vn_preference_get("windowSize"))`,
    ]],
    ['c_save_load_and_flowchart', [title, nativeWidget('ai_title_start'), `pause until ${py(first)}`,
      'click id "vn_component_ai_dialogue_save" pos (.5,.5)', 'pause until screen "save"', 'run FilePage("1")',
      'click id "vn_file_slot_1" pos (.5,.5)', 'pause until eval FileLoadable(1)', 'assert eval FileLoadable(1)',
      'screenshot "08-save.png"', 'keysym "K_ESCAPE"', `pause until ${py(first)}`, `advance until ${py(second)}`,
      'run FileLoad(1, confirm=False)', `pause until ${py(first)}`, 'assert screen "say"',
      'click id "vn_component_ai_dialogue_plotmap" pos (.5,.5)', 'pause until screen "flowchart"', 'assert screen "flowchart"', 'screenshot "09-flowchart.png"',
    ]],
    ['d_gallery_and_music_original_media', [title, `run Function(vn_unlock, ${py(picture.assetIds[0])})`,
      nativeWidget('ai_title_gallery'), 'pause until screen "gallery"', 'assert screen "gallery"', 'screenshot "10-gallery.png"',
      `click id ${py('vn_gallery_' + picture.id)} pos (.5,.5)`, 'pause until screen "vn_gallery_image"', 'assert screen "vn_gallery_image"',
      'screenshot "11-gallery-image.png"', 'assert eval qa_gallery_close_color() == "#ffffff"',
      'click id "vn_gallery_close" pos (.5,.5)', 'pause until eval renpy.get_screen("vn_gallery_image") is None', 'assert screen "gallery"',
      nativeWidget('ai_gallery_soundroom'), 'pause until screen "music_room"',
      `run Function(renpy.mark_audio_seen, ${py(track.path.replaceAll('\\', '/'))})`,
      `click id ${py('vn_component_ai_musicroom_items_' + track.path.replaceAll('\\', '/'))} pos (.5,.5)`,
      `pause until eval renpy.music.get_playing(channel="vn_musicroom") == ${py(track.path.replaceAll('\\', '/'))}`,
      `assert eval renpy.music.get_playing(channel="vn_musicroom") == ${py(track.path.replaceAll('\\', '/'))}`, 'screenshot "12-music.png"',
    ]],
  ], header);
  await fs.writeFile(path.join(output, 'testcases.rpy'), suite.source);
  await fs.writeFile(path.join(output, 'tested-project.json'), JSON.stringify(project, null, 2));
  const built = await buildProject({ project, projectDir: source, outputDir: game, sdkRoot: sdk, spineRuntimeDir: path.resolve('resources/spine'), development: true, freshGame: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
  assert.ok(built.ok, built.log);
  await fs.writeFile(path.join(game, 'game/zz_check_current_aihong.rpy'), suite.source);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], { savedir: path.join(output, 'saves'), timeoutMs: 180000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' } });
  await fs.writeFile(path.join(output, 'native.log'), result.log);
  recordFlowNativeResult(report, suite.source, result, suite.count);
  report.engine = (await fs.readFile(path.join(game, 'log.txt'), 'utf8')).match(/Ren'Py 8\.5\.3[^\r\n]*/)?.[0];
  assert.ok(report.engine);
  report.status = 'passed';
} catch (error) { failure = error; report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error); }
finally { const cleanup = await finishFlowNativeVerification(output, game, report, previous); failure ??= cleanup; }
console.log(JSON.stringify({ output, status: report.status }));
if (failure) throw failure;
