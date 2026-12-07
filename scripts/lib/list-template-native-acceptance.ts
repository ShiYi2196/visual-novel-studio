import assert from 'node:assert/strict';
import type { Project } from '../../src/core/model';
import { galleryEntries } from '../../src/core/gallery';
import { musicCollectionView } from '../../src/core/music-preview';
import { resolveUiControllerProject } from '../../src/core/ui-controller-project';
import { listTemplateControls, type TemplateAcceptanceKind } from './list-template-acceptance-fixture';

export function listTemplateNativeSuite(project: Project, kind: TemplateAcceptanceKind) {
  const playback = resolveUiControllerProject(project).project;
  const ids = listTemplateControls[kind];
  const widget = (id: string, suffix = '') => JSON.stringify(`vn_component_${id}${suffix}`);
  const host = kind === 'aihong' ? 'ai_voice_list' : 'hl_voice_list';
  const list = project.ui.components.find(component => component.id === host)?.scriptBehaviors?.find(part => part.builtin?.list)?.builtin?.list;
  assert.ok(list?.slots.slider);
  const bars = list.items.map(item => item.row!.parts[list.slots.slider!]);
  const gallery = playback.ui.components.find(component => component.id === ids.gallery);
  const music = playback.ui.components.find(component => component.id === ids.music);
  assert.ok(gallery?.kind === 'galleryGrid', '候选画廊未解析为画廊呈现组件。');
  assert.ok(music?.kind === 'musicTrackList', '候选音乐室未解析为乐曲呈现组件。');
  const picture = galleryEntries(playback, gallery).find(entry => entry.assetIds.length > 0);
  const track = musicCollectionView(playback, music).entries[0];
  if (kind === 'aihong') {
    assert.ok(picture, '哀鸿候选必须包含可执行打开测试的画廊条目。');
    assert.ok(track, '哀鸿候选必须包含可执行试听测试的音乐室曲目。');
  }
  const galleryCoverage = picture ? 'interaction' : 'only-page';
  const musicCoverage = track ? 'interaction' : 'only-page';
  const trackPath = track && JSON.stringify(track.path.replaceAll('\\', '/'));
  const press = (id: string, suffix = '') => `click id ${widget(id, suffix)}`;
  const present = (screen: string, id: string, suffix = '') => `assert eval renpy.get_widget(${JSON.stringify(screen)}, ${widget(id, suffix)}) is not None`;
  const resolution = project.ui.components.find(component => component.id === ids.resolution);
  const smallWindow = resolution?.selector?.options.findIndex(option => option.value === '640x360') ?? -1;
  assert.ok(smallWindow >= 0, '模板的分辨率选项缺少 640 × 360。');
  const screenshots = ['title', 'fullscreen', 'resolution', 'resolution-selected', 'window', 'voice', 'gallery', 'music', ...(picture ? ['gallery-image'] : []), ...(track ? ['music-playing'] : [])];
  const verification = [
    'assert screen "main_menu"', present('main_menu', ids.titleSettings), 'screenshot "title.png"',
    press(ids.titleSettings), 'assert screen "preferences"', press(ids.fullscreen), 'pause until eval vn_preference_get("fullscreen")', 'screenshot "fullscreen.png"',
    press(ids.window), 'pause until eval not vn_preference_get("fullscreen")', press(ids.resolution, '_choice'), 'assert screen "vn_preference_popup"',
    'assert eval renpy.get_screen("vn_preference_popup").scope["options"]["itemTextColor"] == "#ffffff"',
    'assert eval renpy.get_screen("vn_preference_popup").scope["options"]["itemFontSize"] == 18',
    'screenshot "resolution.png"', `click id "vn_preference_option_${smallWindow}"`, 'assert not screen "vn_preference_popup"',
    'assert eval vn_preference_get("windowSize") == "640x360"', 'screenshot "window.png"',
    press(ids.resolution, '_choice'), `assert eval renpy.get_widget("vn_preference_popup", "vn_preference_highlight_${smallWindow}") is not None`, 'screenshot "resolution-selected.png"', 'keysym "K_ESCAPE"', 'assert not screen "vn_preference_popup"',
    press(ids.voice), 'assert screen "voice_settings"', ...bars.map(id => present('voice_settings', id, '_control')),
    'screenshot "voice.png"', press(ids.close), 'assert screen "preferences"',
    press(kind === 'aihong' ? 'ai_settings_buttonback' : 'hl_settings_nav_return'), 'assert screen "main_menu"',
    ...(picture ? [`run Function(vn_unlock, ${JSON.stringify(picture.assetIds[0])})`] : []),
    press(ids.titleGallery), 'assert screen "gallery"', 'screenshot "gallery.png"',
    ...(picture ? [`click id ${JSON.stringify('vn_gallery_' + picture.id)}`, 'assert screen "vn_gallery_image"', 'screenshot "gallery-image.png"', 'keysym "K_ESCAPE"', 'assert not screen "vn_gallery_image"'] : []),
    press(ids.galleryMusic), 'assert screen "music_room"', 'screenshot "music.png"',
    ...(track && trackPath ? [`assert eval ${trackPath} in vn_music_room.filenames`, `run Function(renpy.mark_audio_seen, ${trackPath})`,
      press(ids.music, '_' + track.path.replaceAll('\\', '/')), `pause until eval renpy.music.get_playing(channel="vn_musicroom") == ${trackPath}`,
      `assert eval renpy.music.get_playing(channel="vn_musicroom") == ${trackPath}`, 'screenshot "music-playing.png"'] : []),
    `$ qa_trace("template-coverage", gallery=${JSON.stringify(galleryCoverage)}, music=${JSON.stringify(musicCoverage)})`,
  ];
  return { screenshots, source: `
init -999 python:
    import renpy as _engine
    _engine.safe_mode_checked = True
testsuite global:
    before testcase:
        $ _test.timeout = 25.0
        $ _test.screenshot_directory = "tests/screenshots"
        $ qa_trace("runtime-process", pid=qa_trace_os.getpid(), engine=renpy.version())
    teardown:
        exit
testcase actual_template:
${verification.map(line => '    ' + line).join('\n')}
` };
}
