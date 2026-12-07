import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { addGameRuntimeVolumeRows, editGameRuntimeVolumeRow, gameRuntimeVolumeRows } from '../src/core/game-runtime-volume-authoring';
import { gameRuntimePreviewSettings } from '../src/core/game-runtime-preview';
import { PROJECT_FILENAME, loadProject, saveProject } from '../src/desktop/project-store';
import { buildProject, runRenpy } from '../src/runtime/service';
import { pythonLiteral } from '../src/runtime/literals';
import { characterVolumeManagerFixture } from './lib/character-volume-manager-fixture';
import { finishFlowNativeVerification, flowRuntimeOutput, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { nativeHeader, nativeSuite } from './lib/ui-preset-native-cases';

process.env.VNS_ARTIFACT_ROOT = path.resolve('artifacts/character-volume-manager-2026-12-04/runtime');
const output = flowRuntimeOutput('volumes'), source = path.join(output, 'source'), game = path.join(output, 'game');
const sdk = 'E:/Tools/renpy-8.5.3-sdk', previousSaves = process.env.RENPY_PATH_TO_SAVES;
const report: Record<string, unknown> = { status: 'running', output, sdk };
let failure: unknown;
try {
  await isolateRenpySaves(output);
  const { project, object, root } = characterVolumeManagerFixture();
  addGameRuntimeVolumeRows(project, object, ['qa_actor_2', 'qa_actor_3']);
  editGameRuntimeVolumeRow(object, gameRuntimeVolumeRows(object).find(row => row.characterId === 'qa_actor_2')!, entry => { entry.binding = { source: 'parameter', parameterId: 'qa_other_voice' }; });
  editGameRuntimeVolumeRow(object, gameRuntimeVolumeRows(object).find(row => row.characterId === 'qa_actor_3')!, entry => { entry.enabled = false; });
  const preview = gameRuntimePreviewSettings(project);
  report.preview = preview.initial({ qa_voice: .37, qa_other_voice: .58 });
  assert.deepEqual((report.preview as { value: number }[]).map(item => item.value), [.37, .58]);
  await fs.mkdir(source, { recursive: true });
  const file = path.join(source, PROJECT_FILENAME);
  await saveProject(file, project, source, undefined, null);
  const saved = await loadProject(file);
  const native = nativeSuite([
    ['a_list_and_legacy', ['pause until screen "main_menu"', 'pause until eval vn_game_host_running',
      'assert eval abs(GetCharacterVolume(vn_voice_tags["qa_actor_0"]) - .37) < .000001',
      'assert eval abs(GetCharacterVolume(vn_voice_tags["qa_actor_2"]) - .58) < .000001',
      'assert eval ("characterVolume", "qa_actor_1") not in vn_game_settings and ("characterVolume", "qa_actor_3") not in vn_game_settings',
      'run Function(vn_parameter_set, "qa_other_voice", .22)',
      'assert eval abs(GetCharacterVolume(vn_voice_tags["qa_actor_2"]) - .22) < .000001',
      'assert eval abs(GetCharacterVolume(vn_voice_tags["qa_actor_0"]) - .37) < .000001',
      'screenshot "01-list-and-legacy.png"']],
    ['b_owner_switch', ['pause until screen "main_menu"',
      `run Function(vn_ui_set, ${pythonLiteral(root.id)}, "active", False)`,
      'assert eval vn_game_active_binding(("characterVolume", "qa_actor_2")) is None',
      `run Function(vn_ui_set, ${pythonLiteral(root.id)}, "active", True)`,
      'assert eval vn_game_active_binding(("characterVolume", "qa_actor_2"))["parameterId"] == "qa_other_voice"',
      'run Function(vn_preference_set, "characterVolume", .49, "qa_actor_2")',
      'assert eval vn_parameter_get("qa_other_voice") == .49',
      'assert eval abs(GetCharacterVolume(vn_voice_tags["qa_actor_2"]) - .49) < .000001',
      'screenshot "02-owner-reactivated.png"']],
  ], nativeHeader(output, `init -750 python:
    persistent._character_volume = dict(persistent._character_volume or {})
    persistent._character_volume['vn_voice_qa_actor_0'] = .37
`));
  await fs.writeFile(path.join(output, 'testcases.rpy'), native.source);
  const built = await buildProject({ project: saved.project, projectDir: source, outputDir: game, sdkRoot: sdk, development: true, freshGame: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + JSON.stringify(built.diagnostics));
  assert.ok(built.ok, built.log);
  await fs.writeFile(path.join(game, 'game/zz_verify_volumes.rpy'), native.source);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], { savedir: path.join(output, 'saves'), timeoutMs: 120000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' } });
  await fs.writeFile(path.join(output, 'native.log'), result.log);
  recordFlowNativeResult(report, native.source, result, native.count);
  report.status = 'passed';
} catch (error) { failure = error; report.status = 'failed'; report.error = String(error); }
finally { const cleanup = await finishFlowNativeVerification(output, game, report, previousSaves); failure ??= cleanup; }
if (failure) throw failure;
