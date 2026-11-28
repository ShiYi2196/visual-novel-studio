import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { validateProject } from '../src/core/validate';
import { saveProject } from '../src/desktop/project-store';
import { pythonLiteral as quote } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { renderedScreenTextHelper } from './lib/renpy-screen-test';
import { findScreenshot, preserveRenpyScreenshots } from './lib/text-typography';
import { uiObjectsDigest } from './lib/ui-objects-fixture';
import { createUiControllerListsFixture, listQa } from './lib/ui-controller-lists-fixture';
import { createUiPageControllerRunDirectory, uiControllerReuseEvidence } from './lib/ui-page-controller-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const { root, output, scratch } = await createUiPageControllerRunDirectory('lists-runtime', uiControllerReuseEvidence);
const source = path.join(scratch, 'source'), game = path.join(scratch, 'game'), saves = path.join(scratch, 'saves'), temp = path.join(scratch, 'temp');
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime'));
const report: Record<string, unknown> = { status: 'running', sdk };
const previous = Object.fromEntries(['RENPY_PATH_TO_SAVES', 'TEMP', 'TMP'].map(key => [key, process.env[key]]));
const screenshots = path.join(output, 'screenshots');
const ids = listQa, widget = (id: string) => quote('vn_component_' + id);
let failure: unknown;

const tests = `${flowRuntimeTraceSource(output)}
${renderedScreenTextHelper}
init -999 python:
    import renpy as qa_controller_lists_engine
    qa_controller_lists_engine.safe_mode_checked = True

init 1000 python:
    qa_lists_views = {}
    qa_lists_repeat_begin = vn_ui_repeat_begin

    def qa_lists_capture(spec, rows, scroll, items=None):
        result = qa_lists_repeat_begin(spec, rows, scroll, items)
        qa_lists_views[spec["row"]] = result
        return result

    vn_ui_repeat_begin = qa_lists_capture

    def qa_lists_rows(identity):
        result = qa_lists_views[identity]
        return [dict(key=record["_key"], enabled=bool(record["_enabled"]), empty=record.get("saveSlotEmpty"), title=record.get("galleryTitle"), locked=record.get("galleryLocked"), thumb=record.get("_thumbnail"), variants=record.get("galleryVariantCount")) for key, record, top, layout in result["drawn"]]

    def qa_lists_actions(screen_name):
        screen = renpy.get_screen(screen_name)
        result = []
        if screen is not None:
            screen.visit_all(lambda child: result.append(child) if isinstance(child, VnSkinButton) and isinstance(child.action, VnUiRecordAction) else None)
        return result

testsuite global:
    before testcase:
        $ _test.timeout = 30
        $ _test.transition_timeout = .05
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
        $ preferences.transitions = 0
        $ preferences.afm_enable = False
        $ qa_trace("process", pid=qa_trace_os.getpid(), savedir=config.savedir, engine=renpy.version_string)
        if not screen "main_menu":
            run MainMenu(confirm=False, save=False)
            pause until screen "main_menu"
    teardown:
        exit

testcase controller_manual_slot_rows_save_and_load:
    pause until screen "main_menu"
    assert eval (qa_trace_os.path.normcase(config.savedir) == qa_trace_os.path.normcase(${quote(saves)}))
    click id ${widget(ids.open)} pos (0.5, 0.5)
    pause until ${quote(ids.first)}
    click id ${widget(ids.save)} pos (0.5, 0.5)
    pause until screen "save"
    pause until eval (len(qa_lists_actions("save")) == 2)
    assert eval (renpy.get_widget("save", ${quote('vn_repeat_' + ids.saveRow)}) is not None and renpy.get_widget("save", ${quote('vn_repeat_' + ids.loadRow)}) is None and renpy.get_widget("save", "vn_file_slot_1") is None)
    assert eval (all(row["empty"] and row["enabled"] for row in qa_lists_rows(${quote(ids.saveRow)})))
    assert eval (vns_test_rendered_texts("save").count("空存档") == 2)
    $ renpy.test.testexecution.qa_old_save_action = qa_lists_actions("save")[0].action
    click "下一页"
    pause until eval (qa_lists_views[${quote(ids.saveRow)}]["owner"].page == 1)
    assert eval (not renpy.test.testexecution.qa_old_save_action.get_sensitive())
    assert eval (not renpy.can_load("1-1") and not renpy.can_load("2-1"))
    click "01"
    pause until eval (renpy.can_load("2-1"))
    assert eval (not renpy.can_load("1-1") and not renpy.can_load("2-2"))
    $ qa_trace("saved-page-two", slots=qa_lists_rows(${quote(ids.saveRow)}), loadable=renpy.can_load("2-1"), line=vn_current_line)
    screenshot "01-save-page-two.png"
    click id ${widget(ids.saveBack)} pos (0.5, 0.5)
    pause until eval (renpy.get_screen("save") is None and renpy.get_screen("say") is not None and not renpy.context()._menu)
    assert eval (vn_current_line == ${quote(ids.firstId)})
    $ qa_trace("save-menu-closed", line=vn_current_line, grabbed=renpy.display.focus.get_grab() is not None)
    click pos (8, 8)
    pause until ${quote(ids.second)}
    assert eval (vn_current_line == ${quote(ids.secondId)})
    click id ${widget(ids.load)} pos (0.5, 0.5)
    pause until screen "load"
    pause until eval (len(qa_lists_actions("load")) == 2)
    assert eval (renpy.get_widget("load", ${quote('vn_repeat_' + ids.loadRow)}) is not None and renpy.get_widget("load", ${quote('vn_repeat_' + ids.saveRow)}) is None and renpy.get_widget("load", "vn_file_slot_1") is None)
    assert eval (all(row["empty"] and not row["enabled"] for row in qa_lists_rows(${quote(ids.loadRow)})) and not any(button.is_sensitive() for button in qa_lists_actions("load")))
    click "下一页"
    pause until eval (qa_lists_views[${quote(ids.loadRow)}]["owner"].page == 1)
    assert eval ([(row["empty"], row["enabled"]) for row in qa_lists_rows(${quote(ids.loadRow)})] == [(False, True), (True, False)])
    assert eval (qa_lists_rows(${quote(ids.loadRow)})[0]["thumb"] == ("2", 1) and qa_lists_rows(${quote(ids.loadRow)})[1]["thumb"] is None)
    assert eval (vns_test_rendered_texts("load").count("空存档") == 1)
    $ qa_trace("load-page-two", slots=qa_lists_rows(${quote(ids.loadRow)}), line=vn_current_line)
    screenshot "02-load-page-two.png"
    click "01"
    pause until screen "confirm"
    click id "vn_confirm_yes" pos (0.5, 0.5)
    pause until eval (renpy.get_screen("load") is None and vn_current_line == ${quote(ids.firstId)})
    assert eval (renpy.can_load("2-1") and vn_current_line == ${quote(ids.firstId)})
    $ qa_trace("restored-line", line=vn_current_line)

testcase controller_gallery_rows_hide_locked_names_and_pixels:
    pause until screen "main_menu"
    click id ${widget(ids.gallery)} pos (0.5, 0.5)
    pause until screen "gallery"
    pause until eval (len(qa_lists_actions("gallery")) == 2)
    assert eval (renpy.get_widget("gallery", ${quote('vn_repeat_' + ids.galleryRow)}) is not None and renpy.get_widget("gallery", ${quote('vn_gallery_' + ids.lockedAsset)}) is None)
    assert eval ([(row["title"], row["locked"], row["variants"], row["thumb"]) for row in qa_lists_rows(${quote(ids.galleryRow)})] == [(${quote(ids.publicTitle)}, False, 1, ${quote('assets/' + ids.cover + '.png')}), ("未解锁", True, 0, ${quote('assets/' + ids.placeholder + '.png')})])
    assert eval (${quote(ids.lockedTitle)} not in vns_test_rendered_texts("gallery") and "未解锁" in vns_test_rendered_texts("gallery"))
    assert eval ([button.is_sensitive() for button in qa_lists_actions("gallery")] == [True, False])
    $ qa_trace("gallery-first", rows=qa_lists_rows(${quote(ids.galleryRow)}))
    screenshot "03-gallery-first.png"
    click ${quote(ids.publicTitle)}
    pause until screen "vn_gallery_image"
    assert eval (renpy.get_screen("vn_gallery_image").scope["paths"] == [${quote('assets/' + ids.cover + '.png')}])
    assert eval (renpy.get_widget("vn_gallery_image", "vn_gallery_next") is None)
    screenshot "04-gallery-detail.png"
    click id "vn_gallery_close" pos (0.5, 0.5)
    pause until eval (renpy.get_screen("vn_gallery_image") is None)
    click "下一页"
    pause until eval (qa_lists_views[${quote(ids.galleryRow)}]["owner"].page == 1)
    assert eval ([row["title"] for row in qa_lists_rows(${quote(ids.galleryRow)})] == [${quote(ids.secondTitle)}])
    assert eval (${quote(ids.secondTitle)} in vns_test_rendered_texts("gallery") and ${quote(ids.publicTitle)} not in vns_test_rendered_texts("gallery"))
    $ qa_trace("gallery-next", rows=qa_lists_rows(${quote(ids.galleryRow)}))
    screenshot "05-gallery-second.png"
    click "上一页"
    pause until eval (qa_lists_views[${quote(ids.galleryRow)}]["owner"].page == 0)
    assert eval (len(qa_lists_actions("gallery")) == 2 and not qa_lists_actions("gallery")[1].is_sensitive())
    click id ${widget(ids.galleryBack)} pos (0.5, 0.5)
    pause until screen "main_menu"
`;

function pixelMatches(image: PNG, color: readonly number[]) {
  let count = 0;
  for (let offset = 0; offset < image.data.length; offset += 4) {
    if (color.every((channel, index) => Math.abs(image.data[offset + index] - channel) <= 2)) count++;
  }
  return count;
}

try {
  for (const directory of [temp, saves]) await fs.mkdir(directory);
  process.env.TEMP = temp; process.env.TMP = temp;
  await isolateRenpySaves(scratch);
  const { project } = await createUiControllerListsFixture(source);
  const projectFile = path.join(source, 'project.vns.json');
  await saveProject(projectFile, project);
  report.fixtureSha256 = await uiObjectsDigest(projectFile);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  await fs.writeFile(path.join(output, 'testcases.rpy'), tests);
  const built = await buildProject({ project, projectDir: source, sdkRoot: sdk, outputDir: game, development: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
  assert.ok(built.ok, built.log);
  await fs.writeFile(path.join(game, 'game', 'testcases.rpy'), tests);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: saves, timeoutMs: 180000, env: { RENPY_RENDERER: 'gl2' } });
  await fs.writeFile(path.join(output, 'runtime.log'), result.log);
  recordFlowNativeResult(report, tests, result, 2);
  const readTrace = async (name: string) => JSON.parse(await fs.readFile(path.join(output, 'traces', name + '.json'), 'utf8')).values;
  const session = await readTrace('process') as { pid: number; savedir: string; engine: string };
  assert.equal(path.relative(saves, session.savedir), ''); assert.match(session.engine, /8\.5\.3/); report.process = session;
  assert.equal((await readTrace('restored-line')).line, ids.firstId);
  const saveFile = (await fs.readdir(saves)).find(name => /^2-1(?:[-.][\w-]+)?\.save$/.test(name)); assert.ok(saveFile);
  report.save = { name: saveFile, sha256: await uiObjectsDigest(path.join(saves, saveFile)) };
  assert.equal(await uiObjectsDigest(projectFile), report.fixtureSha256);
  await preserveRenpyScreenshots(game, screenshots);
  const measured = [];
  for (const [name, colors] of [['03-gallery-first.png', [ids.pixels.cover, ids.pixels.placeholder]], ['04-gallery-detail.png', [ids.pixels.cover]], ['05-gallery-second.png', [ids.pixels.second]]] as const) {
    const file = await findScreenshot(screenshots, name); assert.ok(file, name);
    const png = PNG.sync.read(await fs.readFile(file));
    const visible = colors.map(color => pixelMatches(png, color)), secret = pixelMatches(png, ids.pixels.secret);
    assert.ok(visible.every(pixels => pixels > 500), name + ': known visible PNG pixels are required');
    assert.equal(secret, 0, name + ': locked art leaked into the actual rendered player');
    measured.push({ file: path.relative(output, file), visible, secret, sha256: await uiObjectsDigest(file) });
  }
  report.pixels = measured;
} catch (error) { failure = error; }
finally {
  for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  try {
    await preserveRenpyScreenshots(game, screenshots);
    for (const name of ['traceback.txt', 'errors.txt', 'log.txt', 'test-report.html']) {
      await fs.copyFile(path.join(game, name), path.join(output, 'renpy-' + name)).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; });
    }
    const cleanup = await cleanVerificationDirectories(output, ['scratch']); report.cleanup = cleanup;
    assert.deepEqual(cleanup.errors, []);
  } catch (error) { report.cleanupError = String(error); failure ??= error; }
  report.status = failure ? 'failed' : 'passed';
  if (failure) report.error = failure instanceof Error ? failure.stack : String(failure);
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(path.join(output, 'report.json'));
}
if (failure) throw failure;
