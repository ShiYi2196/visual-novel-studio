import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { planExtension } from '../src/core/extensions';
import { effectiveUiComponents, type Project } from '../src/core/model';
import { validateProject } from '../src/core/validate';
import { loadProject, saveProject } from '../src/desktop/project-store';
import { pythonLiteral } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { cleanDetachScratch, createDetachFixture, createDetachRun, detachCandidate, detachIds, detachLine, detachMetadata } from './lib/extension-detach-fixture';
import { recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { findScreenshot, preserveRenpyScreenshots } from './lib/text-typography';
import { renderedScreenTextHelper } from './lib/renpy-screen-test';

if (process.env.VNS_INSTALLED_EXE) throw new Error('只验收隔离的源码开发版。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url))), run = await createDetachRun(root, 'runtime');
const sdk = process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime'), previousSaves = process.env.RENPY_PATH_TO_SAVES;
const results: Record<string, unknown>[] = [], report: Record<string, unknown> = { status: 'running', results };

function testcase(button: string, label: string, text: string, delta: number) {
  return `${renderedScreenTextHelper}
init -999 python:
    import renpy as qa_detach_engine
    qa_detach_engine.safe_mode_checked = True

init python:
    def qa_detach_text():
        widget = renpy.get_widget("say", ${pythonLiteral('vn_component_' + label)})
        if widget is None:
            return None
        words = []
        def collect(displayable):
            if isinstance(displayable, renpy.text.text.Text):
                words.append(displayable.get_all_text())
            for child in displayable.visit():
                if child is not None:
                    collect(child)
        collect(widget)
        return "".join(words)

testsuite global:
    before testcase:
        $ _test.timeout = 35
        $ _test.transition_timeout = .05
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
    teardown:
        exit

testcase detached_page_owns_its_events:
    pause until screen "main_menu"
    click id "vn_main_start"
    pause until ${pythonLiteral(detachLine)}
    pause .4
    assert eval qa_detach_text() == ${pythonLiteral(text)}
    assert eval vn_var_${detachIds.score} == 0
    click id ${pythonLiteral('vn_component_' + button)} pos (0.5, 0.5)
    pause .3
    assert eval vn_var_${detachIds.score} == ${delta}
    assert eval vn_current_line == "qa_detach_line" and ${pythonLiteral(detachLine)} in vns_test_rendered_texts("say")
    screenshot "clicked.png"
    run FileSave("detach_page", confirm=False, slot=True)
    assert eval renpy.can_load("detach_page")
    click id ${pythonLiteral('vn_component_' + button)} pos (0.5, 0.5)
    pause .3
    assert eval vn_var_${detachIds.score} == ${delta * 2}
    run FileLoad("detach_page", confirm=False, slot=True)
    pause until ${pythonLiteral(detachLine)}
    pause .3
    assert eval vn_var_${detachIds.score} == ${delta}
    assert eval qa_detach_text() == ${pythonLiteral(text)}
    click id ${pythonLiteral('vn_component_' + button)} pos (0.5, 0.5)
    pause .3
    assert eval vn_var_${detachIds.score} == ${delta * 2}
    screenshot "loaded.png"
`;
}

async function play(project: Project, stage: string, text: string, delta: number) {
  const components = effectiveUiComponents(project.ui), button = components.find(component => component.name === '独立保留的按钮'), label = components.find(component => component.name === '独立保留的文字');
  assert.ok(button && label);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  const directory = path.join(run.scratch, stage), source = path.join(directory, 'source'), game = path.join(directory, 'game');
  await fs.mkdir(source, { recursive: true }); const file = path.join(source, 'project.vns.json');
  await saveProject(file, project); const reopened = (await loadProject(file)).project;
  assert.deepEqual(reopened.ui, project.ui); assert.deepEqual(reopened.extensions, project.extensions);
  const info: Record<string, unknown> = { stage, schemeId: project.ui.activeInstanceId, buttonId: button.id, labelId: label.id }; results.push(info);
  const tests = testcase(button.id, label.id, text, delta); await fs.writeFile(path.join(run.output, stage + '-testcases.rpy'), tests);
  try {
    const built = await buildProject({ project: reopened, projectDir: source, sdkRoot: sdk, outputDir: game, development: false });
    await fs.writeFile(path.join(run.output, stage + '-build.log'), built.log + '\n' + JSON.stringify(built.diagnostics));
    assert.ok(built.ok, built.log + JSON.stringify(built.diagnostics));
    await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests);
    const native = await runRenpy(sdk, game, ['test', '--report-detailed'], { timeoutMs: 120_000, savedir: path.join(run.scratch, stage + '-saves'), env: { RENPY_RENDERER: 'gl2' } });
    await fs.writeFile(path.join(run.output, stage + '-runtime.log'), native.log); recordFlowNativeResult(info, tests, native, 1);
  } finally {
    const captures = path.join(run.output, 'screenshots', stage); await preserveRenpyScreenshots(game, captures);
    for (const name of ['log.txt', 'traceback.txt', 'errors.txt', 'test-report.html']) await fs.copyFile(path.join(game, name), path.join(run.output, stage + '-' + name)).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
  for (const name of ['clicked.png', 'loaded.png']) assert.ok(await findScreenshot(path.join(run.output, 'screenshots', stage), name));
}

try {
  await isolateRenpySaves(run.scratch);
  const { adopted } = createDetachFixture(), original = structuredClone(adopted);
  const detached = detachCandidate(planExtension(adopted, { kind: 'detach', packageId: detachMetadata.id }));
  assert.deepEqual(adopted, original);
  const before = detached.ui.instances?.find(item => item.name === '采用前 · 对话页'); assert.ok(before);
  assert.equal(before.baseUiId, detachIds.inherited);
  await play(detached, 'adopted-kept', '扩展提供的页面', 100);
  const previous = structuredClone(detached); previous.ui.activeInstanceId = before.id;
  await play(previous, 'previous-reparented', '采用前的作者页面', 1);
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = error instanceof Error ? error.stack ?? error.message : String(error); process.exitCode = 1;
} finally {
  if (previousSaves === undefined) delete process.env.RENPY_PATH_TO_SAVES; else process.env.RENPY_PATH_TO_SAVES = previousSaves;
  try { await cleanDetachScratch(run); } catch (error) { report.cleanupError = String(error); process.exitCode = 1; }
  if (process.exitCode) report.status = 'failed';
  await fs.writeFile(path.join(run.output, 'report.json'), JSON.stringify(report, null, 2)); console.log(path.join(run.output, 'report.json'));
}
