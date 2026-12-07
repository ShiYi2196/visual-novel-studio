import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { Project } from '../src/core/model';
import { loadProject, PROJECT_FILENAME, saveProject } from '../src/desktop/project-store';
import { pythonLiteral as py } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, flowRuntimeOutput, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { legacySceneInteractionCallFixture, sceneCallIds, sceneCallText, sceneInteractionCallFixture } from './lib/scene-interaction-call-fixture';
import { nativeHeader, nativeSuite, nativeWidget } from './lib/ui-preset-native-cases';

process.env.VNS_ARTIFACT_ROOT ??= path.resolve('artifacts/scene-interaction-call-2026-12-03/runtime');
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? 'E:/Tools/renpy-8.5.3-sdk');
const ids = sceneCallIds, text = sceneCallText;
const diagnostic = process.argv.includes('--diagnose') || process.argv.includes('--diagnose-return');

function cases(project: Project, output: string, legacy: boolean) {
  const preset = project.gamePresets?.find(item => item.id === ids.preset);
  assert.ok(preset?.scene);
  const bindings = preset.scene.bindings;
  const point = (id: string) => nativeWidget(bindings.points.find(point => point.id === id)!.buttonId);
  const interactive = `vn_ui_page_interactive(${py(ids.page)})`;
  const pageToken = `vn_ui_page_token(${py(ids.page)})`;
  const input = (id: string) => `vn_ui_interface_record(${py(ids.page)})["inputs"][${py(id)}]`;
  const start = ['pause until screen "main_menu"', 'click id "vn_main_start" pos (.5, .5)', `pause until eval ${interactive}`];
  const after = `pause until ${py(text.after)}`;
  const atDetailB = `pause until ${py(text.detailB)}`;
  const returnToScene = [`advance until eval ${interactive} and vn_var_${ids.visited} == 1`, `assert eval ${pageToken} == qa_scene_token and vn_var_${ids.tail} == 0`];
  const version = 'assert eval tuple(qa_engine.version_tuple[:3]) == (8, 5, 3)';
  if (diagnostic) return nativeSuite([['scene_queue_diagnostic', [...start, point(ids.note), ...(process.argv.includes('--diagnose-return') ? [atDetailB, `advance until eval ${interactive}`] : []), 'pause .3', '$ qa_scene_state()', 'screenshot "queued-scene.png"']]], nativeHeader(output, `
init python:
    qa_scene_click_end = vn_ui_click_end
    def vn_ui_click_end(handle, record, status, reason, outputs=None):
        qa_trace("click-end-" + str(record.get("count", 0)), status=status, reason=reason, wait=record.get("wait"), lease=record.get("lease"), outputs=outputs, jobs={key:dict(status=value["status"], node=value.get("node")) for key,value in vn_story_jobs.items()})
        return qa_scene_click_end(handle, record, status, reason, outputs)

    def qa_scene_state():
        timers = []
        screen = renpy.get_screen("vn_story_dispatch_clock")
        pending = [screen] if screen else []
        seen = set()
        while pending and len(seen) < 1000:
            item = pending.pop()
            if id(item) in seen: continue
            seen.add(id(item))
            if isinstance(item, qa_engine.display.behavior.Timer): timers.append(dict(repeat=item.repeat, next=item.state.next_event, started=item.state.started))
            pending.extend(item.visit())
        qa_trace("queue", jobs={key:dict(status=value["status"], label=value.get("label"), node=value.get("node"), alive=vn_bp_task_alive(value.get("task"))) for key,value in vn_story_jobs.items()}, runs={key:dict(wait=value.get("wait"), result=value.get("result"), frames=value.get("frames"), lease=value.get("lease")) for key,value in vn_ui_click_runs.items()}, tasks={key:dict(status=value.get("status"), reason=value.get("reason"), graph=value.get("graph")) for key,value in vn_bp_async_tasks.items()}, timers=timers, level=renpy.context_nesting_level(), visited=vn_var_visited, task=vn_bp_task)
`));
  return nativeSuite(legacy ? [
    ['legacy_inspect_and_continue', [...start, version, point(ids.note),
      `pause until eval vn_ui_get(${py(bindings.detailId)}, "text") == "便签夹在航线图后。"`,
      `assert eval ${interactive} and vn_var_${ids.visited} == 0`, nativeWidget(bindings.completeId), after,
      `assert eval vn_var_${ids.clue} == ${py(text.clue)} and not ${interactive}`, 'screenshot "legacy-continuation.png"']],
  ] : [
    ['caller_override_return_save_and_load', [...start, version,
      `assert eval ${input(ids.detailInput)} == ${py(ids.detailB)} and ${input(ids.exitInput)} == ${py(ids.departure)}`,
      `$ qa_scene_token = ${pageToken}`, point(ids.note), atDetailB,
      `assert eval vn_current_node == ${py(ids.detailB)} and vn_var_${ids.visited} == 0 and ${pageToken} == qa_scene_token`,
      `assert eval ${py(ids.page)} not in vn_ui_visible_page_order()`, 'screenshot "01-caller-overridden-passage.png"',
      `advance until ${py(text.detailBSecond)}`, 'run FileSave("scene-call-in-passage", confirm=False, slot=True)',
      'assert eval renpy.can_load("scene-call-in-passage")', ...returnToScene,
      'run FileLoad("scene-call-in-passage", confirm=False, slot=True)', `pause until ${py(text.detailBSecond)}`,
      `assert eval vn_current_node == ${py(ids.detailB)} and vn_var_${ids.visited} == 0 and ${pageToken} == qa_scene_token`,
      ...returnToScene, 'screenshot "02-restored-original-instance.png"', nativeWidget(bindings.completeId), after,
      `assert eval vn_var_${ids.visited} == 1 and vn_var_${ids.clue} == ${py(text.clue)} and not ${interactive}`]],
    ['jump_replaces_scene_and_skips_tail', [...start, point(ids.door), `pause until ${py(text.departure)}`,
      `assert eval vn_current_node == ${py(ids.departure)} and ${py(ids.page)} not in vn_ui_open_pages`,
      `assert eval vn_var_${ids.tail} == 0 and vn_var_${ids.visited} == 0 and not vn_story_jobs`, 'screenshot "03-jump-to-departure.png"']],
    ['cancel_continues_without_publishing_result', [...start, `$ qa_scene_token = ${pageToken}`, point(ids.note), atDetailB,
      `advance until ${py(text.detailBSecond)}`, ...returnToScene, nativeWidget(bindings.cancelId), after,
      `assert eval vn_var_${ids.clue} == "原有线索" and vn_var_${ids.visited} == 1 and not ${interactive}`,
      'screenshot "04-cancelled-scene-continuation.png"']],
  ], nativeHeader(output));
}

async function verify(suite: string, project: Project, legacy = false) {
  const output = flowRuntimeOutput(suite), source = path.join(output, 'source'), game = path.join(output, 'game');
  const previousSaves = process.env.RENPY_PATH_TO_SAVES;
  const report: Record<string, unknown> = { status: 'running', sdk, output, schemaVersion: project.schemaVersion, scope: diagnostic ? 'diagnostic-only' : 'acceptance' };
  let failure: unknown;
  try {
    await isolateRenpySaves(output);
    await fs.mkdir(source, { recursive: true });
    const file = path.join(source, PROJECT_FILENAME);
    await saveProject(file, project, source, undefined, null);
    const { project: saved } = await loadProject(file);
    const native = cases(saved, output, legacy);
    await fs.writeFile(path.join(output, 'testcases.rpy'), native.source);
    const built = await buildProject({ project: saved, projectDir: source, outputDir: game, sdkRoot: sdk, development: true, freshGame: true });
    await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
    assert.ok(built.ok, built.log + '\n' + JSON.stringify(built.diagnostics));
    await fs.writeFile(path.join(game, 'game/zz_check_scene_interaction_call.rpy'), native.source);
    const result = await runRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], {
      savedir: path.join(output, 'saves'), timeoutMs: 180000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' },
    });
    await fs.writeFile(path.join(output, 'native.log'), result.log);
    recordFlowNativeResult(report, native.source, result, native.count);
    report.status = 'passed';
  } catch (error) {
    failure = error;
    report.status = 'failed';
    report.error = error instanceof Error ? error.stack : String(error);
  } finally {
    const cleanup = await finishFlowNativeVerification(output, game, report, previousSaves);
    failure ??= cleanup;
  }
  if (failure) throw failure;
}

await verify('scene-call', sceneInteractionCallFixture());
if (!diagnostic) await verify('scene-call-legacy', legacySceneInteractionCallFixture(), true);
