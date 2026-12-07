import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect } from '@playwright/test';
import { createAuthoringProject, type Project } from '../../src/core/model';
import { uiPageContentKey } from '../../src/core/ui-pages';
import type { DesktopAcceptanceModule } from './modular-desktop-context';
import { openUiPrefabLibrary } from './ui-design-controls';

const retainedDirectory = 'legacy-chapter-page';
const chapterKey = uiPageContentKey('ui:chapterSelect');
const flowKey = uiPageContentKey('ui:flowchart');

function legacyProject(project: Project) {
  const legacy = structuredClone(project);
  legacy.id += '_legacy';
  legacy.name = '保留旧章节选择的作品';
  legacy.ui.pages = { ...legacy.ui.pages, chapterSelect: { layout: 'native' } };
  legacy.ui.components.push({ id: 'old_chapter_entry', name: '旧章节入口', kind: 'button', page: 'main', text: '旧章节选择', action: 'chapterSelect', x: .1, y: .8, width: .2, height: .08 });
  return legacy;
}

export const listTemplatePagesAcceptance: DesktopAcceptanceModule = {
  fixture: ({ name }) => createAuthoringProject(name),
  prepare: async (fixture, project) => {
    const directory = path.join(fixture.fixtureDirectory, retainedDirectory);
    await mkdir(directory);
    await writeFile(path.join(directory, 'project.vns.json'), JSON.stringify(legacyProject(project), null, 2), { flag: 'wx' });
  },
  async run(context) {
    let page = context.page;
    const original = await context.read();
    await context.check('新空白界面目录不列章节选择，剧情流程图和角色音量仍可用', async () => {
      await context.design('main');
      const picker = page.getByRole('combobox', { name: '设计页面', exact: true });
      await expect(picker.locator('option[value="chapterSelect"]')).toHaveCount(0);
      await expect(picker.locator('option[value="flowchart"]')).toHaveCount(1);
      await picker.click();
      const optional = page.getByRole('dialog', { name: '页面目录', exact: true });
      await expect(optional).toBeVisible();
      await expect(optional.getByText('章节选择', { exact: true })).toHaveCount(0);
      await expect(optional.locator('[data-page-id="ui:voiceSettings"]')).toBeVisible();
      await context.capture('pages-optional-clean');
      await page.keyboard.press('Escape');
      await picker.selectOption('flowchart');
      await expect(page.locator('.ui-canvas:visible')).toBeVisible();
    });
    await context.check('官方预制体与资源页不推荐章节选择，角色音量和画廊仍可添加', async () => {
      const library = await openUiPrefabLibrary(page);
      await expect(library.locator('[data-system-prefab-id="chapterSelect"]')).toHaveCount(0);
      await expect(library.locator('[data-system-prefab-id="voiceSettings"]')).toBeVisible();
      await expect(library.locator('[data-system-prefab-id="gallery"]')).toBeVisible();
      await context.capture('pages-prefab-library');
      await library.getByRole('button', { name: '关闭预制体库', exact: true }).click();
      await page.locator('[data-workspace-tab="assets"]').click();
      const browser = page.locator('.content-browser:visible');
      await browser.getByRole('combobox', { name: '资源显示范围', exact: true }).selectOption('all');
      await browser.getByRole('textbox', { name: '搜索资源和蓝图', exact: true }).fill('章节选择');
      await expect(browser.locator(`[data-content-key="${chapterKey}"]`)).toHaveCount(0);
      await browser.getByRole('textbox', { name: '搜索资源和蓝图', exact: true }).fill('剧情流程图');
      await expect(browser.locator(`[data-content-key="${flowKey}"]`)).toBeVisible();
      await context.capture('pages-resource-flow-retained');
    });
    await context.check('剧情目录和流程编辑不受影响，浏览页面不改写剧情或界面', async () => {
      await page.locator('[data-workspace-tab="script"]').click();
      await page.getByRole('group', { name: '剧本编辑模式', exact: true }).getByRole('button', { name: '流程编辑', exact: true }).click();
      await expect(page.locator('.scene-row')).not.toHaveCount(0);
      await context.capture('pages-story-directory-retained');
      const saved = await context.save();
      assert.deepEqual(saved.ui, original.ui);
      assert.deepEqual(saved.nodes, original.nodes);
      assert.deepEqual(saved.scenes, original.scenes);
      assert.deepEqual(saved.chapters, original.chapters);
    });
    await context.check('旧作品明确保存的章节页和按钮仍可编辑，保存重开不删引用', async () => {
      const legacyFile = path.join(context.fixtureDirectory, retainedDirectory, 'project.vns.json');
      const before = await context.read(legacyFile);
      await context.app.evaluate(({ dialog }, file) => {
        const original = dialog.showOpenDialog;
        dialog.showOpenDialog = async (...args: unknown[]) => {
          dialog.showOpenDialog = original;
          if ((args.at(-1) as { title?: string })?.title !== '打开作品') throw new Error('非预期文件选择对话框。');
          return { canceled: false, filePaths: [file] };
        };
      }, legacyFile);
      await page.getByRole('button', { name: '打开工程', exact: true }).click();
      await expect(page.locator('.project-title')).toHaveAttribute('title', legacyFile);
      await context.reopen({ file: legacyFile }); page = context.page;
      await context.setTheme('codexLight');
      await context.design('chapterSelect');
      await expect(page.getByRole('combobox', { name: '设计页面', exact: true })).toHaveValue('chapterSelect');
      await context.capture('pages-legacy-retained');
      await page.locator('[data-workspace-tab="assets"]').click();
      const browser = page.locator('.content-browser:visible');
      await browser.getByRole('combobox', { name: '资源显示范围', exact: true }).selectOption('all');
      await browser.getByRole('textbox', { name: '搜索资源和蓝图', exact: true }).fill('章节选择');
      await expect(browser.locator(`[data-content-key="${chapterKey}"]`)).toBeVisible();
      const saved = await context.save();
      assert.deepEqual(saved.ui, before.ui);
      assert.equal(saved.ui.components.find(component => component.id === 'old_chapter_entry')?.action, 'chapterSelect');
    });
  },
};
