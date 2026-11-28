import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { createProject, declaredUiComponents, type UiComponent } from '../src/core/model';
import { uiProperties, uiPropertyDefaults } from '../src/core/ui-properties';
import { pythonLiteral } from '../src/runtime/literals';
import { createUiLayoutRuntime } from '../src/runtime/ui-layout-runtime';
import { createUiPageMediaRuntime } from '../src/runtime/ui-page-media-runtime';
import { compileProject } from '../src/runtime/compiler';
import { createUiRuntime } from '../src/runtime/ui-runtime';
import { createUiVideoRuntime } from '../src/runtime/ui-video-runtime';

function pythonFunction(source: string, name: string) {
  const lines = source.split('\n'), start = lines.findIndex(line => line.startsWith('    def ' + name + '('));
  assert.ok(start >= 0, '缺少实际运行时函数：' + name);
  let end = start + 1;
  while (end < lines.length && (!lines[end].trim() || lines[end].startsWith('        '))) end++;
  return lines.slice(start, end).map(line => line.slice(4)).join('\n');
}

function runRuntime(body: string) {
  const runtime = createUiPageMediaRuntime(createProject('页面音乐通道别名')).split('\n').map(line => line.startsWith('    ') ? line.slice(4) : line).join('\n');
  const script = `
import copy
from contextlib import nullcontext
from types import SimpleNamespace as NS

class MusicContext(NS):
    pause = False
    pan = 0
    pan_time = None
    def copy(self):
        return copy.copy(self)

class Channel:
    def __init__(self, name):
        self.name = name
        self.last_changed = 0
        self._number = None
    def get_context(self):
        return renpy.game.context().music[self.name]
    def enqueue(self, filenames, *args, **kwargs): pass
    def copy_context(self):
        execution = renpy.game.context()
        context = self.get_context().copy()
        execution.music = {**execution.music, self.name: context}
        return context

serial = 0
def next_serial():
    global serial
    serial += 1
    return serial
def play(filename, channel="music", loop=False, relative_volume=1, **kwargs):
    context = audio.get_channel(channel).copy_context()
    audio.get_channel(channel).enqueue(filename if isinstance(filename, list) else [filename])
    context.path = filename[0] if isinstance(filename, list) else filename
    context.loop = list(filename) if isinstance(filename, list) else [filename] if loop else []
    context.last_relative_volume = relative_volume
    context.last_changed = next_serial()
    audio.get_channel(channel).last_changed = context.last_changed
def stop(channel="music", **kwargs):
    play(None, channel=channel)
def set_volume(volume, delay=0, channel="music"):
    context = audio.get_channel(channel).get_context()
    context.secondary_volume = volume
    context.secondary_volume_time = next_serial()
def set_pause(paused, channel="music"):
    audio.get_channel(channel).copy_context().pause = paused
def context_for(channel):
    return audio.get_channel(channel).get_context()
def reset(channel_name):
    global music_channel, vn_ui_page_audio_records, vn_ui_page_audio_retained, vn_ui_page_audio_requests
    music_channel = Channel(channel_name)
    previous = MusicContext(last_changed=next_serial(), secondary_volume=.7, secondary_volume_time=next_serial(),
        last_relative_volume=1, path="old.ogg", loop=["old.ogg"], pause=False)
    parent = NS(info=object(), music={channel_name: previous, "extra": object()})
    child = NS(info=object(), music=dict(parent.music))
    renpy.game.contexts = [parent, child]
    renpy.game.after_rollback = False
    renpy.game.log.current = object()
    music_channel.last_changed = previous.last_changed
    vn_ui_page_audio_records = []
    vn_ui_page_audio_retained = None
    vn_ui_page_audio_requests = {}
    return parent, child, previous

audio = NS(lock=nullcontext(), pcm_ok=False, get_channel=lambda channel: music_channel)
renpy = NS(audio=NS(audio=audio), game=NS(contexts=[], context=lambda: renpy.game.contexts[-1], after_rollback=False, log=NS(current=object())),
    context=lambda: renpy.game.context().info, retain_after_load=lambda: None,
    music=NS(play=play, stop=stop, set_volume=set_volume, set_pause=set_pause, get_pause=lambda channel: context_for(channel).pause,
        get_playing=lambda channel: context_for(channel).path, get_pos=lambda channel: 0, get_loop=lambda channel: context_for(channel).loop))
config = NS(interact_callbacks=[], periodic_callbacks=[], after_load_callbacks=[])
vn_ui_page_audio_records = []
vn_ui_page_audio_retained = None
vn_ui_page_audio_requests = {}
${runtime}
${body}
`;
  const python = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(python, ['-I', '-B', '-'], { input: script, encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stdout + result.stderr);
}

test('页面音乐按实际通道键恢复父菜单，数字别名和重新注册名保留音量与脚本所有权', () => {
  runRuntime(`
for channel_name in (7, "music", "registered_music"):
    for close_mode in ("restore", "stop", "keep"):
        for takeover in ("none", "child_volume", "child_track", "child_pause", "parent_volume", "parent_track", "parent_both", "parent_pause", "parent_pan"):
            parent, child, previous = reset(channel_name)
            parent_map = parent.music
            extra = parent.music["extra"]
            vn_ui_page_audio_definitions["menu"] = dict(path="page.ogg", volume=.6, loop=True, fadeIn=0, fadeOut=0, onClose=close_mode)
            vn_ui_page_audio_show("menu", "native")
            record = vn_ui_page_audio_records[0]
            assert len(record["parents"]) == 1
            assert record["parents"][0]["owner"] is parent.info
            assert parent.music is parent_map and parent.music[channel_name] is previous
            assert previous.path == "old.ogg" and previous.secondary_volume == .7
            if takeover == "child_volume":
                set_volume(.23)
            elif takeover == "child_track":
                play("script.ogg", loop=True)
                set_volume(.19)
            elif takeover == "child_pause":
                set_pause(True)
            elif takeover.startswith("parent_"):
                changed = previous.copy()
                parent.music = {**parent.music, channel_name: changed}
                if takeover in ("parent_track", "parent_both"):
                    changed.path = "parent_script.ogg"
                    changed.last_changed = next_serial()
                if takeover in ("parent_volume", "parent_both"):
                    changed.secondary_volume = .31
                    changed.secondary_volume_time = next_serial()
                if takeover == "parent_pause":
                    changed.pause = True
                if takeover == "parent_pan":
                    changed.pan, changed.pan_time = .8, next_serial()
            vn_ui_page_audio_end("menu", "native")
            expected_path = "old.ogg" if close_mode == "restore" else None if close_mode == "stop" else "<volume 0.6>page.ogg"
            expected_volume = 1 if close_mode == "keep" else .7
            if takeover == "child_volume":
                expected_volume = .23
            elif takeover == "child_track":
                expected_path, expected_volume = "script.ogg", .19
            elif takeover in ("parent_track", "parent_both"):
                expected_path = "parent_script.ogg"
            if takeover in ("parent_volume", "parent_both"):
                expected_volume = .31
            restored = parent.music[channel_name]
            assert restored.path == expected_path, (channel_name, close_mode, takeover, restored.path, expected_path)
            assert restored.secondary_volume == expected_volume, (channel_name, close_mode, takeover, restored.secondary_volume, expected_volume)
            assert restored.pause == (takeover in ("child_pause", "parent_pause")), (channel_name, close_mode, takeover, restored.pause)
            assert restored.pan == (.8 if takeover == "parent_pan" else 0)
            assert not vn_ui_page_audio_records
            assert set(parent.music) == {channel_name, "extra"} and parent.music["extra"] is extra
`);
});

test('页面音乐读档同步按实际键替换共享上下文并重接序号，保留其他轨道', () => {
  runRuntime(`
for channel_name in (7, "music", "registered_music"):
    parent, child, previous = reset(channel_name)
    previous.vn_page_audio = dict(path="saved.ogg", loop=["saved.ogg"], position=0, relative=1, serial=previous.last_changed)
    old_serial = previous.last_changed
    extra = parent.music["extra"]
    vn_ui_page_audio_records = [dict(serial=old_serial, parents=[dict(owner=parent.info, serial=old_serial)])]
    music_channel.last_changed = -1
    vn_ui_page_audio_sync()
    restored = child.music[channel_name]
    assert restored is parent.music[channel_name] and restored is not previous
    assert restored.path == "saved.ogg" and restored.secondary_volume == .7
    assert restored.last_changed != old_serial
    assert vn_ui_page_audio_records[0]["serial"] == restored.last_changed
    assert vn_ui_page_audio_records[0]["parents"][0]["serial"] == restored.last_changed
    assert set(parent.music) == {channel_name, "extra"} and parent.music["extra"] is extra
    assert set(child.music) == {channel_name, "extra"} and child.music["extra"] is extra
`);
});

test('音乐只随启用释放；停用期间读档重接序号，嵌套与剧本接管不会被抢回', () => {
  runRuntime(`
parent, child, before = reset("music")
enabled = {"background": False, "popup": True}
def vn_ui_component_active(component_id): return enabled[component_id]
def toggle(component_id, value):
    enabled[component_id] = value
    vn_ui_page_audio_components_changed({component_id})
vn_ui_page_audio_definitions = {name: dict(componentId=name, path=name + ".ogg", volume=1, loop=True, fadeIn=0, fadeOut=0, onClose="restore") for name in enabled}
vn_ui_page_audio_show("background", 1)
assert not vn_ui_page_audio_records and context_for("music").path == "old.ogg"
toggle("background", True)
assert context_for("music").path == "background.ogg"
vn_ui_page_audio_show("popup", 2)
toggle("background", False)
toggle("background", True)
assert context_for("music").path == "popup.ogg" and len(vn_ui_page_audio_records) == 1
vn_ui_page_audio_end("popup", 2)
assert context_for("music").path == "background.ogg"
toggle("background", False)
assert context_for("music").path == "old.ogg"
saved_serial = context_for("music").last_changed
music_channel.last_changed = -1
vn_ui_page_audio_after_load()
assert context_for("music").last_changed != saved_serial
assert vn_ui_page_audio_requests["background", 1]["serial"] == context_for("music").last_changed
toggle("background", True)
assert context_for("music").path == "background.ogg" and len(vn_ui_page_audio_records) == 1
play("script.ogg", loop=True)
toggle("background", False)
toggle("background", True)
vn_ui_page_audio_show("background", 1)
assert context_for("music").path == "script.ogg" and not vn_ui_page_audio_records
vn_ui_page_audio_clear()
assert not vn_ui_page_audio_requests and context_for("music").path == "script.ogg"
`);
});

test('页面音效按有效启用回退，忽略显示，停止所有者时不打断其他来源播放的相同文件', () => {
  runRuntime(`
parent, child, before = reset("vn_ui_feedback")
vn_ui_page_sounds = {"menu": dict(componentId="sound", owned=["clickSound", "hoverSound"], enabled={"clickSound": "shared", "hoverSound": ""}, fallback={"clickSound": "fallback", "hoverSound": "shared"})}
vn_ui_inherited_sounds = {"button": ("hoverSound", "clickSound"), "own_button": ()}
vn_ui_component_pages = {"button": "menu", "own_button": "menu"}
vn_ui_overrides = {}
visible, active = {"sound": False}, {"sound": True}
def vn_ui_component_active(identity): return active[identity]
def vn_bp_optional_asset(identity, kind): return identity + ".ogg" if identity else None
def vn_ui_property_control(*args): return None
renpy.play = play
vn_ui_install_feedback_channel()
vn_ui_install_feedback_channel()
options = {"clickSoundPath": "own.ogg", "hoverSoundPath": None, "rows": 2}
selected = vn_ui_page_sound_options(options, "menu", "button")
assert selected["clickSoundPath"] == "shared.ogg" and selected["clickSoundPath"].owners == ("button", "sound") and selected["hoverSoundPath"] is None
assert options["clickSoundPath"] == "own.ogg" and vn_ui_page_sound_options(options, "menu", "own_button") == options
play(selected["clickSoundPath"], channel="vn_ui_feedback")
vn_ui_feedback_disable({"sound"})
assert context_for("vn_ui_feedback").path is None
vn_ui_feedback_play("shared.ogg", "own_button", "clickSound")
vn_ui_feedback_disable({"sound"})
assert context_for("vn_ui_feedback").path == "shared.ogg"
vn_ui_feedback_disable({"own_button"})
assert context_for("vn_ui_feedback").path is None
play(selected["clickSoundPath"], channel="vn_ui_feedback")
play("shared.ogg", channel="vn_ui_feedback")
vn_ui_feedback_disable({"button", "sound"})
assert context_for("vn_ui_feedback").path == "shared.ogg"
active["sound"] = False
fallback = vn_ui_page_sound_options({}, "menu", "button")
assert fallback["clickSoundPath"] == "fallback.ogg" and fallback["clickSoundPath"].owners == ("button",)
assert vn_ui_page_sound_path("menu", "hoverSound") == "shared.ogg"
`);
});

test('系统、自定义和继承页的媒体附件可独立启用，仅视觉提示有显示属性，均不进入画面布局', () => {
  const component = (id: string, page: UiComponent['page'], patch: Partial<UiComponent> = {}): UiComponent => ({ id, page, kind: 'panel', text: '', x: 0, y: 0, width: .5, height: .5, ...patch });
  const audio: UiComponent['pageAudio'] = { version: 1, loop: true, volume: .4, fadeIn: 0, fadeOut: 0, onClose: 'restore' };
  const project = createProject('媒体附件与画面布局');
  project.ui.components = [
    component('main_root', 'main', { objectRoot: true, layout: { version: 1, flow: 'vertical', paddingLeft: 20, gap: 8 } }),
    component('main_video', 'main', { kind: 'video', objectId: 'main_root' }),
    component('main_audio', 'main', { objectId: 'main_root', pageAudio: audio }),
    component('say_root', 'say', { objectRoot: true }),
    component('say_spine', 'say', { kind: 'spine', objectId: 'say_root' }),
    component('say_text', 'say', { kind: 'text', objectId: 'say_root' }),
    component('say_cue', 'say', { objectId: 'say_root', dialogueIndicator: { version: 1, targetId: 'say_text' } }),
    component('empty_root', 'main', { objectRoot: true }),
  ];
  project.ui.customPages = [{ id: 'custom_media', name: '带媒体的自定义页', modal: false, background: '#000000', components: [
    component('custom_root', 'custom', { objectRoot: true }),
    component('custom_video', 'custom', { kind: 'video', objectId: 'custom_root' }),
    component('custom_spine', 'custom', { kind: 'spine', objectId: 'custom_root' }),
    component('custom_audio', 'custom', { objectId: 'custom_root', pageAudio: audio }),
  ] }];
  project.ui.instances = [
    { id: 'variant', name: '继承父方案', components: [{ ...project.ui.components[0], width: .75 }] },
    { id: 'derived', name: '派生方案', baseUiId: 'variant', components: [
      component('derived_root', 'main', { objectRoot: true }),
      component('derived_video', 'main', { kind: 'video', objectId: 'derived_root' }),
    ] },
    { id: 'inactive', name: '非活动方案', components: [
      component('inactive_root', 'preferences', { objectRoot: true }),
      component('inactive_audio', 'preferences', { objectId: 'inactive_root', pageAudio: audio }),
    ] },
  ];
  for (const active of [undefined, 'derived']) {
    project.ui.activeInstanceId = active;
    const declared = declaredUiComponents(project);
    const media = declared.filter(item => item.pageAudio || item.dialogueIndicator).map(item => item.id);
    const defaults = uiPropertyDefaults(project, declared);
    const pages = Object.fromEntries(declared.map(item => [item.id, item.page === 'custom' ? 'custom_media' : 'ui:' + item.page]));
    const baseline = structuredClone(project);
    baseline.ui.components = baseline.ui.components.filter(item => !item.pageAudio && !item.dialogueIndicator);
    for (const instance of baseline.ui.instances ?? []) instance.components = instance.components.filter(item => !item.pageAudio && !item.dialogueIndicator);
    for (const page of baseline.ui.customPages) page.components = page.components.filter(item => !item.pageAudio && !item.dialogueIndicator);
    const dedent = (source: string) => source.split('\n').map(line => line.startsWith('    ') ? line.slice(4) : line).join('\n');
    runRuntime(`
${dedent(createUiLayoutRuntime(project))}
vn_ui_defaults = ${pythonLiteral(defaults)}
vn_ui_allowed_properties = {identity: frozenset(properties) for identity, properties in vn_ui_defaults.items()}
vn_ui_property_types = ${pythonLiteral(Object.fromEntries(Object.entries(uiProperties).map(([name, definition]) => [name, definition.type])))}
vn_ui_component_pages = ${pythonLiteral(pages)}
vn_ui_controls, vn_ui_overrides, vn_ui_property_fallbacks, vn_ui_asset_bindings, vn_ui_text_bindings = {}, {}, {}, {}, {}
vn_ui_conditions = {identity: {} for identity in vn_ui_defaults}
def vn_ui_controller_page_display(*args): return None
def vn_ui_property_control(*args): return None
${pythonFunction(createUiRuntime(project), 'vn_ui_get')}
${pythonFunction(createUiVideoRuntime(project), 'vn_ui_video_visible')}
def vn_bp_task_alive(task): return True
def vn_ui_image_visible(component_id, get=None): return True
def vn_ui_visible_page_order(): return list(vn_ui_layout_pages)
for identity in ${pythonLiteral(media)}:
    assert identity not in vn_ui_layout_meta and identity not in vn_ui_parents
    assert all(identity not in identities for identities in vn_ui_layout_pages.values())
    assert vn_ui_get(identity, "active") is True
    if identity == "say_cue":
        assert vn_ui_get(identity, "visible") is True
    for property in (["width"] if identity == "say_cue" else ["width", "visible"]):
        try:
            vn_ui_get(identity, property)
        except Exception as error:
            assert "不支持所选属性" in str(error)
        else:
            raise AssertionError("media received an unsupported property: " + property)
rows = vn_ui_layout_resolve()
assert "main_root" in rows and "say_root" in rows and "custom_root" in rows and "empty_root" in rows
assert "inactive_root" not in rows and "inactive_root" in vn_ui_layout_meta
assert ("derived_root" in rows) == ${pythonLiteral(!!active)}
assert rows["main_video"]["width"] == ${active ? 960 : 640}
assert rows["main_video"]["width"] == rows["main_root"]["width"]
assert vn_ui_video_visible("main_video", dict(page="ui:main"))
assert vn_ui_video_visible("custom_video", dict(page="custom_media"))
requests = [("main_video",), ("say_spine",), ("custom_video", "custom_spine")]
captured = []
for identities in requests:
    resolved = vn_ui_layout_for_components(identities)
    assert all(identity in resolved for identity in identities)
    assert all(not resolved[identity]["clippedOut"] for identity in identities)
    assert not set(resolved).intersection(${pythonLiteral(media)})
    assert all(vn_ui_component_pages[identity] == vn_ui_component_pages[identities[0]] for identity in resolved)
    captured.append(resolved)
${dedent(createUiLayoutRuntime(baseline))}
assert vn_ui_layout_resolve() == rows
assert [vn_ui_layout_for_components(identities) for identities in requests] == captured
`);
  }
});

test('蓝图回调按真实通道收集音乐音效与额外轨道，回写保留父层独立接管和配音', () => {
  const compiled = compileProject(createProject('蓝图音频交接'));
  const story = compiled.files['game/story.rpy'];
  assert.match(story, /vn_ui_audio_changes\.update\(vn_ui_blueprint_audio_collect\(vn_ui_audio_before\)\)/);
  assert.match(story, /vn_ui_blueprint_audio_restore\(parents, audio_changes\)/);
  runRuntime(`
${pythonFunction(story, 'vn_ui_blueprint_audio_collect')}
${pythonFunction(story, 'vn_ui_blueprint_audio_restore')}
for mapping in (dict(music=7, sound=0, ambient="ambient", voice=2), dict(music="registered_music", sound="registered_sound", ambient="registered_ambient", voice="registered_voice")):
    mapping.update(vn_music_track_2="vn_music_track_2", vn_music_track_11="vn_music_track_11")
    audio.get_channel = lambda name: NS(name=mapping[name])
    vn_bgm_extra_channels = ["vn_music_track_2", "vn_music_track_11"]
    keys = set(mapping.values()) | {"video", "unrelated"}
    allowed = {mapping[name] for name in ["music", "sound", "ambient"] + vn_bgm_extra_channels}
    for takeover in ("none", "track", "volume", "both", "pause", "pan", "all"):
        original = {key: MusicContext(path=str(key) + ".ogg", last_changed=next_serial(), secondary_volume=.7, secondary_volume_time=next_serial()) for key in keys}
        parent = NS(music=dict(original))
        menu = NS(music=dict(original))
        before = [(context, {key: (value.last_changed, value.secondary_volume_time, value.pause, value.pan_time) for key, value in context.music.items()}) for context in (parent, menu)]
        callback = NS(music={key: MusicContext(path="new-" + str(key), last_changed=next_serial(), secondary_volume=.2, secondary_volume_time=next_serial()) for key in keys})
        renpy.game.contexts = [parent, menu, callback]
        changes = vn_ui_blueprint_audio_collect(original)
        assert set(changes) == allowed
        track_key = mapping["music"]
        if takeover != "none":
            changed = original[track_key].copy()
            parent.music[track_key] = changed
            if takeover in ("track", "both", "all"):
                changed.path, changed.last_changed = "parent-independent.ogg", next_serial()
            if takeover in ("volume", "both", "all"):
                changed.secondary_volume, changed.secondary_volume_time = .31, next_serial()
            if takeover in ("pause", "all"):
                changed.pause = True
            if takeover in ("pan", "all"):
                changed.pan, changed.pan_time = .8, next_serial()
        vn_ui_blueprint_audio_restore(before, changes)
        for context in (parent, menu):
            assert set(context.music) == keys
            for key in keys - allowed:
                assert context.music[key] is original[key]
            for key in allowed:
                expected_path = "parent-independent.ogg" if context is parent and key == track_key and takeover in ("track", "both", "all") else callback.music[key].path
                expected_volume = .31 if context is parent and key == track_key and takeover in ("volume", "both", "all") else .2
                assert context.music[key].path == expected_path, (mapping, takeover, key)
                assert context.music[key].secondary_volume == expected_volume, (mapping, takeover, key)
                assert context.music[key].pause == (context is parent and key == track_key and takeover in ("pause", "all"))
                assert context.music[key].pan == (.8 if context is parent and key == track_key and takeover in ("pan", "all") else 0)
        callback.music = dict(original)
        assert not vn_ui_blueprint_audio_collect(original)
        created = MusicContext(path="new-track.ogg", last_changed=next_serial(), secondary_volume=.5, secondary_volume_time=next_serial())
        absent = NS(music={})
        vn_ui_blueprint_audio_restore([(absent, {})], {track_key: created})
        assert absent.music[track_key] is created
        independently_created = NS(music={track_key: original[track_key]})
        vn_ui_blueprint_audio_restore([(independently_created, {})], {track_key: created})
        assert independently_created.music[track_key] is original[track_key]
`);
});

test('同句读档恢复保留的待播放或已结束音乐，不用旧组件覆盖脚本接管；普通回滚与旧作品保持原行为', () => {
  runRuntime(`
assert config.after_load_callbacks == [] and config.periodic_callbacks == []
for channel_name in (7, "registered_music"):
    for saved_kind in ("pending", "ended", "takeover"):
        parent, child, checkpoint = reset(channel_name)
        renpy.game.contexts = [parent]
        vn_ui_page_audio_definitions["page"] = dict(path="short.ogg", volume=.4, loop=False, fadeIn=.1, fadeOut=1.2, onClose="restore")
        vn_ui_page_audio_show("page", "saved")
        retained_context = parent.music[channel_name]
        if saved_kind == "ended":
            retained_context.vn_page_audio = dict(retained_context.vn_page_audio, path=None, ended=True, started=True)
            retained_context.path = None
        elif saved_kind == "takeover":
            play("script.ogg", loop=True)
            set_volume(.19)
            set_pause(True)
            vn_ui_page_audio_sample()
            retained_context = parent.music[channel_name]
        assert vn_ui_page_audio_retained["context"] is retained_context
        saved = copy.deepcopy(dict(info=parent.info, retained=vn_ui_page_audio_retained, records=vn_ui_page_audio_records, checkpoint=checkpoint))
        restored_root = NS(info=saved["info"], music={channel_name: saved["checkpoint"], "extra": object()})
        extra = restored_root.music["extra"]
        renpy.game.contexts = [restored_root]
        renpy.game.after_rollback = True
        renpy.game.log.current = object()
        music_channel.last_changed = next_serial()
        vn_ui_page_audio_retained = saved["retained"]
        vn_ui_page_audio_records = saved["records"]
        assert vn_ui_page_audio_state(restored_root.music[channel_name]) is None
        vn_ui_page_audio_sync()
        assert restored_root.music[channel_name] is saved["checkpoint"]
        vn_ui_page_audio_after_load()
        restored = restored_root.music[channel_name]
        assert restored_root.music["extra"] is extra and set(restored_root.music) == {channel_name, "extra"}
        if saved_kind == "takeover":
            assert restored.path == "script.ogg" and restored.secondary_volume == .19 and restored.pause
            assert vn_ui_page_audio_state(restored) is None
            vn_ui_page_audio_end("page", "saved")
            assert restored_root.music[channel_name].path == "script.ogg"
        else:
            assert restored.path == (None if saved_kind == "ended" else "<volume 0.4>short.ogg")
            assert restored.secondary_volume == 1 and not restored.loop
            assert vn_ui_page_audio_records[0]["serial"] == restored.last_changed
            assert vn_ui_page_audio_state(restored)["ended"] == (saved_kind == "ended")
            serial_after_load = restored.last_changed
            vn_ui_page_audio_sync()
            assert restored_root.music[channel_name].last_changed == serial_after_load
        assert saved["checkpoint"].path == "old.ogg"
    for incompatible in ("owner", "channel"):
        parent, child, checkpoint = reset(channel_name)
        renpy.game.contexts = [parent]
        alternate = checkpoint.copy()
        alternate.path = "unrelated.ogg"
        vn_ui_page_audio_retained = dict(owner=object() if incompatible == "owner" else parent.info,
            channel="different-channel" if incompatible == "channel" else channel_name, context=alternate)
        vn_ui_page_audio_after_load()
        assert parent.music[channel_name] is checkpoint
`);
});

test('蓝图只修改暂停或声像时仍可交接，父层已独立修改曲目与音量不被覆盖', () => {
  const story = compileProject(createProject('独立音频控制')).files['game/story.rpy'];
  runRuntime(`
${pythonFunction(story, 'vn_ui_blueprint_audio_restore')}
for channel_name in (7, "registered_music"):
    original = MusicContext(path="old.ogg", last_changed=1, secondary_volume=.7, secondary_volume_time=2, pause=False, pan=0, pan_time=None)
    source = original.copy()
    source.pause, source.pan, source.pan_time = True, -.5, 3
    independent = original.copy()
    independent.path, independent.last_changed = "independent.ogg", 4
    independent.secondary_volume, independent.secondary_volume_time = .31, 5
    parent = NS(music={channel_name: independent})
    vn_ui_blueprint_audio_restore([(parent, {channel_name: (1, 2, False, None)})], {channel_name: source})
    restored = parent.music[channel_name]
    assert restored.path == "independent.ogg" and restored.secondary_volume == .31
    assert restored.pause and restored.pan == -.5 and restored.pan_time == 3
`);
});
