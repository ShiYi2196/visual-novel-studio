import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium, expect, type Locator, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { editorLayoutEvent, editorLayoutKeys } from '../src/core/editor-layout';

async function grab(page: Page, divider: Locator, delta: number) {
  const rect = await divider.boundingBox();
  assert.ok(rect && rect.width > 0 && rect.height > 0);
  const horizontal = await divider.getAttribute('aria-orientation') === 'horizontal';
  const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  await page.mouse.move(center.x, center.y); await page.mouse.down();
  await page.mouse.move(center.x + (horizontal ? 0 : delta), center.y + (horizontal ? delta : 0), { steps: 8 });
  await expect(divider).toBeFocused(); await expect(divider).toHaveAttribute('data-split-active', 'true');
}

test('演出和可折叠界面分栏只保存确认尺寸，取消不改变内容或折叠状态', async context => {
  const bundle = await build({
    stdin: { loader: 'tsx', resolveDir: fileURLToPath(new URL('../src/renderer/', import.meta.url)), contents: `
      import React, { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { PerformanceDock } from './PerformanceDock';
      import { UiDock } from './UiDock';
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        const count = document.getElementById(key);
        if (count) count.value = Number(count.value) + 1;
        return set.call(this, key, value);
      };
      function Workspaces() {
        const [compact, setCompact] = useState(true);
        return <><PerformanceDock panels={{ library: '素材', timeline: '轨道', preview: '播放器', inspector: '属性' }} />
          <UiDock storageKey="qa-animation-layout" compactSettings={compact} onToggleSettings={() => setCompact(value => !value)} panels={{ hierarchy: '对象', settings: '绑定内容', canvas: '画布', inspector: '属性' }} /></>;
      }
      createRoot(document.getElementById('root')).render(<Workspaces />);` },
    bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', loader: { '.css': 'empty' }, logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  const browser = await chromium.launch(existsSync(chromium.executablePath()) ? { executablePath: chromium.executablePath() } : process.platform === 'win32' ? { channel: 'msedge' } : {});
  context.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 960, height: 1040 } });
  await page.route('https://panel.test/', route => route.fulfill({ contentType: 'text/html', body: `<div id="root"></div><output hidden id="${editorLayoutKeys.timeline}">0</output><output hidden id="qa-animation-layout">0</output><style>.performance-dock{display:grid;height:500px}.dock-left{grid-area:1/1/4/2}.dock-top{grid-area:1/3}.dock-bottom{grid-area:3/3}.dock-right{grid-area:1/5/4/6}.divider-left{grid-area:1/2/4/3}.divider-right{grid-area:1/4/4/5}.divider-top{grid-area:2/3}</style>` }));
  await page.goto('https://panel.test/'); await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const dock = page.locator('.timeline-studio'), right = dock.getByRole('separator', { name: '调整右侧面板宽度' });
  const top = dock.getByRole('separator', { name: '调整预览与时间轴高度' });
  const written = page.locator('output').first();
  await expect(written).toHaveText('1'); await grab(page, right, -40);
  await page.keyboard.press('Escape'); await page.mouse.up();
  await expect(right).toHaveAttribute('aria-valuenow', '24'); await expect(written).toHaveText('1');
  await grab(page, top, -60); await expect(written).toHaveText('1');
  await page.mouse.up(); await expect(written).toHaveText('2');
  await top.press('ArrowLeft'); await expect(written).toHaveText('2');
  await top.press('Home'); await expect(top).toHaveAttribute('aria-valuenow', '60');
  await top.press('ArrowUp'); await expect(top).toHaveAttribute('aria-valuenow', '58');
  await grab(page, right, -35);
  await page.evaluate(({ key, event }) => {
    const previous = JSON.parse(localStorage.getItem(key)!);
    localStorage.setItem(key, JSON.stringify({ ...previous, right: 30 }));
    window.dispatchEvent(new CustomEvent(event, { detail: key }));
  }, { key: editorLayoutKeys.timeline, event: editorLayoutEvent });
  await page.mouse.up(); await expect(right).toHaveAttribute('aria-valuenow', '30');

  const ui = page.locator('.ui-dock'), compact = ui.getByRole('button', { name: '参数绑定' });
  const split = ui.getByRole('separator', { name: '调整画布与页面设置高度' });
  await expect(compact).toHaveAttribute('aria-expanded', 'false'); await grab(page, split, -45);
  await expect(compact).toHaveAttribute('aria-expanded', 'true'); await expect(ui.getByText('绑定内容', { exact: true })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('blur'))); await page.mouse.up();
  await expect(compact).toHaveAttribute('aria-expanded', 'false'); await expect(split).toHaveAttribute('aria-valuenow', '74');
  await expect(page.locator('output').last()).toHaveText('1');
  await grab(page, split, -45); await page.mouse.up(); await expect(compact).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('output').last()).toHaveText('2');
  assert.equal(await page.evaluate(() => localStorage.length), 2);
});
