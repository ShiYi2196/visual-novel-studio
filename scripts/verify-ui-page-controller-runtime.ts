import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { projectSchema, type Project } from '../src/core/model';
import { validateProject } from '../src/core/validate';
import { uiControllerReuseProjectFormat } from '../src/core/project-format';
import { saveProject } from '../src/desktop/project-store';
import { pythonLiteral } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { renderedScreenTextHelper } from './lib/renpy-screen-test';
import { findScreenshot, preserveRenpyScreenshots } from './lib/text-typography';
import { uiObjectsDigest } from './lib/ui-objects-fixture';
import { controllerQa, createUiPageControllerFixture, createUiPageControllerRunDirectory } from './lib/ui-page-controller-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const { root, output, scratch, evidenceRoot } = await createUiPageControllerRunDirectory('runtime');
const source = path.join(scratch, 'source'), game = path.join(scratch, 'game'), temp = path.join(scratch, 'temp'), saves = path.join(scratch, 'saves');
const selectedSdk = path.resolve(process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime'));
const pictures = path.join(output, 'screenshots');
const previous = Object.fromEntries(['RENPY_PATH_TO_SAVES', 'TEMP', 'TMP'].map(key => [key, process.env[key]]));
const report: Record<string, unknown> = { status: 'running', sdk: selectedSdk };
const screenshotNames = ['01-music-slider.png', '02-spoken-dialogue.png', '03-custom-variable-display.png', '04-narrated-dialogue.png', '05-saved-in-controller-region.png'];
let failure: unknown;
const quote = pythonLiteral;

async function loadFixture() {
  const editorSnapshot = process.env.VNS_UI_CONTROLLER_EDITOR_SNAPSHOT;
  if (!editorSnapshot) return { ...createUiPageControllerFixture('runtime'), kind: 'authored-fixture' };
  const editorRuns = path.join(evidenceRoot, 'editor');
  const snapshot = path.resolve(editorSnapshot), relative = path.relative(editorRuns, snapshot);
  assert.match(relative.split(path.sep).join('/'), /^run-[a-z0-9]+\/saved-project\.vns\.json$/i, '只接受本轮 Electron 验收保存的隔离工程。');
  assert.equal(path.relative(snapshot, await fs.realpath(snapshot)), '', '桌面快照不得经过重解析点。');
  const project = projectSchema.parse(JSON.parse(await fs.readFile(snapshot, 'utf8')));
  const { ids, customName, title } = controllerQa;
  assert.equal(project.name, title);
  const customPage = project.ui.customPages.find(page => page.name === customName);
  assert.ok(customPage);
  const close = customPage.components.find(component => component.kind === 'button');
  assert.ok(close);
  report.editorSnapshot = { path: relative, sha256: await uiObjectsDigest(snapshot) };
  return { project, ids, custom: { id: customPage.id, closeId: close.id }, kind: 'editor-snapshot' };
}

function nativeSource(fixture: Awaited<ReturnType<typeof loadFixture>>) {
  const { ids, custom, project } = fixture;
  const { first, firstId, second, secondId, actor, initialVolume, parameter, customName } = controllerQa;
  const widget = (id: string) => quote('vn_component_' + id);
  const sayController = project.ui.components.find(item => item.id === ids.say)?.controller;
  const body = sayController?.routes.find(route => route.kind === 'text' && route.binding === 'dialogue')?.targetId;
  assert.ok(body === ids.body || body === ids.alternate);
  const titleButton = project.ui.components.find(item => item.id === ids.start);
  assert.ok(titleButton);
  const titleCenter = `(${Math.round((titleButton.x + titleButton.width / 2) * project.width)}, ${Math.round((titleButton.y + titleButton.height / 2) * project.height)})`;
  return `${flowRuntimeTraceSource(output)}
${renderedScreenTextHelper}
init -999 python:
    import renpy as qa_page_controller_engine
    qa_page_controller_engine.safe_mode_checked = True

init python:
    def qa_controller_dialogue(body, speaker):
        words = vns_test_rendered_texts("say")
        body_widget = renpy.get_widget("say", "what")
        speaker_widget = renpy.get_widget("say", "who")
        if words.count(body) != 1 or body_widget is None or body_widget.get_all_text() != body:
            return False
        if speaker is None:
            return speaker_widget is None and ${quote(actor)} not in words
        return words.count(speaker) == 1 and speaker_widget is not None and speaker_widget.get_all_text() == speaker

    def qa_controller_rect(identity):
        return [round(vn_ui_layout_observe(identity, field), 5) for field in ("screenX", "screenY", "screenWidth", "screenHeight")]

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

testcase native_page_controller_routes_drive_player_actions:
    pause until screen "main_menu"
    assert eval (qa_trace_os.path.normcase(config.savedir) == qa_trace_os.path.normcase(${quote(saves)}))
    assert eval (renpy.get_widget("main_menu", ${widget(ids.start)}) is not None and renpy.get_widget("main_menu", "vn_main_start") is None)
    assert eval (vns_test_rendered_texts("main_menu").count("启程去渡口") == 1)
    click id ${widget(ids.preferences)} pos (0.5, 0.5)
    pause until screen "preferences"
    assert eval (abs(vn_preference_get("musicVolume") - ${initialVolume}) < .001)
    assert eval (renpy.get_widget("preferences", ${widget(ids.slider + '_control')}) is not None)
    assert eval (vns_test_rendered_texts("preferences").count("渡口音乐音量") == 1)
    click id ${widget(ids.slider + '_control')} pos (0.35, 0.5)
    assert eval (.25 < vn_preference_get("musicVolume") < .45)
    $ qa_trace("preferences", volume=vn_preference_get("musicVolume"), rect=qa_controller_rect(${quote(ids.slider)}), words=vns_test_rendered_texts("preferences"))
    screenshot "01-music-slider.png"
    click id ${widget(ids.settingsBack)} pos (0.5, 0.5)
    pause until screen "main_menu"
    click pos ${titleCenter}
    pause until screen "say"
    assert eval (vn_current_line == ${quote(firstId)} and qa_controller_dialogue(${quote(first)}, ${quote(actor)}))
    assert eval (renpy.get_widget("say", ${widget(body)}) is not None and renpy.get_widget("say", ${widget(ids.speaker)}) is not None)
    assert eval (vn_stage_viewport_active() and qa_controller_rect(${quote(ids.stage)}) == [160, 45, 640, 360])
    $ qa_trace("spoken", line=vn_current_line, words=vns_test_rendered_texts("say"), body=${quote(body)}, rect=qa_controller_rect(${quote(body)}))
    screenshot "02-spoken-dialogue.png"
    click id ${widget(ids.openSettings)} pos (0.5, 0.5)
    pause until screen "preferences"
    assert eval (vn_parameter_get(${quote(parameter.id)}) == ${quote(parameter.initial)})
    click id ${widget(ids.customInput + '_edit')} pos (0.5, 0.5)
    type ${quote(parameter.entered)} id ${widget(ids.customInput)}
    keysym "K_RETURN" id ${widget(ids.customInput)}
    assert eval (vn_parameter_get(${quote(parameter.id)}) == ${quote(parameter.entered)} and vn_ui_get(${quote(ids.customInput)}, "focused") is False)
    click id ${widget(ids.settingsBack)} pos (0.5, 0.5)
    pause until screen "say"
    click id ${widget(ids.openCustom)} pos (0.5, 0.5)
    pause until eval (${quote(custom.id)} in vn_ui_open_pages)
    pause until eval (${quote(parameter.entered)} in vns_test_rendered_texts("vn_blueprint_pages"))
    assert eval (vns_test_rendered_texts("vn_blueprint_pages").count(${quote(customName)}) == 1)
    assert eval (vns_test_rendered_texts("vn_blueprint_pages").count(${quote(parameter.entered)}) == 1 and "暗号占位" not in vns_test_rendered_texts("vn_blueprint_pages"))
    $ qa_trace("custom", page=${quote(custom.id)}, variable=vn_parameter_get(${quote(parameter.id)}), words=vns_test_rendered_texts("vn_blueprint_pages"))
    screenshot "03-custom-variable-display.png"
    click id ${widget(custom.closeId)} pos (0.5, 0.5)
    pause until eval (${quote(custom.id)} not in vn_ui_open_pages)
    assert eval (vn_current_line == ${quote(firstId)})
    advance until ${quote(second)}
    assert eval (vn_current_line == ${quote(secondId)} and qa_controller_dialogue(${quote(second)}, None))
    $ qa_trace("narration", line=vn_current_line, words=vns_test_rendered_texts("say"))
    screenshot "04-narrated-dialogue.png"
    click id ${widget(ids.openSave)} pos (0.5, 0.5)
    pause until screen "save"
    assert eval (qa_controller_rect(${quote(ids.slots)}) == [160, 90, 960, 450])
    assert eval (renpy.get_widget("save", ${widget(ids.slots)}) is not None)
    assert eval (all(renpy.get_widget("save", "vn_file_slot_%d" % slot) is not None for slot in range(1, 5)) and renpy.get_widget("save", "vn_file_slot_5") is None)
    click id "vn_file_page_1" pos (0.5, 0.5)
    assert eval (not renpy.can_load("1-1"))
    click id "vn_file_slot_1" pos (0.5, 0.5)
    assert eval (renpy.can_load("1-1"))
    $ qa_trace("save", loadable=renpy.can_load("1-1"), slot="1-1" + renpy.savegame_suffix, rect=qa_controller_rect(${quote(ids.slots)}))
    screenshot "05-saved-in-controller-region.png"
    click id ${widget(ids.savesBack)} pos (0.5, 0.5)
    pause until eval (renpy.get_screen("save") is None)
    assert eval (vn_current_line == ${quote(secondId)})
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

function assertRawFixture(project: Project) {
  const { ids } = controllerQa;
  const check = (id: string) => { const found = project.ui.components.find(component => component.id === id); assert.ok(found); return found; };
  assert.ok(project.schemaVersion === 14 || project.schemaVersion === uiControllerReuseProjectFormat);
  assert.equal(check(ids.start).action, undefined);
  assert.equal(check(ids.preferences).action, undefined);
  assert.equal(check(ids.body).binding, undefined);
  assert.equal(check(ids.alternate).binding, undefined);
  assert.equal(check(ids.slider).preference, undefined);
  assert.equal(check(ids.customInput).parameterId, undefined);
  assert.equal(check(ids.slots).kind, 'panel');
  assert.equal(project.ui.pages?.say?.stageViewport, undefined);
}

try {
  for (const directory of [temp, saves]) await fs.mkdir(directory);
  process.env.TEMP = temp; process.env.TMP = temp;
  await isolateRenpySaves(scratch);
  const fixture = await loadFixture(), { project } = fixture;
  assertRawFixture(project);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  const projectFile = path.join(source, 'project.vns.json'), baseline = structuredClone(project);
  await saveProject(projectFile, project);
  report.fixture = { kind: fixture.kind, ids: fixture.ids, custom: fixture.custom, sha256: await uiObjectsDigest(projectFile) };
  const built = await buildProject({ project, projectDir: source, sdkRoot: selectedSdk, outputDir: game, development: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
  assert.ok(built.ok, built.log + JSON.stringify(built.diagnostics));
  await fs.copyFile(path.join(game, 'build-manifest.json'), path.join(output, 'build-manifest.json'));
  const tests = nativeSource(fixture);
  await fs.writeFile(path.join(output, 'testcases.rpy'), tests);
  await fs.writeFile(path.join(game, 'game', 'testcases.rpy'), tests);
  const result = await runRenpy(selectedSdk, game, ['test', '--report-detailed'], { savedir: saves, timeoutMs: 150000, env: { RENPY_RENDERER: 'gl2' } });
  await fs.writeFile(path.join(output, 'runtime.log'), result.log);
  recordFlowNativeResult(report, tests, result, 1);
  const readTrace = async (name: string) => JSON.parse(await fs.readFile(path.join(output, 'traces', name + '.json'), 'utf8')).values;
  const processInfo = await readTrace('process') as { pid: number; savedir: string; engine: string };
  assert.ok(Number.isSafeInteger(processInfo.pid) && processInfo.pid > 0);
  assert.equal(path.relative(saves, processInfo.savedir), ''); assert.match(processInfo.engine, /8\.5\.3/);
  report.process = processInfo;
  const stored = await readTrace('save') as { slot: string; loadable: boolean };
  assert.match(stored.slot, /^1-1(?:[-.][\w-]+)?\.save$/); assert.equal(stored.loadable, true);
  report.save = { file: stored.slot, sha256: await uiObjectsDigest(path.join(saves, stored.slot)) };
  assert.equal(await uiObjectsDigest(projectFile), (report.fixture as { sha256: string }).sha256);
  assert.deepEqual(project, baseline);
  await preserveRenpyScreenshots(game, pictures);
  report.screenshots = await Promise.all(screenshotNames.map(async name => {
    const file = await findScreenshot(pictures, name); assert.ok(file, name);
    const bitmap = PNG.sync.read(await fs.readFile(file)); assert.ok(bitmap.width >= 800 && bitmap.height >= 450, name);
    return { file: path.relative(output, file), width: bitmap.width, height: bitmap.height, sha256: await uiObjectsDigest(file) };
  }));
} catch (error) { failure = error; }
finally {
  for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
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
