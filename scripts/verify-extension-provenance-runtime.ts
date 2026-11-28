import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import type { ExtensionSource } from '../src/core/extension-package';
import type { ExtensionOrigin } from '../src/core/extension-state';
import { planExtension, type ExtensionPlan } from '../src/core/extensions';
import type { Project } from '../src/core/model';
import { validateProject } from '../src/core/validate';
import { exportExtension } from '../src/desktop/extension-export';
import { readExtensionFolder } from '../src/desktop/extension-library';
import { loadProject, saveProject } from '../src/desktop/project-store';
import { pythonLiteral } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import {
  assertProvenanceAdopted, assertProvenancePackage, assertProvenanceSources, cleanProvenanceScratch, createProvenanceAuthor, createProvenanceRecipient, createProvenanceRun,
  originFields, provenanceDigest, provenanceMetadata, provenanceNarrative, provenancePages, provenanceSaveInputName, provenanceSaveInputValue, provenanceSceneColors,
  provenanceSelection, provenanceStories, provenanceThemes, writeProvenanceScene,
} from './lib/extension-provenance-fixture';
import { flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { findScreenshot, preserveRenpyScreenshots } from './lib/text-typography';

if (process.env.VNS_INSTALLED_EXE) throw new Error('来源继承游戏验收仅使用隔离的源码开发版。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const { output, scratch } = await createProvenanceRun(root, 'runtime');
const sdk = process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime');
const packages = path.join(scratch, 'packages'), saveDir = path.join(scratch, 'saves');
const previousSaves = process.env.RENPY_PATH_TO_SAVES;
const runs: Record<string, unknown>[] = [], sourceHashes = new Map<string, string>();
const report: Record<string, unknown> = { status: 'running', sdk, output, runs };
const candidate = (plan: ExtensionPlan) => { assert.ok(plan.canApply && plan.candidate, plan.problems.join('；')); return plan.candidate; };

async function remember(file: string) { sourceHashes.set(file, await provenanceDigest(file)); }

async function rememberPackage(folder: string) {
  for (const name of ['extension.vns.json', 'project.vns.json']) await remember(path.join(folder, name));
}

async function assertSourceHashes() {
  for (const [file, hash] of sourceHashes) assert.equal(await provenanceDigest(file), hash, '来源原稿不得因再制作、安装或游戏导出而改变：' + file);
}

async function makePackage(project: Project, projectFile: string, metadata: typeof provenanceMetadata.original, expected: readonly ExtensionOrigin[]) {
  const before = await fs.readFile(projectFile);
  const folder = await exportExtension(project, path.dirname(projectFile), packages, provenanceSelection(project), metadata);
  assert.deepEqual(await fs.readFile(projectFile), before);
  const source = await readExtensionFolder(folder); assertProvenancePackage(source, expected); await rememberPackage(folder);
  return source;
}

function installAndAdopt(original: Project, source: ExtensionSource, expected: readonly ExtensionOrigin[]): Project {
  const narrative = provenanceNarrative(original);
  let project = candidate(planExtension(original, { kind: 'install', packageId: source.manifest.id, bindings: {} }, source));
  const installed = project.extensions?.installed.find(item => item.id === source.manifest.id); assert.ok(installed);
  for (const resource of installed.resources) assertProvenanceSources(resource, expected);
  assert.equal(project.schemaVersion, expected.length ? 9 : 8);
  assert.equal(project.extensions?.adoptions.filter(item => item.packageId === source.manifest.id).length, 0);
  assert.deepEqual(provenanceNarrative(project), narrative);
  for (const resource of source.manifest.provides) if (resource.kind === 'page' || resource.kind === 'theme') project = candidate(planExtension(project, { kind: 'adopt', packageId: source.manifest.id, resourceId: resource.id }));
  assertProvenanceAdopted(project); assert.deepEqual(provenanceNarrative(project), narrative);
  return project;
}

function testSource(project: Project, stage: string, role: 'recipient' | 'final') {
  const input = project.ui.pageInterfaces?.['ui:save']?.inputs.find(item => item.name === provenanceSaveInputName); assert.ok(input);
  const [first, second] = provenanceStories[role], quote = pythonLiteral, slot = 'provenance_' + stage;
  return `${flowRuntimeTraceSource(output)}
init -999 python:
    import renpy as qa_provenance_engine
    qa_provenance_engine.safe_mode_checked = True

init python:
    def qa_say_height():
        widget = renpy.get_widget("say", "window")
        return renpy.render(widget, config.screen_width, config.screen_height, 0, 0).get_size()[1] if widget is not None else None
    def qa_save_input():
        return next((record["inputs"].get(${quote(input.id)}) for record in vn_ui_interface_records.values() if record["page"] == "ui:save" and vn_bp_task_alive(record["task"])), None)

testsuite global:
    before testcase:
        $ _test.timeout = 35
        $ _test.transition_timeout = .05
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
    teardown:
        exit

testcase provenance_${stage}:
    pause until screen "main_menu"
    click id "vn_main_start" pos (0.5, 0.5)
    pause until ${quote(first)}
    pause .4
    assert eval vn_current_line == "provenance_first" and vn_line_dialogue["text"] == ${quote(first)}
    assert eval vn_var_provenance_progress == 7
    assert eval qa_say_height() == 324 and vn_preference_get("dialogueOpacity") == 1
    assert eval vn_stage_viewport_active() and renpy.showing("vn_background_provenance_scene")
    $ qa_trace(${quote(stage + '-dialogue')}, line=vn_current_line, dialogue=vn_line_dialogue["text"], height=qa_say_height(), viewport=vn_stage_viewport_active())
    screenshot "native-say.png"
    run VnUiMenu("save")
    pause until screen "save"
    pause until eval (qa_save_input() == ${quote(provenanceSaveInputValue)})
    assert eval vn_ui_interfaces["ui:save"]["inputs"][${quote(input.id)}]["type"] == "string"
    assert eval qa_save_input() == ${quote(provenanceSaveInputValue)} and vn_var_provenance_progress == 7
    screenshot "native-save.png"
    click id "vn_game_menu_return" pos (0.5, 0.5)
    pause until ${quote(first)}
    assert eval renpy.get_screen("save") is None and vn_current_line == "provenance_first"
    $ vn_var_provenance_progress = 81
    advance until ${quote(second)}
    assert eval vn_current_line == "provenance_second" and vn_line_dialogue["text"] == ${quote(second)}
    run FileSave(${quote(slot)}, confirm=False, slot=True)
    assert eval renpy.can_load(${quote(slot)})
    $ vn_var_provenance_progress = 13
    run FileLoad(${quote(slot)}, confirm=False, slot=True)
    pause until ${quote(second)}
    assert eval vn_var_provenance_progress == 81 and vn_current_line == "provenance_second"
    assert eval qa_say_height() == 324 and vn_stage_viewport_active()
    $ qa_trace(${quote(stage + '-save')}, filename=${quote(slot)} + renpy.savegame_suffix, savedir=config.savedir, line=vn_current_line, progress=vn_var_provenance_progress)
    screenshot "loaded-native-say.png"
`;
}

function screenshotPixels(image: PNG, stage: string, filename: string) {
  const scaleX = image.width / 1280, scaleY = image.height / 720;
  assert.ok(scaleX > .2 && Math.abs(scaleX - scaleY) < .02, '游戏截图必须保持 1280×720 的画幅比例。');
  const samples: { point: number[]; actual: number[]; expected: readonly number[] }[] = [];
  const sample = (column: number, row: number, color: readonly number[]) => {
    const offset = (Math.floor(row * scaleY) * image.width + Math.floor(column * scaleX)) * 4;
    const actual = [...image.data.subarray(offset, offset + 3)];
    assert.ok(actual.every((value, channel) => Math.abs(value - color[channel]) <= 8), `${stage}/${filename} (${column},${row}) 实际 ${actual}；预期 ${color}`);
    samples.push({ point: [column, row], actual, expected: color });
  };
  for (let index = 0; index < provenanceSceneColors.length; index++) sample(220 + 120 * index, 210, provenanceSceneColors[index]);
  for (const point of [[100, 210], [700, 210], [220, 100], [220, 500]]) sample(point[0], point[1], [0, 0, 0]);
  sample(580, 420, provenanceSceneColors[3]);
  return { filename, size: [image.width, image.height], samples };
}

function assertCredits(text: string, expected: readonly ExtensionOrigin[]) {
  assert.equal(text.match(/^## /gm)?.length ?? 0, expected.length, '游戏署名必须只包含实际交付内容的来源。');
  for (const origin of expected) for (const value of [origin.name, origin.version, origin.id, origin.author, origin.license]) assert.ok(text.includes(value), '游戏署名遗漏：' + value);
  for (const value of [provenanceMetadata.unrelated.id, provenanceMetadata.unrelated.name, provenanceMetadata.unrelated.author, provenanceMetadata.unrelated.license]) assert.ok(!text.includes(value), '未采用的无关包不能进入游戏署名。');
}

async function play(project: Project, projectDir: string, stage: string, role: 'recipient' | 'final', sources: readonly ExtensionOrigin[]) {
  const game = path.join(scratch, 'game-' + stage), captures = path.join(output, 'screenshots', stage);
  const info: Record<string, unknown> = { stage, sources: sources.map(originFields) }; runs.push(info);
  assertProvenanceAdopted(project);
  assert.deepEqual(validateProject(project).filter(problem => problem.severity === 'error'), []);
  const tests = testSource(project, stage, role); await fs.writeFile(path.join(output, stage + '-testcases.rpy'), tests);
  try {
    const built = await buildProject({ project, projectDir, sdkRoot: sdk, outputDir: game, development: false });
    await fs.writeFile(path.join(output, stage + '-build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
    assert.ok(built.ok, built.log.slice(-4000) + JSON.stringify(built.diagnostics));
    const credits = await fs.readFile(path.join(game, 'SAMPLE-CREDITS.md'), 'utf8'); assertCredits(credits, sources);
    await fs.writeFile(path.join(output, stage + '-SAMPLE-CREDITS.md'), credits); info.credits = credits;
    await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests);
    const native = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: saveDir, timeoutMs: 120_000, env: { RENPY_RENDERER: 'gl2' } });
    await fs.writeFile(path.join(output, stage + '-runtime.log'), native.log);
    recordFlowNativeResult(info, tests, native, 1);
  } finally {
    await preserveRenpyScreenshots(game, captures);
    for (const name of ['log.txt', 'traceback.txt', 'errors.txt', 'test-report.html']) {
      await fs.copyFile(path.join(game, name), path.join(output, stage + '-' + name)).catch(error => { if (error.code !== 'ENOENT') throw error; });
    }
  }
  const pixels: Record<string, unknown>[] = [];
  for (const filename of ['native-say.png', 'native-save.png', 'loaded-native-say.png']) {
    const capture = await findScreenshot(captures, filename); assert.ok(capture, '真实游戏必须生成截图：' + stage + '/' + filename);
    if (filename !== 'native-save.png') pixels.push(screenshotPixels(PNG.sync.read(await fs.readFile(capture)), stage, filename));
  }
  const trace = JSON.parse(await fs.readFile(path.join(output, 'traces', stage + '-save.json'), 'utf8')).values;
  assert.equal(path.resolve(trace.savedir).toLowerCase(), path.resolve(saveDir).toLowerCase());
  assert.equal(trace.line, 'provenance_second'); assert.equal(trace.progress, 81);
  assert.equal(path.basename(trace.filename), trace.filename);
  assert.ok((await fs.stat(path.join(saveDir, trace.filename))).isFile());
  info.pixels = pixels; info.save = trace;
  console.log('通过实际 Ren’Py 游戏：' + stage);
}

try {
  await fs.mkdir(packages, { recursive: true }); await isolateRenpySaves(scratch);
  const authorFile = path.join(scratch, 'author/project.vns.json');
  const author = (await saveProject(authorFile, createProvenanceAuthor())).project; await remember(authorFile);
  const original = await makePackage(author, authorFile, provenanceMetadata.original, []);
  const unrelatedFolder = await exportExtension(author, path.dirname(authorFile), packages, { pages: [], blueprints: [], themes: ['dialogueOpacity'] }, provenanceMetadata.unrelated);
  const unrelated = await readExtensionFolder(unrelatedFolder); await rememberPackage(unrelatedFolder);

  const middleFile = path.join(scratch, 'middle/project.vns.json');
  const rawMiddle = (await saveProject(middleFile, createProvenanceRecipient('middle'))).project;
  const middle = (await saveProject(middleFile, installAndAdopt(rawMiddle, original, []))).project;
  const reshared = await makePackage(middle, middleFile, provenanceMetadata.reshared, [provenanceMetadata.original]); await remember(middleFile);
  assert.ok(middle.extensions?.installed.some(item => item.id === provenanceMetadata.original.id));
  report.packages = { original: original.project.extensions?.credits, reshared: reshared.project.extensions?.credits };

  const recipientFile = path.join(scratch, 'recipient/project.vns.json');
  const rawRecipient = createProvenanceRecipient('recipient'); await writeProvenanceScene(rawRecipient, path.dirname(recipientFile));
  const initialRecipient = (await saveProject(recipientFile, rawRecipient)).project;
  const withUnrelated = candidate(planExtension(initialRecipient, { kind: 'install', packageId: unrelated.manifest.id, bindings: {} }, unrelated));
  const installedRecipient = installAndAdopt(withUnrelated, reshared, [provenanceMetadata.original]);
  await saveProject(recipientFile, installedRecipient);
  const recipient = (await loadProject(recipientFile)).project;
  assert.equal(recipient.schemaVersion, 9); assert.deepEqual(provenanceNarrative(recipient), provenanceNarrative(initialRecipient));
  assert.deepEqual(recipient.extensions, installedRecipient.extensions);
  await play(recipient, path.dirname(recipientFile), 'installed', 'recipient', [provenanceMetadata.original, provenanceMetadata.reshared]);

  const detached = candidate(planExtension(recipient, { kind: 'detach', packageId: provenanceMetadata.reshared.id }));
  assertProvenanceAdopted(detached); assert.deepEqual(provenanceNarrative(detached), provenanceNarrative(initialRecipient));
  assert.equal(detached.extensions?.installed.some(item => item.id === provenanceMetadata.reshared.id), false);
  assert.ok(detached.extensions?.installed.some(item => item.id === provenanceMetadata.unrelated.id));
  const credits = detached.extensions?.credits ?? [];
  assert.deepEqual(credits.map(originFields).sort((left, right) => left.id.localeCompare(right.id)), [provenanceMetadata.original, provenanceMetadata.reshared].map(originFields).sort((left, right) => left.id.localeCompare(right.id)));
  for (const credit of credits) {
    for (const slot of provenancePages) assert.ok(credit.pages?.some(page => page.schemeId === 'base' && page.slot === slot));
    for (const slot of provenanceThemes) assert.ok(credit.themes?.includes(slot));
  }
  await saveProject(recipientFile, detached);
  const reopenedDetached = (await loadProject(recipientFile)).project;
  assert.deepEqual(reopenedDetached.extensions?.credits, credits);
  await play(reopenedDetached, path.dirname(recipientFile), 'detached', 'recipient', [provenanceMetadata.original, provenanceMetadata.reshared]);
  const detachedPackage = await makePackage(reopenedDetached, recipientFile, provenanceMetadata.detached, [provenanceMetadata.original, provenanceMetadata.reshared]);
  await remember(recipientFile); report.detachedCredits = credits; report.finalPackageCredits = detachedPackage.project.extensions?.credits;

  const finalFile = path.join(scratch, 'final/project.vns.json');
  const finalDraft = createProvenanceRecipient('final'); await writeProvenanceScene(finalDraft, path.dirname(finalFile));
  const finalInitial = (await saveProject(finalFile, finalDraft)).project;
  const finalWithUnrelated = candidate(planExtension(finalInitial, { kind: 'install', packageId: unrelated.manifest.id, bindings: {} }, unrelated));
  const final = (await saveProject(finalFile, installAndAdopt(finalWithUnrelated, detachedPackage, [provenanceMetadata.original, provenanceMetadata.reshared]))).project;
  assert.deepEqual(provenanceNarrative(final), provenanceNarrative(finalInitial));
  await play(final, path.dirname(finalFile), 'reshared', 'final', [provenanceMetadata.original, provenanceMetadata.reshared, provenanceMetadata.detached]);
  await assertSourceHashes();
  report.sourceHashes = Object.fromEntries([...sourceHashes].map(([file, hash]) => [path.relative(scratch, file), hash]));
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = error instanceof Error ? error.stack ?? error.message : String(error);
  console.error(report.error); process.exitCode = 1;
} finally {
  if (previousSaves === undefined) delete process.env.RENPY_PATH_TO_SAVES; else process.env.RENPY_PATH_TO_SAVES = previousSaves;
  try { const cleanup = await cleanProvenanceScratch(root, output, scratch); report.cleanup = cleanup; if (cleanup.errors.length) { report.status = 'failed'; process.exitCode = 1; } }
  catch (error) { report.status = 'failed'; report.cleanupError = String(error); process.exitCode = 1; }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(path.join(output, 'report.json'));
}
