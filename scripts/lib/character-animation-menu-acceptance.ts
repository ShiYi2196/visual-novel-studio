import assert from 'node:assert/strict';
import { expect, type Page } from '@playwright/test';
import type { Project, StageAction } from '../../src/core/model';
import { validateProject } from '../../src/core/validate';
import type { DesktopAcceptanceContext } from './modular-desktop-context';
import { closeLineSheet, lineSheetDialog } from './line-sheet-workspace';
import { openStoryMode } from './story-workspace';

async function openHeroAnimations(page: Page) {
  await page.locator('[data-workspace-tab="characters"]').click();
  await page.locator('.character-item[data-character-id="hero"] > button:first-child').click();
  await page.getByRole('tab', { name: '角色动画', exact: true }).click();
  return page.getByRole('tabpanel', { name: '角色动画', exact: true });
}

const swayMotion = (project: Project) =>
  project.characters.find(item => item.id === 'hero')!.actorMotions!.find(item => item.id === 'sway')!;

const firstLine = (project: Project) =>
  project.nodes.find(node => node.kind === 'passage')!.lines.find(line => line.id === 'line')!;

const showAction = (project: Project) =>
  firstLine(project).actions.find((action): action is Extract<StageAction, { kind: 'show' }> => action.kind === 'show')!;

const sheetAction = (project: Project) =>
  firstLine(project).actions.find((action): action is Extract<StageAction, { kind: 'linePerformance' }> => action.kind === 'linePerformance' && action.id === 'sheet')!;

export async function verifyAnimationMenus(context: DesktopAcceptanceContext) {
  const { page } = context;

  await context.check('角色动画库主轨聚合关键帧右键与键盘菜单', async () => {
    const panel = await openHeroAnimations(page);
    const keys = panel.locator('.line-cue-summary-key');
    await expect(keys).toHaveCount(2);

    await keys.last().click({ button: 'right' });
    const menu = page.getByRole('menu', { name: '关键帧操作：旋转 · 帧 2', exact: true });
    await expect(menu).toBeVisible();
    await context.assertPopoverFits('库主轨关键帧右键菜单', menu);
    await context.capture('menus-01-library-summary-menu-dark');
    await menu.getByRole('menuitem', { name: '瞬切', exact: true }).click();
    await expect(menu).toHaveCount(0);
    const afterEasing = await context.save();
    assert.equal(swayMotion(afterEasing).curves.rotation?.[1]?.easing, 'step');

    await page.getByRole('button', { name: '撤销', exact: true }).click();
    assert.equal(swayMotion(await context.save()).curves.rotation?.[1]?.easing, 'ease');
    await page.getByRole('button', { name: '重做', exact: true }).click();
    assert.equal(swayMotion(await context.save()).curves.rotation?.[1]?.easing, 'step');

    await keys.first().focus();
    await page.keyboard.press('Shift+F10');
    const keyboardMenu = page.getByRole('menu', { name: '关键帧操作：旋转 · 帧 1', exact: true });
    await expect(keyboardMenu).toBeVisible();
    await keyboardMenu.getByRole('menuitem', { name: '复制关键帧', exact: true }).click();
    await expect(keys).toHaveCount(3);

    await keys.nth(1).click({ button: 'right' });
    const deleteMenu = page.getByRole('menu', { name: '关键帧操作：旋转 · 帧 2', exact: true });
    await expect(deleteMenu).toBeVisible();
    await deleteMenu.getByRole('menuitem', { name: '删除关键帧', exact: true }).click();
    await expect(keys).toHaveCount(2);
    await context.save();
  });

  await context.check('本句演出同刻多属性聚合菜单与预设只读保护', async () => {
    await openStoryMode(page, 'script');
    const row = page.locator('#line-line');
    await row.locator('textarea').click();
    const sheetChip = row.locator('.line-effect-chip[data-action-kind="linePerformance"]');
    if (await sheetChip.getAttribute('aria-expanded') !== 'true') await sheetChip.click();
    await row.getByRole('button', { name: '打开本句时间轴', exact: true }).click();
    const dialog = lineSheetDialog(page);
    await expect(dialog).toBeVisible();
    const inlineKeys = dialog.locator('.line-cue-summary-key[data-cue-id="first"]');
    await expect(inlineKeys).toHaveCount(2);
    await expect(inlineKeys.last()).toHaveAttribute('data-key-count', '2');

    await inlineKeys.last().click({ button: 'right' });
    const picker = page.getByRole('menu', { name: '选择同刻关键帧', exact: true });
    await expect(picker).toBeVisible();
    await expect(picker.getByRole('menuitem', { name: '横向位置 · 帧 2', exact: true })).toBeVisible();
    await expect(picker.getByRole('menuitem', { name: '旋转 · 帧 2', exact: true })).toBeVisible();
    await context.assertPopoverFits('本句同刻多属性选择菜单', picker);
    await context.capture('menus-02-line-sheet-multi-target-dark');
    await picker.getByRole('menuitem', { name: '旋转 · 帧 2', exact: true }).click();

    const subMenu = page.getByRole('menu', { name: '关键帧操作：旋转 · 帧 2', exact: true });
    await expect(subMenu).toBeVisible();
    await subMenu.getByRole('menuitem', { name: '缓入缓出', exact: true }).click();
    await expect(subMenu).toHaveCount(0);

    await inlineKeys.first().focus();
    await page.keyboard.press('Shift+F10');
    const keyboardPicker = page.getByRole('menu', { name: '选择同刻关键帧', exact: true });
    await expect(keyboardPicker).toBeVisible();
    await keyboardPicker.getByRole('menuitem', { name: '横向位置 · 帧 1', exact: true }).click();
    const copyMenu = page.getByRole('menu', { name: '关键帧操作：横向位置 · 帧 1', exact: true });
    await expect(copyMenu).toBeVisible();
    await copyMenu.getByRole('menuitem', { name: '复制关键帧', exact: true }).click();
    await expect(inlineKeys).toHaveCount(3);

    const playhead = dialog.getByLabel('本句播放头（秒）', { exact: true });
    await playhead.fill('2.1');
    await playhead.press('Tab');
    await dialog.getByLabel('添加角色动画预设', { exact: true }).selectOption('sway');
    const readOnlyKeys = dialog.locator('.line-cue-summary-key[data-readonly="true"]');
    await expect(readOnlyKeys).toHaveCount(2);
    await readOnlyKeys.last().click({ button: 'right' });
    const readOnlyMenu = page.getByRole('menu', { name: '关键帧操作：旋转 · 帧 2', exact: true });
    await expect(readOnlyMenu).toBeVisible();
    await expect(readOnlyMenu.getByRole('menuitem', { name: '匀速', exact: true })).toBeDisabled();
    await expect(readOnlyMenu.getByRole('menuitem', { name: '复制关键帧', exact: true })).toBeDisabled();
    await expect(readOnlyMenu.getByRole('menuitem', { name: '删除关键帧', exact: true })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(readOnlyMenu).toHaveCount(0);

    await closeLineSheet(page);
    const saved = await context.save();
    const firstCue = sheetAction(saved).cues.find(cue => cue.id === 'first')!;
    assert.equal(firstCue.action.kind, 'playActorMotion');
    assert.equal(firstCue.action.motion.source, 'inline');
    assert.equal(firstCue.action.motion.curves.rotation?.[1]?.easing, 'ease');
    assert.equal(firstCue.action.motion.curves.x?.length, 3);
    assert.deepEqual(validateProject(saved).filter(item => item.severity === 'error'), []);
  });

  await context.check('显示角色去除常驻说明，当前发言人表情显示名称并保存稳定ID', async () => {
    const row = page.locator('#line-line');
    await row.locator('.line-effect-chip[data-action-kind="show"]').click();
    const panel = row.getByRole('region', { name: '编辑显示角色', exact: true });
    await expect(panel).toBeVisible();
    await expect(panel).not.toContainText('下一句不再显示这个角色时自动隐藏');
    await expect(panel).not.toContainText('同一角色、同一编号会更新原来的角色');
    await expect(panel).not.toContainText('留空跟随当前台词的发言角色');

    const expression = panel.getByLabel('显示角色表情', { exact: true });
    assert.equal(await expression.evaluate(element => element.tagName), 'SELECT');
    await expect(expression).toHaveValue('ai_expression_f7a7249abf6e4b9ddb2e');
    await expect(expression.locator('option:checked')).toHaveText('微笑');
    await context.capture('menus-03-show-expression-name-dark');

    await expression.selectOption({ label: '通常' });
    assert.equal(showAction(await context.save()).expressionId, 'normal');
    await expression.selectOption({ label: '微笑' });
    assert.equal(showAction(await context.save()).expressionId, 'ai_expression_f7a7249abf6e4b9ddb2e');

    const speaker = row.getByLabel('第1行说话人', { exact: true });
    await speaker.selectOption('guest');
    await expect(expression).toHaveValue('ai_expression_f7a7249abf6e4b9ddb2e');
    await expect(expression).toHaveAttribute('data-expression-missing', 'true');
    await expect(expression.locator('option:checked')).toHaveText('缺失表情（属于晓岚：微笑）');

    await speaker.selectOption('');
    assert.equal(await expression.evaluate(element => element.tagName), 'INPUT');
    await expect(expression).toHaveValue('微笑');
    await expect(expression).toHaveAttribute('data-expression-ref', 'ai_expression_f7a7249abf6e4b9ddb2e');
    const listId = await expression.getAttribute('list');
    assert.ok(listId);
    const suggestions = await page.evaluate(
      id => Array.from(document.getElementById(id)?.querySelectorAll('option') ?? [], item => (item as HTMLOptionElement).value),
      listId,
    );
    assert.ok(suggestions.includes('通常') && suggestions.includes('微笑'));
    assert.equal(showAction(await context.save()).expressionId, 'ai_expression_f7a7249abf6e4b9ddb2e');

    await expression.fill('通常');
    assert.equal(showAction(await context.save()).expressionId, '通常');

    await speaker.selectOption('hero');
    assert.equal(await expression.evaluate(element => element.tagName), 'SELECT');
    await expect(expression).toHaveValue('通常');
    await expect(expression.locator('option:checked')).toHaveText('通常（名称引用）');
    await expression.selectOption({ label: '微笑' });
    const saved = await context.save();
    assert.equal(showAction(saved).expressionId, 'ai_expression_f7a7249abf6e4b9ddb2e');
    assert.deepEqual(validateProject(saved).filter(item => item.severity === 'error'), []);

    await context.setTheme('codexLight');
    await context.assertNoHorizontalOverflow('显示角色参数区', panel);
    await context.capture('menus-04-show-expression-light');
  });
}
