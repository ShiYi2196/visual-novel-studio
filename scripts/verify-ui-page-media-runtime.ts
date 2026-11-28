import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { createProject, type Project } from '../src/core/model';
import { blueprintFromPerformance } from '../src/core/blueprint-authoring';
import { addUiObjectPageMedia, insertUiObject } from '../src/core/ui-objects';
import { buildProject, runRenpy } from '../src/runtime/service';
import { flowRuntimeOutput, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (process.env.VNS_INSTALLED_EXE) throw new Error('页面媒体组件验收只使用隔离开发游戏。');
const output = flowRuntimeOutput('ui-page-media'), scratch = path.join(output, 'scratch');
const source = path.join(scratch, 'source'), sdk = process.env.VNS_RENPY_SDK ?? 'E:/Tools/renpy-8.5.3-sdk';
const previousSaves = process.env.RENPY_PATH_TO_SAVES;
const runs: Record<string, unknown>[] = [], evidenceErrors: { operation: string; error: string }[] = [];
const report: Record<string, unknown> = { status: 'running', runs, evidenceErrors };
const first = '页面音乐与对白提示验收。', second = '音乐应跨过这一句继续播放。', third = '这句话直接显示在屏幕上。', fourth = '重新使用对象上的台词组件。';
type Mode = 'components' | 'silent' | 'legacy' | 'native_restore' | 'native_stop' | 'native_keep' | 'dialogue' | 'fade' | 'disabled';
const modes: Mode[] = ['components', 'silent', 'legacy', 'native_restore', 'native_stop', 'native_keep', 'dialogue', 'fade', 'disabled'];
const onlyMode = process.env.VNS_PAGE_MEDIA_MODE;
if (onlyMode && !modes.includes(onlyMode as Mode)) throw new Error('无效页面媒体验收模式：' + onlyMode);
report.scope = onlyMode ? { mode: onlyMode } : 'complete';

async function preserveEvidence<Value>(operation: string, action: () => Promise<Value>): Promise<Value> {
  try { return await action(); }
  catch (error) { evidenceErrors.push({ operation, error: String(error) }); throw error; }
}

async function preserveScreenshots(game: string, destination: string) {
  for (const relative of ['tests/screenshots', 'game/tests/screenshots']) {
    const directory = path.join(game, relative);
    const found = await fs.stat(directory).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; });
    if (found?.isDirectory()) await fs.cp(directory, destination, { recursive: true });
  }
}

function wave(frequency: number, duration = 30) {
  const rate = 8000, samples = rate * duration, bytes = Buffer.alloc(44 + samples * 2);
  bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22); bytes.writeUInt32LE(rate, 24); bytes.writeUInt32LE(rate * 2, 28);
  bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(samples * 2, 40);
  for (let sample = 0; sample < samples; sample++) bytes.writeInt16LE(Math.round(Math.sin(sample * Math.PI * 2 * frequency / rate) * 300), 44 + sample * 2);
  return bytes;
}

function fixture(mode: Mode): Project {
  const project = createProject('页面媒体组件实机'); project.id = 'qa_page_media_' + mode;
  project.ui.components = []; project.ui.pages = { say: { layout: 'custom', showQuickMenu: false } }; project.ui.menuShortcutPage = 'preferences';
  project.assets = [
    { id: 'title_audio', name: '标题音频', kind: 'audio', path: 'assets/title.wav' },
    { id: 'page_audio', name: '页面音频', kind: 'audio', path: 'assets/page.wav' },
    { id: 'once_audio', name: '一次性音频', kind: 'audio', path: 'assets/once.wav' },
    { id: 'short_audio', name: '两秒音频', kind: 'audio', path: 'assets/short.wav' },
    { id: 'old_audio', name: '旧音乐', kind: 'audio', path: 'assets/old.wav' },
    { id: 'extra_audio', name: '第二轨', kind: 'audio', path: 'assets/extra.wav' },
    { id: 'continue_image', name: '继续图标', kind: 'image', path: 'assets/continue.png', width: 24, height: 12 },
  ];
  project.ui.menuMusicId = 'old_audio'; project.ui.continueIndicatorId = 'continue_image'; project.ui.continueIndicatorWidth = 24;
  const words = insertUiObject(project, 'ui:say', 'text', { name: '台词', x: .08, y: .7, width: .82, height: .2 });
  const text = project.ui.components.find(component => component.objectId === words.id)!;
  const control = insertUiObject(project, 'ui:say', undefined, { name: '对白逻辑' });
  control.controller = { version: 1, routes: [{ kind: 'text', binding: 'dialogue', targetId: text.id }] };
  project.schemaVersion = 19;
  const takeover = blueprintFromPerformance(project, [{ kind: 'music', assetId: 'extra_audio', loop: true, fade: 0 }, { kind: 'musicVolume', volume: .18, fade: 0 }], '剧情重新接管音乐');
  takeover.id = 'media_takeover'; project.blueprints.push(takeover);
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = [
    { id: 'media_first', text: first, actions: [{ kind: 'music', assetId: 'extra_audio', track: 2, loop: true, fade: 0 }, { kind: 'musicVolume', track: 2, volume: .35, fade: 0 }] },
    { id: 'media_second', text: second, actions: [] },
    { id: 'media_screen', text: third, textPresentation: { placement: 'screen', x: .5, y: .3, width: .7 }, actions: [] },
    { id: 'media_fourth', text: fourth, actions: [] },
  ];
  if (mode === 'legacy') return project;
  const title = insertUiObject(project, 'ui:main', undefined, { name: '标题音乐' });
  const music = addUiObjectPageMedia(project, 'ui:main', title.id, 'audio');
  Object.assign(music.pageAudio!, { assetId: mode === 'silent' ? undefined : 'title_audio', fadeIn: 0, fadeOut: 0, volume: .4 });
  const cue = addUiObjectPageMedia(project, 'ui:say', control.id, 'indicator');
  cue.dialogueIndicator = { version: 1, targetId: text.id, assetId: mode === 'silent' ? undefined : 'continue_image', width: 24 };
  for (const [pageId, assetId, onClose] of [['audio_first', 'title_audio', 'restore'], ['audio_second', 'page_audio', 'restore'], ['audio_silent', undefined, 'restore'], ['audio_stop', 'page_audio', 'stop'], ['audio_keep', 'page_audio', 'keep']] as const) {
    project.ui.customPages.push({ id: pageId, name: pageId, components: [], modal: false, background: '#29303a' });
    const owner = insertUiObject(project, pageId, undefined, { name: '页面声音' });
    const media = addUiObjectPageMedia(project, pageId, owner.id, 'audio');
    Object.assign(media.pageAudio!, { assetId, onClose, fadeIn: 0, fadeOut: 0, loop: pageId !== 'audio_first', volume: pageId === 'audio_first' ? .4 : .6 });
  }
  const settings = insertUiObject(project, 'ui:preferences', undefined, { name: '设置音乐' });
  Object.assign(addUiObjectPageMedia(project, 'ui:preferences', settings.id, 'audio').pageAudio!, {
    assetId: 'page_audio', fadeIn: 0, fadeOut: 0, volume: .6,
    onClose: mode === 'native_stop' ? 'stop' : mode === 'native_keep' ? 'keep' : 'restore',
  });
  if (mode === 'dialogue') Object.assign(addUiObjectPageMedia(project, 'ui:say', control.id, 'audio').pageAudio!, { assetId: 'once_audio', fadeIn: 0, fadeOut: 0, loop: false, volume: .4 });
  if (mode === 'fade') for (const [pageId, assetId, volume] of [['audio_fade_short', 'short_audio', .4], ['audio_fade_same', 'old_audio', 1]] as const) {
    project.ui.customPages.push({ id: pageId, name: pageId, components: [], modal: false, background: '#29303a' });
    const owner = insertUiObject(project, pageId, undefined, { name: '淡出交接' });
    Object.assign(addUiObjectPageMedia(project, pageId, owner.id, 'audio').pageAudio!, { assetId, fadeIn: .1, fadeOut: 1.2, loop: false, volume });
  }
  if (mode === 'disabled') project.ui.disabledPages = ['say'];
  return project;
}

function helpers() {
  return `init -999 python:
    import renpy as qa_engine
    qa_engine.safe_mode_checked = True
${flowRuntimeTraceSource(output)}
init python:
    def qa_media_paths(displayable):
        result = []
        filename = getattr(displayable, "filename", None)
        if isinstance(filename, str): result.append(filename)
        for child in displayable.visit():
            if child is not None: result.extend(qa_media_paths(child))
        return result
    def qa_media_ctc():
        text = renpy.get_widget("say", "what")
        return sorted(set(filename for holder in text.visit() if isinstance(holder, renpy.character.CTCPauseHolder) for filename in qa_media_paths(holder))) if text else []
    def qa_media_filename(channel="music"):
        audio = renpy.audio.audio
        with audio.lock:
            current = audio.get_channel(channel)
            return audio.renpysound.playing_name(current._number) if audio.pcm_ok and current._number is not None else None
    def qa_media_file(channel="music"):
        filename = qa_media_filename(channel)
        return filename.split(">", 1)[-1] if filename else None
    def qa_media_position(channel="music"):
        return renpy.music.get_pos(channel=channel) or 0
    def qa_media_gain():
        filename = qa_media_filename()
        return renpy.audio.audio.get_channel("music").split_filename(filename, False)[3] if filename else 0
    def qa_media_volume(channel="music"):
        return renpy.audio.audio.get_channel(channel).get_context().secondary_volume
    def qa_media_open(page_id):
        vn_ui_open_page(page_id, opening=dict(presentation="overlay", wait=False, input="controls", lifetime="game", closeOnEscape=True, autoClose=0))
    def qa_media_remember(name, **values):
        renpy.session[name] = values
    def qa_media_saved_position():
        with open(qa_trace_os.path.join(${JSON.stringify(path.join(output, 'traces').replaceAll('\\', '/'))}, "dialogue-saved.json"), "r", encoding="utf-8") as file:
            return qa_trace_json.load(file)["values"]["position"]
    def qa_media_state_trace(name):
        audio = renpy.audio.audio
        with audio.lock:
            channel = audio.get_channel("music")
            context = channel.get_context()
            retained = vn_ui_page_audio_retained
            qa_trace(name, filename=qa_media_filename(), position=qa_media_position(), serial=context.last_changed,
                deviceSerial=channel.last_changed, state=getattr(context, "vn_page_audio", None),
                queue=[entry.filename for entry in channel.queue], depth=audio.renpysound.queue_depth(channel._number),
                pages=list(vn_ui_open_pages), sessions={identity: dict(token=session.get("token"), didShow=session.get("didShow")) for identity, session in vn_ui_page_sessions.items()},
                afterRollback=renpy.game.after_rollback, retained=bool(retained), retainedOwner=bool(retained and retained["owner"] is renpy.game.contexts[0].info),
                retainedSerial=retained["context"].last_changed if retained else None,
                records=[{key: record.get(key) for key in ("key", "serial", "current", "before")} for record in vn_ui_page_audio_records])
    def qa_media_load_trace(stage):
        if renpy.session.get("qa_media_fade_load"):
            qa_media_state_trace("fade-load-" + stage)
    config.after_load_callbacks.insert(0, lambda: qa_media_load_trace("before-sync"))
    config.after_load_callbacks.append(lambda: qa_media_load_trace("after-sync"))

testsuite global:
    before testcase:
        $ _test.timeout = 25
        $ _test.transition_timeout = .05
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
        $ preferences.set_mute("music", False)
    teardown:
        exit
`;
}

function componentsCase() {
  return `    $ qa_media_remember("extra", serial=renpy.audio.audio.get_channel("vn_music_track_2").get_context().last_changed, position=qa_media_position("vn_music_track_2"))
    run Function(renpy.music.play, "assets/old.wav", channel="music", loop=True)
    run Function(vn_bgm_set_volume, .7, 0, "music")
    run Function(qa_media_open, "audio_first")
    pause until eval qa_media_file() == "assets/title.wav" and qa_media_position() > 1.1
    assert eval abs(qa_media_gain() - .4) < .001 and not renpy.music.get_loop(channel="music")
    $ qa_media_remember("nested", position=qa_media_position(), serial=vn_ui_page_audio_serial())
    run Function(renpy.restart_interaction)
    pause .2
    assert eval qa_media_position() > renpy.session["nested"]["position"] and vn_ui_page_audio_serial() == renpy.session["nested"]["serial"]
    run Function(qa_media_open, "audio_second")
    pause until eval qa_media_file() == "assets/page.wav"
    run Function(vn_ui_close_page, "audio_second")
    pause until eval qa_media_file() == "assets/title.wav" and qa_media_position() > 1
    assert eval abs(qa_media_gain() - .4) < .001 and qa_media_position() >= renpy.session["nested"]["position"] - .2
    run Function(qa_media_open, "audio_second")
    pause until eval qa_media_file() == "assets/page.wav"
    run Function(vn_ui_close_page, "audio_first")
    assert eval qa_media_file() == "assets/page.wav"
    run Function(vn_ui_close_page, "audio_second")
    pause until eval qa_media_file() == "assets/old.wav"
    assert eval not vn_ui_page_audio_records and abs(qa_media_volume() - .7) < .001
    run Function(qa_media_open, "audio_silent")
    pause until eval qa_media_file() is None
    run Function(vn_ui_close_page, "audio_silent")
    pause until eval qa_media_file() == "assets/old.wav"
    assert eval not vn_ui_page_audio_records
    run Function(qa_media_open, "audio_first")
    pause until eval qa_media_file() == "assets/title.wav"
    run Function(renpy.music.set_volume, .23, channel="music")
    run Function(vn_ui_close_page, "audio_first")
    pause until eval qa_media_file() == "assets/old.wav"
    assert eval abs(qa_media_volume() - .23) < .001
    assert eval qa_media_file("vn_music_track_2") == "assets/extra.wav" and abs(qa_media_volume("vn_music_track_2") - .35) < .001
    assert eval renpy.audio.audio.get_channel("vn_music_track_2").get_context().last_changed == renpy.session["extra"]["serial"] and qa_media_position("vn_music_track_2") > renpy.session["extra"]["position"]
    run Function(qa_media_open, "audio_first")
    pause until eval qa_media_file() == "assets/title.wav"
    run Function(renpy.music.play, "assets/page.wav", channel="music", loop=True)
    run Function(vn_bgm_set_volume, .19, 0, "music")
    run Function(vn_ui_close_page, "audio_first")
    $ qa_trace("components-takeover-immediate", playing=qa_media_file(), volume=qa_media_volume(), records=len(vn_ui_page_audio_records), serial=vn_ui_page_audio_serial())
    pause until eval qa_media_file() == "assets/page.wav"
    $ qa_trace("components-takeover-settled", playing=qa_media_file(), volume=qa_media_volume(), records=len(vn_ui_page_audio_records), serial=vn_ui_page_audio_serial())
    assert eval qa_media_file() == "assets/page.wav" and abs(qa_media_volume() - .19) < .001 and not vn_ui_page_audio_records
    run Function(qa_media_open, "audio_stop")
    pause until eval "audio_stop" in vn_ui_open_pages
    run Function(vn_ui_close_page, "audio_stop")
    pause until eval qa_media_file() is None
    assert eval not vn_ui_page_audio_records
    run Function(qa_media_open, "audio_keep")
    pause until eval qa_media_file() == "assets/page.wav"
    run Function(vn_ui_close_page, "audio_keep")
    assert eval qa_media_file() == "assets/page.wav" and not vn_ui_page_audio_records
    $ qa_trace("components-lifecycle", playing=qa_media_file(), gain=qa_media_gain(), volume=qa_media_volume(), extra=qa_media_file("vn_music_track_2"))
`;
}

function nativeCase(mode: Mode) {
  const expected = mode === 'native_restore' ? '"assets/old.wav"' : mode === 'native_keep' ? '"assets/page.wav"' : 'None';
  return `    $ qa_media_remember("extra", serial=renpy.audio.audio.get_channel("vn_music_track_2").get_context().last_changed, position=qa_media_position("vn_music_track_2"))
    run Function(renpy.music.play, "assets/old.wav", channel="music", loop=True)
    run Function(vn_bgm_set_volume, .7, 0, "music")
    $ qa_media_remember("parent", serial=vn_ui_page_audio_serial(), owner=renpy.context(), channel=renpy.audio.audio.get_channel("music").name)
    keysym "K_ESCAPE"
    pause until screen "preferences"
    pause until eval qa_media_file() == "assets/page.wav"
    $ qa_trace("${mode}-parent-entry", channel=renpy.session["parent"]["channel"], contexts=[dict(owner=context.info is renpy.session["parent"]["owner"], keys=list(context.music)) for context in renpy.game.contexts])
    assert eval next(context for context in renpy.game.contexts if context.info is renpy.session["parent"]["owner"]).music[renpy.session["parent"]["channel"]].last_changed == renpy.session["parent"]["serial"]
    assert eval abs(qa_media_gain() - .6) < .001
    keysym "K_ESCAPE"
    pause until "${first}"
    pause until eval qa_media_file() == ${expected}
    assert eval qa_media_file() == ${expected} and not vn_ui_page_audio_records
    assert eval abs(qa_media_volume() - ${mode === 'native_keep' ? 1 : .7}) < .001
    assert eval qa_media_file("vn_music_track_2") == "assets/extra.wav" and abs(qa_media_volume("vn_music_track_2") - .35) < .001
    run Function(renpy.music.play, "assets/old.wav", channel="music", loop=True)
    keysym "K_ESCAPE"
    pause until screen "preferences"
    pause until eval qa_media_file() == "assets/page.wav"
    run Function(renpy.music.set_volume, .27, channel="music")
    keysym "K_ESCAPE"
    pause until "${first}"
    pause until eval qa_media_file() == ${expected}
    assert eval abs(qa_media_volume() - .27) < .001
    assert eval qa_media_file("vn_music_track_2") == "assets/extra.wav" and abs(qa_media_volume("vn_music_track_2") - .35) < .001
    assert eval renpy.audio.audio.get_channel("vn_music_track_2").get_context().last_changed == renpy.session["extra"]["serial"] and qa_media_position("vn_music_track_2") > renpy.session["extra"]["position"]
    keysym "K_ESCAPE"
    pause until screen "preferences"
    pause until eval qa_media_file() == "assets/page.wav"
    run Function(vn_run_blueprint, "media_takeover")
    pause until eval qa_media_file() == "assets/extra.wav"
    keysym "K_ESCAPE"
    pause until "${first}"
    pause .3
    assert eval qa_media_file() == "assets/extra.wav" and abs(qa_media_volume() - .18) < .001
    screenshot "${mode}-returned.png"
    $ qa_trace("${mode}", playing=qa_media_file(), volume=qa_media_volume(), extra=qa_media_file("vn_music_track_2"))
`;
}

function dialogueCase() {
  return `    pause until eval qa_media_position() > 1.3
    $ qa_media_remember("line1", position=qa_media_position(), serial=vn_ui_page_audio_serial(), token=vn_ui_native_page_scope("ui:say")["token"])
    advance until "${second}"
    pause .35
    assert eval qa_media_position() > renpy.session["line1"]["position"] and vn_ui_page_audio_serial() == renpy.session["line1"]["serial"]
    assert eval vn_ui_native_page_scope("ui:say")["token"] != renpy.session["line1"]["token"]
    assert eval qa_media_ctc() == ["assets/continue.png"] and abs(qa_media_gain() - .4) < .001
    pause until eval qa_media_position() > 2.1
    $ qa_trace("dialogue-saved", position=qa_media_position(), gain=qa_media_gain())
    run FileSave("page_media_active", confirm=False, slot=True)
    $ qa_media_remember("line2", position=qa_media_position(), serial=vn_ui_page_audio_serial())
    advance until "${third}"
    pause .3
    assert eval qa_media_ctc() == []
    assert eval qa_media_position() > renpy.session["line2"]["position"] and vn_ui_page_audio_serial() == renpy.session["line2"]["serial"]
    screenshot "screen-without-target-ctc.png"
    run Rollback() until "${second}"
    pause until eval qa_media_file() == "assets/once.wav" and qa_media_position() > .5
    assert eval qa_media_position() >= renpy.session["line1"]["position"] - .4 and qa_media_position() < renpy.session["line2"]["position"] + .6
    assert eval abs(qa_media_gain() - .4) < .001 and qa_media_ctc() == ["assets/continue.png"]
    $ qa_media_remember("rolled", position=qa_media_position())
    pause .35
    assert eval qa_media_position() > renpy.session["rolled"]["position"]
    advance until "${fourth}"
    assert eval qa_media_ctc() == ["assets/continue.png"]
    pause until eval qa_media_file() is None
    pause .2
    run Function(renpy.restart_interaction)
    pause .3
    assert eval qa_media_file() is None
    run FileSave("page_media_ended", confirm=False, slot=True)
    assert eval qa_media_file("vn_music_track_2") == "assets/extra.wav" and abs(qa_media_volume("vn_music_track_2") - .35) < .001
    screenshot "once-ended.png"
`;
}

function fadeCase() {
  return `    run Function(renpy.music.play, "<from 20>assets/old.wav", channel="music", loop=True)
    pause until eval qa_media_file() == "assets/old.wav" and qa_media_position() > 20.1
    run Function(qa_media_open, "audio_fade_short")
    pause until eval vn_ui_page_sessions.get("audio_fade_short", {}).get("didShow")
    pause .12
    assert eval qa_media_file() == "assets/old.wav" and qa_media_position() > 20
    $ qa_media_state_trace("fade-before-save")
    run FileSave("page_media_fade", confirm=False, slot=True)
    $ qa_media_state_trace("fade-after-save")
    run Function(qa_media_open, "audio_second")
    pause until eval qa_media_file() == "assets/page.wav"
    run Function(vn_ui_close_page, "audio_second")
    pause until eval qa_media_file() == "assets/short.wav" and qa_media_position() > .05
    assert eval qa_media_position() < .7 and abs(qa_media_gain() - .4) < .001
    $ qa_trace("fade-short-restored", filename=qa_media_filename(), position=qa_media_position(), gain=qa_media_gain())
    pause until eval qa_media_file() is None
    $ qa_media_state_trace("fade-before-load")
    $ renpy.session["qa_media_fade_load"] = True
    run FileLoad("page_media_fade", confirm=False, slot=True)
    $ qa_media_state_trace("fade-load-immediate")
    pause .1
    $ qa_media_state_trace("fade-load-settled")
    pause until eval qa_media_file() == "assets/short.wav" and qa_media_position() > .05
    assert eval qa_media_position() < .7 and abs(qa_media_gain() - .4) < .001
    screenshot "fade-short-loaded.png"
    run Function(vn_ui_close_page, "audio_fade_short")
    pause until eval qa_media_file() == "assets/old.wav"
    run Function(renpy.music.play, "assets/old.wav", channel="music", loop=True, fadeout=0)
    pause until eval qa_media_filename() == "assets/old.wav" and qa_media_position() > 1.2
    run Function(qa_media_open, "audio_fade_same")
    pause until eval vn_ui_page_sessions.get("audio_fade_same", {}).get("didShow")
    pause .12
    assert eval qa_media_filename() == "assets/old.wav" and qa_media_position() > 1.2
    run Function(qa_media_open, "audio_second")
    pause until eval qa_media_file() == "assets/page.wav"
    run Function(vn_ui_close_page, "audio_second")
    pause until eval qa_media_file() == "assets/old.wav" and qa_media_position() > .05
    assert eval qa_media_position() < .7 and abs(qa_media_gain() - 1) < .001
    $ qa_trace("fade-same-file-restored", filename=qa_media_filename(), position=qa_media_position(), gain=qa_media_gain())
    assert eval qa_media_file("vn_music_track_2") == "assets/extra.wav" and abs(qa_media_volume("vn_music_track_2") - .35) < .001
`;
}

function tests(mode: Mode, reload = false) {
  if (reload) return `${helpers()}
testcase media_dialogue_restarted:
    pause until screen "main_menu"
    run FileLoad("page_media_active", confirm=False, slot=True)
    pause until "${second}"
    pause until eval qa_media_file() == "assets/once.wav" and qa_media_position() > 1
    assert eval abs(qa_media_position() - qa_media_saved_position()) < .65
    assert eval abs(qa_media_gain() - .4) < .001 and not renpy.music.get_loop(channel="music")
    assert eval qa_media_ctc() == ["assets/continue.png"]
    $ qa_media_remember("loaded", position=qa_media_position(), serial=vn_ui_page_audio_serial())
    pause .4
    assert eval qa_media_position() > renpy.session["loaded"]["position"] and vn_ui_page_audio_serial() == renpy.session["loaded"]["serial"]
    run Function(qa_media_open, "audio_second")
    pause until eval qa_media_file() == "assets/page.wav"
    run Function(vn_ui_close_page, "audio_second")
    pause until eval qa_media_file() == "assets/once.wav" and qa_media_position() > 1
    assert eval qa_media_position() >= renpy.session["loaded"]["position"] - .2 and abs(qa_media_gain() - .4) < .001
    screenshot "restarted-active.png"
    run FileLoad("page_media_ended", confirm=False, slot=True)
    pause until "${fourth}"
    pause .5
    assert eval qa_media_file() is None
    run Function(renpy.restart_interaction)
    pause .3
    assert eval qa_media_file() is None
    assert eval qa_media_file("vn_music_track_2") == "assets/extra.wav" and abs(qa_media_volume("vn_music_track_2") - .35) < .001
    $ qa_trace("restarted-load", playing=qa_media_file(), savedPosition=qa_media_saved_position(), indicator=qa_media_ctc())
`;
  const title = mode === 'silent' ? 'None' : mode === 'legacy' ? '"assets/old.wav"' : '"assets/title.wav"';
  const cue = mode === 'silent' || mode === 'disabled' ? '[]' : '["assets/continue.png"]';
  return `${helpers()}
testcase media_${mode}:
    pause until screen "main_menu"
${mode === 'silent' ? '    pause .3\n' : ''}    pause until eval qa_media_file() == ${title}${mode === 'silent' ? '' : ' and qa_media_position() > 0'}
    assert eval qa_media_file() == ${title}
    ${mode !== 'silent' && mode !== 'legacy' ? 'assert eval abs(qa_media_gain() - .4) < .001' : 'assert eval vn_main_menu_music == ' + title}
    click id "vn_main_start" pos (0.5, 0.5)
    pause until "${first}"
    pause .3
    assert eval qa_media_file() ${mode === 'dialogue' ? '== "assets/once.wav"' : 'is None'}
    assert eval qa_media_ctc() == ${cue}
    screenshot "${mode}-dialogue.png"
${mode === 'components' ? componentsCase() : mode.startsWith('native_') ? nativeCase(mode) : mode === 'dialogue' ? dialogueCase() : mode === 'fade' ? fadeCase() : ''}`;
}

async function execute(mode: Mode, game: string, reload = false) {
  const name = mode + (reload ? '-restarted' : ''), run: Record<string, unknown> = { mode, restartedProcess: reload }; runs.push(run);
  const testcase = tests(mode, reload);
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), testcase);
  await fs.rm(path.join(game, 'game/testcases.rpyc'), { force: true });
  const testcasePath = path.join(output, name + '-testcases.rpy');
  await preserveEvidence('write ' + testcasePath, () => fs.writeFile(testcasePath, testcase));
  const result = await preserveEvidence('collect native process result for ' + game, () => runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: path.join(scratch, 'saves-' + mode), timeoutMs: 180_000 }));
  const logPath = path.join(output, name + '-runtime.log'), screenshots = path.join(output, name + '-screenshots');
  const preserved = await Promise.allSettled([
    preserveEvidence('write ' + logPath, () => fs.writeFile(logPath, result.log)),
    preserveEvidence('copy screenshots from ' + game + ' to ' + screenshots, () => preserveScreenshots(game, screenshots)),
    ...['traceback.txt', 'errors.txt', 'log.txt'].map(filename => {
      const origin = path.join(game, filename), destination = path.join(output, name + '-' + filename);
      return preserveEvidence('copy ' + origin + ' to ' + destination, () => fs.copyFile(origin, destination).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }));
    }),
  ]);
  const failures = preserved.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
  if (failures.length) throw new AggregateError(failures.map(result => result.reason), '原生验收证据未完整保留，现场目录保留：' + scratch);
  recordFlowNativeResult(run, testcase, result, 1);
}

try {
  await fs.mkdir(path.join(source, 'assets'), { recursive: true }); await isolateRenpySaves(scratch);
  for (const [name, frequency] of [['title', 220], ['page', 330], ['old', 440], ['extra', 550], ['once', 660], ['short', 770]] as const) await fs.writeFile(path.join(source, 'assets', name + '.wav'), wave(frequency, name === 'short' ? 2 : name === 'once' ? 8 : 30));
  const icon = new PNG({ width: 24, height: 12 });
  for (let offset = 0; offset < icon.data.length; offset += 4) { icon.data[offset] = 255; icon.data[offset + 1] = 210; icon.data[offset + 2] = 20; icon.data[offset + 3] = 255; }
  await fs.writeFile(path.join(source, 'assets/continue.png'), PNG.sync.write(icon));
  for (const mode of onlyMode ? [onlyMode as Mode] : modes) {
    const project = fixture(mode), game = path.join(scratch, mode);
    const projectPath = path.join(output, mode + '-project.json');
    await preserveEvidence('write ' + projectPath, () => fs.writeFile(projectPath, JSON.stringify(project, null, 2)));
    const built = await buildProject({ project, projectDir: source, sdkRoot: sdk, outputDir: game, development: true });
    const buildLog = path.join(output, mode + '-build.log');
    await preserveEvidence('write ' + buildLog, () => fs.writeFile(buildLog, built.log + '\n' + JSON.stringify(built.diagnostics)));
    assert.ok(built.ok, built.log + JSON.stringify(built.diagnostics));
    await execute(mode, game);
    if (mode === 'dialogue') await execute(mode, game, true);
  }
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = error instanceof Error ? error.stack ?? error.message : String(error); process.exitCode = 1;
} finally {
  if (previousSaves === undefined) delete process.env.RENPY_PATH_TO_SAVES; else process.env.RENPY_PATH_TO_SAVES = previousSaves;
  const reportPath = path.join(output, 'report.json');
  report.cleanup = { pending: true, path: scratch };
  try { await preserveEvidence('write pre-cleanup report ' + reportPath, async () => { await fs.mkdir(output, { recursive: true }); await fs.writeFile(reportPath, JSON.stringify(report, null, 2)); }); }
  catch { report.status = 'failed'; process.exitCode = 1; }
  if (evidenceErrors.length) {
    report.cleanup = { retained: true, path: scratch, reason: '验收证据写入或复制失败，保留精确现场目录。' };
    console.error(JSON.stringify({ status: 'evidence-incomplete', retainedScratch: scratch, evidenceErrors }, null, 2));
  } else {
    try { report.cleanup = await cleanVerificationDirectories(output, ['scratch']); assert.deepEqual((report.cleanup as { errors: unknown[] }).errors, []); }
    catch (error) { report.cleanupError = String(error); report.status = 'failed'; process.exitCode = 1; }
  }
  try { await fs.writeFile(reportPath, JSON.stringify(report, null, 2)); }
  catch (error) { process.exitCode = 1; console.error(JSON.stringify({ ...report, status: 'failed', reportPath, reportWriteError: String(error) }, null, 2)); }
  console.log(reportPath);
}
