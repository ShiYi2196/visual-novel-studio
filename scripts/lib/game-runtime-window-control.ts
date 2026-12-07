import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { runRenpy } from '../../src/runtime/service';
import { flowRuntimeTraceSource, recordFlowNativeResult } from './flow-runtime-verification';

export type NativeWindowState = { actual: [number, number]; preference: [number, number]; dpi: number };
export const windowProbeHelpers = `init python:
    def qa_window_state():
        return dict(actual=list(renpy.get_physical_size()), preference=list(_preferences.physical_size or ()), dpi=qa_engine.display.interface.dpi_scale)
    def qa_window_marker(name):
        qa_engine.display.log.write('VNS_QA_WINDOW_' + name)
`;

export function measuredResizeRequests(log: string, probe = 'SDK') {
  const start = `VNS_QA_WINDOW_${probe}_BEGIN`, end = `VNS_QA_WINDOW_${probe}_END`;
  const section = log.split(start)[1]?.split(end);
  assert.equal(section?.length, 2, `missing ${probe} window measurement`);
  return Array.from(section![0].matchAll(/^Requested resize to (\d+x\d+), fullscreen=(\d), maximized=(\d)/gm), match => match.slice(1));
}

export async function measureSdkWindow(sdk: string, output: string, source: string) {
  const product = path.join(source, 'sdk-window-control');
  await fs.mkdir(path.join(product, 'game'), { recursive: true });
  const test = `define config.name = "SDK window control"
define config.screen_width = 1280
define config.screen_height = 720
define config.save_directory = "vns_game_window_sdk_control"
init -999 python:
    import renpy as qa_engine
    qa_engine.safe_mode_checked = True
${flowRuntimeTraceSource(output)}
${windowProbeHelpers}
screen main_menu():
    add Solid("#222222")
label main_menu:
    call screen main_menu
    return
label start:
    return
testsuite global:
    teardown:
        exit
testcase sdk_window_control:
    pause until screen "main_menu"
    run Function(renpy.set_physical_size, (960, 540))
    pause .4
    $ qa_before = qa_window_state()
    $ qa_window_marker('SDK_BEGIN')
    run Function(renpy.set_physical_size, (864, 486))
    pause .4
    $ qa_first = qa_window_state()
    pause .7
    $ qa_last = qa_window_state()
    $ qa_window_marker('SDK_END')
    $ qa_trace('sdk-window-control', before=qa_before, first=qa_first, last=qa_last, sdk=qa_engine.version_tuple[:3])
    assert eval tuple(qa_engine.version_tuple[:3]) == (8, 5, 3)
    assert eval qa_first == qa_last and qa_last['actual'] != qa_before['actual'] and min(qa_last['actual']) > 0
`;
  await fs.writeFile(path.join(product, 'game/script.rpy'), test);
  await fs.writeFile(path.join(output, 'sdk-window-control.rpy'), test);
  const result = await runRenpy(sdk, product, ['test', '--report-detailed', '--report-skipped'], { savedir: path.join(source, 'sdk-control-saves'), timeoutMs: 70000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' } });
  await fs.writeFile(path.join(output, 'sdk-window-control-native.log'), result.log);
  const log = await fs.readFile(path.join(product, 'log.txt'), 'utf8');
  await fs.writeFile(path.join(output, 'sdk-window-control-renderer.log'), log);
  const report: Record<string, unknown> = {};
  recordFlowNativeResult(report, test, result, 1);
  const requests = measuredResizeRequests(log);
  assert.equal(requests.length, 1, 'one native request in the clean SDK control');
  const { values } = JSON.parse(await fs.readFile(path.join(output, 'traces/sdk-window-control.json'), 'utf8')) as { values: { last: NativeWindowState } };
  return { report, requests, state: values.last };
}
