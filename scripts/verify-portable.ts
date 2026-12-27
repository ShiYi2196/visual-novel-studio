import assert from 'node:assert/strict';
import { _electron as electron, expect, type ElectronApplication, type Page } from '@playwright/test';
import { promises as fs } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { closeVerificationApp, digest, openSavedProject, packagedBinaries, savedProject, verificationEnvironment, verifyGameWindow, verifyWindowsExport } from './verify-installed';
import { saveWorkbenchProject } from './lib/ui-design-controls';
import { openStoryMode } from './lib/story-workspace';

const root = path.resolve('.'), execute = promisify(execFile);
const { version } = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
const zip = path.join(root, 'release', `Visual-Novel-Studio-${version}-portable-win-x64.zip`);
const output = path.join(root, 'artifacts/portable-verification', new Date().toISOString().replaceAll(':', '-'));
const run = await fs.mkdtemp('E:/VNS-Portable-');
const projectFile = path.join(run, '作品/project.vns.json'), exports = path.join(run, 'exports');
await fs.mkdir(output, { recursive: true }); await fs.mkdir(path.dirname(projectFile), { recursive: true }); await fs.mkdir(exports);
const environment = await verificationEnvironment(path.join(run, 'profile'));
const powershell = path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
const extract = (archive: string, destination: string) => execute(powershell, ['-NoProfile', '-NonInteractive', '-Command',
  "$ErrorActionPreference = 'Stop'\nAdd-Type -AssemblyName System.IO.Compression.FileSystem\n[System.IO.Compression.ZipFile]::ExtractToDirectory($env:VNS_QA_ZIP, $env:VNS_QA_DESTINATION)"],
  { windowsHide: true, timeout: 180_000, env: { ...environment, VNS_QA_ZIP: archive, VNS_QA_DESTINATION: destination } });
let directory = path.join(run, `Visual-Novel-Studio-${version}`), app: ElectronApplication | undefined, page: Page | undefined, phase = '解压便携版';
const checks: string[] = [], errors: string[] = [], report: Record<string, unknown> = { status: 'running', version, zip, output, run };
const marker = '便携版保存并重启后，这句台词仍然保留。';
const launch = async () => {
  const env = { ...environment, VNS_USER_DATA: path.join(run, 'ignored-profile'), VNS_GODOT_EXE: path.join(run, 'ignored-godot.exe'), VNS_DEV_URL: 'http://127.0.0.1:1' };
  const instance = await electron.launch({ executablePath: path.join(directory, 'Visual Novel Studio.exe'), args: [], cwd: directory, env, timeout: 180_000 });
  app = instance;
  const actual = await instance.evaluate(({ app }) => ({ version: app.getVersion(), packaged: app.isPackaged, data: app.getPath('userData'), path: process.env.PATH }));
  assert.equal(actual.packaged, true); assert.equal(actual.version, version);
  assert.equal(path.resolve(actual.data).toLowerCase(), path.join(directory, 'data').toLowerCase());
  assert.equal(actual.path, env.PATH);
  const window = await instance.firstWindow(); window.on('pageerror', error => errors.push(error.message));
  await instance.evaluate('void (globalThis.__name ??= value => value)');
  await instance.evaluate(({ BrowserWindow, dialog, shell, app }, locations) => {
    app.setPath('documents', locations.documents);
    shell.openPath = async () => '';
    BrowserWindow.getAllWindows()[0].setContentSize(1520, 980);
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: locations.projectFile });
  }, { projectFile, documents: path.dirname(projectFile) });
  return { window, actual };
};
try {
  report.zipSha256 = await digest(zip);
  await extract(zip, run);
  assert.ok(!directory.toLowerCase().startsWith(root.toLowerCase()));
  assert.equal(JSON.parse(await fs.readFile(path.join(directory, 'portable.json'), 'utf8')).version, version);
  const binaries = await packagedBinaries(directory);
  assert.deepEqual(binaries, await packagedBinaries(path.join(root, 'release/win-unpacked')));
  report.binaries = binaries;
  phase = '首次启动便携版';
  let launched = await launch(); page = launched.window; report.firstLaunch = launched.actual;
  const hub = page.getByRole('main', { name: '项目窗口', exact: true });
  await expect(hub).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('html')).toHaveAttribute('data-editor-theme', 'codexDark');
  await hub.getByRole('navigation', { name: '项目操作' }).getByRole('button', { name: '新建项目', exact: true }).click();
  await hub.getByLabel('新项目名称', { exact: true }).fill('便携版游戏验收');
  await hub.getByRole('group', { name: '选择项目模板' }).getByRole('button', { name: /^空白项目/ }).click();
  await hub.getByRole('button', { name: '创建草稿', exact: true }).click();
  await expect(page.locator('.project-title strong')).toHaveText('便携版游戏验收', { timeout: 60_000 });
  await openStoryMode(page, 'script');
  const initialText = '便携版章节修改前的原始台词。';
  await page.getByLabel('第1行对白', { exact: true }).fill(initialText);
  await saveWorkbenchProject(page, 30_000);
  const original = await savedProject(projectFile);
  const opening = original.nodes.find(node => node.kind === 'passage');
  assert.ok(opening && opening.lines[0].text === initialText);
  phase = '编辑章节并保存';
  await openStoryMode(page, 'text');
  const input = page.getByLabel('中文文本剧本', { exact: true });
  const source = await input.inputValue(); assert.ok(source.includes(opening.lines[0].text));
  await input.fill(source.replace(opening.lines[0].text, marker));
  await page.getByRole('button', { name: '应用到项目', exact: true }).click();
  await saveWorkbenchProject(page, 30_000);
  const edited = await savedProject(projectFile);
  const revised = edited.nodes.find(node => node.kind === 'passage');
  assert.ok(revised && revised.lines[0].text === marker);
  assert.equal(edited.id, original.id);
  await page.getByRole('button', { name: '作品设置', exact: true }).click();
  await page.getByRole('button', { name: '编辑器外观', exact: true }).click();
  await page.getByRole('button', { name: /^浅色/ }).click();
  await page.getByRole('button', { name: '关闭作品设置', exact: true }).click();
  await page.screenshot({ path: path.join(output, 'portable-editor.png') });
  checks.push('便携 ZIP 在源码目录外全部解压；仅系统 PATH、没有 user-data-dir 参数即可启动，从空白项目创建工程并保存章节修改。');
  await closeVerificationApp(app); app = undefined;

  phase = '移动便携目录并重启';
  const moved = path.join(run, '移动后的叙事工坊');
  for (const candidate of [directory, moved]) assert.ok(path.resolve(candidate).toLowerCase().startsWith(path.resolve(run).toLowerCase() + path.sep));
  await fs.rename(directory, moved); directory = moved;
  launched = await launch(); page = launched.window; report.restarted = launched.actual;
  await openSavedProject(page, projectFile);
  await expect(page.locator('.project-title strong')).toHaveText(original.name);
  await expect(page.locator('html')).toHaveAttribute('data-editor-theme', 'codexLight');
  await expect(page.getByLabel('中文文本剧本', { exact: true })).toHaveValue(new RegExp(marker));
  checks.push('关闭后移动整个便携文件夹，从最近项目重开工程，恢复章节、文本模式和浅色配色；数据始终在程序旁的 data。');

  phase = '便携版发布 Godot Windows 成品';
  const game = await verifyWindowsExport(page, { project: edited, directory: exports, name: 'Portable-Story', output,
    packagedDirectory: directory, markers: [marker, revised.lines[0].id] });
  report.game = game;
  await saveWorkbenchProject(page, 30_000);
  await closeVerificationApp(app); app = undefined;
  checks.push('移动后直接发布 Godot Windows 游戏，发行模板与便携版一致，资源包包含改稿后的首句。');

  phase = '独立游戏快存和重开读取';
  await verifyGameWindow(game, output, revised.lines[0].id);
  assert.equal(await digest(zip), report.zipSha256);
  assert.deepEqual(errors, []);
  checks.push('独立游戏仅使用系统 PATH，重启读档后仍在改稿首句，游戏和编辑器便携 ZIP 哈希未变。');
  report.status = 'passed';
  report.portable = { directory, executable: path.join(directory, 'Visual Novel Studio.exe'), data: path.join(directory, 'data'), asar: await digest(path.join(directory, 'resources/app.asar')) };
} catch (error) {
  report.status = 'failed'; report.phase = phase; report.error = String(error);
  await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => undefined);
  console.error(phase + ': ' + String(error).slice(0, 2500)); process.exitCode = 1;
} finally {
  await closeVerificationApp(app);
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ ...report, checks, errors }, null, 2));
}
console.log('验收报告 ' + path.join(output, 'report.json'));
