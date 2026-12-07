import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { loadProject, PROJECT_FILENAME, saveProject } from '../src/desktop/project-store';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, flowRuntimeOutput, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { nativeHeader, nativeSuite } from './lib/ui-preset-native-cases';
import { textCommentsNavigationFixture } from './lib/text-comments-navigation-fixture';

process.env.VNS_ARTIFACT_ROOT = path.resolve('artifacts/text-comments-navigation-2026-12-03/runtime');
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? 'E:/Tools/renpy-8.5.3-sdk');
const output = flowRuntimeOutput('comments'), source = path.join(output, 'source'), game = path.join(output, 'game');
const previousSaves = process.env.RENPY_PATH_TO_SAVES;
const report: Record<string, unknown> = { status: 'running', sdk, output, scope: 'acceptance' };
let failure: unknown;
try {
  await isolateRenpySaves(output); await fs.mkdir(source, { recursive: true });
  const file = path.join(source, PROJECT_FILENAME);
  await saveProject(file, textCommentsNavigationFixture(), source, undefined, null);
  const { project } = await loadProject(file);
  assert.ok(project.scriptText?.content.includes('/* 暂时关闭的片段'));
  report.schemaVersion = project.schemaVersion;
  const suite = nativeSuite([['comments_do_not_execute_and_jump_uses_identity', [
    'pause until screen "main_menu"', 'click id "vn_main_start" pos (.5, .5)',
    'pause until "启程前的台词。"', 'assert eval vn_var_comment_count == 1',
    'assert eval tuple(qa_engine.version_tuple[:3]) == (8, 5, 3)', 'screenshot "01-comments-not-dialogue.png"',
    'advance until "到达后章的码头。"', 'assert eval vn_current_node == "comment_remote"',
    'assert eval vn_var_comment_count == 1', 'screenshot "02-jumped-to-identified-target.png"',
    'advance until "网址 https://example.invalid/road 不作为注释。"', 'assert eval vn_var_comment_count == 1',
  ]]], nativeHeader(output));
  await fs.writeFile(path.join(output, 'testcases.rpy'), suite.source);
  const built = await buildProject({ project, projectDir: source, outputDir: game, sdkRoot: sdk, development: true, freshGame: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
  assert.ok(built.ok, built.log + JSON.stringify(built.diagnostics));
  await fs.writeFile(path.join(game, 'game/zz_check_text_comments.rpy'), suite.source);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], { savedir: path.join(output, 'saves'), timeoutMs: 120000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' } });
  await fs.writeFile(path.join(output, 'native.log'), result.log);
  recordFlowNativeResult(report, suite.source, result, suite.count); report.status = 'passed';
} catch (error) { failure = error; report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error); }
finally {
  const cleanupFailure = await finishFlowNativeVerification(output, game, report, previousSaves);
  failure ??= cleanupFailure;
}
if (failure) throw failure;
