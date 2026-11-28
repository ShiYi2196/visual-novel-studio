import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { extensionMediaDigest, isExtensionMediaPath } from '../src/core/extension-package';
import { planExtension, type ExtensionPlan } from '../src/core/extensions';
import { assetFiles, effectiveUiComponents, type Project, type UiComponent } from '../src/core/model';
import { validateProject } from '../src/core/validate';
import { ExtensionLibrary } from '../src/desktop/extension-library';
import { inspectExtensionStorage } from '../src/desktop/extension-storage';
import { assetSourcePath, loadProject, saveProject } from '../src/desktop/project-store';
import { isResolvedSharedMedia, resolveSharedExtensionMedia } from '../src/desktop/shared-extension-media';
import { pythonLiteral } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import {
  cleanStorageScratch, containedStoragePath, createStorageFixture, createStorageRun, storageDigest, storageIds,
  storageMetadata, storageNames, storageNarrative, storageTreeHashes,
} from './lib/extension-storage-fixture';
import { flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { findScreenshot, preserveRenpyScreenshots } from './lib/text-typography';

if (process.env.VNS_INSTALLED_EXE) throw new Error('扩展外置游戏验收只使用隔离的源码开发版。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const { output, scratch } = await createStorageRun(root, 'runtime');
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime'));
const profile = path.join(scratch, 'shared-profile'), offlineProfile = path.join(scratch, 'offline-profile');
const contentRoot = path.join(scratch, 'content-root'), portableFile = path.join(scratch, 'portable/project.vns.json');
const previousEnvironment = { saves: process.env.RENPY_PATH_TO_SAVES, userData: process.env.VNS_USER_DATA, contentRoot: process.env.VNS_CONTENT_ROOT };
const checks: string[] = [], screenshots: string[] = [], runs: Record<string, unknown>[] = [];
const report: Record<string, unknown> = { status: 'running', sdk, output, checks, screenshots, runs };
const candidate = (plan: ExtensionPlan) => { assert.ok(plan.canApply && plan.candidate, plan.problems.join('；')); return plan.candidate; };
let fixture: Awaited<ReturnType<typeof createStorageFixture>>, sharedDirectory = '', imageId = '', textId = '', assetId = '';
let sourceHashes: Record<string, string>, packageHashes: Record<string, string>, sharedHashes: Record<string, string>;
let releaseShared: (() => void) | undefined, releaseOffline: (() => void) | undefined, phase = '准备隔离工程';

function record(message: string) { checks.push(message); console.log('通过：' + message); }

async function assertSourcesUntouched() {
  for (const [file, hash] of Object.entries(sourceHashes)) assert.equal(await storageDigest(file), hash, '游戏生成及另存不能修改制作方原稿。');
  assert.deepEqual(await storageTreeHashes(fixture.folder), packageHashes, '游戏生成不能修改来源包。');
  assert.deepEqual(await storageTreeHashes(sharedDirectory), sharedHashes, '共享包原文件必须保持原哈希。');
}

function nativeSource(project: Project, stage: 'shared' | 'offline', image: UiComponent, imagePath: string, imageHash: string) {
  const passage = project.nodes.find(node => node.kind === 'passage'); assert.ok(passage?.kind === 'passage');
  const line = passage.lines[0], text = effectiveUiComponents(project.ui).find(component => component.id === textId); assert.ok(text);
  const background = project.assets.find(asset => asset.id === 'storage_project_picture'); assert.ok(background);
  const quote = pythonLiteral, frame = [Math.round(image.width * project.width), Math.round(image.height * project.height)];
  return `${flowRuntimeTraceSource(output)}
init -999 python:
    import renpy as qa_storage_engine
    qa_storage_engine.safe_mode_checked = True

init python:
    import hashlib as qa_storage_hashlib
    def qa_storage_file_hash(filename):
        source = renpy.file(filename)
        try:
            return qa_storage_hashlib.sha256(source.read()).hexdigest()
        finally:
            source.close()
    def qa_storage_image_size():
        widget = renpy.get_widget("say", ${quote('vn_image_' + imageId)})
        return list(renpy.render(widget, config.screen_width, config.screen_height, 0, 0).get_size()) if widget is not None else None
    def qa_storage_text(widget):
        if widget is None:
            return None
        if isinstance(widget, renpy.text.text.Text):
            return widget.get_all_text()
        return "".join(qa_storage_text(child) or "" for child in widget.visit() if child is not None)

testsuite global:
    before testcase:
        $ _test.timeout = 35
        $ _test.transition_timeout = .05
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
    teardown:
        exit

testcase extension_storage_${stage}:
    pause until screen "main_menu"
    click id "vn_main_start" pos (0.5, 0.5)
    pause until screen "say"
    pause until eval vn_current_line == ${quote(line.id)}
    $ qa_trace(${quote(stage + '-say-ready')}, line=vn_current_line, text_id=${quote('vn_component_' + textId)}, image_id=${quote('vn_image_' + imageId)}, has_text=renpy.get_widget("say", ${quote('vn_component_' + textId)}) is not None, has_image=renpy.get_widget("say", ${quote('vn_image_' + imageId)}) is not None, text=qa_storage_text(renpy.get_widget("say", ${quote('vn_component_' + textId)})), widget_keys=sorted(str(key) for key in (renpy.get_screen("say").widgets if renpy.get_screen("say") is not None else {})))
    screenshot "package-page-ready.png"
    pause until eval renpy.get_widget("say", ${quote('vn_component_' + textId)}) is not None
    pause .4
    assert eval config.screen_width == ${project.width} and config.screen_height == ${project.height}
    assert eval vn_current_line == ${quote(line.id)} and vn_line_dialogue["text"] == ${quote(line.text)}
    assert eval vn_ui_get(${quote(textId)}, "text") == ${quote(text.text)}
    assert eval qa_storage_text(renpy.get_widget("say", ${quote('vn_component_' + textId)})) == ${quote(text.text)}
    assert eval renpy.get_widget("say", ${quote('vn_image_' + imageId)}) is not None
    assert eval qa_storage_image_size() == ${quote(frame)}
    assert eval renpy.loadable(${quote(imagePath)}) and renpy.loadable(${quote(background.path)})
    assert eval qa_storage_file_hash(${quote(imagePath)}) == ${quote(imageHash)}
    assert eval renpy.showing("vn_background_storage_project_picture")
    $ qa_trace(${quote(stage + '-page')}, line=vn_current_line, dialogue=vn_line_dialogue["text"], text=qa_storage_text(renpy.get_widget("say", ${quote('vn_component_' + textId)})), image_size=qa_storage_image_size(), image_hash=qa_storage_file_hash(${quote(imagePath)}), background=renpy.showing("vn_background_storage_project_picture"), savedir=config.savedir)
    screenshot "package-page.png"
`;
}

function screenshotPixels(bitmap: PNG, project: Project, image: UiComponent) {
  const scaleX = bitmap.width / project.width, scaleY = bitmap.height / project.height;
  assert.ok(scaleX > .2 && Math.abs(scaleX - scaleY) < .02, '真实游戏截图必须保留工程画幅比例。');
  const imageX = image.x * project.width, imageY = image.y * project.height;
  const width = image.width * project.width, height = image.height * project.height;
  const probes = [
    { point: [imageX + width * .25, imageY + height * .5], expected: [32, 156, 101] },
    { point: [imageX + width * .75, imageY + height * .5], expected: [237, 137, 56] },
    { point: [project.width * .04, project.height * .08], expected: [118, 66, 165] },
  ];
  const samples = probes.map(probe => {
    const column = Math.floor(probe.point[0] * scaleX), row = Math.floor(probe.point[1] * scaleY), offset = (row * bitmap.width + column) * 4;
    assert.ok(column >= 0 && column < bitmap.width && row >= 0 && row < bitmap.height);
    const actual = [...bitmap.data.subarray(offset, offset + 3)];
    assert.ok(actual.every((channel, index) => Math.abs(channel - probe.expected[index]) <= 8), `真实游戏像素 ${probe.point} 实际 ${actual}；预期 ${probe.expected}`);
    return { point: probe.point, actual, expected: probe.expected };
  });
  return { size: [bitmap.width, bitmap.height], samples };
}

async function play(project: Project, projectDir: string, stage: 'shared' | 'offline', imageHash: string) {
  phase = '真实游戏：' + stage;
  const game = containedStoragePath(scratch, path.join(scratch, 'game-' + stage));
  const savedir = containedStoragePath(scratch, path.join(scratch, 'saves-' + stage));
  const captures = path.join(output, 'screenshots', stage), info: Record<string, unknown> = { stage, projectDir, game, savedir };
  runs.push(info); await fs.mkdir(savedir, { recursive: true });
  assert.deepEqual(validateProject(project).filter(problem => problem.severity === 'error'), []);
  const components = effectiveUiComponents(project.ui), image = components.find(component => component.id === imageId);
  const asset = project.assets.find(item => item.id === assetId); assert.ok(image?.kind === 'image' && asset && image.assetId === asset.id);
  const tests = nativeSource(project, stage, image, asset.path, imageHash), copied: Record<string, string> = {};
  await fs.writeFile(path.join(output, stage + '-testcases.rpy'), tests);
  try {
    const built = await buildProject({ project, projectDir, sdkRoot: sdk, outputDir: game, development: false });
    await fs.writeFile(path.join(output, stage + '-build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
    assert.ok(built.ok, built.log.slice(-4000) + JSON.stringify(built.diagnostics));
    for (const sourceAsset of project.assets) for (const relative of assetFiles(sourceAsset)) {
      const source = assetSourcePath(projectDir, sourceAsset, relative), destination = containedStoragePath(game, path.join(game, 'game', relative));
      assert.equal(await storageDigest(destination), await storageDigest(source), '游戏必须复制实际使用的完整文件：' + relative);
      copied[relative] = await storageDigest(destination);
    }
    assert.equal(copied[asset.path], imageHash); assert.equal(extensionMediaDigest(asset.path), imageHash);
    const manifest = JSON.parse(await fs.readFile(path.join(game, 'build-manifest.json'), 'utf8'));
    assert.equal(manifest.schemaVersion, 10); assert.ok(manifest.assets.some((item: { id: string; path: string }) => item.id === assetId && item.path === asset.path));
    const credits = await fs.readFile(path.join(game, 'SAMPLE-CREDITS.md'), 'utf8');
    for (const value of [storageMetadata.id, storageMetadata.name, storageMetadata.author, storageMetadata.license]) assert.ok(credits.includes(value));
    await fs.writeFile(path.join(output, stage + '-build-manifest.json'), JSON.stringify(manifest, null, 2));
    await fs.writeFile(path.join(output, stage + '-SAMPLE-CREDITS.md'), credits);
    info.copiedFiles = copied; info.manifest = manifest;
    await assertSourcesUntouched();
    await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests);
    const native = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir, timeoutMs: 120_000, env: { RENPY_RENDERER: 'gl2' } });
    await fs.writeFile(path.join(output, stage + '-runtime.log'), native.log); recordFlowNativeResult(info, tests, native, 1);
  } finally {
    await preserveRenpyScreenshots(game, captures);
    const readyScreenshot = await findScreenshot(captures, 'package-page-ready.png').catch(error => { if (error.code !== 'ENOENT') throw error; return undefined; });
    if (readyScreenshot) { const relative = path.relative(output, readyScreenshot); screenshots.push(relative); info.readyScreenshot = relative; }
    for (const name of ['log.txt', 'traceback.txt', 'errors.txt', 'test-report.html']) {
      await fs.copyFile(path.join(game, name), path.join(output, stage + '-' + name)).catch(error => { if (error.code !== 'ENOENT') throw error; });
    }
  }
  const screenshot = await findScreenshot(captures, 'package-page.png'); assert.ok(screenshot, '实际 Ren’Py 运行必须生成包页面截图。');
  screenshots.push(path.relative(output, screenshot));
  const pixels = screenshotPixels(PNG.sync.read(await fs.readFile(screenshot)), project, image);
  const trace = JSON.parse(await fs.readFile(path.join(output, 'traces', stage + '-page.json'), 'utf8')).values;
  assert.equal(path.resolve(trace.savedir).toLowerCase(), path.resolve(savedir).toLowerCase(), '真实游戏只使用本轮隔离存档。');
  assert.equal(trace.image_hash, imageHash); assert.equal(trace.background, true);
  info.pixels = pixels; info.trace = trace; await assertSourcesUntouched();
  record(stage === 'shared' ? '共享图片从作品外的包目录生成游戏，文件哈希、包页面、两色图片和隔离存档均经实际引擎核对。' : '关闭共享解析器后的空库重新生成与运行成功，包页面和合成图片与共享版本一致。');
  return { copied, pixels, trace: { ...trace, savedir: undefined } };
}

try {
  await fs.mkdir(path.join(contentRoot, 'extensions'), { recursive: true }); await fs.mkdir(path.join(contentRoot, 'templates'), { recursive: true });
  await fs.mkdir(profile, { recursive: true }); await fs.mkdir(path.join(offlineProfile, 'extensions'), { recursive: true });
  process.env.VNS_USER_DATA = profile; process.env.VNS_CONTENT_ROOT = contentRoot; await isolateRenpySaves(scratch);
  fixture = await createStorageFixture(scratch);
  sourceHashes = { [fixture.authorFile]: await storageDigest(fixture.authorFile), [fixture.authorImage]: await storageDigest(fixture.authorImage) };
  packageHashes = await storageTreeHashes(fixture.folder);
  const raw = structuredClone(fixture.recipient), passage = raw.nodes.find(node => node.kind === 'passage'); assert.ok(passage?.kind === 'passage');
  passage.lines[0].id = 'storage_runtime_line'; passage.lines[0].actions.push({ kind: 'background', assetId: 'storage_project_picture', transition: 'none' });
  const original = (await saveProject(fixture.recipientFile, raw)).project, narrative = storageNarrative(original);
  const library = new ExtensionLibrary(path.join(profile, 'extensions'), path.join(contentRoot, 'extensions'));
  const manifest = await library.add(path.join(fixture.folder, 'extension.vns.json'));
  releaseShared = await library.enableSharedMedia();
  const source = await library.source(manifest.id, manifest.version);
  let installed = candidate(planExtension(original, { kind: 'install', packageId: manifest.id, bindings: {} }, source));
  const page = source.manifest.provides.find(resource => resource.kind === 'page'); assert.ok(page?.kind === 'page');
  installed = candidate(planExtension(installed, { kind: 'adopt', packageId: manifest.id, resourceId: page.id }));
  const installedRecord = installed.extensions?.installed.find(item => item.id === manifest.id); assert.ok(installedRecord);
  const installedPage = installedRecord.resources.find(resource => resource.kind === 'page'); assert.ok(installedPage?.kind === 'page');
  assetId = installedRecord.idMap[storageIds.asset];
  imageId = installedPage.baseline.components.find(component => component.name === storageNames.image)?.id ?? '';
  textId = installedPage.baseline.components.find(component => component.name === storageNames.text)?.id ?? ''; assert.ok(assetId && imageId && textId);
  await library.prepareShared(manifest, new Set(installed.assets.flatMap(assetFiles).filter(isExtensionMediaPath)));
  const project = (await saveProject(fixture.recipientFile, installed)).project;
  assert.equal(project.schemaVersion, 10); assert.deepEqual(storageNarrative(project), narrative);
  sharedDirectory = containedStoragePath(profile, await library.getDirectory(manifest.id, manifest.version)); sharedHashes = await storageTreeHashes(sharedDirectory);
  const asset = project.assets.find(item => item.id === assetId); assert.ok(asset);
  const imageHash = await storageDigest(fixture.authorImage), projectDir = path.dirname(fixture.recipientFile);
  const resolved = assetSourcePath(projectDir, asset);
  containedStoragePath(sharedDirectory, await fs.realpath(resolved)); assert.ok(isResolvedSharedMedia(projectDir, asset.path, resolved));
  assert.equal(await storageDigest(resolved), imageHash); await assert.rejects(fs.stat(path.join(projectDir, 'vns-extension-media')), { code: 'ENOENT' });
  const sharedState = await inspectExtensionStorage(project, projectDir, sharedDirectory, manifest.id);
  assert.deepEqual({ localFiles: sharedState.localFiles, sharedFiles: sharedState.sharedFiles, problems: sharedState.problems }, { localFiles: 0, sharedFiles: 1, problems: [] });
  report.sharedStorage = sharedState; record('隔离 profile 安装的工程使用格式 10，作品没有扩展媒体目录，图片实际解析到作品外的包目录。');
  const projectBytes = await fs.readFile(fixture.recipientFile);
  const shared = await play(project, projectDir, 'shared', imageHash);
  assert.deepEqual(await fs.readFile(fixture.recipientFile), projectBytes);

  phase = '另存完整媒体并切换空库';
  containedStoragePath(scratch, portableFile);
  const portable = (await saveProject(portableFile, project, projectDir)).project;
  assert.deepEqual(portable, project); assert.deepEqual(storageNarrative(portable), narrative);
  const portableDir = path.dirname(portableFile);
  const files = new Set([...portable.assets.flatMap(assetFiles), ...portable.extensions!.installed.flatMap(item => item.resources.flatMap(resource => resource.kind === 'asset' ? assetFiles(resource.baseline) : []))]);
  for (const relative of files) {
    const copied = containedStoragePath(portableDir, path.join(portableDir, relative)); assert.ok((await fs.stat(copied)).isFile());
    if (isExtensionMediaPath(relative)) assert.equal(await storageDigest(copied), extensionMediaDigest(relative));
  }
  await assertSourcesUntouched(); releaseShared(); releaseShared = undefined;
  process.env.VNS_USER_DATA = offlineProfile;
  const emptyLibrary = new ExtensionLibrary(path.join(offlineProfile, 'extensions'), path.join(contentRoot, 'extensions'));
  releaseOffline = await emptyLibrary.enableSharedMedia(); assert.deepEqual(await emptyLibrary.list(), []);
  assert.equal(resolveSharedExtensionMedia(asset.path), undefined); assert.deepEqual(await fs.readdir(path.join(offlineProfile, 'extensions')), []);
  const reopened = (await loadProject(portableFile)).project; assert.deepEqual(reopened, portable);
  const localAsset = reopened.assets.find(item => item.id === assetId); assert.ok(localAsset);
  assert.equal(path.resolve(assetSourcePath(portableDir, localAsset)).toLowerCase(), path.resolve(portableDir, localAsset.path).toLowerCase());
  assert.equal(isResolvedSharedMedia(portableDir, localAsset.path), false);
  const offlineState = await inspectExtensionStorage(reopened, portableDir, emptyLibrary.root, manifest.id);
  assert.deepEqual({ localFiles: offlineState.localFiles, sharedFiles: offlineState.sharedFiles, problems: offlineState.problems }, { localFiles: 1, sharedFiles: 0, problems: [] });
  report.offlineStorage = { ...offlineState, catalog: [], resolverDisabled: true, collectedFiles: [...files] };
  const portableBytes = await fs.readFile(portableFile), offline = await play(reopened, portableDir, 'offline', imageHash);
  assert.deepEqual(await fs.readFile(portableFile), portableBytes); assert.deepEqual(offline.copied, shared.copied); assert.deepEqual(offline.trace, shared.trace);
  assert.deepEqual(offline.pixels.samples.map(sample => sample.expected), shared.pixels.samples.map(sample => sample.expected));
  for (let index = 0; index < shared.pixels.samples.length; index++) {
    const originalSample = shared.pixels.samples[index], offlineSample = offline.pixels.samples[index];
    assert.deepEqual(offlineSample.point, originalSample.point);
    assert.ok(offlineSample.actual.every((channel, channelIndex) => Math.abs(channel - originalSample.actual[channelIndex]) <= 8), '离线与共享游戏的实际图片像素必须一致。');
  }
  await assertSourcesUntouched(); assert.equal(runs.length, 2);
  report.sourceHashes = { author: Object.fromEntries(Object.entries(sourceHashes).map(([file, hash]) => [path.relative(scratch, file), hash])), sourcePackage: packageHashes, sharedPackage: sharedHashes };
  report.status = 'passed'; phase = '完成';
} catch (error) {
  report.status = 'failed'; report.error = error instanceof Error ? error.stack ?? error.message : String(error); console.error(report.error); process.exitCode = 1;
} finally {
  releaseOffline?.(); releaseShared?.();
  if (previousEnvironment.saves === undefined) delete process.env.RENPY_PATH_TO_SAVES; else process.env.RENPY_PATH_TO_SAVES = previousEnvironment.saves;
  if (previousEnvironment.userData === undefined) delete process.env.VNS_USER_DATA; else process.env.VNS_USER_DATA = previousEnvironment.userData;
  if (previousEnvironment.contentRoot === undefined) delete process.env.VNS_CONTENT_ROOT; else process.env.VNS_CONTENT_ROOT = previousEnvironment.contentRoot;
  try { const cleanup = await cleanStorageScratch(root, output, scratch); report.cleanup = cleanup; if (cleanup.errors.length) { report.status = 'failed'; process.exitCode = 1; } }
  catch (error) { report.status = 'failed'; report.cleanupError = String(error); process.exitCode = 1; }
  report.phase = phase; report.validationCommand = 'corepack pnpm exec tsx scripts/verify-extension-storage-runtime.ts';
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(path.join(output, 'report.json'));
}
