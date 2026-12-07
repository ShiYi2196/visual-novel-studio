import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { z } from 'zod';
import { projectSchema } from '../src/core/model';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { plainDirectory, projectFiles, readPlain, samePath, serialized, sha256 } from './lib/game-template-files';
import { isolateRenpySaves } from './lib/renpy-saves';
import { motionNativeCases, motionPage, motionParts, motionSubjects } from './lib/ui-motion-designer-native-cases';
import { compareMotionEvidence } from './lib/ui-motion-designer-native-evidence';

const editor = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const family = path.join(editor, 'artifacts/ui-motion-designer-2026-11-30');
const sdk = path.resolve('E:/Tools/renpy-8.5.3-sdk');
const suite = 'motion-designer';
const directory = 'assets/motion-designer-fixture';
const handoffSchema = z.object({ id: z.literal(suite), status: z.literal('passed'), evidence: z.object({
  nativeHandoff: z.object({ project: z.literal('saved-project.json'), pageId: z.literal(motionPage), clipId: z.string(), assets: z.array(z.object({
    id: z.string(), file: z.string(), projectPath: z.string(), bytes: z.number().int().positive(), sha256: z.string().regex(/^[a-f0-9]{64}$/),
  })).length(2) }), reusablePreset: z.object({ id: z.string(), twoRealSubjects: z.array(z.string()), savedScaleX: z.literal(1.22), relativePose: z.array(z.number()).length(2) }),
}) });

assert.ok(samePath(editor, await fs.realpath('.')) && !process.env.VNS_INSTALLED_EXE, '请在开发工程 editor 内运行。');
const [argument, ...rest] = process.argv.slice(2);
assert.ok(argument && !rest.length, '请指定本轮桌面 run-XXXXXX 或该 run 中完整的 motion-designer/saved-project.json 路径。');
const desktop = path.join(family, 'editor');
const relative = /^run-[a-zA-Z0-9]{6}$/u.test(argument) ? `${argument}/${suite}/saved-project.json` : path.relative(desktop, path.resolve(argument)).replaceAll('\\', '/');
const selection = /^(run-[a-zA-Z0-9]{6})\/motion-designer\/saved-project\.json$/u.exec(relative);
assert.ok(selection, '只允许本轮桌面验收明确指定的快照，不自动扫描或挑选历史快照。');
const desktopRun = path.join(desktop, selection[1]), moduleDir = path.join(desktopRun, suite);
const snapshotPath = path.join(moduleDir, 'saved-project.json');
const top = JSON.parse((await readPlain(desktopRun, 'report.json')).toString('utf8'));
assert.equal(top.status, 'passed'); assert.ok(top.reports.some((item: { id: string; status: string }) => item.id === suite && item.status === 'passed'));
const reportBytes = await readPlain(moduleDir, 'report.json');
const { evidence: { nativeHandoff, reusablePreset } } = handoffSchema.parse(JSON.parse(reportBytes.toString('utf8')));
assert.deepEqual(reusablePreset.twoRealSubjects, [...motionSubjects]);
const snapshot = await readPlain(moduleDir, nativeHandoff.project, 32 * 1024 * 1024);
const raw = JSON.parse(snapshot.toString('utf8')), project = projectSchema.parse(raw);
assert.deepEqual([project.width, project.height], [1280, 720]);
assert.equal(project.name, '界面动画设计器 motion-designer');
assert.ok(!project.runtimeExtensions?.length && !project.assets.some(asset => asset.kind !== 'image'));
const paths = motionSubjects.map(subject => `${directory}/${subject}_skin.png`);
assert.deepEqual(projectFiles(project).sort(), [...paths].sort());
assert.equal(project.assets.length, 2);
const page = project.ui.customPages.find(entry => entry.id === motionPage);
const clip = project.ui.animations?.find(entry => entry.pageId === motionPage && entry.id === nativeHandoff.clipId);
const preset = project.ui.animationPresets?.find(entry => entry.id === reusablePreset.id);
assert.ok(page && clip && preset);
assert.deepEqual(page.components.map(component => component.id).sort(), [...motionParts].sort());
assert.equal(clip.name, '灯塔信号入场'); assert.equal(clip.duration, 2);
assert.equal(preset.name, '灯塔信号弹出'); assert.deepEqual(Object.keys(preset).sort(), ['duration', 'id', 'name', 'tracks']);
assert.equal(preset.tracks.find(track => track.property === 'scaleX')?.keys.find(key => key.time === .17)?.value, reusablePreset.savedScaleX);
assert.deepEqual((['x', 'y'] as const).map(axis => preset.tracks.find(track => track.property === axis)?.keys.find(key => key.time === .17)?.value), reusablePreset.relativePose);
assert.ok(reusablePreset.relativePose.every(value => Math.abs(value) > .03));
assert.deepEqual(project.ui.customPages, raw.ui.customPages); assert.deepEqual(project.ui.animations, raw.ui.animations); assert.deepEqual(project.ui.animationPresets, raw.ui.animationPresets);
const artwork = await Promise.all(motionSubjects.map(async (subject, index) => {
  const asset = project.assets.find(asset => asset.id === `${subject}_skin`);
  const entry = nativeHandoff.assets.find(entry => entry.id === asset?.id);
  assert.ok(asset && entry); assert.equal(asset.path, paths[index]); assert.equal(entry.projectPath, asset.path); assert.equal(entry.file, `saved-artwork/${asset.path}`);
  const bytes = await readPlain(moduleDir, entry.file, 512 * 1024);
  assert.equal(bytes.length, entry.bytes); assert.equal(sha256(bytes), entry.sha256);
  const image = PNG.sync.read(bytes);
  assert.deepEqual([image.width, image.height], [320, 144]);
  return { subject, entry, bytes, image };
}));

const runtime = path.join(family, 'runtime');
await plainDirectory(family);
await fs.mkdir(runtime).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
await plainDirectory(runtime);
const output = await fs.mkdtemp(path.join(runtime, 'run-')), source = path.join(output, 'source'), game = path.join(output, 'game');
await plainDirectory(output);
const sourceHash = sha256(snapshot), projectHash = sha256(serialized(project));
const provenance = { desktopRun: selection[1], snapshot: snapshotPath, bytes: snapshot.length, sha256: sourceHash, desktopReportSha256: sha256(reportBytes),
  page: page.id, clip: clip.id, clipSha256: sha256(serialized(clip)), preset: preset.id, presetSha256: sha256(serialized(preset)), componentsSha256: sha256(serialized(page.components)), assets: artwork.map(item => item.entry),
  instrumentation: 'No project edits or injected buttons. A separate test-only .rpy opens the saved page and calls the production playback functions. The natural sample uses the engine clock. Exact samples adjust only elapsed playback time before a real engine tick. Screenshots hold the sampled clip with stop(finish=False) or pause the already sampled preset record after tracing.',
};
const report: Record<string, unknown> = { status: 'running', sdk, source: provenance, output };
const local = Object.fromEntries(['APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR', 'TEMPDIR'].map(key => [key, path.join(source, 'private-' + key.toLowerCase())]));
const previous = new Map(Object.keys(local).map(key => [key, process.env[key]])), previousSaves = process.env.RENPY_PATH_TO_SAVES;
let failure: unknown;
try {
  await fs.writeFile(path.join(output, 'source-manifest.json'), serialized(provenance), { flag: 'wx' });
  await isolateRenpySaves(output);
  for (const [key, value] of Object.entries(local)) { await fs.mkdir(value, { recursive: true }); process.env[key] = value; }
  await fs.mkdir(path.join(source, directory), { recursive: true });
  await fs.writeFile(path.join(source, 'project.vns.json'), snapshot, { flag: 'wx' });
  for (const { entry, bytes } of artwork) await fs.writeFile(path.join(source, entry.projectPath), bytes, { flag: 'wx' });
  const tests = motionNativeCases(output, clip.id, preset.id);
  await fs.writeFile(path.join(output, 'testcases.rpy'), tests.source, { flag: 'wx' });
  const built = await buildProject({ project, projectDir: source, sdkRoot: sdk, outputDir: game, development: true, freshGame: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + serialized(built.diagnostics));
  assert.ok(built.ok, built.log.slice(-4800) + serialized(built.diagnostics));
  for (const { entry } of artwork) assert.equal(sha256(await readPlain(path.join(game, 'game'), entry.projectPath)), entry.sha256);
  await fs.writeFile(path.join(game, 'game/zz_motion_designer_acceptance.rpy'), tests.source, { flag: 'wx' });
  const options = { savedir: path.join(output, 'saves'), timeoutMs: 180_000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' } };
  const result = await runRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], { ...options, onData: text => process.stdout.write(text) });
  await fs.writeFile(path.join(output, 'native.log'), result.log);
  recordFlowNativeResult(report, tests.source, result, tests.count);
  report.engine = (await readPlain(game, 'log.txt')).toString('utf8').match(/Ren'Py 8\.5\.3[^\r\n]*/u)?.[0];
  assert.ok(report.engine, 'SDK 日志未证实 Ren’Py 8.5.3。');
  report.comparison = await compareMotionEvidence(output, game, project, clip, preset, new Map(artwork.map(item => [item.subject, item.image])));
  assert.equal(sha256(await readPlain(moduleDir, nativeHandoff.project, 32 * 1024 * 1024)), sourceHash);
  assert.equal(sha256(await readPlain(source, 'project.vns.json', 32 * 1024 * 1024)), sourceHash);
  for (const { entry } of artwork) assert.equal(sha256(await readPlain(moduleDir, entry.file)), entry.sha256);
  assert.equal(sha256(serialized(project)), projectHash);
  report.sourceUnchanged = true; report.status = 'passed';
} catch (error) {
  failure = error; report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error);
} finally {
  for (const [key, value] of previous) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  const cleanup = await finishFlowNativeVerification(output, game, report, previousSaves);
  failure ??= cleanup;
}
if (failure) throw failure;
