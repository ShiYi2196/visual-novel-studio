import { expect, type Page } from '@playwright/test';

export async function resourceTilePayload(page: Page, assetId: string) {
  const dock = page.locator('.content-browser.content-dock'), wasOpen = await dock.isVisible();
  if (!wasOpen) await page.keyboard.press('Control+Space');
  await expect(dock).toBeVisible();
  try {
    await dock.getByLabel('资源显示范围', { exact: true }).selectOption('all');
    const tile = dock.locator(`[data-content-key="asset:${assetId}"]`);
    const result = await tile.evaluate(element => {
      const dataTransfer = new DataTransfer();
      element.dispatchEvent(new DragEvent('dragstart', { dataTransfer, bubbles: true, cancelable: true }));
      return Object.fromEntries([...dataTransfer.types].map(type => [type, dataTransfer.getData(type)]));
    });
    expect(result['application/vns-asset']).toBe(assetId); expect(result['application/vnd.vns.resource-session']).toBeTruthy();
    return result;
  } finally { if (!wasOpen) await page.keyboard.press('Control+Space'); }
}
