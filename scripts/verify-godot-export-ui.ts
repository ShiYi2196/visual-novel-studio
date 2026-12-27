import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { exportSettingsSchema } from '../src/core/export-settings';
import { resolveAndroidTools } from '../src/desktop/godot-release-android-tools';
import { androidApkFiles } from '../src/desktop/godot-release-android-apk';
import { assetSourcePath, loadProject, saveProject } from '../src/desktop/project-store';
import { editorThemes, type EditorTheme } from '../src/renderer/editor-theme';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { addWebTestFont, createReleaseProject, inspectReleaseIcon, releaseIconAppearance } from './lib/godot-release-fixture';
import { expectWorkbenchSaved, saveWorkbenchProject } from './lib/ui-design-controls';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

assert.equal(process.platform, 'win32', '请在 Windows 桌面运行 Godot 导出设置验收。');
assert.ok(!installedExecutable, '请使用本轮开发构建验收导出设置。');
const root = await fs.realpath(path.resolve(fileURLToPath(new URL('..', import.meta.url))));
assert.equal(await fs.realpath('.'), root, '请在 editor 目录执行。');
const artifacts = path.join(root, 'artifacts');
await fs.mkdir(artifacts, { recursive: true });
assert.equal(await fs.realpath(artifacts), artifacts);
const output = await fs.mkdtemp(path.join(artifacts, 'godot-export-ui-'));
const scratch = path.join(output, 'scratch');
const projectDir = path.join(scratch, 'project');
const projectFile = path.join(projectDir, 'project.vns.json');
const outputDir = path.join(scratch, 'exports');
const temp = path.join(scratch, 'temp');
const user = path.join(scratch, 'user');
const isolation = {
  USERPROFILE: user, HOMEDRIVE: user.slice(0, 2), HOMEPATH: user.slice(2),
  APPDATA: path.join(user, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(user, 'AppData', 'Local'),
  TEMP: temp, TMP: temp, TMPDIR: temp, VNS_TEST_TEMP_ROOT: temp,
  VNS_CONTENT_ROOT: path.join(scratch, 'content'), VNS_TEST_ROOT: scratch,
};
const previous = Object.keys(isolation).map(key => [key, process.env[key]] as const);
const screenshots: string[] = [];
const checks: string[] = [];
const errors: string[] = [];
const packages: { name: string; bytes: number }[] = [];
const includeWeb = process.argv.includes('--web');
const includeAndroid = process.argv.includes('--android');
const button = (parent: Locator, name: string) => parent.getByRole('button', { name, exact: true });
let phase = '创建隔离工程';

async function capture(dialog: Locator, target: Locator, name: string) {
  await target.evaluate(async element => {
    await document.fonts.ready;
    element.scrollIntoView({ block: 'center', behavior: 'instant' });
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  await expect(target).toBeVisible();
  await expect(target).toBeInViewport({ ratio: 0.99 });
  const overflow = await dialog.locator('.project-settings-content').evaluate(element => element.scrollWidth - element.clientWidth);
  assert.ok(overflow <= 1, `${name} 导出设置横向溢出 ${overflow}px`);
  await dialog.screenshot({ path: path.join(output, `${name}.png`), animations: 'disabled' });
  screenshots.push(`${name}.png`);
}

async function openSettings(page: Page, theme: EditorTheme) {
  await page.locator('.export-button').click();
  const dialog = page.getByRole('dialog', { name: '作品设置', exact: true });
  await button(dialog, '编辑器外观').click();
  const palette = dialog.getByRole('group', { name: '编辑器配色' });
  const choice = palette.getByRole('button', { name: new RegExp(`^${editorThemes[theme].name}`) });
  await choice.click();
  await expect(choice).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('html')).toHaveAttribute('data-editor-theme', theme);
  const panel = await dialog.evaluate(element => getComputedStyle(element).getPropertyValue('--editor-panel').trim());
  assert.equal(panel, editorThemes[theme].panel);
  await button(dialog, '游戏导出').click();
  await expect(dialog.getByRole('heading', { name: '游戏导出', exact: true })).toBeVisible();
  return dialog;
}

async function checkGodot(dialog: Locator, fileName: string) {
  await expect(dialog.getByRole('heading', { name: 'Windows 64 位 · Godot', exact: true })).toBeVisible();
  await expect(dialog.getByRole('combobox', { name: /导出引擎|安装包格式/ })).toHaveCount(0);
  await expect(dialog.getByRole('combobox', { name: '导出平台', exact: true })).toHaveValue('windows');
  await expect(button(dialog, '浏览游戏图标')).toBeVisible();
  await expect(dialog.getByRole('list', { name: '导出环境检查' })).toHaveCount(0);
  const format = await dialog.getByRole('combobox', { name: '打包格式' }).inputValue();
  assert.ok(format === 'pck' || format === 'exe');
  const preview = dialog.locator('.export-output-preview');
  const names = [fileName, fileName + '.exe'];
  if (format === 'pck') names.push(fileName + '.pck');
  await expect(preview.locator('code')).toHaveText(names);
  if (format === 'exe') await expect(preview).toContainText('小于 4 GiB');
  const list = dialog.getByRole('list', { name: 'Godot 发布检查', exact: true });
  await expect(list).toBeVisible({ timeout: 30_000 });
  await expect(list).toContainText('Godot 发行模板');
  await expect(list).toContainText('作品目录');
  await expect(list).toContainText('游戏内容');
  await expect(list).toContainText('已检查 3 个本地素材');
  assert.equal(await list.locator('[data-status="missing"]').count(), 0, await list.innerText());
  await expect(dialog.locator('.export-overview')).toContainText('Godot 发布检查通过');
  await expect(dialog.locator('footer')).toContainText('Godot 发布检查通过');
  await expect(button(dialog, '导出')).toBeEnabled();
}

async function checkPlatformSwitch(dialog: Locator, theme: EditorTheme, fileName: string) {
  phase = theme + ' 平台切换与独立设置';
  const platform = dialog.getByRole('combobox', { name: '导出平台', exact: true });
  const format = dialog.getByRole('combobox', { name: '安装包格式', exact: true });
  const publish = button(dialog, '导出');
  await platform.selectOption('android');
  await expect(format).toHaveValue('aab');
  await expect(dialog.locator('.export-overview')).toContainText('暂不支持 AAB');
  await expect(publish).toBeDisabled();
  await expect(dialog.getByLabel('应用包名', { exact: true })).toHaveValue('com.example.tideletter');
  await expect(dialog.getByLabel('Android 版本号', { exact: true })).toHaveValue('1');
  await expect(dialog.getByLabel('屏幕方向', { exact: true })).toHaveValue('landscape');
  await expect(dialog.getByLabel('允许联网', { exact: true })).not.toBeChecked();
  await format.selectOption('apk');
  await expect(dialog.locator('.export-output-preview')).toContainText(fileName + '.apk');
  await expect(dialog.locator('.export-output-preview')).toContainText('卸载会清除本地存档');
  if (theme === 'codexLight') {
    await expect(dialog.getByRole('spinbutton', { name: '缩放', exact: true })).toHaveValue('100');
    await expect(dialog.getByRole('combobox', { name: '图标背景' })).toHaveValue('solid');
  }
  await capture(dialog, format, theme + '-android');
  await format.press('Control+z');
  await expect(format).toHaveValue('aab');
  await platform.selectOption('web');
  await expect(format).toHaveCount(0);
  await expect(dialog.getByRole('combobox', { name: '打包格式' })).toHaveCount(0);
  await expect(dialog.locator('.export-output-preview code')).toHaveText([fileName, 'index.html']);
  await expect(dialog.locator('.export-checks')).toContainText('浏览器无法直接使用系统中文字体', { timeout: 30000 });
  await expect(publish).toBeDisabled();
  await capture(dialog, dialog.locator('.export-checks'), theme + '-web-font');
  await platform.selectOption('windows');
  await checkGodot(dialog, fileName);
  await expect(dialog.getByRole('combobox', { name: '打包格式' })).toHaveValue(theme === 'codexLight' ? 'exe' : 'pck');
  checks.push(editorThemes[theme].name + '主题切换平台，拦截旧 AAB 和未选网页字体，保留 Windows 格式及各平台图标外观');
}

async function checkReleaseSettings(dialog: Locator, theme: EditorTheme, fileName: string) {
  phase = `${theme} 修改版本后废止旧检查结果`;
  const version = dialog.getByLabel('游戏版本', { exact: true });
  const originalVersion = await version.inputValue();
  await version.fill('1.');
  await expect(button(dialog, '导出')).toBeDisabled();
  await expect(dialog.locator('.export-overview')).toContainText('游戏版本请使用三段数字');
  await expect(dialog.locator('.export-checks')).toHaveCount(0);
  await version.fill(originalVersion);
  await checkGodot(dialog, fileName);

  phase = `${theme} 重新检查 Windows 发布条件和输出文件`;
  await button(dialog, '重新检查').click();
  await checkGodot(dialog, fileName);
  await capture(dialog, version, `${theme}-godot`);
  await capture(dialog, dialog.locator('.export-output-preview'), `${theme}-files`);
  await capture(dialog, dialog.locator('.export-checks'), `${theme}-checks`);
  checks.push(editorThemes[theme].name + '主题下检查 Windows Godot 发布条件、无效版本拦截和输出预告');
}

const iconSamples = [
  { column: 0, row: 0, color: [20, 37, 62, 255] },
  { column: 64, row: 64, color: [20, 37, 62, 255] },
  { column: 128, row: 64, color: [210, 117, 80, 255] },
  { column: 128, row: 112, color: [99, 60, 82, 255] },
  { column: 128, row: 144, color: [20, 37, 62, 255] },
];

function decodeWindowsIcon(bytes: Buffer, source: string) {
  const pixels = PNG.sync.read(bytes);
  const { width, height } = pixels;
  assert.ok(width >= 16 && width === height, source + ' 图标尺寸异常 ' + width + ' × ' + height);
  return pixels;
}

function checkIconPixels({ width, height, data }: PNG, source: string) {
  for (const { column, row, color } of iconSamples) {
    const left = Math.floor(column * width / 256);
    const top = Math.floor(row * height / 256);
    const offset = (top * width + left) * 4;
    assert.deepEqual([...data.subarray(offset, offset + 4)], color, source + ' 图标像素不符 (' + left + ', ' + top + ')');
  }
}

async function checkIconPreview(dialog: Locator, theme: EditorTheme) {
  phase = theme + ' 检查游戏图标预览';
  const editor = dialog.locator('.export-game-icon');
  await expect(button(editor, '浏览游戏图标')).toContainText('dusk');
  await expect(dialog.locator('.export-checks')).toContainText('dusk · PNG · 640 × 360 像素');
  const canvas = editor.getByRole('img', { name: '游戏图标预览' });
  await expect(canvas).toBeVisible();
  const colors = await canvas.evaluate((element, samples) => {
    const preview = element.parentElement!;
    if (element.clientWidth !== preview.clientWidth || element.clientHeight !== preview.clientHeight) throw new Error('图标画布超出预览区域');
    const context = (element as HTMLCanvasElement).getContext('2d')!;
    return samples.map(({ column, row }) =>
      [...context.getImageData(column, row, 1, 1).data]);
  }, iconSamples);
  assert.deepEqual(colors, iconSamples.map(sample => sample.color));
  await capture(dialog, editor, theme + '-icon');
}

async function configureWindows(page: Page, dialog: Locator, fileName: string) {
  phase = '从素材库选择 PNG，验证损坏文件和修复重查';
  await button(dialog, '浏览游戏图标').click();
  const picker = page.getByRole('dialog', { name: '游戏图标资源浏览器' });
  await button(picker, '预览资源 dusk').click();
  await button(picker, '使用所选资源').click();
  await expect(picker).toHaveCount(0);
  await checkGodot(dialog, fileName);
  await expect(dialog.locator('.export-checks')).toContainText('游戏图标');
  const { project } = await loadProject(projectFile);
  const asset = project.assets.find(item => item.id === 'dusk');
  assert.ok(asset && !asset.externalPath && !asset.externalFiles);
  const icon = await fs.realpath(assetSourcePath(projectDir, asset));
  assert.ok(icon.startsWith(projectDir + path.sep));
  const original = await fs.readFile(icon);
  try {
    await fs.writeFile(icon, original.subarray(0, 33));
    await button(dialog, '重新检查').click();
    const problem = dialog.locator('.export-issue').filter({ hasText: '无法解码 PNG' });
    await expect(button(problem, '定位素材 dusk')).toBeVisible();
    await expect(button(dialog, '导出')).toBeDisabled();
    await capture(dialog, problem, 'codexDark-invalid-icon');
  } finally { await fs.writeFile(icon, original); }
  await button(dialog, '重新检查').click();
  await checkGodot(dialog, fileName);
  const preview = dialog.getByRole('img', { name: '游戏图标预览' });
  await expect(preview).toBeVisible();
  await button(dialog, '恢复默认图标').click();
  await expect(preview).toHaveCount(0);
  await button(dialog, '浏览游戏图标').press('Control+z');
  await expect(preview).toBeVisible();
  phase = '调整图标外观，撤销并重做单文件选择';
  for (const [name, value] of [['缩放', '50'], ['水平位置', '12.5'], ['垂直位置', '-12.5']]) {
    const field = dialog.getByRole('spinbutton', { name, exact: true });
    await field.fill(value);
    await field.blur();
    await expect(field).toHaveValue(value);
  }
  await dialog.getByRole('combobox', { name: '图标背景' }).selectOption('solid');
  const background = dialog.getByLabel('图标背景颜色', { exact: true });
  await background.fill(releaseIconAppearance.iconBackground);
  await background.blur();
  const format = dialog.getByRole('combobox', { name: '打包格式' });
  await format.selectOption('exe');
  await format.press('Control+z');
  await expect(format).toHaveValue('pck');
  await format.press('Control+y');
  await expect(format).toHaveValue('exe');
  await checkGodot(dialog, fileName);
  checks.push('选择素材、阻止损坏图标、恢复默认图标并撤销、修改外观、撤销和重做单文件选择');
}

async function checkMissingMedia(page: Page, dialog: Locator, theme: EditorTheme, fileName: string) {
  phase = theme + ' 缺失素材、定位与恢复';
  const { project } = await loadProject(projectFile);
  const asset = project.assets.find(item => item.id === 'night');
  assert.ok(asset && !asset.externalPath && !asset.externalFiles);
  const image = await fs.realpath(assetSourcePath(projectDir, asset));
  assert.ok(image.startsWith(projectDir + path.sep));
  const bytes = await fs.readFile(image);
  const locate = button(dialog, '定位素材 night');
  await fs.unlink(image);
  try {
    await button(dialog, '重新检查').click();
    await expect(dialog.locator('.export-overview')).toContainText('Godot 发布检查未通过');
    await expect(dialog.locator('.export-checks [data-status="missing"]')).toContainText('1 个必需素材不可用');
    await expect(button(dialog, '导出')).toBeDisabled();
    const issue = dialog.locator('.export-issue').filter({ hasText: '找不到素材文件' });
    await expect(issue).toContainText('第 2 句对白');
    await capture(dialog, issue, theme + '-missing');
    if (theme === 'codexDark') {
      await locate.click();
      await expect(dialog).toHaveCount(0);
      await expect(page.locator('[data-content-key="asset:night"]')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('.content-path')).toContainText(asset.path);
      await page.locator('.export-button').click();
      await expect(locate).toBeVisible();
    }
  } finally { await fs.writeFile(image, bytes, { flag: 'wx' }); }
  await button(dialog, '重新检查').click();
  await checkGodot(dialog, fileName);
  await expect(locate).toHaveCount(0);
  checks.push(editorThemes[theme].name + '主题下缺失素材阻止导出，显示引用行，恢复后重新检查通过');
}

async function inspectPackage(directory: string, fileName: string, format: 'pck' | 'exe') {
  assert.equal(await fs.realpath(directory), directory);
  const files = [['exe', 'MZ']];
  if (format === 'pck') files.push(['pck', 'GDPC']);
  assert.deepEqual((await fs.readdir(directory)).sort(), files.map(([extension]) => fileName + '.' + extension));
  for (const [extension, signature] of files) {
    const name = `${fileName}.${extension}`;
    const location = path.join(directory, name);
    const stat = await fs.lstat(location);
    assert.ok(stat.isFile() && stat.size > 128, `无效的发布文件 ${name}`);
    const file = await fs.open(location, 'r');
    try {
      const header = Buffer.alloc(signature.length);
      await file.read(header, 0, header.length, 0);
      assert.equal(header.toString('ascii'), signature, name);
    } finally { await file.close(); }
    packages.push({ name, bytes: stat.size });
  }
  await inspectReleaseIcon(directory, fileName, format);
}

async function checkWindowsIcon(app: ElectronApplication, executable: string, format: 'exe' | 'pck') {
  phase = '从 Windows 外壳读取游戏图标 ' + format;
  const screenshot = 'windows-icon-' + format + '.png';
  const destination = path.join(output, screenshot);
  const powershell = path.join(process.env.SystemRoot!, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const command = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$icon = [System.Drawing.Icon]::ExtractAssociatedIcon($env:VNS_ICON_EXE)
if ($null -eq $icon) { throw 'Windows 无法提取游戏图标' }
try {
  $bitmap = $icon.ToBitmap()
  try { $bitmap.Save($env:VNS_ICON_PNG, [System.Drawing.Imaging.ImageFormat]::Png) }
  finally { $bitmap.Dispose() }
} finally { $icon.Dispose() }`;
  await promisify(execFile)(powershell, ['-NoProfile', '-NonInteractive', '-Command', command], {
    windowsHide: true, timeout: 15_000, env: { ...process.env, VNS_ICON_EXE: executable, VNS_ICON_PNG: destination },
  });
  screenshots.push(screenshot);

  phase = '对照 Electron 读取结果与通用 EXE 图标 ' + format;
  const readIcon = (file: string) => app.evaluate(async ({ app }, file) => {
    const image = await app.getFileIcon(file, { size: 'normal' });
    return image.toPNG().toString('base64');
  }, file);
  const electronScreenshot = 'electron-icon-' + format + '.png';
  const bytes = Buffer.from(await readIcon(executable), 'base64');
  await fs.writeFile(path.join(output, electronScreenshot), bytes);
  screenshots.push(electronScreenshot);
  const electronIcon = decodeWindowsIcon(bytes, 'Electron ' + format);
  const missing = path.join(scratch, 'missing-icon-control.exe');
  await assert.rejects(fs.stat(missing), { code: 'ENOENT' });
  const generic = Buffer.from(await readIcon(missing), 'base64');
  const fallback = bytes.equals(generic);
  if (fallback) checks.push(format + ' 的 Electron 读取结果与缺失文件的通用 EXE 图标逐字节相同');

  phase = '检查 Windows 游戏图标的底色、天空和海面像素 ' + format;
  const shellIcon = decodeWindowsIcon(await fs.readFile(destination), 'Windows ' + format);
  checkIconPixels(shellIcon, 'Windows ' + format);
  if (!fallback) checkIconPixels(electronIcon, 'Electron ' + format);
}

async function checkAndroidExport(app: ElectronApplication, page: Page, dialog: Locator, profile: string, fileName: string) {
  phase = '在隔离编辑器中选择 Android 本机工具并导出 APK';
  const { javaHome, androidSdk } = await resolveAndroidTools(path.join(root, 'resources'));
  const name = fileName + '_安卓';
  const directory = path.join(outputDir, name);
  const file = path.join(profile, 'android-tools.json');
  const missing = path.join(scratch, '未安装');
  await app.evaluate(({ dialog }, fixture) => {
    process.env.VNS_ANDROID_JAVA_HOME = process.env.VNS_ANDROID_SDK = fixture.missing;
    const picks = [null, fixture.missing, fixture.androidSdk, fixture.javaHome, fixture.androidSdk, fixture.javaHome];
    dialog.showOpenDialog = async () => {
      const folder = picks.shift();
      if (folder === undefined) throw new Error('出现未预期的本机工具选择框');
      return { canceled: folder === null, filePaths: folder ? [folder] : [] };
    };
  }, { missing, javaHome, androidSdk });
  await page.locator('.export-button').click();
  const platform = dialog.getByRole('combobox', { name: '导出平台', exact: true });
  const format = dialog.getByRole('combobox', { name: '安装包格式', exact: true });
  const section = dialog.locator('.android-tool-fields');
  const publish = button(dialog, '导出');
  const selectAndroid = async () => {
    await platform.selectOption('android');
    if (await format.inputValue() !== 'apk') await format.selectOption('apk');
  };
  await selectAndroid();
  await dialog.getByLabel('导出文件位置', { exact: true }).fill(directory);
  await expect(section.locator('.export-errors')).toContainText('缺少 Android SDK', { timeout: 30000 });
  await expect(publish).toBeDisabled();
  await button(section, '选择 JDK').click();
  await expect(button(section, '选择 JDK')).toBeEnabled();
  await assert.rejects(fs.stat(file), { code: 'ENOENT' });
  await button(section, '选择 JDK').click();
  await expect(section.getByRole('alert')).toContainText('JDK 17');
  await assert.rejects(fs.stat(file), { code: 'ENOENT' });
  const chooseTools = async () => {
    await button(section, '选择 SDK').click();
    await expect(section.locator('.export-errors')).toContainText('JDK 17', { timeout: 30000 });
    await button(section, '选择 JDK').click();
    await expect(publish).toBeEnabled({ timeout: 30000 });
    assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), { androidSdk, javaHome });
  };
  await chooseTools();
  await button(section, '恢复自动查找').click();
  await expect(section.locator('.export-errors')).toContainText('缺少 Android SDK', { timeout: 30000 });
  assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), {});
  await chooseTools();
  await platform.selectOption('windows');
  await expect(section).toHaveCount(0);
  await selectAndroid();
  await expect(section.locator('summary')).toContainText('已指定目录');
  await section.locator('summary').click();
  await expect(section.locator('code')).toHaveText([javaHome, androidSdk]);
  await expect(publish).toBeEnabled({ timeout: 30000 });
  await capture(dialog, section, 'codexLight-android-tools');
  await button(dialog, '导出').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.status-message')).toHaveAttribute('title', '游戏已导出：' + directory, { timeout: 360000 });
  assert.deepEqual(await fs.readdir(directory), [name + '.apk']);
  const apk = path.join(directory, name + '.apk');
  const files = await androidApkFiles(apk);
  assert.ok(files.has('AndroidManifest.xml') && files.has('assets/story.json'));
  packages.push({ name: name + '.apk', bytes: (await fs.stat(apk)).size });
  const saved = JSON.stringify((await loadProject(projectFile)).project);
  assert.ok(!saved.includes(JSON.stringify(javaHome)) && !saved.includes(JSON.stringify(androidSdk)));
  checks.push('隔离编辑器在环境变量失效时取消、误选、设置、重置、重新读取本机工具并实际导出 APK，作品不含目录');
  return directory;
}

async function checkFixedSigning(app: ElectronApplication, page: Page, dialog: Locator, fileName: string) {
  phase = '选择固定签名，拒绝未验证、错误密码和不一致的确认密码';
  const name = fileName + '_安卓更新';
  const directory = path.join(outputDir, name);
  const file = path.join(scratch, '测试签名.p12');
  const passphrase = randomBytes(22).toString('hex');
  await app.evaluate(({ dialog }, store) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: store });
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [store] });
  }, file);
  await page.locator('.export-button').click();
  await dialog.getByLabel('导出文件位置', { exact: true }).fill(directory);
  const format = dialog.getByRole('combobox', { name: '安装包格式' });
  await format.selectOption('fixed');
  const section = dialog.locator('.android-signing');
  const publish = button(dialog, '导出');
  const input = section.getByLabel('签名文件密码', { exact: true });
  const repeat = section.getByLabel('再次输入密码', { exact: true });
  await expect(publish).toBeDisabled();
  await expect(input).toHaveAttribute('type', 'password');
  await expect(repeat).toHaveAttribute('type', 'password');
  await capture(dialog, section, 'codexLight-signing-new');
  await input.fill(passphrase);
  await repeat.fill('different');
  await button(section, '新建签名文件…').click();
  await expect(section.getByRole('alert')).toContainText('两次输入的密码不一致');
  await assert.rejects(fs.stat(file), { code: 'ENOENT' });
  await repeat.fill(passphrase);
  await button(section, '新建签名文件…').click();
  await expect(section).toContainText('本次签名已验证', { timeout: 30000 });
  await expect(publish).toBeEnabled({ timeout: 30000 });
  const original = await fs.readFile(file);
  assert.ok(original.length > 0);
  await section.locator('summary').click();
  const certificate = (await section.locator('code').innerText()).match(/[\da-f]{64}/)?.[0];
  assert.ok(certificate);
  await button(section, '解除证书绑定…').click();
  await button(section, '取消').click();
  await expect(section.locator('code')).toContainText(certificate);
  await button(dialog, '完成').click();
  await saveWorkbenchProject(page, 30000);
  const saved = await fs.readFile(projectFile, 'utf8');
  assert.ok(!saved.includes(passphrase) && !saved.includes(path.basename(file)) && !saved.includes(original.toString('base64')));
  assert.equal(JSON.parse(saved).exportSettings.android.certificateSha256, certificate);
  phase = '关闭设置作废授权，重新验证并导出固定签名 APK';
  await page.locator('.export-button').click();
  await expect(format).toHaveValue('fixed');
  await expect(section).toContainText('使用原签名文件');
  await expect(publish).toBeDisabled();
  await input.fill(randomBytes(16).toString('hex'));
  await button(section, '选择签名文件…').click();
  await expect(section.getByRole('alert')).toContainText('密码不正确', { timeout: 30000 });
  await expect(input).toHaveValue('');
  await expect(publish).toBeDisabled();
  await input.fill(passphrase);
  await button(section, '选择签名文件…').click();
  await expect(publish).toBeEnabled({ timeout: 30000 });
  await capture(dialog, section, 'codexLight-signing-ready');
  await publish.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.status-message')).toHaveAttribute('title', '游戏已导出：' + directory, { timeout: 360000 });
  await expect(page.locator('.export-button')).toBeEnabled();
  assert.deepEqual(await fs.readdir(directory), [name + '.apk']);
  assert.ok((await fs.readFile(file)).equals(original));
  packages.push({ name: name + '.apk', bytes: (await fs.stat(path.join(directory, name + '.apk'))).size });
  checks.push('固定证书创建、确认密码、拒绝错误密码、保存只留指纹、关闭设置作废授权、重新选择并实际导出 APK');
  return directory;
}

async function runTheme(theme: EditorTheme, title: string, fileName: string, initialName = fileName) {
  phase = `${theme} 启动隔离的开发版编辑器`;
  const profile = path.join(scratch, theme);
  const app = await launchDesktopFixture({ root, profile, projectFile });
  let page: Page | undefined;
  try {
    page = await app.firstWindow();
    page.on('pageerror', error => errors.push(error.message));
    await expect(page.locator('.project-title strong')).toHaveText(title, { timeout: 45_000 });
    await expect(page.locator('.project-title')).toHaveAttribute('title', projectFile);
    assert.equal(fileURLToPath(page.url()), path.join(root, 'dist', 'index.html'));
    await expectWorkbenchSaved(page, 30_000);
    const paths = await app.evaluate(({ app }) => ({
      temp: process.getBuiltinModule('os').tmpdir(),
      documents: app.getPath('documents'),
      projectFile: process.env.VNS_PROJECT_PATH,
      testRoot: process.env.VNS_TEST_ROOT,
    }));
    assert.deepEqual(paths, { temp, documents: path.join(profile, 'documents'), projectFile, testRoot: scratch });
    await app.evaluate('void (globalThis.__name ??= value => value)');
    await page.evaluate('void (globalThis.__name ??= value => value)');
    const revealed = await app.evaluateHandle(({ BrowserWindow, shell }) => {
      const main = BrowserWindow.getAllWindows()[0];
      if (main.isMaximized()) main.unmaximize();
      main.setContentSize(1440, 960);
      main.webContents.setBackgroundThrottling(false);
      const paths: string[] = [];
      shell.openPath = async directory => { paths.push(directory); return ''; };
      return paths;
    });
    phase = `${theme} 检查默认 Windows Godot 发布条件`;
    const dialog = await openSettings(page, theme);
    const destination = path.join(outputDir, fileName);
    const location = dialog.getByLabel('导出文件位置', { exact: true });
    const format = dialog.getByRole('combobox', { name: '打包格式' });
    await expect(format).toHaveValue(theme === 'codexDark' ? 'pck' : 'exe');
    await expect(location).toHaveValue(path.join(outputDir, initialName));
    await checkGodot(dialog, initialName);
    await checkPlatformSwitch(dialog, theme, initialName);
    await checkMissingMedia(page, dialog, theme, initialName);
    if (theme === 'codexDark') {
      await location.fill(destination);
      await location.blur();
      await expect(location).toHaveValue(destination);
      await checkGodot(dialog, fileName);
      await configureWindows(page, dialog, fileName);
    } else {
      checks.push('使用新 Electron 配置目录重开工程，核对 Windows 输出名称、单文件选择和游戏图标');
    }
    await checkReleaseSettings(dialog, theme, fileName);
    await checkIconPreview(dialog, theme);
    assert.deepEqual(await revealed.jsonValue(), []);
    await assert.rejects(fs.stat(destination), { code: 'ENOENT' });
    if (theme === 'codexDark') {
      phase = '保存 Windows 导出名称、图标和格式';
      await button(dialog, '完成').click();
      await saveWorkbenchProject(page, 30_000);
    } else {
      const opened: string[] = [];
      for (const choice of ['exe', 'pck'] as const) {
        phase = '从编辑器导出并检查实际发布文件 ' + choice;
        const name = choice === 'exe' ? fileName : fileName + '_双文件';
        const directory = path.join(outputDir, name);
        if (choice === 'pck') {
          await page.locator('.export-button').click();
          await format.selectOption(choice);
          await location.fill(directory);
          await location.blur();
          await checkGodot(dialog, name);
        }
        await expect(location).toHaveValue(directory);
        await expect(format).toHaveValue(choice);
        await button(dialog, '导出').click();
        await expect(dialog).toHaveCount(0);
        const status = page.locator('.status-message');
        await expect(status).toHaveAttribute('title', '游戏已导出：' + directory, { timeout: 270_000 });
        await expect(page.locator('.export-button')).toBeEnabled({ timeout: 270_000 });
        opened.push(directory);
        assert.deepEqual(await revealed.jsonValue(), opened);
        await inspectPackage(directory, name, choice);
        await checkWindowsIcon(app, path.join(directory, name + '.exe'), choice);
      }
      checks.push('分别实际导出单文件和 EXE + PCK，核对自动打开位置、文件清单、六档程序图标、Windows 读取结果和窗口图标');
      if (includeAndroid) {
        opened.push(await checkAndroidExport(app, page, dialog, profile, fileName));
        opened.push(await checkFixedSigning(app, page, dialog, fileName));
        assert.deepEqual(await revealed.jsonValue(), opened);
      }
      if (includeWeb) {
        phase = '从编辑器选择网页主题字体并实际导出 Web';
        const directory = path.join(outputDir, fileName + '_网页');
        await page.locator('.export-button').click();
        await dialog.getByRole('combobox', { name: '导出平台', exact: true }).selectOption('web');
        await location.fill(directory);
        await location.blur();
        const font = dialog.getByRole('combobox', { name: '作品主题字体', exact: true });
        await font.fill('网页验收用字体');
        await dialog.getByRole('option', { name: /网页验收用字体/ }).click();
        await expect(dialog.locator('.export-checks')).toContainText('网页验收用字体', { timeout: 30000 });
        await expect(button(dialog, '导出')).toBeEnabled();
        await capture(dialog, font, theme + '-web-ready');
        await button(dialog, '导出').click();
        await expect(dialog).toHaveCount(0);
        await expect(page.locator('.status-message')).toHaveAttribute('title', '游戏已导出：' + directory, { timeout: 270000 });
        assert.deepEqual(await revealed.jsonValue(), [...opened, directory]);
        assert.equal(await fs.realpath(directory), directory);
        const names = await fs.readdir(directory);
        for (const name of ['index.html', 'index.js', 'index.wasm', 'index.pck', 'index.icon.png', 'index.audio.worklet.js', 'index.audio.position.worklet.js']) {
          assert.ok(names.includes(name), '网页成品缺少 ' + name);
          const stat = await fs.lstat(path.join(directory, name));
          assert.ok(stat.isFile() && stat.size > 0);
          packages.push({ name, bytes: stat.size });
        }
        assert.ok(!names.some(name => name.endsWith('.exe') || name.endsWith('.apk')));
        phase = '检查 Web 成品的游戏图标';
        const webIcon = PNG.sync.read(await fs.readFile(path.join(directory, 'index.icon.png')));
        assert.deepEqual([webIcon.width, webIcon.height], [256, 256]);
        checkIconPixels(webIcon, 'Web');
        checks.push('编辑器切换 Web、设置主题字体、实际导出网页和图标并打开成品目录');
      }
    }
    await revealed.dispose();
    assert.deepEqual(errors, []);
  } catch (error) {
    await page?.screenshot({ path: path.join(output, `${theme}-failure.png`) }).catch(() => undefined);
    throw error;
  } finally { await app.close(); }
}

try {
  for (const directory of [temp, isolation.APPDATA, isolation.LOCALAPPDATA, isolation.VNS_CONTENT_ROOT]) {
    await fs.mkdir(directory, { recursive: true });
  }
  Object.assign(process.env, isolation);
  const project = await createReleaseProject(projectDir, outputDir);
  if (includeWeb) await addWebTestFont(project, projectDir);
  const settings = exportSettingsSchema.parse({
    fileName: project.exportSettings!.fileName, directory: outputDir,
    android: { format: 'aab', packageName: 'com.example.tideletter' },
  });
  assert.equal(settings.platform, 'windows');
  assert.equal(settings.windows.engine, 'godot');
  await saveProject(projectFile, { ...project, exportSettings: settings });
  const expected = { ...settings, fileName: settings.fileName + '_Windows', iconAssetId: 'dusk',
    windows: { ...settings.windows, ...releaseIconAppearance, format: 'exe' } };
  await runTheme('codexDark', project.name, expected.fileName, settings.fileName);
  phase = '核对磁盘中的导出名称、引擎和保留配置';
  assert.deepEqual(JSON.parse(await fs.readFile(projectFile, 'utf8')).exportSettings, expected);
  const saved = await loadProject(projectFile);
  assert.equal(saved.recovered, false);
  assert.deepEqual(saved.project.exportSettings, expected);
  checks.push('默认发布 Windows 双文件，保存后保留自定义图标、单文件选择和 Android 配置');
  await runTheme('codexLight', project.name, expected.fileName);
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ status: 'passed', checks, packages, screenshots }, null, 2));
} catch (error) {
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ status: 'failed', phase, checks, packages, screenshots, errors, error: String(error) }, null, 2));
  throw error;
} finally {
  for (const [key, value] of previous) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  console.log(output);
  const cleanup = await cleanVerificationDirectories(output, ['scratch']);
  assert.deepEqual(cleanup.errors, []);
}
