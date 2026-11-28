import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintNodeValuePins } from '../src/core/blueprint';
import { addGameDataParameter } from '../src/core/game-data';
import { createProject } from '../src/core/model';
import { createUiEventGraph, ensureUiClickEvent } from '../src/core/ui-logic';
import { readExtensionFolder } from '../src/desktop/extension-library';
import { parseProject, saveProject } from '../src/desktop/project-store';
import { pythonLiteral } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { isolateRenpySaves } from './lib/renpy-saves';
import { preserveRenpyScreenshots } from './lib/text-typography';
import { uiImageFixturePng } from './lib/ui-image-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (installedExecutable) throw new Error('验收需要当前源码的开发构建。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const sdk = process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime');
const output = path.join(root, 'artifacts/stage-viewport-2026-11-25/binding-contract', new Date().toISOString().replaceAll(':', '-') + '-' + process.pid);
const scratch = path.join(output, 'scratch'), authorDir = path.join(scratch, 'author'), workDir = path.join(scratch, 'reader'), packages = path.join(scratch, 'packages');
const workFile = path.join(workDir, 'project.vns.json'), previousSaves = process.env.RENPY_PATH_TO_SAVES;
const report: Record<string, unknown> = { status: 'running' }, pageErrors: string[] = [];
const packageName = '换图与通关标记', line = '这是接收作品里的台词。';
let app: ElectronApplication | undefined, page: Page | undefined;

function authorWork() {
  const project = createProject('参数包的制作工程');
  project.assets.push({ id: 'private_picture', name: '作者私用默认图', kind: 'image', path: 'assets/author-only.png', width: 64, height: 32 });
  project.variables.push(
    { id: 'incoming', name: '换入图片', type: 'asset', assetKind: 'image', initial: 'private_picture', persistent: false },
    { id: 'displayed', name: '正在显示的图片', type: 'asset', assetKind: 'image', initial: 'private_picture', persistent: true },
    { id: 'completed', name: '记录通关', type: 'boolean', initial: true, persistent: false },
    { id: 'show_name', name: '显示名牌', type: 'boolean', initial: false, persistent: false },
  );
  project.ui.pages = { say: { layout: 'custom' } };
  const geometry = { page: 'say' as const, x: .1, y: .1, width: .26, height: .15 };
  project.ui.components.push(
    { ...geometry, id: 'body', kind: 'text', name: '台词', binding: 'dialogue', text: '', y: .72, width: .8 },
    { ...geometry, id: 'label', kind: 'text', name: '名牌', binding: 'speaker', text: '', y: .55, visibleWhen: { kind: 'compare', variableId: 'show_name', operator: 'eq', value: true } },
    { ...geometry, id: 'picture', kind: 'image', name: '作品画面', text: '', assetParameterId: 'displayed' },
    { ...geometry, id: 'apply_picture', kind: 'button', name: '换图并记录', text: '换图并记录', x: .56 },
  );
  const graph = createUiEventGraph(project, 'ui:say', '对话页'), click = ensureUiClickEvent(project, graph, 'apply_picture', 'ui:say');
  const read = blueprintNodeDefaults('getVariable'), writeImage = blueprintNodeDefaults('setVariable'), writeFlag = blueprintNodeDefaults('setVariable');
  Object.assign(read.properties, { scope: 'project', variableId: 'incoming' });
  Object.assign(writeImage.properties, { scope: 'player', variableId: 'displayed' });
  Object.assign(writeFlag.properties, { scope: 'project', variableId: 'completed', value: true });
  graph.nodes.push(read, writeImage, writeFlag);
  for (const node of [read, writeImage, writeFlag]) synchronizeBlueprintNodeValuePins(project, graph, node);
  for (const [from, outputPin, to, inputPin] of [[click, 'exec', writeImage, 'exec_in'], [read, 'value', writeImage, 'value'], [writeImage, 'exec_out', writeFlag, 'exec_in']] as const) {
    assert.equal(connectBlueprintPins(graph, from.id, outputPin, to.id, inputPin), undefined);
  }
  return project;
}

function readerWork() {
  const project = createProject('参数包的接收作品');
  project.id = 'qa_binding_receiver';
  project.characters.push({ id: 'reader_actor', name: '接收作品角色', color: '#ffffff', expressions: [] });
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage?.kind === 'passage');
  passage.lines = [{ id: 'reader_line', speakerId: 'reader_actor', text: line, actions: [] }];
  for (const id of ['first_image', 'second_image']) project.assets.push({ id, name: id, kind: 'image', path: `assets/${id}.png`, width: 64, height: 32 });
  project.variables.push(
    { id: 'reader_pick', name: '本机选图', type: 'asset', assetKind: 'image', persistent: true, initial: 'second_image' },
    { id: 'reader_view', name: '本局画面', type: 'asset', assetKind: 'image', persistent: false, initial: 'first_image' },
    { id: 'reader_done', name: '通关记录', type: 'boolean', persistent: true, initial: false },
    { id: 'reader_audio', name: '音乐', type: 'asset', assetKind: 'audio', persistent: false, initial: '' },
    { id: 'reader_text', name: '文字', type: 'string', persistent: false, initial: '' },
  );
  const speakerFlag = addGameDataParameter(project, 'hasSpeaker');
  return { project, speakerFlag };
}

async function openEditor(projectFile: string, profile: string, title: string) {
  app = await launchDesktopFixture({ root, projectFile, profile: path.join(scratch, profile) });
  page = await app.firstWindow(); page.setDefaultTimeout(12_000);
  page.on('pageerror', error => pageErrors.push(error.message));
  await expect(page.locator('.project-title strong')).toHaveText(title, { timeout: 45_000 });
  assert.equal(fileURLToPath(page.url()), path.join(root, 'dist/index.html'));
  await page.getByRole('button', { name: '扩展', exact: true }).click();
  return page.getByRole('dialog', { name: '扩展', exact: true });
}

async function closeEditor() {
  if (!app) return;
  const child = app.process();
  await app.close();
  await expect.poll(() => child.exitCode !== null || child.signalCode !== null).toBe(true);
  app = undefined; page = undefined;
}
const chooseFile = (name: string) => app!.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, name);

function gameTest(picture: string, button: string, label: string, gameData: string) {
  return `init 1000 python:
    def qa_shown(image):
        return (vn_ui_get(${pythonLiteral(picture)}, "imageStatus") == "loaded" and vn_ui_get(${pythonLiteral(picture)}, "imageSource") == image
            and vn_ui_get(${pythonLiteral(picture)}, "imageSourceWidth") == 64 and vn_ui_get(${pythonLiteral(picture)}, "imageSourceHeight") == 32)

    def qa_blocks_game_write():
        try:
            vn_parameter_set(${pythonLiteral(gameData)}, False, False)
        except Exception as problem:
            return "只能读取" in str(problem)
        return False

testsuite global:
    before testcase:
        $ _test.timeout = 20.0
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
        $ preferences.afm_enable = False
    teardown:
        exit

testcase receiving_work_supplies_values_and_lifetimes:
    pause until screen "main_menu"
    click id "vn_main_start"
    pause until ${pythonLiteral(line)}
    pause until eval (qa_shown("first_image"))
    assert eval (persistent.vn_var_reader_done is False and vn_var_reader_view == "first_image" and persistent.vn_var_reader_pick == "second_image")
    assert eval (renpy.get_widget("say", ${pythonLiteral('vn_component_' + label)}) is not None and vn_parameter_get(${pythonLiteral(gameData)}) is True)
    $ qa_write_refused = qa_blocks_game_write()
    assert eval (qa_write_refused and vn_parameter_get(${pythonLiteral(gameData)}) is True)
    screenshot "01-work-initial.png"
    click id ${pythonLiteral('vn_component_' + button)} pos (.5, .5)
    pause until eval (qa_shown("second_image"))
    assert eval (persistent.vn_var_reader_done is True and vn_var_reader_view == "second_image" and persistent.vn_var_reader_pick == "second_image")
    assert ${pythonLiteral(line)}
    screenshot "02-package-wrote.png"
    run MainMenu(confirm=False)
    pause until screen "main_menu"
    click id "vn_main_start"
    pause until ${pythonLiteral(line)}
    pause until eval (qa_shown("first_image"))
    assert eval (persistent.vn_var_reader_done is True and vn_var_reader_view == "first_image" and persistent.vn_var_reader_pick == "second_image")
    screenshot "03-new-game.png"
`;
}

try {
  await fs.mkdir(packages, { recursive: true });
  await isolateRenpySaves(scratch);
  const author = authorWork(), reader = readerWork(), authorFile = path.join(authorDir, 'project.vns.json');
  for (const directory of [authorDir, workDir]) await fs.mkdir(path.join(directory, 'assets'), { recursive: true });
  await fs.writeFile(path.join(authorDir, 'assets/author-only.png'), uiImageFixturePng());
  await fs.writeFile(path.join(workDir, 'assets/first_image.png'), uiImageFixturePng());
  await fs.writeFile(path.join(workDir, 'assets/second_image.png'), uiImageFixturePng(true));
  await saveProject(authorFile, author); await saveProject(workFile, reader.project);

  const authorManager = await openEditor(authorFile, 'author-profile', author.name);
  await authorManager.getByRole('button', { name: '制作扩展…' }).click();
  const form = page!.getByRole('dialog', { name: '制作扩展', exact: true });
  await form.getByRole('checkbox', { name: /对话页/ }).check();
  for (const [label, value] of [['扩展名称', packageName], ['作者', '隔离验收'], ['许可', '仅限本机测试']]) await form.getByLabel(label, { exact: true }).fill(value);
  await form.getByRole('button', { name: '检查内容' }).click();
  const preview = form.getByRole('region', { name: '导出预览' });
  await expect(preview).toContainText('记录通关（开关，可读写）');
  await expect(preview).toContainText('换入图片（图片，只读）');
  await page!.screenshot({ path: path.join(output, 'author-preview.png') });
  await chooseFile(packages); await form.getByRole('button', { name: '选择文件夹并保存' }).click();
  await expect(form.getByRole('heading', { name: '扩展已保存' })).toBeVisible();
  await closeEditor();

  const folders = await fs.readdir(packages); assert.equal(folders.length, 1);
  const folder = path.join(packages, folders[0]), source = await readExtensionFolder(folder);
  assert.deepEqual(Object.fromEntries(source.manifest.bindings.map(item => [item.id, [item.type, item.access]])), {
    incoming: ['image', 'read'], displayed: ['image', 'readWrite'], completed: ['boolean', 'readWrite'], show_name: ['boolean', 'read'],
  });
  assert.deepEqual(source.manifest.files, []); assert.deepEqual(source.project.assets, []);
  assert.deepEqual(source.project.variables.filter(variable => variable.type === 'asset').map(variable => variable.initial), ['', '']);
  report.export = { bindings: source.manifest.bindings, files: source.manifest.files };

  const manager = await openEditor(workFile, 'reader-profile', reader.project.name);
  const initial = await fs.readFile(workFile), review = manager.getByRole('region', { name: '影响预览' });
  await chooseFile(path.join(folder, 'extension.vns.json')); await manager.getByRole('button', { name: '选择本地扩展…' }).click();
  await manager.locator(`[data-extension-id="${source.manifest.id}"]`).click();
  const selector = (name: string) => manager.getByLabel('作品参数：' + name, { exact: true });
  const values = (name: string) => selector(name).locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value).filter(Boolean).sort());
  assert.deepEqual(await values('记录通关'), ['reader_done']);
  assert.deepEqual(await values('显示名牌'), ['reader_done', reader.speakerFlag].sort());
  for (const name of ['换入图片', '正在显示的图片']) assert.deepEqual(await values(name), ['reader_pick', 'reader_view']);
  await manager.getByRole('button', { name: '添加到项目' }).click();
  await expect(review.getByRole('button', { name: '确认添加' })).toBeDisabled();
  await review.getByRole('button', { name: '取消' }).click();
  const choices = { incoming: 'reader_pick', displayed: 'reader_view', completed: 'reader_done', show_name: reader.speakerFlag };
  for (const binding of source.manifest.bindings) await selector(binding.name).selectOption(choices[binding.id as keyof typeof choices]);
  await manager.getByRole('button', { name: '添加到项目' }).click();
  await expect(review).toContainText(/读写作品参数：记录通关.*通关记录.*跨周目/);
  await expect(review).toContainText(/读取作品参数：显示名牌.*有说话人/);
  await page!.screenshot({ path: path.join(output, 'install-preview.png') });
  assert.deepEqual(await fs.readFile(workFile), initial);
  await review.getByRole('button', { name: '确认添加' }).click();
  await manager.getByRole('button', { name: '用作对话页' }).click();
  await review.getByRole('button', { name: '确认采用' }).click(); await expect(review).toBeHidden();
  await closeEditor(); assert.deepEqual(pageErrors, []);
  const adopted = parseProject(JSON.parse(await fs.readFile(workFile, 'utf8'))).project;
  const baseline = parseProject(JSON.parse(initial.toString('utf8'))).project;
  assert.deepEqual(adopted.variables, baseline.variables); assert.deepEqual(adopted.assets, baseline.assets);
  const installed = adopted.extensions?.installed.find(row => row.id === source.manifest.id);
  assert.ok(installed); assert.deepEqual(installed.bindings, choices);
  report.desktop = { choices, unchangedParameters: baseline.variables.length, unchangedAssets: baseline.assets.length };

  const game = path.join(scratch, 'game'), id = (name: string) => { const value = installed.idMap['page_say/control/' + name]; assert.ok(value); return value; };
  const built = await buildProject({ project: adopted, projectDir: workDir, outputDir: game, sdkRoot: sdk, development: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics));
  assert.equal(built.ok, true, `构建失败：${built.log.slice(-2000)} ${JSON.stringify(built.diagnostics)}`);
  const tests = gameTest(id('picture'), id('apply_picture'), id('label'), reader.speakerFlag);
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests); await fs.writeFile(path.join(output, 'testcases.rpy'), tests);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: path.join(scratch, 'saves'), timeoutMs: 150_000, env: { RENPY_RENDERER: 'gl2' } });
  await fs.writeFile(path.join(output, 'runtime.log'), result.log); await preserveRenpyScreenshots(game, path.join(output, 'screenshots'));
  assert.equal(result.code, 0, result.log.slice(-5000)); assert.match(result.log, /Test cases\s*:\s*1\s*\|\s*1 passed/);
  const assertions = tests.split('\n').filter(row => row.startsWith('    assert ')).length;
  assert.match(result.log, new RegExp(`Assertions\\s*:\\s*${assertions}\\s*\\|\\s*${assertions} passed`));
  const screenshots = (await fs.readdir(path.join(output, 'screenshots'))).filter(name => name.endsWith('.png')).sort();
  assert.deepEqual(screenshots, ['01-work-initial.png', '02-package-wrote.png', '03-new-game.png']);
  report.runtime = { cases: 1, assertions, screenshots }; report.status = 'passed';
} catch (error) {
  report.error = error instanceof Error ? error.stack : String(error); report.status = 'failed'; process.exitCode = 1;
  if (page && !page.isClosed()) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => undefined);
} finally {
  if (previousSaves === undefined) delete process.env.RENPY_PATH_TO_SAVES; else process.env.RENPY_PATH_TO_SAVES = previousSaves;
  try { await closeEditor(); } catch (error) { report.closeError = String(error); report.status = 'failed'; process.exitCode = 1; }
  const cleanup = await cleanVerificationDirectories(output, ['scratch']);
  if (cleanup.errors.length) { report.status = 'failed'; process.exitCode = 1; }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ ...report, pageErrors, cleanup }, null, 2));
  if (report.error) console.error(report.error);
  console.log(path.join(output, 'report.json'));
}
