import assert from 'node:assert/strict';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import type { DesktopAcceptanceContext, DesktopAcceptanceModule } from './modular-desktop-context';
import { openUiPreviewWindow } from './ui-preview-window';
import { listTemplateControls, listTemplateFixture, type TemplateAcceptanceKind } from './list-template-acceptance-fixture';

async function checkTemplatePreview(context: DesktopAcceptanceContext, preview: Page, kind: TemplateAcceptanceKind, prefix: string) {
  const location = preview.getByLabel('当前预演页面', { exact: true });
  const part = (id: string) => preview.locator(`[data-preview-component="${id}"]`);
  const ids = listTemplateControls[kind];
  const art = kind === 'aihong' ? {
    main: ['ai_title_background', 'ai_title_logo'], voice: ['ai_voice_background_image', 'ai_voice_system_title_image', 'ai_voice_close_image'],
    gallery: ['ai_gallery_background', 'ai_gallery_title', 'ai_gallery_buttonback_image'], musicRoom: ['ai_musicroom_background', 'ai_musicroom_title', 'ai_musicroom_buttonback_image'],
  } : {
    main: ['hl_title_town', 'hl_title_logo'], voice: ['hl_voice_background_image', 'hl_voice_system_title_image', 'hl_voice_close_image'],
    gallery: ['hl_gallery_background', 'hl_gallery_title', 'hl_gallery_back_image'], musicRoom: ['hl_music_background', 'hl_music_title', 'hl_music_back_image'],
  };
  const waitForPaint = async (components: string[]) => {
    for (const id of components) await expect(part(id).locator('svg[data-ui-image-source]')).toBeVisible({ timeout: 20_000 });
  };
  await context.check(`${prefix} 实际候选标题和原素材成功载入`, async () => {
    await expect(location).toHaveText('标题');
    await expect(part(ids.titleSettings)).toBeVisible();
    await waitForPaint(art.main);
    await context.capture(`${prefix}-01-title`, preview);
  });
  await context.check(`${prefix} 窗口、全屏和分辨率选择互相独立`, async () => {
    await part(ids.titleSettings).click();
    await expect(location).toHaveText('设置');
    const resolution = part(ids.resolution).getByRole('combobox');
    const popup = part(ids.resolution).getByRole('listbox');
    const selectedOption = popup.getByRole('option', { selected: true });
    await part(ids.fullscreen).click();
    await expect(resolution).toBeDisabled();
    await expect(popup).toBeHidden();
    await context.capture(`${prefix}-02-fullscreen`, preview);
    await part(ids.window).click();
    await expect(resolution).toBeEnabled();
    await resolution.click();
    await expect(resolution).toHaveAttribute('aria-expanded', 'true');
    await expect(popup).toBeFocused();
    await expect(popup.getByRole('option', { name: /1280\s*[×x]\s*720/ })).toBeVisible();
    await expect(selectedOption).toHaveCount(1);
    await expect(selectedOption).toHaveAttribute('data-selection-highlight', 'true');
    await expect(resolution).toHaveText((await selectedOption.innerText()).trim());
    await expect.poll(() => popup.locator('.ui-runtime-choice-panel-image img').evaluateAll(images => images.some(image => (image as HTMLImageElement).naturalWidth > 0 && image.getBoundingClientRect().width > 0))).toBe(true);
    const choices = await popup.getByRole('option').evaluateAll(options => options.map(option => ({
      caption: option.textContent!.trim(), selected: option.getAttribute('aria-selected') === 'true', disabled: option.getAttribute('aria-disabled') === 'true',
      color: getComputedStyle(option.lastElementChild!).color,
      fits: option.lastElementChild!.clientWidth > 0 && option.lastElementChild!.scrollWidth <= option.lastElementChild!.clientWidth + 1,
    })));
    assert.ok(choices.every(choice => choice.color === 'rgb(255, 255, 255)' && choice.fits), `分辨率列表文案不可读或被裁切：${JSON.stringify(choices)}`);
    const next = choices.find(choice => !choice.selected && !choice.disabled && /(?:960|640)\s*[×x]/.test(choice.caption));
    assert.ok(next, JSON.stringify(choices));
    context.evidence[`resolution-${prefix}`] = choices;
    await context.capture(`${prefix}-03-resolution-popup`, preview);
    const option = popup.getByRole('option', { name: next.caption, exact: true });
    await expect(option).toBeEnabled();
    await option.click();
    await expect(popup).toBeHidden();
    await expect(resolution).toHaveText(next.caption);
    await resolution.click();
    await expect(selectedOption).toHaveText(next.caption);
    await expect(selectedOption).toBeEnabled();
    await expect(popup.locator('[data-selection-highlight]')).toHaveCount(1);
    assert.notEqual(await selectedOption.evaluate(element => getComputedStyle(element, '::after').backgroundColor), 'rgba(0, 0, 0, 0)');
    await context.capture(`${prefix}-04-resolution-selected`, preview);
    await preview.keyboard.press('Escape');
    await expect(popup).toBeHidden();
    await expect(resolution).toBeFocused();
    await expect(location).toHaveText('设置');
  });
  await context.check(`${prefix} 角色音量页使用实际候选中的独立滑条`, async () => {
    await part(ids.voice).click();
    await expect(location).toHaveText('角色音量');
    await expect(preview.getByRole('slider')).toHaveCount(kind === 'aihong' ? 9 : 1);
    const other = preview.getByRole('slider', { name: '其他', exact: true });
    await expect(other).toBeVisible();
    const prior = await other.getAttribute('aria-valuenow');
    await other.press('Home');
    await expect(other).toHaveAttribute('aria-valuenow', '0');
    assert.notEqual(prior, '0');
    await waitForPaint(art.voice);
    await context.capture(`${prefix}-05-voice`, preview);
    await part(ids.close).click();
    await expect(location).toHaveText('设置');
  });
  for (const [slot, label, image] of [['gallery', '画廊', '06-gallery'], ['musicRoom', '音乐室', '07-music']] as const) {
    await context.check(`${prefix} ${label}沿用候选页面与原素材`, async () => {
      await context.design(slot);
      await expect(location).toHaveText(label);
      await waitForPaint(art[slot]);
      if (kind === 'aihong' && slot === 'gallery') {
        const cards = part(ids.gallery).locator('[data-gallery-group]');
        await expect(cards).toHaveCount(8);
        await expect.poll(() => cards.evaluateAll(groups => groups.every(group => {
          const images = Array.from(group.querySelectorAll('img'));
          return images.length > 0 && images.every(image => image.complete && image.naturalWidth > 0);
        })), { timeout: 20_000 }).toBe(true);
      }
      await context.capture(`${prefix}-${image}`, preview);
    });
  }
}

async function checkAihongResourceFolders(context: DesktopAcceptanceContext, prefix: string) {
  await context.check(`${prefix} 哀鸿资源管理器按用途归档实际素材`, async () => {
    const page = context.page;
    await page.locator('[data-workspace-tab="assets"]').click();
    const browser = page.locator('.content-browser.content-workspace:visible');
    const tree = browser.getByRole('navigation', { name: '资源文件夹', exact: true });
    const folder = (name: string) => tree.getByRole('button', { name, exact: true });
    const breadcrumb = browser.getByLabel('资源位置', { exact: true });
    const settingsArt = browser.locator('[data-content-key="asset:ai_ui_fd5ccd7009a7038d"]');
    const collectionArt = browser.locator('[data-content-key="asset:ai_ui_1cdd2af878343bb4"]');
    await folder('UI素材').click();
    for (const [id, name] of [['main', '标题'], ['say', '对话'], ['preferences', '设置'], ['collection', '收藏与鉴赏'], ['shared', '共用']]) {
      await expect(browser.locator(`[data-content-key="folder:ai_folder_ui_${id}"]`)).toContainText(name);
    }
    await folder('设置').click();
    await expect(breadcrumb.getByRole('button', { name: '设置', exact: true })).toBeVisible();
    await expect(settingsArt).toBeVisible();
    await expect(collectionArt).toHaveCount(0);
    await folder('收藏与鉴赏').click();
    await expect(breadcrumb.getByRole('button', { name: 'UI素材', exact: true })).toBeVisible();
    await expect(breadcrumb.getByRole('button', { name: '收藏与鉴赏', exact: true })).toBeVisible();
    await expect(collectionArt).toBeVisible();
    await expect(settingsArt).toHaveCount(0);
    context.evidence[`resource-folders-${prefix}`] = await breadcrumb.getByRole('button').allTextContents();
    await context.capture(`${prefix}-08-resource-folders`);
  });
}

export function listTemplateDesktopModule(kind: TemplateAcceptanceKind): DesktopAcceptanceModule {
  const appdata = process.env.APPDATA!;
  return {
    fixture: ({ root, projectFile, name }) => listTemplateFixture(root, path.dirname(projectFile), kind, name, appdata),
    async run(context) {
      const initial = await context.read();
      const saveState = context.page.locator('.workbench-save-state');
      await expect(saveState).toHaveText('已保存');
      for (const [theme, prefix] of [['codexDark', 'dark'], ['codexLight', 'light']] as const) {
        await context.setTheme(theme);
        await context.design('main');
        const preview = await openUiPreviewWindow(context.app, context.page);
        try {
          await checkTemplatePreview(context, preview, kind, prefix);
        } finally {
          if (!preview.isClosed()) {
            await preview.getByRole('button', { name: '关闭预览', exact: true }).click();
            await expect.poll(() => preview.isClosed()).toBe(true);
          }
        }
        if (kind === 'aihong') await checkAihongResourceFolders(context, prefix);
        await expect(saveState).toHaveText('已保存');
      }
      assert.deepEqual(await context.read(), initial, '切换主题和预演不得改写磁盘工程。');
      context.evidence.projectUnchanged = true;
    },
  };
}
