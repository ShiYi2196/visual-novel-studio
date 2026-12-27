import { createUiDesignObject, editUiDesignMember, openUiGlobalSettings, openUiObjectPalette, saveWorkbenchProject, setUiNativeContent } from './lib/ui-design-controls';
import { saveProject } from '../src/desktop/project-store';
import { closeVerificationApp, openSavedProject, packagedBinaries, savedProject, verificationEnvironment, verifyWindowsExport } from './verify-installed';
import { fitBlueprintCanvas } from './lib/blueprint-canvas';
import { openDisclosureAncestors } from './lib/ui-disclosures';
import { _electron as electron, expect, type ElectronApplication, type Page } from '@playwright/test';
import { createRequire } from 'node:module';
import { promises as fs } from 'node:fs';
import { PNG } from 'pngjs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProject } from '../src/core/model';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packaged = process.argv.includes('--packaged');
const output = path.join(root, 'artifacts', packaged ? 'settings-packaged-verification' : 'settings-authoring-verification', new Date().toISOString().replaceAll(':', '-'));
const deployment = path.resolve(process.env.VNS_SETTINGS_AUTHORING_ROOT ?? 'E:/VNS-Settings-Authoring', randomUUID().slice(0, 8));
const input = path.join(deployment, 'project'), profile = path.join(deployment, 'profile'), exported = path.join(deployment, 'export');
const projectFile = path.join(input, 'project.vns.json');
const errors: string[] = [], checks: string[] = [], ids: Record<string, string> = {};
const report: Record<string, unknown> = { status: 'running', packaged, output, deployment, checks, errors, ids, fixture: '使用独立的测试图片和角色，从空白界面开始创作。' };
let application: ElectronApplication | undefined, page: Page | undefined;
const saveReport = () => fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
async function checkpoint(message: string) { checks.push(message); await saveReport(); console.log(message); }
async function uiPage(name: string) { await page!.getByLabel('设计页面').selectOption(name); }
async function bounds(left: number, top: number, width: number, height: number) {
  const units = page!.getByLabel('位置尺寸单位', { exact: true });
  await openDisclosureAncestors(units);
  await units.selectOption('percent');
  for (const [label, value] of [['横向位置 %', left], ['纵向位置 %', top], ['宽度 %', width], ['高度 %', height]] as const) await page!.getByLabel(label, { exact: true }).fill(String(value));
}
async function preference(label: string, left: number, top: number, width: number, height: number) {
  const menu = await openUiObjectPalette(page!);
  await menu.getByRole('button', { name: label, exact: true }).click();
  const id = (await page!.locator('.ui-hierarchy-row.selected').getAttribute('data-hierarchy-id'))!;
  await bounds(left, top, width, height);
  return editUiDesignMember(page!, id, { group: 'content' });
}
async function imageField(label: string, name: string) {
  const field = page!.getByRole('combobox', { name: label, exact: true });
  await openDisclosureAncestors(field);
  await field.fill(name);
  await page!.getByRole('option', { name: new RegExp(name) }).click();
}
async function interaction(id: string) {
  await page!.locator('[data-hierarchy-id="' + id + '"]').click();
  await editUiDesignMember(page!, id, { name: '点击交互', group: 'interaction' });
}
async function button(name: string, action: string, left: number, top: number, width = 32) {
  const id = await createUiDesignObject(page!, 'button');
  await page!.getByLabel('控件显示名称', { exact: true }).fill(name);
  await bounds(left, top, width, 8);
  await editUiDesignMember(page!, id, { name: '文字', group: 'content' });
  await page!.getByLabel('文字', { exact: true }).fill(name);
  await interaction(id);
  await page!.getByLabel('点击动作', { exact: true }).selectOption(action);
  return id;
}
async function node(name: string) {
  await page!.getByLabel('搜索蓝图节点').fill(name);
  await page!.locator('.blueprint-library-node').getByText(name, { exact: true }).click();
  return (await page!.locator('.react-flow__node.selected').getAttribute('data-id'))!;
}
async function connect(from: string, pin: string, to: string, input = 'exec_in') {
  await fitBlueprintCanvas(page!);
  await page!.locator(`.react-flow__node[data-id="${from}"] .react-flow__handle[data-handleid="${pin}"]`).click();
  await page!.locator(`.react-flow__node[data-id="${to}"] .react-flow__handle[data-handleid="${input}"]`).click();
}
async function save() {
  await saveWorkbenchProject(page!, 30_000);
  const project = await savedProject(projectFile);
  await fs.writeFile(path.join(output, 'saved-project.json'), JSON.stringify(project, null, 2));
  return project;
}

try {
  await fs.mkdir(output, { recursive: true }); await fs.mkdir(input, { recursive: true }); await fs.mkdir(profile, { recursive: true }); await fs.mkdir(exported, { recursive: true });
  const initial = createProject('玩家设置可视化创作');
  initial.nodes.find(node => node.kind === 'passage')!.lines[0].text = '欢迎调整游戏的音乐和配音音量。';
  initial.characters = [{ id: 'char_yu', name: '穗', color: '#ffffff', expressions: [] }];
  await fs.mkdir(path.join(input, 'assets'), { recursive: true });
  for (const [index, name] of ['轨道图样', '普通图样', '按住图样', '面板图样'].entries()) {
    const image = new PNG({ width: 16, height: 16 });
    image.data.fill(Buffer.from([60 + index * 48, 120, 180, 255]));
    const relative = 'assets/setting_' + index + '.png';
    await fs.writeFile(path.join(input, relative), PNG.sync.write(image));
    initial.assets.push({ id: 'setting_' + index, kind: 'image', name, path: relative });
  }
  await saveProject(projectFile, initial, input);
  await fs.writeFile(path.join(profile, 'workspace.json'), JSON.stringify({ path: projectFile }));
  const environment: Record<string, string> = await verificationEnvironment(path.join(deployment, 'home'));
  if (!packaged && process.env.VNS_GODOT_EXE) environment.VNS_GODOT_EXE = process.env.VNS_GODOT_EXE;
  const packagedDirectory = packaged ? path.join(deployment, 'Studio') : undefined;
  if (packagedDirectory) await fs.cp(path.join(root, 'release/win-unpacked'), packagedDirectory, { recursive: true });
  application = await electron.launch({ executablePath: packagedDirectory ? path.join(packagedDirectory, 'Visual Novel Studio.exe') : require('electron'),
    args: [...(packaged ? ['--user-data-dir=' + profile] : [root]), '--use-angle=swiftshader', '--enable-unsafe-swiftshader'], cwd: deployment,
    env: { ...environment, VNS_PROJECT_PATH: projectFile, VNS_USER_DATA: profile }, timeout: 120_000 });
  page = await application.firstWindow({ timeout: 120_000 }); page.on('pageerror', error => errors.push(error.message));
  await application.evaluate(({ BrowserWindow, shell }) => {
    BrowserWindow.getAllWindows()[0].setContentSize(1480, 940);
    shell.openPath = async () => '';
  });
  const appEnvironment = await application.evaluate(({ app }) => ({ packaged: app.isPackaged, appPath: app.getAppPath(), profile: app.getPath('userData') }));
  report.environment = { ...appEnvironment, ...await page.evaluate(() => window.studio!.environment()) };
  expect(appEnvironment.packaged).toBe(packaged);
  if (packagedDirectory) {
    expect(path.resolve(appEnvironment.appPath).toLowerCase().startsWith(root.toLowerCase() + path.sep)).toBe(false);
    expect(path.relative(profile, appEnvironment.profile)).toBe('');
    report.binaries = await packagedBinaries(packagedDirectory);
    await openSavedProject(page, projectFile);
  }
  await expect(page.locator('.project-title strong')).toHaveText(initial.name);
  await page.locator('[data-workspace-tab=ui]').click();
  await uiPage('preferences');
  const standard = page.locator('.ui-preferences-default');
  await expect(standard.getByRole('slider')).toHaveCount(8);
  for (const label of ['总音量', '环境音量', '对话框不透明度', '角色音量', '点击时停止', '持续到下一段配音', '640 × 360', '恢复初始设置']) await expect(standard.getByRole('button', { name: `编辑${label}`, exact: true })).toHaveCount(1);
  await standard.getByRole('button', { name: '编辑恢复初始设置', exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(output, 'standard-settings-preview.png') });
  await setUiNativeContent(page, false);
  const globalSettings = await openUiGlobalSettings(page);
  await openDisclosureAncestors(page.getByLabel('初始音乐音量', { exact: true }));
  await page.getByLabel('初始音乐音量', { exact: true }).fill('0.65');
  await page.getByLabel('初始角色单独音量', { exact: true }).fill('0.75');
  await globalSettings.getByRole('button', { name: '关闭作品设置', exact: true }).click();
  await expect(globalSettings).toBeHidden();
  ids.music = await preference('音乐音量', 8, 15, 42, 10);
  await page.getByLabel('控件标题', { exact: true }).fill('音乐响度');
  await imageField('滑条底图', '轨道图样');
  const thumbWidth = page.getByLabel('滑块宽度', { exact: true });
  await openDisclosureAncestors(thumbWidth);
  await thumbWidth.fill('29');
  await page.getByLabel('滑块状态', { exact: true }).selectOption('idle');
  await imageField('普通滑块', '普通图样');
  await page.getByLabel('滑块状态', { exact: true }).selectOption('pressed');
  await imageField('按住滑块', '按住图样');
  ids.resolution = await preference('设置下拉菜单', 56, 15, 34, 8);
  const option = page.getByLabel('选项 1 文字', { exact: true });
  await openDisclosureAncestors(option);
  await option.fill('紧凑窗口');
  await imageField('下拉面板底图', '面板图样');
  ids.voices = await button('角色音量', 'voiceSettings', 8, 31, 42);
  ids.reset = await button('恢复初始设置', 'resetPreferences', 8, 45, 42);
  ids.confirm = await button('询问并静音', 'return', 8, 59, 42);
  ids.back = await button('返回', 'return', 56, 82, 34);
  await page.screenshot({ path: path.join(output, 'authored-settings.png') });
  await uiPage('voiceSettings'); await setUiNativeContent(page, false);
  ids.character = await preference('角色单独音量', 10, 25, 60, 12);
  await page.getByLabel('配音角色', { exact: true }).selectOption('char_yu');
  await page.getByLabel('控件标题', { exact: true }).fill('穗的声音');
  ids.voiceBack = await button('返回设置', 'return', 58, 80, 30);
  await uiPage('messageBox');
  await (await openUiObjectPalette(page)).getByRole('button', { name: '创建确认框布局', exact: true }).click();
  const fontSize = page.getByLabel('字号', { exact: true });
  await openDisclosureAncestors(fontSize);
  await fontSize.fill('26');
  await page.screenshot({ path: path.join(output, 'authored-confirmation.png') });
  await checkpoint('通过中文控件创建换肤滑条、下拉选项、角色音量页和可编辑确认框，设置真实类型的玩家初始值。');

  await page.locator('[data-workspace-tab=blueprint]').click();
  await page.locator('.performance-create').getByRole('button', { name: '新建蓝图', exact: true }).click(); ids.graph = (await page.getByLabel('蓝图资源', { exact: true }).inputValue()).slice(6);
  ids.event = (await page.locator('.react-flow__node').first().getAttribute('data-id'))!;
  await page.getByRole('button', { name: '输入与输出', exact: true }).click(); await page.getByLabel('蓝图名称', { exact: true }).fill('确认静音');
  ids.prompt = await node('显示确认框'); await page.getByLabel('提示文字', { exact: true }).fill('是否关闭音乐？ [说明] {说明}');
  ids.yes = await node('设置玩家选项'); await page.getByLabel('设置值', { exact: true }).fill('0');
  await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } });
  ids.read = await node('读取玩家选项');
  ids.no = await node('设置玩家选项');
  await connect(ids.event, 'exec', ids.prompt); await connect(ids.prompt, 'yes', ids.yes); await connect(ids.prompt, 'no', ids.no); await connect(ids.read, 'value', ids.no, 'value');
  await page.screenshot({ path: path.join(output, 'authored-blueprint.png') });
  await page.locator('[data-workspace-tab=ui]').click(); await uiPage('preferences');
  await interaction(ids.confirm);
  await page.getByLabel('点击动作', { exact: true }).selectOption('blueprint'); await page.getByLabel('调用蓝图', { exact: true }).selectOption(ids.graph);
  const saved = await save();
  expect(saved.playerDefaults?.musicVolume).toBe(0.65); expect(saved.playerDefaults?.characterVolume).toBe(0.75);
  expect(saved.blueprints![0].links).toHaveLength(4);
  expect(saved.ui.components.find(component => component.id === ids.character)?.preferenceCharacterId).toBe('char_yu');
  expect(saved.ui.components.find(component => component.id === ids.music)?.slider).toMatchObject({ trackId: 'setting_0', thumbWidth: 29, thumb: { idle: 'setting_1', pressed: 'setting_2' } });
  expect(saved.ui.components.find(component => component.id === ids.resolution)?.selector?.popupBackgroundId).toBe('setting_3');
  const yes = saved.ui.components.find(component => component.action === 'confirmYes')!, no = saved.ui.components.find(component => component.action === 'confirmNo')!;
  ids.confirmYes = yes.id; ids.confirmNo = no.id;
  await page.reload();
  if (packaged) await openSavedProject(page, projectFile);
  await expect(page.locator('.project-title strong')).toHaveText(saved.name);
  await page.locator('[data-workspace-tab=ui]').click(); await uiPage('preferences');
  await expect(page.locator(`.ui-component[data-component-id="${ids.music}"]`)).toHaveCount(1);
  await checkpoint('实际连接确认／取消执行线及设置值数据线，绑定按钮，保存重开后保留参数、素材和连线。');
  report.game = await verifyWindowsExport(page, { project: saved, directory: exported, name: '玩家设置', output, packagedDirectory,
    markers: ['"musicVolume":0.65', '"characterVolume":0.75'] });
  await checkpoint('核对 Windows 发布文件和 PCK 内的玩家初始音量。');
  expect(errors).toEqual([]); report.status = 'passed'; await saveReport(); console.log(`Report: ${path.join(output, 'report.json')}`);
} catch (error) {
  report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error);
  if (page) { await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => undefined); report.visibleText = await page.locator('body').innerText().catch(() => ''); }
  await fs.mkdir(output, { recursive: true }); await saveReport(); console.error(report.error); process.exitCode = 1;
} finally { await closeVerificationApp(application); }
