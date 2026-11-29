import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyUiAnimationPresetValue, findUiAnimationPreset, sampleUiAnimationPreset, type UiAnimationPresetProperty } from '../src/core/ui-animation-presets';
import type { Project } from '../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../src/core/project-format';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { authoredPresetNativeCases, blankPresetNativeCases } from './lib/ui-preset-native-cases';
import { authoredInteractionNativeCases } from './lib/ui-interaction-native-cases';
import { createLegacyConfirmationFixture, writeConfirmationFixture } from './lib/confirmation-pages-fixture';
import { legacyConfirmationCases } from './lib/confirmation-native-cases';

const editor = fileURLToPath(new URL('..', import.meta.url));
assert.equal(path.resolve('.').toLowerCase(), path.resolve(editor).toLowerCase());
assert.ok(!process.env.VNS_INSTALLED_EXE, '只允许开发工程验收。');
const family = path.resolve(editor, 'artifacts/page-settings-and-ui-presets-2026-11-29/runtime');
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? 'E:/Tools/renpy-8.5.3-sdk');
const modes = ['blank', 'blank-story', 'presets', 'legacy', 'interactions'] as const;

type Pose = { pageKey: [string, string, number]; preset: string; token: number; elapsed: number; duration: number; relative: Partial<Record<UiAnimationPresetProperty, number>>; base: Partial<Record<UiAnimationPresetProperty, number>>; observed: Partial<Record<UiAnimationPresetProperty, number>> };
async function compareTraces(directory: string, project: Project) {
  const comparisons: Record<string, unknown>[] = [];
  for (const name of ['curve-entry', 'curve-finished', 'curve-exit', 'curve-restored', 'curve-overlay', 'curve-top-host']) {
    const { values }: { values: Pose } = JSON.parse(await fs.readFile(path.join(directory, 'traces', name + '.json'), 'utf8'));
    const preset = findUiAnimationPreset(project.ui, values.preset); assert.ok(preset, name);
    const relative = sampleUiAnimationPreset(preset, values.duration ? preset.duration * values.elapsed / values.duration : preset.duration);
    const observed = Object.fromEntries(preset.tracks.map(({ property }) => [property, applyUiAnimationPresetValue(property, values.base[property]!, relative[property]!)]));
    const differences = preset.tracks.map(({ property }) => Math.max(Math.abs(relative[property]! - values.relative[property]!), Math.abs(observed[property] - values.observed[property]!)));
    const maximum = Math.max(...differences); assert.ok(maximum < 1e-8, `${name}：TS / Ren’Py 轨迹偏差 ${maximum}`);
    comparisons.push({ name, native: values, editor: { relative, observed }, maximum });
  }
  await fs.writeFile(path.join(directory, 'trajectory-comparison.json'), JSON.stringify(comparisons, null, 2));
  return comparisons.length;
}

async function runMode(root: string, mode: typeof modes[number]) {
  const directory = path.join(root, mode), source = path.join(directory, 'source'), game = path.join(directory, 'game');
  const record: Record<string, unknown> = { mode, status: 'running' };
  await fs.mkdir(directory);
  const previousSaves = process.env.RENPY_PATH_TO_SAVES;
  const local = Object.fromEntries(['APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR'].map(key => [key, path.join(source, 'private-' + key.toLowerCase())]));
  const previous = Object.fromEntries(Object.keys(local).map(key => [key, process.env[key]]));
  try {
    await isolateRenpySaves(directory);
    for (const [key, value] of Object.entries(local)) { await fs.mkdir(value, { recursive: true }); process.env[key] = value; }
    const fixture = mode === 'interactions' ? authoredInteractionNativeCases(directory) : mode === 'legacy' ? { project: createLegacyConfirmationFixture(), ...legacyConfirmationCases(directory) }
      : mode === 'presets' ? authoredPresetNativeCases(directory) : blankPresetNativeCases(directory, mode === 'blank-story');
    const minimum = pageAndBindingFormat(fixture.project);
    if (mode === 'presets') fixture.project.schemaVersion = minimum;
    if (mode === 'blank-story') requireProjectFormat(fixture.project, minimum);
    assert.ok(fixture.project.schemaVersion >= minimum, `${mode} 夹具使用了超出声明版本的能力。`);
    record.schemaVersion = fixture.project.schemaVersion;
    const file = await writeConfirmationFixture(source, fixture.project);
    await fs.copyFile(file, path.join(directory, 'fixture.project.json'));
    await fs.writeFile(path.join(directory, 'testcases.rpy'), fixture.source);
    const built = await buildProject({ project: fixture.project, projectDir: source, sdkRoot: sdk, outputDir: game, development: true });
    await fs.writeFile(path.join(directory, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
    assert.ok(built.ok, built.log.slice(-4800) + JSON.stringify(built.diagnostics));
    await fs.writeFile(path.join(game, 'game/zz_ui_preset_acceptance.rpy'), fixture.source);
    const options = { savedir: path.join(directory, 'saves'), timeoutMs: 240_000, env: { RENPY_RENDERER: 'gl2' } };
    const lint = await runRenpy(sdk, game, ['lint'], options);
    await fs.writeFile(path.join(directory, 'lint.log'), lint.log); assert.equal(lint.code, 0, lint.log.slice(-4800));
    const result = await runRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], { ...options, onData: text => process.stdout.write(text) });
    await fs.writeFile(path.join(directory, 'native.log'), result.log); recordFlowNativeResult(record, fixture.source, result, fixture.count);
    const nativeLog = await fs.readFile(path.join(game, 'log.txt'), 'utf8');
    record.engine = nativeLog.match(/Ren'Py 8\.5\.3[^\r\n]*/)?.[0]; assert.ok(record.engine, '验收需要真实 8.5.3 SDK。');
    if (mode === 'presets') record.comparedTraces = await compareTraces(directory, fixture.project);
    if ('compare' in fixture && typeof fixture.compare === 'function') record.comparedInteractionTraces = await fixture.compare();
    record.status = 'passed';
  } catch (error) {
    record.status = 'failed'; record.error = error instanceof Error ? error.stack ?? error.message : String(error);
    process.exitCode = 1; console.error(record.error);
  } finally {
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    const cleanup = await finishFlowNativeVerification(directory, game, record, previousSaves);
    if (cleanup) { process.exitCode = 1; console.error(cleanup); }
    if (record.status === 'passed') {
      const names = new Set((record.screenshots as string[]).map(name => path.basename(name, '.png')));
      const script = await fs.readFile(path.join(directory, 'testcases.rpy'), 'utf8');
      const missing = [...script.matchAll(/^\s*screenshot "([^"\n]+)"/gm)].map(match => match[1].replace(/\.png$/, '')).filter(name => !names.has(name));
      if (missing.length) { record.status = 'failed'; record.missingScreenshots = missing; process.exitCode = 1; await fs.writeFile(path.join(directory, 'report.json'), JSON.stringify(record, null, 2)); }
    }
  }
  return record;
}

export async function runPageSettingsNative(selected: readonly string[]) {
  assert.ok(selected.length <= 1 && selected.every(input => modes.some(mode => mode === input)), `可选模式：${modes.join('、')}；缺省运行全部。`);
  await fs.mkdir(family, { recursive: true });
  assert.equal((await fs.realpath(family)).toLowerCase(), family.toLowerCase());
  const root = path.join(family, `run-${new Date().toISOString().replaceAll(':', '-')}-${randomUUID().slice(0, 8)}`);
  await fs.mkdir(root);
  const reports: Record<string, unknown>[] = [];
  for (const mode of modes.filter(item => !selected.length || selected.includes(item))) reports.push(await runMode(root, mode));
  await fs.writeFile(path.join(root, 'report.json'), JSON.stringify({ status: reports.every(report => report.status === 'passed') ? 'passed' : 'failed', sdk, reports, cases: reports.reduce((total, report) => total + Number(report.passedCases ?? 0), 0), assertions: reports.reduce((total, report) => total + Number(report.passedAssertions ?? 0), 0) }, null, 2));
  console.log(path.join(root, 'report.json'));
}

if (process.argv[1] && path.relative(path.resolve(process.argv[1]), fileURLToPath(import.meta.url)) === '') await runPageSettingsNative(process.argv.slice(2));
