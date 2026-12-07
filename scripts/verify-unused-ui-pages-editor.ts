import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { createProject, type Project } from '../src/core/model';
import { pageAndBindingFormat } from '../src/core/project-format';
import { packageSource, expectCandidate, install } from '../tests/helpers/extension-packages';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';

function fixture(name: string): Project {
  const source = createProject('编辑页扩展');
  source.ui.customPages.push({ id: 'scene_game', name: '场景页面', modal: true, components: [] });
  source.gamePresets = [{ id: 'scene_preset', name: '场景起步', pageId: 'scene_game', inputs: {} }];
  source.editorPages = [{ id: 'scene_editor', name: '场景交互', kind: 'gamePresets', presetIds: ['scene_preset'] }];
  source.schemaVersion = pageAndBindingFormat(source);
  const packaged = packageSource('example.editor-directory', '1.0.0', source, [{ id: 'scene_editor', kind: 'editorPage', name: '场景交互' }], { name: '潮声' });
  const project = expectCandidate(install(createProject(name), packaged));
  project.editorPages!.push({ id: 'local_editor', name: '我的编辑页', kind: 'gamePresets', presetIds: [project.gamePresets![0].id] });
  project.ui.disabledPages = ['staff', 'keyboard', 'gameOver'];
  project.ui.pages = { pause: { layout: 'custom' } };
  project.ui.components.push({ id: 'old_pause', page: 'pause', kind: 'panel', objectRoot: true, name: '待删暂停根', text: '', x: 0, y: 0, width: 1, height: 1 });
  project.ui.menuShortcutPage = 'pause';
  project.schemaVersion = pageAndBindingFormat(project);
  return project;
}

await runDesktopAcceptance({ artifactFolder: 'unused-ui-pages-2026-12-04', label: '页面清理与编辑页分类', modules: {
  pages: { fixture: ({ name }) => fixture(name), async run(context) {
    let page = context.page;
    const picker = () => page.getByRole('combobox', { name: '设计页面', exact: true });
    const add = () => page.getByRole('button', { name: '添加页面', exact: true });
    const menu = () => page.getByRole('dialog', { name: '添加页面', exact: true });
    const directory = () => page.getByRole('dialog', { name: '页面目录', exact: true });
    const tabs = () => page.getByRole('group', { name: '创作工作区' });
    const initial = await context.read();
    await context.design('main');
    await context.check('空停用页与旧空布局不生成目录和资源文件，真正的旧暂停内容仍可定位', async () => {
      for (const kind of ['staff', 'keyboard', 'gameOver', 'chapterSelect', 'chapterTitle']) await expect(picker().locator(`option[value="${kind}"]`)).toHaveCount(0);
      await picker().click(); await expect(directory().locator('[data-disabled-group]')).toHaveCount(0);
      await expect(directory().locator('[data-page-id="ui:pause"]')).toBeVisible();
      await context.capture('01-page-directory', directory()); await page.keyboard.press('Escape');
      const raw = JSON.parse(await readFile(context.projectFile, 'utf8'));
      assert.ok(!raw.pageBlueprints.pages.some((entry: { id: string }) => entry.id === 'ui:staff' || entry.id === 'ui:keyboard'));
      context.evidence.initialPageDocuments = raw.pageBlueprints.pages.map((entry: { id: string }) => entry.id);
    });
    await context.check('删除暂停页真实移除对象与配置，支持撤销重做并保存', async () => {
      await picker().selectOption('pause');
      await page.getByRole('button', { name: '页面更多设置', exact: true }).click();
      await page.getByRole('button', { name: '删除页面', exact: true }).click();
      const confirmation = page.getByRole('dialog', { name: '删除页面及影响' });
      await expect(confirmation.getByRole('alert')).toHaveCount(0); await context.capture('02-remove-pause', confirmation);
      await confirmation.getByRole('button', { name: '删除页面', exact: true }).click();
      await expect(picker().locator('option[value="pause"]')).toHaveCount(0);
      await page.keyboard.press('Control+z'); await expect(picker().locator('option[value="pause"]')).toHaveCount(1);
      await page.keyboard.press('Control+y'); await expect(picker().locator('option[value="pause"]')).toHaveCount(0);
      const saved = await context.save();
      assert.equal(saved.ui.pages?.pause, undefined); assert.ok(!saved.ui.components.some(component => component.page === 'pause'));
      assert.equal(saved.ui.menuShortcutPage, 'save'); assert.deepEqual(saved.assets, initial.assets);
      context.evidence.removed = { disabled: saved.ui.disabledPages, menu: saved.ui.menuShortcutPage };
    });
    for (const theme of ['codexDark', 'codexLight'] as const) await context.check(`${theme}折叠来源分类、同行打开开关和窄窗口布局`, async () => {
      await context.setTheme(theme); await context.setWindowWidth(1024); await add().click();
      const local = menu().getByRole('region', { name: '本项目', exact: true }), extension = menu().getByRole('region', { name: '潮声扩展', exact: true });
      await expect(local.getByRole('button', { name: '我的编辑页', exact: true })).toBeVisible();
      const heading = extension.locator('[data-editor-group]');
      await heading.click(); await expect(extension.getByRole('button', { name: '场景交互', exact: true })).toHaveCount(0);
      await heading.press('ArrowRight'); await expect(extension.getByRole('button', { name: '场景交互', exact: true })).toBeVisible();
      const aligned = await menu().locator('.editor-page-menu-row').evaluateAll(rows => rows.map(row => {
        const name = row.querySelector('.editor-page-menu-name')!.getBoundingClientRect(), toggle = row.querySelector('[role="switch"]')!.getBoundingClientRect();
        return Math.abs(name.y + name.height / 2 - toggle.y - toggle.height / 2) < 1 && toggle.x >= name.right && row.scrollWidth <= row.clientWidth + 1;
      }));
      assert.ok(aligned.length >= 9 && aligned.every(Boolean));
      await context.assertPopoverFits(theme + '添加页面', menu()); await context.capture('03-add-page-' + theme, menu());
      const script = local.getByRole('switch', { name: '打开剧本页面', exact: true });
      await expect(script).toHaveAttribute('aria-checked', 'true'); await script.click();
      await expect(script).toHaveAttribute('aria-checked', 'false'); await expect(tabs().locator('[data-workspace-tab="script"]')).toHaveCount(0);
      await script.click(); await expect(script).toHaveAttribute('aria-checked', 'true');
      const scene = extension.getByRole('switch', { name: '打开场景交互页面', exact: true });
      await scene.click(); await expect(scene).toHaveAttribute('aria-checked', 'true'); await scene.click(); await expect(scene).toHaveAttribute('aria-checked', 'false');
      await menu().getByLabel('搜索编辑页').fill('潮声 场景'); await expect(extension.getByRole('button', { name: '场景交互', exact: true })).toBeVisible();
      await expect(menu().getByRole('region', { name: '本项目', exact: true })).toHaveCount(0);
      await page.keyboard.press('Escape'); await expect(add()).toBeFocused();
      await context.restoreWidth();
    });
    await context.check('关闭页签不修改工程，重开后删除页面不复活', async () => {
      await expect(page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'false');
      const before = await context.read(); await context.reopen(); page = context.page; await context.design('main');
      for (const kind of ['pause', 'staff', 'keyboard', 'gameOver']) await expect(picker().locator(`option[value="${kind}"]`)).toHaveCount(0);
      assert.deepEqual(await context.read(), before);
      await add().click(); await context.capture('04-reopened-page-menu', menu()); await page.keyboard.press('Escape');
    });
  } },
} });
