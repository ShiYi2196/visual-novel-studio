import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { z } from 'zod';
import { MAX_PROJECT_BYTES } from '../src/desktop/project-disk-revision';
import { loadProject, PROJECT_FILENAME } from '../src/desktop/project-store';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { plainDirectory, projectFiles, readPlain, samePath, serialized, sha256 } from './lib/game-template-files';
import { isolateRenpySaves } from './lib/renpy-saves';
import { copyUiPageBlueprintDisk } from './lib/ui-page-blueprints-disk-handoff';
import { pageBlueprintNativeCases, stationFromProject } from './lib/ui-page-blueprints-native-cases';

const editor = path.resolve(fileURLToPath(new URL('..', import.meta.url))), sdk = path.resolve('E:/Tools/renpy-8.5.3-sdk');
const family = path.join(editor, 'artifacts/ui-page-blueprints-2026-11-30'), suite = 'page-blueprints';
const signature = z.object({ pageId: z.string(), rootId: z.string(), graphId: z.string(), buttonId: z.string(), captionId: z.string(), animationId: z.string(), duration: z.number(), initialText: z.string(), completedText: z.string(), startX: z.number(), finalX: z.number() });
const handoff = z.object({ id: z.literal(suite), status: z.literal('passed'), evidence: z.object({ nativeHandoff: z.object({ diskProject: z.literal('saved-disk/project.vns.json'), manifestSha256: z.string().regex(/^[a-f0-9]{64}$/u), sharedAssets: z.array(z.never()), storyText: z.string().min(1), pages: z.tuple([signature, signature]) }) }) });
const stageTrace = z.object({ x: z.number(), text: z.string(), clip: z.string().nullable(), token: z.number().int().positive().nullable() });
const observed = z.object({ name: z.string(), values: z.object({ order: z.array(z.string()), pages: z.record(z.string(), stageTrace) }) });

assert.ok(samePath(editor, await fs.realpath('.')) && !process.env.VNS_INSTALLED_EXE, '请在开发工程 editor 目录内运行。');
const [run, ...extra] = process.argv.slice(2);
assert.ok(run && /^run-[A-Za-z0-9]{6}$/u.test(run) && !extra.length, '请指定本轮已通过的 Electron 验收 run-XXXXXX，不自动选择历史样本。');
const desktop = path.join(family, 'editor', run), moduleDir = path.join(desktop, suite), disk = path.join(moduleDir, 'saved-disk');
const top = JSON.parse((await readPlain(desktop, 'report.json')).toString('utf8'));
assert.equal(top.status, 'passed'); assert.ok(top.reports.some((item: { id: string; status: string }) => item.id === suite && item.status === 'passed'));
const desktopReport = await readPlain(moduleDir, 'report.json');
const { evidence: { nativeHandoff } } = handoff.parse(JSON.parse(desktopReport.toString('utf8')));
const expected = JSON.parse((await readPlain(moduleDir, 'page-storage-evidence.json')).toString('utf8')).afterResave;
const runtime = path.join(family, 'runtime');
await plainDirectory(family);
await fs.mkdir(runtime).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
await plainDirectory(runtime);
const output = await fs.mkdtemp(path.join(runtime, 'run-')), source = path.join(output, 'source'), projectDir = path.join(source, 'published'), game = path.join(output, 'game');
const locals = Object.fromEntries(['APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR', 'TEMPDIR'].map(key => [key, path.join(source, `private-${key.toLowerCase()}`)]));
const previous = new Map(Object.keys(locals).map(key => [key, process.env[key]])), previousSaves = process.env.RENPY_PATH_TO_SAVES;
const report: Record<string, unknown> = { status: 'running', run, sdk, desktopReportSha256: sha256(desktopReport), disk, output };
let failure: unknown;
try {
  await plainDirectory(output);
  await isolateRenpySaves(output);
  for (const [key, value] of Object.entries(locals)) { await fs.mkdir(value, { recursive: true }); process.env[key] = value; }
  const publication = await copyUiPageBlueprintDisk(path.join(moduleDir, nativeHandoff.diskProject), projectDir);
  assert.equal(publication.index.sha256, nativeHandoff.manifestSha256); assert.deepEqual(publication.index, expected.index); assert.deepEqual(publication.pages, expected.pages);
  const indexFile = path.join(projectDir, PROJECT_FILENAME), session = await loadProject(indexFile, publication.id, null);
  assert.equal(session.recovered, false, '验收必须来自已发布主索引和页面分片，不能使用备份或恢复草稿。');
  const project = session.project;
  assert.deepEqual(projectFiles(project), []); assert.ok(!project.runtimeExtensions?.length);
  assert.equal(project.ui.customPages.length, 3); assert.equal(project.schemaVersion, expected.contentVersion);
  const digest = sha256(serialized(project)), [original, copied] = nativeHandoff.pages;
  const [first, second] = [original, copied].map(item => {
    const station = stationFromProject(project, item.pageId);
    assert.deepEqual(signature.parse(station), item);
    return station;
  });
  const otherPage = project.ui.customPages.find(item => item.id !== first.pageId && item.id !== second.pageId);
  assert.ok(otherPage);
  const third = stationFromProject(project, otherPage.id);
  for (const key of ['pageId', 'buttonId', 'captionId', 'rootId', 'animationId', 'graphId'] as const) assert.equal(new Set([first[key], second[key], third[key]]).size, 3);
  assert.equal(first.initialText, second.initialText); assert.equal(first.completedText, second.completedText);
  const sourceManifest = { publication, stations: [first, second, third], hydratedSha256: digest, desktopSnapshot: path.relative(editor, disk), reader: 'loadProject', compiler: 'buildProject → compileProject', assets: [] };
  await fs.writeFile(path.join(output, 'source-manifest.json'), serialized(sourceManifest), { flag: 'wx' });
  const cases = pageBlueprintNativeCases(output, nativeHandoff.storyText, first, second, third);
  await fs.writeFile(path.join(output, 'testcases.rpy'), cases.source, { flag: 'wx' });
  const built = await buildProject({ project, projectDir, sdkRoot: sdk, outputDir: game, development: true, freshGame: true });
  await fs.writeFile(path.join(output, 'build.log'), `${built.log}\n${serialized(built.diagnostics)}`, { flag: 'wx' });
  assert.ok(built.ok, built.log.slice(-4000) + serialized(built.diagnostics));
  await fs.writeFile(path.join(output, 'build-manifest.json'), await readPlain(game, 'build-manifest.json'), { flag: 'wx' });
  await fs.writeFile(path.join(game, 'game/zz_page_blueprint_acceptance.rpy'), cases.source, { flag: 'wx' });
  const result = await runRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], { savedir: path.join(output, 'saves'), timeoutMs: 160_000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' }, onData: text => process.stdout.write(text) });
  await fs.writeFile(path.join(output, 'native.log'), result.log, { flag: 'wx' });
  recordFlowNativeResult(report, cases.source, result, cases.count);
  report.engine = (await readPlain(game, 'log.txt')).toString('utf8').match(/Ren'Py 8\.5\.3[^\r\n]*/u)?.[0];
  assert.ok(report.engine, 'SDK 日志未确认 8.5.3。');
  const pixels = [];
  for (const [name, target, peer] of [['source', first, second], ['copy', second, first]] as const) {
    for (const phase of ['before', 'moving', 'after', 'returned']) {
      const tag = `${name}-${phase}`, trace = observed.parse(JSON.parse((await readPlain(output, `traces/${tag}.json`)).toString('utf8')));
      const { pages, order } = trace.values;
      assert.equal(trace.name, tag); assert.deepEqual(order, phase === 'returned' ? [peer.pageId] : [peer.pageId, target.pageId]);
      assert.deepEqual(Object.keys(pages).sort(), [target.pageId, peer.pageId, third.pageId].sort());
      for (const idle of [peer, third]) {
        assert.equal(pages[idle.pageId].text, idle.initialText); assert.equal(pages[idle.pageId].x, idle.startX); assert.equal(pages[idle.pageId].clip, null);
      }
      const active = pages[target.pageId];
      assert.equal(pages[third.pageId].token, null); assert.ok(pages[peer.pageId].token);
      if (phase === 'returned') { assert.equal(active.token, null); } else { assert.ok(active.token && active.token !== pages[peer.pageId].token); }
      if (phase === 'moving') {
        assert.ok(active.x > target.startX && active.x < target.finalX); assert.equal(active.clip, target.animationId); assert.equal(active.text, target.initialText); continue;
      }
      if (phase !== 'returned') { assert.equal(active.text, phase === 'after' ? target.completedText : target.initialText); assert.equal(active.x, phase === 'after' ? target.finalX : target.startX); assert.equal(active.clip, null); }
      const image = PNG.sync.read(await readPlain(game, `tests/screenshots/${tag}.png`));
      const samples = [target.startX, target.finalX].map((origin, index) => {
        const column = Math.floor(image.width * (origin + target.width * .12)), row = Math.floor(image.height * (target.y + target.height * .18));
        const expectedColor = index === (phase === 'after' ? 1 : 0) ? target.fill : target.background;
        const rgb = [1, 3, 5].map(offset => Number.parseInt(expectedColor.slice(offset, offset + 2), 16));
        const offset = 4 * (row * image.width + column), actual = [...image.data.subarray(offset, offset + 3)];
        assert.equal(actual.length, 3); assert.ok(actual.every((value, channel) => Math.abs(value - rgb[channel]) <= 12), `${tag}: (${column},${row}) ${actual} != ${rgb}`);
        return { column, row, actual, rgb };
      });
      pixels.push({ tag, width: image.width, height: image.height, samples });
    }
  }
  await fs.writeFile(path.join(output, 'screenshot-pixels.json'), serialized(pixels), { flag: 'wx' });
  for (const file of [publication.index, ...publication.pages]) {
    for (const root of [disk, projectDir]) assert.equal(sha256(await readPlain(root, file.file, MAX_PROJECT_BYTES)), file.sha256);
  }
  assert.equal(sha256(serialized(project)), digest);
  Object.assign(report, { sourceUnchanged: true, hydratedSha256: digest, indexSha256: publication.index.sha256, pageFiles: publication.pages.length, checkedFrames: 8, checkedPixels: pixels.length * 2, status: 'passed' });
} catch (error) {
  failure = error; Object.assign(report, { status: 'failed', error: error instanceof Error ? error.stack : String(error) });
} finally {
  for (const [key, value] of previous) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  const cleanup = await finishFlowNativeVerification(output, game, report, previousSaves);
  failure ??= cleanup;
}
if (failure) throw failure;
