import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { projectSchema } from '../src/core/model';
import { buildProject, runRenpy } from '../src/runtime/service';
import { audioSourceFixture, writeAudioSourceAssets } from './lib/audio-source-fixture';
import { finishFlowNativeVerification, flowRuntimeOutput, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';

assert.ok(!process.env.VNS_INSTALLED_EXE);
process.env.VNS_ARTIFACT_ROOT = path.resolve('artifacts/audio-sources-2026-12-07/runtime');
const output = flowRuntimeOutput('audio-sources'), game = path.join(output, 'game'), source = path.join(output, 'source');
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? 'E:/Tools/renpy-8.5.3-sdk'), previousSaves = process.env.RENPY_PATH_TO_SAVES;
const report: Record<string, unknown> = { status: 'running', sdk, output };
let failure: unknown;
const shared = `
init -999 python:
    import renpy as qa_engine
    qa_engine.safe_mode_checked = True
${flowRuntimeTraceSource(output)}
init python:
    def qa_audio_state(channel):
        return vn_audio_state(vn_audio_context(channel)) or {}

    def qa_source(identity):
        return next((record for record in vn_audio_source_requests.values() if record['component'] == identity), None)

    def qa_source_state(identity):
        record = qa_source(identity)
        return qa_audio_state(record['channel']) if record else {}

    def qa_audio_bad():
        global qa_audio_bad_preserved
        before = vn_audio_context('music')
        try: vn_audio_play('music', 'assets/broken.wav', owner='qa-bad', restart=True)
        except Exception as error:
            qa_audio_bad_preserved = vn_audio_context('music') is before
            qa_trace('broken-preserved', preserved=qa_audio_bad_preserved, error=str(error))
        else: qa_audio_bad_preserved = False

    def qa_bad_clip():
        global qa_bad_clip_preserved
        before = dict(vn_audio_clips)
        channels = list(vn_performance_audio_channels)
        try: vn_audio_clip_play(dict(assetId='tone_broken',bus='music',offset=0.,duration=2.,fadeIn=0.,fadeOut=0.,volume=1.))
        except Exception: qa_bad_clip_preserved = before == vn_audio_clips and channels == vn_performance_audio_channels
        else: qa_bad_clip_preserved = False

    def qa_audio_report(name, channel='music'):
        context = vn_audio_context(channel)
        state = qa_audio_state(channel)
        qa_trace(name, channel=channel, path=state.get('path'), position=state.get('position'), elapsed=state.get('elapsed'), started=state.get('started'), ended=state.get('ended'), paused=context.pause, volume=context.secondary_volume, gain=vn_audio_gain(state) if state else None, trackGain=vn_audio_track_gain(context), pcm=renpy.music.get_playing(channel=channel))

    def qa_audio_check_stale(claim, channel):
        global qa_audio_stale_rejected
        qa_audio_stale_rejected = not vn_audio_stop(channel, claim=claim) and not vn_audio_pause(channel, True, claim)

    def qa_resume_same_request():
        global qa_same_request_preserved
        before = qa_audio_state('music')
        serial = vn_audio_context('music').last_changed
        claim = vn_audio_play('music', before['path'], loop=before['loop'], volume=before['volume'], fadein=before['fadeIn'], fadeout=.7, owner=before['owner'])
        qa_same_request_preserved = claim['serial'] == serial and abs(qa_audio_state('music')['position'] - before['position']) < .15

testsuite global:
    before testcase:
        $ _test.timeout = 30
        $ _test.screenshot_directory = 'tests/screenshots'
        $ preferences.text_cps = 0
        $ preferences.fullscreen = False
    after testcase:
        if eval not main_menu:
            run MainMenu(confirm=False)
        pause until screen 'main_menu'
    teardown:
        exit
`;
const warmTests = shared + `
testcase title_navigation_and_two_sources:
    pause until screen 'main_menu'
    pause until eval qa_audio_state('music').get('started')
    $ qa_title_serial = vn_audio_context('music').last_changed
    run ShowMenu('preferences')
    pause until screen 'preferences'
    run Return()
    pause until screen 'main_menu'
    assert eval vn_audio_context('music').last_changed == qa_title_serial
    run Function(vn_ui_open_page, 'audio_lab')
    pause until eval 'audio_lab' in vn_ui_open_pages
    click id 'vn_component_audio_button_play' pos (.5,.5)
    click id 'vn_component_audio_button_second' pos (.5,.5)
    pause until eval qa_source_state('audio_source_first').get('started') and qa_source_state('audio_source_second').get('started')
    assert eval qa_source('audio_source_first')['channel'] != qa_source('audio_source_second')['channel']
    assert eval qa_source_state('audio_source_first')['path'] == 'assets/first.wav' and qa_source_state('audio_source_second')['path'] == 'assets/second.wav'
    $ qa_old_claim = dict(qa_source('audio_source_first')['claim'])
    $ qa_old_channel = qa_source('audio_source_first')['channel']
    run Function(qa_audio_check_stale, dict(qa_old_claim, serial=('stale',0)), qa_old_channel)
    assert eval qa_audio_stale_rejected
    screenshot '01-parallel-sources.png'
    run Function(vn_ui_close_page, 'audio_lab')
    pause .2
    assert eval any(record['channel'] == qa_old_channel for record in vn_audio_source_channels.values())
    pause until eval not vn_audio_source_channels
    assert eval qa_audio_state('music')['path'] == 'assets/first.wav'

testcase playback_failure_and_short_sound:
    pause until screen 'main_menu'
    pause until eval qa_audio_state('music').get('started')
    run Function(qa_audio_bad)
    assert eval qa_audio_bad_preserved
    run Function(qa_bad_clip)
    assert eval qa_bad_clip_preserved
    run Function(vn_audio_play, 'vn_source_sound_0', 'assets/short.wav', owner='short', restart=True)
    pause until eval qa_audio_state('vn_source_sound_0').get('ended')
    $ qa_short_serial = vn_audio_context('vn_source_sound_0').last_changed
    run Function(vn_audio_play, 'vn_source_sound_0', 'assets/short.wav', owner='short')
    assert eval vn_audio_context('vn_source_sound_0').last_changed != qa_short_serial
    pause until eval qa_audio_state('vn_source_sound_0').get('ended')

testcase audition_independent_pause_volume_and_takeover:
    pause until screen 'main_menu'
    $ qa_audition = vn_audio_audition('music', 'assets/second.wav', ('qa','audition'))
    run Function(vn_audio_pause, 'music', True)
    run Function(vn_audio_pause, 'music', False)
    run Function(vn_audio_pause, 'music', True)
    $ qa_pause_revision = vn_audio_context('music').vn_audio_pause_revision
    run Function(vn_audio_set_volume, 'music', .37)
    run Function(vn_audio_end_audition, qa_audition)
    assert eval qa_audio_state('music')['path'] == 'assets/first.wav' and vn_audio_context('music').pause and vn_audio_context('music').secondary_volume == .37
    assert eval vn_audio_context('music').vn_audio_pause_revision == qa_pause_revision
    $ qa_second_audition = vn_audio_audition('music','assets/second.wav',('qa','second'))
    run Function(vn_audio_play, 'music', 'assets/first.wav', owner='story-takeover', restart=True)
    $ qa_new_serial = vn_audio_context('music').last_changed
    run Function(vn_audio_end_audition, qa_second_audition)
    assert eval vn_audio_context('music').last_changed == qa_new_serial
    run Function(qa_audio_report, 'audition-claims')

testcase envelopes_and_track_volume:
    pause until screen 'main_menu'
    run Function(vn_audio_stop, 'vn_source_sound_1')
    run Function(vn_audio_set_volume, 'vn_source_sound_1', .2, .3)
    pause .4
    run Function(vn_audio_play, 'vn_source_sound_1', 'assets/first.wav', owner='empty-track')
    assert eval abs(vn_audio_track_gain(vn_audio_context('vn_source_sound_1')) - .2) < .03
    run Function(vn_audio_set_volume, 'music', 1.)
    run Function(vn_audio_play, 'music', 'assets/first.wav', loop=True, fadein=4., owner='fade', restart=True)
    pause until eval qa_audio_state('music').get('started')
    pause .5
    assert eval .05 < vn_audio_gain(qa_audio_state('music')) < .4
    run Function(vn_bgm_set_volume, .2, 2., 'music')
    pause .5
    assert eval .3 < vn_audio_track_gain(vn_audio_context('music')) < .95
    run Function(qa_audio_report, 'independent-envelopes')
    $ qa_outgoing_name = renpy.music.get_playing(channel='music')
    run Function(vn_audio_play, 'music', 'assets/second.wav', loop=True, fadeout=1., fadein=2., owner='fade', restart=True)
    pause .2
    assert eval renpy.music.get_playing(channel='music') == qa_outgoing_name and not qa_audio_state('music')['started']
    pause until eval qa_audio_state('music').get('started')
    assert eval qa_audio_state('music')['path'] == 'assets/second.wav' and qa_audio_state('music')['elapsed'] < .4
    run Function(qa_audio_report, 'replacement-started')
    screenshot '02-fade-state.png'

testcase saved_paused_stop_and_fade:
    pause until screen 'main_menu'
    click id 'vn_main_start' pos (.5,.5)
    pause until '音源存档验收。'
    pause until eval qa_audio_state('vn_music_track_2').get('started')
    run Function(vn_audio_play, 'music', 'assets/second.wav', loop=True, fadein=8., fadeout=.7, owner='saved-fade', restart=True)
    pause until eval qa_audio_state('music').get('started')
    pause 1.2
    run Function(vn_audio_pause, 'music', True)
    $ renpy.session['qa_audio_saved_position'] = qa_audio_state('music')['position']
    run Function(vn_audio_play, 'vn_source_sound_0', 'assets/first.wav', loop=True, owner='stopped')
    run Function(vn_audio_pause, 'vn_source_sound_0', True)
    run Function(vn_audio_stop, 'vn_source_sound_0', 2.)
    run Function(vn_audio_clip_play, dict(assetId='tone_first',bus='music',offset=1.,duration=8.,fadeIn=.3,fadeOut=.3,volume=.5))
    pause .3
    run FileSave('audio-cold', confirm=False, slot=True)
    assert eval renpy.can_load('audio-cold') and qa_audio_state('vn_source_sound_0')['ended']
    run Function(vn_audio_stop, 'music')
    run FileLoad('audio-cold', confirm=False, slot=True)
    pause until '音源存档验收。'
    assert eval vn_audio_context('music').pause and abs(qa_audio_state('music')['position'] - renpy.session['qa_audio_saved_position']) < .3
    assert eval .03 < vn_audio_gain(qa_audio_state('music')) < .4 and qa_audio_state('vn_source_sound_0')['ended']
    run Function(vn_audio_pause, 'vn_source_sound_0', False)
    assert eval renpy.music.get_playing(channel='vn_source_sound_0') is None
    pause until eval vn_audio_clips and qa_audio_state(next(iter(vn_audio_clips))).get('started')
    $ qa_clip_serial = vn_audio_context(next(iter(vn_audio_clips))).last_changed
    pause .2
    assert eval vn_audio_context(next(iter(vn_audio_clips))).last_changed == qa_clip_serial
    run Function(qa_audio_report, 'warm-load-fade')
    screenshot '03-restored-pause.png'
    run Function(qa_resume_same_request)
    assert eval qa_same_request_preserved
    advance until '音源回退验收。'
    run Rollback() until '音源存档验收。'
    assert eval qa_audio_state('vn_source_sound_0')['ended']
    assert eval qa_audio_state('music')['fadeOut'] == .7

testcase custom_music_room_hold_and_reload:
    pause until screen 'main_menu'
    click id 'vn_main_start' pos (.5,.5)
    pause until '音源存档验收。'
    run Function(vn_audio_play, 'music', 'assets/first.wav', owner='room-background', loop=True)
    run Function(renpy.mark_audio_seen, 'assets/first.wav')
    run Function(renpy.mark_audio_seen, 'assets/second.wav')
    run Function(vn_ui_open_page, 'audio_collection')
    pause until eval 'audio_collection' in vn_ui_open_pages
    click id 'vn_component_audio_music_list_assets/second.wav' pos (.5,.5)
    pause until eval qa_audio_state('vn_musicroom').get('started')
    assert eval vn_audio_context('music').pause and vn_audio_context('vn_music_track_2').pause
    click id 'vn_component_audio_music_musicplaypause' pos (.5,.5)
    assert eval vn_audio_context('vn_musicroom').pause
    $ qa_room_pause_revision = vn_audio_context('vn_musicroom').vn_audio_pause_revision
    click id 'vn_component_audio_music_musicloop' pos (.5,.5)
    click id 'vn_component_audio_music_musicshuffle' pos (.5,.5)
    assert eval vn_audio_context('vn_musicroom').pause and vn_audio_context('vn_musicroom').vn_audio_pause_revision == qa_room_pause_revision
    click id 'vn_component_audio_music_musicshuffle' pos (.5,.5)
    click id 'vn_component_audio_music_musicloop' pos (.5,.5)
    click id 'vn_component_audio_music_musicplaypause' pos (.5,.5)
    assert eval not vn_audio_context('vn_musicroom').pause
    click id 'vn_component_audio_music_musicstop' pos (.5,.5)
    assert eval not vn_audio_context('music').pause
    click id 'vn_component_audio_music_musicnext' pos (.5,.5)
    assert eval qa_audio_state('vn_musicroom')['path'] == 'assets/first.wav'
    click id 'vn_component_audio_music_list_assets/second.wav' pos (.5,.5)
    assert eval vn_audio_context('music').pause
    run FileSave('audio-room', confirm=False, slot=True)
    run FileLoad('audio-room', confirm=False, slot=True)
    pause until eval 'audio_collection' in vn_ui_open_pages
    pause until eval qa_audio_state('vn_musicroom').get('started')
    click id 'vn_component_audio_music_musicstop' pos (.5,.5)
    assert eval not vn_audio_context('music').pause and not vn_audio_context('vn_music_track_2').pause
    click id 'vn_component_audio_music_list_assets/second.wav' pos (.5,.5)
    run FileSave('audio-room', confirm=False, slot=True)
    screenshot '05-custom-music-room.png'
    run Function(vn_ui_close_page, 'audio_collection')

testcase same_template_two_instances:
    pause until screen 'main_menu'
    run Function(vn_ui_open_page, 'audio_dual')
    pause until eval len([record for record in vn_audio_source_requests.values() if record['component'] == 'audio_dual_source']) == 1
    $ qa_plain_source = next(record for record in vn_audio_source_requests.values() if record['component'] == 'audio_dual_source')
    $ qa_plain_claim = dict(qa_plain_source['claim'])
    run Confirm('同一模板的第二个实例', NullAction())
    pause until screen 'confirm'
    pause until eval len([record for record in vn_audio_source_requests.values() if record['component'] == 'audio_dual_source']) == 2
    assert eval len(set(record['channel'] for record in vn_audio_source_requests.values() if record['component'] == 'audio_dual_source')) == 2
    screenshot '07-two-instances.png'
    click id 'vn_component_audio_dual_no' pos (.5,.5)
    pause until eval renpy.get_screen('confirm') is None
    pause until eval len([record for record in vn_audio_source_requests.values() if record['component'] == 'audio_dual_source']) == 1
    assert eval vn_audio_owns(qa_plain_source['channel'], qa_plain_claim) and not qa_audio_state(qa_plain_source['channel'])['ended']
    run Function(vn_ui_close_page, 'audio_dual')
    pause until eval not any(record['component'] == 'audio_dual_source' for record in vn_audio_source_requests.values())
`;
const coldTests = shared + `
testcase cold_load_restores_actual_context:
    pause until screen 'main_menu'
    assert eval renpy.can_load('audio-cold')
    run FileLoad('audio-cold', confirm=False, slot=True)
    pause until '音源存档验收。'
    assert eval vn_audio_context('music').pause and qa_audio_state('music')['path'] == 'assets/second.wav'
    assert eval .03 < vn_audio_gain(qa_audio_state('music')) < .4 and qa_audio_state('music')['position'] > .7
    assert eval qa_audio_state('vn_source_sound_0')['ended'] and renpy.music.get_playing(channel='vn_source_sound_0') is None
    pause until eval qa_audio_state('vn_music_track_2').get('started')
    assert eval qa_audio_state('vn_music_track_2')['position'] > .5
    pause until eval vn_audio_clips and qa_audio_state(next(iter(vn_audio_clips))).get('started')
    $ qa_cold_clip_serial = vn_audio_context(next(iter(vn_audio_clips))).last_changed
    pause .2
    assert eval vn_audio_context(next(iter(vn_audio_clips))).last_changed == qa_cold_clip_serial
    run Function(qa_audio_report, 'cold-load-fade')
    screenshot '04-cold-load.png'
    run Function(qa_resume_same_request)
    assert eval qa_same_request_preserved
    run MainMenu(confirm=False)
    pause until screen 'main_menu'
    click id 'vn_main_start' pos (.5,.5)
    pause until '音源存档验收。'
    assert eval renpy.can_load('audio-cold') and not vn_audio_source_channels

testcase cold_music_room_releases_only_owned_pause:
    pause until screen 'main_menu'
    run FileLoad('audio-room', confirm=False, slot=True)
    pause until eval 'audio_collection' in vn_ui_open_pages
    pause until eval qa_audio_state('vn_musicroom').get('started')
    run Function(vn_audio_pause, 'vn_music_track_2', False)
    run Function(vn_audio_pause, 'vn_music_track_2', True)
    click id 'vn_component_audio_music_musicstop' pos (.5,.5)
    assert eval not vn_audio_context('music').pause and vn_audio_context('vn_music_track_2').pause
    screenshot '06-cold-room.png'
`;
try {
  const project = projectSchema.parse(audioSourceFixture('通用音频原生验收'));
  await fs.mkdir(source, { recursive: true }); await writeAudioSourceAssets(source);
  await isolateRenpySaves(output);
  await fs.writeFile(path.join(output, 'project.json'), JSON.stringify(project, null, 2));
  const built = await buildProject({ project, projectDir: source, outputDir: game, sdkRoot: sdk, development: true, freshGame: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics));
  assert.ok(built.ok, built.log); assert.deepEqual(built.diagnostics.filter(issue => issue.severity === 'error'), []);
  const runs: Record<string, unknown>[] = [];
  for (const [label, tests, count] of [['warm', warmTests, 7], ['cold', coldTests, 2]] as const) {
    await fs.writeFile(path.join(output, label + '-tests.rpy'), tests);
    await fs.writeFile(path.join(game, 'game/zz_audio_acceptance.rpy'), tests);
    const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: path.join(output, 'saves'), timeoutMs: 210000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' }, onData: text => process.stdout.write(text) });
    await fs.writeFile(path.join(output, label + '.log'), result.log);
    const run = { label }; runs.push(run); report.runs = runs; recordFlowNativeResult(run, tests, result, count);
  }
  report.status = 'passed';
} catch (error) { failure = error; report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error); }
finally { const cleanup = await finishFlowNativeVerification(output, game, report, previousSaves); failure ??= cleanup; }
if (failure) throw failure;
