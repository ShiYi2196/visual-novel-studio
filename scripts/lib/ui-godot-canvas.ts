import { expect, type Page } from '@playwright/test';

/** 切页期间旧帧可能仍有像素，等待目标页的首帧和实际显示。 */
export function uiGodotCanvas(page: Page) {
  const surface = page.locator('canvas.ui-godot-canvas');
  const retry = page.locator('.ui-workspace button[aria-label="重试 Godot"]');
  const toggle = page.locator('button[aria-label="Godot 画布"], button.ui-godot-toggle[aria-pressed]');

  async function expectPage(pageId: string) {
    await expect(toggle).toHaveCount(0);
    await expect.poll(() => surface.or(retry).evaluateAll(elements => {
      const button = elements.find(item => item instanceof HTMLButtonElement);
      if (button) return button.getAttribute('title') || '等待重试 Godot';
      const canvas = elements[0];
      if (!(canvas instanceof HTMLCanvasElement) || !canvas.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return '等待画布显示';
      const { processId, revision, pageId } = canvas.dataset;
      return Number(processId) > 0 && Number(revision) > 0 ? pageId : '等待 Godot 首帧';
    }), { timeout: 25_000 }).toBe(pageId);
    await expect(surface).toBeVisible();
    await expect(retry).toHaveCount(0);
  }

  return { surface, retry, toggle, expectPage };
}
