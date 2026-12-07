import { expect, type Page } from '@playwright/test';
import type { DesktopAcceptanceContext } from './modular-desktop-context';

export const lineSheetDialog = (page: Page) => page.getByRole('dialog', { name: '本句演出工作区', exact: true });
export const lineSheetPreview = (page: Page) => lineSheetDialog(page).locator('.story-preview-content');
export const storySidePreview = (page: Page) => page.locator('.story-preview-content:not([data-line-sheet-workspace]):visible');

export async function openLineSheet(page: Page, sheetId?: string) {
  const preview = storySidePreview(page);
  await expect(preview.locator('.line-sheet-switcher, .line-performance-sheet')).toHaveCount(0);
  const flowInspector = page.locator('.story-flow-editor-inspector');
  const scope = await flowInspector.isVisible() ? flowInspector : preview;
  const chip = scope.locator('[data-action-kind="linePerformance"]').first();
  if (await chip.count()) {
    if (await chip.getAttribute('aria-expanded') !== 'true') await chip.click();
    await scope.getByRole('button', { name: '打开本句时间轴', exact: true }).click();
  } else if (await scope.getByRole('button', { name: '打开本句时间轴', exact: true }).count()) {
    await scope.getByRole('button', { name: '打开本句时间轴', exact: true }).first().click();
  } else if (await flowInspector.isVisible()) {
    await flowInspector.getByLabel('添加演出动作', { exact: true }).selectOption('linePerformance');
  } else {
    await preview.getByRole('button', { name: /^为第\d+行添加效果$/ }).click();
    await preview.getByRole('menuitem', { name: '本句演出', exact: true }).click();
  }
  await expect(lineSheetDialog(page)).toBeVisible();
  await expect(preview).not.toHaveAttribute('data-preview-phase', /^(actions|dialogue)$/);
  if (sheetId) await lineSheetPreview(page).getByLabel('选择本句演出', { exact: true }).selectOption(sheetId);
}

export async function closeLineSheet(page: Page) {
  if (await lineSheetDialog(page).count()) {
    await lineSheetDialog(page).getByRole('button', { name: '关闭本句演出', exact: true }).click();
    await expect(lineSheetDialog(page)).toHaveCount(0);
  }
  await expect(storySidePreview(page).locator('.line-sheet-switcher, .line-performance-sheet')).toHaveCount(0);
}

export async function saveLineSheet(context: DesktopAcceptanceContext) {
  const preview = lineSheetPreview(context.page);
  const sheetId = await preview.getByLabel('选择本句演出', { exact: true }).inputValue();
  const panel = preview.getByRole('region', { name: '本句演出时间轴', exact: true });
  const trackId = await panel.locator('.line-sheet-row.selected').getAttribute('data-track-id');
  const cue = panel.getByLabel('选择轨道触发点', { exact: true });
  const cueId = await cue.count() ? await cue.inputValue() : '';
  const localTime = await panel.getByLabel('本句播放头（秒）', { exact: true }).inputValue();
  const actorFieldsOpen = await panel.locator('.line-sheet-actor-fields[open]').count() > 0;
  const expanded = await panel.locator('.line-sheet-row:has(.timeline-object-disclosure[aria-expanded=true])').evaluateAll(rows => rows.map(row => (row as HTMLElement).dataset.trackId!));
  await closeLineSheet(context.page);
  const saved = await context.save();
  await openLineSheet(context.page, sheetId);
  if (trackId) await panel.locator(`.line-sheet-row[data-track-id="${trackId}"] .timeline-object-select`).click();
  for (const id of expanded) {
    const toggle = panel.locator(`.line-sheet-row[data-track-id="${id}"] .timeline-object-disclosure`);
    if (await toggle.isEnabled() && await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  }
  if (cueId) await cue.selectOption(cueId);
  await panel.getByLabel('本句播放头（秒）', { exact: true }).fill(localTime);
  await panel.getByLabel('本句播放头（秒）', { exact: true }).press('Tab');
  if (actorFieldsOpen && !await panel.locator('.line-sheet-actor-fields[open]').count()) await panel.locator('.line-sheet-actor-fields > summary').click();
  return saved;
}
