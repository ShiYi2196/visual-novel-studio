import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect } from '@playwright/test';
import { assetFiles, createProject, projectSchema, type Project } from '../src/core/model';
import { saveProject } from '../src/desktop/project-store';
import { readPublishedProjectSource } from '../src/desktop/published-project-source';
import { validateProject } from '../src/core/validate';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import type { DesktopAcceptanceModule } from './lib/modular-desktop-context';
import { openUiPreviewWindow } from './lib/ui-preview-window';
import { readPlain, sha256 } from './lib/game-template-files';

const evidence = path.resolve('artifacts/aihong-template-current-2026-12-04');
const candidateDirectory = path.join(evidence, 'candidate');
const candidate = projectSchema.parse((await readPublishedProjectSource(path.join(candidateDirectory, 'project.vns.json'))).value);
const candidateReport = JSON.parse(await fs.readFile(path.join(evidence, 'candidate-report.json'), 'utf8'));

async function assertMedia(project: Project, directory: string) {
  for (const asset of project.assets) assert.deepEqual(await Promise.all(assetFiles(asset).map(async file => sha256(await readPlain(directory, file)))), candidateReport.media.byAsset[asset.id], asset.name);
}

const acceptance: DesktopAcceptanceModule = {
  saveTimeoutMs: 60000,
  fixture: ({ name }) => createProject(name),
  async prepare({ fixtureDirectory }) {
    const target = path.join(path.dirname(fixtureDirectory), 'profile/templates/aihong@current');
    await fs.mkdir(target, { recursive: true });
    const saved = await saveProject(path.join(target, 'project.vns.json'), candidate, candidateDirectory, undefined, null);
    assert.deepEqual(saved.project, candidate);
  },
  async run(context) {
    const button = (name: string) => context.page.getByRole('button', { name, exact: true });
    const panel = () => context.page.locator('.ui-inspector-shell .inspector-scroll:visible');
    const workName = '新版哀鸿创作验证';
    await context.check('项目窗口实际选用当前哀鸿模板并创建独立作品，全部素材字节一致', async () => {
      await button('项目窗口').click();
      const hub = context.page.getByRole('main', { name: '项目窗口', exact: true });
      await hub.getByRole('navigation', { name: '项目操作' }).getByRole('button', { name: '新建项目', exact: true }).click();
      await hub.getByLabel('新项目名称').fill(workName);
      await hub.getByLabel('新项目保存位置').fill(context.fixtureDirectory);
      await hub.getByRole('group', { name: '选择项目模板' }).getByRole('button').filter({ has: context.page.locator('strong', { hasText: /^哀鸿模板$/ }) }).click();
      await hub.getByRole('button', { name: '创建并打开项目', exact: true }).click();
      await expect(context.page.locator('.project-title strong')).toHaveText(workName, { timeout: 60000 });
      const saved = await context.save();
      assert.notEqual(saved.id, candidate.id);
      assert.deepEqual(saved.nodes, candidate.nodes);
      assert.deepEqual(saved.scriptText, candidate.scriptText);
      assert.deepEqual(saved.gameRuntime, candidate.gameRuntime);
      assert.equal(saved.schemaVersion, 40);
      assert.deepEqual(validateProject(saved), []);
      const location = await context.page.locator('.project-title').getAttribute('title'); assert.ok(location);
      await assertMedia(saved, path.dirname(location));
      context.evidence.created = { id: saved.id, assets: saved.assets.length, characters: saved.characters.length, nodes: saved.nodes.length, format: saved.schemaVersion, mediaUnchanged: true };
    });
    await context.check('标题、对白和设置可编辑，按钮已是直接操作且没有旧控制器', async () => {
      await context.design('main');
      await context.selectObject('ai_title_quit_owner');
      await expect(panel()).toContainText('退出游戏');
      const saved = await context.read();
      assert.ok(!saved.ui.components.some(component => component.controller || component.pageSound));
      assert.equal(saved.ui.components.find(component => component.id === 'ai_title_quit')?.action, 'quit');
      await context.capture('01-title-direct-action');
      await context.design('say');
      await context.selectObject('ai_dialogue_text_owner');
      await expect(panel()).toContainText('对白显示');
      await context.capture('02-dialogue-component');
      await context.design('preferences');
      await context.selectObject('ai_settings_resolution_owner');
      await expect(panel()).toContainText('下拉菜单');
      await context.capture('03-ordinary-resolution-parameter');
    });
    for (const theme of ['codexDark', 'codexLight'] as const) await context.check(`${theme}实际标题与分辨率下拉预览，继承皮肤与窗口联动`, async () => {
      await context.setTheme(theme);
      await context.design('main');
      const preview = await openUiPreviewWindow(context.app, context.page);
      try {
        const part = (id: string) => preview.locator(`[data-preview-component="${id}"]`);
        await expect(part('ai_title_background').locator('svg[data-ui-image-source]')).toBeVisible({ timeout: 20000 });
        await part('ai_title_settings').click();
        const resolution = part('ai_settings_resolution').getByRole('combobox');
        await part('ai_settings_isnotfullscreen_fullscreen').click();
        await expect(resolution).toBeDisabled();
        await part('ai_settings_isnotfullscreen_window').click();
        await expect(resolution).toBeEnabled();
        await resolution.click();
        const popup = part('ai_settings_resolution').getByRole('listbox');
        await expect(popup).toBeVisible();
        await expect(popup.getByRole('option')).toHaveCount(6);
        await expect(popup.getByRole('option', { name: /1280\s*[×x]\s*720/ })).toBeVisible();
        await context.capture('04-resolution-' + theme, preview);
        await popup.getByRole('option', { name: /1280\s*[×x]\s*720/ }).click();
        await expect(resolution).toHaveText(/1280\s*[×x]\s*720/);
      } finally {
        if (!preview.isClosed()) { await preview.getByRole('button', { name: '关闭预览', exact: true }).click(); await expect.poll(() => preview.isClosed()).toBe(true); }
      }
    });
    await context.check('常驻对象直接在画布编辑，九个角色集中到一份音量名单', async () => {
      const tab = context.page.locator('[data-workspace-tab="gameRuntime"]');
      if (await tab.count()) await tab.click();
      else {
        await button('添加页面').click();
        const menu = context.page.getByRole('dialog', { name: '添加页面', exact: true });
        await menu.getByLabel('搜索编辑页').fill('游戏运行时常驻对象');
        await menu.getByRole('button', { name: '游戏运行时常驻对象', exact: true }).click();
      }
      const project = await context.read();
      assert.equal(project.gameRuntime?.objects.length, 4);
      const voices = project.gameRuntime!.objects.find(object => object.components.some(component => component.builtin?.type === 'characterVolumeList'))!;
      await context.selectObject(voices.uiObjectId!);
      const list = context.page.locator('[data-runtime-volume-list]');
      await expect(list).toHaveCount(1);
      await expect(list.locator('[data-volume-row]')).toHaveCount(9);
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.setTheme(theme);
        await context.narrowTo199(panel());
        await list.scrollIntoViewIfNeeded();
        await context.assertNoHorizontalOverflow(theme, panel(), 199);
        await context.capture('05-volume-list-' + theme, panel());
        await context.restoreWidth();
      }
    });
    await context.check('资源归档清晰，移除四个旧页面，保存重开不丢数据', async () => {
      const before = await context.save();
      assert.ok(!before.ui.components.some(component => ['pause', 'voiceSettings', 'staff', 'keyboard'].includes(component.page)));
      await context.page.locator('[data-workspace-tab="assets"]').click();
      const browser = context.page.locator('.content-browser.content-workspace:visible');
      await browser.getByRole('navigation', { name: '资源文件夹', exact: true }).getByRole('button', { name: '游戏设置', exact: true }).click();
      await expect(browser.locator('[data-content-key="gameRuntime:game_runtime"]')).toBeVisible();
      await expect(browser.locator('[data-content-key="parameterSet:parameters_game"]')).toBeVisible();
      await context.capture('06-resource-settings');
      await context.reopen();
      assert.deepEqual(await context.read(), before);
      await context.design('main');
      await expect(context.page.locator('[data-component-id="ai_title_background"] svg[data-ui-image-source]')).toBeVisible({ timeout: 20000 });
      await context.capture('07-reopened-template-work');
      await context.save();
    });
  },
};

await runDesktopAcceptance({ artifactFolder: 'aihong-template-current-2026-12-04', label: '新版哀鸿模板', modules: { template: acceptance } });
