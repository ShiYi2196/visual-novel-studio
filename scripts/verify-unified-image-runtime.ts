import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { unifiedImageFixture } from './lib/unified-image-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';
import { isolateRenpySaves } from './lib/renpy-saves';
import { buildProject, runRenpy } from '../src/runtime/service';

const family = path.resolve('artifacts/unified-ui-image-2026-11-28/runtime');
await fs.mkdir(family, { recursive: true });
const output = await fs.mkdtemp(path.join(family, 'run-')), source = path.join(output, 'source'), game = path.join(output, 'game');
const previous = process.env.RENPY_PATH_TO_SAVES;
const report: Record<string, unknown> = { status: 'running' }, data = unifiedImageFixture();
const imageId = JSON.stringify(data.image.id), clickId = JSON.stringify(data.click.id), button = JSON.stringify('vn_component_' + data.click.id);
const tests = `testsuite global:
    before testcase:
        $ _test.timeout = 15.0
        $ _test.screenshot_directory = "tests/screenshots"
        pause until screen "main_menu"
        move pos (8, 8)
    teardown:
        exit

testcase color_states_border_and_rounding:
    assert eval vn_ui_get(${imageId}, "background") == "#28644f"
    assert eval vn_ui_get(${imageId}, "imageStatus") == "empty"
    screenshot "01-idle"
    move id ${button} pos (.25, .5)
    pause .15
    screenshot "02-hover"
    run Function(renpy.test.testmouse.press_mouse, 1, _update_screens=False)
    pause .15
    screenshot "03-pressed"
    move pos (8, 8)
    run Function(renpy.test.testmouse.release_mouse, 1, _update_screens=False)
    pause .15
    $ vn_ui_set(${clickId}, "enabled", False)
    pause .15
    screenshot "04-disabled"
    $ vn_ui_set(${clickId}, "enabled", True)
    assert eval vn_ui_get(${imageId}, "borderWidth") == 4 and vn_ui_get(${imageId}, "radius") == 24

testcase assign_clear_and_change_color_on_same_component:
    $ vn_ui_set(${imageId}, "image", "unified_picture")
    pause until eval vn_ui_get(${imageId}, "imageStatus") == "loaded"
    assert eval vn_ui_get(${imageId}, "imageSource") == "unified_picture"
    screenshot "05-picture"
    $ vn_ui_set(${imageId}, "image", "")
    pause until eval vn_ui_get(${imageId}, "imageStatus") == "empty"
    assert eval vn_ui_get(${imageId}, "background") == "#28644f"
    screenshot "06-cleared"
    $ vn_ui_set(${imageId}, "background", "#5e3a78")
    pause .15
    assert eval vn_ui_get(${imageId}, "background") == "#5e3a78"
    screenshot "07-assigned-color"
`;
await fs.mkdir(path.join(source, 'assets'), { recursive: true });
await fs.writeFile(path.join(source, 'assets/unified.png'), data.picture);
await fs.writeFile(path.join(source, 'project.vns.json'), JSON.stringify(data.project, null, 2));
await fs.writeFile(path.join(output, 'testcases.rpy'), tests);
try {
  await isolateRenpySaves(output);
  const sdk = process.env.VNS_RENPY_SDK ?? 'E:/Tools/renpy-8.5.3-sdk';
  const built = await buildProject({ project: data.project, projectDir: source, sdkRoot: sdk, outputDir: game, development: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics));
  assert.ok(built.ok, built.log + JSON.stringify(built.diagnostics));
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: path.join(output, 'saves'), timeoutMs: 120000, env: { RENPY_RENDERER: 'gl2' }, onData: text => process.stdout.write(text) });
  await fs.writeFile(path.join(output, 'runtime.log'), result.log);
  report.exitCode = result.code;
  assert.equal(result.code, 0);
  assert.match(result.log, /Test cases\s*:\s*2\s*\|\s*2 passed/);
  report.cases = 2; report.assertions = Number(result.log.match(/Assertions\s*:\s*(\d+)/)?.[1]);
  const screenshots = path.join(output, 'screenshots');
  await fs.mkdir(screenshots);
  for (const directory of [path.join(game, 'tests/screenshots'), path.join(game, 'game/tests/screenshots')]) {
    for (const name of await fs.readdir(directory).catch(() => [])) await fs.copyFile(path.join(directory, name), path.join(screenshots, name));
  }
  const files = await fs.readdir(screenshots), pixels: unknown[] = [];
  for (const [name, expected] of [['01-idle', [40, 100, 79]], ['02-hover', [58, 129, 112]], ['03-pressed', [160, 76, 64]], ['04-disabled', [85, 85, 85]], ['06-cleared', [40, 100, 79]], ['07-assigned-color', [94, 58, 120]]] as const) {
    const file = files.find(file => file.endsWith(name + '.png')); assert.ok(file, name);
    const png = PNG.sync.read(await fs.readFile(path.join(screenshots, file)));
    const sample = (horizontal: number, vertical: number) => {
      const offset = (Math.floor(vertical * png.height / 720) * png.width + Math.floor(horizontal * png.width / 1280)) * 4;
      return [...png.data.subarray(offset, offset + 3)];
    };
    const color = sample(450, 250), border = sample(322, 250), rounded = sample(321, 181);
    pixels.push({ name, color, border, rounded });
    assert.ok(color.every((channel, index) => Math.abs(channel - expected[index]) <= 5), `${name}: ${color}`);
    assert.ok(border.every((channel, index) => Math.abs(channel - [248, 231, 176][index]) <= 5), `${name} border: ${border}`);
    assert.ok(rounded.every((channel, index) => Math.abs(channel - [16, 24, 32][index]) <= 5), `${name} radius: ${rounded}`);
  }
  report.pixels = pixels; report.status = 'passed';
} catch (error) { report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error); process.exitCode = 1; }
finally {
  try {
    for (const directory of [path.join(game, 'tests/screenshots'), path.join(game, 'game/tests/screenshots')]) {
      if ((await fs.stat(directory).catch(() => undefined))?.isDirectory()) await fs.cp(directory, path.join(output, 'screenshots'), { recursive: true });
    }
    report.cleanup = await cleanVerificationDirectories(output, ['source', 'game', 'saves', 'renpy-saves']);
  } catch (error) { report.status = 'failed'; report.cleanupError = String(error); process.exitCode = 1; }
  if (previous === undefined) delete process.env.RENPY_PATH_TO_SAVES; else process.env.RENPY_PATH_TO_SAVES = previous;
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(output);
}
