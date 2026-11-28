import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { assetFiles, effectiveUiComponents } from '../src/core/model';
import { planExtension, type ExtensionPlan } from '../src/core/extensions';
import { isExtensionMediaPath } from '../src/core/extension-package';
import { createExtensionDevelopmentCopy } from '../src/desktop/extension-development';
import { ExtensionLibrary } from '../src/desktop/extension-library';
import { exportExtension } from '../src/desktop/extension-export';
import { assetSourcePath, loadProject, saveProject } from '../src/desktop/project-store';
import { pythonLiteral } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { containedStoragePath, createStorageFixture, storageDigest, storageIds, storageMetadata, storageNames, storageTreeHashes } from './lib/extension-storage-fixture';
import { isolateRenpySaves } from './lib/renpy-saves';
import { findScreenshot, preserveRenpyScreenshots } from './lib/text-typography';

if (process.env.VNS_INSTALLED_EXE) throw new Error('开发副本验收只使用隔离的源码开发版。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const parent = path.join(root, 'artifacts/extension-development-2026-11-25/runtime');
await fs.mkdir(parent, { recursive: true });
const output = await fs.mkdtemp(path.join(parent, 'run-'));
assert.equal((await fs.realpath(output)).toLowerCase(), output.toLowerCase());
const scratch = path.join(output, 'scratch'), game = path.join(scratch, 'game'), savedir = path.join(scratch, 'saves');
const screenshots = path.join(output, 'screenshots'), sdk = path.resolve(process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime'));
const previousSaves = process.env.RENPY_PATH_TO_SAVES;
const checks: string[] = [], report: Record<string, unknown> = { status: 'running', output, checks };
let release: (() => void) | undefined;
const candidate = (plan: ExtensionPlan) => { assert.ok(plan.canApply && plan.candidate, plan.problems.join('\n')); return plan.candidate; };
const record = (text: string) => { checks.push(text); console.log('通过：' + text); };

try {
  const fixture = await createStorageFixture(scratch);
  report.saveRoot = await isolateRenpySaves(scratch);
  const library = new ExtensionLibrary(path.join(scratch, 'cache'), path.join(scratch, 'bundled'));
  const manifest = await library.add(path.join(fixture.folder, 'extension.vns.json'));
  const originalDirectory = await library.getDirectory(manifest.id, manifest.version);
  const originalHashes = await storageTreeHashes(originalDirectory), sourceHashes = await storageTreeHashes(fixture.folder);
  const copies = path.join(scratch, 'copies'); await fs.mkdir(copies);
  const copy = await createExtensionDevelopmentCopy(library, manifest, copies);
  const opened = (await loadProject(copy.projectFile)).project;
  assert.ok(opened.assets.every(asset => !isExtensionMediaPath(asset.path)));
  assert.notEqual(opened.id, fixture.source.project.id);
  const text = opened.ui.components.find(item => item.id === storageIds.text); assert.ok(text);
  text.text = '开发副本中修改后发行的页面';
  const asset = opened.assets.find(item => item.id === storageIds.asset); assert.ok(asset);
  const image = PNG.sync.read(await fs.readFile(assetSourcePath(copy.directory, asset)));
  for (let offset = 0; offset < image.data.length; offset += 4) image.data.set([34, 174, 212, 255], offset);
  await fs.writeFile(assetSourcePath(copy.directory, asset), PNG.sync.write(image));
  const editedHash = await storageDigest(assetSourcePath(copy.directory, asset));
  const saved = (await saveProject(copy.projectFile, opened)).project;
  const nextFolder = await exportExtension(saved, copy.directory, path.join(scratch, 'packages'), { pages: ['say'], blueprints: [storageIds.graph] }, { ...storageMetadata, version: '1.0.1', author: '开发副本的维护者' });
  assert.deepEqual(await storageTreeHashes(originalDirectory), originalHashes);
  assert.deepEqual(await storageTreeHashes(fixture.folder), sourceHashes);
  record('从缓存建立独立工程，实际改文字与图片并保存，再制作同编号的新版本；原包与缓存哈希不变。');
  const nextManifest = await library.add(path.join(nextFolder, 'extension.vns.json'));
  const source = await library.source(manifest.id, manifest.version);
  let project = candidate(planExtension(fixture.recipient, { kind: 'install', packageId: manifest.id }, source));
  const pageResource = manifest.provides.find(item => item.kind === 'page'); assert.ok(pageResource);
  project = candidate(planExtension(project, { kind: 'adopt', packageId: manifest.id, resourceId: pageResource.id }));
  project = candidate(planExtension(project, { kind: 'install', packageId: manifest.id }, await library.source(nextManifest.id, nextManifest.version)));
  const passage = project.nodes.find(item => item.kind === 'passage'); assert.ok(passage?.kind === 'passage');
  passage.lines[0].actions.push({ kind: 'background', assetId: 'storage_project_picture', transition: 'none' });
  const components = effectiveUiComponents(project.ui);
  const installedText = components.find(item => item.name === storageNames.text), installedImage = components.find(item => item.name === storageNames.image);
  const dialogue = components.find(item => item.binding === 'dialogue'); assert.ok(installedText && installedImage && dialogue);
  assert.equal(installedText.text, text.text);
  const installedAsset = project.assets.find(item => item.id === installedImage.assetId); assert.ok(installedAsset);
  await library.prepareShared(nextManifest, new Set(project.assets.flatMap(assetFiles).filter(isExtensionMediaPath)));
  release = await library.enableSharedMedia();
  project = (await saveProject(fixture.recipientFile, project)).project;
  const built = await buildProject({ project, projectDir: path.dirname(fixture.recipientFile), sdkRoot: sdk, outputDir: game, development: false });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics));
  assert.ok(built.ok, built.log + JSON.stringify(built.diagnostics));
  assert.equal(await storageDigest(path.join(game, 'game', installedAsset.path)), editedHash);
  const credits = await fs.readFile(path.join(game, 'SAMPLE-CREDITS.md'), 'utf8');
  for (const value of [storageMetadata.author, storageMetadata.license, '开发副本的维护者']) assert.ok(credits.includes(value), value);
  await fs.writeFile(path.join(output, 'SAMPLE-CREDITS.md'), credits);
  await fs.copyFile(path.join(game, 'build-manifest.json'), path.join(output, 'build-manifest.json'));
  record('接收作品从旧版本更新后实际采用新版文字与图片；游戏构建保留原作者和新作者许可记录。');
  const quote = pythonLiteral, textId = 'vn_component_' + installedText.id, dialogueId = 'vn_component_' + dialogue.id, imageId = 'vn_image_' + installedImage.id;
  const tests = `${flowRuntimeTraceSource(output)}
init -999 python:
    import renpy as qa_development_engine
    qa_development_engine.safe_mode_checked = True
init python:
    import hashlib as qa_development_hashlib
    import os as qa_development_os
    def qa_development_hash(filename):
        source = renpy.file(filename)
        try:
            return qa_development_hashlib.sha256(source.read()).hexdigest()
        finally:
            source.close()
    def qa_development_text(widget):
        if widget is None:
            return None
        if isinstance(widget, renpy.text.text.Text):
            return widget.get_all_text().replace("{{", "{")
        return "".join(qa_development_text(child) or "" for child in widget.visit() if child is not None)
testsuite global:
    before testcase:
        $ _test.timeout = 30
        $ _test.transition_timeout = .05
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
    teardown:
        exit
testcase extension_development:
    pause until screen "main_menu"
    click id "vn_main_start" pos (0.5, 0.5)
    pause until screen "say"
    pause until eval vn_current_line == ${quote(passage.lines[0].id)}
    pause .4
    screenshot "development-page-ready.png"
    assert eval config.screen_width == ${project.width} and config.screen_height == ${project.height}
    assert eval vn_line_dialogue["text"] == ${quote(passage.lines[0].text)}
    assert eval vn_ui_get(${quote(installedText.id)}, "text") == ${quote(text.text)}
    assert eval qa_development_text(renpy.get_widget("say", ${quote(textId)})) == ${quote(text.text)}
    assert eval qa_development_text(renpy.get_widget("say", ${quote(dialogueId)})) == ${quote(passage.lines[0].text)}
    assert eval renpy.get_widget("say", ${quote(imageId)}) is not None
    assert eval renpy.loadable(${quote(installedAsset.path)})
    assert eval qa_development_hash(${quote(installedAsset.path)}) == ${quote(editedHash)}
    assert eval qa_development_os.path.normcase(config.savedir) == qa_development_os.path.normcase(${quote(savedir)})
    $ qa_trace("development-page", text=qa_development_text(renpy.get_widget("say", ${quote(textId)})), image_hash=qa_development_hash(${quote(installedAsset.path)}))
    screenshot "development-page.png"
`;
  await fs.mkdir(savedir, { recursive: true });
  await fs.writeFile(path.join(output, 'testcases.rpy'), tests);
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests);
  const runtime: Record<string, unknown> = {}; report.runtime = runtime;
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir, timeoutMs: 120_000, env: { RENPY_RENDERER: 'gl2' } });
  await fs.writeFile(path.join(output, 'runtime.log'), result.log);
  recordFlowNativeResult(runtime, tests, result, 1);
  await preserveRenpyScreenshots(game, screenshots);
  const screenshot = await findScreenshot(screenshots, 'development-page.png'); assert.ok(screenshot);
  const bitmap = PNG.sync.read(await fs.readFile(screenshot));
  const column = Math.floor((installedImage.x + installedImage.width * .5) * bitmap.width), row = Math.floor((installedImage.y + installedImage.height * .5) * bitmap.height);
  const pixel = [...bitmap.data.subarray((row * bitmap.width + column) * 4, (row * bitmap.width + column) * 4 + 3)];
  assert.ok(pixel.every((value, index) => Math.abs(value - [34, 174, 212][index]) <= 8), String(pixel));
  report.pixel = pixel; report.editedHash = editedHash; report.screenshot = path.relative(output, screenshot);
  assert.deepEqual(await storageTreeHashes(originalDirectory), originalHashes);
  assert.deepEqual(await storageTreeHashes(fixture.folder), sourceHashes);
  record('真实 Ren’Py 显示修改后的页面、台词和图片，图片像素与哈希吻合，使用隔离存档。');
  report.status = 'passed';
} catch (error) { report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error); console.error(report.error); process.exitCode = 1; }
finally {
  release?.();
  if (previousSaves === undefined) delete process.env.RENPY_PATH_TO_SAVES; else process.env.RENPY_PATH_TO_SAVES = previousSaves;
  await preserveRenpyScreenshots(game, screenshots).catch(error => { report.screenshotError = String(error); });
  const cleanup: { removed: string[]; errors: string[] } = { removed: [], errors: [] };
  try {
    const target = containedStoragePath(output, scratch);
    assert.equal(target, path.join(output, 'scratch'));
    assert.equal((await fs.realpath(target)).toLowerCase(), target.toLowerCase());
    assert.ok((await fs.lstat(target)).isDirectory() && !(await fs.lstat(target)).isSymbolicLink());
    await fs.rm(target, { recursive: true, force: false, maxRetries: 0 }); cleanup.removed.push(target);
  } catch (error) { cleanup.errors.push(String(error)); report.status = 'failed'; process.exitCode = 1; }
  report.cleanup = cleanup;
  await fs.writeFile(path.join(output, 'cleanup.json'), JSON.stringify(cleanup, null, 2));
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(output);
}
