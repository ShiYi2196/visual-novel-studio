import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { blueprintFromPerformance } from '../src/core/blueprint-authoring';
import { sampleActorMotion, type ResolvedActorMotion } from '../src/core/actor-motion';
import { characterStationPose, recordActorMotionStation } from '../src/core/character-station-import';
import { addLineTrack, createLinePerformance, putLineCue } from '../src/core/line-performance';
import { createProject, projectSchema, type ActorMotionDefinition, type StageAction } from '../src/core/model';
import { arrangePerformanceTimeline, performanceTimeline } from '../src/core/performance-timeline';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';

const root = path.resolve('.');
const output = path.join(path.resolve(process.env.VNS_ARTIFACT_ROOT ?? 'artifacts/creator-backlog-2026-12-01/motion'), 'runtime', `run-${new Date().toISOString().replaceAll(':', '-')}-${randomUUID().slice(0, 8)}`);
const source = path.join(output, 'source'), game = path.join(output, 'game'), saves = path.join(output, 'saves');
const sdk = process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime');
const previousSaves = process.env.RENPY_PATH_TO_SAVES;
const raw = createProject('角色动画实际运行验证');
raw.width = 800; raw.height = 450;
raw.playerDefaults = { textSpeed: 0, fullscreen: false, masterVolume: 0 };
const drop: ActorMotionDefinition = { id: 'drop', name: '从天而降', phase: 'enter', duration: 1.5, amount: 1, curves: { y: [{ at: 0, value: -.8, easing: 'linear' }, { at: 1, value: 0, easing: 'linear' }] } };
const rise: ActorMotionDefinition = { id: 'rise', name: '向上离场', phase: 'exit', duration: 1.6, amount: 1, curves: { y: [{ at: 0, value: 0, easing: 'linear' }, { at: 1, value: -.8, easing: 'linear' }] } };
raw.characters = [{ id: 'actor', name: '验收角色', color: '#ffffff', expressions: [{ id: 'normal', name: '通常', assetId: 'red' }, { id: 'happy', name: '开心', assetId: 'green' }], actorMotions: [drop, rise], defaultActorMotions: { exit: { id: 'rise', duration: .3 } }, actorTransitions: { expression: { mode: 'dissolve', duration: .2 } }, displayPresets: [{ id: 'station', name: '目标站位', x: .72, y: .72, scale: 1, useDefaultFraming: false }] }];
const colors = { red: [220, 40, 50, 255], green: [30, 210, 70, 255], dark: [6, 8, 12, 255] } as const;
for (const name of Object.keys(colors)) raw.assets.push({ id: name, name, kind: 'image', path: name + '.png', width: name === 'dark' ? 800 : 120, height: name === 'dark' ? 450 : 180 });
type Show = Extract<StageAction, { kind: 'show' }>;
const show = (change: Partial<Show> = {}): Show => ({ kind: 'show', characterId: 'actor', expressionId: 'normal', x: .25, y: .72, scale: 1, layer: 10, transition: 'none', lifetime: 'persistent', ...change });
const primary = show({ actorMotion: false });
const numbered = show({ instanceId: '2', presetId: 'station', actorMotion: { id: 'drop', duration: 1.2, amount: .5 }, wait: false });
const blueprint = blueprintFromPerformance(raw, [numbered], '蓝图驱动编号分身入场');
raw.blueprints.push(blueprint);
const repeatTimeline = blueprintFromPerformance(raw, [{ ...numbered, transition: 'dissolve', duration: 1.4 }], '已落地角色的同姿势时间轴续显');
raw.blueprints.push(repeatTimeline);
const repeatLayout = performanceTimeline(raw, repeatTimeline);
arrangePerformanceTimeline(raw, repeatTimeline, repeatLayout.clips, repeatLayout.tracks);
const universal: ActorMotionDefinition = { id: 'nearer', phase: 'any', name: '靠近', duration: .25, amount: 1, curves: { x: [{ at: 0, value: 0, mode: 'add', easing: 'linear' }, { at: 1, value: .1, mode: 'add', easing: 'linear' }] } };
raw.characters[0].actorMotions!.push(universal);
const chained = createLinePerformance('chained_performance');
const actorTrack = addLineTrack(chained, 'actor', { characterId: 'actor' });
const textTrack = addLineTrack(chained, 'dialogue');
putLineCue(chained, textTrack.id, 0, { kind: 'lineText' });
putLineCue(chained, actorTrack.id, .05, { kind: 'playActorMotion', characterId: 'actor', motion: { source: 'preset', id: 'nearer' }, wait: false });
putLineCue(chained, actorTrack.id, 1, { kind: 'playActorMotion', characterId: 'actor', wait: false, motion: { source: 'inline', duration: .2, curves: {
  y: [{ at: 0, value: 0, mode: 'add', easing: 'linear' }, { at: 1, value: -.06, mode: 'add', easing: 'linear' }],
  scale: [{ at: 0, value: 1, mode: 'fixed', easing: 'linear' }, { at: 1, value: .8, mode: 'fixed', easing: 'linear' }],
  rotation: [{ at: 0, value: 0, mode: 'add', easing: 'linear' }, { at: 1, value: 15, mode: 'add', easing: 'linear' }],
  opacity: [{ at: 0, value: 1, mode: 'fixed', easing: 'linear' }, { at: 1, value: .75, mode: 'fixed', easing: 'linear' }],
} } });
putLineCue(chained, actorTrack.id, 2, { kind: 'playActorMotion', characterId: 'actor', motion: { source: 'preset', id: 'nearer' }, wait: false });
const passage = raw.nodes.find(node => node.kind === 'passage')!;
const importBase = { x: .75, y: .66, scale: .8, rotation: 15, opacity: .75 };
const importedMotion: ResolvedActorMotion = { id: '', duration: .4, amount: 2, curves: { x: [{ at: 0, value: 0, mode: 'add', easing: 'linear' }, { at: 1, value: .4, mode: 'fixed', easing: 'ease' }] } };
importedMotion.curves = recordActorMotionStation(importedMotion, 1, importBase, characterStationPose(raw, 'actor', 'station', importBase.scale, 'normal'), 'add');
const importedPose = sampleActorMotion(importBase, importedMotion, 1);
passage.lines = [
  { id: 'seed', text: 'Ready.', actions: [{ kind: 'background', assetId: 'dark', transition: 'none' }, primary] },
  { id: 'entry', text: 'Entering.', actions: [{ kind: 'blueprint', blueprintId: blueprint.id }] },
  { id: 'repeat', text: 'Same actor.', actions: [{ kind: 'blueprint', blueprintId: repeatTimeline.id }] },
  { id: 'expression', text: 'New expression.', actions: [{ ...numbered, wait: true, expressionId: 'happy' }] },
  { id: 'explicit', text: 'Departing.', actions: [{ kind: 'hide', characterId: 'actor', instanceId: '2', actorMotion: { id: 'rise', duration: 1.2, amount: .5 }, transition: 'none', wait: false }] },
  { id: 'reset', text: 'Automatic setup.', actions: [show({ x: .72, instanceId: '3', lifetime: 'line', actorMotion: { id: 'drop', duration: 0 } })] },
  { id: 'automatic', text: 'Automatic exit.', actions: [] },
  { id: 'new_clip', text: 'Actor clip held.', actions: [{ kind: 'playActorMotion', characterId: 'actor', motion: { source: 'preset', id: 'nearer' }, wait: true }, { kind: 'pause', seconds: .15 }, { kind: 'playActorMotion', characterId: 'actor', motion: { source: 'inline', duration: .25, curves: { x: [{ at: 0, mode: 'add', value: 0, easing: 'linear' }, { at: 1, mode: 'fixed', value: .55, easing: 'linear' }] } }, wait: true }] },
  { id: 'parallel', text: 'Parallel.', actions: [show({ instanceId: '4', actorMotion: { id: 'nearer', blend: 'parallel' }, transition: 'dissolve', duration: .6, wait: false })] },
  { id: 'serial', text: 'Serial exit.', actions: [{ kind: 'hide', characterId: 'actor', instanceId: '4', transition: 'dissolve', duration: .6, actorMotion: { id: 'nearer', blend: 'after' }, wait: false }] },
  { id: 'chained_line', text: 'One line, three clips.', actions: [chained] },
  { id: 'after_chain', text: 'The pose stays here.', actions: [] },
  { id: 'imported', text: 'Imported station.', actions: [{ kind: 'playActorMotion', characterId: 'actor', motion: { source: 'inline', duration: importedMotion.duration, amount: importedMotion.amount, curves: importedMotion.curves }, wait: true }] },
  { id: 'after_imported', text: 'Imported pose is retained.', actions: [] },
];
const report: Record<string, unknown> = { status: 'running', output, temporaryPaths: [source, game, saves, path.join(output, 'renpy-saves')] };
const tests = `
init -999 python:
    import renpy as qa_engine
    qa_engine.safe_mode_checked = True
${flowRuntimeTraceSource(output)}
init python:
    import time as qa_time
    def qa_display(tag):
        return renpy.display.core.displayable_by_tag("master", tag)
    def qa_visible_pose():
        state = qa_display("vn_actor_actor").state
        return tuple(float(value) for value in (state.xpos, state.ypos, state.zoom, state.rotate or 0.0, state.alpha))
    def qa_pose_matches(expected):
        return all(abs(left - right) < .002 for left, right in zip(qa_visible_pose(), expected))
    def qa_click():
        renpy.test.testmouse.click_mouse(1, 760, 80)
    def qa_pixel(x, y):
        surface = renpy.display.draw.screenshot(renpy.display.interface.surftree)
        width, height = surface.get_size()
        return list(surface.get_at((int(width*x), int(height*y))))[:3]
    def qa_motion(tag):
        current = qa_display(tag)
        while current is not None:
            motion = getattr(current, "function", None)
            if isinstance(motion, VNActorNamedMotion):
                return motion
            current = getattr(current, "child", None)
        return None
    def qa_departure_position(tag):
        motion = vn_actor_departures[tag].motion
        return motion.value(motion.elapsed())

testsuite global:
    before testcase:
        $ _test.timeout = 25
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
        $ preferences.transitions = 2
        $ preferences.afm_enable = False
    teardown:
        exit

testcase named_entry_expression_and_numbered_exit:
    pause until screen "main_menu"
    click id "vn_main_start"
    pause until "Ready."
    $ first = qa_display("vn_actor_actor")
    assert eval first is not None and qa_pixel(.25, .5)[0] > 170
    $ qa_click()
    pause until "Entering."
    $ tag = "vn_numbered_actor_2_actor"
    $ drop = qa_motion(tag)
    assert eval drop is not None and drop.duration == 1.2 and drop.motion["amount"] == .5
    assert eval .30 < drop.value(0)[1] < .34 and .70 < drop.value(drop.duration)[1] < .74
    assert eval drop.elapsed() < drop.duration
    screenshot "01-early-entrance.png"
    pause 1.25
    assert eval .71 < float(qa_display(tag).state.ypos) < .73 and .71 < float(qa_display(tag).state.xpos) < .73
    assert eval qa_pixel(.72, .5)[0] > 170 and qa_pixel(.72, .22)[0] < 60
    run Function(qa_trace, "landed", pixels=qa_pixel(.72, .5), placement=[qa_display(tag).state.xpos, qa_display(tag).state.ypos])
    screenshot "02-landed.png"
    $ numbered_actor = qa_display(tag)
    $ repeat_started = qa_time.monotonic()
    $ qa_click()
    pause until "Same actor."
    $ repeat_elapsed = qa_time.monotonic() - repeat_started
    assert eval repeat_elapsed < .7
    assert eval qa_display(tag) is numbered_actor and qa_display("vn_actor_actor") is first
    run Function(qa_trace, "same-pose-timeline", seconds=repeat_elapsed, authored_fallback=1.4)
    $ qa_click()
    pause until "New expression."
    pause .1
    assert eval vn_actor_instances[tag]["expressionId"] == "happy" and qa_pixel(.72, .5)[1] > 140
    assert eval qa_display("vn_actor_actor") is first
    $ qa_click()
    pause until "Departing."
    $ ghost = "vn_departure_" + tag
    assert eval tag not in vn_actor_instances and qa_display("vn_actor_actor") is first
    assert eval ghost in vn_actor_departures and .31 <= qa_departure_position(ghost)[1] <= .72
    assert eval qa_pixel(.72, .48)[1] > 140
    screenshot "03-leaving.png"
    pause 1.25
    assert eval qa_pixel(.72, .48)[1] < 60 and qa_pixel(.25, .5)[0] > 170
    $ qa_click()
    pause until "Automatic setup."
    assert eval ghost not in vn_actor_departures and qa_pixel(.72, .5)[0] > 170
    $ started = qa_time.monotonic()
    $ qa_click()
    pause until "Automatic exit."
    assert eval qa_time.monotonic() - started >= .24
    assert eval not renpy.showing("vn_numbered_actor_3_actor") and qa_pixel(.72, .5)[0] < 60 and qa_display("vn_actor_actor") is first
    screenshot "04-automatic-exit.png"
    $ qa_click()
    pause until "Actor clip held."
    $ held = qa_motion("vn_actor_actor")
    assert eval held is not None and abs(held.pose[0] - .35) < .001 and abs(held.value(held.duration)[0] - .55) < .001
    assert eval qa_pixel(.55, .5)[0] > 170 and qa_pixel(.25, .5)[0] < 60
    pause .25
    assert eval abs(float(qa_display("vn_actor_actor").state.xpos) - .55) < .001
    screenshot "05-retained-final-pose.png"
    $ qa_click()
    pause until "Parallel."
    $ parallel = qa_motion("vn_numbered_actor_4_actor")
    assert eval parallel is not None and abs(parallel.duration - .6) < .001 and abs(parallel.value(.30)[0] - .35) < .001 and abs(parallel.value(.30)[4] - .5) < .001
    pause .65
    $ qa_click()
    pause until "Serial exit."
    $ serial = vn_actor_departures["vn_departure_vn_numbered_actor_4_actor"].motion
    assert eval abs(serial.duration - .85) < .001 and abs(serial.value(.3)[4] - .5) < .001 and serial.value(.7)[4] == 0 and serial.value(.7)[0] > serial.value(.6)[0]
    run Function(qa_trace, "blended-motion", parallel=list(parallel.value(.3)), serial=list(serial.value(.7)), held=list(held.value(held.duration)))
    screenshot "06-serial-exit.png"
    $ qa_click()
    pause until "One line, three clips."
    pause until eval qa_pose_matches((.65, .72, 1, 0, 1))
    pause .18
    assert eval qa_pose_matches((.65, .72, 1, 0, 1))
    pause until eval qa_pose_matches((.65, .66, .8, 15, .75))
    pause .18
    assert eval qa_pose_matches((.65, .66, .8, 15, .75))
    pause until eval qa_pose_matches((.75, .66, .8, 15, .75))
    assert eval qa_pixel(.75, .49)[0] > 110
    run Function(qa_trace, "chained-sheet-end", pose=list(qa_visible_pose()))
    $ qa_click()
    pause until "The pose stays here."
    assert eval qa_pose_matches((.75, .66, .8, 15, .75))
    run Function(qa_trace, "chained-next-line", pose=list(qa_visible_pose()))
    screenshot "07-line-sheet-final-pose.png"
    $ qa_click()
    pause until "Imported station."
    assert eval qa_pose_matches((${importedPose.x}, ${importedPose.y}, ${importedPose.scale}, ${importedPose.rotation}, ${importedPose.opacity}))
    assert eval qa_motion("vn_actor_actor").motion["curves"]["x"][-1]["mode"] == "fixed"
    assert eval qa_motion("vn_actor_actor").motion["curves"]["y"][-1]["mode"] == "add"
    run Function(qa_trace, "station-import", pose=list(qa_visible_pose()))
    screenshot "08-imported-station.png"
    $ qa_click()
    pause until "Imported pose is retained."
    assert eval qa_pose_matches((${importedPose.x}, ${importedPose.y}, ${importedPose.scale}, ${importedPose.rotation}, ${importedPose.opacity}))
`;
let failure: unknown;
try {
  await fs.mkdir(source, { recursive: true });
  await isolateRenpySaves(output);
  const project = projectSchema.parse({ ...raw, schemaVersion: 29 });
  for (const asset of project.assets) {
    const png = new PNG({ width: asset.width!, height: asset.height! });
    const rgba = colors[asset.id as keyof typeof colors];
    for (let index = 0; index < png.data.length; index += 4) png.data.set(rgba, index);
    await fs.writeFile(path.join(source, asset.path), PNG.sync.write(png));
  }
  await fs.writeFile(path.join(output, 'fixture.vns.json'), JSON.stringify(project, null, 2));
  await fs.writeFile(path.join(output, 'testcases.rpy'), tests);
  const built = await buildProject({ project, projectDir: source, outputDir: game, sdkRoot: sdk, development: true });
  await fs.writeFile(path.join(output, 'build.json'), JSON.stringify(built, null, 2));
  assert.equal(built.ok, true, JSON.stringify(built.diagnostics));
  await fs.copyFile(path.join(game, 'game/story.rpy'), path.join(output, 'generated-story.rpy'));
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: saves, timeoutMs: 180000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' }, onData: text => process.stdout.write(text) });
  await fs.writeFile(path.join(output, 'run.log'), result.log);
  recordFlowNativeResult(report, tests, result, 1);
  report.status = 'passed';
} catch (error) {
  failure = error; report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error);
} finally {
  const cleanup = await finishFlowNativeVerification(output, game, report, previousSaves);
  failure ??= cleanup;
}
if (failure) throw failure;
