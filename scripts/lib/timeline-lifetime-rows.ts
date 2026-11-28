import { expect, type Page } from '@playwright/test';

export async function showTimelineLifetimeRows(page: Page, ...groups: (string | { instanceId: string })[]) {
  await page.getByLabel('显示实例生命周期', { exact: true }).check();
  const canvas = page.getByLabel('时间轴画布', { exact: true });
  for (const group of groups) {
    const row = typeof group === 'string' ? canvas.getByLabel('实例生命周期 ' + group, { exact: true })
      : canvas.locator('.lifetime-track').filter({ has: page.locator(`.lifetime-span[data-instance-id="${group.instanceId}"]`) });
    const toggle = row.getByRole('button', { name: /^(展开|收起)子区间 / });
    if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  }
}
