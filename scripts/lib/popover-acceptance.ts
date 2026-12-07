import assert from 'node:assert/strict';
import { expect, type Locator } from '@playwright/test';

export async function assertPopoverItemsReachable(popover: Locator, items: readonly Locator[], timeout = 3000) {
  assert.ok(items.length > 0, '必须明确选择要验证的菜单操作。');
  await expect(popover).toBeVisible({ timeout });
  const container = await popover.elementHandle();
  assert.ok(container, '菜单已卸载。');
  try { for (const item of items) {
    await expect(item).toBeVisible({ timeout });
    assert.ok(await item.evaluate((element, container) => {
      if (!(container instanceof Element) || !container.contains(element)) return false;
      let ancestor = element.parentElement;
      while (ancestor) {
        if (['hidden', 'clip'].includes(getComputedStyle(ancestor).overflowY) && ancestor.scrollHeight > ancestor.clientHeight + 1) return false;
        if (ancestor === container) break;
        ancestor = ancestor.parentElement;
      }
      return true;
    }, container), '菜单包含无法通过滚动访问的裁切内容。');
    await item.scrollIntoViewIfNeeded({ timeout });
    await expect.poll(() => item.evaluate((element, container) => {
      if (!(container instanceof Element) || !container.contains(element)) return false;
      const bounds = element.getBoundingClientRect();
      const positions = [
        [bounds.left + bounds.width / 2, bounds.top + bounds.height / 2],
        [bounds.left + Math.min(3, bounds.width / 4), bounds.top + Math.min(3, bounds.height / 4)],
        [bounds.right - Math.min(3, bounds.width / 4), bounds.bottom - Math.min(3, bounds.height / 4)],
      ];
      return bounds.width > 0 && bounds.height > 0 && positions.every(([left, top]) => {
        const hit = document.elementFromPoint(left, top);
        return left >= 0 && top >= 0 && left < innerWidth && top < innerHeight && !!hit && element.contains(hit);
      });
    }, container), { timeout, message: '菜单操作被裁切、遮挡或不属于当前菜单。' }).toBe(true);
  } } finally { await container.dispose(); }
}
