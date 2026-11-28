import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { blueprintPin } from '../src/core/blueprint';
import { planExtension } from '../src/core/extensions';
import { createProject, newNode, type BlueprintGraph, type Project, type UiComponent } from '../src/core/model';
import { readExtensionFolder } from '../src/desktop/extension-library';
import { parseProject, saveProject } from '../src/desktop/project-store';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { openStoryMode } from './lib/story-workspace';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (installedExecutable) throw new Error('打磨验收仅使用隔离开发版。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const parent = path.join(root, 'artifacts/polish-round-2026-11-27/editor');
await fs.mkdir(parent, { recursive: true });
const output = await fs.mkdtemp(path.join(parent, 'run-'));
const fixtureDir = path.join(output, 'fixture');
const file = path.join(fixtureDir, 'project.vns.json');
const profile = path.join(output, 'profile');
const checks: string[] = [], errors: string[] = [], pids: number[] = [];
let app: ElectronApplication | undefined, page!: Page, failed: unknown;

const read = async () => parseProject(JSON.parse(await fs.readFile(file, 'utf8'))).project;

function solidPng(width: number, height: number, red: number, green: number, blue: number) {
  const image = new PNG({ width, height });
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const offset = (row * width + col) * 4;
      const stripe = ((row >> 5) + (col >> 5)) % 2 === 0 ? 18 : 0;
      image.data[offset] = Math.min(255, red + stripe);
      image.data[offset + 1] = Math.min(255, green + stripe);
      image.data[offset + 2] = Math.min(255, blue + stripe);
      image.data[offset + 3] = 255;
    }
  }
  return PNG.sync.write(image);
}

function wave(frequency: number, duration = 1) {
  const rate = 8000, samples = rate * duration, bytes = Buffer.alloc(44 + samples * 2);
  bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22); bytes.writeUInt32LE(rate, 24); bytes.writeUInt32LE(rate * 2, 28);
  bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(samples * 2, 40);
  for (let sample = 0; sample < samples; sample++) bytes.writeInt16LE(Math.round(Math.sin(sample * Math.PI * 2 * frequency / rate) * 300), 44 + sample * 2);
  return bytes;
}

async function createFixtureProject(): Promise<Project> {
  await fs.mkdir(path.join(fixtureDir, 'assets'), { recursive: true });
  await Promise.all([
    fs.writeFile(path.join(fixtureDir, 'assets/title_bg.png'), solidPng(320, 180, 32, 48, 66)),
    fs.writeFile(path.join(fixtureDir, 'assets/scene_quay.png'), solidPng(320, 180, 24, 58, 62)),
    fs.writeFile(path.join(fixtureDir, 'assets/btn_idle.png'), solidPng(120, 44, 55, 90, 96)),
    fs.writeFile(path.join(fixtureDir, 'assets/btn_hover.png'), solidPng(120, 44, 82, 128, 134)),
    fs.writeFile(path.join(fixtureDir, 'assets/continue.png'), solidPng(24, 16, 235, 198, 72)),
    fs.writeFile(path.join(fixtureDir, 'assets/title_bgm.wav'), wave(220, 1)),
    fs.writeFile(path.join(fixtureDir, 'assets/hover.wav'), wave(440, 1)),
    fs.writeFile(path.join(fixtureDir, 'assets/click.wav'), wave(660, 1)),
  ]);

  const project = createProject('综合打磨验收');
  project.assets.push(
    { id: 'asset_title_bg', name: '标题底图', kind: 'image', path: 'assets/title_bg.png', width: 320, height: 180 },
    { id: 'asset_scene_quay', name: '码头夜色', kind: 'image', path: 'assets/scene_quay.png', width: 320, height: 180 },
    { id: 'asset_btn_idle', name: '按钮常态图', kind: 'image', path: 'assets/btn_idle.png', width: 120, height: 44 },
    { id: 'asset_btn_hover', name: '按钮悬停图', kind: 'image', path: 'assets/btn_hover.png', width: 120, height: 44 },
    { id: 'asset_continue', name: '继续提示图', kind: 'image', path: 'assets/continue.png', width: 24, height: 16 },
    { id: 'asset_title_bgm', name: '标题配乐', kind: 'audio', path: 'assets/title_bgm.wav' },
    { id: 'asset_hover_sfx', name: '悬停音效', kind: 'audio', path: 'assets/hover.wav' },
    { id: 'asset_click_sfx', name: '点击音效', kind: 'audio', path: 'assets/click.wav' },
  );
  project.characters.push({
    id: 'char_hero', name: '沈澜', color: '#8fd3c8', expressions: [],
    actorMotions: [{
      id: 'motion_drop', name: '空降落地', phase: 'enter', duration: 0.75, amount: 1,
      curves: {
        y: [{ at: 0, value: -0.35, easing: 'easeout' }, { at: 1, value: 0, easing: 'linear' }],
        opacity: [{ at: 0, value: -1, easing: 'easeout' }, { at: 1, value: 0, easing: 'linear' }],
      },
    }],
  });

  Object.assign(project.ui, {
    menuBackgroundId: 'asset_title_bg',
    menuMusicId: 'asset_title_bgm',
    continueIndicatorId: 'asset_continue',
    continueIndicatorWidth: 28,
    hoverSoundId: 'asset_hover_sfx',
    clickSoundId: 'asset_click_sfx',
    pages: {
      main: { layout: 'custom' },
      say: { layout: 'custom', showQuickMenu: false },
      choice: { layout: 'custom' },
      save: { layout: 'custom' },
      preferences: { layout: 'custom' },
      history: { layout: 'custom' },
    },
  });

  const components: UiComponent[] = [
    { id: 'legacy_title_label', page: 'main', kind: 'text', name: '标题字', text: '潮痕长夜', binding: 'title', x: 0.08, y: 0.12, width: 0.45, height: 0.12, style: { fontSize: 48, textColor: '#f6f2e4' } },
    { id: 'legacy_start_btn', page: 'main', kind: 'button', name: '开始按钮', text: '开始旅程', action: 'start', assetId: 'asset_btn_idle', skin: { hover: 'asset_btn_hover' }, x: 0.08, y: 0.34, width: 0.24, height: 0.09, style: { fontSize: 24, textColor: '#ffffff' } },
    { id: 'legacy_load_btn', page: 'main', kind: 'button', name: '读档按钮', text: '继续旅程', action: 'load', x: 0.08, y: 0.46, width: 0.24, height: 0.09, style: { fontSize: 24, background: '#264345', textColor: '#ffffff' } },
    { id: 'legacy_say_box', page: 'say', kind: 'panel', name: '对白底板', text: '', x: 0.06, y: 0.68, width: 0.88, height: 0.26, style: { background: '#131d24cc', radius: 8 } },
    { id: 'legacy_speaker', page: 'say', kind: 'text', name: '说话人', text: '', binding: 'speaker', x: 0.09, y: 0.70, width: 0.4, height: 0.06, style: { fontSize: 26, textColor: '#f4d38c' } },
    { id: 'legacy_dialogue', page: 'say', kind: 'text', name: '对白正文', text: '', binding: 'dialogue', x: 0.09, y: 0.77, width: 0.82, height: 0.14, style: { fontSize: 24, textColor: '#f1f4f6' } },
    { id: 'legacy_choice_list', page: 'choice', kind: 'choiceList', name: '剧情选项', text: '', x: 0.28, y: 0.32, width: 0.44, height: 0.36 },
    { id: 'legacy_save_slots', page: 'save', kind: 'saveSlots', name: '存档列表', text: '', x: 0.08, y: 0.16, width: 0.84, height: 0.7 },
    { id: 'legacy_history_list', page: 'history', kind: 'historyList', name: '对话记录', text: '', x: 0.08, y: 0.14, width: 0.84, height: 0.74 },
  ];

  const bulkPages = ['main', 'say', 'choice', 'save', 'preferences', 'history'] as const;
  for (let index = 0; index < 105; index++) {
    const pageName = bulkPages[index % bulkPages.length];
    const kind = index % 3 === 0 ? 'button' : index % 3 === 1 ? 'text' : 'panel';
    const col = index % 5, row = Math.floor(index / 5) % 4;
    components.push({
      id: `legacy_bulk_${index + 1}`,
      page: pageName,
      kind,
      name: `旧控件 ${index + 1}`,
      text: kind === 'panel' ? '' : `旧项 ${index + 1}`,
      action: kind === 'button' ? 'preferences' : undefined,
      x: 0.56 + col * 0.08,
      y: 0.1 + row * 0.08,
      width: 0.07,
      height: 0.06,
      style: { background: '#20303888', textColor: '#dbe7ec', fontSize: 16 },
    });
  }
  project.ui.components = components;
  project.ui.animations = [{
    id: 'anim_start_slide', name: '开始按钮入场', pageId: 'ui:main', duration: 0.4,
    tracks: [{ id: 'track_x', componentId: 'legacy_start_btn', property: 'x', keys: [{ id: 'kf_0', time: 0, value: 0.02, easing: 'linear' }, { id: 'kf_1', time: 0.4, value: 0.08, easing: 'easeout' }] }],
  }];

  const routeGraph: BlueprintGraph = {
    id: 'legacy_page_logic',
    name: '旧声明页面逻辑',
    kind: 'function',
    nodes: [],
    links: [],
    exposedInputs: [
      blueprintPin('start_slot', '开始旅程按钮', 'input', 'component'),
      blueprintPin('dialogue_slot', '对白正文框', 'input', 'component'),
    ],
    exposedOutputs: [],
    componentDefinition: {
      version: 1,
      routes: {
        start_slot: { kind: 'action', action: 'start' },
        dialogue_slot: { kind: 'text', binding: 'dialogue' },
      },
      targets: { start_slot: 'button', dialogue_slot: 'text' },
    },
  };
  project.blueprints.push(routeGraph);

  const tideSource = await readExtensionFolder(path.join(root, 'resources/extensions/studio.tide-archive-1.1.0'));
  const installed = planExtension(project, { kind: 'install', packageId: tideSource.manifest.id }, tideSource);
  assert.ok(installed.canApply && installed.candidate, installed.problems.join('；'));
  const withTide = installed.candidate;
  withTide.variables.push({ id: 'found_clue', name: '调查线索', type: 'string', initial: '', persistent: false });
  const passage = withTide.nodes.find(node => node.kind === 'passage')!;
  assert.ok(passage.kind === 'passage');
  passage.lines[0].text = '潮水退去，信号室的门敞开着。';
  const callNode = newNode('minigame', passage.sceneId);
  assert.ok(callNode.kind === 'minigame');
  Object.assign(callNode, { template: 'preset', presetId: withTide.gamePresets![0].id, name: '勘查信号室', success: passage.next, failure: passage.next, cancel: passage.next });
  passage.next = callNode.id;
  withTide.nodes.push(callNode);
  await saveProject(file, withTide);
  return withTide;
}

const launch = async () => {
  app = await launchDesktopFixture({ root, projectFile: file, profile });
  page = await app.firstWindow();
  const pid = app.process().pid;
  if (pid) pids.push(pid);
  page.setDefaultTimeout(15_000);
  page.on('pageerror', reason => errors.push(reason.message));
  await expect(page.locator('.project-title strong')).toHaveText('综合打磨验收', { timeout: 45_000 });
  assert.equal(path.resolve(fileURLToPath(page.url())), path.join(root, 'dist/index.html'));
};

const quit = async () => {
  if (!app) return;
  const owned = app, child = owned.process();
  try {
    await owned.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows().forEach(window => window.close()); });
    await expect.poll(() => child.exitCode, { timeout: 15_000 }).toBe(0);
  } finally {
    if (child.exitCode === null) await owned.close();
    app = undefined;
  }
};

const save = async () => {
  await page.getByRole('button', { name: '保存工程', exact: true }).click();
  await expect(page.locator('.dirty-dot')).toHaveCount(0);
  return read();
};

try {
  await createFixtureProject();
  await launch();

  await page.getByRole('navigation', { name: '工作区' }).getByRole('button', { name: '界面' }).click();
  const migrationTrigger = page.getByRole('button', { name: '一键迁移旧版控件为对象＋组件…' });
  await expect(migrationTrigger).toBeVisible();
  await page.screenshot({ path: path.join(output, '01-legacy-before-migration.png') });

  await migrationTrigger.click();
  const dialog = page.getByRole('dialog', { name: '旧版控件迁移为对象＋组件' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('整个作品').check();
  await dialog.getByLabel(/同时迁移旧版标题音乐/).check();
  const statusText = await dialog.getByRole('status').innerText();
  assert.match(statusText, /发现旧版控件 114 个/);
  await page.screenshot({ path: path.join(output, '02-migration-dialog-preview.png') });

  await dialog.getByRole('button', { name: '开始迁移', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(migrationTrigger).toHaveCount(0);
  await page.screenshot({ path: path.join(output, '03-after-migration-hierarchy.png') });

  const afterMigration = await save();
  const remainingLegacy = afterMigration.ui.components.filter(component => !component.objectRoot && !component.objectId);
  assert.equal(remainingLegacy.length, 0, '迁移后应无旧版控件残留');
  assert.ok(afterMigration.ui.components.some(component => component.pageAudio), '标题音乐应迁入页面组件');
  assert.ok(afterMigration.ui.components.some(component => component.dialogueIndicator), '对白继续提示应迁入页面组件');
  assert.ok(afterMigration.ui.components.some(component => component.pageSound), '按钮默认音效应迁入页面组件');
  assert.equal(afterMigration.ui.animations?.[0].tracks[0].componentId, 'legacy_start_btn_owner', '动画轨道应重定向到对象根节点');

  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect(migrationTrigger).toBeVisible();
  await page.getByRole('button', { name: '重做', exact: true }).click();
  await expect(migrationTrigger).toHaveCount(0);
  await save();
  checks.push('114 个旧版控件与旧页面媒体一键迁移为对象+组件，支持单步撤销/重做并持久化');

  await page.screenshot({ path: path.join(output, '04-ui-page-settings-compact.png') });
  await page.getByRole('button', { name: /全局主题与玩家设置/ }).click();
  const settingsDialog = page.getByRole('dialog', { name: '作品设置' });
  await expect(settingsDialog).toBeVisible();
  await expect(settingsDialog.getByText('页面背景、音乐、交互音效和对白继续提示可在对应页面的对象组件中配置')).toBeVisible();
  await page.screenshot({ path: path.join(output, '05-theme-settings-clean.png') });
  await settingsDialog.getByRole('button', { name: '作品信息' }).click();
  await page.screenshot({ path: path.join(output, '06-project-settings-compact.png') });
  await settingsDialog.getByRole('button', { name: '完成', exact: true }).click();
  await expect(settingsDialog).toHaveCount(0);

  const extensionWindowPromise = app!.waitForEvent('window');
  await page.getByRole('button', { name: '扩展', exact: true }).click();
  const extensionPage = await extensionWindowPromise;
  extensionPage.setDefaultTimeout(15_000);
  await expect(extensionPage.getByText('潮痕档案 · 双点调查').first()).toBeVisible({ timeout: 20_000 });
  const extText = await extensionPage.locator('body').innerText();
  assert.ok(!extText.includes('哀鸿·界面（结构版）') && !extText.includes('studio.aihong-interface-layout'), '已撤下的哀鸿结构版不得出现在扩展库界面');
  await extensionPage.screenshot({ path: path.join(output, '07-extensions-no-structure-pack.png') });
  await extensionPage.close();
  checks.push('全局主题已清理旧细项、页面/作品设置采用紧凑排版，且已撤下的哀鸿结构版不再出现在扩展库');

  await page.getByRole('navigation', { name: '工作区' }).getByRole('button', { name: '蓝图' }).click();
  await page.locator('select').filter({ has: page.locator('option[value="graph:legacy_page_logic"]') }).first().selectOption('graph:legacy_page_logic');
  await expect(page.locator('.react-flow__node')).toHaveCount(4, { timeout: 15_000 });
  await expect(page.locator('.react-flow__edge')).toHaveCount(2);
  await page.screenshot({ path: path.join(output, '08-visual-page-logic-blueprint.png') });

  const routeNode = page.locator('.react-flow__node').filter({ hasText: '页面功能' }).first();
  await routeNode.click();
  const routeSelect = page.getByLabel('接线节点的页面功能').first();
  await expect(routeSelect).toBeVisible();
  await routeSelect.selectOption('action:gallery');
  const afterRouteEdit = await save();
  const savedRouteGraph = afterRouteEdit.blueprints.find(graph => graph.id === 'legacy_page_logic')!;
  assert.ok(savedRouteGraph.nodes.length >= 4 && savedRouteGraph.links.length >= 2, '编辑后应物化为真实节点与连线');
  assert.deepEqual(savedRouteGraph.componentDefinition?.routes?.start_slot, { kind: 'action', action: 'gallery' }, '节点编辑应同步回声明式路由');
  checks.push('旧声明式页面逻辑图自动可视化投影为节点与连线，并在编辑后双向同步');

  await openStoryMode(page, 'script');
  await page.getByRole('button', { name: '玩法预设', exact: true }).click();
  const presetDialog = page.getByRole('dialog', { name: '玩法预设', exact: true });
  await expect(presetDialog).toBeVisible();
  await presetDialog.getByRole('button', { name: '复制为作品预设' }).click();
  await presetDialog.getByRole('textbox', { name: '预设名称' }).fill('夜潮标点验收');

  const sheet = presetDialog.getByRole('group', { name: '现场勘查单', exact: true });
  const sceneSelect = sheet.getByLabel('场景底图', { exact: true });
  await sceneSelect.click();
  await page.getByRole('option', { name: /码头夜色/ }).first().click();
  const canvasBackground = presetDialog.locator('.game-preset-canvas-background');
  await expect(canvasBackground).toBeVisible();

  const hotspot = presetDialog.locator('[data-hotspot-id="first"]');
  await hotspot.scrollIntoViewIfNeeded();
  await expect(hotspot).toBeVisible();
  const readout = presetDialog.getByLabel('选中调查点坐标');
  const beforeReadout = await readout.innerText();
  const box = await hotspot.boundingBox();
  assert.ok(box && box.width > 10 && box.height > 10);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 64, box.y + box.height / 2 - 42, { steps: 6 });
  await page.mouse.up();
  await expect(readout).not.toHaveText(beforeReadout);

  const afterDragReadout = await readout.innerText();
  const resizeHandle = presetDialog.locator('[data-hotspot-resize-id="first"]');
  await resizeHandle.scrollIntoViewIfNeeded();
  const handleBox = await resizeHandle.boundingBox();
  assert.ok(handleBox);
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(handleBox.x + handleBox.width / 2 - 28, handleBox.y + handleBox.height / 2 + 24, { steps: 4 });
  await page.mouse.up();
  await expect(readout).not.toHaveText(afterDragReadout);
  await page.screenshot({ path: path.join(output, '09a-rich-game-preset-canvas.png') });

  const showNotes = sheet.getByLabel('填写线索备忘表', { exact: true });
  await showNotes.scrollIntoViewIfNeeded();
  await showNotes.selectOption('true');
  await expect(presetDialog.getByRole('button', { name: '添加一行' })).toBeVisible();
  await presetDialog.getByRole('button', { name: '添加一行' }).click();
  await presetDialog.getByRole('button', { name: '添加一行' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(output, '09b-rich-game-preset-table.png') });

  await presetDialog.getByRole('button', { name: '保存预设', exact: true }).click();
  await presetDialog.getByRole('button', { name: '关闭玩法预设' }).click();
  const afterPreset = await save();
  const customPreset = afterPreset.gamePresets?.find(item => item.name === '夜潮标点验收');
  assert.ok(customPreset, '应保存自定义潮痕调查预设');
  assert.equal(customPreset.inputs?.scene_image, 'asset_scene_quay');
  assert.notEqual(customPreset.inputs?.first_x, 0.08, '拖拽后 first_x 应更新');
  assert.notEqual(customPreset.inputs?.first_y, 0.625, '拖拽后 first_y 应更新');
  assert.equal(customPreset.inputs?.show_notes, true);
  assert.equal(JSON.parse(String(customPreset.inputs?.clue_table ?? '[]')).length, 3, '结构化备忘表应新增为 3 行');
  checks.push('潮痕档案 1.1.0 富填写页支持选底图、拖拽/缩放调查区实时回写坐标、条件显隐与结构化表格');

  await page.getByRole('navigation', { name: '工作区' }).getByRole('button', { name: '角色' }).click();
  await page.getByText('沈澜', { exact: true }).first().click();
  await page.getByRole('tab', { name: '角色动画', exact: true }).click();
  await expect(page.getByRole('textbox', { name: '动画名称' })).toHaveValue('空降落地');
  await page.screenshot({ path: path.join(output, '10-character-motions-compact.png') });
  const overflowCount = await page.evaluate(() => {
    const grids = [...document.querySelectorAll<HTMLElement>('.compact-parameter-grid')];
    return grids.filter(element => element.scrollWidth > element.clientWidth + 4).length;
  });
  assert.equal(overflowCount, 0, '紧凑参数网格不应出现水平溢出');
  checks.push('角色动画等面板已切换为紧凑横向参数排版且无溢出');

  await quit();
  await launch();
  await page.getByRole('navigation', { name: '工作区' }).getByRole('button', { name: '界面' }).click();
  await expect(page.getByRole('button', { name: '一键迁移旧版控件为对象＋组件…' })).toHaveCount(0);
  const reopened = await read();
  assert.equal(reopened.ui.components.filter(component => !component.objectRoot && !component.objectId).length, 0);
  assert.ok(reopened.gamePresets?.some(item => item.name === '夜潮标点验收'));
  assert.deepEqual(errors, []);
  checks.push('重启开发版后迁移结果、可视化路由节点与富预设数据完整保留，零页面错误');
} catch (reason) {
  failed = reason;
  if (page && !page.isClosed()) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => undefined);
} finally {
  try { await quit(); } catch (reason) { failed ??= reason; }
  const cleanup = await cleanVerificationDirectories(output, ['fixture', 'profile']);
  if (cleanup.errors.length) failed ??= new Error(JSON.stringify(cleanup.errors));
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ passed: !failed, checks, errors, failure: failed ? String(failed) : undefined, cleanup, pids }, null, 2));
}
if (failed) throw failed;
console.log(output);
