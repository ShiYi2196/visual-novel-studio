import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { blueprintFromPerformance, exposePerformanceInputs, performanceInputs } from '../src/core/blueprint-authoring';
import { projectSchema, type StageAction } from '../src/core/model';
import { buildProject, runRenpy } from '../src/runtime/service';
import { actorMotionCompositionFixture, compositionShow } from '../tests/fixtures/actor-motion-composition';
import { finishFlowNativeVerification, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { signalGif } from './lib/timed-gif-fixture';

const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? 'E:/Tools/renpy-8.5.3-sdk');
const output = path.join(path.resolve(process.env.VNS_ARTIFACT_ROOT ?? 'artifacts/character-animation-composition-2026-12-01'), 'runtime', `run-${new Date().toISOString().replaceAll(':', '-')}-${randomUUID().slice(0, 8)}`);
const source = path.join(output, 'source'), game = path.join(output, 'game'), saves = path.join(output, 'saves');
const previousSaves = process.env.RENPY_PATH_TO_SAVES;
const { project } = actorMotionCompositionFixture();
const show = compositionShow('hero', { instanceId: '2', actorMotion: { id: 'ensemble' } });
const graph = blueprintFromPerformance(project, [show], '动态角色入场');
const input = performanceInputs(graph).find(port => port.pinId === 'characterId');
assert.ok(input); exposePerformanceInputs(graph, [input]); project.blueprints.push(graph);
const play = (id: string, duration?: number, amount?: number): Extract<StageAction, { kind: 'playActorMotion' }> => ({ kind: 'playActorMotion', characterId: 'hero', instanceId: '2', wait: false, motion: { source: 'preset', id, duration, amount } });
const passage = project.nodes.find(node => node.kind === 'passage')!;
passage.lines = [
  { id: 'ready', text: 'Ready.', actions: [compositionShow('hero')] },
  { id: 'moving', text: 'Ensemble running.', actions: [{ kind: 'blueprint', blueprintId: graph.id, inputs: { [graph.exposedInputs[0].id]: 'hero' } }] },
  { id: 'hold', text: 'The pose stays.', actions: [] },
  { id: 'quick', text: 'Solo clip.', actions: [play('nudge', .3)] },
  { id: 'replay', text: 'Short ensemble.', actions: [play('ensemble', 2, .5)] },
  { id: 'exit', text: 'Ensemble exit.', actions: [{ kind: 'hide', characterId: 'hero', instanceId: '2', transition: 'none', actorMotion: { id: 'ensemble', duration: 2, amount: 0 }, wait: false }] },
  { id: 'done', text: 'Finished.', actions: [] },
];

const tests = `
init -999 python:
    import renpy as qa_engine
    qa_engine.safe_mode_checked = True
${flowRuntimeTraceSource(output)}
default qa_actor_events = []
init 100 python:
    qa_actor_original = vn_actor_composition_dispatch
    def qa_actor_observe(action):
        qa_actor_original(action)
        qa_actor_events.append((action['kind'], action.get('assetId'), action.get('instanceId')))
    vn_actor_composition_dispatch = qa_actor_observe
    def qa_advance():
        renpy.test.testmouse.click_mouse(1, 764, 42)
    def qa_display(tag):
        return renpy.display.core.displayable_by_tag('master', tag)
    def qa_relative(value, extent):
        coordinate = renpy.display.position.position.from_any(value)
        return coordinate.relative + coordinate.absolute / float(extent)
    def qa_pose(tag):
        state = qa_display(tag).state
        return [qa_relative(state.xpos, config.screen_width), qa_relative(state.ypos, config.screen_height), float(state.rotate or 0)]
    def qa_match(tag, x, angle):
        obj = qa_display(tag)
        return obj is not None and abs(qa_pose(tag)[0] - x) < .003 and abs(qa_pose(tag)[2] - angle) < .3
    def qa_pixels(x, y):
        surface = renpy.display.draw.screenshot(renpy.display.interface.surftree)
        width, height = surface.get_size()
        return list(surface.get_at((int(width*x), int(height*y))))[:3]
    def qa_visible(asset):
        return any(entry['data'].get('assetId') == asset and renpy.showing(tag) for tag, entry in vn_visual_instances.items())
    def qa_playing():
        return [state['instanceId'] for channel, state in vn_audio_clips.items() if state['assetId'] == 'bell' and renpy.music.get_playing(channel=channel)]
    def qa_count(asset):
        return sum(1 for kind, asset_id, identity in qa_actor_events if asset_id == asset)
    def qa_run(tag):
        return next((run for run in vn_actor_composition_runs if run['tag'] == tag), None)
    def qa_sample_checkpoint(name, tag):
        current = qa_run(tag)
        qa_trace(name, index=current['index'], elapsed=current['motion'].elapsed(True), pose=qa_pose(tag), events=list(qa_actor_events), scene=qa_scene_status())
    def qa_before_save():
        with open(${JSON.stringify(path.join(output, 'traces/before-save.json').replaceAll('\\', '/'))}, encoding='utf-8') as saved:
            return qa_trace_json.load(saved)['values']
    def qa_actor_snapshot(name):
        values = {}
        for tag in ('vn_actor_hero', 'vn_numbered_actor_2_hero', 'vn_numbered_actor_2_guest'):
            actor = vn_actor_instances.get(tag, {})
            motion = actor.get('running_named_motion')
            values[tag] = dict(visible=renpy.showing(tag), drawn=qa_pose(tag) if qa_display(tag) else None, saved=actor.get('pose'), lifetime=actor.get('lifetime'), elapsed=motion.elapsed(True) if motion else None, end=motion.value(motion.duration) if motion else None)
        qa_trace(name, actors=values, stage_clock=vn_stage_clock(), stage_delta=vn_stage_render_delta(), events=list(qa_actor_events))
    def qa_scene_status():
        owner = renpy.context()
        saved = getattr(owner, 'vn_motion_scene_delta', None)
        return dict(statement=repr(renpy.game.context().current), returns=repr(renpy.get_return_stack()), saved=repr(saved['statement']) if saved else None, owned=saved['owner'] is owner if saved else None, tags=list(saved['tags']) if saved else [], visible=list(renpy.get_showing_tags()), visuals=list(vn_visual_instances))
    def qa_observe_load():
        qa_trace('load-callback', scene=qa_scene_status())
    config.after_load_callbacks.append(qa_observe_load)

testsuite global:
    before testcase:
        $ _test.timeout = 25
        $ _test.screenshot_directory = 'tests/screenshots'
        $ preferences.text_cps = 0
        $ preferences.transitions = 2
        $ preferences.afm_enable = False
    teardown:
        exit

testcase composition_real_stage_and_recovery:
    pause until screen 'main_menu'
    click id 'vn_main_start'
    pause until 'Ready.'
    $ hero = 'vn_numbered_actor_2_hero'
    $ guest = 'vn_numbered_actor_2_guest'
    assert eval qa_match('vn_actor_hero', .2, 0) and not renpy.showing(hero)
    $ qa_advance()
    pause until 'Ensemble running.'
    pause until eval qa_run(hero) is not None
    assert eval qa_run(hero)['motion'].motion['amount'] == 2 and qa_run(hero)['motion'].duration == 4
    pause until eval qa_visible('signal') and qa_match(hero, .3, 8)
    assert eval renpy.showing(guest) and qa_pixels(.76, .54)[1] > 120
    $ initial_signal = qa_pixels(.5, .22)
    run Function(qa_sample_checkpoint, 'before-save', hero, _update_screens=False)
    run Function(renpy.save, 'middle')
    run ShowMenu('preferences')
    pause until screen 'preferences'
    $ menu_count = len(qa_actor_events)
    pause 1.6
    assert eval len(qa_actor_events) == menu_count and qa_count('movie') == 0
    click id 'vn_game_menu_return'
    pause until 'Ensemble running.'
    pause until eval qa_playing()
    assert eval qa_count('bell') == 1 and qa_match(guest, .76, 10)
    pause until eval qa_visible('signal') and qa_pixels(.5, .22) != initial_signal
    assert eval max(initial_signal) > 120 and max(qa_pixels(.5, .22)) > 120
    run Function(qa_trace, 'active-audio', channels=qa_playing(), pose=qa_pose(guest), gif_first=initial_signal, gif_next=qa_pixels(.5, .22))
    screenshot '01-multiple-actors-gif-audio.png'
    pause until eval qa_visible('movie') and qa_pixels(.5, .22)[2] > 130
    assert eval not qa_visible('signal') and qa_match(hero, .5, 8)
    screenshot '02-webm-and-final-pose.png'
    run Function(renpy.load, 'middle')
    pause until 'Ensemble running.'
    run Function(qa_sample_checkpoint, 'after-load', hero, _update_screens=False)
    assert eval qa_run(hero) is not None and qa_run(hero)['index'] >= qa_before_save()['index'] and qa_count('movie') == 0
    assert eval qa_before_save()['elapsed'] - .16 < qa_run(hero)['motion'].elapsed(True) < qa_before_save()['elapsed'] + .55
    assert eval renpy.showing(guest) and qa_visible('signal')
    pause until eval qa_playing()
    assert eval qa_count('bell') == 1 and qa_count('signal') == 1
    pause until eval qa_visible('movie') and qa_match(hero, .5, 8)
    pause until eval qa_run(hero) is None
    assert eval qa_count('movie') == 1 and qa_match('vn_actor_hero', .2, 0)
    run Function(qa_actor_snapshot, 'complete-before-advance', _update_screens=False)
    $ qa_advance()
    pause until 'The pose stays.'
    run Function(qa_actor_snapshot, 'held-next-line', _update_screens=False)
    assert eval qa_match(hero, .5, 8) and qa_match(guest, .76, 10)
    $ qa_advance()
    pause until 'Solo clip.'
    pause until eval qa_match(hero, .6, 8)
    assert eval 'ownerClips' not in vn_actor_instances[hero]['running_named_motion'].motion
    run Rollback(force=True, checkpoints=1)
    pause until 'The pose stays.'
    assert eval qa_match(hero, .5, 8) and qa_count('bell') == 1
    run Function(qa_trace, 'rollback-to-held', pose=qa_pose(hero), cues=qa_actor_events)
    $ qa_advance()
    pause until 'Solo clip.'
    pause until eval qa_match(hero, .6, 8)
    $ qa_advance()
    pause until 'Short ensemble.'
    assert eval qa_run(hero)['motion'].motion['amount'] == .5 and qa_run(hero)['motion'].duration == 2
    pause until eval qa_run(hero) is None
    assert eval qa_match(hero, .675, 8) and qa_count('movie') == 2
    $ qa_advance()
    pause until 'Ensemble exit.'
    $ ghost = 'vn_departure_' + hero
    assert eval not renpy.showing(hero) and ghost in vn_actor_departures and qa_run(hero) is not None
    assert eval abs(vn_actor_departures[ghost].motion.value(1.9)[0] - .675) < .003
    pause until eval qa_count('movie') == 3
    pause until eval qa_run(hero) is None
    $ qa_advance()
    pause until 'Finished.'
    assert eval not renpy.showing(hero) and not renpy.showing(ghost) and qa_match('vn_actor_hero', .2, 0)
    run Function(qa_trace, 'completed', events=qa_actor_events, remaining_runs=len(vn_actor_composition_runs))
    screenshot '03-legacy-and-composed-exit.png'
`;

const report: Record<string, unknown> = { status: 'running', output, sdk, temporaryPaths: [source, game, saves, path.join(output, 'renpy-saves')] };
let failure: unknown;
try {
  await fs.mkdir(source, { recursive: true }); await isolateRenpySaves(output);
  for (const [name, color] of [['hero', [230, 32, 56, 255]], ['guest', [45, 210, 72, 255]]] as const) {
    const png = new PNG({ width: 80, height: 120 });
    for (let index = 0; index < png.data.length; index += 4) png.data.set(color, index);
    await fs.writeFile(path.join(source, name + '.png'), PNG.sync.write(png));
  }
  const ffmpeg = process.env.VNS_FFMPEG ?? 'ffmpeg';
  execFileSync(ffmpeg, ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x194ce8:s=32x32:r=20:d=2', '-c:v', 'libvpx', '-pix_fmt', 'yuv420p', '-an', path.join(source, 'marker.webm')], { windowsHide: true, timeout: 30_000 });
  execFileSync(ffmpeg, ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=370:duration=2', path.join(source, 'bell.wav')], { windowsHide: true, timeout: 30_000 });
  await fs.writeFile(path.join(source, 'signal.gif'), signalGif);
  const validated = projectSchema.parse(project);
  await fs.writeFile(path.join(output, 'fixture.vns.json'), JSON.stringify(validated, null, 2));
  await fs.writeFile(path.join(output, 'testcases.rpy'), tests);
  const built = await buildProject({ project: validated, projectDir: source, outputDir: game, sdkRoot: sdk, development: true });
  await fs.writeFile(path.join(output, 'build.json'), JSON.stringify(built, null, 2));
  assert.equal(built.ok, true, JSON.stringify(built.diagnostics));
  await fs.copyFile(path.join(game, 'game/story.rpy'), path.join(output, 'generated-story.rpy'));
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: saves, timeoutMs: 180000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' }, onData: text => process.stdout.write(text) });
  await fs.writeFile(path.join(output, 'run.log'), result.log); recordFlowNativeResult(report, tests, result, 1);
  report.status = 'passed';
} catch (error) {
  failure = error; report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error);
} finally {
  const cleanup = await finishFlowNativeVerification(output, game, report, previousSaves); failure ??= cleanup;
}
if (failure) throw failure;
