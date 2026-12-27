import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { createAuthoringProject } from '../src/core/model';
import { currentScriptText } from '../src/core/script-text';
import { projectToText } from '../src/core/text-script';
import { readStoredProjectRecovery } from '../src/desktop/project-store';
import type { DesktopAcceptanceModule } from './lib/modular-desktop-context';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { requestReviewClose, reviewDialogs } from './lib/review-native-dialog';
import { openStoryMode } from './lib/story-workspace';
import { openDisclosureAncestors } from './lib/ui-disclosures';
import { createUiDesignObject, openUiDesignMemberCard, expectWorkbenchSaved, workbenchSaveState } from './lib/ui-design-controls';

const editor: DesktopAcceptanceModule = {
  confirmClose: true,
  fixture({ name }) {
    const project = createAuthoringProject(name);
    const passage = project.nodes.find(node => node.kind === 'passage')!;
    passage.lines[0].text = '等待船靠岸。';
    passage.lines[0].actions = [{ kind: 'pause', seconds: 1 }];
    project.scriptText = currentScriptText(projectToText(project));
    return project;
  },
  async run(context) {
    const { app, page } = context;
    const dialogs = await reviewDialogs(context);
    const add = async (kind: 'text' | 'image') => openUiDesignMemberCard(page, await createUiDesignObject(page, kind));
    const field = (memberId: string) => page.locator(`.ui-inspector-view:not([hidden]) [data-ui-object-component="${memberId}"]`).getByRole('textbox', { name: '文字', exact: true });
    const dirty = () => expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'true');
    let savedText: string;
    await context.check('撤销和重做界面文字，切到剧本再返回仍保留编辑，磁盘等待统一保存', async () => {
      await context.design('ui:main');
      savedText = (await add('text')).id;
      const text = field(savedText);
      await text.fill('尚未保存');
      await page.getByRole('button', { name: '撤销', exact: true }).click();
      await expect(text).not.toHaveValue('尚未保存');
      await page.getByRole('button', { name: '重做', exact: true }).click();
      await expect(text).toHaveValue('尚未保存');
      await dirty();
      await openStoryMode(page, 'script');
      await dirty();
      assert.ok(!(await context.read()).ui.components.some(component => component.id === savedText));
      await context.design('ui:main');
      await expect(page.locator(`.ui-canvas [data-component-id="${savedText}"]`)).toContainText('尚未保存');
      const saved = await context.save();
      assert.equal(saved.ui.components.find(component => component.id === savedText)?.text, '尚未保存');
    });
    await context.check('切换设计页面保留未保存文字，Ctrl+S 写入原组件并清除未保存标记', async () => {
      const original = (await context.read()).ui.components.find(component => component.id === savedText)!;
      assert.ok(original.objectId);
      await context.selectObject(original.objectId);
      await openUiDesignMemberCard(page, original.objectId, savedText);
      await field(savedText).fill('页面切换保存');
      await context.design('ui:say');
      await expect(page.locator('.ui-canvas')).toHaveClass(/page-say/);
      await dirty();
      assert.equal((await context.read()).ui.components.find(component => component.id === savedText)?.text, '尚未保存');
      await page.keyboard.press('Control+s');
      await expectWorkbenchSaved(page, 30_000);
      assert.equal((await context.read()).ui.components.find(component => component.id === savedText)?.text, '页面切换保存');
    });
    await context.check('原生关窗取消保留修改，图片属性显示不透明度且不混入文字设置', async () => {
      const text = field((await add('text')).id);
      await text.fill('窗口关闭取消');
      await dirty();
      const native = await app.browserWindow(page);
      const windowId = await native.evaluate(window => window.id).finally(() => native.dispose());
      await dialogs.queue({ kind: 'message', title: '保存工程', button: '取消' });
      await requestReviewClose(app, windowId);
      await expect.poll(() => dialogs.records()).toHaveLength(1);
      await expect(page.locator('.app-shell')).toHaveAttribute('aria-busy', 'false');
      await expect(text).toHaveValue('窗口关闭取消');
      await dirty();
      assert.ok(!(await context.read()).ui.components.some(component => component.text === '窗口关闭取消'));
      const { card, id } = await add('image');
      const visibility = card.locator(`[data-ui-inspector-group="member-${id}-visibility"]`);
      await openDisclosureAncestors(visibility);
      if (await visibility.getAttribute('open') === null) await visibility.locator(':scope > summary').click();
      const opacity = visibility.getByLabel('控件不透明度 %', { exact: true });
      for (const name of ['字号', '文字颜色颜色值', '文字对齐', '字体']) await expect(card.getByLabel(name, { exact: true })).toHaveCount(0);
      await expect(opacity).toBeVisible();
      await opacity.scrollIntoViewIfNeeded();
      await context.capture('image-properties');
    });
    await context.check('放弃本次修改并重启编辑器，保存的页面文字仍在，恢复稿已清理', async () => {
      const before = await context.read();
      await dialogs.queue({ kind: 'message', title: '保存工程', button: '不保存继续' });
      await context.reopen({ confirmedDirtyClose: true });
      const records = await dialogs.records();
      assert.deepEqual(records.map(record => record.selected), ['取消', '不保存继续']);
      for (const record of records) {
        assert.equal(record.unexpected, undefined);
        assert.deepEqual(record.buttons, ['保存并继续', '不保存继续', '取消']);
      }
      assert.deepEqual(await context.read(), before);
      assert.equal(await readStoredProjectRecovery(context.projectFile), null);
      await context.design('ui:main');
      await expect(context.page.locator(`.ui-canvas [data-component-id="${savedText}"]`)).toContainText('页面切换保存');
      await context.design('ui:say');
      await expect(context.page.locator('.ui-component', { hasText: '窗口关闭取消' })).toHaveCount(0);
    });
    await context.check('文本面板隐藏演出入口、重复点击指令与 Ctrl+Space 参数提示', async () => {
      const { page } = context;
      await openStoryMode(page, 'text');
      await expect(page.getByLabel('文本章节', { exact: true })).toHaveCount(0);
      await expect(page.locator('.text-editor-toolbar').getByRole('button', { name: '插入指令', exact: true })).toHaveCount(0);
      const hide = page.locator('.text-panel-heading').getByRole('button', { name: '隐藏演出', exact: true });
      await expect(hide).toBeVisible();
      if (await hide.getAttribute('aria-pressed') === 'true') await hide.click();
      const input = page.getByLabel('中文文本剧本', { exact: true });
      const point = await input.evaluate(element => {
        const field = element as HTMLTextAreaElement, lines = field.value.split('\n');
        const index = lines.findIndex(line => line.includes('@等待'));
        if (index < 0) throw new Error('缺少等待指令：' + field.value);
        const style = getComputedStyle(field), lineHeight = parseFloat(style.lineHeight);
        field.scrollTop = Math.max(0, index * lineHeight - 80);
        const bounds = field.getBoundingClientRect();
        return { x: bounds.x + parseFloat(style.paddingLeft) + 55, y: bounds.y + parseFloat(style.paddingTop) + (index + .5) * lineHeight - field.scrollTop };
      });
      await page.mouse.click(point.x, point.y);
      await expect(page.locator('.text-assistance')).toHaveCount(0);
      await page.mouse.click(point.x, point.y);
      await expect(page.getByLabel('指令参数提示', { exact: true })).toBeVisible();
      await input.press('Escape');
      await expect(page.locator('.text-assistance')).toHaveCount(0);
      const resourceBrowser = page.getByRole('button', { name: '资源管理器 Ctrl+空格', exact: true });
      const expanded = await resourceBrowser.getAttribute('aria-expanded');
      assert.ok(expanded === 'true' || expanded === 'false');
      await input.press('Control+Space');
      await expect(page.getByLabel('指令参数提示', { exact: true })).toBeVisible();
      await expect(resourceBrowser).toHaveAttribute('aria-expanded', expanded);
      await context.capture('text');
      await resourceBrowser.press('Control+Space');
      await expect(resourceBrowser).toHaveAttribute('aria-expanded', expanded === 'true' ? 'false' : 'true');
    });
  },
};

await runDesktopAcceptance({ label: '界面保存与文本交互', artifactFolder: 'ui-save-and-text', modules: { editor } });
