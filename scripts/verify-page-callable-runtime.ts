import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { pageCallableFixture } from './lib/page-callable-fixture';
import { editableDialogIds as ids, editableDialogLines } from './lib/editable-dialog-fixture';
import { projectSchema } from '../src/core/model';
import { buildProject, runRenpy } from '../src/runtime/service';
import { pythonLiteral as py } from '../src/runtime/literals';
import { nativeHeader, nativeSuite, nativeWidget } from './lib/ui-preset-native-cases';
import { finishFlowNativeVerification, flowRuntimeOutput, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';

assert.ok(!process.env.VNS_INSTALLED_EXE);
process.env.VNS_ARTIFACT_ROOT = path.resolve('artifacts/page-callable-blueprints-2026-12-06/runtime');
const output = flowRuntimeOutput('page-callable'), source = path.join(output, 'source'), game = path.join(output, 'game');
const sdk = path.resolve('E:/Tools/renpy-8.5.3-sdk'), previousSaves = process.env.RENPY_PATH_TO_SAVES;
const report: Record<string, unknown> = { status: 'running', output, sdk };
let failure: unknown;
try {
  const fixture = pageCallableFixture();
  fixture.project.blueprints.find(graph => graph.id === fixture.graphId)!.nodes.find(node => node.id === fixture.resultId)!.properties.out_quantity = 7;
  const project = projectSchema.parse(fixture.project);
  const start = ['pause until screen "main_menu"', nativeWidget(ids.start), `pause until ${py(editableDialogLines[0])}`, nativeWidget(ids.launch), `pause until eval vn_ui_page_interactive(${py(ids.hub)})`];
  const opened = 'pause until eval bool(qa_callable_record())';
  const settled = 'pause until eval not qa_callable_record() and not vn_ui_click_active()';
  const helpers = `
init python:
    def qa_callable_record():
        session = vn_ui_confirmation_current(${py(fixture.pageId)})
        return vn_ui_interface_records.get(("native", ${py(fixture.pageId)}, session["token"])) if session and session.get("didShow") else None
`;
  const cases: [string, string[]][] = [
    ['authored_return_graph_and_two_callers', [...start,
      nativeWidget(ids.open), opened, 'assert eval qa_callable_record()["inputs"] == {"prompt":"入口甲：请选择赠品。"}',
      'screenshot "01-call-input.png"', nativeWidget(fixture.one.id), settled,
      'assert eval (vn_var_callable_quantity, vn_var_dialog_choice, vn_var_dialog_returns) == (7,"one",1)',
      'screenshot "02-authored-seven.png"', nativeWidget(ids.binary), opened,
      'assert eval qa_callable_record()["inputs"] == {"prompt":"入口乙：不同的调用输入。"}',
      nativeWidget(fixture.two.id), settled, 'assert eval (vn_var_callable_quantity, vn_var_dialog_choice, vn_var_dialog_returns) == (2,"two",2)',
      nativeWidget(ids.open), opened, nativeWidget(fixture.cancel.id), settled,
      'assert eval (vn_var_callable_quantity, vn_var_dialog_choice, vn_var_dialog_returns) == (0,"cancel",3)',
      'screenshot "03-cancel-result.png"',
    ]],
    ['saved_pending_call_returns_once_and_stale_result_is_rejected', [...start, nativeWidget(ids.open), opened,
      '$ renpy.session["callable_key"] = qa_callable_record()["key"]',
      'run FileSave("callable-wait", confirm=False, slot=True)', 'pause until eval renpy.can_load("callable-wait")',
      nativeWidget(fixture.one.id), settled, 'assert eval vn_var_dialog_returns == 1',
      'run FileLoad("callable-wait", confirm=False, slot=True)', opened,
      'assert eval vn_var_dialog_returns == 0 and vn_var_callable_quantity == -1 and qa_callable_record()["inputs"]["prompt"] == "入口甲：请选择赠品。"',
      'screenshot "04-restored-wait.png"', nativeWidget(fixture.two.id), settled,
      'assert eval (vn_var_callable_quantity, vn_var_dialog_returns) == (2,1)',
      '$ VnUiConfirmationAnswer(renpy.session["callable_key"][2], True)()', 'pause .1',
      'assert eval vn_var_dialog_returns == 1 and not qa_callable_record()', 'screenshot "05-restored-once.png"',
    ]],
    ['legacy_confirmation_and_explicit_guard_remain_available', [...start,
      nativeWidget(ids.legacyOpen), `pause until eval bool(vn_ui_confirmation_current(${py(ids.legacy)}))`,
      'screenshot "06-legacy-confirmation.png"',
      nativeWidget('legacy_yes_click'), 'pause until eval vn_var_dialog_legacy == "yes"',
      'assert eval vn_ui_last_page_completion["outputs"] == {"confirmed":True}',
      `pause until eval not vn_ui_confirmation_current(${py(ids.legacy)}) and vn_ui_page_interactive(${py(ids.hub)})`,
      nativeWidget(ids.guard), `pause until eval bool(vn_ui_confirmation_current(${py(ids.dialog)}))`,
      nativeWidget('editable_no_click'),
      `pause until eval not vn_ui_confirmation_current(${py(ids.dialog)}) and not vn_ui_click_active() and vn_ui_page_interactive(${py(ids.hub)})`,
      'assert eval vn_var_dialog_guarded == 0', 'screenshot "07-guard-cancelled.png"',
      nativeWidget(ids.guard), `pause until eval bool(vn_ui_confirmation_current(${py(ids.dialog)}))`,
      nativeWidget('editable_yes_click'), 'pause until eval vn_var_dialog_guarded == 1',
      `assert eval not vn_ui_confirmation_current(${py(ids.dialog)}) and vn_var_dialog_guarded == 1`,
      'screenshot "08-guard-confirmed.png"',
    ]],
  ];
  const suite = nativeSuite(cases, nativeHeader(output, helpers));
  await fs.mkdir(source, { recursive: true }); await isolateRenpySaves(output);
  await fs.writeFile(path.join(source, 'project.vns.json'), JSON.stringify(project, null, 2));
  const built = await buildProject({ project, projectDir: source, outputDir: game, sdkRoot: sdk, development: true, freshGame: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
  assert.ok(built.ok, built.log + JSON.stringify(built.diagnostics));
  await fs.writeFile(path.join(output, 'testcases.rpy'), suite.source);
  await fs.writeFile(path.join(game, 'game/zz_page_callable.rpy'), suite.source);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], { savedir: path.join(output, 'saves'), timeoutMs: 120000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' } });
  await fs.writeFile(path.join(output, 'native.log'), result.log);
  recordFlowNativeResult(report, suite.source, result, suite.count);
  report.engine = (await fs.readFile(path.join(game, 'log.txt'), 'utf8')).match(/Ren'Py 8\.5\.3[^\r\n]*/)?.[0];
  assert.ok(report.engine); report.status = 'passed';
} catch (error) { failure = error; report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error); }
finally { const cleanup = await finishFlowNativeVerification(output, game, report, previousSaves, { cleanupTargets: ['source', 'game', 'saves', 'renpy-saves'] }); failure ??= cleanup; }
console.log(JSON.stringify({ output, status: report.status }));
if (failure) throw failure;
