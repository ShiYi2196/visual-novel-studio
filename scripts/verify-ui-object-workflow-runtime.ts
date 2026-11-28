import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { projectSchema } from '../src/core/model';
import { resolveUiLayout, type UiPixelRect } from '../src/core/ui-layout';
import { validateProject } from '../src/core/validate';
import { pythonLiteral as py } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { renderedScreenTextHelper } from './lib/renpy-screen-test';
import { findScreenshot } from './lib/text-typography';
import { createObjectWorkflowRun, objectWorkflowQa as qa, workflowComponent, workflowMember, workflowNamedRoot, workflowTree, writeObjectWorkflowAssets } from './lib/ui-object-workflow-fixture';
import { uiObjectsDigest } from './lib/ui-objects-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const { root, output, scratch, evidenceRoot } = await createObjectWorkflowRun('runtime');
const source = path.join(scratch, 'source'), game = path.join(scratch, 'game'), saves = path.join(scratch, 'saves'), temp = path.join(scratch, 'temp');
const projectFile = path.join(source, 'project.vns.json'), sdk = path.resolve(process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime'));
const previous = Object.fromEntries(['TEMP', 'TMP', 'RENPY_PATH_TO_SAVES'].map(key => [key, process.env[key]]));
const report: Record<string, unknown> = { suite: 'ui-object-workflow-runtime', status: 'running', sdk };
const captures = ['01-composed-title.png', '02-passive-after-click.png', '03-volume.png', '04-restored-title.png', '05-child-hover.png', '06-started-story.png'] as const;
type Color = readonly [number, number, number];
const pointAt = (rect: UiPixelRect, x = .5, y = .5): [number, number] => [Math.round(rect.x + x * rect.width), Math.round(rect.y + y * rect.height)];

async function loadSnapshot() {
  assert.equal(process.argv.length, 3, '请传入本轮桌面验收的 saved-project.vns.json。');
  const snapshot = path.resolve(process.argv[2]), relative = path.relative(path.join(evidenceRoot, 'editor'), snapshot).split(path.sep).join('/');
  assert.match(relative, /^run-[a-z0-9]+\/saved-project\.vns\.json$/i); assert.equal(path.relative(snapshot, await fs.realpath(snapshot)), '');
  const project = projectSchema.parse(JSON.parse(await fs.readFile(snapshot, 'utf8'))), digest = await uiObjectsDigest(snapshot);
  const desktop = JSON.parse(await fs.readFile(path.join(path.dirname(snapshot), 'report.json'), 'utf8'));
  assert.equal(desktop.suite, 'ui-object-workflow-editor'); assert.equal(desktop.status, 'passed'); assert.equal(desktop.evidence.saved.sha256, digest);
  assert.equal(project.id, qa.id); assert.equal(workflowComponent(project, qa.settings).action, 'preferences'); assert.equal(workflowComponent(project, qa.back).action, 'return');
  const passive = workflowNamedRoot(project, qa.passive), active = workflowNamedRoot(project, qa.active), volume = workflowNamedRoot(project, qa.volume);
  const passiveText = workflowMember(project, passive, 'text'), passiveImage = workflowMember(project, passive, 'image');
  const activeText = workflowMember(project, active, 'text'), icon = workflowMember(project, active, 'image'), click = workflowMember(project, active, 'button');
  const slider = workflowMember(project, volume, 'preference'), caption = workflowMember(project, volume, 'text');
  assert.deepEqual(workflowTree(project, passive).filter(member => member.kind === 'button'), []);
  const removed: string = desktop.evidence.passive.removed; assert.ok(removed && !project.ui.components.some(item => item.id === removed));
  assert.equal(passiveText.text, qa.passiveText); assert.equal(activeText.text, qa.activeText); assert.equal(click.text, ''); assert.equal(click.action, 'start');
  assert.equal(passiveImage.assetId, qa.idle.id); assert.equal(icon.assetId, qa.activeMark.id); assert.equal(icon.skin?.hover, qa.idle.id);
  assert.notEqual(icon.objectId, active.id); assert.equal(workflowComponent(project, icon.objectId!).parentId, active.id);
  assert.equal(click.objectId, active.id); assert.equal(slider.preference, 'musicVolume'); assert.ok(caption.text); assert.ok(slider.slider?.showPercentage);
  const main = resolveUiLayout(project.ui.components.filter(component => component.page === 'main'), project);
  const bounds = (id: string) => { const geometry = main.get(id); assert.ok(geometry && !geometry.clippedOut && geometry.visible && geometry.bounds.width > 0 && geometry.bounds.height > 0, `标题页对象 ${id} 没有可见范围`); return geometry.bounds; };
  const areas = { passive: bounds(passiveImage.id), active: bounds(click.id), icon: bounds(icon.id), legacy: bounds(qa.oldImage) };
  assert.deepEqual(bounds(passive.id), areas.passive); assert.deepEqual(bounds(active.id), areas.active);
  assert.ok(areas.icon.width < areas.active.width && areas.icon.height < areas.active.height);
  const iconPoint = pointAt(areas.icon); assert.ok(iconPoint[0] > areas.active.x && iconPoint[0] < areas.active.x + areas.active.width && iconPoint[1] > areas.active.y && iconPoint[1] < areas.active.y + areas.active.height);
  report.editorSnapshot = { relative, sha256: digest, bundles: desktop.evidence.bundles };
  report.references = { passive: passive.id, active: active.id, volume: volume.id, click: click.id, icon: icon.id, slider: slider.id, removed, areas };
  return { project, snapshot, digest, areas, click, slider, caption, removed };
}

type Snapshot = Awaited<ReturnType<typeof loadSnapshot>>;

function testSource({ areas, click, caption, slider, removed }: Snapshot) {
  const widget = (id: string, suffix = '') => py('vn_component_' + id + suffix), iconPoint = pointAt(areas.icon), passivePoint = pointAt(areas.passive);
  const pos = (point: number[]) => `(${point.join(', ')})`;
  return `${flowRuntimeTraceSource(output)}
${renderedScreenTextHelper}
init -999 python:
    import renpy as qa_composed_engine
    qa_composed_engine.safe_mode_checked = True

init python:
    def qa_composed_hit(horizontal, vertical):
        target = renpy.display.render.focus_at_point(horizontal, vertical)
        return target.widget if target is not None else None

    def qa_composed_title():
        words = vns_test_rendered_texts("main_menu")
        return words.count(${py(qa.passiveText)}) == 1 and words.count(${py(qa.activeText)}) == 1

    def qa_composed_percent():
        widget = renpy.get_widget("preferences", ${widget(slider.id, '_percentage')})
        return widget.get_all_text() if widget is not None else None

testsuite global:
    before testcase:
        $ _test.timeout = 22
        $ _test.transition_timeout = .05
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
        $ preferences.transitions = 0
        $ preferences.afm_enable = False
        $ qa_trace("process", pid=qa_trace_os.getpid(), savedir=config.savedir, engine=renpy.version_string)
    teardown:
        exit

testcase composed_objects_receive_only_their_installed_interactions:
    pause until screen "main_menu"
    move pos (8, 8)
    assert eval (qa_trace_os.path.normcase(config.savedir) == qa_trace_os.path.normcase(${py(saves)}))
    assert eval (qa_composed_title() and "调整音量" in vns_test_rendered_texts("main_menu"))
    assert eval (renpy.get_widget("main_menu", ${widget(removed)}) is None)
    assert eval (getattr(qa_composed_hit(${passivePoint.join(', ')}), "vn_component_id", None) is None)
    assert eval (qa_composed_hit(${iconPoint.join(', ')}) is renpy.get_widget("main_menu", ${widget(click.id)}) and renpy.get_widget("main_menu", ${widget(click.id)}) is not None)
    screenshot ${py(captures[0])}
    click pos ${pos(passivePoint)}
    pause .15
    assert eval (renpy.get_screen("main_menu") is not None and renpy.get_screen("say") is None and qa_composed_title())
    $ qa_trace("passive", words=vns_test_rendered_texts("main_menu"), point=${py(passivePoint)}, hit=getattr(qa_composed_hit(${passivePoint.join(', ')}), "vn_component_id", None))
    screenshot ${py(captures[1])}
    click id ${widget(qa.settings)} pos (.5, .5)
    pause until screen "preferences"
    assert eval (vns_test_rendered_texts("preferences").count(${py(caption.text)}) == 1 and renpy.get_widget("preferences", ${widget(slider.id, '_control')}) is not None)
    move id ${widget(slider.id, '_control')} pos (.20, .5)
    $ renpy.test.testmouse.press_mouse(1)
    pause .1
    $ qa_composed_volume_start = vn_preference_get("musicVolume")
    move id ${widget(slider.id, '_control')} pos (.80, .5)
    pause .1
    assert eval (vn_preference_get("musicVolume") > qa_composed_volume_start + .15)
    $ renpy.test.testmouse.release_mouse(1)
    pause .1
    assert eval (qa_composed_percent() == str(round(vn_preference_get("musicVolume") * 100)) + "%")
    $ qa_trace("volume", before=qa_composed_volume_start, after=vn_preference_get("musicVolume"), percentage=qa_composed_percent())
    screenshot ${py(captures[2])}
    click id ${widget(qa.back)} pos (.5, .5)
    pause until screen "main_menu"
    move pos (8, 8)
    assert eval (renpy.get_screen("preferences") is None and qa_composed_title())
    screenshot ${py(captures[3])}
    move pos ${pos(iconPoint)}
    pause until eval (vn_ui_get(${py(click.id)}, "hovered") is True)
    assert eval (qa_composed_hit(${iconPoint.join(', ')}) is renpy.get_widget("main_menu", ${widget(click.id)}) and getattr(renpy.display.focus.get_focused(), "vn_component_id", None) == ${py(click.id)})
    $ qa_trace("hover", id=getattr(renpy.display.focus.get_focused(), "vn_component_id", None), point=${py(iconPoint)})
    screenshot ${py(captures[4])}
    click pos ${pos(iconPoint)}
    pause until screen "say"
    assert eval (vn_current_line == ${py(qa.line)} and vns_test_rendered_texts("say").count(${py(qa.story)}) == 1)
    assert eval (renpy.get_widget("say", "what") is not None and renpy.get_widget("say", "what").get_all_text() == ${py(qa.story)})
    $ qa_trace("story", line=vn_current_line, words=vns_test_rendered_texts("say"))
    screenshot ${py(captures[5])}
`;
}

async function pixelEvidence({ areas, project }: Snapshot) {
  return Promise.all(captures.map(async name => {
    const file = await findScreenshot(path.join(output, 'screenshots'), name); assert.ok(file, name);
    const bitmap = PNG.sync.read(await fs.readFile(file)); assert.ok(bitmap.width >= 800 && bitmap.height >= 450);
    const samples: { label: string; expected: Color; actual: number[]; position: [number, number]; matches: boolean }[] = [];
    const sample = (label: string, position: [number, number], expected: Color) => {
      const horizontal = Math.round(position[0] * bitmap.width / project.width), vertical = Math.round(position[1] * bitmap.height / project.height);
      assert.ok(horizontal >= 0 && horizontal < bitmap.width && vertical >= 0 && vertical < bitmap.height);
      const offset = (vertical * bitmap.width + horizontal) * 4, actual = [...bitmap.data.subarray(offset, offset + 3)];
      samples.push({ label, position, expected, actual, matches: actual.every((channel, index) => Math.abs(channel - expected[index]) <= 4) });
    };
    if (name !== captures[2] && name !== captures[5]) {
      sample('被移除交互的图片依然可见', pointAt(areas.passive, .13, .81), qa.idle.rgb);
      sample('旧版图片不受新对象影响', pointAt(areas.legacy), qa.idle.rgb);
      sample('图标子对象的实际贴图', pointAt(areas.icon, .4, .6), name === captures[4] ? qa.idle.rgb : qa.activeMark.rgb);
    }
    return { file: path.relative(output, file), sha256: await uiObjectsDigest(file), width: bitmap.width, height: bitmap.height, samples };
  }));
}

let failure: unknown, snapshot: Snapshot | undefined;
try {
  for (const directory of [saves, temp]) await fs.mkdir(directory); process.env.TEMP = temp; process.env.TMP = temp; await isolateRenpySaves(scratch);
  snapshot = await loadSnapshot(); const { project } = snapshot, original = structuredClone(project);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  await writeObjectWorkflowAssets(source); await fs.copyFile(snapshot.snapshot, projectFile); assert.equal(await uiObjectsDigest(projectFile), snapshot.digest);
  const tests = testSource(snapshot); await fs.writeFile(path.join(output, 'testcases.rpy'), tests);
  const built = await buildProject({ project, projectDir: source, sdkRoot: sdk, outputDir: game, development: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2)); assert.ok(built.ok, built.log + JSON.stringify(built.diagnostics));
  await fs.copyFile(path.join(game, 'build-manifest.json'), path.join(output, 'build-manifest.json'));
  await fs.writeFile(path.join(game, 'game', 'testcases.rpy'), tests);
  for (const asset of [qa.idle, qa.activeMark]) assert.equal(await uiObjectsDigest(path.join(game, 'game/assets', asset.file)), await uiObjectsDigest(path.join(source, 'assets', asset.file)));
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: saves, timeoutMs: 140000, env: { RENPY_RENDERER: 'gl2' } });
  await fs.writeFile(path.join(output, 'runtime.log'), result.log); recordFlowNativeResult(report, tests, result, 1);
  const trace = JSON.parse(await fs.readFile(path.join(output, 'traces/process.json'), 'utf8')).values as { pid: number; savedir: string; engine: string };
  assert.ok(Number.isSafeInteger(trace.pid) && trace.pid > 0); assert.equal(path.relative(saves, trace.savedir), ''); assert.match(trace.engine, /8\.5\.3/); report.process = trace;
  assert.equal(await uiObjectsDigest(projectFile), snapshot.digest); assert.equal(await uiObjectsDigest(snapshot.snapshot), snapshot.digest); assert.deepEqual(project, original);
} catch (error) { failure = error; report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error); }
finally {
  for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  const preservationError = await finishFlowNativeVerification(output, game, report, previous.RENPY_PATH_TO_SAVES); failure ??= preservationError;
  if (!report.evidenceError) {
    if (snapshot && !failure) try {
      const images = await pixelEvidence(snapshot); report.images = images; const samples = images.flatMap(image => image.samples.map(sample => ({ file: image.file, ...sample })));
      assert.deepEqual(samples.filter(sample => !sample.matches), []); report.pixelAssertions = samples.length;
    } catch (error) { failure ??= error; }
    try { const cleanup = await cleanVerificationDirectories(output, ['scratch']); report.scratchCleanup = cleanup; assert.deepEqual(cleanup.errors, []); }
    catch (error) { report.scratchCleanupError = String(error); failure ??= error; }
  }
  report.status = failure ? 'failed' : 'passed'; if (failure) report.error = failure instanceof Error ? failure.stack : String(failure);
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
}
if (failure) throw failure;
