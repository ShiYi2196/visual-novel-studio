/**
 * The bundled template's whole interface as a package: written out as a real
 * folder, added to an empty work on disk, adopted page by page and started in
 * Ren'Py. Shows that an interface made in the editor can leave its work and be
 * used by another without the editor knowing which game it belongs to.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { shareableBlueprints, shareablePages } from '../src/core/extension-authoring';
import { isExtensionMediaPath, packageContents } from '../src/core/extension-package';
import { visiblePage } from '../src/core/extension-pages';
import { planExtension } from '../src/core/extensions';
import { assetFiles, createProject, type Project } from '../src/core/model';
import { validateProject } from '../src/core/validate';
import { exportExtension } from '../src/desktop/extension-export';
import { ExtensionLibrary, readExtensionFolder, verifyProjectExtensionMedia } from '../src/desktop/extension-library';
import { parseProject, saveProject } from '../src/desktop/project-store';
import { pythonLiteral } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { isolateRenpySaves } from './lib/renpy-saves';
import { preserveRenpyScreenshots } from './lib/text-typography';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const templateRoot = path.resolve(process.env.VNS_PACKAGE_SOURCE ?? path.join(root, 'resources/templates/aihong'));
const sdk = process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime');
const parent = path.join(root, 'artifacts/package-foundation-2026-11-23/template-package');
await fs.mkdir(parent, { recursive: true });
const output = await fs.mkdtemp(path.join(parent, 'run-'));
const scratch = path.join(output, 'scratch');
const previousSaves = process.env.RENPY_PATH_TO_SAVES;
const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const checks: string[] = [];
const report: Record<string, unknown> = { status: 'running', source: templateRoot, sdk, output };
const record = (message: string) => { checks.push(message); console.log(`PASS ${checks.length}: ${message}`); };
const errors = (project: Project) => validateProject(project).filter(issue => issue.severity === 'error').map(issue => issue.message);
async function folderBytes(directory: string): Promise<number> {
  let total = 0;
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) total += entry.isDirectory() ? await folderBytes(path.join(directory, entry.name)) : (await fs.stat(path.join(directory, entry.name))).size;
  return total;
}

try {
  await fs.mkdir(scratch, { recursive: true });
  await isolateRenpySaves(path.join(scratch, 'renpy-saves'));
  // The source work is only read.
  const sourceFile = path.join(templateRoot, 'project.vns.json'), sourceBytes = await fs.readFile(sourceFile);
  const template = parseProject(JSON.parse(sourceBytes.toString('utf8'))).project;
  const pages = shareablePages(template), graphs = shareableBlueprints(template);
  assert.ok(pages.length, 'the source work has no page with a layout of its own');
  const metadata = { id: 'verification.whole-interface', name: '整套界面（验收用）', version: '1.0.0', author: '叙事工坊验收', license: '仅用于本机验收，不分发', description: '从一份作品整套导出的界面和蓝图。' };

  let started = performance.now();
  const packageParent = path.join(scratch, 'package');
  await fs.mkdir(packageParent);
  const folder = await exportExtension(template, templateRoot, packageParent, { pages: pages.map(page => page.slot), blueprints: graphs.map(graph => graph.id) }, metadata);
  const exportMs = Math.round(performance.now() - started);
  const source = await readExtensionFolder(folder);
  assert.deepEqual(packageContents(source).problems, []);
  const fileKinds: Record<string, number> = {};
  for (const file of source.manifest.files) fileKinds[path.extname(file.path)] = (fileKinds[path.extname(file.path)] ?? 0) + 1;
  const size = Math.round(await folderBytes(folder) / 1048576);
  assert.equal(sha256(await fs.readFile(sourceFile)), sha256(sourceBytes));
  report.package = { pages: pages.map(page => page.name), blueprints: graphs.map(graph => graph.name), assets: source.project.assets.length, files: source.manifest.files.length, fileKinds, megabytes: size, exportMs,
    bindings: source.manifest.bindings.map(binding => binding.name) };
  record(`整套界面导出为一个扩展文件夹：${pages.length} 个页面、${graphs.length} 张蓝图、${source.project.assets.length} 项素材（${source.manifest.files.length} 个文件，约 ${size} MB）；重新读取校验无问题，来源作品文件未被改动。`);

  started = performance.now();
  const library = new ExtensionLibrary(path.join(scratch, 'library'), path.join(scratch, 'no-bundled'));
  const added = await library.add(path.join(folder, 'extension.vns.json'));
  const fromLibrary = await library.source(added.id, added.version);
  const workRoot = path.join(scratch, 'work'), workFile = path.join(workRoot, 'project.vns.json');
  const blank = createProject('空白作品：试装整套界面');
  blank.variables.push({ id: 'own_number', name: '作品自己的数值', type: 'number', initial: 1, persistent: false },
    { id: 'own_switch', name: '作品自己的开关', type: 'boolean', initial: false, persistent: false }, { id: 'own_text', name: '作品自己的文字', type: 'string', initial: '', persistent: false });
  for (const assetKind of ['image', 'audio', 'video'] as const) blank.variables.push({ id: `own_${assetKind}`, name: `作品素材 ${assetKind}`, type: 'asset', assetKind, initial: '', persistent: false });
  const passage = blank.nodes.find(node => node.kind === 'passage');
  assert.ok(passage?.kind === 'passage');
  passage.lines[0].text = '这是另一部作品自己的第一句台词。';
  let work = (await saveProject(workFile, blank)).project;
  const before = errors(work), pristine = structuredClone(work);
  const own = { number: 'own_number', boolean: 'own_switch', string: 'own_text', image: 'own_image', audio: 'own_audio', video: 'own_video' } as const;
  const plan = planExtension(work, { kind: 'install', packageId: added.id, bindings: Object.fromEntries(added.bindings.map(binding => [binding.id, own[binding.type]])) }, fromLibrary);
  assert.equal(plan.canApply, true, plan.problems.join('；'));
  assert.ok(plan.candidate);
  const media = new Set(plan.candidate.assets.flatMap(assetFiles).filter(isExtensionMediaPath));
  await library.prepare(added, workRoot, media);
  work = (await saveProject(workFile, plan.candidate)).project;
  await verifyProjectExtensionMedia(workRoot, media);
  const installMs = Math.round(performance.now() - started);
  assert.equal(work.assets.length, source.project.assets.length);
  assert.equal(media.size, source.manifest.files.length);
  assert.ok(work.assets.every(asset => assetFiles(asset).every(isExtensionMediaPath)));
  for (const page of pages) assert.deepEqual(visiblePage(work, 'base', page.slot), visiblePage(pristine, 'base', page.slot), `${page.name} changed before it was adopted`);
  report.install = { files: media.size, installMs };
  record(`加入本机扩展库并添加到空白作品：${media.size} 个素材文件按内容哈希复制进作品并逐个校验；此时作品的页面没有变化。`);

  const offered = added.provides.filter(item => item.kind === 'page');
  for (const page of offered) {
    const step = planExtension(work, { kind: 'adopt', packageId: added.id, resourceId: page.id });
    assert.equal(step.canApply, true, `${page.name}：${step.problems.join('；')}`);
    assert.ok(step.candidate);
    work = step.candidate;
  }
  work = (await saveProject(workFile, work)).project;
  assert.deepEqual(errors(work).filter(message => !before.includes(message)), []);
  // Each page is the source's page exactly, once the identities the work gave its copies are read back.
  const given = new Map(Object.entries(work.extensions!.installed[0].idMap).map(([key, id]) => [id, key.slice(key.lastIndexOf('/') + 1)]));
  const plain = (value: unknown, names?: Map<string, string>) => JSON.parse(JSON.stringify(value), (_key, item) => typeof item === 'string' ? names?.get(item) ?? item : item);
  for (const page of offered) if (page.kind === 'page') {
    assert.deepEqual(plain(visiblePage(work, 'base', page.slot).components, given), plain(visiblePage(template, template.ui.activeInstanceId ?? 'base', page.slot).components), page.name);
  }
  record(`逐页采用全部 ${offered.length} 个页面并保存：没有新增校验错误，每一页的控件与来源作品逐项相同（只有编号换成了作品自己的）。`);

  // The game: the title and dialogue pages are the package's, the story is the work's own.
  const game = path.join(scratch, 'game'), savedir = path.join(scratch, 'saves');
  started = performance.now();
  const built = await buildProject({ project: work, projectDir: workRoot, sdkRoot: sdk, outputDir: game, development: true });
  assert.equal(built.ok, true, `Ren'Py build failed: ${built.log} ${JSON.stringify(built.diagnostics).slice(0, 3000)}`);
  const buildMs = Math.round(performance.now() - started);
  const titleArt = visiblePage(work, 'base', 'main').components.find(component => component.kind === 'image' && !!component.assetId);
  const body = visiblePage(work, 'base', 'say').components.find(component => component.binding === 'dialogue');
  assert.ok(titleArt && body, 'the source work needs a title page with a picture and a dialogue page of its own');
  const q = pythonLiteral;
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), [
    'testsuite global:',
    '    before testcase:',
    '        $ _test.timeout = 40.0',
    '        $ _test.screenshot_directory = "tests/screenshots"',
    '        $ preferences.text_cps = 0',
    '    teardown:',
    '        exit',
    '',
    'testcase package_pages:',
    '    pause until screen "main_menu"',
    `    assert eval renpy.get_widget("main_menu", ${q('vn_component_' + titleArt.id)}) is not None`,
    '    pause 2.0',
    '    screenshot "title.png"',
    '    run Start()',
    '    pause until screen "say"',
    `    assert eval renpy.get_widget("say", ${q('vn_component_' + body.id)}) is not None`,
    `    pause until ${q(passage.lines[0].text)}`,
    '    pause 1.2',
    '    screenshot "dialogue.png"',
    '',
  ].join('\n'));
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir, timeoutMs: 240_000, env: { RENPY_RENDERER: 'gl2' } });
  await fs.writeFile(path.join(output, 'runtime.log'), result.log);
  await preserveRenpyScreenshots(game, path.join(output, 'screenshots'));
  assert.equal(result.code, 0, result.log.slice(-6000));
  assert.equal(Number(result.log.match(/Test cases\s*:\s*\d+\s*\|\s*(\d+) passed/)?.[1]), 1);
  const screenshots = (await fs.readdir(path.join(output, 'screenshots'))).filter(name => name.endsWith('.png')).sort();
  assert.deepEqual(screenshots, ['dialogue.png', 'title.png']);
  report.runtime = { buildMs, cases: 1, assertions: Number(result.log.match(/Assertions\s*:\s*\d+\s*\|\s*(\d+) passed/)?.[1]), screenshots };
  record('生成游戏并在 Ren\'Py 中启动：标题页和对话页显示的是扩展里的控件，台词是空白作品自己的。');

  // Giving it all back leaves the work as it was.
  for (const page of offered) {
    const step = planExtension(work, { kind: 'restore', packageId: added.id, resourceId: page.id });
    assert.equal(step.canApply, true, step.problems.join('；'));
    work = step.candidate!;
  }
  const removal = planExtension(work, { kind: 'remove', packageId: added.id });
  assert.equal(removal.canApply, true, removal.problems.join('；'));
  const left = (await saveProject(workFile, removal.candidate!)).project;
  // A work that has used an extension keeps the newer file format; nothing else of the package remains.
  assert.deepEqual({ ...left, schemaVersion: pristine.schemaVersion }, pristine);
  record('逐页恢复后移除扩展：作品回到添加前的内容。');
  report.status = 'passed';
} catch (error) {
  report.status = 'failed';
  report.error = error instanceof Error ? error.stack ?? error.message : String(error);
  process.exitCode = 1;
} finally {
  if (previousSaves === undefined) delete process.env.RENPY_PATH_TO_SAVES;
  else process.env.RENPY_PATH_TO_SAVES = previousSaves;
  const cleanup = await cleanVerificationDirectories(output, ['scratch']);
  report.cleanup = cleanup;
  report.checks = checks;
  if (cleanup.errors.length) { report.status = 'failed'; process.exitCode = 1; }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(path.join(output, 'report.json'));
}
