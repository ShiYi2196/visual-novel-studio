import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createAuthoringProject, projectSchema } from '../src/core/model';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';

const sdk = path.resolve('E:/Tools/renpy-8.5.3-sdk'), family = path.resolve('artifacts/unused-ui-pages-2026-12-04/runtime');
await fs.mkdir(family, { recursive: true });
const output = await fs.mkdtemp(path.join(family, 'menus-'));
const game = path.join(output, 'game'), source = path.join(output, 'source'), previous = process.env.RENPY_PATH_TO_SAVES;
const report: Record<string, unknown> = { status: 'running', sdk, output };
let failure: unknown;
try {
  await fs.mkdir(source); await isolateRenpySaves(output);
  const project = createAuthoringProject('精简菜单');
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = [{ id: 'menu_test', text: '菜单可以直接打开存读档。', actions: [] }, { id: 'menu_back', text: '继续当前剧情。', actions: [] }];
  const start = project.ui.components.find(component => component.page === 'main' && component.action === 'start')!;
  const native = `
init -999 python:
    import renpy as qa_engine
    qa_engine.safe_mode_checked = True

testsuite global:
    before testcase:
        $ _test.timeout = 20
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.fullscreen = False
        $ preferences.text_cps = 0
    teardown:
        exit

testcase default_menu_without_pause_page:
    pause until screen "main_menu"
    assert eval not renpy.has_screen("pause_menu")
    click id "vn_component_${start.id}" pos (.5,.5)
    pause until "菜单可以直接打开存读档。"
    keysym "K_ESCAPE"
    pause until screen "save"
    assert eval renpy.get_screen("pause_menu") is None and renpy.get_screen("save") is not None
    screenshot "01-直接存读档.png"
    keysym "K_ESCAPE"
    pause until "菜单可以直接打开存读档。"
    assert eval vn_current_line == "menu_test"
    run ShowMenu("preferences")
    pause until screen "preferences"
    assert eval renpy.get_screen("preferences") is not None
    screenshot "02-正常设置.png"
    keysym "K_ESCAPE"
    pause until "菜单可以直接打开存读档。"
    advance
    pause until "继续当前剧情。"
    assert eval vn_current_line == "menu_back"
`;
  await fs.writeFile(path.join(output, 'testcases.rpy'), native);
  const prepared = await buildProject({ project: projectSchema.parse(project), projectDir: source, outputDir: game, sdkRoot: sdk, development: true, freshGame: true });
  await fs.writeFile(path.join(output, 'build.log'), prepared.log + '\n' + JSON.stringify(prepared.diagnostics, null, 2));
  assert.ok(prepared.ok, prepared.log + '\n' + JSON.stringify(prepared.diagnostics));
  await fs.writeFile(path.join(game, 'game/zz_check_menus.rpy'), native);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], { savedir: path.join(output, 'saves'), timeoutMs: 120000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' } });
  await fs.writeFile(path.join(output, 'native.log'), result.log);
  recordFlowNativeResult(report, native, result, 1); report.status = 'passed';
} catch (error) { failure = error; report.status = 'failed'; report.error = String(error); }
finally { const cleanup = await finishFlowNativeVerification(output, game, report, previous); failure ??= cleanup; }
console.log(JSON.stringify({ output, status: report.status }));
if (failure) throw failure;
