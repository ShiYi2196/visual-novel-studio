import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { projectSchema } from '../src/core/model';
import { readOfficialBasePackage } from '../src/desktop/official-base-package';
import { readPublishedProjectSource } from '../src/desktop/published-project-source';
import { saveProject } from '../src/desktop/project-store';
import { buildProject, runRenpy } from '../src/runtime/service';
import { pythonLiteral as py } from '../src/runtime/literals';
import { officialBaseFixture } from './lib/official-base-acceptance-fixture';
import { authoredPresetNativeCases, nativeHeader, nativeSuite, nativeWidget } from './lib/ui-preset-native-cases';
import { finishFlowNativeVerification, flowRuntimeOutput, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { writeConfirmationFixture } from './lib/confirmation-pages-fixture';

const root = path.resolve('artifacts/component-responsibilities-2026-12-05');
process.env.VNS_ARTIFACT_ROOT = path.join(root, 'runtime');
const sdk = path.resolve('E:/Tools/renpy-8.5.3-sdk');
const requested = process.argv[2];
assert.ok(!requested || ['builtin', 'presets', 'aihong'].includes(requested));
for (const mode of requested ? [requested] : ['builtin', 'presets', 'aihong']) {
  const output = flowRuntimeOutput('components-' + mode), sourceDirectory = path.join(output, 'source'), game = path.join(output, 'game');
  const previous = process.env.RENPY_PATH_TO_SAVES, report: Record<string, unknown> = { status: 'running', mode, sdk, output };
  let failure: unknown;
  try {
    await fs.mkdir(sourceDirectory, { recursive: true }); await isolateRenpySaves(output);
    let fixture;
    if (mode === 'presets') fixture = authoredPresetNativeCases(output);
    else if (mode === 'builtin') {
      const built = officialBaseFixture((await readOfficialBasePackage(path.resolve('resources'))).source);
      const cancel = built.project.ui.components.find(item => item.page === 'messageBox' && item.action === 'confirmNo')!;
      const line = py('官方基础包的对白组件正在显示这句台词。');
      fixture = { project: built.project, ...nativeSuite([
        ['direct_components_and_builtin_copy', ['pause until screen "main_menu"', 'assert eval tuple(qa_engine.version_tuple[:3]) == (8, 5, 3)',
          `assert eval ${py(built.project.name)} in vns_test_rendered_texts("main_menu")`, 'screenshot "01-direct-title.png"',
          nativeWidget(built.titleButtons.quit), 'pause until screen "confirm"', 'assert eval bool(vn_ui_confirmation_current())',
          'assert eval vn_ui_confirmation_current()["message"] in vns_test_rendered_texts("confirm")', 'screenshot "02-direct-confirm.png"',
          nativeWidget(cancel.id), 'pause until eval renpy.get_screen("confirm") is None', 'assert screen "main_menu"',
          nativeWidget(built.titleButtons.start), `pause until ${line}`, `assert eval any(${line} in value for value in vns_test_rendered_texts("say"))`, 'screenshot "03-direct-dialogue.png"']],
      ], nativeHeader(output)) };
    } else {
      const directory = path.join(root, 'candidate');
      const project = projectSchema.parse((await readPublishedProjectSource(path.join(directory, 'project.vns.json'))).value);
      const opening = project.nodes.find(item => item.id === 'opening'); assert.ok(opening?.kind === 'passage');
      const tooltip = project.ui.components.find(item => item.propertyControls?.text?.stack?.base.kind === 'content' && item.propertyControls.text.stack.base.binding === 'tooltip'); assert.ok(tooltip);
      fixture = { project, ...nativeSuite([
        ['aihong_original_art_and_direct_confirmation', ['pause until screen "main_menu"', 'assert eval tuple(qa_engine.version_tuple[:3]) == (8, 5, 3)', 'screenshot "01-aihong-title.png"',
          nativeWidget('ai_title_quit'), 'pause until screen "confirm"', 'assert eval vn_ui_confirmation_current()["message"] in vns_test_rendered_texts("confirm")',
          'screenshot "02-aihong-confirm.png"', nativeWidget('ai_confirm_no'), 'pause until eval renpy.get_screen("confirm") is None', 'assert screen "main_menu"',
          nativeWidget('ai_title_start'), `pause until ${py(opening.lines[0].text)}`, 'assert screen "say"', 'pause 1.0', 'screenshot "03-aihong-dialogue.png"']],
      ], nativeHeader(output)) };
    }
    if (mode === 'presets') await writeConfirmationFixture(sourceDirectory, fixture.project);
    const saved = await saveProject(path.join(sourceDirectory, 'project.vns.json'), fixture.project, mode === 'aihong' ? path.join(root, 'candidate') : sourceDirectory, undefined, mode === 'presets' ? undefined : null);
    const built = await buildProject({ project: saved.project, projectDir: sourceDirectory, outputDir: game, sdkRoot: sdk,
      ...(mode === 'aihong' ? { spineRuntimeDir: path.resolve('resources/spine') } : {}), development: true, freshGame: true });
    await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
    assert.ok(built.ok, built.log + JSON.stringify(built.diagnostics));
    await fs.writeFile(path.join(output, 'testcases.rpy'), fixture.source);
    await fs.writeFile(path.join(game, 'game/zz_component_responsibilities.rpy'), fixture.source);
    const result = await runRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], { savedir: path.join(output, 'saves'), timeoutMs: 180000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' } });
    await fs.writeFile(path.join(output, 'native.log'), result.log);
    recordFlowNativeResult(report, fixture.source, result, fixture.count);
    report.engine = (await fs.readFile(path.join(game, 'log.txt'), 'utf8')).match(/Ren'Py 8\.5\.3[^\r\n]*/)?.[0]; assert.ok(report.engine);
    report.status = 'passed';
  } catch (error) { failure = error; report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error); }
  finally { const cleanup = await finishFlowNativeVerification(output, game, report, previous); failure ??= cleanup; }
  console.log(JSON.stringify({ output, status: report.status }));
  if (failure) throw failure;
}
