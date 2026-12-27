import { saveProject } from '../src/desktop/project-store';
import { closeVerificationApp, openSavedProject, packagedBinaries, savedProject, verificationEnvironment, verifyWindowsExport } from './verify-installed';
import { fitBlueprintCanvas } from './lib/blueprint-canvas';
import { openDisclosureAncestors } from './lib/ui-disclosures';
import { createUiDesignObject, editUiDesignMember, openUiObjectPalette, saveWorkbenchProject } from './lib/ui-design-controls';
import { writeUiSpineFixtureAssets } from './lib/ui-spine-fixture';
import { insertUiObject } from '../src/core/ui-objects';
import { _electron as electron, expect, type ElectronApplication, type Page } from '@playwright/test';
import { promises as fs } from 'node:fs';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { assetFiles, createProject } from '../src/core/model';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packaged = process.argv.includes('--packaged');
const output = path.join(root, 'artifacts', packaged ? 'spine-packaged-verification' : 'spine-authoring-verification', new Date().toISOString().replaceAll(':', '-'));
const deployment = path.join(os.tmpdir(), `vns-spine-${randomUUID().slice(0, 8)}`);
const input = path.join(deployment, 'project'), profile = path.join(deployment, 'profile'), exportsDir = path.join(deployment, 'export');
const projectFile = path.join(input, 'project.vns.json');
const errors: string[] = [], checks: string[] = [], dialogs: string[] = [];
const ids: Record<string, string> = {};
let application: ElectronApplication | undefined, page: Page | undefined;
const report: Record<string, unknown> = { status: 'running', packaged, output, deployment, checks, errors, dialogs };
const saveReport = () => fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
async function checkpoint(message: string) { checks.push(message); await saveReport(); console.log(message); }
async function save() {
  await saveWorkbenchProject(page!, 30_000);
  const project = await savedProject(projectFile);
  await fs.writeFile(path.join(output, 'saved-project.json'), JSON.stringify(project, null, 2));
  return project;
}
async function connect(from: string, fromPin: string, to: string, toPin: string) {
  await fitBlueprintCanvas(page!);
  await page!.locator(`.react-flow__node[data-id="${from}"] .react-flow__handle[data-handleid="${fromPin}"]`).click();
  await page!.locator(`.react-flow__node[data-id="${to}"] .react-flow__handle[data-handleid="${toPin}"]`).click();
}
async function node(name: string) {
  await page!.getByLabel('搜索蓝图节点').fill(name);
  await page!.locator('.blueprint-library-node').getByText(name, { exact: true }).click();
  return (await page!.locator('.react-flow__node.selected').getAttribute('data-id'))!;
}
async function graph(name: string) {
  await page!.locator('.performance-create').getByRole('button', { name: '新建蓝图', exact: true }).click();
  const id = (await page!.getByLabel('蓝图资源', { exact: true }).inputValue()).slice(6);
  const event = (await page!.locator('.react-flow__node').first().getAttribute('data-id'))!;
  await page!.getByRole('button', { name: '输入与输出', exact: true }).click();
  await page!.getByLabel('蓝图名称', { exact: true }).fill(name);
  return { id, event };
}
async function property(component: string, key: string, value: string | boolean) {
  const id = await node('设置组件属性');
  const properties = page!.locator('.blueprint-properties');
  await properties.getByLabel('界面组件', { exact: true }).selectOption(component);
  await properties.locator('.blueprint-property-select').selectOption(key);
  const field = properties.locator('[data-property-id="' + key + '"] .blueprint-pin-value').locator(typeof value === 'boolean' ? 'select' : 'input, textarea');
  if (typeof value === 'boolean') await field.selectOption(String(value)); else await field.fill(value);
  return id;
}
async function bounds(left: number, top: number, width: number, height: number) {
  const units = page!.getByLabel('位置尺寸单位', { exact: true });
  await openDisclosureAncestors(units);
  await units.selectOption('percent');
  for (const [label, value] of [['横向位置 %', left], ['纵向位置 %', top], ['宽度 %', width], ['高度 %', height]] as const) await page!.getByLabel(label, { exact: true }).fill(String(value));
}
async function uiComponent(kind: '文字' | '按钮', name: string, left: number, width: number, top = 3) {
  const id = await createUiDesignObject(page!, kind === '按钮' ? 'button' : 'text');
  await page!.getByLabel('控件显示名称', { exact: true }).fill(name);
  await bounds(left, top, width, 5);
  const member = await editUiDesignMember(page!, id, { name: '文字', group: 'content' });
  await page!.getByLabel('文字', { exact: true }).fill(name);
  const fontSize = page!.getByLabel('字号', { exact: true });
  await openDisclosureAncestors(fontSize);
  await fontSize.fill('24');
  return kind === '按钮' ? id : member;
}

try {
  await fs.mkdir(output, { recursive: true }); await fs.mkdir(profile, { recursive: true }); await fs.mkdir(exportsDir, { recursive: true });
  const source = path.join(deployment, 'source');
  await writeUiSpineFixtureAssets(source);
  const rig = path.join(source, 'assets/rig-a');
  const texture = path.join(rig, 'texture.png');
  await fs.rename(path.join(rig, 'page.png'), texture);
  const initial = createProject('骨骼动画与蓝图验证');
  initial.nodes.find(node => node.kind === 'passage')!.lines[0].text = '开始骨骼动画演示。';
  insertUiObject(initial, 'ui:main', 'button', { text: '开始游戏', action: 'start', x: .4, y: .8, width: .2, height: .1 });
  await saveProject(projectFile, initial);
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
  const presetFile = path.join(deployment, 'preset/project.vns.json');
  await application.evaluate(({ dialog }, paths) => {
    const recorded: string[] = []; (globalThis as any).__spineDialogs = recorded;
    dialog.showOpenDialog = (async (...args: unknown[]) => {
      const options = args.at(-1) as { title: string }; recorded.push(options.title);
      if (options.title.startsWith('导入骨骼动画')) return { canceled: false, filePaths: [paths.skeleton] };
      if (options.title.startsWith('为图集')) return { canceled: false, filePaths: [paths.texture] };
      throw new Error(`意外的打开对话框： ${options.title}`);
    }) as typeof dialog.showOpenDialog;
    dialog.showSaveDialog = (async (...args: unknown[]) => {
      const options = args.at(-1) as { title: string }; recorded.push(options.title);
      if (options.title === '保存作品') return { canceled: false, filePath: paths.preset };
      throw new Error(`意外的保存对话框： ${options.title}`);
    }) as typeof dialog.showSaveDialog;
  }, { skeleton: path.join(rig, 'rig.json'), texture, preset: presetFile });
  await expect(page.locator('.project-title strong')).toHaveText(initial.name);
  await page.locator('[data-workspace-tab=assets]').click();
  await page.locator('.content-workspace').getByRole('button', { name: '导入', exact: true }).click();
  await page.getByRole('button', { name: '导入骨骼动画', exact: true }).click();
  await expect(page.locator('.asset-spine-preview canvas')).toHaveAttribute('data-spine-state', 'playing', { timeout: 30_000 });
  await page.getByRole('button', { name: '暂停预览', exact: true }).click();
  await expect(page.locator('.asset-spine-preview canvas')).toHaveAttribute('data-spine-state', 'paused');
  const pausedAt = await page.locator('.asset-spine-preview canvas').getAttribute('data-spine-time');
  await page.waitForTimeout(120);
  expect(await page.locator('.asset-spine-preview canvas').getAttribute('data-spine-time')).toBe(pausedAt);
  await checkpoint('素材库导入骨骼数据、图集和改名的贴图，实时素材预览可暂停。');

  await page.locator('[data-workspace-tab=ui]').click();
  await page.getByLabel('设计页面').selectOption('main');
  await (await openUiObjectPalette(page)).locator('[data-ui-create-kind="spine"]').click();
  const rigObject = (await page.locator('.ui-hierarchy-row.selected').getAttribute('data-hierarchy-id'))!;
  await page.getByLabel('控件显示名称', { exact: true }).fill('标题实时动画');
  await bounds(0, 0, 100, 100);
  await page.getByLabel('显示层级', { exact: true }).fill('0.5');
  ids.rig = await editUiDesignMember(page, rigObject, { group: 'content' });
  await openDisclosureAncestors(page.getByLabel('骨骼布局', { exact: true }));
  await page.getByLabel('骨骼布局', { exact: true }).selectOption('manual');
  await page.getByLabel('骨骼缩放', { exact: true }).fill('0.32');
  await page.getByLabel('纵向原点 %', { exact: true }).fill(String(543 / 1080 * 100));
  await expect(page.locator('.ui-component.spine canvas')).toHaveAttribute('data-spine-state', 'playing');
  ids.pause = await uiComponent('按钮', '暂停动画', 4, 10);
  await page.locator('[data-hierarchy-id="' + ids.pause + '"]').click();
  ids.pauseAction = await editUiDesignMember(page, ids.pause, { name: '点击交互', group: 'interaction' });
  ids.resume = await uiComponent('按钮', '继续动画', 15, 10);
  ids.half = await uiComponent('按钮', '半速播放', 26, 10);
  ids.toggle = await uiComponent('按钮', '显示或隐藏', 37, 12);
  ids.reset = await uiComponent('按钮', '恢复动画', 50, 10);
  ids.status = await uiComponent('文字', '播放中', 4, 40, 9);
  await page.screenshot({ path: path.join(output, 'authored-ui.png') });
  await checkpoint('通过界面工具添加骨骼组件、恢复原点与缩放，并创建控制按钮和状态文字。');

  await page.locator('[data-workspace-tab=blueprint]').click();
  for (const [key, title, paused] of [['pause', '暂停标题动画', true], ['resume', '继续标题动画', false]] as const) {
    const animationGraph = await graph(title); ids[`${key}Graph`] = animationGraph.id;
    let first = animationGraph.event;
    if (!paused) {
      first = await node('播放骨骼动画');
      await page.getByLabel('重新开始', { exact: true }).selectOption('false');
      await connect(animationGraph.event, 'exec', first, 'exec_in');
    }
    const pause = await node('暂停骨骼动画'); await page.getByLabel('暂停', { exact: true }).selectOption(String(paused));
    const status = await property(ids.status, 'text', paused ? '已暂停 [原始文字] {原始文字}' : '播放中');
    const selected = await property(ids.pauseAction, 'selected', paused);
    await connect(first, first === animationGraph.event ? 'exec' : 'exec_out', pause, 'exec_in'); await connect(pause, 'exec_out', status, 'exec_in'); await connect(status, 'exec_out', selected, 'exec_in');
  }
  const half = await graph('标题动画半速'); ids.halfGraph = half.id;
  const speed = await node('设置动画速度'); await page.getByLabel('播放速度', { exact: true }).fill('0.5');
  const halfText = await property(ids.status, 'text', '半速播放');
  await connect(half.event, 'exec', speed, 'exec_in'); await connect(speed, 'exec_out', halfText, 'exec_in');
  const toggle = await graph('切换动画显示'); ids.toggleGraph = toggle.id;
  const get = await node('读取组件属性'); await page.getByLabel('界面组件', { exact: true }).selectOption(ids.rig);
  const branch = await node('条件分支');
  const hide = await property(ids.rig, 'visible', false);
  await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } });
  const show = await property(ids.rig, 'visible', true);
  await connect(toggle.event, 'exec', branch, 'exec_in'); await connect(get, 'value', branch, 'condition');
  await connect(branch, 'true', hide, 'exec_in'); await connect(branch, 'false', show, 'exec_in');
  const reset = await graph('恢复初始动画'); ids.resetGraph = reset.id;
  const resetNode = await node('重置组件'); await page.getByLabel('界面组件', { exact: true }).selectOption(ids.rig);
  await connect(reset.event, 'exec', resetNode, 'exec_in');
  await page.screenshot({ path: path.join(output, 'authored-blueprint.png') });
  await checkpoint('从中文节点库创建暂停、继续、调速、读取属性与条件分支、重置蓝图，并实际连接执行线和数据线。');

  await page.locator('[data-workspace-tab=ui]').click();
  for (const key of ['pause', 'resume', 'half', 'toggle', 'reset']) {
    await page.locator('[data-hierarchy-id="' + ids[key] + '"]').click();
    ids[key + 'Action'] = await editUiDesignMember(page, ids[key], { name: '点击交互', group: 'interaction' });
    await page.getByLabel('点击动作', { exact: true }).selectOption('blueprint');
    await page.getByLabel('调用蓝图', { exact: true }).selectOption(ids[`${key}Graph`]);
  }
  const saved = await save();
  expect(saved.blueprints).toHaveLength(5); expect(saved.assets.some(asset => asset.kind === 'video')).toBe(false);
  for (const file of assetFiles(saved.assets.find(asset => asset.kind === 'spine')!)) await fs.access(path.join(input, file));
  await page.reload();
  if (packaged) await openSavedProject(page, projectFile);
  await expect(page.locator('.project-title strong')).toHaveText(saved.name);
  await page.locator('[data-workspace-tab=ui]').click();
  await expect(page.locator('.ui-component.spine canvas')).toHaveAttribute('data-spine-state', 'playing', { timeout: 20_000 });
  await checkpoint('按钮绑定蓝图后保存并重开，组件、骨骼配套文件、动画参数和连线完整保留。');
  const game = await verifyWindowsExport(page, { project: saved, directory: exportsDir, name: '骨骼动画', output, packagedDirectory,
    markers: ['"animationData":', 'res://media/title-', '.vnsmesh', ids.rig] });
  report.game = game;
  await checkpoint('检查 Windows 发布文件和 PCK 内的标题动画与网格。');
  const templateId = randomUUID();
  await saveProject(path.join(profile, 'templates', templateId, 'project.vns.json'), saved, input);
  await page.reload();
  if (packaged) await openSavedProject(page, projectFile);
  await page.getByRole('button', { name: '新建工程', exact: true }).click();
  await page.getByLabel('工程模板', { exact: true }).selectOption('user:' + templateId);
  await page.getByLabel('作品名称', { exact: true }).fill('独立骨骼动画副本');
  await page.getByRole('button', { name: '创建作品', exact: true }).click();
  await expect(page.locator('.project-title strong')).toHaveText('独立骨骼动画副本');
  await saveWorkbenchProject(page, 30_000);
  const preset = await savedProject(presetFile);
  expect(preset.id).not.toBe(initial.id);
  expect(preset.ui.components.filter(component => component.kind === 'spine')).toHaveLength(1);
  expect(preset.blueprints?.map(graph => graph.name)).toEqual(saved.blueprints?.map(graph => graph.name));
  expect(preset.assets.some(asset => asset.kind === 'video')).toBe(false);
  for (const relative of preset.assets.flatMap(assetFiles)) await fs.access(path.join(deployment, 'preset', relative));
  await page.locator('[data-workspace-tab=ui]').click();
  await expect(page.locator('.ui-component.spine canvas')).toHaveAttribute('data-spine-state', 'playing');
  await page.screenshot({ path: path.join(output, 'new-project-template.png') });
  await checkpoint('从隔离配置中的模板创建独立副本，保留配套资源、组件和五张控制蓝图。');
  await page.getByRole('button', { name: '试玩', exact: true }).click();
  await expect(page.locator('.play-workspace')).toHaveAttribute('data-preview-state', 'running', { timeout: 60_000 });
  await page.locator('.play-stop').click();
  await checkpoint('从新建模板副本启动并停止 Godot 试玩。');
  dialogs.push(...await application.evaluate(() => (globalThis as any).__spineDialogs));
  expect(errors).toEqual([]); report.status = 'passed'; await saveReport();
  console.log(JSON.stringify({ report: path.join(output, 'report.json'), projectFile, game }));
} catch (error) {
  report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error);
  if (page) { await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => undefined); report.visibleText = await page.locator('body').innerText().catch(() => ''); }
  await saveReport(); console.error(report.error); process.exitCode = 1;
} finally { await closeVerificationApp(application); }
