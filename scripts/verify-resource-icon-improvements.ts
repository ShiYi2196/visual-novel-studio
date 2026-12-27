import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect } from '@playwright/test';
import { PNG } from 'pngjs';
import { createProject, projectSchema } from '../src/core/model';
import { projectToText } from '../src/core/text-script';
import { assetSourcePath, loadProject } from '../src/desktop/project-store';
import { saveWorkbenchProject } from './lib/ui-design-controls';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { openStoryMode } from './lib/story-workspace';

const root = path.resolve('.'), output = path.join(root, 'artifacts/resource-icon-improvements', new Date().toISOString().replaceAll(':', '-'));
const directory = path.join(output, 'project'), external = path.join(output, 'external');
await fs.mkdir(directory, { recursive: true }); await fs.mkdir(external);
const writeImage = async (file: string, color: number[]) => { const png = new PNG({ width: 80, height: 40 }); for (let at = 0; at < png.data.length; at += 4) png.data.set(color, at); await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, PNG.sync.write(png)); };
const copyImage = path.join(external, '复制图片.png'), referenceImage = path.join(external, '引用图片.png');
await writeImage(copyImage, [240, 40, 70, 255]); await writeImage(referenceImage, [30, 200, 70, 255]);
await fs.writeFile(path.join(external, '不支持.ogg'), 'audio');
const project = createProject('素材导入与文本补全验收');
project.resourceSettings = { directory: 'media', importMode: 'copy', syncFolders: false };
project.characters = [{ id: 'hero', name: '角色甲', color: '#ffffff', expressions: [{ id: 'smile', name: '微笑', assetId: 'portrait' }] }];
project.assets = [{ id: 'portrait', name: '已有立绘', kind: 'image', path: 'portrait.png' }];
await writeImage(path.join(directory, 'portrait.png'), [50, 80, 180, 255]);
project.scriptText = { format: 'vns-text-1', content: projectToText(project) };
const projectFile = path.join(directory, 'project.vns.json'); await fs.writeFile(projectFile, JSON.stringify(projectSchema.parse(project)));
const app = await launchDesktopFixture({ root, projectFile, profile: path.join(output, 'profile') }), page = await app.firstWindow(), errors: string[] = [];
page.on('pageerror', error => errors.push(error.message));
const saved = async () => (await loadProject(projectFile, undefined, null)).project;
try {
  await expect(page.locator('.project-title strong')).toHaveText(project.name, { timeout: 45000 });
  await app.evaluate(({ BrowserWindow, dialog }) => {
    BrowserWindow.getAllWindows()[0].setContentSize(1440, 960);
    const state = globalThis as any; state.fileChoices = []; state.dialogRequests = [];
    dialog.showOpenDialog = (async (...args: any[]) => { state.dialogRequests.push(args.at(-1)); const choice = state.fileChoices.shift(); if (choice === undefined) throw new Error('Unexpected file dialog'); return { canceled: choice === null, filePaths: choice ? [choice] : [] }; }) as any;
  });
  await openStoryMode(page, 'text');
  const input = page.getByLabel('中文文本剧本', { exact: true }), original = await input.inputValue();
  await input.fill(original + '\n@显示角色：角'); await input.press('End');
  const list = page.getByRole('listbox', { name: '文本补全建议' });
  await expect(list.getByRole('option').filter({ hasText: '角色甲' }).first()).toHaveText('角色甲');
  await input.fill(original + '\n@显示角色：角色甲，微'); await input.press('End');
  await expect(list.getByRole('option').filter({ hasText: '微笑' }).first()).toHaveText('微笑角色甲');
  const option = list.getByRole('option').filter({ hasText: '微笑' }).first();
  assert.equal(await option.evaluate(element => getComputedStyle(element).display), 'flex');
  assert.equal(await option.locator('small').evaluate(element => getComputedStyle(element).display), 'block');
  await expect(list.locator('em')).toHaveCount(0); await page.screenshot({ path: path.join(output, 'completion.png') });
  await input.fill(original); await input.press('Escape');
  const queue = async (file: string | null) => app.evaluate((_electron, choice) => { (globalThis as any).fileChoices.push(choice); }, file);
  const pick = async (file: string | null, name?: string) => {
    await input.fill(original + '\n@背景：\n旁白：测试选图。');
    await input.press('ArrowUp'); await input.press('End'); await input.press('Control+Space');
    await page.locator('.text-signature .ui-asset-thumbnail').click();
    const picker = page.getByRole('dialog', { name: /资源浏览器$/ });
    await queue(file);
    const externalButton = picker.getByRole('button', { name: '选择项目外素材', exact: true });
    await externalButton.click();
    if (name) {
      await expect(picker).toHaveCount(0);
      await expect(input).toHaveValue(new RegExp('@背景：' + name));
    } else {
      await expect(picker).toBeVisible(); await expect(externalButton).toBeEnabled();
      await picker.getByRole('button', { name: '取消', exact: true }).click();
    }
    await input.fill(original);
  };
  await pick(null); await pick(path.join(external, '不支持.ogg'));
  await pick(copyImage, '复制图片'); await pick(copyImage, '复制图片');
  await page.getByRole('button', { name: '作品设置', exact: true }).click();
  const settings = page.getByRole('dialog', { name: '作品设置', exact: true });
  await settings.getByRole('button', { name: '资源管理', exact: true }).click();
  await settings.getByLabel('素材导入方式', { exact: true }).selectOption('reference');
  await settings.getByRole('button', { name: '关闭作品设置', exact: true }).click();
  await pick(referenceImage, '引用图片');
  await saveWorkbenchProject(page, 30_000);
  let result = await saved(); const copied = result.assets.find(asset => asset.name === '复制图片')!, linked = result.assets.find(asset => asset.name === '引用图片')!;
  assert.equal(result.assets.length, 3); assert.equal(copied.externalPath, undefined); assert.equal(linked.externalPath, referenceImage);
  assert.deepEqual(await fs.readFile(assetSourcePath(directory, copied)), await fs.readFile(copyImage));
  await assert.rejects(fs.access(path.join(directory, linked.path)), { code: 'ENOENT' });
  const requests = await app.evaluate(() => (globalThis as any).dialogRequests);
  assert.equal(requests.length, 5);
  for (const request of requests) {
    assert.deepEqual(request.properties, ['openFile']);
    assert.ok(request.filters[0].extensions.includes('png'));
    assert.ok(!request.filters[0].extensions.includes('ogg'));
  }
  await input.fill(original + '\n旁白：保留正在写的台词。');
  await writeImage(path.join(directory, 'media/手动放入.png'), [230, 180, 50, 255]); await writeImage(path.join(directory, 'game/images/游戏目录.png'), [180, 70, 240, 255]);
  await page.locator('[data-workspace-tab="assets"]').click();
  await page.locator('.content-browser').getByRole('button', { name: /^全部素材/ }).click();
  await expect(page.locator('.content-browser')).toContainText('手动放入', { timeout: 15000 });
  await expect(page.locator('.content-browser')).toContainText('游戏目录', { timeout: 15000 });
  await fs.access(path.join(directory, 'media/手动放入.png')); await fs.access(path.join(directory, 'game/images/游戏目录.png'));
  await page.screenshot({ path: path.join(output, 'discovery.png') });
  await page.getByRole('button', { name: '保存工程', exact: true }).click(); await expect(page.locator('.dirty-dot')).toHaveCount(0);
  result = await saved(); assert.equal(result.assets.length, 5); assert.ok(result.scriptText?.content.includes('保留正在写的台词'));
  assert.equal(result.resourceSettings?.importMode, 'reference');
  await page.reload(); await expect(page.locator('.project-title strong')).toHaveText(project.name);
  await openStoryMode(page, 'text');
  const background = path.join(external, '外部背景.png'); await writeImage(background, [160, 190, 230, 255]);
  const beforeBackground = await input.inputValue();
  await input.fill(beforeBackground.replace('旁白：保留正在写的台词。', '@背景：\n旁白：保留正在写的台词。'));
  await input.press('ArrowUp'); await input.press('End'); await input.press('Control+Space');
  const resourceButton = page.locator('.text-signature .ui-asset-thumbnail'); await expect(resourceButton).toBeVisible(); await resourceButton.click();
  const backgroundPicker = page.getByRole('dialog', { name: /资源浏览器$/ });
  await queue(background); await backgroundPicker.getByRole('button', { name: '选择项目外素材', exact: true }).click();
  await expect(backgroundPicker).toHaveCount(0); await expect(input).toHaveValue(/@背景：外部背景/);
  await page.getByRole('button', { name: '保存工程', exact: true }).click(); await expect(page.locator('.dirty-dot')).toHaveCount(0);
  result = await saved(); assert.equal(result.assets.length, 6); assert.ok(result.assets.some(asset => asset.name === '外部背景' && asset.externalPath === background));
  assert.deepEqual(errors, []);
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ status: 'passed', checks: ['文本补全后缀与排版', '选图取消、类型过滤、复制、引用与去重', '保存重开', '目录发现保留剧本草稿', '外部素材写入背景指令'], errors }, null, 2));
  console.log(output);
} catch (error) { await page.screenshot({ path: path.join(output, 'failure.png') }); console.log(output); throw error; }
finally { await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach(window => window.destroy())).catch(() => undefined); await app.close(); }
