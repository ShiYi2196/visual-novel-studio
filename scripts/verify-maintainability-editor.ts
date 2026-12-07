import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { expect } from '@playwright/test';
import { createAuthoringProject } from '../src/core/model';
import { applyInvestigationScene, makeInvestigationSceneDraft } from '../src/core/investigation-scene';
import { saveEditorPage } from '../src/core/editor-pages';
import { saveProject } from '../src/desktop/project-store';
import type { DesktopAcceptanceModule } from './lib/modular-desktop-context';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { reviewDialogs } from './lib/review-native-dialog';
import { controlAppearance } from './lib/control-appearance';
import { audioResourceEditor } from './verify-audio-resource-editor';

const maintenance: DesktopAcceptanceModule = {
  async fixture(fixture) {
    const media = await audioResourceEditor.fixture!(fixture);
    const project = createAuthoringProject(fixture.name);
    project.assets.push(...media.assets);
    const image = new PNG({ width: 64, height: 48 });
    for (let offset = 0; offset < image.data.length; offset += 4) { image.data[offset] = 55; image.data[offset + 1] = 150; image.data[offset + 2] = 190; image.data[offset + 3] = 255; }
    await fs.writeFile(path.join(path.dirname(fixture.projectFile), 'assets', 'crop.png'), PNG.sync.write(image));
    project.assets.push({ id: 'qa_image', name: '裁剪练习', kind: 'image', path: 'assets/crop.png' });
    const preset = applyInvestigationScene(project, makeInvestigationSceneDraft('工作区练习'));
    saveEditorPage(project, { id: 'qa_editing', name: '编辑练习', kind: 'gamePresets', presetIds: [preset.id] });
    return project;
  },
  async run(context) {
    let page = context.page;
    const dialog = () => page.locator('dialog.resource-preview-dialog');
    const tab = (id: string) => page.locator(`[data-workspace-tab="${id}"]`);
    const openAsset = async (id: string, edit: string) => {
      await tab('assets').click();
      const browser = page.locator('.content-browser:visible');
      await browser.getByLabel('资源显示范围').selectOption('all');
      await browser.locator(`[data-content-key="asset:${id}"]`).dblclick();
      await dialog().getByRole('button', { name: edit, exact: true }).click();
    };
    const openPage = async (name: string) => {
      await page.getByRole('button', { name: '添加页面', exact: true }).click();
      await page.getByRole('dialog', { name: '添加页面', exact: true }).getByRole('button', { name, exact: true }).click();
      if (name === '编辑练习') await expect(page.getByRole('region', { name, exact: true }).getByRole('navigation', { name: '编辑页内容' }).getByRole('button', { name: /工作区练习/u })).toBeVisible();
    };
    const original = await context.read();
    await context.check('真实播放器首次加载失败后保留编辑，重新点击同一设置能解码并播放', async () => {
      await openAsset('audio_edit_fixture', '剪辑与调音');
      await expect(dialog().getByRole('group', { name: '音频波形选区' })).toBeVisible();
      await dialog().getByLabel('音量（dB）', { exact: true }).fill('-6');
      await dialog().getByLabel('音量（dB）', { exact: true }).press('Enter');
      await dialog().locator('audio').evaluate(element => {
        const player = element as HTMLAudioElement & { reviewLoads?: number };
        const originalLoad = player.load.bind(player);
        player.reviewLoads = 0;
        player.load = () => {
          if (player.getAttribute('src')?.startsWith('blob:')) {
            player.reviewLoads!++;
            if (player.reviewLoads === 1) { queueMicrotask(() => player.dispatchEvent(new Event('error'))); return; }
          }
          originalLoad();
        };
      });
      await dialog().getByRole('button', { name: '播放试听', exact: true }).click();
      await expect(dialog().getByRole('alert')).toContainText('请重试');
      await expect(dialog().getByRole('button', { name: '播放试听', exact: true })).toBeEnabled();
      assert.equal(await dialog().locator('audio').getAttribute('src'), null);
      await context.capture('01-audio-recoverable-error', dialog());
      await dialog().getByRole('button', { name: '播放试听', exact: true }).click();
      await expect.poll(() => dialog().locator('audio').evaluate(element => (element as HTMLAudioElement).currentTime)).toBeGreaterThan(.08);
      assert.equal(await dialog().locator('audio').evaluate(element => (element as HTMLAudioElement & { reviewLoads: number }).reviewLoads), 2);
      await expect(dialog().getByLabel('音量（dB）', { exact: true })).toHaveValue('-6');
      await expect(dialog().getByRole('alert')).toHaveCount(0);
      await dialog().getByRole('button', { name: '暂停试听', exact: true }).click();
      await context.capture('02-audio-retry-playing', dialog());
      await dialog().getByRole('button', { name: '关闭资源预览', exact: true }).click();
    });
    await context.check('图片主按钮在深浅主题的默认、悬停和键盘焦点下清楚可读', async () => {
      await context.setWindowWidth(1052);
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.setTheme(theme);
        await openAsset('qa_image', '裁剪与旋转');
        const submit = dialog().getByRole('button', { name: '另存 PNG 副本…', exact: true });
        await expect(submit).toBeEnabled();
        const states: Record<string, unknown> = {};
        for (const state of ['normal', 'hover', 'focus']) {
          if (state === 'hover') await submit.hover();
          else { await dialog().getByRole('group', { name: '原图裁剪选区' }).hover(); if (state === 'focus') { await submit.focus(); await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab'); await expect(submit).toBeFocused(); } }
          const value = await controlAppearance(submit); assert.ok(value.contrast >= 4.5, JSON.stringify({ theme, state, value }));
          if (state === 'focus') { assert.equal(value.outline, 'solid'); assert.ok(Number.parseFloat(value.outlineWidth) > 0); }
          states[state] = value;
        }
        context.evidence[`${theme}ImageButton`] = states;
        await context.assertPopoverFits('图片裁剪预览', dialog());
        await submit.hover(); await context.capture(`03-image-button-${theme}`, dialog());
        await dialog().getByRole('button', { name: '关闭资源预览', exact: true }).click();
      }
      await context.restoreWidth();
    });
    await context.check('图片保存中的按钮不可重复提交，实际PNG尺寸正确，重复文件不覆盖', async () => {
      await openAsset('qa_image', '裁剪与旋转');
      await dialog().getByLabel('裁剪宽（像素）', { exact: true }).fill('32');
      await dialog().getByLabel('裁剪宽（像素）', { exact: true }).press('Enter');
      const file = path.join(context.fixtureDirectory, '裁剪副本.png');
      await context.app.evaluate(({ dialog }) => { dialog.showSaveDialog = () => new Promise(resolve => { (globalThis as typeof globalThis & { reviewFinishImageSave?: typeof resolve }).reviewFinishImageSave = resolve; }); });
      await dialog().getByRole('button', { name: '另存 PNG 副本…', exact: true }).click();
      const waiting = dialog().getByRole('button', { name: '正在另存…', exact: true });
      await expect(waiting).toBeDisabled(); await expect(dialog().getByRole('button', { name: '关闭资源预览', exact: true })).toBeDisabled();
      context.evidence.disabledImageButton = await controlAppearance(waiting);
      await context.app.evaluate((_electron, file) => { const state = globalThis as typeof globalThis & { reviewFinishImageSave?: (result: { canceled: boolean; filePath: string }) => void }; if (!state.reviewFinishImageSave) throw new Error('保存尚未进入文件选择器'); state.reviewFinishImageSave({ canceled: false, filePath: file }); delete state.reviewFinishImageSave; }, file);
      await expect(dialog().locator('.asset-copy-saved')).toContainText('裁剪副本.png');
      const bytes = await fs.readFile(file), png = PNG.sync.read(bytes);
      assert.deepEqual([png.width, png.height], [32, 48]);
      const dialogs = await reviewDialogs(context);
      await dialog().getByRole('button', { name: '裁剪与旋转', exact: true }).click();
      await dialogs.queue({ kind: 'save', path: file });
      await dialog().getByRole('button', { name: '另存 PNG 副本…', exact: true }).click();
      await expect(dialog().getByRole('alert')).toContainText('同名文件');
      assert.deepEqual(await fs.readFile(file), bytes);
      await context.capture('04-image-non-overwrite', dialog());
      await dialog().getByRole('button', { name: '关闭资源预览', exact: true }).click();
    });
    await context.check('关闭页签、恢复编辑页和重开工程保持工作区偏好，工程数据不变', async () => {
      await openPage('编辑练习'); await expect(tab('editor-page:qa_editing')).toHaveAttribute('aria-pressed', 'true');
      await page.getByRole('button', { name: '关闭参数集页面', exact: true }).click(); await expect(tab('variables')).toHaveCount(0);
      await page.getByRole('button', { name: '关闭编辑练习页面', exact: true }).click(); await expect(tab('editor-page:qa_editing')).toHaveCount(0);
      await openPage('编辑练习');
      await tab('script').click();
      await context.reopen(); page = context.page;
      await expect(tab('editor-page:qa_editing')).toBeVisible(); await expect(tab('variables')).toHaveCount(0);
      await openPage('参数集'); await expect(tab('variables')).toHaveAttribute('aria-pressed', 'true');
      await openPage('游戏运行时常驻对象'); await expect(tab('gameRuntime')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('[data-game-runtime-editor] [data-runtime-builtin="audioSettings"]')).toBeVisible();
      await expect(page.locator('[data-game-runtime-editor]').getByRole('combobox', { name: '总音量来源', exact: true })).toBeVisible();
      await context.capture('05-workspace-restored');
      assert.deepEqual(await context.read(), original);
    });
    await context.check('关闭全部工作区后可以从加号恢复，不删除编辑页或常驻对象', async () => {
      const row = page.getByRole('group', { name: '创作工作区', exact: true });
      while (await row.locator('[data-workspace-tab]').count()) await row.getByRole('button', { name: /^关闭.+页面$/u }).first().click();
      await expect(page.getByText('从顶部 ＋ 打开工作区', { exact: true })).toBeVisible();
      await openPage('编辑练习'); await expect(tab('editor-page:qa_editing')).toHaveAttribute('aria-pressed', 'true');
      await openPage('剧本'); await openPage('资源');
      await page.locator('.content-browser:visible').getByLabel('资源显示范围').selectOption('all');
      await expect(page.locator('.content-browser:visible [data-content-key="asset:qa_image"]')).toBeVisible();
      assert.deepEqual(await context.read(), original); await expect(page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'false');
      await context.capture('06-workspace-reopened');
    });
    await context.check('同一窗口切换工程时，编辑页和关闭偏好不串入另一个工程', async () => {
      const otherFile = path.join(context.fixtureDirectory, 'other-project', 'project.vns.json');
      await fs.mkdir(path.dirname(otherFile), { recursive: true });
      await saveProject(otherFile, createAuthoringProject('独立工作区'), undefined, undefined, null);
      const dialogs = await reviewDialogs(context);
      await dialogs.queue({ kind: 'open', path: otherFile });
      await page.getByRole('button', { name: '打开工程', exact: true }).click();
      await expect(page.locator('.project-title strong')).toHaveText('独立工作区');
      await expect(tab('editor-page:qa_editing')).toHaveCount(0); await expect(tab('variables')).toBeVisible();
      await page.getByRole('button', { name: '关闭参数集页面', exact: true }).click();
      await dialogs.queue({ kind: 'open', path: context.projectFile });
      await page.getByRole('button', { name: '打开工程', exact: true }).click();
      await expect(page.locator('.project-title strong')).toHaveText(original.name);
      await expect(tab('editor-page:qa_editing')).toBeVisible();
      await expect(page.getByRole('group', { name: '剧本编辑模式', exact: true })).toBeVisible();
      assert.deepEqual(await context.read(), original);
      await context.capture('07-project-navigation-isolated');
    });
  },
};

await runDesktopAcceptance({ artifactFolder: 'maintainability-fixes-2026-12-06', label: '异常恢复与公共代码整理', modules: { maintenance, audio: audioResourceEditor } });
