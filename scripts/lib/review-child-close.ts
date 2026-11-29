import assert from 'node:assert/strict';
import { expect, type Page } from '@playwright/test';

export async function closeReviewChild(child: Page, main: Page, trigger: () => Promise<unknown>) {
  assert.ok(child !== main && child.context() === main.context() && !child.isClosed() && !main.isClosed());
  let crashed = false;
  const onCrash = () => { crashed = true; };
  child.on('crash', onCrash);
  try {
    const [closed, action] = await Promise.allSettled([child.waitForEvent('close', { timeout: 5_000 }), trigger()]);
    if (action.status === 'rejected' && !(action.reason instanceof Error && /^(?:locator\.click|keyboard\.press): Target page, context or browser has been closed$/.test(action.reason.message.split(/\r?\n/)[0]))) throw action.reason;
    if (closed.status === 'rejected') throw closed.reason;
    assert.ok(child.isClosed() && !crashed && !main.isClosed() && main.context().pages().includes(main));
    await main.bringToFront();
    await expect(main.locator('.app-header')).toBeVisible({ timeout: 5_000 });
  } finally { child.off('crash', onCrash); }
}
