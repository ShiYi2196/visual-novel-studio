import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { extensionMediaDigest, isExtensionMediaPath } from '../src/core/extension-package';
import { planExtension, type ExtensionPlan } from '../src/core/extensions';
import { assetFiles, effectiveUiComponents, type Project, type UiComponent } from '../src/core/model';
import { validateProject } from '../src/core/validate';
import { ExtensionLibraryLocation } from '../src/desktop/extension-library-location';
import { inspectExtensionStorage } from '../src/desktop/extension-storage';
import { assetSourcePath, loadProject, saveProject } from '../src/desktop/project-store';
import { isResolvedSharedMedia, resolveSharedExtensionMedia } from '../src/desktop/shared-extension-media';
import { pythonLiteral } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import {
  containedStoragePath, createStorageFixture, storageDigest, storageHash, storageIds, storageImageSize,
  storageMetadata, storageNames, storageNarrative, storageTreeHashes,
} from './lib/extension-storage-fixture';
import { flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { findScreenshot, preserveRenpyScreenshots } from './lib/text-typography';

if (process.env.VNS_INSTALLED_EXE) throw new Error('包库位置游戏验收只使用隔离的源码开发版。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const parent = path.resolve(root, 'artifacts/extension-library-location-2026-11-25/runtime');
await fs.mkdir(parent, { recursive: true });
const output = await fs.mkdtemp(path.join(parent, 'run-'));
assert.equal((await fs.realpath(output)).toLowerCase(), output.toLowerCase(), '本轮 run 不能经过链接。');
const scratch = containedStoragePath(output, path.join(output, 'scratch'));
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime'));
const profile = containedStoragePath(scratch, path.join(scratch, 'profile'));
const contentRoot = containedStoragePath(scratch, path.join(scratch, 'content-root'));
const bundledRoot = containedStoragePath(contentRoot, path.join(contentRoot, 'extensions'));
const settingsFile = containedStoragePath(profile, path.join(profile, 'extension-library.json'));
const defaultRoot = containedStoragePath(profile, path.join(profile, 'extensions'));
const targetRoot = containedStoragePath(scratch, path.join(scratch, 'relocated-library'));
const parkedRoot = containedStoragePath(scratch, path.join(scratch, 'parked-old-library'));
const game = containedStoragePath(scratch, path.join(scratch, 'game'));
const savedir = containedStoragePath(scratch, path.join(scratch, 'game-saves'));
const captures = containedStoragePath(output, path.join(output, 'screenshots'));
const previousEnvironment = { saves: process.env.RENPY_PATH_TO_SAVES, userData: process.env.VNS_USER_DATA, contentRoot: process.env.VNS_CONTENT_ROOT };
const checks: string[] = [], screenshots: string[] = [];
const report: Record<string, unknown> = { status: 'running', output, sdk, checks, screenshots };
const candidate = (plan: ExtensionPlan) => { assert.ok(plan.canApply && plan.candidate, plan.problems.join('；')); return plan.candidate; };
const samePath = (actual: string, expected: string) => assert.equal(path.resolve(actual).toLowerCase(), path.resolve(expected).toLowerCase());
let releaseResolver: (() => void) | undefined, phase = '准备隔离工程';

function record(message: string) { checks.push(message); console.log('通过：' + message); }

async function optionalBytes(file: string) {
  return fs.readFile(file).catch(error => { if (error.code !== 'ENOENT') throw error; return undefined; });
}

async function cacheSnapshot(directory: string) {
  const hashes = await storageTreeHashes(directory);
  let bytes = 0;
  for (const relative of Object.keys(hashes)) bytes += (await fs.stat(containedStoragePath(directory, path.join(directory, relative)))).size;
  return { directory, hashes, files: Object.keys(hashes).length, bytes };
}

async function cleanScratch() {
  const result: { removed: string[]; absent: string[]; errors: { path: string; error: string }[] } = { removed: [], absent: [], errors: [] };
  try {
    const run = await fs.realpath(output);
    samePath(run, output);
    assert.match(path.relative(parent, run), /^run-[^\\/]+$/);
    const target = containedStoragePath(run, scratch);
    samePath(target, path.join(run, 'scratch'));
    const info = await fs.lstat(target);
    assert.ok(info.isDirectory() && !info.isSymbolicLink(), '清理目标只能是本轮普通 scratch 目录。');
    samePath(await fs.realpath(target), target);
    await fs.rm(target, { recursive: true, force: false, maxRetries: 0 });
    result.removed.push(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') result.absent.push(scratch);
    else result.errors.push({ path: scratch, error: String(error) });
  }
  await fs.writeFile(path.join(output, 'cleanup.json'), JSON.stringify(result, null, 2));
  return result;
}

function nativeSource(project: Project, image: UiComponent, text: UiComponent, dialogue: UiComponent, imagePath: string, imageHash: string) {
  const passage = project.nodes.find(node => node.kind === 'passage'); assert.ok(passage?.kind === 'passage');
  const line = passage.lines[0], background = project.assets.find(asset => asset.id === 'storage_project_picture'); assert.ok(background);
  const quote = pythonLiteral, textWidget = 'vn_component_' + text.id, dialogueWidget = 'vn_component_' + dialogue.id, imageWidget = 'vn_image_' + image.id;
  const frame = [Math.round(image.width * project.width), Math.round(image.height * project.height)];
  return `${flowRuntimeTraceSource(output)}
init -999 python:
    import renpy as qa_location_engine
    qa_location_engine.safe_mode_checked = True

init python:
    import hashlib as qa_location_hashlib
    import os as qa_location_os
    def qa_location_file_hash(filename):
        source = renpy.file(filename)
        try:
            return qa_location_hashlib.sha256(source.read()).hexdigest()
        finally:
            source.close()
    def qa_location_image_size():
        widget = renpy.get_widget("say", ${quote(imageWidget)})
        return list(renpy.render(widget, config.screen_width, config.screen_height, 0, 0).get_size()) if widget is not None else None
    def qa_location_text(widget):
        if widget is None:
            return None
        if isinstance(widget, renpy.text.text.Text):
            return widget.get_all_text().replace("{{", "{")
        return "".join(qa_location_text(child) or "" for child in widget.visit() if child is not None)

testsuite global:
    before testcase:
        $ _test.timeout = 35
        $ _test.transition_timeout = .05
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
    teardown:
        exit

testcase extension_library_location:
    pause until screen "main_menu"
    click id "vn_main_start" pos (0.5, 0.5)
    pause until screen "say"
    pause until eval vn_current_line == ${quote(line.id)}
    $ qa_trace("location-say-ready", line=vn_current_line, text_id=${quote(textWidget)}, dialogue_id=${quote(dialogueWidget)}, image_id=${quote(imageWidget)}, has_text=renpy.get_widget("say", ${quote(textWidget)}) is not None, has_dialogue=renpy.get_widget("say", ${quote(dialogueWidget)}) is not None, has_image=renpy.get_widget("say", ${quote(imageWidget)}) is not None, text=qa_location_text(renpy.get_widget("say", ${quote(textWidget)})), dialogue=qa_location_text(renpy.get_widget("say", ${quote(dialogueWidget)})), widget_keys=sorted(str(key) for key in (renpy.get_screen("say").widgets if renpy.get_screen("say") is not None else {})))
    screenshot "library-page-ready.png"
    pause until eval renpy.get_widget("say", ${quote(textWidget)}) is not None
    pause .4
    assert eval config.screen_width == ${project.width} and config.screen_height == ${project.height}
    assert eval vn_current_line == ${quote(line.id)} and vn_line_dialogue["text"] == ${quote(line.text)}
    assert eval vn_ui_get(${quote(text.id)}, "text") == ${quote(text.text)}
    assert eval qa_location_text(renpy.get_widget("say", ${quote(textWidget)})) == ${quote(text.text)}
    assert eval qa_location_text(renpy.get_widget("say", ${quote(dialogueWidget)})) == ${quote(line.text)}
    assert eval renpy.get_widget("say", "what") is not None
    assert eval renpy.get_widget("say", ${quote(imageWidget)}) is not None
    assert eval qa_location_image_size() == ${quote(frame)}
    assert eval renpy.loadable(${quote(imagePath)}) and renpy.loadable(${quote(background.path)})
    assert eval qa_location_file_hash(${quote(imagePath)}) == ${quote(imageHash)}
    assert eval renpy.showing("vn_background_storage_project_picture")
    assert eval qa_location_os.path.normcase(qa_location_os.path.abspath(config.savedir)) == qa_location_os.path.normcase(qa_location_os.path.abspath(${quote(savedir)}))
    $ qa_trace("location-page", line=vn_current_line, dialogue=qa_location_text(renpy.get_widget("say", ${quote(dialogueWidget)})), text=qa_location_text(renpy.get_widget("say", ${quote(textWidget)})), image_size=qa_location_image_size(), image_hash=qa_location_file_hash(${quote(imagePath)}), background=renpy.showing("vn_background_storage_project_picture"), savedir=config.savedir)
    screenshot "library-page.png"
`;
}

function screenshotPixels(bitmap: PNG, project: Project, image: UiComponent) {
  const scaleX = bitmap.width / project.width, scaleY = bitmap.height / project.height;
  assert.ok(scaleX > .2 && Math.abs(scaleX - scaleY) < .02, '真实截图必须保留工程画幅比例。');
  const width = image.width * project.width, height = image.height * project.height;
  const imageX = image.x * project.width, imageY = image.y * project.height;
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

try {
  await fs.mkdir(profile, { recursive: true });
  await fs.mkdir(bundledRoot, { recursive: true });
  await fs.mkdir(path.join(contentRoot, 'templates'), { recursive: true });
  process.env.VNS_USER_DATA = profile; process.env.VNS_CONTENT_ROOT = contentRoot;
  report.renpySaveRoot = await isolateRenpySaves(scratch);
  const fixture = await createStorageFixture(scratch), projectDir = path.dirname(fixture.recipientFile);
  const inputHashes = {
    [fixture.authorFile]: await storageDigest(fixture.authorFile),
    [fixture.authorImage]: await storageDigest(fixture.authorImage),
    [fixture.recipientImage]: await storageDigest(fixture.recipientImage),
  };
  const packageHashes = await storageTreeHashes(fixture.folder), imageHash = inputHashes[fixture.authorImage];
  const raw = structuredClone(fixture.recipient), passage = raw.nodes.find(node => node.kind === 'passage'); assert.ok(passage?.kind === 'passage');
  passage.lines[0].id = 'library_location_line';
  passage.lines[0].actions.push({ kind: 'background', assetId: 'storage_project_picture', transition: 'none' });
  const original = (await saveProject(fixture.recipientFile, raw)).project, narrative = storageNarrative(original);
  const manager = new ExtensionLibraryLocation(settingsFile, defaultRoot, bundledRoot);
  await manager.initialize(); samePath(manager.library.root, defaultRoot);
  const manifest = await manager.library.add(path.join(fixture.folder, 'extension.vns.json'));
  const source = await manager.library.source(manifest.id, manifest.version);
  let installed = candidate(planExtension(original, { kind: 'install', packageId: manifest.id, bindings: {} }, source));
  const page = source.manifest.provides.find(resource => resource.kind === 'page'); assert.ok(page?.kind === 'page');
  installed = candidate(planExtension(installed, { kind: 'adopt', packageId: manifest.id, resourceId: page.id }));
  const installedRecord = installed.extensions?.installed.find(item => item.id === manifest.id); assert.ok(installedRecord);
  const installedPage = installedRecord.resources.find(resource => resource.kind === 'page'); assert.ok(installedPage?.kind === 'page');
  const assetId = installedRecord.idMap[storageIds.asset]; assert.ok(assetId);
  const imageId = installedPage.baseline.components.find(component => component.name === storageNames.image)?.id;
  const textId = installedPage.baseline.components.find(component => component.name === storageNames.text)?.id;
  const dialogueId = installedPage.baseline.components.find(component => component.binding === 'dialogue')?.id;
  assert.ok(imageId && textId && dialogueId);
  await manager.library.prepareShared(manifest, new Set(installed.assets.flatMap(assetFiles).filter(isExtensionMediaPath)));
  const project = (await saveProject(fixture.recipientFile, installed)).project;
  assert.equal(project.schemaVersion, 10); assert.deepEqual(storageNarrative(project), narrative);
  const asset = project.assets.find(item => item.id === assetId); assert.ok(asset);
  const oldVersionDirectory = containedStoragePath(defaultRoot, await manager.library.getDirectory(manifest.id, manifest.version));
  const initialResolved = assetSourcePath(projectDir, asset);
  containedStoragePath(oldVersionDirectory, await fs.realpath(initialResolved));
  assert.ok(isResolvedSharedMedia(projectDir, asset.path, initialResolved));
  assert.equal(await storageDigest(initialResolved), imageHash);
  await assert.rejects(fs.lstat(path.join(projectDir, 'vns-extension-media')), { code: 'ENOENT' });
  const initialStorage = await inspectExtensionStorage(project, projectDir, defaultRoot, manifest.id);
  assert.deepEqual({ localFiles: initialStorage.localFiles, sharedFiles: initialStorage.sharedFiles, problems: initialStorage.problems }, { localFiles: 0, sharedFiles: 1, problems: [] });
  releaseResolver = await manager.library.enableSharedMedia();
  const projectBytes = await fs.readFile(fixture.recipientFile), oldCache = await cacheSnapshot(defaultRoot);
  const versions = await manager.library.list(); assert.equal(versions.length, 1);
  let activeRoot = defaultRoot, parked = false;
  async function assertSourcesUntouched() {
    for (const [file, hash] of Object.entries(inputHashes)) assert.equal(await storageDigest(file), hash, '迁移和游戏生成不能改输入工程与图片。');
    assert.deepEqual(await storageTreeHashes(fixture.folder), packageHashes, '迁移不能修改来源包。');
    assert.deepEqual(await storageTreeHashes(activeRoot), oldCache.hashes, '有效包库的全部文件哈希必须保持一致。');
    assert.deepEqual(await storageTreeHashes(parked ? parkedRoot : defaultRoot), oldCache.hashes, '旧库原文件必须保留且不改变。');
    assert.deepEqual(await fs.readFile(fixture.recipientFile), projectBytes, '更换包库不能改变作品文件。');
    await assert.rejects(fs.lstat(path.join(projectDir, 'vns-extension-media')), { code: 'ENOENT' });
  }
  report.initial = { storage: initialStorage, resolved: initialResolved, versionDirectory: oldVersionDirectory, cache: oldCache, projectHash: storageHash(projectBytes) };
  report.inputs = { files: Object.fromEntries(Object.entries(inputHashes).map(([file, hash]) => [path.relative(scratch, file), hash])), sourcePackage: packageHashes };
  record('默认库安装并采用自制页面包后，普通保存保持格式 10 和共享图片，作品没有扩展媒体副本。');

  phase = '只读迁移预览';
  const settingsBefore = await optionalBytes(settingsFile);
  await assert.rejects(fs.lstat(targetRoot), { code: 'ENOENT' });
  const preview = await manager.preview(targetRoot, [projectDir, path.dirname(fixture.authorFile), profile, contentRoot]);
  assert.ok(preview.canApply, preview.problems.join('；')); assert.deepEqual(preview.problems, []); assert.ok(preview.token);
  samePath(preview.from, defaultRoot); samePath(preview.to, targetRoot);
  assert.equal(preview.versions, versions.length); assert.equal(preview.files, oldCache.files); assert.equal(preview.bytes, oldCache.bytes);
  await assert.rejects(fs.lstat(targetRoot), { code: 'ENOENT' });
  assert.deepEqual(await optionalBytes(settingsFile), settingsBefore);
  await assertSourcesUntouched(); report.preview = preview;
  record('迁移预览准确统计版本、文件与字节，不创建目标、不改变配置、作品或原包文件。');

  phase = '迁移包库';
  const moved = await manager.apply(preview.token);
  samePath(moved.previousDirectory, defaultRoot); samePath(moved.directory, targetRoot); samePath(manager.library.root, targetRoot);
  assert.equal(moved.versions, preview.versions); assert.equal(moved.files, preview.files); assert.equal(moved.bytes, preview.bytes);
  activeRoot = targetRoot;
  const newVersionDirectory = containedStoragePath(targetRoot, await manager.library.getDirectory(manifest.id, manifest.version));
  samePath(newVersionDirectory, path.join(targetRoot, path.relative(defaultRoot, oldVersionDirectory)));
  const movedResolved = resolveSharedExtensionMedia(asset.path); assert.ok(movedResolved);
  containedStoragePath(newVersionDirectory, await fs.realpath(movedResolved)); assert.equal(await storageDigest(movedResolved), imageHash);
  const settingsAfter = await fs.readFile(settingsFile); assert.notDeepEqual(settingsAfter, settingsBefore);
  assert.deepEqual(await manager.library.list(), versions);
  await assertSourcesUntouched();
  releaseResolver = await manager.library.enableSharedMedia();
  report.migration = { result: moved, resolved: movedResolved, cache: await cacheSnapshot(targetRoot), settingsHash: storageHash(settingsAfter) };
  record('应用迁移后完整缓存复制到新库，原库保留，配置已持久保存，当前解析器直接指向新库。');

  phase = '关闭解析器、隔离旧库并从配置重启';
  releaseResolver(); releaseResolver = undefined;
  assert.equal(resolveSharedExtensionMedia(asset.path), undefined);
  const from = containedStoragePath(scratch, defaultRoot), to = containedStoragePath(scratch, parkedRoot);
  samePath(await fs.realpath(scratch), scratch); samePath(await fs.realpath(from), from);
  assert.ok((await fs.lstat(from)).isDirectory() && !(await fs.lstat(from)).isSymbolicLink());
  await assert.rejects(fs.lstat(to), { code: 'ENOENT' });
  await fs.rename(from, to); parked = true;
  await assert.rejects(fs.lstat(defaultRoot), { code: 'ENOENT' });
  assert.deepEqual(await storageTreeHashes(parkedRoot), oldCache.hashes);
  const restarted = new ExtensionLibraryLocation(settingsFile, defaultRoot, bundledRoot);
  await restarted.initialize(); samePath(restarted.library.root, targetRoot);
  assert.deepEqual(await restarted.library.list(), versions);
  const restoredResolved = resolveSharedExtensionMedia(asset.path); assert.ok(restoredResolved);
  containedStoragePath(newVersionDirectory, await fs.realpath(restoredResolved)); samePath(restoredResolved, movedResolved);
  assert.equal(await storageDigest(restoredResolved), imageHash);
  await assert.rejects(fs.lstat(defaultRoot), { code: 'ENOENT' });
  assert.deepEqual(await fs.readFile(settingsFile), settingsAfter);
  releaseResolver = await restarted.library.enableSharedMedia();
  await assertSourcesUntouched();
  report.restart = { restoredRoot: restarted.library.root, defaultRootAbsent: true, resolverClearedBeforeRestart: true, parkedRoot, parkedHashes: await storageTreeHashes(parkedRoot), resolved: restoredResolved, settingsHash: storageHash(await fs.readFile(settingsFile)) };
  record('清空解析器并移走旧库后，新 manager 只从配置恢复新根，版本与图片哈希一致且旧根仍不存在。');

  phase = '重启后普通保存';
  const reopened = (await loadProject(fixture.recipientFile)).project; assert.deepEqual(reopened, project);
  const saved = (await saveProject(fixture.recipientFile, reopened)).project; assert.deepEqual(saved, project);
  const restoredAsset = saved.assets.find(item => item.id === assetId); assert.ok(restoredAsset);
  samePath(assetSourcePath(projectDir, restoredAsset), restoredResolved);
  assert.ok(isResolvedSharedMedia(projectDir, restoredAsset.path, restoredResolved));
  const restoredStorage = await inspectExtensionStorage(saved, projectDir, targetRoot, manifest.id);
  assert.deepEqual({ localFiles: restoredStorage.localFiles, sharedFiles: restoredStorage.sharedFiles, problems: restoredStorage.problems }, { localFiles: 0, sharedFiles: 1, problems: [] });
  await assertSourcesUntouched(); report.restoredStorage = restoredStorage;
  record('重启后打开和普通保存保持作品字节及剧情不变，图片仍来自新共享库而非作品或旧根。');

  phase = '生成并实际运行 Ren’Py';
  assert.deepEqual(validateProject(saved).filter(problem => problem.severity === 'error'), []);
  const components = effectiveUiComponents(saved.ui);
  const image = components.find(component => component.id === imageId), text = components.find(component => component.id === textId), dialogue = components.find(component => component.id === dialogueId);
  assert.ok(image?.kind === 'image' && image.assetId === assetId && text?.kind === 'text' && dialogue?.binding === 'dialogue');
  await fs.mkdir(savedir, { recursive: true });
  const tests = nativeSource(saved, image, text, dialogue, restoredAsset.path, imageHash);
  const runtime: Record<string, unknown> = { game, savedir, projectDir, packageRoot: targetRoot, legacyRootUnavailable: true };
  report.runtime = runtime;
  await fs.writeFile(path.join(output, 'testcases.rpy'), tests);
  try {
    const built = await buildProject({ project: saved, projectDir, sdkRoot: sdk, outputDir: game, development: false });
    await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
    assert.ok(built.ok, built.log.slice(-4000) + JSON.stringify(built.diagnostics));
    const copied: Record<string, string> = {};
    for (const sourceAsset of saved.assets) for (const relative of assetFiles(sourceAsset)) {
      const sourceFile = assetSourcePath(projectDir, sourceAsset, relative), destination = containedStoragePath(game, path.join(game, 'game', relative));
      containedStoragePath(scratch, await fs.realpath(sourceFile));
      assert.equal(await storageDigest(destination), await storageDigest(sourceFile), '生成游戏必须从新库复制实际引用文件：' + relative);
      copied[relative] = await storageDigest(destination);
    }
    assert.equal(copied[restoredAsset.path], imageHash); assert.equal(extensionMediaDigest(restoredAsset.path), imageHash);
    const exportedPicture = PNG.sync.read(await fs.readFile(containedStoragePath(game, path.join(game, 'game', restoredAsset.path))));
    assert.deepEqual({ width: exportedPicture.width, height: exportedPicture.height }, storageImageSize);
    const buildManifest = JSON.parse(await fs.readFile(path.join(game, 'build-manifest.json'), 'utf8'));
    assert.equal(buildManifest.projectId, saved.id); assert.equal(buildManifest.schemaVersion, 10); assert.equal(buildManifest.runtimeVersion, '8.5.3');
    assert.ok(buildManifest.assets.some((item: { id: string; path: string }) => item.id === assetId && item.path === restoredAsset.path));
    assert.deepEqual(buildManifest.assets.map((item: { id: string }) => item.id).sort(), saved.assets.map(item => item.id).sort());
    const credits = await fs.readFile(path.join(game, 'SAMPLE-CREDITS.md'), 'utf8');
    for (const value of [storageMetadata.id, storageMetadata.name, storageMetadata.author, storageMetadata.license]) assert.ok(credits.includes(value));
    await fs.writeFile(path.join(output, 'build-manifest.json'), JSON.stringify(buildManifest, null, 2));
    await fs.writeFile(path.join(output, 'SAMPLE-CREDITS.md'), credits);
    runtime.manifest = buildManifest; runtime.copiedFiles = copied; runtime.sourceImageSize = storageImageSize;
    await assertSourcesUntouched();
    record('旧库不可访问时游戏生成成功，新库图片复制哈希与原稿一致，格式 10 manifest 和来源许可均保留。');
    await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests);
    const native = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir, timeoutMs: 120_000, env: { RENPY_RENDERER: 'gl2' } });
    await fs.writeFile(path.join(output, 'runtime.log'), native.log);
    recordFlowNativeResult(runtime, tests, native, 1);
  } finally {
    await preserveRenpyScreenshots(game, captures);
    for (const name of ['library-page-ready.png', 'library-page.png']) {
      const screenshot = await findScreenshot(captures, name).catch(error => { if (error.code !== 'ENOENT') throw error; return undefined; });
      if (screenshot) screenshots.push(path.relative(output, screenshot));
    }
    for (const name of ['log.txt', 'traceback.txt', 'errors.txt', 'test-report.html']) {
      await fs.copyFile(path.join(game, name), path.join(output, name)).catch(error => { if (error.code !== 'ENOENT') throw error; });
    }
    for (const name of ['story.rpy', 'screens.rpy']) {
      await fs.copyFile(path.join(game, 'game', name), path.join(output, name)).catch(error => { if (error.code !== 'ENOENT') throw error; });
    }
  }
  const screenshot = await findScreenshot(captures, 'library-page.png'); assert.ok(screenshot, '实际运行必须留下新库页面截图。');
  const trace = JSON.parse(await fs.readFile(path.join(output, 'traces/location-page.json'), 'utf8')).values;
  samePath(trace.savedir, savedir); assert.equal(trace.image_hash, imageHash); assert.equal(trace.background, true);
  assert.equal(trace.text, text.text); assert.equal(trace.dialogue, passage.lines[0].text);
  runtime.trace = trace; runtime.pixels = screenshotPixels(PNG.sync.read(await fs.readFile(screenshot)), saved, image);
  await assert.rejects(fs.lstat(defaultRoot), { code: 'ENOENT' }); await assertSourcesUntouched();
  record('真实引擎核对固定文字、当前台词、图片尺寸与哈希、三处像素和私有存档，运行全程不依赖旧库。');
  report.status = 'passed'; phase = '完成';
} catch (error) {
  report.status = 'failed'; report.error = error instanceof Error ? error.stack ?? error.message : String(error); console.error(report.error); process.exitCode = 1;
} finally {
  releaseResolver?.();
  if (previousEnvironment.saves === undefined) delete process.env.RENPY_PATH_TO_SAVES; else process.env.RENPY_PATH_TO_SAVES = previousEnvironment.saves;
  if (previousEnvironment.userData === undefined) delete process.env.VNS_USER_DATA; else process.env.VNS_USER_DATA = previousEnvironment.userData;
  if (previousEnvironment.contentRoot === undefined) delete process.env.VNS_CONTENT_ROOT; else process.env.VNS_CONTENT_ROOT = previousEnvironment.contentRoot;
  try { const cleanup = await cleanScratch(); report.cleanup = cleanup; if (cleanup.errors.length) { report.status = 'failed'; process.exitCode = 1; } }
  catch (error) { report.status = 'failed'; report.cleanupError = String(error); process.exitCode = 1; }
  report.phase = phase; report.validationCommand = 'corepack pnpm exec tsx scripts/verify-extension-library-location-runtime.ts';
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(path.join(output, 'report.json'));
}
