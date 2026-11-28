import assert from 'node:assert/strict';
import { galleryRuntimeEntries } from '../../src/core/gallery';
import { musicCollectionView } from '../../src/core/music-preview';
import { effectiveUiComponents, effectiveUiTheme, type Project, type UiComponent } from '../../src/core/model';
import { playerFlowEntries } from '../../src/core/player-flow-content';
import { preferenceInfo } from '../../src/core/preferences';
import { projectUiControllersForPlayback } from '../../src/core/ui-controller-project';
import { pageAudioSetting } from '../../src/core/ui-page-media';
import { pythonLiteral as quote } from '../../src/runtime/literals';
import { flowRuntimeTraceSource } from './flow-runtime-verification';
import { renderedScreenTextHelper } from './renpy-screen-test';

type Page = UiComponent['page'];
type Action = NonNullable<UiComponent['action']>;
const widget = (part: UiComponent) => 'vn_component_' + part.id;
const open = (screen: string) => `pause until screen ${quote(screen)}`;
const closed = (screen: string) => `pause until eval (renpy.get_screen(${quote(screen)}) is None)`;
const check = (value: string) => `assert eval (${value})`;
const wait = (value: string) => `pause until eval (${value})`;
const click = (host: string, id: string, horizontal = .5, vertical = .5) => `run Function(qa_lamb_click, ${quote(host)}, ${quote(id)}, ${horizontal}, ${vertical}, _update_screens=False)`;
const trace = (name: string, values: string) => `$ qa_trace(${quote(name)}, ${values})`;
const shot = (name: string) => `screenshot ${quote(name + '.png')}`;
const has = (screen: string, id: string) => `renpy.get_widget(${quote(screen)}, ${quote(id)}) is not None`;
const sensitive = (screen: string, id: string) => `qa_lamb_sensitive(${quote(screen)}, ${quote(id)})`;

function inputs(project: Project) {
  const ui = effectiveUiTheme(projectUiControllersForPlayback(project).ui);
  const parts = effectiveUiComponents(ui);
  const page = (name: Page) => parts.filter(part => part.page === name);
  const one = (name: Page, label: string, predicate: (part: UiComponent) => boolean) => {
    const matches = page(name).filter(predicate);
    assert.equal(matches.length, 1, `${name} 必须有且只有一个${label}，实际为 ${matches.map(part => part.id).join(' / ') || '无'}。`);
    return matches[0];
  };
  const action = (name: Page, value: Action) => one(name, value, part => part.kind === 'button' && part.action === value);
  const kind = (name: Page, value: UiComponent['kind']) => one(name, value, part => part.kind === value);
  for (const name of ['main', 'say', 'choice', 'save', 'preferences', 'history', 'messageBox', 'gallery', 'musicRoom', 'flowchart'] as const) {
    assert.equal(ui.pages?.[name]?.layout, 'custom', `未采用 ${name} 自定义页；不允许用默认页面误报通过。`);
  }
  assert.deepEqual([project.width, project.height], [1920, 1080], '本机原外观验收要求 1920 × 1080 的作品。');
  const actor = kind('main', 'spine');
  assert.ok(actor.spine?.animation === 'idle' && actor.spine.autoplay && actor.spine.loop && actor.spine.scale === .3 && actor.spine.originX === .5 && actor.spine.originY === 1);
  const source = project.assets.find(asset => asset.kind === 'spine' && asset.id === actor.assetId);
  assert.ok(source?.spine?.animations.some(animation => animation.name === 'idle' && animation.duration > 0));
  const passages = project.nodes.filter(node => node.kind === 'passage');
  const opening = passages.find(node => node.id === 'opening') ?? passages.find(node => node.lines.filter(line => !line.silent && line.text).length >= 3);
  assert.ok(opening, '需要三句可点击并可读取历史的起始对白。');
  const [first, second, third] = opening.lines.filter(line => !line.silent && line.text);
  assert.ok(first && second && third, '起始段落至少应有三句有文字的对白。');
  const map = kind('flowchart', 'flowchart'), entries = playerFlowEntries(project, map);
  const mapStart = entries.find(entry => entry.nodeId === project.entryId) ?? entries.find(entry => entry.nodeId === opening.id);
  assert.ok(mapStart && mapStart.nodeId, '当前作品没有可重玩的开场路线。');
  const fork = project.nodes.find(node => node.kind === 'choice');
  assert.ok(fork && fork.choices.length === 2 && fork.choices[0].target !== fork.choices[1].target, '需要两条独立的剧情路线。');
  const unread = entries.find(entry => entry.nodeId === fork.choices[1].target);
  assert.ok(unread?.nodeId, '未游玩的第二分支也应在记忆梳理图中有一个锁定的条目。');
  const slots = kind('save', 'saveSlots').list;
  assert.ok(slots?.columns === 4 && slots.rows === 1 && slots.fixedAutoSlot && slots.pageCount === 10 && slots.date, '存读档必须是固定自动档加每页三个手动档，共十页，日期有独立位置。');
  const opacityOwner = one('say', '跟随玩家不透明度的对白底纹', part => part.style?.playerOpacity === true);
  const backdrop = opacityOwner.kind === 'image' ? opacityOwner : one('say', '对白底纹图片', part => part.kind === 'image' && (part.objectId === opacityOwner.id || part.parentId === opacityOwner.id));
  assert.ok(project.assets.some(asset => asset.kind === 'image' && asset.id === backdrop.assetId), '对白底纹必须引用接收作品的图片。');
  return { ui, page, one, action, kind, actor, first, second, third, opening, map, mapStart, fork, unread, opacityOwner, backdrop };
}

type Inputs = ReturnType<typeof inputs>;
const press = (data: Inputs, page: Page, host: string, action: Action) => click(host, widget(data.action(page, action)));
const startGame = (data: Inputs) => [open('main_menu'), press(data, 'main', 'main_menu', 'start'), `pause until ${quote(data.first.text)}`, check(`vn_current_line == ${quote(data.first.id)}`)];
const nextLine = (line: Inputs['first']) => ['click pos (12, 16)', `pause until ${quote(line.text)}`, check(`vn_current_line == ${quote(line.id)}`)];
const message = (needle: string) => [open('confirm'), check(`${quote(needle)} in renpy.get_screen("confirm").scope["message"]`), check('qa_lamb_has_text("confirm", renpy.get_screen("confirm").scope["message"])')];

function titleAndSettings(project: Project, data: Inputs) {
  const slider = data.one('preferences', '音乐音量滑条', part => part.kind === 'preference' && part.preference === 'musicVolume');
  const actorId = quote(data.actor.id);
  const titleAudio = pageAudioSetting(project, 'ui:main');
  const titleTrack = project.assets.find(asset => asset.id === titleAudio?.setting.assetId && asset.kind === 'audio');
  assert.ok(titleTrack, '标题页必须有采用后可播放的真实配乐。');
  const playingTitle = `renpy.music.get_playing(channel="music") == ${quote(titleTrack.path.replaceAll('\\', '/'))}`;
  const toggle = (key: 'skipAll' | 'voiceSustain', value: boolean) => {
    const part = data.one('preferences', key + '=' + value, item => item.kind === 'button' && item.action === 'setPlayerPreference' && item.preference === key && item.preferenceValue === value);
    return [click('preferences', widget(part)), check(`vn_preference_get(${quote(key)}) == ${quote(value)}`)];
  };
  const defaults = (key: 'musicVolume' | 'skipAll' | 'voiceSustain') => preferenceInfo(project, key).initial;
  const character = project.characters[0];
  assert.ok(character && !data.page('voiceSettings').some(item => item.kind === 'preference' && item.preference === 'characterVolume'), '扩展应保留宿主的原生动态角色音量，而不是写死样品角色。');
  const voiceBarId = 'vn_character_volume_' + character.id, voiceValue = `vn_preference_get("characterVolume", ${quote(character.id)})`;
  return [open('main_menu'), wait(playingTitle), 'move pos (30, 700)', wait(`vn_ui_get(${actorId}, "spineStatus") == "playing"`),
    check(has('main_menu', 'vn_spine_' + data.actor.id)), check(`vn_ui_get(${actorId}, "spineAnimation") == "idle" and vn_ui_get(${actorId}, "spineLoop")`),
    'pause .35', `$ qa_lamb_first_pose = vn_ui_get(${actorId}, "spinePosition")`, shot('01-title-idle-a'), 'pause .92', shot('02-title-idle-b'),
    check(`abs(vn_ui_get(${actorId}, "spinePosition") - qa_lamb_first_pose) > .05`),
    trace('idle', `actor=${actorId}, animation=vn_ui_get(${actorId}, "spineAnimation"), first=qa_lamb_first_pose, second=vn_ui_get(${actorId}, "spinePosition"), start=qa_lamb_rect("main_menu", ${quote(widget(data.action('main', 'start')))})`),
    press(data, 'main', 'main_menu', 'preferences'), open('preferences'), check(playingTitle),
    check('qa_lamb_has_text("preferences", "简体中文") and qa_lamb_has_text("preferences", "作品原声")'),
    check(has('preferences', widget(slider) + '_control')), click('preferences', widget(slider) + '_control', .25), wait('vn_preference_get("musicVolume") < .4'),
    '$ qa_lamb_quiet = vn_preference_get("musicVolume")', click('preferences', widget(slider) + '_control', .78), wait('vn_preference_get("musicVolume") > .6'),
    check('vn_preference_get("musicVolume") - qa_lamb_quiet > .35'), '$ qa_lamb_loud = vn_preference_get("musicVolume")',
    ...toggle('skipAll', Boolean(defaults('skipAll'))), ...toggle('skipAll', !defaults('skipAll')),
    ...toggle('voiceSustain', Boolean(defaults('voiceSustain'))), ...toggle('voiceSustain', !defaults('voiceSustain')),
    trace('settings', 'before=qa_lamb_quiet, after=qa_lamb_loud, mixer=preferences.get_volume("music"), skip=vn_preference_get("skipAll"), voice=vn_preference_get("voiceSustain")'), shot('03-settings'),
    press(data, 'preferences', 'preferences', 'voiceSettings'), open('voice_settings'),
    check(`${has('voice_settings', voiceBarId)} and ${has('voice_settings', 'vn_character_volume_other')} and ${has('voice_settings', 'vn_game_menu_return')}`),
    check(`qa_lamb_has_text("voice_settings", ${quote(character.name)}) and qa_lamb_has_text("voice_settings", "旁白及其他")`),
    '$ qa_lamb_other_voice = vn_preference_get("characterVolume", None)', click('voice_settings', voiceBarId, .23), wait(`${voiceValue} < .4`),
    check('abs(vn_preference_get("characterVolume", None) - qa_lamb_other_voice) < .005'),
    trace('voice-rows', `character=${quote(character.id)}, level=${voiceValue}, narrator=vn_preference_get("characterVolume", None), rendered=vns_test_rendered_texts("voice_settings")`), shot('16-native-voices'),
    click('voice_settings', 'vn_game_menu_return'), open('preferences'),
    press(data, 'preferences', 'preferences', 'return'), open('main_menu'), press(data, 'main', 'main_menu', 'preferences'), open('preferences'),
    check('abs(vn_preference_get("musicVolume") - qa_lamb_loud) < .005'),
    press(data, 'preferences', 'preferences', 'resetPreferences'), ...message('恢复'), press(data, 'messageBox', 'confirm', 'confirmNo'), closed('confirm'),
    check(`abs(vn_preference_get("musicVolume") - qa_lamb_loud) < .005 and vn_preference_get("skipAll") == ${quote(!defaults('skipAll'))} and vn_preference_get("voiceSustain") == ${quote(!defaults('voiceSustain'))}`),
    press(data, 'preferences', 'preferences', 'resetPreferences'), ...message('恢复'), press(data, 'messageBox', 'confirm', 'confirmYes'), closed('confirm'),
    check(`abs(vn_preference_get("musicVolume") - ${quote(defaults('musicVolume'))}) < .005 and vn_preference_get("skipAll") == ${quote(defaults('skipAll'))} and vn_preference_get("voiceSustain") == ${quote(defaults('voiceSustain'))}`),
    trace('settings-restored', 'music=vn_preference_get("musicVolume"), skip=vn_preference_get("skipAll"), voice=vn_preference_get("voiceSustain")'),
    press(data, 'preferences', 'preferences', 'return'), open('main_menu'),
    press(data, 'main', 'main_menu', 'quit'), ...message('退出'), shot('04-confirm-quit'), press(data, 'messageBox', 'confirm', 'confirmNo'), closed('confirm'),
    check('renpy.get_screen("main_menu") is not None')];
}

function dialogueOpacity(data: Inputs) {
  const slider = data.one('preferences', '对白底纹透明度滑条', part => part.kind === 'preference' && part.preference === 'dialogueOpacity');
  const adjust = (heavy: boolean, name: string) => [press(data, 'say', 'say', 'preferences'), open('preferences'),
    click('preferences', widget(slider) + '_control', heavy === Boolean(slider.slider?.reverse) ? .12 : .88),
    wait(`vn_preference_get("dialogueOpacity") ${heavy ? '> .75' : '< .25'}`), press(data, 'preferences', 'preferences', 'return'),
    `pause until ${quote(data.first.text)}`, check(`vn_current_line == ${quote(data.first.id)} and ${has('say', widget(data.opacityOwner))} and ${has('say', widget(data.backdrop))}`),
    'move pos (30, 625)', 'pause .35', trace(name, `line=vn_current_line, opacity=vn_preference_get("dialogueOpacity"), owner=${quote(data.opacityOwner.id)}, image=${quote(data.backdrop.assetId)}, bounds=qa_lamb_rect("say", ${quote(widget(data.backdrop))})`), shot(name)];
  return [...adjust(false, '17-dialogue-light'), ...adjust(true, '18-dialogue-heavy')];
}

function historyAndSaves(data: Inputs) {
  const back = widget(data.action('save', 'return'));
  return [...startGame(data), ...dialogueOpacity(data), ...nextLine(data.second), ...nextLine(data.third), press(data, 'say', 'say', 'history'), open('history'),
    check(`[entry.what for entry in _history_list].index(${quote(data.first.text)}) < [entry.what for entry in _history_list].index(${quote(data.second.text)})`),
    check(`qa_lamb_has_text("history", ${quote(data.first.text)}) and qa_lamb_has_text("history", ${quote(data.second.text)})`),
    trace('history', `entries=[(entry.who, entry.what) for entry in _history_list], rendered=vns_test_rendered_texts("history"), current=vn_current_line`),
    shot('05-history'), press(data, 'history', 'history', 'return'), `pause until ${quote(data.third.text)}`, check(`vn_current_line == ${quote(data.third.id)}`),
    press(data, 'say', 'say', 'save'), open('save'), check('not renpy.can_load("1-1") and not renpy.can_load("2-1")'),
    check('all(renpy.get_widget("save", "vn_file_slot_" + identity) is not None for identity in ("auto", "1", "2", "3")) and renpy.get_widget("save", "vn_file_slot_4") is None'),
    click('save', 'vn_file_page_2'), wait('str(FileCurrentPage()) == "2"'), check(sensitive('save', 'vn_file_slot_1')),
    check('qa_lamb_has_text("save", "No. 4") and qa_lamb_has_text("save", "自动")'), click('save', 'vn_file_slot_1_action'), wait('renpy.can_load("2-1")'),
    check('not renpy.can_load("1-1") and not renpy.can_load("2-2") and renpy.slot_screenshot("2-1") is not None'),
    check('isinstance(renpy.slot_json("2-1"), dict) and bool(FileTime(1, page="2"))'),
    check(`qa_lamb_has_text("save", vn_ui_slot_heading(1, "2")) and ${quote(data.third.text)} in renpy.slot_json("2-1")["vn_ui_excerpt"] and qa_lamb_has_text("save", ${quote(data.third.text)}, True)`),
    check('qa_lamb_slot_date("save")'),
    trace('saved', 'slot="2-1", line=vn_current_line, time=renpy.get_widget("save", "vn_file_slot_1_date").get_all_text(), json=renpy.slot_json("2-1"), bounds=qa_lamb_rect("save", "vn_file_slot_1")'),
    shot('06-save'), click('save', back), closed('save'), `pause until ${quote(data.third.text)}`,
    'click pos (12, 16)', wait(`vn_current_line != ${quote(data.third.id)} and renpy.get_screen("say") is not None`),
    '$ qa_lamb_later = vn_current_line', press(data, 'say', 'say', 'load'), open('load'), click('load', 'vn_file_page_2'),
    wait('str(FileCurrentPage()) == "2"'), check(`${sensitive('load', 'vn_file_slot_1')} and not ${sensitive('load', 'vn_file_slot_2')}`),
    check(`${has('load', 'vn_file_slot_1_action')} and renpy.get_widget("load", "vn_file_slot_2_action") is None`),
    check('qa_lamb_slot_date("load")'),
    shot('07-load'), click('load', 'vn_file_slot_1_action'), ...message('读取'), shot('08-confirm-load'), press(data, 'messageBox', 'confirm', 'confirmNo'), closed('confirm'),
    check('renpy.get_screen("load") is not None and qa_lamb_later == vn_current_line'), click('load', 'vn_file_slot_1_action'), ...message('读取'),
    press(data, 'messageBox', 'confirm', 'confirmYes'), `pause until ${quote(data.third.text)}`, closed('load'), check(`vn_current_node == ${quote(data.opening.id)} and vn_current_line == ${quote(data.third.id)}`),
    trace('restored', 'node=vn_current_node, line=vn_current_line, slot="2-1", rendered=vns_test_rendered_texts("say")'), shot('09-restored')];
}

function routes(data: Inputs) {
  const map = widget(data.map), entry = map + '_' + data.mapStart.id;
  return [...startGame(data), ...nextLine(data.second), press(data, 'say', 'say', 'flowchart'), open('flowchart'),
    check(`${quote(data.opening.id)} in persistent.vn_seen_nodes and ${sensitive('flowchart', entry)}`),
    check(`${quote(data.unread.nodeId)} not in persistent.vn_seen_nodes and not ${sensitive('flowchart', map + '_' + data.unread.id)}`),
    check(`qa_lamb_has_text("flowchart", ${quote(data.mapStart.name)}, True)`),
    click('flowchart', map + '_zoom_in'), wait('qa_lamb_has_text("flowchart", "110%")'), click('flowchart', map + '_zoom_out'), wait('qa_lamb_has_text("flowchart", "100%")'),
    click('flowchart', map + '_locate'), check(sensitive('flowchart', entry)), trace('flowchart', `ids=list(persistent.vn_seen_nodes), entry=${quote(data.mapStart.id)}, texts=vns_test_rendered_texts("flowchart")`),
    shot('10-flowchart'), press(data, 'flowchart', 'flowchart', 'return'), `pause until ${quote(data.second.text)}`, check(`vn_current_line == ${quote(data.second.id)}`),
    press(data, 'say', 'say', 'flowchart'), open('flowchart'), click('flowchart', entry), ...message('重新开始'),
    press(data, 'messageBox', 'confirm', 'confirmYes'), `pause until ${quote(data.first.text)}`, check(`vn_current_node == ${quote(data.opening.id)} and vn_current_line == ${quote(data.first.id)}`),
    trace('replayed', 'node=vn_current_node, line=vn_current_line')];
}

function memoryPages(project: Project, data: Inputs) {
  const gallery = data.kind('gallery', 'galleryGrid'), music = data.kind('musicRoom', 'musicTrackList');
  const cells = (gallery.list?.rows ?? 2) * (gallery.list?.columns ?? 4);
  const entries = galleryRuntimeEntries(project, gallery).slice(0, cells);
  const backgrounds = new Set(data.opening.lines.flatMap(line => line.actions.flatMap(action => action.kind === 'background' ? [action.assetId] : [])));
  assert.equal(backgrounds.size, 2);
  assert.deepEqual(new Set(entries.flatMap(group => group.variants.map(variant => variant.id))), backgrounds, '画像必须是作品开场的两张剧情背景。');
  assert.ok(entries.length === 2 && entries.every(group => group.variants.length && group.variants.every(variant => !variant.unlockWhen)));
  const tracks = musicCollectionView(project, music).entries.map(track => ({ id: track.id, name: track.name, path: track.path.replaceAll('\\', '/') }));
  const played = tracks.find(track => data.first.actions.some(action => action.kind === 'music' && action.assetId === track.id));
  assert.ok(played && tracks.length === 1 && played.id !== pageAudioSetting(project, 'ui:main')?.setting.assetId, '音乐室应只使用接收作品首句实际播放的曲目，而不是扩展标题曲。');
  const staffTitle = data.kind('staff', 'staffRoll').text.split(/\r?\n/).find(line => line.trim());
  assert.ok(staffTitle, '制作名单不能是空页。');
  const identities = quote(entries.map(group => group.id)), chosen = entries[0], chosenWidget = 'vn_gallery_' + chosen.id, trackWidget = widget(music) + '_' + played.path;
  const maxVariants = Math.max(...entries.map(group => group.variants.length));
  const steps = [open('main_menu'), press(data, 'main', 'main_menu', 'gallery'), open('gallery'),
    check(`all(not qa_lamb_sensitive("gallery", "vn_gallery_" + identity) and renpy.get_widget("gallery", "vn_gallery_thumb_" + identity) is None for identity in ${identities})`),
    click('gallery', chosenWidget), 'pause .15', 'assert not screen "vn_gallery_image"',
    trace('gallery-locked', `locked=${identities}, unlocked=list(persistent.vn_unlocks)`), shot('11-gallery-locked'),
    press(data, 'gallery', 'gallery', 'return'), ...startGame(data), 'advance until screen "choice"',
    click('choice', widget(data.kind('choice', 'choiceList')) + '_choice_0'), 'advance until screen "main_menu"',
    press(data, 'main', 'main_menu', 'gallery'), open('gallery'),
    check(`all(qa_lamb_sensitive("gallery", "vn_gallery_" + identity) and renpy.get_widget("gallery", "vn_gallery_thumb_" + identity) is not None for identity in ${identities})`),
    `$ qa_lamb_paths = ${quote(chosen.variants.map(variant => variant.path))}`,
    check(`all(identity in persistent.vn_unlocks for identity in ${quote([...backgrounds])}) and all(renpy.loadable(filename) for filename in qa_lamb_paths)`), shot('12-gallery-open'),
    click('gallery', chosenWidget), open('vn_gallery_image'),
    check('list(renpy.get_screen("vn_gallery_image").scope["paths"]) == qa_lamb_paths and renpy.get_screen("vn_gallery_image").scope["active_variant"] == 0'),
    check(has('vn_gallery_image', 'vn_gallery_full_image')), trace('gallery-detail', `id=${quote(chosen.id)}, paths=list(qa_lamb_paths), unlocked=list(persistent.vn_unlocks)`),
    'move pos (30, 700)', 'pause .25', shot('13-gallery-detail'),
    ...Array.from({ length: maxVariants }, () => ['if screen "vn_gallery_image":', '    ' + click('vn_gallery_image', 'vn_gallery_advance')]).flat(),
    closed('vn_gallery_image'), 'assert screen "gallery"', press(data, 'gallery', 'gallery', 'music'), open('music_room'),
    `$ qa_lamb_track = ${quote(played)}`, check('renpy.music.get_playing(channel="vn_musicroom") is None and vn_music_room.is_unlocked(qa_lamb_track["path"])'),
    check(`${sensitive('music_room', trackWidget)} and qa_lamb_has_text("music_room", qa_lamb_track["name"]) and renpy.seen_audio(qa_lamb_track["path"])`),
    click('music_room', trackWidget), wait('renpy.music.get_playing(channel="vn_musicroom") == qa_lamb_track["path"]'),
    check('not renpy.music.get_pause(channel="vn_musicroom") and renpy.loadable(qa_lamb_track["path"])'),
    trace('music', 'id=qa_lamb_track["id"], title=qa_lamb_track["name"], expected=qa_lamb_track["path"], playing=renpy.music.get_playing(channel="vn_musicroom"), paused=renpy.music.get_pause(channel="vn_musicroom")'),
    shot('14-music'), press(data, 'musicRoom', 'music_room', 'gallery'), open('gallery'), wait('renpy.music.get_playing(channel="vn_musicroom") is None'),
    check('renpy.get_screen("music_room") is None'), press(data, 'gallery', 'gallery', 'staff'), open('staff_roll'), check(`qa_lamb_has_text("staff_roll", ${quote(staffTitle)}, True)`), shot('15-staff'),
    press(data, 'staff', 'staff_roll', 'return'), open('main_menu'), check('renpy.get_screen("staff_roll") is None')];
  return { steps, traces: ['gallery-locked', 'gallery-detail', 'music'], scope: { visibleGallery: entries.map(group => group.id), music: played, route: data.fork.choices[0].text } };
}

const nativeHelpers = `${renderedScreenTextHelper}
init -999 python:
    import renpy as qa_lamb_engine
    qa_lamb_engine.safe_mode_checked = True

init python:
    def qa_lamb_rect(host, identity):
        item = renpy.get_widget(host, identity)
        box = renpy.test.testfocus.focus_from_displayable(item) if item is not None else None
        if box is None or box.x is None or not box.w or not box.h:
            raise AssertionError("screen %s did not draw widget %s" % (host, identity))
        return [int(value) for value in (box.x, box.y, box.w, box.h)]

    def qa_lamb_click(host, identity, fraction_x=.5, fraction_y=.5):
        left, top, width, height = qa_lamb_rect(host, identity)
        horizontal, vertical = left + int(fraction_x * (width - 1)), top + int(fraction_y * (height - 1))
        if not (0 <= horizontal < config.screen_width and 0 <= vertical < config.screen_height):
            raise AssertionError("widget %s is outside %s: %s" % (identity, host, (left, top, width, height)))
        renpy.test.testmouse.click_mouse(1, horizontal, vertical)

    def qa_lamb_sensitive(host, identity):
        item = renpy.get_widget(host, identity)
        if item is None:
            raise AssertionError("widget %s missing from %s" % (identity, host))
        return item.is_sensitive()

    def qa_lamb_has_text(host, text, partial=False):
        for entry in vns_test_rendered_texts(host):
            plain = renpy.filter_text_tags(entry, allow=[])
            if (text in plain if partial else text == plain):
                return True
        return False

    def qa_lamb_slot_date(host):
        expected = FileTime(1, page="2", format="%Y/%m/%d %H:%M:%S", empty="")
        date = renpy.get_widget(host, "vn_file_slot_1_date")
        return bool(expected) and date is not None and date.get_all_text() == expected and qa_lamb_has_text(host, expected) and renpy.get_widget(host, "vn_file_slot_2_date") is None
`;

export function hungryLambNativeCases(project: Project, output: string) {
  const data = inputs(project);
  const memories = memoryPages(project, data);
  const tests = { lamb_01_art_and_music: memories.steps, lamb_02_title_idle_settings_confirm: titleAndSettings(project, data), lamb_03_actual_history_save_load: historyAndSaves(data), lamb_04_story_map_replay: routes(data) };
  const lines = Object.entries(tests).map(([name, steps]) => `testcase ${name}:\n${steps.map(step => '    ' + step).join('\n')}`);
  const source = `${flowRuntimeTraceSource(output)}\n${nativeHelpers}\ntestsuite global:
    before testcase:
        $ _test.timeout = 22.0
        $ _test.transition_timeout = .15
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
        $ preferences.transitions = 0
        $ preferences.afm_enable = False
        $ qa_trace("engine", pid=qa_trace_os.getpid(), version=renpy.version_string, savedir=config.savedir)
        if not screen "main_menu":
            if eval main_menu:
                run VnUiMenu("main_menu")
            else:
                run MainMenu(confirm=False, save=False)
            pause until screen "main_menu"
    teardown:
        exit

${lines.join('\n\n')}\n`;
  return { cases: lines.length, source, traces: ['idle', 'settings', 'voice-rows', 'settings-restored', '17-dialogue-light', '18-dialogue-heavy', 'history', 'saved', 'restored', 'flowchart', 'replayed', ...memories.traces],
    shots: Object.values(tests).flat().flatMap(step => /^screenshot "([^"/]+)\.png"$/.exec(step)?.[1] ?? []),
    scope: { story: project.name, opening: data.opening.id, realLines: [data.first.id, data.second.id, data.third.id], flowStart: data.mapStart.id, memories: memories.scope } };
}
