import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Locator } from '@playwright/test';
import { createProject } from '../src/core/model';
import { blueprintNodeDefaults, createBlueprintGraph } from '../src/core/blueprint';
import { contentState, createContentFolder } from '../src/core/content-browser';
import { fitBlueprintCanvas } from './lib/blueprint-canvas';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';

async function resourceListing(browser: Locator) {
  await browser.getByRole('combobox', { name: '资源显示范围', exact: true }).selectOption('all');
  await browser.getByRole('textbox', { name: '搜索资源和蓝图', exact: true }).fill('城门');
  await expect(browser.locator('[data-content-key^="scene:"]')).toHaveCount(0);
  await expect(browser.locator('.content-item')).toHaveCount(1);
  await expect(browser.locator('[data-content-key="asset:gate_image"]')).toBeVisible();
  await browser.getByRole('button', { name: '类型筛选', exact: true }).click();
  const filters = browser.getByRole('group', { name: '资源类型筛选（可多选）', exact: true });
  await expect(filters).toBeVisible();
  await expect(filters.getByRole('checkbox', { name: '筛选场景', exact: true })).toHaveCount(0);
  await expect(filters.getByRole('checkbox', { name: '筛选小章节', exact: true })).toHaveCount(0);
  await expect(filters.getByRole('checkbox', { name: '筛选图片', exact: true })).toBeVisible();
}

await runDesktopAcceptance({ label: '资源与剧情目录分离', artifactFolder: 'resource-story-separation-2026-12-02', modules: {
  resources: {
    fixture: async ({ projectFile }) => {
      const project = createProject('资源与剧情目录分离');
      project.scenes[0].name = '城门交谈';
      project.scenes.push({ id: 'port_scene', name: '港口重逢', chapterId: project.chapters[0].id });
      project.nodes.push({ id: 'port_passage', name: '到达码头', sceneId: 'port_scene', kind: 'passage', x: 0, y: 0, lines: [{ id: 'port_line', text: '潮水已经退了。', actions: [] }], next: project.nodes.find(node => node.kind === 'end')!.id });
      await fs.mkdir(path.dirname(projectFile), { recursive: true });
      await fs.writeFile(path.join(path.dirname(projectFile), 'gate.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540"><rect width="960" height="540" fill="#405b71"/><path d="M0 400H960V540H0Z" fill="#293d4c"/><path d="M160 400V150H800V400H630V260H330V400Z" fill="#b8ac95"/></svg>', { flag: 'wx' });
      project.assets.push({ id: 'gate_image', name: '城门背景', kind: 'image', category: 'scene', path: 'gate.svg', width: 960, height: 540 });
      const graph = createBlueprintGraph('function', '前往港口'); graph.id = 'travel_graph';
      const target = blueprintNodeDefaults('switchScene'); target.id = 'travel_target'; target.x = 420; target.y = 100; target.properties.sceneId = 'port_scene';
      graph.nodes.push(target); graph.links.push({ id: 'travel_link', fromNodeId: graph.nodes[0].id, fromPinId: 'exec', toNodeId: target.id, toPinId: 'exec_in' });
      project.blueprints.push(graph);
      const folder = createContentFolder(project, '旧小章节归档')!;
      contentState(project).assignments['scene:' + project.scenes[0].id] = folder;
      contentState(project).favorites = ['scene:' + project.scenes[0].id, 'asset:gate_image'];
      return project;
    },
    run: async context => {
      let page = context.page;
      const original = await context.read();
      await context.check('完整资源页不列剧情；同名背景与旧收藏仍正确筛选', async () => {
        await page.locator('[data-workspace-tab="assets"]').click();
        const browser = page.locator('.content-browser:visible');
        await resourceListing(browser);
        await context.capture('01-dark-resource-types');
        await browser.getByRole('button', { name: '类型筛选', exact: true }).click();
        await browser.getByRole('combobox', { name: '资源显示范围', exact: true }).selectOption('favorites');
        await expect(browser.locator('.content-item')).toHaveCount(1);
        await expect(browser.locator('[data-content-key="asset:gate_image"]')).toBeVisible();
        const after = await context.save();
        assert.deepEqual(after.scenes, original.scenes); assert.deepEqual(after.nodes, original.nodes); assert.deepEqual(after.contentBrowser, original.contentBrowser);
      });
      await context.check('底部资源抽屉共用精简目录；Ctrl+空格仍可连续开关', async () => {
        await page.locator('[data-workspace-tab="script"]').click();
        await page.keyboard.press('Control+Space');
        const browser = page.locator('.content-browser.content-dock:visible'); await expect(browser).toBeVisible();
        await resourceListing(browser);
        await browser.getByRole('button', { name: '类型筛选', exact: true }).click();
        await context.capture('02-dark-resource-drawer');
        await browser.getByRole('button', { name: '收起资源管理器', exact: true }).click(); await expect(browser).toHaveCount(0);
        await page.keyboard.press('Control+Space'); await expect(browser).toBeVisible();
        await page.keyboard.press('Control+Space'); await expect(browser).toHaveCount(0);
      });
      await context.check('独立资源窗口也不列场景类型，背景预览与关闭保持可用', async () => {
        await context.setTheme('codexLight'); await page.locator('[data-workspace-tab="assets"]').click();
        const [detached] = await Promise.all([context.app.waitForEvent('window'), page.locator('.content-browser:visible').getByRole('button', { name: '在独立资源窗口中打开（Ctrl+空格）', exact: true }).click()]);
        try {
          await expect(detached.getByRole('main', { name: '独立资源窗口', exact: true })).toBeVisible();
          assert.equal(new URL(detached.url()).hash, '#content-browser');
          const browser = detached.locator('.content-browser:visible'); await resourceListing(browser);
          await context.capture('03-light-resource-window', detached);
          await browser.getByRole('button', { name: '类型筛选', exact: true }).click();
          await browser.locator('[data-content-key="asset:gate_image"]').click();
          await expect(browser.getByRole('complementary', { name: '资源预览', exact: true })).toContainText('城门背景');
        } finally {
          if (!detached.isClosed()) await Promise.all([detached.waitForEvent('close'), detached.getByRole('button', { name: '关闭独立资源窗口（Ctrl+空格）', exact: true }).click()]);
        }
      });
      await context.check('剧情目录仍可选小章节；蓝图仍可直接改选场景目标', async () => {
        await page.locator('[data-workspace-tab="script"]').click();
        await page.getByRole('group', { name: '剧本编辑模式', exact: true }).getByRole('button', { name: '流程编辑', exact: true }).click();
        const row = page.locator('.scene-row').filter({ has: page.getByRole('button', { name: /^港口重逢/ }) });
        await row.getByRole('button', { name: /^港口重逢/ }).click(); await expect(row).toHaveClass(/active/);
        await context.capture('04-light-story-directory');
        await page.locator('[data-workspace-tab="assets"]').click();
        const browser = page.locator('.content-browser:visible');
        await browser.getByRole('combobox', { name: '资源显示范围', exact: true }).selectOption('all');
        await browser.getByRole('textbox', { name: '搜索资源和蓝图', exact: true }).fill('前往港口');
        await browser.locator('[data-content-key="blueprint:travel_graph"]').dblclick();
        await fitBlueprintCanvas(page);
        await page.locator('.react-flow__node[data-id="travel_target"]').click();
        const target = page.getByRole('complementary', { name: '蓝图属性', exact: true }).getByRole('combobox', { name: '目标场景', exact: true });
        await expect(target).toHaveValue('port_scene');
        await expect(target.locator('option', { hasText: '城门交谈' })).toHaveCount(1);
        await expect(target.locator('option', { hasText: '港口重逢' })).toHaveCount(1);
        await target.selectOption(original.scenes[0].id); await expect(target).toHaveValue(original.scenes[0].id);
        await context.capture('05-light-blueprint-scene-target');
        const saved = await context.save();
        assert.equal(saved.blueprints.find(graph => graph.id === 'travel_graph')!.nodes.find(node => node.id === 'travel_target')!.properties.sceneId, original.scenes[0].id);
        assert.deepEqual(saved.scenes, original.scenes); assert.deepEqual(saved.nodes, original.nodes);
      });
      await context.check('保存重开后剧情和跳转引用保留，资源类型仍无场景', async () => {
        await context.reopen(); page = context.page;
        await page.locator('[data-workspace-tab="assets"]').click();
        await resourceListing(page.locator('.content-browser:visible'));
        const reopened = await context.read();
        assert.deepEqual(reopened.scenes, original.scenes); assert.deepEqual(reopened.nodes, original.nodes); assert.deepEqual(reopened.chapters, original.chapters);
        assert.deepEqual(reopened.contentBrowser, original.contentBrowser);
        assert.equal(reopened.blueprints.find(graph => graph.id === 'travel_graph')!.nodes.find(node => node.id === 'travel_target')!.properties.sceneId, original.scenes[0].id);
      });
    },
  },
} });
