import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { applyInvestigationScene, investigationSceneOutputIds, makeInvestigationPoint, makeInvestigationSceneDraft, readInvestigationScene } from '../src/core/investigation-scene';
import { createProject, newNode } from '../src/core/model';
import { loadProject, PROJECT_FILENAME, saveProject } from '../src/desktop/project-store';
import { pythonLiteral as py } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { uiFixturePng } from './lib/ui-fixture-image';
import { nativeHeader, nativeSuite, nativeWidget } from './lib/ui-preset-native-cases';

const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? 'E:/Tools/renpy-8.5.3-sdk');
const root = path.resolve(process.env.VNS_ARTIFACT_ROOT ?? 'artifacts/flow-and-investigation-2026-12-03/runtime');
const before = { clue: '原有线索', point: '未开始' };
const dialogue = { completed: '调查已完成，记录交给了剧本。', cancelled: '取消调查，仍使用刚才的记录。' };
const readPoint = makeInvestigationPoint(0, { id: 'note', name: '灯塔便签', content: '便签记着今晚的潮汐。', result: '今晚潮汐' });
const waitPoint = makeInvestigationPoint(1, { id: 'journal', name: '航海日志', content: '第二页写着北堤的入港时间。', result: '北堤入港', interaction: 'complete' });
const addedPoint = makeInvestigationPoint(2, { id: 'compass', name: '黄铜罗盘', display: 'image', assetId: 'brass_compass', content: '', result: '黄铜罗盘', interaction: 'complete' });

async function makeFixture(directory: string) {
  const project = createProject('调查场景真机验收');
  project.playerDefaults = { fullscreen: false, textSpeed: 0, windowSize: '1280x720' };
  project.variables.push({ id: 'investigation_clue', type: 'string', name: '调查线索', initial: before.clue, persistent: false },
    { id: 'investigation_point', type: 'string', name: '调查点', initial: before.point, persistent: false });
  const relative = 'assets/compass.png';
  await fs.mkdir(path.join(directory, 'assets'), { recursive: true });
  await fs.writeFile(path.join(directory, relative), uiFixturePng());
  project.assets.push({ id: 'brass_compass', kind: 'image', name: '罗盘测试图', path: relative, width: 8, height: 8 });

  const draft = makeInvestigationSceneDraft('潮水退后的灯塔');
  draft.description = '调查灯塔里的遗留物，记录今晚的航线。';
  draft.points = [readPoint, waitPoint];
  const initial = applyInvestigationScene(project, draft);
  const changed = readInvestigationScene(project, initial);
  changed.points.push(addedPoint);
  const updated = applyInvestigationScene(project, changed, initial.id);

  const start = project.nodes.find(node => node.kind === 'start');
  const success = project.nodes.find(node => node.kind === 'passage');
  const cancelled = newNode('passage', project.scenes[0].id);
  const call = newNode('minigame', project.scenes[0].id);
  assert.ok(start && success && cancelled.kind === 'passage' && call.kind === 'minigame');
  success.lines[0].text = dialogue.completed;
  cancelled.lines[0].text = dialogue.cancelled;
  cancelled.next = success.next;
  const { clue, pointId } = investigationSceneOutputIds;
  Object.assign(call, { template: 'preset', presetId: updated.id, presetOutputs: { [clue]: 'investigation_clue', [pointId]: 'investigation_point' },
    success: success.id, failure: cancelled.id, cancel: cancelled.id });
  start.next = call.id;
  project.nodes.push(call, cancelled);

  const file = path.join(directory, PROJECT_FILENAME);
  await saveProject(file, project, directory, undefined, null);
  const saved = (await loadProject(file)).project;
  const preset = saved.gamePresets?.find(item => item.id === updated.id);
  assert.ok(preset?.scene);
  assert.equal(readInvestigationScene(saved, preset).points.length, 3);
  return { project: saved, preset, bindings: preset.scene.bindings };
}

await fs.mkdir(root, { recursive: true });
const output = await fs.mkdtemp(path.join(root, 'investigation-run-'));
const source = path.join(output, 'source'), game = path.join(output, 'game'), previousSaves = process.env.RENPY_PATH_TO_SAVES;
const report: Record<string, unknown> = { status: 'running', sdk, output };
let failure: unknown;
try {
  await isolateRenpySaves(output);
  const { project, preset, bindings } = await makeFixture(source);
  const page = py(preset.pageId), detail = py(bindings.detailId);
  const first = bindings.points.find(point => point.id === readPoint.id)!;
  const second = bindings.points.find(point => point.id === waitPoint.id)!;
  const third = bindings.points.find(point => point.id === addedPoint.id)!;
  const current = `vn_ui_page_interactive(${page})`, sceneText = `vn_ui_get(${detail}, "text")`;
  const parameters = (clue: string, point: string) => `vn_var_investigation_clue == ${py(clue)} and vn_var_investigation_point == ${py(point)}`;
  const pendingResults = `vn_ui_interface_record(${page})["outputs"]`;
  const staged = `${pendingResults}.get("clue") == ${py(readPoint.result)} and ${pendingResults}.get("point_id") == ${py(readPoint.id)}`;
  const enter = ['pause until screen "main_menu"', 'click id "vn_main_start" pos (.5, .5)', `pause until eval ${current}`];
  const inspect = [nativeWidget(first.buttonId), `pause until eval ${sceneText} == ${py(readPoint.content)}`,
    `assert eval ${current} and ${staged} and ${parameters(before.clue, before.point)}`];
  const verifyClue = (clue: string, point: string) => [`pause until ${py(dialogue.completed)}`, `assert eval ${parameters(clue, point)} and not ${current}`];
  const verifyRead = ['pause until screen "confirm"', `assert eval ${py(waitPoint.content)} in vns_test_rendered_texts("confirm")`,
    `assert eval ${parameters(before.clue, before.point)} and ${page} in vn_ui_open_pages`];
  const native = nativeSuite([
    ['inspect_then_complete_story', [...enter,
      'assert eval tuple(qa_engine.version_tuple[:3]) == (8, 5, 3)', ...inspect, 'screenshot "01-inspection-detail.png"',
      nativeWidget(bindings.completeId), ...verifyClue(readPoint.result, readPoint.id), 'screenshot "02-story-after-investigation.png"']],
    ['scene_cancel_preserves_work_parameters', [...enter, ...inspect, nativeWidget(bindings.cancelId), `pause until ${py(dialogue.cancelled)}`,
      `assert eval ${parameters(before.clue, before.point)} and not ${current}`]],
    ['completion_prompt_cancel_and_accept', [...enter, ...inspect, nativeWidget(second.buttonId), ...verifyRead, 'screenshot "03-read-before-taking.png"',
      'click id "vn_confirm_no" pos (.5, .5)', `pause until eval ${current}`, `assert eval ${sceneText} == ${py(readPoint.content)} and ${staged}`,
      nativeWidget(second.buttonId), ...verifyRead, 'click id "vn_confirm_yes" pos (.5, .5)', ...verifyClue(waitPoint.result, waitPoint.id)]],
    ['new_third_point_with_save_restore', [...enter, ...inspect, `assert eval vn_ui_get(${py(third.imageId)}, "imageSource") == "brass_compass"`,
      '$ renpy.save("investigation-checkpoint")', nativeWidget(third.buttonId), ...verifyClue(addedPoint.result, addedPoint.id),
      'assert eval renpy.get_screen("confirm") is None', 'run FileLoad("investigation-checkpoint", confirm=False, slot=True)',
      `pause until eval ${current} and ${sceneText} == ${py(readPoint.content)}`,
      `assert eval ${parameters(before.clue, before.point)} and ${staged}`, 'screenshot "04-restored-investigation.png"',
      nativeWidget(bindings.completeId), ...verifyClue(readPoint.result, readPoint.id)]],
  ], nativeHeader(output));
  report.scene = { presetId: preset.id, pageId: preset.pageId, pointIds: bindings.points.map(point => point.id) };
  await fs.writeFile(path.join(output, 'testcases.rpy'), native.source);
  const built = await buildProject({ project, projectDir: source, outputDir: game, sdkRoot: sdk, development: true, freshGame: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
  assert.ok(built.ok, built.log + '\n' + JSON.stringify(built.diagnostics));
  await fs.writeFile(path.join(game, 'game/zz_check_investigation.rpy'), native.source);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], { savedir: path.join(output, 'saves'), timeoutMs: 120000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' } });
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
