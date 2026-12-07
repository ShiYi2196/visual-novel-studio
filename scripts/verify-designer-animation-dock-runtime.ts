import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { z } from 'zod';
import { blueprintInputValue, blueprintNodeDefaults } from '../src/core/blueprint';
import { projectSchema, type Project } from '../src/core/model';
import { projectGraphs } from '../src/core/project-resources';
import { MAX_PROJECT_BYTES } from '../src/desktop/project-disk-revision';
import { loadProject, PROJECT_FILENAME } from '../src/desktop/project-store';
import { buildProject, runRenpy } from '../src/runtime/service';
import { compareDockEvidence, dockMidpoint, dockNativeCases } from './lib/designer-animation-dock-native-cases';
import { finishFlowNativeVerification, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { plainDirectory, projectFiles, readPlain, samePath, serialized, sha256 } from './lib/game-template-files';
import { isolateRenpySaves } from './lib/renpy-saves';
import { motionPage, motionParts, motionSubjects } from './lib/ui-motion-designer-native-cases';
import { copyUiPageBlueprintDisk } from './lib/ui-page-blueprints-disk-handoff';
import { pageBlueprintNativeCases, stationFromProject } from './lib/ui-page-blueprints-native-cases';

const editor = path.resolve(fileURLToPath(new URL('..', import.meta.url))), sdk = path.resolve('E:/Tools/renpy-8.5.3-sdk');
const family = path.join(editor, 'artifacts/designer-animation-dock-2026-11-30');
const motionSuite = 'motion-designer', legacySuite = 'page-blueprints', folder = 'assets/motion-designer-fixture';
const [beacon, vessel] = motionSubjects;
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/u);
const assetSchema = z.object({ id: z.string(), file: z.string(), projectPath: z.string(), bytes: z.number().int().positive(), sha256: fingerprint });
const snapshotFiles = { before: 'saved-shared-before.json', after: 'saved-shared-after.json' } as const;
const motionReport = z.object({ id: z.literal(motionSuite), status: z.literal('passed'), evidence: z.object({
  nativeHandoff: z.object({ project: z.literal('saved-project.json'), pageId: z.literal(motionPage), clipId: z.string(), assets: z.array(assetSchema).length(2),
    sharedSnapshots: z.object({ before: z.object({ file: z.literal(snapshotFiles.before), sha256: fingerprint }), after: z.object({ file: z.literal(snapshotFiles.after), sha256: fingerprint }) }).optional() }),
  reusablePreset: z.object({ id: z.string(), twoRealSubjects: z.array(z.string()).length(2), savedScaleX: z.number(), relativePose: z.tuple([z.number(), z.number()]), sharedGraphIds: z.array(z.string()).length(2) }),
  localizedPreset: z.object({ clipId: z.string(), graphId: z.string(), nodeId: z.string(), remainingSharedNode: z.string(), originalScale: z.number(), localScale: z.number() }),
}) });
const legacyReport = z.object({ id: z.literal(legacySuite), status: z.literal('passed'), evidence: z.object({ nativeHandoff: z.object({
  diskProject: z.literal('saved-disk/project.vns.json'), manifestSha256: fingerprint, storyText: z.string().min(1), pages: z.tuple([z.object({ pageId: z.string() }), z.object({ pageId: z.string() })]),
}) }) });
const acceptanceReport = z.object({ status: z.literal('passed'), reports: z.array(z.object({ id: z.string(), status: z.string() })) });

assert.ok(samePath(editor, await fs.realpath('.')) && !process.env.VNS_INSTALLED_EXE, '请在开发工程 editor 目录内运行。');
const [run, ...extra] = process.argv.slice(2);
assert.ok(run && /^run-[A-Za-z0-9]{6}$/u.test(run) && !extra.length, '请明确指定本轮已通过的 Electron 验收 run-XXXXXX。');
const desktop = path.join(family, 'editor', run), motion = path.join(desktop, motionSuite), legacy = path.join(desktop, legacySuite);
const checkedInputs: { directory: string; file: string; sha256: string; limit: number }[] = [];
const ingest = async (directory: string, file: string, limit = MAX_PROJECT_BYTES) => {
  const bytes = await readPlain(directory, file, limit), digest = sha256(bytes);
  checkedInputs.push({ directory, file, sha256: digest, limit });
  return bytes;
};
const top = acceptanceReport.parse(JSON.parse((await ingest(desktop, 'report.json')).toString('utf8')));
for (const id of [motionSuite, legacySuite]) assert.ok(top.reports.some(item => item.id === id && item.status === 'passed'), `缺少同轮桌面专项：${id}`);
const { evidence: { nativeHandoff, reusablePreset, localizedPreset } } = motionReport.parse(JSON.parse((await ingest(motion, 'report.json')).toString('utf8')));
const { evidence: { nativeHandoff: legacyHandoff } } = legacyReport.parse(JSON.parse((await ingest(legacy, 'report.json')).toString('utf8')));
assert.deepEqual(reusablePreset.twoRealSubjects, [...motionSubjects]);
const finalBytes = await ingest(motion, nativeHandoff.project);
const final = projectSchema.parse(JSON.parse(finalBytes.toString('utf8')));
const assets = await Promise.all(motionSubjects.map(async id => {
  const entry = nativeHandoff.assets.find(item => item.id === `${id}_skin`);
  assert.ok(entry);
  assert.equal(entry.projectPath, `${folder}/${id}_skin.png`); assert.equal(entry.file, 'saved-artwork/' + entry.projectPath);
  const bytes = await ingest(motion, entry.file, 512 * 1024), png = PNG.sync.read(bytes);
  assert.equal(bytes.length, entry.bytes); assert.equal(sha256(bytes), entry.sha256); assert.deepEqual([png.width, png.height], [320, 144]);
  return { id, entry, bytes, png };
}));
const artwork = new Map(assets.map(item => [item.id, item.png]));
const getPreset = (project: Project) => {
  const entries = project.ui.animationPresets?.filter(item => item.id === reusablePreset.id);
  assert.ok(entries?.length === 1 && entries[0].name === '灯塔信号弹出');
  return entries[0];
};
const getPlay = (project: Project, graphId: string, nodeId: string) => {
  const graph = projectGraphs(project).find(item => item.id === graphId), node = graph?.nodes.find(item => item.id === nodeId);
  const entry = graph?.nodes.find(item => item.type === 'event');
  assert.ok(graph?.uiPageId === motionPage && entry && node);
  assert.deepEqual(graph.links.map(edge => [edge.fromNodeId, edge.fromPinId, edge.toNodeId, edge.toPinId]), [[entry.id, 'exec', node.id, 'exec_in']]);
  return { graph, node };
};
const checkProject = (project: Project) => {
  assert.equal(project.id, final.id); assert.equal(project.name, final.name); assert.match(project.name, / motion-designer$/u);
  assert.deepEqual([project.width, project.height], [1280, 720]); assert.ok(!project.runtimeExtensions?.length);
  assert.deepEqual(projectFiles(project).sort(), assets.map(item => item.entry.projectPath).sort());
  assert.deepEqual(project.assets, final.assets); assert.equal(project.assets.length, 2);
  const page = project.ui.customPages.find(item => item.id === motionPage);
  assert.ok(project.ui.customPages.length === 1 && page);
  assert.deepEqual(page.components.map(item => item.id).sort(), [...motionParts].sort());
  assert.deepEqual(project.ui.customPages, final.ui.customPages);
  const old = project.ui.animations?.find(clip => clip.id === nativeHandoff.clipId);
  assert.ok(old && old.pageId === motionPage && old.name === '灯塔信号入场');
  return old;
};
const scaleFrame = (project: Project) => {
  const frame = getPreset(project).tracks.find(track => track.property === 'scaleX')?.keys.find(key => key.time === dockMidpoint);
  assert.ok(frame); return frame;
};
const sourceClip = checkProject(final), finalPreset = getPreset(final);
const local = final.ui.animations?.find(item => item.id === localizedPreset.clipId);
assert.ok(local && local.pageId === motionPage && local.id !== sourceClip.id && local.id !== finalPreset.id && local.duration === finalPreset.duration);
assert.deepEqual(local.tracks.map(track => track.componentId), local.tracks.map(() => beacon));
assert.deepEqual(local.tracks.map(track => track.property).sort(), ['opacity', 'scaleX', 'scaleY', 'x', 'y']);
assert.equal(local.tracks.find(track => track.property === 'scaleX')?.keys.find(key => key.time === dockMidpoint)?.value, localizedPreset.localScale);
assert.equal(scaleFrame(final).value, reusablePreset.savedScaleX); assert.equal(localizedPreset.originalScale, reusablePreset.savedScaleX);
assert.ok(Math.abs(localizedPreset.localScale - reusablePreset.savedScaleX) > .05);
const offsets = (['x', 'y'] as const).map(axis => finalPreset.tracks.find(track => track.property === axis)?.keys.find(key => key.time === dockMidpoint)?.value);
assert.deepEqual(offsets, reusablePreset.relativePose); assert.ok(reusablePreset.relativePose.every(value => Math.abs(value) > .03));
const targetGraphId = localizedPreset.graphId;
const peerCandidate = reusablePreset.sharedGraphIds.find(id => id !== targetGraphId);
assert.ok(peerCandidate && reusablePreset.sharedGraphIds.includes(targetGraphId));
const peerGraphId = peerCandidate, initialGraphs = [targetGraphId, peerGraphId];
const finalTarget = getPlay(final, targetGraphId, localizedPreset.nodeId), finalPeer = getPlay(final, peerGraphId, localizedPreset.remainingSharedNode);
assert.equal(finalTarget.node.type, 'playUiAnimation'); assert.equal(blueprintInputValue(finalTarget.node, 'animationId'), local.id);
assert.equal(blueprintInputValue(finalTarget.node, 'speed'), 1);
assert.equal(blueprintInputValue(finalPeer.node, 'speed'), 1);
assert.equal(blueprintInputValue(finalPeer.node, 'duration'), -1);

const desktopSnapshots = nativeHandoff.sharedSnapshots;
async function loadShared(phase: keyof typeof snapshotFiles) {
  const declared = desktopSnapshots?.[phase];
  if (declared) {
    const bytes = await ingest(motion, declared.file);
    assert.equal(sha256(bytes), declared.sha256);
    return { bytes, project: projectSchema.parse(JSON.parse(bytes.toString('utf8'))), source: declared.file };
  }
  const project = structuredClone(final), target = getPlay(project, targetGraphId, localizedPreset.nodeId);
  const replacement = blueprintNodeDefaults('playUiAnimationPreset');
  Object.assign(replacement, { id: target.node.id, x: target.node.x, y: target.node.y, collapsed: target.node.collapsed });
  Object.assign(replacement.properties, { componentId: beacon, presetId: finalPreset.id, speed: blueprintInputValue(target.node, 'speed'), wait: blueprintInputValue(target.node, 'wait') });
  target.graph.nodes[target.graph.nodes.indexOf(target.node)] = replacement;
  project.ui.animations = project.ui.animations?.filter(item => item.id !== local!.id);
  if (phase === 'before') scaleFrame(project).value = 1.12;
  return { bytes: Buffer.from(serialized(project)), project, source: `reconstructed ${phase} from ${nativeHandoff.project}; uses desktop fixture's initial scaleX=1.12` };
}

function checkShared(project: Project, detached: boolean) {
  assert.deepEqual(checkProject(project), sourceClip);
  const calls = projectGraphs(project).flatMap(graph => graph.nodes.filter(node => node.type === 'playUiAnimationPreset' && blueprintInputValue(node, 'presetId') === finalPreset.id));
  assert.deepEqual(calls.map(node => blueprintInputValue(node, 'componentId')).sort(), detached ? [vessel] : [beacon, vessel]);
  assert.deepEqual(getPlay(project, peerGraphId, localizedPreset.remainingSharedNode), finalPeer);
  const target = getPlay(project, targetGraphId, localizedPreset.nodeId);
  assert.deepEqual(target.graph.links, finalTarget.graph.links);
  for (const field of ['speed', 'wait'] as const) assert.equal(blueprintInputValue(target.node, field), blueprintInputValue(finalTarget.node, field));
  if (!detached) {
    assert.equal(target.node.type, 'playUiAnimationPreset');
    assert.equal(blueprintInputValue(target.node, 'componentId'), beacon);
    assert.equal(blueprintInputValue(target.node, 'presetId'), finalPreset.id);
    assert.equal(blueprintInputValue(target.node, 'duration'), -1);
    assert.ok(!project.ui.animations?.some(item => item.id === local!.id));
  }
  return target;
}
const before = await loadShared('before'), after = await loadShared('after');
assert.deepEqual(checkShared(before.project, false), checkShared(after.project, false));
checkShared(final, true);
assert.deepEqual(getPreset(after.project), finalPreset);
const oldPreset = structuredClone(getPreset(before.project)), oldFrame = oldPreset.tracks.find(item => item.property === 'scaleX')?.keys.find(key => key.time === dockMidpoint);
assert.ok(oldFrame && reusablePreset.savedScaleX - oldFrame.value > .05);
oldFrame.value = reusablePreset.savedScaleX; assert.deepEqual(oldPreset, finalPreset);

await plainDirectory(family);
const runtime = path.join(family, 'runtime');
await fs.mkdir(runtime).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
await plainDirectory(runtime);
const output = await fs.mkdtemp(path.join(runtime, 'run-'));
await plainDirectory(output);
type Cases = { source: string; count: number };
type Prepared<Evidence> = { project: Project; projectDir: string; tests: Cases; check: (game: string) => Promise<Evidence> };
const stages: Record<string, Record<string, unknown>> = {};

async function runStage<Evidence>(id: string, prepare: (phase: string, source: string) => Promise<Prepared<Evidence>>) {
  const phase = path.join(output, id), source = path.join(phase, 'source'), game = path.join(phase, 'game'), saves = path.join(phase, 'saves');
  await fs.mkdir(phase); await plainDirectory(phase); await fs.mkdir(source);
  const localEnv = Object.fromEntries(['APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR', 'TEMPDIR'].map(key => [key, path.join(source, 'private-' + key.toLowerCase())]));
  const oldEnv = new Map(Object.keys(localEnv).map(key => [key, process.env[key]])), oldSaves = process.env.RENPY_PATH_TO_SAVES;
  const report: Record<string, unknown> = { id, sdk, status: 'running', phase }; stages[id] = report;
  let failure: unknown;
  try {
    await isolateRenpySaves(phase);
    for (const [key, dir] of Object.entries(localEnv)) { await fs.mkdir(dir); process.env[key] = dir; }
    const { project, projectDir, tests, check } = await prepare(phase, source);
    assert.ok(!project.runtimeExtensions?.length);
    const digest = sha256(serialized(project)); report.hydratedSha256 = digest;
    await fs.writeFile(path.join(phase, 'testcases.rpy'), tests.source, { flag: 'wx' });
    const built = await buildProject({ project, projectDir, sdkRoot: sdk, outputDir: game, development: true, freshGame: true });
    await fs.writeFile(path.join(phase, 'build.log'), built.log + '\n' + serialized(built.diagnostics));
    assert.ok(built.ok, built.log.slice(-4800) + serialized(built.diagnostics));
    await fs.writeFile(path.join(phase, 'build-manifest.json'), await readPlain(game, 'build-manifest.json'), { flag: 'wx' });
    await fs.writeFile(path.join(game, 'game/zz_animation_dock_acceptance.rpy'), tests.source, { flag: 'wx' });
    const result = await runRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], { savedir: saves, timeoutMs: 160_000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' }, onData: text => process.stdout.write(text) });
    await fs.writeFile(path.join(phase, 'native.log'), result.log, { flag: 'wx' });
    recordFlowNativeResult(report, tests.source, result, tests.count);
    report.engine = (await readPlain(game, 'log.txt')).toString('utf8').match(/Ren'Py 8\.5\.3[^\r\n]*/u)?.[0];
    assert.ok(report.engine, 'SDK 日志未确认 Ren’Py 8.5.3。');
    const evidence = await check(game);
    await fs.writeFile(path.join(phase, 'comparison.json'), serialized(evidence), { flag: 'wx' });
    assert.equal(sha256(serialized(project)), digest);
    report.status = 'passed';
    return evidence;
  } catch (error) {
    failure = error; report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error);
    throw error;
  } finally {
    for (const [key, value] of oldEnv) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    const cleanup = await finishFlowNativeVerification(phase, game, report, oldSaves);
    if (cleanup && !failure) throw cleanup;
  }
}

const snapshots = { before: before.source, after: after.source, localized: nativeHandoff.project };
const summary: Record<string, unknown> = { status: 'running', desktopRun: run, snapshots, allAnimationStagesDesktopSaved: Boolean(desktopSnapshots), outputs: stages };
try {
  const keyframes = [];
  for (const [id, snapshot, detached] of [['shared-before', before, false], ['shared-after', after, false], ['localized', { project: final, bytes: finalBytes, source: nativeHandoff.project }, true]] as const) {
    const evidence = await runStage(id, async (phase, source) => {
      const { project, bytes } = snapshot, preset = getPreset(project), clip = detached ? local : undefined;
      await fs.mkdir(path.join(source, folder), { recursive: true });
      await fs.writeFile(path.join(source, PROJECT_FILENAME), bytes, { flag: 'wx' });
      for (const { entry, bytes } of assets) await fs.writeFile(path.join(source, entry.projectPath), bytes, { flag: 'wx' });
      await fs.writeFile(path.join(phase, 'source-manifest.json'), serialized({ source: snapshot.source, sha256: sha256(bytes), assets: assets.map(item => item.entry), graphIds: initialGraphs, presetId: preset.id, clipId: clip?.id }), { flag: 'wx' });
      return { project, projectDir: source, tests: dockNativeCases(phase, preset, clip), check: async game => {
        assert.equal(sha256(await readPlain(source, PROJECT_FILENAME, MAX_PROJECT_BYTES)), sha256(bytes));
        for (const { entry } of assets) assert.equal(sha256(await readPlain(path.join(game, 'game'), entry.projectPath)), entry.sha256);
        const processTrace = z.object({ name: z.literal('process'), values: z.object({ pid: z.number().int().positive(), savedir: z.string() }) })
          .parse(JSON.parse((await readPlain(phase, 'traces/process.json')).toString('utf8')));
        assert.ok(samePath(path.join(phase, 'saves'), processTrace.values.savedir));
        assert.throws(() => process.kill(processTrace.values.pid, 0), { code: 'ESRCH' });
        return { process: processTrace.values, poses: await compareDockEvidence(phase, game, project, preset, artwork, clip) };
      } };
    });
    keyframes.push(evidence.poses.keyframe);
  }
  const [originalKey, sharedKey, localKey] = keyframes;
  for (const target of motionSubjects) {
    assert.ok(sharedKey[target].pose.scaleX - originalKey[target].pose.scaleX > .05);
    assert.ok(Math.abs(sharedKey[target].pose.x - sharedKey[target].base.x) > .03);
  }
  assert.deepEqual(localKey[vessel].pose, sharedKey[vessel].pose);
  assert.ok(Math.abs(localKey[beacon].pose.scaleX - sharedKey[beacon].pose.scaleX) > .05);
  assert.equal(localKey[beacon].pose.x, localKey[beacon].base.x);
  assert.ok(Math.abs(localKey[beacon].pose.x - sharedKey[beacon].base.x) > .03);
  summary.keyframes = keyframes;

  await runStage('legacy-playback', async (phase, source) => {
    const disk = path.dirname(path.join(legacy, legacyHandoff.diskProject)), projectDir = path.join(source, 'published');
    const publication = await copyUiPageBlueprintDisk(path.join(legacy, legacyHandoff.diskProject), projectDir);
    assert.equal(publication.index.sha256, legacyHandoff.manifestSha256);
    for (const entry of [publication.index, ...publication.pages]) assert.equal(sha256(await ingest(disk, entry.file, MAX_PROJECT_BYTES)), entry.sha256);
    const session = await loadProject(path.join(projectDir, PROJECT_FILENAME), publication.id, null);
    assert.equal(session.recovered, false);
    const project = session.project;
    assert.deepEqual(projectFiles(project), []);
    const [first, second] = legacyHandoff.pages.map(item => stationFromProject(project, item.pageId));
    const other = project.ui.customPages.find(item => item.id !== first.pageId && item.id !== second.pageId);
    assert.ok(other && project.ui.customPages.length === 3);
    const control = stationFromProject(project, other.id);
    await fs.writeFile(path.join(phase, 'source-manifest.json'), serialized({ publication, stations: [first, second, control] }), { flag: 'wx' });
    return { project, projectDir, tests: pageBlueprintNativeCases(phase, legacyHandoff.storyText, first, second, control), check: async () => {
      for (const entry of [publication.index, ...publication.pages]) assert.equal(sha256(await readPlain(projectDir, entry.file, MAX_PROJECT_BYTES)), entry.sha256);
      const active = z.object({ x: z.number(), text: z.string(), clip: z.string().nullable() });
      const trace = z.object({ name: z.string(), values: z.object({ pages: z.record(z.string(), active) }) });
      const evidence = [];
      for (const [prefix, station] of [['source', first], ['copy', second]] as const) {
        for (const suffix of ['before', 'moving', 'after'] as const) {
          const name = `${prefix}-${suffix}`, data = trace.parse(JSON.parse((await readPlain(phase, `traces/${name}.json`)).toString('utf8')));
          assert.equal(data.name, name);
          const row = data.values.pages[station.pageId];
          if (suffix === 'moving') { assert.equal(row.clip, station.animationId); assert.ok(row.x > station.startX && row.x < station.finalX); }
          else { assert.equal(row.clip, null); assert.equal(row.x, suffix === 'before' ? station.startX : station.finalX); }
          assert.equal(row.text, suffix === 'after' ? station.completedText : station.initialText);
          evidence.push(data);
        }
      }
      return { evidence };
    } };
  });

  for (const input of checkedInputs) assert.equal(sha256(await readPlain(input.directory, input.file, input.limit)), input.sha256);
  await fs.writeFile(path.join(output, 'desktop-inputs.json'), serialized(checkedInputs), { flag: 'wx' });
  summary.sourceUnchanged = true; summary.status = 'passed';
} catch (error) {
  summary.status = 'failed'; summary.error = error instanceof Error ? error.stack : String(error);
  throw error;
} finally {
  await fs.writeFile(path.join(output, 'report.json'), serialized(summary), { flag: 'wx' });
  console.log(path.join(output, 'report.json'));
}
