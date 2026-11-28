import { expect, type Locator } from '@playwright/test';

export async function openExtensionDisclosure(scope: Locator, name: string) {
  const summary = scope.locator('.extension-more > summary, .extension-detail-disclosure > summary').filter({ hasText: name });
  await expect(summary).toBeVisible();
  const disclosure = summary.locator('..');
  if (await disclosure.getAttribute('open') === null) await summary.click();
  await expect(disclosure).toHaveAttribute('open', '');
}
