import assert from 'node:assert/strict';
import { expect, type Page } from '@playwright/test';
import { colorContrast } from '../../src/renderer/editor-theme';

export async function checkEngineComponentScriptEditor(page: Page, capture: (name: string) => Promise<void>) {
  const script = page.getByRole('region', { name: '脚本实现', exact: true });
  const source = script.getByRole('textbox', { name: '脚本源码', exact: true });
  const surface = script.locator('.text-code-surface');
  const originalSource = await source.inputValue();
  const sourceV2 = 'function on_event(icon: asset, items: list, layout: uiTransform): number {\n  let count: number = listLength(items);\n  for (let index: number = 0; index < 1; index += 1) {\n    count += index;\n  }\n  return count + transformNumber(layout, "scaleX", 1);\n}\nfunction on_click(icon: asset): void {\n  return;\n}';
  const status = script.locator('.behavior-script-status[role="status"]');
  const fields = script.getByRole('region', { name: '组件实例字段', exact: true }).locator('[data-component-definition-field]');
  const help = script.locator('.behavior-script-help');
  const changeTheme = async (name: string, id: string) => {
    await page.getByRole('button', { name: '作品设置', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '作品设置', exact: true });
    await dialog.getByRole('button', { name: '编辑器外观', exact: true }).click();
    await dialog.getByRole('group', { name: '编辑器配色', exact: true }).getByRole('button', { name: new RegExp('^' + name) }).click();
    await expect(page.locator('html')).toHaveAttribute('data-editor-theme', id);
    await dialog.getByRole('button', { name: '关闭作品设置', exact: true }).click();
  };
  await expect(help.locator(':scope > summary')).toHaveText('脚本实现 v2 · 语法、能力与运行上限');
  await help.locator(':scope > summary').click();
  await expect(help).toContainText('单次同步执行最多 4096 步');
  await expect(help).toContainText('1024 项修改或消息');
  await expect(help).toContainText('第一个函数声明组件全部公开字段');
  await expect(help).toContainText('后续事件函数只能使用其中同名、同类型的输入子集');
  await help.locator(':scope > summary').click();
  await source.fill(sourceV2);
  await script.getByRole('button', { name: '检查并应用接口', exact: true }).click();
  await expect(status).toContainText('检查通过');
  await expect(fields).toHaveCount(3);
  assert.deepEqual(await fields.evaluateAll(items => items.map(item => item.getAttribute('data-component-definition-field'))), ['icon', 'items', 'layout']);
  const sourceWithUndeclaredBlueprint = sourceV2.replace('let count: number = listLength(items);', 'let count: number = callBlueprintNumber("missing_blueprint");');
  await source.fill(sourceWithUndeclaredBlueprint);
  await script.getByRole('button', { name: '检查并应用接口', exact: true }).click();
  await expect(status).toContainText('脚本调用的蓝图函数必须先在组件能力中声明');
  await expect(status).not.toContainText('检查通过');
  await source.fill(sourceV2);
  await script.getByRole('button', { name: '检查并应用接口', exact: true }).click();
  await expect(status).toContainText('检查通过');
  await expect(surface.locator('.behavior-code-token-keyword').filter({ hasText: /^for$/ })).toBeVisible();
  for (const name of ['asset', 'list', 'uiTransform']) await expect(surface.locator('.behavior-code-token-type').filter({ hasText: new RegExp(`^${name}$`) }).first()).toBeVisible();
  const brokenLongLine = `function on_event(): void {\n  let title: string = "x";\n${' '.repeat(1600)}@;\n}`;
  for (const [name, id] of [['深色', 'codexDark'], ['浅色', 'codexLight']] as const) {
    await changeTheme(name, id);
    await expect(surface.locator('.behavior-code-token-keyword').filter({ hasText: /^for$/ })).toBeVisible();
    await expect(source).toBeInViewport({ ratio: .9 });
    const arrangement = await script.evaluate(element => {
      const code = element.querySelector('.behavior-script-source-wrap')!.getBoundingClientRect();
      const properties = element.querySelector('.behavior-script-properties')!.getBoundingClientRect();
      return { codeRight: code.right, propertiesLeft: properties.left, codeHeight: code.height, width: element.clientWidth, scroll: element.scrollWidth };
    });
    assert.ok(arrangement.codeRight <= arrangement.propertiesLeft && arrangement.codeHeight >= 280, JSON.stringify(arrangement));
    assert.equal(arrangement.width, arrangement.scroll);
    const colors = await surface.evaluate(element => {
      const paint = element.querySelector('.text-code-highlight')!;
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const context = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
      if (!context) throw new Error('无法采样脚本编辑器颜色。');
      const hex = (color: string) => {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        const pixel = context.getImageData(0, 0, 1, 1).data;
        if (pixel[3] !== 255) throw new Error(`脚本对比度需要不透明颜色：${color}`);
        return '#' + Array.from(pixel.slice(0, 3), channel => channel.toString(16).padStart(2, '0')).join('');
      };
      const style = getComputedStyle(paint);
      const tokens = Array.from(paint.querySelectorAll('[class^="behavior-code-token-"]'), token => getComputedStyle(token).color);
      return { background: hex(style.backgroundColor), foregrounds: Array.from(new Set([style.color, ...tokens]), hex) };
    });
    for (const value of colors.foregrounds) assert.ok(colorContrast(value, colors.background) >= 4.5, `${id}: 脚本前景与底色至少 4.5:1，收到 ${value} / ${colors.background}`);
    await capture(`behavior-script-v2-${id}`);
    await source.fill(brokenLongLine);
    await source.press('Control+Home');
    await expect.poll(() => source.evaluate(element => element.scrollLeft)).toBe(0);
    await expect(surface.locator('[data-text-gutter-line] button.has-issue')).toHaveText('3');
    await expect(surface.getByRole('button', { name: '转到第 3 行', exact: true })).toHaveClass(/\bhas-issue\b/);
    await expect(status).toContainText('第 3 行，第 1601 列');
    await script.getByRole('button', { name: '定位错误行', exact: true }).click();
    const location = await source.evaluate(element => {
      if (!(element instanceof HTMLTextAreaElement)) throw new Error('缺少原生脚本代码编辑面。');
      return { scrollLeft: element.scrollLeft, selected: element.value.slice(element.selectionStart, element.selectionEnd) };
    });
    assert.ok(location.scrollLeft > 0, '长行错误定位应横向滚到出错列');
    assert.equal(location.selected, '@');
    await expect(source).toBeFocused();
    await expect.poll(() => surface.locator('[data-text-row="3"]').evaluate(element => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const index = node.textContent?.indexOf('@') ?? -1;
        if (index < 0) continue;
        const range = document.createRange(); range.setStart(node, index); range.setEnd(node, index + 1);
        const character = range.getBoundingClientRect(), viewport = element.closest('.text-code-body')!.getBoundingClientRect();
        return character.width > 0 && character.left >= viewport.left && character.right <= viewport.right && character.top >= viewport.top && character.bottom <= viewport.bottom;
      }
      return false;
    }), { message: '定位错误必须让实际绘制的出错字符进入视口，不能只移动不可见的原生选区。' }).toBe(true);
    await capture(`behavior-script-v2-error-column-${id}`);
    await source.fill(sourceV2);
  }
  await source.fill(originalSource);
  await script.getByRole('button', { name: '检查并应用接口', exact: true }).click();
  await script.getByRole('button', { name: '确认更新接口', exact: true }).click();
  await expect(status).toContainText('检查通过，函数接口已同步。');
  await expect(status).not.toContainText('函数接口已同步；');
  await expect(fields).toHaveCount(0);
  await changeTheme('深色', 'codexDark');
}
