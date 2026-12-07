import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { projectSchema } from '../src/core/model';
import { pageAndBindingFormat } from '../src/core/project-format';
import { buildProject, runRenpy } from '../src/runtime/service';
import { actionSlotsFixture, actionSlotPage, mountActionSlots, actionAdd } from '../tests/fixtures/ui-action-slots';
import { storyEntryStartFixture } from '../tests/fixtures/story-entry-start';
import { nativeHeader, nativeSuite, nativeWidget } from './lib/ui-preset-native-cases';
import { flowRuntimeOutput, recordFlowNativeResult, finishFlowNativeVerification } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';

assert.ok(!process.env.VNS_INSTALLED_EXE);
process.env.VNS_ARTIFACT_ROOT = path.resolve('artifacts/ui-action-slots-2026-12-06/runtime');
const output = flowRuntimeOutput('action-slots'), source = path.join(output, 'source'), game = path.join(output, 'game');
const sdk = path.resolve('E:/Tools/renpy-8.5.3-sdk'), previousSaves = process.env.RENPY_PATH_TO_SAVES;
const report: Record<string, unknown> = { status: 'running', output, sdk };
let failure: unknown;
try {
  const project = storyEntryStartFixture('动作槽与新游戏'), slots = actionSlotsFixture();
  project.variables.push(...slots.variables); project.ui.customPages.push(...slots.ui.customPages);
  project.ui.pageInterfaces = slots.ui.pageInterfaces; project.ui.clickPlans = slots.ui.clickPlans;
  for (const component of slots.ui.components.filter(component => component.id.startsWith('slot_') && component.page === 'say')) {
    component.y += .2; project.ui.components.push(component);
  }
  const restart = project.ui.components.find(component => component.id === 'restart_main')!;
  project.ui.components.push({ ...structuredClone(restart), id: 'restart_keep', name: '带入本局参数', text: '带入本局参数', x: .28, newGame: { ...restart.newGame, resetParameters: false } });
  const keep = project.ui.components.find(component => component.id === 'restart_keep')!;
  mountActionSlots(project, keep, [{ id: 'start_again', kind: 'builtin', action: 'start', newGame: keep.newGame }, actionAdd('must_not_resume')]);
  delete keep.newGame;
  const caller = project.ui.components.find(component => component.id === 'call_side')!;
  delete caller.blueprintId;
  mountActionSlots(project, caller, [{ id: 'story_group', kind: 'sequence', steps: [{ id: 'call', kind: 'playStory', entry: { kind: 'scene', id: 'side_scene' }, mode: 'call' }, actionAdd('returned', 'after_call')] }]);
  project.assets.push({ id: 'qa_picture', name: '跨周目图片', kind: 'image', path: 'assets/qa-picture.svg' });
  project.schemaVersion = pageAndBindingFormat(project); projectSchema.parse(project);
  const helper = `
init python:
    def qa_slot_dialog():
        return next((item for item in vn_ui_dialog_requests.values() if item.get("page") == "${actionSlotPage}" and not item.get("result")), None)
    def qa_slot_run():
        return next((item for item in vn_ui_click_runs.values() if item.get("button") == "slot_ask" and "result" not in item), None)
    def qa_slot_trace(name):
        qa_trace(name, total=vn_var_total, before=vn_var_before, active=bool(vn_ui_click_active()), requests=len(vn_ui_dialog_requests), depth=renpy.context_nesting_level())
`;
  const start = ['pause until screen "main_menu"', nativeWidget('title_main'), 'pause until "主线第一句。"'];
  const ask = [nativeWidget('slot_ask'), 'pause until eval bool(qa_slot_dialog())'];
  const settled = 'pause until eval not vn_ui_click_active()';
  const cases: [string, string[]][] = [
    ['nested_dialog_wait_save_load_animation_and_duplicate', [...start, ...ask,
      'assert eval tuple(qa_engine.version_tuple[:3]) == (8, 5, 3)',
      'assert eval vn_var_before == 1 and vn_var_total == 0 and len(qa_slot_run()["frames"][-1]["blocks"]) == 2',
      '$ qa_duplicate = vn_ui_click_plan_begin("plan_slot_ask", task=vn_ui_interaction_task(qa_slot_run()["lease"]), component_id="slot_ask")',
      'assert eval vn_ui_click_plan_result(qa_duplicate)["reason"] == "busy" and vn_var_before == 1', 'run FileSave("slots_wait", confirm=False, slot=True)', 'pause until eval renpy.can_load("slots_wait")',
      'screenshot "01-nested-wait.png"', nativeWidget('slot_other'), settled, 'assert eval vn_var_total == 1',
      'run FileLoad("slots_wait", confirm=False, slot=True)', 'pause until eval bool(qa_slot_dialog())',
      'assert eval vn_var_before == 1 and vn_var_total == 0', nativeWidget('slot_yes'),
      'pause until eval any((item.get("wait") or {}).get("kind") == "animation" for item in vn_ui_click_runs.values())',
      'assert eval vn_var_total == 0', settled, 'assert eval vn_var_total == 10 and vn_var_before == 1',
      'screenshot "02-restored-tail-once.png"', '$ qa_slot_trace("restored-once")',
    ]],
    ['noop_stop_and_owner_close', [...start, ...ask, nativeWidget('slot_cancel'), settled,
      'assert eval vn_var_total == 0 and vn_var_before == 1', ...ask, nativeWidget('slot_other'), settled,
      'assert eval vn_var_total == 1 and vn_var_before == 2', ...ask,
      '$ vn_parameter_set("shown", False)', 'pause until eval not qa_slot_dialog() and not vn_ui_click_active()',
      'assert eval vn_var_total == 1', '$ vn_parameter_set("shown", True)', ...ask, nativeWidget('slot_yes'), settled,
      'assert eval vn_var_total == 11 and vn_var_before == 4', 'screenshot "03-closed-owner-cancelled.png"',
    ]],
    ['custom_confirmation_only_authorizes_one_matching_operation', [...start, nativeWidget('slot_confirm'), 'pause until eval bool(qa_slot_dialog())',
      nativeWidget('slot_yes'), 'pause until eval not qa_slot_dialog() and renpy.get_screen("confirm") is not None', 'assert eval vn_var_total == 0',
      'screenshot "04-second-reset-still-confirms.png"', 'click "确认"', settled, 'assert eval vn_var_total == 1',
      nativeWidget('slot_confirm'), 'pause until eval bool(qa_slot_dialog())', nativeWidget('slot_cancel'), settled,
      'assert eval vn_var_total == 1', '$ qa_slot_trace("one-operation-confirmation")',
    ]],
    ['nested_story_call_returns_only_at_end', [...start, nativeWidget('call_side'), 'pause until "番外第一句。"',
      'assert eval vn_var_after_call == 0', 'run FileSave("slots_call", confirm=False, slot=True)', 'pause until eval renpy.can_load("slots_call")',
      'advance until "番外第二句。"', 'advance until "跨章后仍在调用中。"', 'assert eval vn_var_after_call == 0',
      'run FileLoad("slots_call", confirm=False, slot=True)', 'pause until "番外第一句。"',
      'advance until "番外第二句。"', 'advance until "跨章后仍在调用中。"', 'advance until "主线第一句。"',
      'assert eval vn_var_after_call == 1', 'screenshot "05-story-returned.png"',
    ]],
    ['new_game_carry_then_initialize_preserves_local_data_and_old_saves', [...start,
      '$ vn_var_coins, vn_var_after_call, vn_var_total = 313, 5, 0', '$ preferences.set_volume("music", .31)', '$ vn_unlock("qa_picture")',
      'run FileSave("slots_retained", confirm=False, slot=True)', 'pause until eval renpy.can_load("slots_retained")',
      '$ renpy.session["slot_init_count"] = persistent.vn_var_custom_count', nativeWidget('restart_keep'), 'pause until "主线第一句。"',
      'assert eval (vn_var_coins,vn_var_reset_observed,vn_var_after_call,vn_var_total) == (51,313,5,0)',
      'assert eval persistent.vn_var_custom_count == renpy.session["slot_init_count"] + 1 and renpy.context_nesting_level() == 0',
      'assert eval abs(preferences.get_volume("music")-.31) < .000001 and "qa_picture" in persistent.vn_unlocks and renpy.can_load("slots_retained")',
      'screenshot "06-new-game-carried.png"', '$ renpy.session["slot_init_count"] = persistent.vn_var_custom_count',
      'run FileLoad("slots_retained", confirm=False, slot=True)', 'pause until "主线第一句。"',
      'assert eval vn_var_coins == 313 and vn_var_after_call == 5 and persistent.vn_var_custom_count == renpy.session["slot_init_count"]',
      nativeWidget('restart_main'), 'pause until "主线第一句。"', 'assert eval vn_var_reset_observed == 7 and vn_var_after_call == 0',
      'assert eval persistent.vn_var_custom_count == renpy.session["slot_init_count"] + 1', 'screenshot "07-default-reset.png"',
    ]],
  ];
  const suite = nativeSuite(cases.map(([name, rows]) => [name, rows.flatMap(row => row.startsWith('advance until ') ? ['move pos (1200, 640)', row] : [row])]), nativeHeader(output, helper));
  await fs.mkdir(path.join(source, 'assets'), { recursive: true }); await isolateRenpySaves(output);
  await fs.writeFile(path.join(source, 'assets/qa-picture.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#247888"/></svg>');
  await fs.writeFile(path.join(source, 'project.vns.json'), JSON.stringify(project, null, 2));
  const built = await buildProject({ project, projectDir: source, outputDir: game, sdkRoot: sdk, development: true, freshGame: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics)); assert.ok(built.ok, built.log + JSON.stringify(built.diagnostics));
  await fs.writeFile(path.join(output, 'testcases.rpy'), suite.source); await fs.writeFile(path.join(game, 'game/zz_action_slots.rpy'), suite.source);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], { savedir: path.join(output, 'saves'), timeoutMs: 210000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' } });
  await fs.writeFile(path.join(output, 'native.log'), result.log); recordFlowNativeResult(report, suite.source, result, suite.count);
  report.engine = (await fs.readFile(path.join(game, 'log.txt'), 'utf8')).match(/Ren'Py 8\.5\.3[^\r\n]*/)?.[0]; assert.ok(report.engine); report.status = 'passed';
} catch (error) { failure = error; report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error); }
finally { const cleanup = await finishFlowNativeVerification(output, game, report, previousSaves); failure ??= cleanup; }
console.log(JSON.stringify({ output, status: report.status }));
if (failure) throw failure;
