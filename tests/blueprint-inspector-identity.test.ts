import { existsSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium, expect } from '@playwright/test';
import { build } from 'esbuild';

test('通用蓝图属性栏反复沿线定位只保留当前节点，换标签或模块不遗留详情', async context => {
  const bundle = await build({
    stdin: { resolveDir: fileURLToPath(new URL('../src/renderer/', import.meta.url)), contents: `
      import { createElement } from 'react';
      import { createRoot } from 'react-dom/client';
      import { createProject } from '../core/model';
      import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph } from '../core/blueprint';
      import { BlueprintGraphEditor } from './BlueprintGraphEditor';
      const project = createProject(), graph = createBlueprintGraph('ui', '界面引用');
      graph.uiPageId = 'ui:main'; graph.uiInstanceId = 'base';
      const root = { id: 'panel', name: '面板', page: 'main', kind: 'panel', objectRoot: true, text: '', x: 0, y: 0, width: 1, height: 1 };
      project.ui.components.push(root, { ...root, id: 'caption', name: '标题', kind: 'text', objectRoot: false, objectId: root.id });
      const source = { ...blueprintNodeDefaults('getUiObject'), name: '对象来源', properties: { pageId: graph.uiPageId, objectId: 'panel' } };
      const target = { ...blueprintNodeDefaults('getUiObjectComponent'), name: '文字成员', x: 350, properties: { pageId: graph.uiPageId, memberId: 'caption', memberKind: 'text' } };
      graph.nodes.push(source, target);
      const problem = connectBlueprintPins(graph, source.id, 'object', target.id, 'object');
      if (problem) throw new Error(problem);
      project.blueprints = [graph, ...['first', 'second'].map(id => ({ ...createBlueprintGraph('function', id), id }))];
      createRoot(document.getElementById('fixture')).render(createElement(BlueprintGraphEditor, { project, commit: () => false }));
    ` }, bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', loader: { '.css': 'empty' }, logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' },
  });
  const browser = await chromium.launch(existsSync(chromium.executablePath()) ? { executablePath: chromium.executablePath() } : process.platform === 'win32' ? { channel: 'msedge' } : {});
  context.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  page.setDefaultTimeout(10_000);
  await page.route('https://inspector.test/', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<main id="fixture"></main><style>.blueprint-editor-body{display:flex}.flow-container{width:640px;height:440px}.blueprint-properties{width:300px}</style>' }));
  await page.goto('https://inspector.test/'); await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const panel = page.getByRole('complementary', { name: '蓝图属性' }), neighbors = panel.locator('.blueprint-neighbors'), settings = panel.locator('.blueprint-graph-settings');
  const tab = (name: string) => panel.locator('.blueprint-property-tabs').getByRole('button', { name, exact: true }).click();
  const sourceField = panel.getByRole('combobox', { name: '界面对象', exact: true }), memberField = panel.getByRole('combobox', { name: '实挂组件', exact: true });
  await panel.getByRole('button', { name: '对象来源', exact: true }).click();
  for (let round = 0; round < 3; round++) {
    await expect(neighbors).toHaveCount(1); await expect(neighbors.locator('summary')).toContainText('入 0 · 出 1');
    await expect(sourceField).toHaveValue('panel'); await expect(memberField).toHaveCount(0);
    await neighbors.locator('summary').click(); await neighbors.getByRole('button', { name: /^定位下游：文字成员/ }).click();
    await expect(neighbors).toHaveCount(1); await expect(neighbors.locator('summary')).toContainText('入 1 · 出 0');
    await expect(memberField).toHaveValue('caption'); await expect(sourceField).toHaveCount(0);
    await neighbors.locator('summary').click(); await neighbors.getByRole('button', { name: /^定位上游：对象来源/ }).click();
  }
  await tab('输入与输出'); await expect(neighbors).toHaveCount(0); await expect(settings).toHaveCount(1);
  await tab('蓝图变量'); await expect(neighbors).toHaveCount(0); await expect(settings).toHaveCount(0);
  await expect(panel.getByRole('region', { name: '蓝图变量', exact: true })).toHaveCount(1);
  await tab('节点参数'); await expect(neighbors).toHaveCount(1); await expect(settings).toHaveCount(0); await expect(sourceField).toHaveValue('panel');
  for (const id of ['first', 'second', 'first']) {
    await page.getByRole('combobox', { name: '选择通用蓝图' }).selectOption(id);
    await panel.locator('.blueprint-node-outline button').click(); await expect(neighbors).toHaveCount(1);
    await expect(neighbors.locator('summary')).toContainText('入 0 · 出 0'); await neighbors.locator('summary').click();
    await expect(neighbors).toContainText('尚未接线'); await expect(neighbors.locator('.blueprint-neighbor-row')).toHaveCount(0);
    await tab('输入与输出');
    await expect(settings).toHaveCount(1); await expect(settings.locator(':scope > summary')).toContainText(id);
    await expect(panel.locator('[data-ui-behavior-definition]')).toHaveCount(1);
    await expect(panel.locator('[data-ui-behavior-definition]')).toHaveAttribute('data-ui-behavior-definition', id);
    await expect(neighbors).toHaveCount(0); await expect(sourceField).toHaveCount(0); await expect(memberField).toHaveCount(0);
  }
});
