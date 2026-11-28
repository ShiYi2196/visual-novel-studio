import assert from 'node:assert/strict';
import { expect, type Locator, type Page } from '@playwright/test';
import { editorLayoutKeys } from '../../src/core/editor-layout';
import { createUiDesignObject } from './ui-design-controls';

async function dragSplit(page: Page, divider: Locator, delta: number, finish: 'escape' | 'release' | 'commit', storageKey: string) {
  const stored = () => page.evaluate(key => localStorage.getItem(key), storageKey);
  const baseline = await stored(), value = await divider.getAttribute('aria-valuenow');
  const before = await divider.boundingBox();
  assert.ok(before && value);
  const vertical = await divider.getAttribute('aria-orientation') === 'vertical';
  const center = { x: before.x + before.width / 2, y: before.y + before.height / 2 };
  await divider.evaluate(element => element.addEventListener('gotpointercapture', event => {
    element.setAttribute('data-qa-split-pointer', String((event as PointerEvent).pointerId));
  }, { once: true }));
  await page.mouse.move(center.x, center.y); await page.mouse.down();
  try {
    const end = { x: center.x + (vertical ? delta : 0), y: center.y + (vertical ? 0 : delta) };
    await page.mouse.move(end.x, end.y, { steps: 6 });
    await expect(divider).toBeFocused();
    await expect(divider).not.toHaveAttribute('aria-valuenow', value);
    const preview = await divider.boundingBox();
    assert.ok(preview && Math.abs(vertical ? preview.x - before.x : preview.y - before.y) > 6, '分栏实际位置应跟随鼠标');
    assert.equal(await stored(), baseline, '拖动中不得保存中间尺寸');
    if (finish === 'escape') await page.keyboard.press('Escape');
    if (finish === 'release') {
      await divider.evaluate(element => {
        const pointer = Number(element.getAttribute('data-qa-split-pointer'));
        if (!element.hasPointerCapture(pointer)) throw new Error('分隔线未取得真实指针捕获');
        element.releasePointerCapture(pointer);
      });
      await page.mouse.move(end.x + 1, end.y + 1);
    }
    if (finish !== 'commit') {
      await expect(divider).toHaveAttribute('aria-valuenow', value);
      const restored = await divider.boundingBox();
      assert.ok(restored && Math.abs(vertical ? restored.x - before.x : restored.y - before.y) <= 1, '取消后应恢复原分栏位置');
    }
  } finally {
    await page.mouse.up();
    await divider.evaluate(element => element.removeAttribute('data-qa-split-pointer'));
  }
  if (finish === 'commit') await expect.poll(stored).not.toBe(baseline);
  else assert.equal(await stored(), baseline, '取消后的延迟抬起不应保存尺寸');
}

export async function verifyDockUi(page: Page, shot: (name: string) => Promise<void>) {
  const workspace = (id: string) => page.locator(`[data-workspace-tab="${id}"]`);
  await workspace('ui').click();
  await page.getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '设计', exact: true }).click();
  const picker = page.getByLabel('设计页面', { exact: true });
  if (await picker.inputValue() !== 'main') await picker.selectOption('main');
  const dock = page.getByLabel('界面面板布局', { exact: true });
  const save = page.getByRole('button', { name: '保存界面', exact: true });
  const right = dock.getByRole('separator', { name: '调整右侧面板宽度' });
  await right.press('Home'); await expect(right).toHaveAttribute('aria-valuenow', '24');
  for (const finish of ['escape', 'release', 'commit'] as const) await dragSplit(page, right, -48, finish, editorLayoutKeys.ui);
  await right.press('Home'); await right.press('ArrowLeft'); await expect(right).toHaveAttribute('aria-valuenow', '26');
  await right.press('ArrowDown'); await expect(right).toHaveAttribute('aria-valuenow', '26');
  await expect(save).toBeDisabled();

  await workspace('script').click();
  const mode = page.getByRole('group', { name: '剧本编辑模式' });
  await mode.getByRole('button', { name: '文本编辑', exact: true }).click();
  const text = page.getByRole('separator', { name: '调整文本与预览宽度' });
  await text.press('Home'); await expect(text).toHaveAttribute('aria-valuenow', '51');
  await dragSplit(page, text, -45, 'escape', 'vns:story-split');
  await text.press('ArrowRight'); await expect(text).toHaveAttribute('aria-valuenow', '53');
  await mode.getByRole('button', { name: '流程编辑', exact: true }).click();
  const flow = page.getByRole('separator', { name: '调整流程画布与预览宽度' });
  await flow.press('Home'); await expect(flow).toHaveAttribute('aria-valuenow', '68');
  await flow.press('ArrowLeft'); await expect(flow).toHaveAttribute('aria-valuenow', '66'); await flow.press('Home');
  await mode.getByRole('button', { name: '文本编辑', exact: true }).click();
  await expect(text).toHaveAttribute('aria-valuenow', '53'); await text.press('Home');

  await workspace('ui').click(); await expect(right).toHaveAttribute('aria-valuenow', '26');
  const owner = await createUiDesignObject(page, 'button');
  const inspector = dock.locator('.ui-inspector'), stack = inspector.locator(`[data-ui-object-components="${owner}"]`);
  const row = dock.locator(`[data-hierarchy-id="${owner}"]`);
  await expect(save).toBeEnabled(); await save.click(); await expect(save).toBeDisabled();
  await expect(stack.locator('[data-ui-object-component]')).toHaveCount(3);
  const member = stack.locator('[data-ui-object-component]').filter({ has: page.locator('summary[aria-label="文字组件操作"]') });
  const shellId = await member.getAttribute('data-ui-object-component'); assert.ok(shellId);
  const card = stack.locator(`[data-ui-object-component="${shellId}"]`), details = card.locator('.ui-inline-component-card');
  const operations = card.locator('.ui-card-header-menu summary');
  const title = details.locator(':scope > summary .ui-group-title');
  const snippet = card.getByRole('textbox', { name: '文字', exact: true });
  await expect(details).toHaveJSProperty('open', true);
  const caption = '从灯塔出发'; await snippet.fill(caption); await snippet.press('Tab');
  await expect(page.locator('.ui-canvas')).toContainText(caption);
  await save.click(); await expect(save).toBeDisabled();
  await expect(row).toHaveAttribute('aria-selected', 'true');

  await details.locator(':scope > summary').click(); await expect(details).toHaveJSProperty('open', false);
  const rename = card.getByRole('menuitem', { name: '重命名组件' });
  await operations.press('ArrowDown'); await expect(rename).toBeFocused(); await page.keyboard.press('Enter');
  const draft = card.getByRole('textbox', { name: '重命名文字组件', exact: true });
  await expect(details).toHaveJSProperty('open', true); await expect(draft).toBeFocused();
  await draft.fill('不要写入'); await draft.press('Escape');
  await expect(title).toHaveText('文字'); await expect(operations).toBeFocused(); await expect(save).toBeDisabled();
  await operations.press('ArrowDown'); await rename.press('Enter'); await draft.fill('航线标题'); await draft.press('Enter');
  await expect(title).toHaveText('航线标题'); await expect(operations).toBeFocused();
  await expect(snippet).toHaveValue(caption); await save.click(); await expect(save).toBeDisabled();

  for (let step = 0; step < 6; step++) await right.press('ArrowRight');
  await expect(right).toHaveAttribute('aria-valuenow', '15');
  await title.scrollIntoViewIfNeeded();
  const viewport = dock.locator('[data-dock-panel="inspector"] .inspector-scroll');
  const metrics = await viewport.evaluate(element => ({ width: element.clientWidth, overflow: element.scrollWidth - element.clientWidth }));
  assert.ok(metrics.width > 0 && metrics.overflow <= 1, `窄属性栏横向溢出：${JSON.stringify(metrics)}`);
  const bounds = await viewport.boundingBox(), action = await operations.boundingBox();
  assert.ok(bounds && action && action.width >= 12 && action.x >= bounds.x && action.x + action.width <= bounds.x + bounds.width + 1);
  await operations.press('ArrowDown');
  const menuBox = await card.getByRole('menu').boundingBox();
  assert.ok(menuBox && menuBox.x >= bounds.x - 1 && menuBox.x + menuBox.width <= bounds.x + bounds.width + 1, '窄栏应能完整看到组件菜单');
  await rename.press('Escape'); await expect(operations).toBeFocused();
  await expect(inspector.getByRole('tab', { name: '对象设置' })).toHaveAttribute('aria-selected', 'true');
  await shot('窄属性栏-内联文字与菜单焦点');
  await right.press('Home');

  const objectMenu = inspector.locator('summary[aria-label="更多设置"]');
  const previewToggle = inspector.getByRole('menuitem', { name: '单独预览对象' });
  const sample = inspector.getByLabel('控件预览', { exact: true });
  await expect(sample).toHaveCount(0); await objectMenu.click(); await previewToggle.click();
  await expect(sample).toBeVisible(); await expect(sample.locator('.ui-inspector-preview-frame[inert]')).toContainText(caption);
  await expect(save).toBeDisabled(); await expect(row).toHaveAttribute('aria-selected', 'true');
  await shot('对象外观预览-不执行游戏');
  await objectMenu.click(); await previewToggle.click(); await expect(sample).toHaveCount(0);
  await expect(save).toBeDisabled();
}
