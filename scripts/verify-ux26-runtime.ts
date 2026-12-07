import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { projectSchema } from '../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../src/core/project-format';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { ux26ClickCases } from './lib/ux26-native-clicks';
import { ux26ObjectCases } from './lib/ux26-native-objects';
import { ux26KeyframeCases } from './lib/ux26-native-keyframes';
import { ux26LayoutCases } from './lib/ux26-native-layout';
import type { Ux26NativeSuite } from './lib/ux26-native-shared';

const editor = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const family = path.join(editor, 'artifacts/creator-workflow-2026-11-30/runtime');
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? 'E:/Tools/renpy-8.5.3-sdk');
const suites = { objects: ux26ObjectCases, transforms: (directory: string) => ux26LayoutCases(directory, false), keyframes: ux26KeyframeCases, clicks: ux26ClickCases, legacy: (directory: string) => ux26LayoutCases(directory, true) };
type Mode = keyof typeof suites;

async function runMode(root: string, mode: Mode) {
  const directory = path.join(root, mode), source = path.join(directory, 'source'), game = path.join(directory, 'game');
  const previous = new Map<string, string | undefined>(), previousSaves = process.env.RENPY_PATH_TO_SAVES;
  const record: Record<string, unknown> = { mode, status: 'running' };
  let fixture: Ux26NativeSuite | undefined, phase = '准备夹具';
  await fs.mkdir(directory);
  try {
    await isolateRenpySaves(directory);
    for (const key of ['APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR', 'VNS_TEST_TEMP_ROOT', 'XDG_CACHE_HOME']) {
      const local = path.join(source, 'private-' + key.toLowerCase());
      await fs.mkdir(local, { recursive: true }); previous.set(key, process.env[key]); process.env[key] = local;
    }
    fixture = suites[mode](directory);
    const minimum = pageAndBindingFormat(fixture.project);
    assert.equal(minimum, fixture.minimumFormat, `${mode} 格式门控不符`);
    requireProjectFormat(fixture.project, minimum);
    const project = projectSchema.parse(fixture.project);
    record.schemaVersion = project.schemaVersion;
    const data = JSON.stringify(project, null, 2);
    await fs.writeFile(path.join(source, 'project.vns.json'), data);
    await fs.writeFile(path.join(directory, 'fixture.project.json'), data);
    for (const [filename, bytes] of Object.entries(fixture.assets ?? {})) {
      assert.equal(path.basename(filename), filename); await fs.writeFile(path.join(source, filename), bytes); await fs.writeFile(path.join(directory, filename), bytes);
    }
    await fs.writeFile(path.join(directory, 'testcases.rpy'), fixture.source);
    phase = '构建隔离游戏';
    const built = await buildProject({ project, projectDir: source, sdkRoot: sdk, outputDir: game, development: true });
    await fs.writeFile(path.join(directory, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
    assert.ok(built.ok, built.log.slice(-4000) + JSON.stringify(built.diagnostics));
    if (fixture.bindStory) {
      fixture.source = fixture.bindStory(fixture.source, await fs.readFile(path.join(game, 'game/story.rpy'), 'utf8'));
      await fs.writeFile(path.join(directory, 'testcases.rpy'), fixture.source);
    }
    await fs.writeFile(path.join(game, 'game/zz_ux26_acceptance.rpy'), fixture.source);
    const options = { savedir: path.join(directory, 'saves'), timeoutMs: 180000, env: { RENPY_RENDERER: 'gl2' } };
    phase = 'Ren’Py lint';
    const lint = await runRenpy(sdk, game, ['lint'], options);
    await fs.writeFile(path.join(directory, 'lint.log'), lint.log); record.lintExitCode = lint.code;
    assert.equal(lint.code, 0, lint.log.slice(-5000));
    phase = 'Ren’Py 实机';
    const native = await runRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], { ...options, onData: text => process.stdout.write(text) });
    await fs.writeFile(path.join(directory, 'native.log'), native.log);
    record.engine = (await fs.readFile(path.join(game, 'log.txt'), 'utf8')).match(/Ren'Py 8\.5\.3[^\r\n]*/)?.[0];
    recordFlowNativeResult(record, fixture.source, native, fixture.count);
    assert.ok(record.engine, '必须使用 Ren’Py 8.5.3');
    record.status = 'passed';
  } catch (error) {
    record.status = 'failed'; record.phase = phase; record.error = String(error instanceof Error ? error.stack : error); console.error(record.error);
  } finally {
    for (const [key, value] of previous) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await finishFlowNativeVerification(directory, game, record, previousSaves);
  }
  try {
    if (record.status === 'passed' && fixture) {
      phase = '核对轨迹和截图';
      const expectedShots = [...fixture.source.matchAll(/^\s*screenshot "([^"\n]+)"/gm)].map(match => match[1] + '.png').sort();
      assert.deepEqual((record.screenshots as string[]).map(name => path.basename(name)).sort(), expectedShots);
      const comparisons = await fixture.compare(directory);
      assert.ok(comparisons.length > 0); record.comparisons = comparisons.length;
      await fs.writeFile(path.join(directory, 'comparisons.json'), JSON.stringify(comparisons, null, 2));
    }
    phase = '核对本轮清理';
    const removed = (record.cleanup as { removed: string[]; absent: string[] }).removed;
    const absent = (record.cleanup as { absent: string[] }).absent;
    for (const child of ['source', 'game', 'saves', 'renpy-saves']) {
      const target = path.join(directory, child);
      assert.ok([...removed, ...absent].includes(target));
      await assert.rejects(fs.lstat(target), { code: 'ENOENT' });
    }
    record.cleanupVerified = true;
  } catch (error) {
    record.status = 'failed'; record.finalCheck = { phase, error: String(error instanceof Error ? error.stack : error) }; console.error(record.finalCheck);
  }
  await fs.writeFile(path.join(directory, 'report.json'), JSON.stringify(record, null, 2));
  return record;
}

export async function verifyUx26Native(selection = process.argv.slice(2)) {
  assert.equal(path.relative(editor, path.resolve('.')), ''); assert.ok(!process.env.VNS_INSTALLED_EXE);
  assert.ok(selection.length <= 1 && selection.every(mode => Object.hasOwn(suites, mode)), `默认串行执行全部，可指定 ${Object.keys(suites).join(' / ')}。`);
  await fs.mkdir(family, { recursive: true }); assert.equal(path.relative(family, await fs.realpath(family)), '');
  const root = path.join(family, `run-${new Date().toISOString().replaceAll(':', '-')}-${randomUUID().slice(0, 8)}`);
  await fs.mkdir(root); console.log(root);
  const reports: Record<string, unknown>[] = [];
  for (const mode of Object.keys(suites) as Mode[]) if (!selection.length || selection.includes(mode)) reports.push(await runMode(root, mode));
  const sum = (key: string) => reports.reduce((total, record) => total + Number(record[key] ?? 0), 0);
  const passed = reports.every(report => report.status === 'passed');
  await fs.writeFile(path.join(root, 'report.json'), JSON.stringify({ status: passed ? 'passed' : 'failed', sdk, reports, passedCases: sum('passedCases'), passedAssertions: sum('passedAssertions'), comparisons: sum('comparisons') }, null, 2));
  console.log(path.join(root, 'report.json')); if (!passed) process.exitCode = 1;
}

if (process.argv[1] && !path.relative(fileURLToPath(import.meta.url), path.resolve(process.argv[1]))) await verifyUx26Native();
