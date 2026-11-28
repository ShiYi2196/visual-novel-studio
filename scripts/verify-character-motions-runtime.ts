import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { blueprintFromPerformance } from '../src/core/blueprint-authoring';
import { createProject, projectSchema, type ActorMotionDefinition, type StageAction } from '../src/core/model';
import { arrangePerformanceTimeline, performanceTimeline } from '../src/core/performance-timeline';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';

const root = path.resolve('.');
const output = path.join(path.resolve(process.env.VNS_ARTIFACT_ROOT ?? 'artifacts/character-motions-2026-11-27'), 'runtime', `run-${new Date().toISOString().replaceAll(':', '-')}-${randomUUID().slice(0, 8)}`);
const source = path.join(output, 'source'), game = path.join(output, 'game'), saves = path.join(output, 'saves');
const sdk = process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime');
const previousSaves = process.env.RENPY_PATH_TO_SAVES;
const raw = createProject('角色动画实际运行验证');
raw.schemaVersion = 19; raw.width = 800; raw.height = 450;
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
const passage = raw.nodes.find(node => node.kind === 'passage')!;
passage.lines = [
  { id: 'seed', text: 'Ready.', actions: [{ kind: 'background', assetId: 'dark', transition: 'none' }, primary] },
  { id: 'entry', text: 'Entering.', actions: [{ kind: 'blueprint', blueprintId: blueprint.id }] },
  { id: 'repeat', text: 'Same actor.', actions: [{ kind: 'blueprint', blueprintId: repeatTimeline.id }] },
  { id: 'expression', text: 'New expression.', actions: [{ ...numbered, wait: true, expressionId: 'happy' }] },
  { id: 'explicit', text: 'Departing.', actions: [{ kind: 'hide', characterId: 'actor', instanceId: '2', actorMotion: { id: 'rise', duration: 1.2, amount: .5 }, transition: 'none', wait: false }] },
  { id: 'reset', text: 'Automatic setup.', actions: [show({ x: .72, instanceId: '3', lifetime: 'line', actorMotion: { id: 'drop', duration: 0 } })] },
  { id: 'automatic', text: 'Automatic exit.', actions: [] },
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
`;
let failure: unknown;
try {
  await fs.mkdir(source, { recursive: true });
  await isolateRenpySaves(output);
  const project = projectSchema.parse(raw);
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
