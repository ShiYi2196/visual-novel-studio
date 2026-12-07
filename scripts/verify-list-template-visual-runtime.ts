import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { projectSchema } from '../src/core/model';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { inspectListTemplateChoicePopup, listTemplateChoiceNativeCase, prepareListTemplateChoiceAssets } from './lib/list-template-choice-acceptance';
import { inspectListTemplateImageNativeScreenshot, listTemplateImageNativeCase, prepareListTemplateImageAssets } from './lib/list-template-image-acceptance';
import { isolateRenpySaves } from './lib/renpy-saves';

const editor = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
assert.equal(path.resolve('.').toLowerCase(), editor.toLowerCase());
assert.ok(!process.env.VNS_INSTALLED_EXE, '只允许使用源码工程。');
const family = path.join(editor, 'artifacts/list-components-and-templates-2026-12-02/runtime-visual');
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? 'E:/Tools/renpy-8.5.3-sdk');
const modes = ['image', 'choice'] as const;
const filters = process.argv.slice(2);
assert.ok(filters.every(input => modes.some(mode => mode === input)), `可选用例 ${modes.join('、')}`);
await fs.mkdir(family, { recursive: true });
assert.equal((await fs.realpath(family)).toLowerCase(), family.toLowerCase());
const output = await fs.mkdtemp(path.join(family, 'run-'));

async function runVisualCase(mode: typeof modes[number]) {
  const directory = path.join(output, mode);
  const source = path.join(directory, 'source'), game = path.join(directory, 'game'), saves = path.join(directory, 'saves');
  const report: Record<string, unknown> = { mode, status: 'running' };
  await fs.mkdir(directory);
  const previousSaves = process.env.RENPY_PATH_TO_SAVES;
  const isolated = Object.fromEntries(['APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR'].map(name => [name, path.join(source, 'private-' + name.toLowerCase())]));
  const previous = Object.fromEntries(Object.keys(isolated).map(name => [name, process.env[name]]));
  try {
    await isolateRenpySaves(directory);
    for (const [name, location] of Object.entries(isolated)) { await fs.mkdir(location, { recursive: true }); process.env[name] = location; }
    const fixture = mode === 'image' ? listTemplateImageNativeCase('图像模式真机') : listTemplateChoiceNativeCase('分辨率下拉真机');
    const project = projectSchema.parse(fixture.project);
    await (mode === 'image' ? prepareListTemplateImageAssets : prepareListTemplateChoiceAssets)(source);
    const projectJson = JSON.stringify(project, null, 2);
    await fs.writeFile(path.join(source, 'project.vns.json'), projectJson);
    await fs.writeFile(path.join(directory, 'fixture.project.json'), projectJson);
    const trace = mode === 'image' ? '    $ qa_trace("image-modes", legacy=vn_ui_get("image_mode_legacy", "imageStatus"), picture=vn_ui_get("image_mode_picture", "imageStatus"), color=vn_ui_get("image_mode_color", "imageStatus"))\n' : '';
    const testSource = `${flowRuntimeTraceSource(directory)}
testsuite global:
    before testcase:
        $ _test.timeout = 20.0
        $ _test.screenshot_directory = "tests/screenshots"
    teardown:
        exit

${fixture.testcase.source}${trace}`;
    await fs.writeFile(path.join(directory, 'testcases.rpy'), testSource);
    const build = await buildProject({ project, projectDir: source, sdkRoot: sdk, outputDir: game, development: true });
    await fs.writeFile(path.join(directory, 'build.log'), build.log + '\n' + JSON.stringify(build.diagnostics, null, 2));
    assert.ok(build.ok, build.log.slice(-6000) + JSON.stringify(build.diagnostics));
    await fs.writeFile(path.join(game, 'game/zz_list_visual_acceptance.rpy'), testSource);
    const options = { savedir: saves, timeoutMs: 140_000, env: { RENPY_RENDERER: 'gl2' } };
    const lint = await runRenpy(sdk, game, ['lint'], options);
    await fs.writeFile(path.join(directory, 'lint.log'), lint.log);
    assert.equal(lint.code, 0, lint.log.slice(-6000));
    const result = await runRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], { ...options, onData: text => process.stdout.write(text) });
    await fs.writeFile(path.join(directory, 'native.log'), result.log);
    recordFlowNativeResult(report, testSource, result, 1);
    report.engine = (await fs.readFile(path.join(game, 'log.txt'), 'utf8')).match(/Ren'Py 8\.5\.3[^\r\n]*/)?.[0];
    assert.ok(report.engine, '需要真实 Ren’Py 8.5.3 SDK。');
    report.status = 'passed';
  } catch (error) {
    report.status = 'failed'; report.error = error instanceof Error ? error.stack ?? error.message : String(error);
  } finally {
    for (const [name, value] of Object.entries(previous)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await finishFlowNativeVerification(directory, game, report, previousSaves);
  }
  if (report.status === 'passed') try {
    const screenshots = report.screenshots as string[];
    const file = (name: string) => {
      const match = screenshots.find(item => path.basename(item).endsWith(name + '.png'));
      assert.ok(match, `缺少 ${name} 截图。`);
      return path.join(directory, 'screenshots', match);
    };
    const traces = report.traces as string[];
    if (mode === 'image') {
      assert.ok(traces.includes('image-modes.json'));
      report.pixels = inspectListTemplateImageNativeScreenshot(await fs.readFile(file('image-display-modes')));
    } else {
      assert.ok(traces.includes('choice-popup.json') && traces.includes('choice-selected.json'));
      file('choice-native-window-selected'); file('choice-native-fullscreen-selected');
      report.pixels = inspectListTemplateChoicePopup(await fs.readFile(file('choice-native-popup')));
    }
  } catch (error) { report.status = 'failed'; report.error = error instanceof Error ? error.stack ?? error.message : String(error); }
  await fs.writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2));
  if (report.status === 'failed') { process.exitCode = 1; console.error(report.error ?? report.cleanupError ?? report.evidenceError); }
  return report;
}

const reports: Record<string, unknown>[] = [];
for (const mode of modes.filter(item => !filters.length || filters.includes(item))) reports.push(await runVisualCase(mode));
const summary = { status: reports.every(report => report.status === 'passed') ? 'passed' : 'failed', sdk, reports,
  cases: reports.reduce((count, report) => count + Number(report.passedCases ?? 0), 0), assertions: reports.reduce((count, report) => count + Number(report.passedAssertions ?? 0), 0) };
await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(summary, null, 2));
console.log(path.join(output, 'report.json'));
