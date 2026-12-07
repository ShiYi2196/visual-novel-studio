import assert from 'node:assert/strict';
import { configureSampleBackgroundMusic } from './lib/sample-audio-source';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { blueprintFromPerformance } from '../src/core/blueprint-authoring';
import { createProject } from '../src/core/model';
import { addGameFlowStep } from '../src/core/game-flow-graph';
import { latestProjectFormat } from '../src/core/project-format';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, flowRuntimeOutput, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { writeTestTone } from './lib/test-tone';

const sdk = path.resolve('resources/runtime'), output = flowRuntimeOutput('music-tracks');
const source = path.join(output, 'source'), game = path.join(output, 'game');
const previousSaves = process.env.RENPY_PATH_TO_SAVES;
const project = createProject('背景音乐轨验收');
project.id = 'music_tracks_native_fixture';
project.schemaVersion = latestProjectFormat;
configureSampleBackgroundMusic(project, 'ui:main', 'title', 0);
const assets = ['title', 'opening', 'primary', 'layer', 'replacement'];
project.assets = assets.map(id => ({ id, name: id, kind: 'audio', category: 'bgm', path: `assets/${id}.wav` }));
const opening = blueprintFromPerformance(project, [
  { kind: 'music', assetId: 'opening', loop: true, fade: 0, track: 2 },
  { kind: 'musicVolume', volume: .1, fade: 0 }, { kind: 'pause', seconds: .2 },
], '开场音乐');
const replacement = blueprintFromPerformance(project, [
  { kind: 'music', assetId: 'replacement', loop: true, fade: .05, track: 2 },
  { kind: 'musicVolume', volume: .45, fade: .05, track: 2 }, { kind: 'pause', seconds: .18 },
], '替换第二轨');
project.blueprints.push(opening, replacement);
addGameFlowStep(project, 'beforeTitle', { id: 'music_opening', kind: 'blueprint', graphId: opening.id });
const passage = project.nodes.find(node => node.kind === 'passage')!;
passage.lines = [
  { id: 'music_started', text: '两首背景音乐同时继续。', actions: [
    { kind: 'music', assetId: 'primary', loop: true, fade: 0 },
    { kind: 'music', assetId: 'layer', loop: true, fade: .05, track: 2 },
    { kind: 'musicVolume', volume: .25, fade: .05, track: 2 }, { kind: 'pause', seconds: .2 },
  ] },
  { id: 'music_replaced', text: '第二轨换曲，第一轨不重播。', actions: [{ kind: 'blueprint', blueprintId: replacement.id }] },
  { id: 'music_stopped', text: '第一轨淡出，第二轨继续。', actions: [{ kind: 'stopMusic', fade: .08 }, { kind: 'pause', seconds: .25 }] },
];
const nextScene = { ...project.scenes[0], id: 'next_scene', name: '下一场景' };
project.scenes.push(nextScene);
const end = project.nodes.find(node => node.kind === 'end')!;
project.nodes.push({ kind: 'passage', id: 'next_passage', name: '场景续播', sceneId: nextScene.id, x: 450, y: 380, next: end.id, lines: [{ id: 'next_line', text: '换场景仍然持续背景音乐。', actions: [] }] });
passage.next = 'next_passage';

const tests = `
init -999 python:
    import renpy as qa_engine
    qa_engine.safe_mode_checked = True
${flowRuntimeTraceSource(output)}
init python:
    import time as qa_bgm_time

    qa_channels = ("music", "vn_music_track_2")

    def qa_track(name):
        audio = renpy.audio.audio
        with audio.lock:
            channel = audio.get_channel(name)
            context = channel.get_context()
            device = audio.renpysound.playing_name(channel._number) if audio.pcm_ok and channel._number is not None else None
            return dict(playing=device, reported=renpy.music.get_playing(channel=name), loop=renpy.music.get_loop(channel=name),
                position=renpy.music.get_pos(channel=name), serial=context.last_changed, volume=context.secondary_volume,
                volume_serial=context.secondary_volume_time, paused=context.pause)

    def qa_tracks():
        return [qa_track(name) for name in qa_channels]

    def qa_matches(tracks, field, expected):
        return all(track[field] == value for track, value in zip(tracks, expected))

    def qa_begin_music_wait(name, first, second):
        return dict(name=name, expected=(first, second), started=qa_bgm_time.monotonic(), since=None, samples=[], last=None, settled=False)

    def qa_music_settled(probe):
        now = qa_bgm_time.monotonic()
        tracks = qa_tracks()
        elapsed = now - probe["started"]
        state = [(track["playing"], track["reported"], track["loop"], track["volume"]) for track in tracks]
        if state != probe["last"]:
            probe["samples"].append(dict(elapsed=elapsed, tracks=tracks))
            probe["last"] = state
        if qa_matches(tracks, "playing", probe["expected"]):
            if probe["since"] is None:
                probe["since"] = now
            if now - probe["since"] >= .075 and elapsed <= 3:
                probe["settled"] = True
                qa_trace(probe["name"] + "-settled", elapsed=elapsed, expected=probe["expected"], tracks=tracks, samples=probe["samples"])
                return True
        else:
            probe["since"] = None
        if elapsed >= 3:
            qa_trace(probe["name"] + "-timeout", elapsed=elapsed, expected=probe["expected"], tracks=tracks, samples=probe["samples"])
            return True
        return False

testsuite global:
    before testcase:
        $ _test.timeout = 25
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
        $ preferences.set_mute("music", False)
    teardown:
        exit

testcase independent_tracks_across_scene_and_title:
    pause until screen "main_menu"
    $ qa_issued = qa_tracks()
    $ qa_trace("01-title-issued", tracks=qa_issued)
    assert eval qa_matches(qa_issued, "loop", (["assets/title.wav"], None)) and qa_matches(qa_issued, "volume", (1, 1))
    $ qa_wait = qa_begin_music_wait("01-title", "assets/title.wav", None)
    pause until eval qa_music_settled(qa_wait)
    assert eval qa_wait["settled"] and qa_matches(qa_tracks(), "playing", qa_wait["expected"])
    click id "vn_main_start" pos (.5, .5)
    advance until "两首背景音乐同时继续。"
    $ qa_issued = qa_tracks()
    $ qa_trace("02-layered-issued", tracks=qa_issued)
    assert eval qa_matches(qa_issued, "loop", (["assets/primary.wav"], ["assets/layer.wav"])) and qa_matches(qa_issued, "volume", (1, .25))
    $ qa_wait = qa_begin_music_wait("02-layered", "assets/primary.wav", "assets/layer.wav")
    pause until eval qa_music_settled(qa_wait)
    assert eval qa_wait["settled"] and qa_matches(qa_tracks(), "playing", qa_wait["expected"])
    $ qa_primary_serial = qa_issued[0]["serial"]
    $ renpy.save("two-bgm-tracks")
    screenshot "01-layered.png"
    advance until "第二轨换曲，第一轨不重播。"
    $ qa_issued = qa_tracks()
    $ qa_trace("03-replaced-issued", tracks=qa_issued)
    assert eval qa_matches(qa_issued, "loop", (["assets/primary.wav"], ["assets/replacement.wav"])) and qa_matches(qa_issued, "volume", (1, .45))
    assert eval qa_issued[0]["serial"] == qa_primary_serial
    $ qa_wait = qa_begin_music_wait("03-replaced", "assets/primary.wav", "assets/replacement.wav")
    pause until eval qa_music_settled(qa_wait)
    assert eval qa_wait["settled"] and qa_matches(qa_tracks(), "playing", qa_wait["expected"])
    run FileLoad("two-bgm-tracks", confirm=False, slot=True)
    pause until "两首背景音乐同时继续。"
    $ qa_issued = qa_tracks()
    $ qa_trace("04-loaded-restored", tracks=qa_issued)
    assert eval qa_matches(qa_issued, "loop", (["assets/primary.wav"], ["assets/layer.wav"])) and qa_matches(qa_issued, "volume", (1, .25))
    $ qa_wait = qa_begin_music_wait("04-loaded", "assets/primary.wav", "assets/layer.wav")
    pause until eval qa_music_settled(qa_wait)
    assert eval qa_wait["settled"] and qa_matches(qa_tracks(), "playing", qa_wait["expected"])
    advance until "第一轨淡出，第二轨继续。"
    $ qa_issued = qa_tracks()
    $ qa_trace("05-stop-issued", tracks=qa_issued)
    assert eval qa_matches(qa_issued, "loop", (None, ["assets/replacement.wav"])) and qa_matches(qa_issued, "volume", (1, .45))
    $ qa_replacement_serial = qa_issued[1]["serial"]
    $ qa_wait = qa_begin_music_wait("05-stop", None, "assets/replacement.wav")
    pause until eval qa_music_settled(qa_wait)
    assert eval qa_wait["settled"] and qa_matches(qa_tracks(), "playing", qa_wait["expected"])
    advance until "换场景仍然持续背景音乐。"
    $ qa_issued = qa_tracks()
    $ qa_trace("06-scene-entered", scene=vn_current_scene, tracks=qa_issued)
    assert eval vn_current_scene == "next_scene" and qa_matches(qa_issued, "loop", (None, ["assets/replacement.wav"])) and qa_issued[1]["serial"] == qa_replacement_serial
    $ qa_wait = qa_begin_music_wait("06-scene", None, "assets/replacement.wav")
    pause until eval qa_music_settled(qa_wait)
    assert eval qa_wait["settled"] and qa_matches(qa_tracks(), "playing", qa_wait["expected"])
    advance until screen "main_menu"
    $ qa_issued = qa_tracks()
    $ qa_trace("07-title-returned", tracks=qa_issued)
    assert eval qa_matches(qa_issued, "loop", (["assets/title.wav"], None)) and qa_matches(qa_issued, "volume", (1, 1))
    $ qa_wait = qa_begin_music_wait("07-title", "assets/title.wav", None)
    pause until eval qa_music_settled(qa_wait)
    assert eval qa_wait["settled"] and qa_matches(qa_tracks(), "playing", qa_wait["expected"])
    screenshot "02-title.png"
    click id "vn_main_start" pos (.5, .5)
    advance until "两首背景音乐同时继续。"
    $ qa_issued = qa_tracks()
    $ qa_trace("08-restart-issued", tracks=qa_issued)
    assert eval qa_matches(qa_issued, "loop", (["assets/primary.wav"], ["assets/layer.wav"])) and qa_matches(qa_issued, "volume", (1, .25))
    $ qa_wait = qa_begin_music_wait("08-restart", "assets/primary.wav", "assets/layer.wav")
    pause until eval qa_music_settled(qa_wait)
    assert eval qa_wait["settled"] and qa_matches(qa_tracks(), "playing", qa_wait["expected"])
`;

const report: Record<string, unknown> = { status: 'running', output };
let failure: unknown;
try {
  await fs.mkdir(path.join(source, 'assets'), { recursive: true });
  await Promise.all(assets.map((id, index) => writeTestTone(path.join(source, 'assets', `${id}.wav`), 2, 250 + index * 100)));
  await fs.writeFile(path.join(output, 'testcases.rpy'), tests);
  await isolateRenpySaves(output);
  const built = await buildProject({ project, projectDir: source, outputDir: game, sdkRoot: sdk });
  await fs.writeFile(path.join(output, 'build.json'), JSON.stringify(built, null, 2));
  assert.equal(built.ok, true, JSON.stringify(built));
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: path.join(output, 'saves'), timeoutMs: 150000, env: { RENPY_RENDERER: 'gl2' }, onData: text => process.stdout.write(text) });
  await fs.writeFile(path.join(output, 'run.log'), result.log);
  recordFlowNativeResult(report, tests, result, 1);
  report.status = 'passed';
} catch (error) {
  failure = error; report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error);
} finally {
  const cleanupError = await finishFlowNativeVerification(output, game, report, previousSaves);
  failure ??= cleanupError;
}
if (failure) throw failure;
