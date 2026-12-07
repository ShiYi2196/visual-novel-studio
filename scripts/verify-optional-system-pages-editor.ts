import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { createAuthoringProject } from '../src/core/model';
import { buildSystemUiPrefab } from '../src/core/ui-system-prefabs';
import { addGameRuntimeBuiltin, addGameRuntimeObject } from '../src/core/game-runtime';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';

const removed = ['pause', 'voiceSettings', 'staff', 'keyboard'] as const;
await runDesktopAcceptance({ artifactFolder: 'optional-system-pages-2026-12-04', label: '四项备用页面清理', modules: {
  pages: { fixture: ({ name }) => {
    const project = createAuthoringProject(name); let serial = 0;
    project.characters.push({ id: 'qa_voice_actor', name: '阿岚', color: '#FFFFFF', expressions: [] });
    const voice = addGameRuntimeObject(project, '角色声音');
    addGameRuntimeBuiltin(project, voice.id, 'characterVolumeList').builtin!.entries!.push({ id: 'qa_voice_row', characterId: 'qa_voice_actor', binding: { source: 'constant', value: .42 } });
    for (const kind of removed) {
      project.ui.components.push(...buildSystemUiPrefab(project, kind, 'ui:' + kind, () => 'old_page_' + ++serial));
      project.ui.pages![kind] = { layout: 'custom' };
    }
    project.ui.disabledPages = project.ui.disabledPages?.filter(page => page !== 'pause');
    project.ui.menuShortcutPage = 'pause';
    return project;
  }, async run(context) {
    let page = context.page;
    const picker = () => page.getByRole('combobox', { name: '设计页面', exact: true });
    const dialog = () => page.getByRole('dialog', { name: '清理多余系统页面', exact: true });
    const open = async () => {
      await page.getByRole('button', { name: '页面选项', exact: true }).click();
      await page.getByRole('button', { name: '清理多余系统页面…', exact: true }).click();
      await expect(dialog()).toBeVisible();
    };
    const before = await context.read(); await context.design('main');
    for (const theme of ['codexDark', 'codexLight'] as const) await context.check(`${theme}清理列表完整且取消不写工程`, async () => {
      await context.setTheme(theme); await context.setWindowWidth(1024); await open();
      await expect(dialog().getByRole('checkbox')).toHaveCount(4);
      await expect(dialog().getByRole('alert')).toHaveCount(0);
      for (const label of ['暂停菜单', '角色音量', '制作人员', '虚拟键盘']) await expect(dialog().getByRole('checkbox', { name: label, exact: true })).toBeChecked();
      await context.assertPopoverFits(theme + '清理页', dialog().locator('form')); await context.capture('01-cleanup-' + theme, dialog().locator('form'));
      await dialog().getByRole('checkbox', { name: '制作人员', exact: true }).uncheck();
      await dialog().getByRole('button', { name: '取消', exact: true }).click();
      await expect(page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'false');
      assert.deepEqual(await context.read(), before);
    });
    await context.check('一次清理真实删除四页并支持整批撤销重做', async () => {
      await open(); await dialog().getByRole('button', { name: '删除所选页面', exact: true }).click();
      await expect(dialog()).toHaveCount(0);
      for (const kind of removed) await expect(picker().locator(`option[value="${kind}"]`)).toHaveCount(0);
      await page.keyboard.press('Control+z');
      for (const kind of removed) await expect(picker().locator(`option[value="${kind}"]`)).toHaveCount(1);
      await page.keyboard.press('Control+y');
      const saved = await context.save();
      for (const kind of removed) { assert.equal(saved.ui.pages?.[kind], undefined); assert.ok(!saved.ui.components.some(component => component.page === kind)); }
      assert.deepEqual(saved.gameRuntime, before.gameRuntime); assert.deepEqual(saved.variables, before.variables); assert.deepEqual(saved.assets, before.assets);
      assert.equal(saved.ui.menuShortcutPage, 'save');
      const raw = JSON.parse(await readFile(context.projectFile, 'utf8'));
      assert.ok(!raw.pageBlueprints.pages.some((entry: { id: string }) => removed.some(kind => entry.id === 'ui:' + kind)));
      await picker().click(); await context.capture('02-clean-directory', page.getByRole('dialog', { name: '页面目录', exact: true })); await page.keyboard.press('Escape');
      context.evidence.remainingPages = raw.pageBlueprints.pages.map((entry: { id: string }) => entry.id);
    });
    await context.check('保存重开不复活旧页，设置页和普通音量参数仍在', async () => {
      await context.reopen(); page = context.page; await context.design('preferences');
      for (const kind of removed) await expect(picker().locator(`option[value="${kind}"]`)).toHaveCount(0);
      const saved = await context.read(); assert.deepEqual(saved.gameRuntime, before.gameRuntime);
      await context.capture('03-settings-preserved');
      await page.getByRole('button', { name: '页面选项', exact: true }).click();
      await expect(page.getByRole('button', { name: '清理多余系统页面…', exact: true })).toHaveCount(0);
      await page.keyboard.press('Escape');
    });
  } },
} });
