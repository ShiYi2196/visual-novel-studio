import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { storyEntryStartFixture, storyEntryStartIds } from '../tests/fixtures/story-entry-start';
import { projectSchema } from '../src/core/model';
import { buildProject, runRenpy } from '../src/runtime/service';
import { nativeHeader, nativeSuite, nativeWidget } from './lib/ui-preset-native-cases';
import { flowRuntimeOutput, recordFlowNativeResult, finishFlowNativeVerification } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';

assert.ok(!process.env.VNS_INSTALLED_EXE);
process.env.VNS_ARTIFACT_ROOT = path.resolve('artifacts/story-entry-and-new-game-2026-12-06/runtime');
const output = flowRuntimeOutput('story-entry'), source = path.join(output, 'source'), game = path.join(output, 'game');
const sdk = path.resolve('E:/Tools/renpy-8.5.3-sdk'), previousSaves = process.env.RENPY_PATH_TO_SAVES;
const report: Record<string, unknown> = { status: 'running', output, sdk };
let failure: unknown;
try {
  const project = storyEntryStartFixture();
  const main = project.ui.components.find(component => component.id === 'title_main')!;
  project.ui.components.push({ ...structuredClone(main), id: 'title_zero', text: '零值与空文字', x: .16, y: .66, events: undefined,
    newGame: { graphId: storyEntryStartIds.initializer, inputs: { seed: 0, nickname: '', hard: false }, target: { kind: 'passage', id: 'main_passage' } } },
  { ...structuredClone(main), id: 'title_cancel', text: '取消开始', x: .52, y: .66, events: undefined, confirmBeforeClick: { inputs: { message: '开始新的一局吗？' } } });
  project.assets.push({ id: 'qa_unlocked_picture', name: '跨周目记录', kind: 'image', path: 'assets/qa-picture.svg' });
  projectSchema.parse(project);
  const helper = `
init python:
    def qa_start_counts():
        renpy.session["qa_start_counts"] = [persistent.vn_var_default_count, persistent.vn_var_custom_count]
    def qa_start_trace(name):
        qa_trace(name, node=vn_current_node, coins=vn_var_coins, resetObserved=vn_var_reset_observed, nickname=vn_var_player_name,
            hard=vn_var_hard_mode, defaultCount=persistent.vn_var_default_count, customCount=persistent.vn_var_custom_count,
            afterCall=vn_var_after_call, oldStack=vn_var_old_stack, initializing=vn_new_game_initializing,
            contextDepth=renpy.context_nesting_level(), requestPending=vn_new_game_key in renpy.session)
    def qa_entry_dispatch_trace(name):
        qa_trace(name, jobs=repr(vn_story_jobs), active=repr(vn_running_blueprint_events),
            graphs=sorted(vn_story_graphs), task=repr(vn_bp_task_create("ui:say")),
            taskAlive=vn_bp_task_alive(vn_bp_task_create("ui:say")), problem=vn_story_context_problem(),
            clock=bool(renpy.get_screen("vn_story_dispatch_clock")), node=vn_current_node)
    qa_original_run_blueprint = vn_run_blueprint
    def vn_run_blueprint(blueprint_id, *args, **kwargs):
        qa_entry_dispatch_trace("dispatch-before-" + blueprint_id)
        try:
            return qa_original_run_blueprint(blueprint_id, *args, **kwargs)
        finally:
            qa_entry_dispatch_trace("dispatch-after-" + blueprint_id)
`;
  const atTitle = ['pause until screen "main_menu"', '$ qa_start_counts()'];
  const newGame = (id: string, line = '主线第一句。') => [...atTitle, nativeWidget(id), `pause until "${line}"`];
  const customOnce = 'assert eval persistent.vn_var_custom_count == renpy.session["qa_start_counts"][1] + 1 and persistent.vn_var_default_count == renpy.session["qa_start_counts"][0]';
  const defaultOnce = 'assert eval persistent.vn_var_default_count == renpy.session["qa_start_counts"][0] + 1 and persistent.vn_var_custom_count == renpy.session["qa_start_counts"][1]';
  const title = ['run MainMenu(confirm=False)', 'pause until screen "main_menu"'];
  const cases: [string, string[]][] = [
    ['default_and_two_configured_title_buttons', [...newGame('title_default'),
      'assert eval tuple(qa_engine.version_tuple[:3]) == (8, 5, 3)', defaultOnce,
      'assert eval vn_var_coins == 7 and vn_var_player_name == "设计初值" and not main_menu and not vn_new_game_initializing',
      'screenshot "01-default-start.png"', ...title, ...newGame('title_main'), customOnce,
      'assert eval (vn_var_coins, vn_var_reset_observed, vn_var_player_name, vn_var_hard_mode, vn_var_old_stack) == (42,7,"主线入口",True,0)',
      'assert eval renpy.context_nesting_level() == 0 and vn_new_game_key not in renpy.session',
      'screenshot "02-configured-main.png"', '$ qa_start_trace("configured-main")', ...title, ...newGame('title_side', '番外第一句。'), customOnce,
      'assert eval (vn_var_coins, vn_var_reset_observed, vn_var_player_name, vn_var_hard_mode) == (88,7,"番外入口",False)',
      'screenshot "03-configured-side.png"', '$ qa_start_trace("configured-side")',
    ]],
    ['blueprint_inputs_cross_restart_and_empty_values_survive', [...newGame('title_blueprint', '番外第一句。'), customOnce,
      'assert eval (vn_var_coins, vn_var_reset_observed, vn_var_player_name, vn_var_hard_mode) == (99,7,"蓝图入口",False)',
      'assert eval not vn_new_game_initializing and renpy.context_nesting_level() == 0',
      'screenshot "04-blueprint-start.png"', '$ qa_start_trace("blueprint-input-after-reset")', ...title, ...newGame('title_zero'), customOnce,
      'assert eval (vn_var_coins, vn_var_reset_observed, vn_var_player_name, vn_var_hard_mode) == (0,7,"",False)',
      '$ qa_start_trace("zero-false-empty-inputs")',
    ]],
    ['title_entry_uses_new_game_and_cancel_invalid_start_are_atomic', [...atTitle,
      '$ vn_var_coins = 123', nativeWidget('title_cancel'), 'pause until screen "confirm"', 'screenshot "05-cancel-before-start.png"', 'click "取消"',
      'pause until eval renpy.get_screen("confirm") is None',
      'assert eval main_menu and vn_var_coins == 123 and [persistent.vn_var_default_count,persistent.vn_var_custom_count] == renpy.session["qa_start_counts"]',
      'assert eval vn_start_new_game({"graphId":"deleted_graph"}) is False and vn_var_coins == 123 and vn_new_game_key not in renpy.session',
      'assert eval vn_start_new_game({"target":{"kind":"chapter","id":"deleted_chapter"}}) is False and vn_var_coins == 123',
      nativeWidget('title_enter'), 'pause until "主线第一句。"', defaultOnce,
      'assert eval vn_var_coins == 7 and not main_menu and renpy.context_nesting_level() == 0', '$ qa_start_trace("title-entry-new-context")',
    ]],
    ['call_crosses_lines_chapters_and_save_load_restores_caller', [...newGame('title_main'), '$ renpy.session["qa_call_token"] = vn_bp_task_create("ui:say")["pageToken"]', '$ qa_entry_dispatch_trace("before-call")', nativeWidget('call_side'), 'pause .1', '$ qa_entry_dispatch_trace("after-call")', 'screenshot "05b-call-dispatched.png"', 'pause until "番外第一句。"',
      'assert eval vn_var_after_call == 0 and vn_var_coins == 42', '$ qa_start_counts()',
      'run FileSave("entry-call", confirm=False, slot=True)', 'pause until eval renpy.can_load("entry-call")', 'screenshot "06-call-save.png"',
      'advance until "番外第二句。"', 'assert eval vn_var_after_call == 0', 'advance until "跨章后仍在调用中。"', 'assert eval vn_var_after_call == 0',
      'run FileLoad("entry-call", confirm=False, slot=True)', 'pause until "番外第一句。"',
      'assert eval vn_var_after_call == 0 and [persistent.vn_var_default_count,persistent.vn_var_custom_count] == renpy.session["qa_start_counts"]',
      'advance until "番外第二句。"', 'advance until "跨章后仍在调用中。"', 'screenshot "07-cross-chapter-before-return.png"',
      'advance until "主线第一句。"', 'assert eval vn_var_after_call == 1 and vn_var_coins == 42',
      'assert eval vn_bp_task_create("ui:say")["pageToken"] == renpy.session["qa_call_token"] and not vn_story_jobs',
      'screenshot "08-returned-to-caller.png"', '$ qa_start_trace("loaded-call-returned-once")',
    ]],
    ['restart_preserves_local_preferences_unlocks_and_existing_saves', [...newGame('title_main'),
      'run FileSave("entry-retained", confirm=False, slot=True)', 'pause until eval renpy.can_load("entry-retained")',
      '$ preferences.set_volume("music", .31)', '$ vn_unlock("qa_unlocked_picture")', '$ vn_var_coins = 999', '$ qa_start_counts()',
      nativeWidget('restart_main'), 'pause until "主线第一句。"', customOnce,
      'assert eval (vn_var_coins,vn_var_reset_observed,vn_var_player_name,vn_var_after_call) == (51,7,"重开入口",0)',
      'assert eval abs(preferences.get_volume("music") - .31) < .000001 and "qa_unlocked_picture" in persistent.vn_unlocks and renpy.can_load("entry-retained")',
      'screenshot "09-restarted-existing-save-kept.png"', '$ qa_start_counts()',
      'run FileLoad("entry-retained", confirm=False, slot=True)', 'pause until "主线第一句。"',
      'assert eval vn_var_coins == 42 and vn_var_player_name == "主线入口" and [persistent.vn_var_default_count,persistent.vn_var_custom_count] == renpy.session["qa_start_counts"]',
      'assert eval abs(preferences.get_volume("music") - .31) < .000001 and "qa_unlocked_picture" in persistent.vn_unlocks',
      '$ qa_start_trace("load-does-not-initialize")',
    ]],
    ['jump_does_not_return_and_old_nodes_keep_behavior', [...newGame('title_main'), nativeWidget('legacy_call'), 'pause .1', '$ qa_entry_dispatch_trace("after-legacy-call")', 'pause until "旧调用明确返回。"',
      'advance until "主线第一句。"', 'assert eval vn_var_after_call == 2 and vn_var_coins == 42',
      nativeWidget('legacy_switch'), 'pause until "番外第一句。"', 'assert eval vn_var_coins == 42',
      ...title, ...newGame('title_main'), nativeWidget('jump_side'), 'pause until "番外第一句。"',
      'assert eval vn_var_coins == 42 and vn_var_after_call == 0', 'advance until "番外第二句。"', 'advance until "跨章后仍在调用中。"',
      'assert eval vn_var_after_call == 0', 'screenshot "10-jump-no-return.png"', 'click pos (950, 520)', 'pause until screen "main_menu"',
      'assert eval vn_var_after_call == 0', '$ qa_start_trace("jump-ended-at-title")',
    ]],
  ];
  const selected = process.env.VNS_STORY_ENTRY_CASE;
  const selectedCases = selected ? cases.filter(([name]) => name === selected) : cases;
  const suite = nativeSuite(selectedCases.map(([name, lines]): [string, string[]] => [name,
    lines.flatMap(line => line.startsWith('advance until ') ? ['move pos (950, 520)', line] : [line]),
  ]), nativeHeader(output, helper));
  assert.ok(suite.count, 'Unknown story entry case');
  await fs.mkdir(path.join(source, 'assets'), { recursive: true }); await isolateRenpySaves(output);
  await fs.writeFile(path.join(source, 'assets/qa-picture.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#247888"/></svg>');
  await fs.writeFile(path.join(source, 'project.vns.json'), JSON.stringify(project, null, 2));
  const built = await buildProject({ project, projectDir: source, outputDir: game, sdkRoot: sdk, development: true, freshGame: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics));
  assert.ok(built.ok, built.log + JSON.stringify(built.diagnostics));
  await fs.writeFile(path.join(output, 'testcases.rpy'), suite.source); await fs.writeFile(path.join(game, 'game/zz_story_entry_start.rpy'), suite.source);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], { savedir: path.join(output, 'saves'), timeoutMs: 210000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' } });
  await fs.writeFile(path.join(output, 'native.log'), result.log); recordFlowNativeResult(report, suite.source, result, suite.count);
  report.engine = (await fs.readFile(path.join(game, 'log.txt'), 'utf8')).match(/Ren'Py 8\.5\.3[^\r\n]*/)?.[0]; assert.ok(report.engine); report.status = 'passed';
} catch (error) { failure = error; report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error); }
finally { const cleanup = await finishFlowNativeVerification(output, game, report, previousSaves); failure ??= cleanup; }
console.log(JSON.stringify({ output, status: report.status }));
if (failure) throw failure;
