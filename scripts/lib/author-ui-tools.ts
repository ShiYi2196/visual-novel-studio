import { expect, type Locator, type Page } from '@playwright/test';

const button = (scope: Page | Locator, name: string | RegExp) => scope.getByRole('button', { name, exact: typeof name === 'string' });

async function fitWidth(region: Locator) {
  await expect.poll(() => region.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
}

export async function verifyToolsUi(page: Page, shot: (name: string, target?: Page) => Promise<void>) {
  const editorTitle = page.locator('.project-title strong');
  const title = await editorTitle.innerText();
  const settings = page.getByRole('dialog', { name: '作品设置', exact: true });
  const settingsButton = button(page, '作品设置');
  await settingsButton.click();
  const lookup = settings.getByRole('searchbox', { name: '查找作品设置' });
  await lookup.fill('不会匹配的设置');
  await expect(settings.getByRole('status')).toContainText('未找到匹配的设置');
  await expect(settings.getByRole('heading', { name: '作品信息', exact: true })).toBeVisible();
  await lookup.fill('故事入口');
  await expect(settings.getByRole('list', { name: '设置查找结果' })).toContainText('故事入口');
  await lookup.press('Enter');
  await expect(settings.getByLabel('故事入口', { exact: true })).toBeFocused();
  await lookup.fill('项目资源文件夹');
  await lookup.press('Enter');
  const directory = settings.getByLabel('项目资源文件夹', { exact: true });
  await expect(directory).toBeFocused();
  const originalDirectory = await directory.inputValue();
  await directory.fill('../不允许的相对目录');
  await directory.press('Tab');
  await expect(settings.getByRole('alert')).toContainText('原设置尚未改变');
  await expect(directory).toHaveAttribute('aria-invalid', 'true');
  await shot('设置-文件夹错误及恢复');
  await button(settings, '恢复原文件夹').click();
  await expect(directory).toHaveValue(originalDirectory);
  await expect(directory).toBeFocused();
  await expect(settings.getByRole('alert')).toHaveCount(0);
  await fitWidth(settings.locator('.project-settings-content'));
  await lookup.fill('不存在的设置');
  await lookup.press('Escape');
  await expect(lookup).toHaveValue('');
  await expect(settings).toBeVisible();
  await button(settings, '完成').click();
  await expect(settingsButton).toBeFocused();

  const hub = page.getByRole('main', { name: '项目窗口', exact: true });
  await button(page, '项目窗口').click();
  await expect(hub.getByRole('heading', { name: '继续你的故事' })).toBeVisible();
  const recentSearch = hub.getByRole('textbox', { name: '搜索最近项目' });
  await button(hub, '新建项目').first().click();
  const name = hub.getByLabel('新项目名称', { exact: true });
  const location = hub.getByLabel('新项目保存位置', { exact: true });
  await expect(hub.getByRole('group', { name: '选择项目模板' }).getByRole('button', { name: /^空白项目/ })).toHaveAttribute('aria-pressed', 'true');
  await name.fill('不会创建的验收作品');
  await location.fill('故意提交一个相对路径');
  await button(hub, '创建并打开项目').click();
  const hubError = hub.getByRole('alert');
  await expect(hubError).toContainText('请选择绝对路径的工程位置');
  await expect(hubError).toBeFocused();
  await expect(name).toHaveValue('不会创建的验收作品');
  await expect(location).toHaveValue('故意提交一个相对路径');
  await shot('项目窗口-保留填写并提示下一步');
  await button(hub, '最近项目').click();
  await recentSearch.fill('不会匹配的作品-1d82e1');
  await expect(hub.getByRole('heading', { name: '没有匹配的项目' })).toBeVisible();
  await button(hub, '清除搜索').click();
  await expect(recentSearch).toHaveValue('');
  await expect(recentSearch).toBeFocused();
  await button(hub, '模板库').click();
  await expect(button(hub, '新建模板')).toBeEnabled();
  await fitWidth(hub.locator('.project-browser-content'));
  await button(hub, '返回当前工程').click();
  await expect(hub).toHaveCount(0);
  await expect(editorTitle).toHaveText(title);

  await page.locator('.export-button').click();
  await expect(settings.getByRole('heading', { name: '游戏导出', exact: true })).toBeVisible();
  const version = settings.getByLabel('游戏版本', { exact: true });
  const originalVersion = await version.inputValue();
  await expect(settings.getByRole('list', { name: '导出环境检查' })).toContainText('游戏运行时');
  await version.fill('不是三段数字');
  await expect(settings.getByRole('alert')).toContainText('游戏版本请使用三段数字');
  await expect(button(settings, '导出')).toBeDisabled();
  await version.fill(originalVersion);
  const exportFormat = settings.getByLabel('Windows 打包格式', { exact: true });
  await expect(settings.locator('.export-output-preview')).toContainText(`-win.${await exportFormat.inputValue()}`);
  await lookup.fill('游戏图标');
  await lookup.press('Enter');
  await expect(settings.getByRole('heading', { name: '图标与外观' })).toBeFocused();
  await lookup.fill('导出环境');
  await lookup.press('Enter');
  await expect(settings.locator('.export-check-heading')).toBeFocused();
  await button(settings, '重新检查').click();
  await expect(settings.getByRole('list', { name: '导出环境检查' })).toContainText('游戏运行时');
  await fitWidth(settings.locator('.project-settings-content'));
  await shot('导出-本地环境检查');
  await button(settings, '完成').click();

  await settingsButton.click();
  await lookup.fill('试玩方式');
  await lookup.press('Enter');
  const previewMode = settings.getByLabel('试玩方式', { exact: true });
  await expect(previewMode).toBeFocused();
  await previewMode.selectOption('embedded');
  await button(settings, '开始试玩').click();
  const play = page.getByRole('region', { name: '实时试玩工作区' });
  await expect(play).toBeVisible({ timeout: 30_000 });
  try {
    const watched = play.getByRole('complementary', { name: '试玩运行状态' });
    const watchToggle = button(play, '运行状态');
    if (await watchToggle.getAttribute('aria-pressed') !== 'true') await watchToggle.click();
    await expect(watched).toBeVisible();
    await expect(watched.getByRole('note', { name: '预览起点' })).toContainText('剧情入口');
    await watchToggle.click();
    await expect(watched).toBeHidden();
    await watchToggle.click();
    await expect(watched).toBeVisible();
    await fitWidth(play.locator('.play-toolbar'));
    await expect(play).toHaveAttribute('data-preview-state', /^(running|failed)$/, { timeout: 60_000 });
    if (await play.getAttribute('data-preview-state') === 'failed') {
      await expect(button(play, '重试试玩')).toBeFocused();
      await expect(button(play, '返回编辑并查看问题')).toBeVisible();
      await shot('试玩-启动失败及恢复入口');
    } else {
      await expect(button(play, '重新运行')).toBeEnabled();
      await shot('试玩-运行状态及控制');
    }
  } finally {
    const stop = button(play, /^停止/);
    if (await stop.isEnabled()) await stop.click();
    else await button(play, '返回编辑').click();
  }
  await expect(play).toHaveCount(0);

  const assistantOpen = page.context().waitForEvent('page', { predicate: other => other !== page });
  await button(page, 'AI 助手').click();
  const assistant = await assistantOpen;
  const draft = assistant.getByLabel('发给 AI 的内容', { exact: true });
  try {
    await expect(draft).toBeEnabled({ timeout: 20_000 });
    await button(assistant, '检查当前内容').click();
    await expect(draft).toBeFocused();
    await expect(draft).toHaveValue(/请检查当前内容/);
    await expect(button(assistant, '发送')).toBeDisabled();
    await expect(assistant.locator('.ai-message')).toHaveCount(0);
    await button(assistant, 'AI 服务设置').click();
    await expect(button(assistant, '返回助手')).toBeFocused();
    const address = assistant.getByLabel('AI API 地址', { exact: true });
    await expect(address).toBeEnabled();
    const original = await address.inputValue();
    await address.fill('http://127.0.0.1:1/v1');
    await button(assistant, '重新读取配置').click();
    await expect(assistant.getByText('替换未保存的输入？', { exact: true })).toBeVisible();
    await button(assistant, '继续填写').click();
    await expect(address).toBeFocused();
    await expect(address).toHaveValue('http://127.0.0.1:1/v1');
    await button(assistant, '重新读取配置').click();
    await button(assistant, '放弃输入并重新读取').click();
    await expect(address).toHaveValue(original);
    await expect(address).toBeFocused();
    await fitWidth(assistant.locator('.ai-settings-page'));
    await shot('AI 助手-仅本机配置', assistant);
    await button(assistant, '返回助手').click();
    await expect(draft).toBeFocused();
    await expect(draft).toHaveValue(/请检查当前内容/);
    await expect(assistant.locator('.ai-message')).toHaveCount(0);
    await draft.fill('');
  } finally {
    const closed = assistant.waitForEvent('close');
    await button(assistant, '关闭 AI 助手').click();
    await closed;
  }
}
