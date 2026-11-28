import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { visiblePage } from '../src/core/extension-pages';
import { planExtension } from '../src/core/extensions';
import { validateProject } from '../src/core/validate';
import { exportExtension } from '../src/desktop/extension-export';
import { readExtensionFolder } from '../src/desktop/extension-library';
import { saveProject } from '../src/desktop/project-store';
import { pythonLiteral } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { flowRuntimeOutput, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { addRecipientStory, afterPage, branches, createPageAuthor, createPageRecipient, defaultAnswer, pageContract, pageId, requestText } from './lib/page-interface-extension-fixture';
import { isolateRenpySaves } from './lib/renpy-saves';
import { preserveRenpyScreenshots } from './lib/text-typography';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (process.env.VNS_INSTALLED_EXE) throw new Error('页面接口验收只使用隔离的源码开发版游戏。');
const sdk = process.env.VNS_RENPY_SDK ?? fileURLToPath(new URL('../resources/runtime', import.meta.url));
const output = flowRuntimeOutput('extension-page-interface');
const scratch = path.join(output, 'scratch'), game = path.join(scratch, 'game');
const previousSaves = process.env.RENPY_PATH_TO_SAVES;
const report: Record<string, unknown> = { status: 'running', sdk, output };

function testScript(idMap: Record<string, string>, nodeIds: Record<keyof typeof branches, string>) {
  const quote = pythonLiteral;
  const control = (controlId: string) => {
    const id = idMap['page_preferences/control/' + controlId];
    assert.ok(id, '没有找到控件映射：' + controlId);
    return id;
  };
  const click = (controlId: string) => '    click id ' + quote('vn_component_' + control(controlId)) + ' pos (0.5, 0.5)';
  const scenario = (reason: keyof typeof branches) => {
    const answer = reason === 'completed' ? requestText : defaultAnswer;
    return [
      'testcase page_contract_' + reason + ':',
      '    pause until screen "main_menu"', '    click id "vn_main_start" pos (0.5, 0.5)',
      '    pause until screen "preferences"', '    $ qa_observe_caption("opened_' + reason + '")',
      '    pause until eval (qa_caption() == ' + quote(requestText) + ')', '    $ qa_observe_caption("visible_' + reason + '")',
      '    assert eval (qa_caption() == vn_var_work_request)',
      '    assert eval (qa_page_value("inputs", "request") == ' + quote(requestText) + ')',
      '    assert eval (qa_page_value("outputs", "answer") == ' + quote(defaultAnswer) + ')',
      click('stage'), '    pause until eval (qa_page_value("outputs", "answer") == ' + quote(requestText) + ')',
      '    assert eval (qa_page_value("outputs", "answer") == vn_var_work_request and vn_var_work_answer == "" and vn_var_work_reason == "")',
      '    $ qa_trace("stage_' + reason + '", request=qa_page_value("inputs", "request"), staged=qa_page_value("outputs", "answer"), waiting=[vn_var_work_answer, vn_var_work_reason])',
      '    screenshot "request-' + reason + '.png"',
      click(reason === 'completed' ? 'complete' : 'cancel'), '    pause until ' + quote(afterPage),
      '    assert eval (vn_var_work_reason == ' + quote(reason) + ' and vn_var_work_answer == ' + quote(answer) + ')',
      '    assert eval (not any(record["page"] == ' + quote(pageId) + ' for record in vn_ui_interface_records.values()))',
      '    click pos (640, 380)', '    pause until ' + quote(branches[reason]),
      '    assert eval (vn_current_node == ' + quote(nodeIds[reason]) + ')',
      '    $ qa_trace("return_' + reason + '", reason=vn_var_work_reason, answer=vn_var_work_answer, node=vn_current_node, dialogue=vn_line_dialogue["text"])',
      '    screenshot "story-' + reason + '.png"', '',
    ].join('\n');
  };
  return [flowRuntimeTraceSource(output),
    'init python:', '    def qa_page_value(direction, parameter):',
    '        return next((record[direction].get(parameter) for record in vn_ui_interface_records.values() if record["page"] == ' + quote(pageId) + ' and vn_bp_task_alive(record["task"])), None)', '',
    '    def qa_caption():',
    '        def words(item):', '            if isinstance(item, renpy.text.text.Text):', '                return item.get_all_text()',
    '            return "".join(words(child) for child in item.visit() if child is not None)',
    '        widget = renpy.get_widget("preferences", ' + quote('vn_component_' + control('request_caption')) + ')',
    '        return words(widget) if widget is not None else None', '',
    '    def qa_observe_caption(label):',
    '        qa_trace(label, request=qa_page_value("inputs", "request"), value=vn_ui_get(' + quote(control('request_caption')) + ', "text"), drawn=qa_caption(), matched_focus=renpy.test.testfocus.find_focus(' + quote(requestText) + ', False) is not None)', '',
    'testsuite global:', '    before testcase:', '        $ _test.timeout = 30.0', '        $ _test.transition_timeout = 0.05',
    '        $ _test.screenshot_directory = "tests/screenshots"', '        $ preferences.text_cps = 0',
    '    after testcase:', '        if not screen "main_menu":', '            run MainMenu(confirm=False)', '        pause until screen "main_menu"',
    '    teardown:', '        exit', '', scenario('completed'), scenario('cancelled'),
  ].join('\n');
}

try {
  await fs.mkdir(scratch, { recursive: true });
  await isolateRenpySaves(scratch);
  const authorRoot = path.join(scratch, 'author'), workRoot = path.join(scratch, 'recipient');
  const { project: author } = await saveProject(path.join(authorRoot, 'project.vns.json'), createPageAuthor());
  const packageRoot = path.join(scratch, 'package');
  await fs.mkdir(packageRoot);
  const metadata = { id: 'verification.page-contract', name: '收取委托的页面', version: '1.0.0', author: '验收', license: '仅用于本机验收' };
  const folder = await exportExtension(author, authorRoot, packageRoot, { pages: ['preferences'], blueprints: [] }, metadata);
  const source = await readExtensionFolder(folder), packageId = source.manifest.id;
  const resource = source.manifest.provides.find(item => item.kind === 'page' && item.slot === 'preferences');
  assert.ok(resource);
  assert.deepEqual(source.manifest.bindings, [], '此页不用作品提供全局绑定。');
  assert.deepEqual(source.project.ui.pageInterfaces?.[pageId], pageContract);
  assert.equal(source.project.blueprints.length, 1);
  assert.deepEqual(source.project.variables, []);
  assert.deepEqual(source.project.nodes.flatMap(node => node.kind === 'passage' ? node.lines.map(line => line.text) : []), ['']);
  const workPath = path.join(workRoot, 'project.vns.json');
  const { project: original } = await saveProject(workPath, createPageRecipient());
  const installed = planExtension(original, { kind: 'install', packageId, bindings: {} }, source);
  assert.ok(installed.canApply && installed.candidate, installed.problems.join('；'));
  assert.deepEqual(installed.candidate.ui, original.ui);
  assert.deepEqual(installed.candidate.blueprints, original.blueprints);
  assert.deepEqual(installed.candidate.variables, original.variables);
  const adopt = planExtension(installed.candidate, { kind: 'adopt', packageId, resourceId: resource.id });
  assert.ok(adopt.canApply && adopt.candidate, adopt.problems.join('；'));
  assert.deepEqual(adopt.candidate.ui.pageInterfaces?.[pageId], pageContract);
  const restored = planExtension(structuredClone(adopt.candidate), { kind: 'restore', packageId, resourceId: resource.id });
  assert.ok(restored.canApply && restored.candidate, restored.problems.join('；'));
  assert.deepEqual(restored.candidate.ui.pageInterfaces?.[pageId], original.ui.pageInterfaces?.[pageId]);
  assert.deepEqual(visiblePage(restored.candidate, 'base', 'preferences'), visiblePage(original, 'base', 'preferences'));
  report.package = { resource: resource.id, contract: source.project.ui.pageInterfaces?.[pageId], adopted: adopt.impacts, restored: restored.impacts };

  const work = structuredClone(adopt.candidate), nodeIds = addRecipientStory(work);
  const { project: saved } = await saveProject(workPath, work);
  assert.deepEqual(saved.ui.pageInterfaces?.[pageId], pageContract);
  assert.deepEqual(validateProject(saved).filter(problem => problem.severity === 'error'), []);
  const tests = testScript(saved.extensions!.installed[0].idMap, nodeIds);
  await fs.writeFile(path.join(output, 'testcases.rpy'), tests);
  await fs.copyFile(workPath, path.join(output, 'recipient.project.json'));
  const built = await buildProject({ project: saved, projectDir: workRoot, sdkRoot: sdk, outputDir: game, development: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
  assert.ok(built.ok, built.log.slice(-4000) + JSON.stringify(built.diagnostics));
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: path.join(scratch, 'saves'), timeoutMs: 150_000 });
  await fs.writeFile(path.join(output, 'runtime.log'), result.log);
  recordFlowNativeResult(report, tests, result, 2);
  const trace = async (name: string) => JSON.parse(await fs.readFile(path.join(output, 'traces', name + '.json'), 'utf8')).values;
  for (const reason of ['completed', 'cancelled'] as const) {
    assert.deepEqual(await trace('stage_' + reason), { request: requestText, staged: requestText, waiting: ['', ''] });
    assert.deepEqual(await trace('return_' + reason), { reason, answer: reason === 'completed' ? requestText : defaultAnswer, node: nodeIds[reason], dialogue: branches[reason] });
  }
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = error instanceof Error ? error.stack ?? error.message : String(error);
  console.error(report.error); process.exitCode = 1;
} finally {
  if (previousSaves === undefined) delete process.env.RENPY_PATH_TO_SAVES; else process.env.RENPY_PATH_TO_SAVES = previousSaves;
  try {
    const screenshots = path.join(output, 'screenshots');
    await preserveRenpyScreenshots(game, screenshots);
    if (report.status === 'passed') assert.deepEqual((await fs.readdir(screenshots)).filter(name => name.endsWith('.png')).sort(), ['request-cancelled.png', 'request-completed.png', 'story-cancelled.png', 'story-completed.png']);
  } catch (error) { report.status = 'failed'; report.evidenceError = String(error); process.exitCode = 1; }
  try {
    const cleanup = await cleanVerificationDirectories(output, ['scratch']); report.cleanup = cleanup; assert.deepEqual(cleanup.errors, []);
  } catch (error) { report.status = 'failed'; report.cleanupError = String(error); process.exitCode = 1; }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(path.join(output, 'report.json'));
}
