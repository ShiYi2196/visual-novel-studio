import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { stageViewportMapping } from '../src/core/stage-viewport';
import { validateProject } from '../src/core/validate';
import { pythonLiteral } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { saveProject } from '../src/desktop/project-store';
import { flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { renderedScreenTextHelper } from './lib/renpy-screen-test';
import { findScreenshot, preserveRenpyScreenshots } from './lib/text-typography';
import { createUiObjectsFixture, createUiObjectsRunDirectory, uiObjectsDigest, uiObjectsQa, writeUiObjectsAssets } from './lib/ui-objects-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const { root, output, scratch } = await createUiObjectsRunDirectory('runtime');
const source = path.join(scratch, 'source'), game = path.join(scratch, 'game'), saves = path.join(scratch, 'saves'), temporary = path.join(scratch, 'temp');
const pictures = path.join(output, 'screenshots');
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime'));
const previousEnvironment = Object.fromEntries(['RENPY_PATH_TO_SAVES', 'TEMP', 'TMP'].map(key => [key, process.env[key]]));
const report: Record<string, unknown> = { status: 'running', sdk, cases: null, passedCases: null, passedAssertions: null };
let failure: unknown;
const pixelRect = (project: { width: number; height: number }, { x, y, width, height }: { x: number; y: number; width: number; height: number }) => [x * project.width, y * project.height, width * project.width, height * project.height];

function testSource(fixture: ReturnType<typeof createUiObjectsFixture>) {
  const { ids, native, project } = fixture;
  assert.ok(native);
  const { story, parameter, formatted, caption, mainRect, inputRect, stageRect, legacyStart, legacyReturn, legacySave } = uiObjectsQa;
  const quote = pythonLiteral, widget = (id: string) => quote('vn_component_' + id);
  const [left, top, width, height] = pixelRect(project, mainRect), click = `(${left + width / 2}, ${top + height / 2})`;
  const titleItems = [ids.composite, ids.image, ids.label, ids.button, ids.empty];
  return `${flowRuntimeTraceSource(output)}
${renderedScreenTextHelper}
init -999 python:
    import renpy as qa_ui_objects_engine
    qa_ui_objects_engine.safe_mode_checked = True

init python:
    def qa_ui_objects_rect(identity):
        return [round(vn_ui_layout_observe(identity, field), 5) for field in ("screenX", "screenY", "screenWidth", "screenHeight")]

    def qa_ui_objects_focus():
        return getattr(renpy.display.focus.get_focused(), "vn_component_id", None)

    def qa_ui_objects_hit(screen, widget_id, horizontal, vertical):
        widget = renpy.get_widget(screen, widget_id)
        target = renpy.display.render.focus_at_point(horizontal, vertical)
        return widget is not None and target is not None and target.widget is widget

    def qa_ui_objects_story(body, speaker):
        words = vns_test_rendered_texts("say")
        body_widget = renpy.get_widget("say", "what")
        speaker_widget = renpy.get_widget("say", "who")
        if words.count(body) != 1 or body_widget is None or body_widget.get_all_text() != body:
            return False
        if speaker is None:
            return speaker_widget is None
        return words.count(speaker) == 1 and speaker_widget is not None and speaker_widget.get_all_text() == speaker

testsuite global:
    before testcase:
        $ _test.timeout = 25
        $ _test.transition_timeout = .05
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
        $ preferences.transitions = 0
        $ preferences.afm_enable = False
        $ qa_trace("process", pid=qa_trace_os.getpid(), savedir=config.savedir, engine=renpy.version_string)
    teardown:
        exit

testcase objects_share_geometry_and_route_real_player_input:
    pause until screen "main_menu"
    move pos (12, 12)
    assert eval (qa_trace_os.path.normcase(config.savedir) == qa_trace_os.path.normcase(${quote(saves)}))
    assert eval ([qa_ui_objects_rect(identity) for identity in ${quote(titleItems)}] == [${quote(pixelRect(project, mainRect))}] * 5)
    assert eval (vns_test_rendered_texts("main_menu").count(${quote(caption)}) == 1)
    assert eval (qa_ui_objects_hit("main_menu", ${widget(ids.button)}, ${left + width / 2}, ${top + height / 2}))
    screenshot "01-title-idle.png"
    move pos ${click}
    pause until eval (qa_ui_objects_focus() == ${quote(ids.button)})
    assert eval (vn_ui_get(${quote(ids.button)}, "hovered") is True)
    $ qa_trace("title", focused=qa_ui_objects_focus(), rects={identity: qa_ui_objects_rect(identity) for identity in ${quote(titleItems)}})
    screenshot "02-title-hover.png"
    click pos ${click}
    pause until screen "preferences"
    assert eval (qa_ui_objects_rect(${quote(ids.inputHost)}) == qa_ui_objects_rect(${quote(native.input)}) == ${quote(pixelRect(project, inputRect))})
    assert eval (vn_parameter_get(${quote(parameter.id)}) == ${quote(parameter.initial)})
    assert eval (vns_test_rendered_texts("preferences").count(${quote(formatted.empty)}) == 1)
    click id ${widget(native.input + '_edit')} pos (0.5, 0.5)
    assert eval (vn_ui_get(${quote(native.input)}, "focused") is True)
    type ${quote(parameter.entered)} id ${widget(native.input)}
    assert eval (vn_parameter_get(${quote(parameter.id)}) == ${quote(parameter.entered)})
    assert eval (vns_test_rendered_texts("preferences").count(${quote(formatted.prefix + parameter.entered)}) == 1)
    keysym "K_RETURN" id ${widget(native.input)}
    assert eval (vn_ui_get(${quote(native.input)}, "focused") is False)
    assert eval (renpy.get_screen("preferences") is not None and vn_parameter_get(${quote(parameter.id)}) == ${quote(parameter.entered)})
    $ qa_trace("settings", value=vn_parameter_get(${quote(parameter.id)}), words=vns_test_rendered_texts("preferences"), rect=qa_ui_objects_rect(${quote(native.input)}))
    screenshot "03-settings-input.png"
    click id ${widget(legacyReturn)} pos (0.5, 0.5)
    pause until screen "main_menu"
    click id ${widget(legacyStart)} pos (0.5, 0.5)
    pause until screen "say"
    assert eval (vn_current_line == ${quote(story.firstId)})
    assert eval (qa_ui_objects_story(${quote(story.first)}, ${quote(story.speaker)}))
    assert eval (qa_ui_objects_rect(${quote(ids.dialogueHost)}) == qa_ui_objects_rect(${quote(native.dialogue)}) == qa_ui_objects_rect(${quote(native.speaker)}))
    assert eval (vn_stage_viewport_active() and qa_ui_objects_rect(${quote(ids.stageHost)}) == ${quote(pixelRect(project, stageRect))})
    $ qa_trace("dialogue", line=vn_current_line, words=vns_test_rendered_texts("say"), rect=qa_ui_objects_rect(${quote(native.dialogue)}), stage=qa_ui_objects_rect(${quote(ids.stageHost)}))
    screenshot "04-dialogue.png"
    advance until ${quote(story.second)}
    assert eval (vn_current_line == ${quote(story.secondId)})
    assert eval (qa_ui_objects_story(${quote(story.second)}, None) and ${quote(story.speaker)} not in vns_test_rendered_texts("say"))
    click id ${widget(legacySave)} pos (0.5, 0.5)
    pause until screen "save"
    assert eval (qa_ui_objects_rect(${quote(ids.saveHost)}) == qa_ui_objects_rect(${quote(native.slots)}))
    assert eval (renpy.get_widget("save", ${widget(native.slots)}) is not None)
    assert eval (all(renpy.get_widget("save", "vn_file_slot_%d" % slot) is not None for slot in range(1, 5)))
    assert eval (renpy.get_widget("save", "vn_file_slot_5") is None)
    click id "vn_file_page_1" pos (0.5, 0.5)
    assert eval (not renpy.can_load("1-1"))
    click id "vn_file_slot_1" pos (0.5, 0.5)
    assert eval (renpy.can_load("1-1"))
    $ qa_trace("save-slot", loadable=renpy.can_load("1-1"), slot="1-1" + renpy.savegame_suffix, rect=qa_ui_objects_rect(${quote(native.slots)}))
    screenshot "05-slot-stored.png"
`;
}

async function preserve() {
  await preserveRenpyScreenshots(game, pictures);
  for (const file of ['log.txt', 'errors.txt', 'traceback.txt', 'test-report.html', 'game/errors.txt', 'game/traceback.txt', 'game/test-report.html']) {
    const data = await fs.readFile(path.join(game, file)).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; });
    if (!data) continue;
    const target = path.join(output, 'native-diagnostics', file);
    await fs.mkdir(path.dirname(target), { recursive: true }); await fs.writeFile(target, data);
  }
}

async function screenshotEvidence() {
  const { mainRect, stageRect, idle, hover } = uiObjectsQa;
  const expected = new Map<string, readonly number[]>([['01-title-idle.png', idle.rgb], ['02-title-hover.png', hover.rgb]]);
  return Promise.all(['01-title-idle.png', '02-title-hover.png', '03-settings-input.png', '04-dialogue.png', '05-slot-stored.png'].map(async name => {
    const file = await findScreenshot(pictures, name); assert.ok(file, name);
    const bitmap = PNG.sync.read(await fs.readFile(file)), target = expected.get(name);
    assert.ok(bitmap.width >= 800 && bitmap.height >= 450, name);
    const rgbAt = (ratioX: number, ratioY: number) => {
      const offset = (Math.round(ratioY * bitmap.height) * bitmap.width + Math.round(ratioX * bitmap.width)) * 4;
      return [...bitmap.data.subarray(offset, offset + 3)];
    };
    const matches = (color: number[], expected: readonly number[]) => color.every((channel, index) => Math.abs(channel - expected[index]) <= 3);
    const rgb = target && rgbAt(mainRect.x + mainRect.width * .14, mainRect.y + mainRect.height * .79);
    if (rgb && target) assert.ok(matches(rgb, target), `${name}：${rgb.join(',')} ≠ ${target.join(',')}`);
    const stage = name === '04-dialogue.png' ? { inside: rgbAt(stageRect.x + stageRect.width / 2, stageRect.y + stageRect.height / 2), outside: rgbAt(stageRect.x / 2, stageRect.y + stageRect.height / 2) } : undefined;
    if (stage) {
      assert.ok(matches(stage.inside, idle.rgb), `舞台内未显示背景：${stage.inside.join(',')}`);
      assert.ok(!matches(stage.outside, idle.rgb), '舞台外不应显示同一背景。');
    }
    return { file: path.relative(output, file), width: bitmap.width, height: bitmap.height, rgb, stage, sha256: await uiObjectsDigest(file) };
  }));
}

try {
  for (const directory of [saves, temporary]) await fs.mkdir(directory);
  process.env.TEMP = temporary; process.env.TMP = temporary;
  await isolateRenpySaves(scratch);
  const fixture = createUiObjectsFixture('runtime'), { project } = fixture;
  assert.equal(project.schemaVersion, 13);
  const { viewport, content } = stageViewportMapping(project);
  assert.deepEqual(content, viewport);
  assert.deepEqual([viewport.x, viewport.y, viewport.width, viewport.height], pixelRect(project, uiObjectsQa.stageRect));
  report.stage = { object: fixture.ids.stageHost, viewport };
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  await writeUiObjectsAssets(source);
  const projectFile = path.join(source, 'project.vns.json');
  const original = structuredClone(project);
  await saveProject(projectFile, project);
  const fixtureDigest = await uiObjectsDigest(projectFile);
  report.fixture = { ids: fixture.ids, native: fixture.native, sha256: fixtureDigest };
  const built = await buildProject({ project, projectDir: source, sdkRoot: sdk, outputDir: game, development: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
  assert.ok(built.ok, built.log + JSON.stringify(built.diagnostics));
  await fs.copyFile(path.join(game, 'build-manifest.json'), path.join(output, 'build-manifest.json'));
  const tests = testSource(fixture);
  await fs.writeFile(path.join(output, 'testcases.rpy'), tests);
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: saves, timeoutMs: 150000, env: { RENPY_RENDERER: 'gl2' } });
  await fs.writeFile(path.join(output, 'runtime.log'), result.log);
  recordFlowNativeResult(report, tests, result, 1);
  const readTrace = async (name: string) => JSON.parse(await fs.readFile(path.join(output, 'traces', name + '.json'), 'utf8')).values;
  const processInfo = await readTrace('process') as { pid: number; savedir: string; engine: string };
  assert.ok(Number.isSafeInteger(processInfo.pid) && processInfo.pid > 0);
  assert.equal(path.relative(saves, processInfo.savedir), '');
  assert.match(processInfo.engine, /8\.5\.3/);
  report.process = processInfo;
  const stored = await readTrace('save-slot') as { slot: string; loadable: boolean };
  assert.match(stored.slot, /^1-1(?:[-.][\w-]+)?\.save$/);
  assert.equal(stored.loadable, true);
  report.save = { file: stored.slot, sha256: await uiObjectsDigest(path.join(saves, stored.slot)) };
  assert.equal(await uiObjectsDigest(projectFile), fixtureDigest);
  assert.deepEqual(project, original);
  await preserveRenpyScreenshots(game, pictures);
  report.screenshots = await screenshotEvidence();
} catch (error) { failure = error; }
finally {
  for (const [key, value] of Object.entries(previousEnvironment)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  try {
    await preserve();
    const cleanup = await cleanVerificationDirectories(output, ['scratch']); report.cleanup = cleanup;
    assert.deepEqual(cleanup.errors, []);
  } catch (error) { report.cleanupError = String(error); failure ??= error; }
  report.status = failure ? 'failed' : 'passed';
  if (failure) report.error = failure instanceof Error ? failure.stack : String(failure);
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(path.join(output, 'report.json'));
}
if (failure) throw failure;
