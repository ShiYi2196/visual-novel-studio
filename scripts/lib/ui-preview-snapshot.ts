import assert from 'node:assert/strict';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { projectSchema } from '../../src/core/model';
import { openUiPreviewWindow } from './ui-preview-window';

/** Read the current draft without saving, which would end its undo history. */
export async function readUiPreviewDraft(app: ElectronApplication, editor: Page) {
  const wasOpen = app.windows().some(page => page.url().endsWith('#ui-preview'));
  const preview = await openUiPreviewWindow(app, editor);
  try {
    const value = await preview.evaluate(async () => {
      const context = await window.studio?.getUiPreviewContext?.();
      return context && JSON.stringify(context.project);
    });
    assert.ok(value, 'The preview must receive the current editor project.');
    return projectSchema.parse(JSON.parse(value));
  } finally {
    if (!wasOpen) {
      await editor.evaluate(() => window.studio!.closeUiPreviewWindow!());
      await expect.poll(() => preview.isClosed()).toBe(true);
    }
    await editor.bringToFront();
  }
}
