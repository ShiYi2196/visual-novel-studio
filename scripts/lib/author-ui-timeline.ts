import assert from 'node:assert/strict';
import { expect, type Locator, type Page } from '@playwright/test';

async function dragAndCancel(page: Page, clip: Locator, changed: string) {
  await clip.scrollIntoViewIfNeeded();
  const bounds = await clip.boundingBox();
  assert.ok(bounds && bounds.width >= 8);
  const before = await clip.getAttribute(changed);
  assert.notEqual(before, null);
  const start = bounds.x + Math.min(30, bounds.width / 2), middle = bounds.y + bounds.height / 2;
  await page.mouse.move(start, middle);
  await page.mouse.down();
  try {
    await page.mouse.move(start + 36, middle, { steps: 6 });
    await expect(clip).not.toHaveAttribute(changed, before!);
    await page.keyboard.press('Escape');
  } finally { await page.mouse.up(); }
  await expect(clip).toHaveAttribute(changed, before!);
}

export async function verifyTimelineUi(page: Page, shot: (name: string) => Promise<void>) {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const tab = (name: string) => page.getByRole('tab', { name, exact: true });
  await page.locator('[data-workspace-tab="assets"]').click();
  const resources = page.getByRole('region', { name: '资源管理器', exact: true });
  await resources.getByRole('button', { name: '新建', exact: true }).click();
  await resources.getByRole('button', { name: '时间轴预设', exact: true }).click();
  const workspace = page.getByRole('region', { name: '时间轴工作区', exact: true });
  await expect(workspace).toBeVisible();
  const canvas = workspace.getByLabel('时间轴画布', { exact: true });
  const head = workspace.getByRole('slider', { name: '时间轴播放头', exact: true });
  const transport = workspace.getByRole('group', { name: '预览播放控制', exact: true });
  const play = transport.locator('.line-preview-play');
  const add = button('添加片段');
  const addMenu = page.getByRole('menu', { name: '添加片段菜单', exact: true });
  const clipMenu = page.getByRole('menu', { name: '片段右键菜单', exact: true });
  const search = workspace.getByLabel('搜索演出素材', { exact: true });

  await tab('素材').press('ArrowRight');
  await expect(tab('角色')).toBeFocused();
  await expect(tab('角色')).toHaveAttribute('aria-selected', 'true');
  await tab('角色').press('ArrowRight');
  await expect(tab('添加')).toBeFocused();
  await search.fill('不存在的验收项目');
  await expect(workspace.getByRole('status').filter({ hasText: '没有匹配的内容' })).toBeVisible();
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(search).toBeFocused();
  await add.press('ArrowDown');
  await expect(addMenu.getByRole('menuitem', { name: '图片片段', exact: true })).toBeFocused();
  await page.keyboard.press('End');
  await expect(addMenu.getByText('演出指令', { exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(addMenu).toHaveCount(0);
  await expect(add).toBeFocused();
  await add.press('ArrowDown');
  for (let index = 0; index < 3; index++) await page.keyboard.press('ArrowDown');
  await expect(addMenu.getByRole('menuitem', { name: '色块片段', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  const solid = workspace.locator('.timeline-clip[data-clip-kind="solid"]');
  await expect(solid).toHaveCount(1);
  await solid.press('Shift+F10');
  await expect(clipMenu.getByRole('menuitem', { name: '定位到片段开始', exact: true })).toBeFocused();
  await page.keyboard.press('End');
  await expect(clipMenu.getByRole('menuitem', { name: '删除片段', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(clipMenu).toHaveCount(0);
  await expect(solid).toBeFocused();
  await shot('时间轴-素材与片段菜单');

  await play.press('Home');
  await expect(head).toHaveAttribute('aria-valuenow', '0');
  await canvas.press('Space');
  await expect(play).toHaveAttribute('aria-label', '暂停预览');
  await expect.poll(async () => Number(await head.getAttribute('aria-valuenow'))).toBeGreaterThan(.12);
  await canvas.press('Space');
  await expect(play).toHaveAttribute('aria-label', '播放预览');
  await play.press('End');
  await expect.poll(async () => Number(await head.getAttribute('aria-valuenow'))).toBeGreaterThan(2.5);
  await transport.getByRole('button', { name: '停止预览', exact: true }).click();
  await expect(head).toHaveAttribute('aria-valuenow', '0');
  await expect(transport.getByLabel('项目画幅', { exact: true })).toHaveText(/^\d+:\d+$/);
  await solid.press('Space');
  await expect(solid).toHaveAttribute('aria-pressed', 'true');
  await expect(play).toHaveAttribute('aria-label', '播放预览');
  await workspace.getByLabel('时间轴吸附', { exact: true }).uncheck();
  await dragAndCancel(page, solid, 'data-start');
  await head.press('Home');
  await head.press('Shift+ArrowRight');
  await expect(head).toHaveAttribute('aria-valuenow', '1');
  const locationFrame = workspace.getByRole('button', { name: '关键帧：水平位置 %', exact: true });
  await locationFrame.click();
  await expect(locationFrame).toHaveAttribute('aria-pressed', 'true');
  const frame = workspace.getByRole('button', { name: '横向位置 %时间轴帧 1', exact: true });
  await expect(frame).toBeVisible();
  await frame.press('ArrowRight');
  await expect(frame).toHaveAttribute('data-time', '1.1');
  await dragAndCancel(page, frame, 'data-time');
  await frame.press('Space');
  await expect(head).toHaveAttribute('aria-valuenow', '1.1');
  await expect(play).toHaveAttribute('aria-label', '播放预览');
  await shot('时间轴-播放头与关键帧');

  await head.press('End');
  await add.click();
  await addMenu.getByRole('menuitem', { name: '组合片段', exact: true }).click();
  const group = workspace.locator('.timeline-clip[data-clip-kind="group"]');
  await expect(group).toHaveCount(1);
  await group.press('Enter');
  const composition = workspace.locator('.composition-workspace');
  await expect(composition).toBeVisible();
  await composition.getByRole('slider', { name: '组合播放头', exact: true }).press('Home');
  await composition.getByRole('button', { name: '添加片段', exact: true }).click();
  await addMenu.getByRole('menuitem', { name: '文字片段', exact: true }).click();
  const child = composition.locator('.composition-track-clip[data-clip-kind="text"]');
  await expect(child).toHaveCount(1);
  await child.press('Space');
  await expect(child).toHaveAttribute('aria-pressed', 'true');
  const selectedOnly = composition.getByRole('button', { name: '只看所选图层', exact: true });
  await selectedOnly.press('Space');
  await expect(selectedOnly).toHaveAttribute('aria-pressed', 'true');
  await expect(play).toHaveAttribute('aria-label', '播放预览');
  await selectedOnly.press('Space');
  await composition.getByLabel('组合时间轴吸附', { exact: true }).uncheck();
  await dragAndCancel(page, child, 'data-start');
  await child.press('Shift+F10');
  await expect(clipMenu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(child).toBeFocused();
  await shot('时间轴-组合图层');
  await composition.getByRole('button', { name: '返回上层', exact: true }).click();
  await expect(canvas).toBeVisible();

  await solid.press('Space');
  const divider = workspace.getByRole('separator', { name: '调整右侧面板宽度', exact: true });
  for (let index = 0; index < 10; index++) await divider.press('ArrowRight');
  const propertyPanel = workspace.getByRole('region', { name: '演出片段参数', exact: true });
  const row = propertyPanel.locator('.timeline-property-value').filter({
    has: page.getByRole('spinbutton', { name: '水平位置 %', exact: true }),
  });
  await row.scrollIntoViewIfNeeded();
  const panel = await propertyPanel.evaluate(element => ({ client: element.clientWidth, scroll: element.scrollWidth }));
  assert.ok(panel.client <= 230 && panel.scroll <= panel.client + 1, JSON.stringify(panel));
  const value = await row.getByRole('spinbutton', { name: '水平位置 %', exact: true }).boundingBox();
  const diamond = await row.getByRole('button', { name: '关键帧：水平位置 %', exact: true }).boundingBox();
  assert.ok(value && diamond && value.width >= 45 && Math.abs((value.y + value.height / 2) - (diamond.y + diamond.height / 2)) <= 2);
  await shot('时间轴-窄栏属性');
  await page.keyboard.press('Control+s');
}
