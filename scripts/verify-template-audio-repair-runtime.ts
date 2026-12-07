import assert from 'node:assert/strict';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { parseProject } from '../src/desktop/project-store';
import { readPublishedProjectSource } from '../src/desktop/published-project-source';
import { resolveUiControllerProject } from '../src/core/ui-controller-project';
import { buildProject, runRenpy } from '../src/runtime/service';
import { pythonLiteral as py } from '../src/runtime/literals';
import { finishFlowNativeVerification, flowRuntimeOutput, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { nativeHeader, nativeSuite, nativeWidget } from './lib/ui-preset-native-cases';
import { isolateRenpySaves } from './lib/renpy-saves';

const root = path.resolve('artifacts/template-audio-repair-2026-12-07');
const prepared = JSON.parse(await fs.readFile(path.join(root, 'prepared.json'), 'utf8'));
process.env.VNS_ARTIFACT_ROOT = path.join(root, 'runtime');
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? 'E:/Tools/renpy-8.5.3-sdk');
const reports: string[] = [];
for (const item of prepared.results) {
  const output = flowRuntimeOutput(item.id.startsWith('aihong') ? 'aihong' : 'hungry-lamb'), game = path.join(output, 'game');
  const previousSaves = process.env.RENPY_PATH_TO_SAVES;
  const report: Record<string, unknown> = { status: 'running', template: item.id, sdk };
  let failure: unknown;
  try {
    await fs.mkdir(output, { recursive: true }); await isolateRenpySaves(output);
    const project = parseProject((await readPublishedProjectSource(path.join(item.candidate, 'project.vns.json'))).value).project;
    const asset = project.assets.find(asset => asset.id === item.music.assetId)!;
    const start = resolveUiControllerProject(project).project.ui.components.find(component => component.page === 'main' && component.kind === 'button' && component.action === 'start');
    assert.ok(start, '标题必须保留真实开始按钮。');
    const extra = `
    def qa_title_audio():
        return vn_audio_state(vn_audio_context('music')) or {}
`;
    const suite = nativeSuite([
      ['template_title_music_and_settings', [
        'pause until screen "main_menu"', 'pause until eval qa_title_audio().get("started")',
        `assert eval qa_title_audio()['path'] == ${py(asset.path)}`,
        'assert eval renpy.music.get_playing(channel="music") is not None',
        '$ qa_serial = vn_audio_context("music").last_changed',
        'screenshot "01-title-music"', 'run ShowMenu("preferences")', 'pause until screen "preferences"',
        'screenshot "02-settings"', 'run Return()', 'pause until screen "main_menu"',
        'assert eval vn_audio_context("music").last_changed == qa_serial',
        'assert eval not vn_audio_context("music").pause',
      ]],
      ['template_story_and_save_load', [
        'pause until screen "main_menu"', nativeWidget(start.id), 'pause until screen "say"',
        'assert eval not main_menu', 'screenshot "03-first-dialogue"',
        'run FileSave("template-repair", confirm=False, slot=True)', 'pause until eval renpy.can_load("template-repair")',
        'run MainMenu(confirm=False)', 'pause until screen "main_menu"',
        'run FileLoad("template-repair", confirm=False, slot=True)', 'pause until screen "say"',
        'assert eval not main_menu and renpy.can_load("template-repair")', 'screenshot "04-restored-dialogue"',
      ]],
    ], nativeHeader(output, extra));
    await fs.writeFile(path.join(output, 'tests.rpy'), suite.source);
    const built = await buildProject({ project, projectDir: item.candidate, outputDir: game, sdkRoot: sdk, spineRuntimeDir: path.resolve('resources/spine'), development: true, freshGame: true });
    await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics));
    assert.ok(built.ok, built.log); assert.deepEqual(built.diagnostics.filter(issue => issue.severity === 'error'), []);
    await fs.writeFile(path.join(game, 'game/zz_template_repair.rpy'), suite.source);
    const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: path.join(output, 'saves'), timeoutMs: 120000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' }, onData: text => process.stdout.write(text) });
    await fs.writeFile(path.join(output, 'runtime.log'), result.log);
    recordFlowNativeResult(report, suite.source, result, suite.count); report.status = 'passed';
  } catch (error) { failure = error; report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error); }
  finally { const cleanup = await finishFlowNativeVerification(output, game, report, previousSaves); failure ??= cleanup; reports.push(path.relative(root, path.join(output, 'report.json')).replaceAll('\\', '/')); }
  if (failure) throw failure;
}
await fs.writeFile(path.join(root, 'runtime-report.json'), JSON.stringify({ status: 'passed', reports }, null, 2), { flag: 'wx' });
