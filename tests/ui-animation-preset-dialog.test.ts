import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium, expect } from '@playwright/test';
import { build } from 'esbuild';

test('工程拒绝删除提交时，预设库保留原件、当前草稿和明确反馈', async () => {
  const bundle = await build({
    stdin: { resolveDir: fileURLToPath(new URL('../src/renderer/', import.meta.url)), contents: `
      import { createElement } from 'react';
      import { createRoot } from 'react-dom/client';
      import { createProject } from '../core/model';
      import { newUiAnimationPresetDraft, saveUiAnimationPresetDraft } from '../core/ui-animation-preset-authoring';
      import { UiAnimationPresetEditor } from './UiAnimationPresetEditor';
      const project = createProject(), original = saveUiAnimationPresetDraft(project, newUiAnimationPresetDraft(project));
      const fixture = document.getElementById('fixture');
      createRoot(fixture).render(createElement(UiAnimationPresetEditor, { project, initialPresetId: original.id,
        commit: label => { fixture.dataset.refused = label; return false; }, onClose: () => { fixture.dataset.closed = 'true'; } }));
    ` }, bundle: true, write: false, platform: 'browser', format: 'iife', loader: { '.css': 'empty' }, logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' },
  });
  const browser = await chromium.launch(existsSync(chromium.executablePath()) ? { executablePath: chromium.executablePath() } : process.platform === 'win32' ? { channel: 'msedge' } : {});
  try {
    const page = await browser.newPage({ offline: true });
    await page.route('https://preset.test/', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<main id="fixture"></main>' }));
    await page.goto('https://preset.test/'); await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const dialog = page.getByRole('dialog', { name: '界面动画预设库', exact: true });
    const field = dialog.getByLabel('动画预设名称', { exact: true }), original = await field.inputValue();
    await field.fill('应当保留的草稿'); await dialog.getByRole('button', { name: '删除动画预设', exact: true }).click();
    await dialog.getByRole('button', { name: '删除预设', exact: true }).click();
    await expect(page.locator('#fixture')).toHaveAttribute('data-refused', '删除通用界面动画预设');
    await expect(dialog.getByRole('status').filter({ hasText: '预设没有删除' })).toBeVisible();
    await expect(field).toHaveValue('应当保留的草稿'); await expect(dialog.getByRole('region', { name: '我的预设' })).toContainText(original);
    await expect(dialog.getByRole('button', { name: '保存预设', exact: true })).toBeEnabled();
    assert.equal(await page.locator('#fixture').getAttribute('data-closed'), null);
  } finally { await browser.close(); }
});
