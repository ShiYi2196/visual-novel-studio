import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { projectSchema } from '../src/core/model';
import { buildProject, runRenpy } from '../src/runtime/service';
import { componentRegionsFixture } from './lib/component-regions-fixture';
import { uiImageFixturePng } from './lib/ui-image-fixture';
import { finishFlowNativeVerification, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';

const sdk = 'E:/Tools/renpy-8.5.3-sdk';
const family = path.resolve('artifacts/component-regions-2026-12-02/runtime');
await fs.mkdir(family, { recursive: true });
for (const custom of [false, true]) {
  const output = await fs.mkdtemp(path.join(family, custom ? 'custom-' : 'owner-'));
  const source = path.join(output, 'source'), game = path.join(output, 'game'), previous = process.env.RENPY_PATH_TO_SAVES;
  const report: Record<string, unknown> = { status: 'running', sdk, output, mode: custom ? '自定义点击区域与裁剪乘色' : '旧版跟随对象' };
  let failure: unknown;
  try {
    await fs.mkdir(path.join(source, 'assets'), { recursive: true }); await isolateRenpySaves(output);
    const { project, owner, image, click } = componentRegionsFixture('组件区域真机', custom);
    await fs.writeFile(path.join(source, 'assets/region.png'), uiImageFixturePng());
    await fs.writeFile(path.join(source, 'assets/hover.png'), uiImageFixturePng(true));
    await fs.writeFile(path.join(output, 'project.json'), JSON.stringify(project, null, 2));
    const native = `
init -999 python:
    import renpy as qa_engine
    qa_engine.safe_mode_checked = True

testsuite global:
    before testcase:
        $ _test.timeout = 16
        $ _test.screenshot_directory = "tests/screenshots"
    teardown:
        exit

testcase component_regions:
    pause until screen "main_menu"
    move pos (10, 10)
    pause 0.3
    assert eval vn_ui_layout_size("${owner.id}", "width", vn_ui_layout_resolve()) == 640
    assert eval vn_ui_layout_size("${image.id}", "width", vn_ui_layout_resolve()) == 640
    assert eval vn_ui_layout_size("${click.id}", "width", vn_ui_layout_resolve()) == ${custom ? 320 : 640}
    screenshot "01-${custom ? '独立区域与裁剪' : '旧版跟随对象'}.png"
    ${custom ? `click pos (180, 300)
    pause 0.2
    assert eval renpy.get_screen("preferences") is None
    move pos (440, 300)
    pause 0.3
    screenshot "02-独立区域悬停.png"
    click pos (440, 300)` : 'click pos (180, 300)'}
    pause until screen "preferences"
    assert eval renpy.get_screen("preferences") is not None
    screenshot "02-区域内点击打开设置.png"
`;
    await fs.writeFile(path.join(output, 'testcases.rpy'), native);
    const prepared = await buildProject({ project: projectSchema.parse(project), projectDir: source, outputDir: game, sdkRoot: sdk, development: true, freshGame: true });
    await fs.writeFile(path.join(output, 'build.log'), prepared.log + '\n' + JSON.stringify(prepared.diagnostics, null, 2));
    assert.ok(prepared.ok, prepared.log + '\n' + JSON.stringify(prepared.diagnostics));
    await fs.writeFile(path.join(game, 'game/zz_check_regions.rpy'), native);
    const result = await runRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], { savedir: path.join(output, 'saves'), timeoutMs: 120000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' } });
    await fs.writeFile(path.join(output, 'native.log'), result.log); recordFlowNativeResult(report, native, result, 1); report.status = 'passed';
  } catch (error) { failure = error; report.status = 'failed'; report.error = String(error); }
  finally { const cleanup = await finishFlowNativeVerification(output, game, report, previous); failure ??= cleanup; }
  if (failure) throw failure;
}
