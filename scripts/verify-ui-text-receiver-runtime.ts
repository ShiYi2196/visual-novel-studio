import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createProject, projectSchema } from '../src/core/model';
import { validateProject } from '../src/core/validate';
import { saveProject } from '../src/desktop/project-store';
import { pythonLiteral as py } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { renderedScreenTextHelper } from './lib/renpy-screen-test';
import { findScreenshot } from './lib/text-typography';
import { uiObjectsDigest } from './lib/ui-objects-fixture';
import { addUiTextReceiverFixture, createUiPageControllerRunDirectory, textReceiverQa, uiTextInspectorEvidence } from './lib/ui-page-controller-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const { root, output, scratch, evidenceRoot } = await createUiPageControllerRunDirectory('runtime', uiTextInspectorEvidence);
const source = path.join(scratch, 'source'), game = path.join(scratch, 'game'), saves = path.join(scratch, 'saves'), temp = path.join(scratch, 'temp');
const projectFile = path.join(source, 'project.vns.json');
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime'));
const previous = Object.fromEntries(['TEMP', 'TMP', 'RENPY_PATH_TO_SAVES'].map(key => [key, process.env[key]]));
const report: Record<string, unknown> = { suite: 'text-receiver-runtime', status: 'running', sdk };
const qa = textReceiverQa;
const screenshots = ['01-receiver-before.png', '02-receiver-after.png'];
const native = `${flowRuntimeTraceSource(output)}
${renderedScreenTextHelper}
init -999 python:
    import renpy as qa_text_receiver_engine
    qa_text_receiver_engine.safe_mode_checked = True

init python:
    def qa_text_receiver_state(target_text):
        words = vns_test_rendered_texts("main_menu")
        return (vn_ui_get(${py(qa.target)}, "text") == target_text and vn_ui_get(${py(qa.other)}, "text") == ${py(qa.otherText)} and
                words.count(target_text) == 1 and words.count(${py(qa.otherText)}) == 1)

testsuite global:
    before testcase:
        $ _test.timeout = 22
        $ _test.transition_timeout = .05
        $ _test.screenshot_directory = "tests/screenshots"
    teardown:
        exit

testcase click_text_script_updates_only_one_same_name_receiver:
    pause until screen "main_menu"
    assert eval (qa_trace_os.path.normcase(config.savedir) == qa_trace_os.path.normcase(${py(saves)}))
    assert eval (qa_text_receiver_state(${py(qa.targetText)}) and ${py(qa.written)} not in vns_test_rendered_texts("main_menu"))
    $ qa_trace("before", pid=qa_trace_os.getpid(), engine=renpy.version_string, savedir=config.savedir, words=vns_test_rendered_texts("main_menu"))
    screenshot ${py(screenshots[0])}
    click id ${py('vn_component_' + qa.button)} pos (0.5, 0.5)
    pause until eval qa_text_receiver_state(${py(qa.written)})
    assert eval (qa_text_receiver_state(${py(qa.written)}) and ${py(qa.targetText)} not in vns_test_rendered_texts("main_menu"))
    $ qa_trace("after", target=vn_ui_get(${py(qa.target)}, "text"), other=vn_ui_get(${py(qa.other)}, "text"), words=vns_test_rendered_texts("main_menu"))
    screenshot ${py(screenshots[1])}
`;

async function loadProject() {
  const requested = process.argv[2];
  if (!requested) {
    const project = createProject('脚本文字接收组件原生验收');
    project.id = 'qa_text_receiver_runtime';
    addUiTextReceiverFixture(project, true);
    return projectSchema.parse(project);
  }
  const snapshot = path.resolve(requested), relative = path.relative(path.join(evidenceRoot, 'editor'), snapshot).split(path.sep).join('/');
  assert.match(relative, /^run-[a-z0-9]+\/saved-project\.vns\.json$/i, '只接受本轮文字专项生成的桌面保存件。');
  assert.equal(path.relative(snapshot, await fs.realpath(snapshot)), '', '桌面保存件路径不得经过重解析点。');
  report.editorSnapshot = { relative, sha256: await uiObjectsDigest(snapshot) };
  return projectSchema.parse(JSON.parse(await fs.readFile(snapshot, 'utf8')));
}

let failure: unknown;
try {
  for (const directory of [saves, temp]) await fs.mkdir(directory);
  process.env.TEMP = temp; process.env.TMP = temp;
  await isolateRenpySaves(scratch);
  const project = await loadProject();
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  await saveProject(projectFile, project);
  const bytes = await fs.readFile(projectFile);
  const saved = JSON.parse(bytes.toString('utf8')) as typeof project;
  const owner = saved.ui.components.find(component => component.id === qa.object);
  const targets = [qa.other, qa.target].map(id => saved.ui.components.find(component => component.id === id));
  assert.ok(owner?.objectRoot);
  assert.deepEqual(targets.map(component => component && [component.kind, component.name, component.objectId, component.text, Object.hasOwn(component, 'binding')]),
    [['text', qa.name, qa.object, qa.otherText, false], ['text', qa.name, qa.object, qa.targetText, false]]);
  assert.ok(targets.every(component => component && !component.propertyControls?.text));
  assert.equal(saved.blueprints.find(graph => graph.id === qa.graph)?.script?.source, qa.source);
  const behaviors = saved.ui.components.find(component => component.id === qa.button)?.scriptBehaviors;
  assert.equal(behaviors?.length, 1);
  assert.deepEqual(behaviors?.map(({ graphId, event, inputs }) => ({ graphId, event, inputs })),
    [{ graphId: qa.graph, event: 'click', inputs: { target: { source: 'component', componentId: qa.target }, value: { source: 'constant', value: qa.written } } }]);
  report.fixture = { mode: process.argv[2] ? 'editor-snapshot' : 'authored-fixture', sha256: await uiObjectsDigest(projectFile), target: qa.target, other: qa.other };
  await fs.writeFile(path.join(output, 'testcases.rpy'), native);
  const built = await buildProject({ project, projectDir: source, sdkRoot: sdk, outputDir: game, development: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
  assert.ok(built.ok, built.log + JSON.stringify(built.diagnostics));
  await fs.writeFile(path.join(game, 'game', 'testcases.rpy'), native);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: saves, timeoutMs: 120000, env: { RENPY_RENDERER: 'gl2' } });
  await fs.writeFile(path.join(output, 'runtime.log'), result.log);
  recordFlowNativeResult(report, native, result, 1);
  for (const screenshot of screenshots) assert.ok(await findScreenshot(game, screenshot), screenshot);
  assert.deepEqual(await fs.readFile(projectFile), bytes, '原生点击不能改写设计文字或保存的工程。');
  if (process.argv[2]) assert.equal(await uiObjectsDigest(path.resolve(process.argv[2])), (report.editorSnapshot as { sha256: string }).sha256);
  report.status = 'passed';
} catch (error) {
  failure = error; report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error);
} finally {
  for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  const evidenceError = await finishFlowNativeVerification(output, game, report, previous.RENPY_PATH_TO_SAVES);
  failure ??= evidenceError;
  if (!report.evidenceError) {
    try {
      const cleanup = await cleanVerificationDirectories(output, ['scratch']); report.scratchCleanup = cleanup;
      assert.deepEqual(cleanup.errors, []);
    } catch (error) { report.status = 'failed'; report.scratchCleanupError = String(error); failure ??= error; }
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  }
}
if (failure) throw failure;
