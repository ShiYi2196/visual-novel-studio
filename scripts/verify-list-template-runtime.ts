import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { buildProject, spawnRenpy } from '../src/runtime/service';
import { listTemplateEvidence, listTemplateFixture, type TemplateAcceptanceKind } from './lib/list-template-acceptance-fixture';
import { listTemplateNativeSuite } from './lib/list-template-native-acceptance';
import { plainDirectory, serialized } from './lib/game-template-files';
import { isolateRenpySaves } from './lib/renpy-saves';
import { finishFlowNativeVerification, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';

function runNativeCase(sdk: string, game: string, saves: string, processInfo: Record<string, unknown>) {
  return new Promise<{ code: number; log: string }>((resolve, reject) => {
    let log = '', timedOut = false;
    const child = spawnRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], { savedir: saves, env: { RENPY_RENDERER: 'gl2' },
      onData(text) { log += text; },
    });
    processInfo.pid = child.pid;
    const timeout = setTimeout(() => { timedOut = true; child.kill(); }, 110_000);
    child.once('error', error => { clearTimeout(timeout); processInfo.spawnError = error.message; reject(error); });
    child.once('close', (exitCode, signal) => {
      clearTimeout(timeout);
      Object.assign(processInfo, { exitCode, signal, timedOut, normalExit: !timedOut && !signal && exitCode === 0 });
      resolve({ code: timedOut ? 124 : exitCode ?? 1, log: log + (timedOut ? '\n运行超时。' : '') });
    });
  });
}

const requested = process.argv.slice(2);
const kinds: readonly TemplateAcceptanceKind[] = requested.length ? requested.map(kind => {
  assert.ok(kind === 'aihong' || kind === 'hungry', '未知模板验收模块。'); return kind;
}) : ['aihong', 'hungry'];
const root = path.resolve('.'), evidence = path.join(root, listTemplateEvidence);
await plainDirectory(evidence);
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? 'E:/Tools/renpy-8.5.3-sdk');
const savedir = process.env.RENPY_PATH_TO_SAVES;
const reports: Record<string, unknown>[] = [];
for (const kind of kinds) {
  const output = await fs.mkdtemp(path.join(evidence, `runtime-template-${kind}-`));
  const scratch = path.join(output, 'scratch'), directory = path.join(scratch, 'project'), game = path.join(scratch, 'game');
  const processInfo: Record<string, unknown> = {};
  const report: Record<string, unknown> = { kind, sdk, status: 'failed', process: processInfo };
  let expectedScreenshots: string[] = [];
  const privatePaths = Object.fromEntries(['APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR'].map(name => [name, path.join(scratch, 'private-' + name.toLowerCase())]));
  const previousPaths = Object.fromEntries(Object.keys(privatePaths).map(name => [name, process.env[name]]));
  try {
    const saves = await isolateRenpySaves(scratch);
    const project = await listTemplateFixture(root, directory, kind, `模板真机验证 ${kind}`, process.env.APPDATA!);
    for (const [name, location] of Object.entries(privatePaths)) {
      await fs.mkdir(location);
      process.env[name] = location;
    }
    const built = await buildProject({ project, projectDir: directory, outputDir: game, sdkRoot: sdk, spineRuntimeDir: path.join(root, 'resources/spine'), development: true });
    await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + serialized(built.diagnostics));
    assert.ok(built.ok, built.log);
    const suite = listTemplateNativeSuite(project, kind);
    expectedScreenshots = suite.screenshots;
    const source = flowRuntimeTraceSource(output) + suite.source;
    await fs.writeFile(path.join(game, 'game/testcases.rpy'), source, { flag: 'wx' });
    await fs.writeFile(path.join(output, 'testcases.rpy'), source, { flag: 'wx' });
    const result = await runNativeCase(sdk, game, saves, processInfo);
    await fs.writeFile(path.join(output, 'runtime.log'), result.log);
    recordFlowNativeResult(report, source, result, 1);
    report.engine = (await fs.readFile(path.join(game, 'log.txt'), 'utf8')).match(/Ren'Py 8\.5\.3[^\r\n]*/)?.[0];
    assert.ok(report.engine, '需要真实 Ren’Py 8.5.3 SDK。');
    const trace = JSON.parse(await fs.readFile(path.join(output, 'traces/runtime-process.json'), 'utf8'));
    report.runtimeProcess = trace.values;
    assert.equal(trace.values.pid, processInfo.pid);
    assert.match(trace.values.engine, /8\.5\.3/);
    assert.equal(processInfo.normalExit, true);
    Object.assign(report, { status: 'passed', candidateId: project.id });
  } catch (error) {
    report.error = error instanceof Error ? error.stack ?? error.message : String(error);
  } finally {
    for (const [name, value] of Object.entries(previousPaths)) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
    await finishFlowNativeVerification(output, game, report, savedir, { cleanupTargets: ['scratch'] });
  }
  if (report.status === 'passed') {
    const captured = (report.screenshots as string[]).map(file => path.basename(file));
    const missing = expectedScreenshots.filter(name => !captured.some(file => file.endsWith(name + '.png')));
    if (missing.length) {
      report.status = 'failed';
      report.error = `缺少真机截图：${missing.join('、')}`;
      await fs.writeFile(path.join(output, 'report.json'), serialized(report));
    }
  }
  reports.push({ output, ...report });
}
if (reports.some(report => report.status !== 'passed')) process.exitCode = 1;
