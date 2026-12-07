import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium, expect } from '@playwright/test';
import { build } from 'esbuild';
import type { ProjectEditHistory } from '../src/renderer/project-edit-history';

test('工程拒绝确认删除共享预设时保留原件、编辑位置与撤销重做，不提交无效输入并明确提示', async () => {
  const bundle = await build({
    stdin: { loader: 'tsx', resolveDir: fileURLToPath(new URL('../src/renderer/', import.meta.url)), contents: `
      import { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { createProject } from '../core/model';
      import { newUiAnimationPresetDraft, saveUiAnimationPresetDraft } from '../core/ui-animation-preset-authoring';
      import { ProjectEditHistory } from './project-edit-history';
      import { UiAnimationPresetEditor } from './UiAnimationPresetEditor';
      import { UiDesignerAnimationShelf } from './UiDesignerAnimationShelf';
      import { UiDesignerMotionProvider } from './UiDesignerMotionSlots';
      const initial = createProject(), original = saveUiAnimationPresetDraft(initial, newUiAnimationPresetDraft(initial));
      saveUiAnimationPresetDraft(initial, newUiAnimationPresetDraft(initial));
      const fixture = document.getElementById('fixture'), root = createRoot(fixture), noop = () => {};
      const slots = { inspector: document.getElementById('inspector'), canvas: null, timeline: null, surface: null, markPainted: noop, monitor: { current: null }, scale: 1, bindings: {} };
      const history = new ProjectEditHistory(initial, {
        allow(before, next) {
          const remaining = next.ui.animationPresets ?? [];
          if (!before.ui.animationPresets?.some(preset => preset.id === original.id) || remaining.some(preset => preset.id === original.id)) return true;
          fixture.dataset.candidate = JSON.stringify(remaining.map(preset => preset.id));
          return false;
        }, reset: noop,
      }, render);
      window.presetHistory = history;
      function commit(label, edit, options) {
        const result = history.commitUi(label, edit, options);
        if (result === false) fixture.dataset.refused = label;
        return result;
      }
      function Designer() {
        const project = history.getProject(), [target, select] = useState({ kind: 'preset', id: original.id, editable: false });
        const close = () => { fixture.dataset.closed = 'true'; select(undefined); };
        return <UiDesignerMotionProvider value={slots}><UiDesignerAnimationShelf project={project} pageId="ui:main" clips={[]} target={target} select={select}
          open toggle={noop} timelineRef={noop} createClip={noop} openGraph={noop} disabled={false} commit={commit}
          editor={target?.kind === 'preset' && <UiAnimationPresetEditor project={project} pageId="ui:main" assetUrl={noop} presetId={target.id}
            editable={target.editable} commit={commit} onComponentSelect={noop} onClose={close}/>}/></UiDesignerMotionProvider>;
      }
      function render() { root.render(<Designer/>); }
      render();
    ` }, bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', loader: { '.css': 'empty' }, logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' },
  });
  const browser = await chromium.launch(existsSync(chromium.executablePath()) ? { executablePath: chromium.executablePath() } : process.platform === 'win32' ? { channel: 'msedge' } : {});
  try {
    const page = await browser.newPage({ offline: true });
    await page.route('https://preset.test/', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<main id="fixture"></main><aside id="inspector"></aside>' }));
    await page.goto('https://preset.test/'); await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const fixture = page.locator('#fixture'), inspector = page.locator('#inspector'), picker = fixture.getByLabel('选择动画预设');
    const field = inspector.getByLabel('动画预设名称'), remove = inspector.getByRole('button', { name: '删除动画预设', exact: true });
    const mode = inspector.locator('[data-preset-mode]'), selectedOption = picker.locator('option:checked');
    await expect(mode).toHaveAttribute('data-preset-mode', 'preview'); await expect(field).not.toBeEditable(); await expect(remove).toHaveCount(0);
    const originalId = await picker.inputValue(), originalName = await field.inputValue();
    const history = await page.evaluateHandle(() => {
      const current = (window as Window & { presetHistory?: ProjectEditHistory }).presetHistory;
      if (!current) throw new Error('测试页面未挂载工程历史。');
      return current;
    });
    const snapshot = () => history.evaluate(current => ({ project: current.getProject(), revision: current.revision, undo: current.canUndo, redo: current.canRedo, dirty: current.dirty }));
    const initial = await snapshot(), retained = '已确认的修改', future = '可重做的修改';
    await fixture.getByRole('button', { name: '编辑共享预设', exact: true }).click();
    await expect(mode).toHaveAttribute('data-preset-mode', 'edit'); await expect(field).toBeEditable();
    await field.fill(retained); assert.deepEqual(await snapshot(), initial); await field.press('Enter');
    await expect(selectedOption).toHaveText(retained);
    await field.fill(future); await field.press('Enter'); await expect(selectedOption).toHaveText(future);
    const later = await snapshot();
    await history.evaluate(current => current.undo()); await expect(field).toHaveValue(retained);
    const before = await snapshot(); assert.equal(before.undo, true); assert.equal(before.redo, true);

    await field.fill('   '); await field.press('Tab');
    await expect(inspector.getByRole('status').filter({ hasText: '请填写预设名称。' })).toBeVisible();
    await expect(field).toHaveValue(retained); assert.deepEqual(await snapshot(), before);
    await remove.click();
    const confirm = inspector.getByRole('group', { name: '确认删除共享预设' });
    await expect(confirm).toContainText(`删除共享预设「${retained}」？`);
    assert.equal(await fixture.getAttribute('data-candidate'), null);
    await confirm.getByRole('button', { name: '确认删除', exact: true }).click();
    const remainingIds = before.project.ui.animationPresets!.filter(preset => preset.id !== originalId).map(preset => preset.id);
    await expect(fixture).toHaveAttribute('data-candidate', JSON.stringify(remainingIds));
    await expect(fixture).toHaveAttribute('data-refused', '删除通用界面动画预设');
    await expect(inspector.getByRole('status').filter({ hasText: '预设没有删除，请先处理工程提示。' })).toBeVisible();
    await expect(confirm).toHaveCount(0); await expect(remove).toBeEnabled(); await expect(mode).toHaveAttribute('data-preset-mode', 'edit');
    await expect(picker).toHaveValue(originalId); await expect(selectedOption).toHaveText(retained); await expect(field).toHaveValue(retained);
    assert.equal(await fixture.getAttribute('data-closed'), null); assert.deepEqual(await snapshot(), before);

    await history.evaluate(current => current.undo()); await expect(field).toHaveValue(originalName);
    const undone = await snapshot(); assert.deepEqual(undone.project, initial.project); assert.equal(undone.undo, false);
    await history.evaluate(current => current.redo()); await expect(field).toHaveValue(retained); assert.deepEqual((await snapshot()).project, before.project);
    await history.evaluate(current => current.redo()); await expect(field).toHaveValue(future);
    const redone = await snapshot(); assert.deepEqual(redone.project, later.project); assert.equal(redone.redo, false);
  } finally { await browser.close(); }
});
