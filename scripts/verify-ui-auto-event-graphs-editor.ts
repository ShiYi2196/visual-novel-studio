import assert from 'node:assert/strict';
import { expect, type Locator } from '@playwright/test';
import { createProject, projectSchema } from '../src/core/model';
import { createUiEventGraph } from '../src/core/ui-logic';
import { insertUiObject, addUiObjectComponent } from '../src/core/ui-objects';
import { pageAndBindingFormat } from '../src/core/project-format';
import { validateProject } from '../src/core/validate';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { expectWorkbenchSaved, workbenchSaveState } from './lib/ui-design-controls';
import { openDisclosureAncestors } from './lib/ui-disclosures';
import { openUiPreviewWindow } from './lib/ui-preview-window';

let ownerId = '', clickId = '', textOwnerId = '', textId = '', dragOwnerId = '';

await runDesktopAcceptance({ artifactFolder: 'ui-auto-event-graphs-2026-12-06', label: '自动页面事件图', modules: { events: {
  fixture({ name }) {
    const project = createProject(name);
    project.width = 1280; project.height = 720;
    project.ui.customPages.push(
      { id: 'event_page', name: '交互工作台', modal: false, background: '#172435', components: [] },
      { id: 'drag_page', name: '空白工具页', modal: false, components: [] },
      { id: 'legacy_page', name: '旧版多图页', modal: false, components: [] },
    );
    const owner = insertUiObject(project, 'event_page', undefined, { name: '隐藏说明按钮', x: .1, y: .2, width: .3, height: .1 }); ownerId = owner.id;
    addUiObjectComponent(project, 'event_page', owner.id, 'image', { imageMode: 'color', style: { background: '#425e78' } });
    addUiObjectComponent(project, 'event_page', owner.id, 'text', { text: '隐藏说明', style: { textColor: '#ffffff', fontSize: 26 } });
    clickId = addUiObjectComponent(project, 'event_page', owner.id, 'button', { name: '点击交互' }).id;
    const target = insertUiObject(project, 'event_page', undefined, { name: '说明对象', x: .1, y: .4, width: .6, height: .12 }); textOwnerId = target.id;
    textId = addUiObjectComponent(project, 'event_page', target.id, 'text', { name: '说明文字', text: '点击按钮后这行消失', style: { textColor: '#dceafb', fontSize: 28 } }).id;
    dragOwnerId = insertUiObject(project, 'drag_page', undefined, { name: '待引用对象' }).id;
    createUiEventGraph(project, 'legacy_page', '旧图甲'); createUiEventGraph(project, 'legacy_page', '旧图乙');
    project.schemaVersion = pageAndBindingFormat(project);
    projectSchema.parse(project);
    assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
    return project;
  },
  async run(context) {
    let page = context.page;
    const editor = () => page.locator('.ui-logic-editor:visible');
    const canvas = () => page.getByLabel('蓝图节点画布', { exact: true });
    const nodes = () => canvas().locator('.react-flow__node');
    const details = () => page.locator('.ui-event-details:visible');
    const directory = () => page.locator('.ui-event-directory:visible');
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const row = (id: string) => directory().locator(`[data-ui-event-object-id="${id}"]`);
    const group = (id: string) => details().locator(`[data-ui-event-component="${id}"]:visible`);
    const events = async (pageId = 'event_page') => {
      await page.locator('[data-workspace-tab="ui"]').click();
      await page.getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '事件图', exact: true }).click();
      await page.getByLabel('事件图页面', { exact: true }).selectOption(pageId);
      await expect(canvas()).toBeVisible();
    };
    const member = async (owner: string, id: string) => {
      await row(owner).click();
      const target = group(id); await openDisclosureAncestors(target);
      if (await target.getAttribute('open') === null) await target.locator(':scope > summary').click();
      return target;
    };
    const point = async (target: Locator) => { const bounds = await target.boundingBox(); assert.ok(bounds); return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }; };
    const initial = await context.read();
    let graphId = '';

    await context.check('打开及往返空图不产生未保存状态，首次浏览没有创建按钮', async () => {
      await context.design('event_page'); await events();
      await expect(button('创建页面事件图')).toHaveCount(0); await expect(button('新建事件图')).toHaveCount(0);
      await expect(nodes()).toHaveCount(1); graphId = (await editor().getAttribute('data-ui-event-graph-id'))!;
      await expectWorkbenchSaved(page);
      await member(ownerId, clickId);
      await expect(group(clickId).getByRole('button', { name: '点击时', exact: true })).toHaveText('＋ 添加');
      await expect(group(clickId).getByText('更多事件', { exact: true })).toBeVisible();
      await context.capture('01-ready-without-creation');
      await context.design('drag_page'); await events('drag_page');
      assert.notEqual(await editor().getAttribute('data-ui-event-graph-id'), graphId);
      await events(); await expect(editor()).toHaveAttribute('data-ui-event-graph-id', graphId);
      await expectWorkbenchSaved(page); assert.deepEqual(await context.read(), initial);
    });

    await context.check('首次点击事件和图共同提交，一次撤销恢复干净空图，重复定位不增加事件', async () => {
      await (await member(ownerId, clickId)).getByRole('button', { name: '点击时', exact: true }).click();
      await expect(nodes()).toHaveCount(2); await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'true');
      await button('撤销').click(); await expect(nodes()).toHaveCount(1); await expectWorkbenchSaved(page);
      await expect(editor()).toHaveAttribute('data-ui-event-graph-id', graphId);
      await button('重做').click(); await expect(nodes()).toHaveCount(2);
      const saved = await context.save(), graph = saved.blueprints.find(graph => graph.id === graphId)!;
      assert.equal(graph.nodes.filter(node => node.type === 'eventClick').length, 1);
      const sourceId = graph.nodes.find(node => node.type === 'eventClick')!.id;
      for (let repeat = 0; repeat < 2; repeat++) {
        const entry = (await member(ownerId, clickId)).getByRole('button', { name: '点击时', exact: true });
        await expect(entry).toHaveText('定位 →'); await entry.click();
        await expect(canvas().locator(`[data-id="${sourceId}"]`)).toHaveClass(/selected/);
      }
      await expect(nodes()).toHaveCount(2); await expectWorkbenchSaved(page);
      await context.capture('02-first-event-focused');
    });

    await context.check('真实连接点击与设置属性，独立预览只在点击后隐藏文字', async () => {
      await (await member(textOwnerId, textId)).getByRole('button', { name: '设置属性', exact: true }).click();
      const setter = nodes().filter({ has: page.locator('.graph-node-title strong', { hasText: '设置组件属性' }) });
      await expect(setter).toBeVisible();
      await setter.getByLabel('设置组件属性 · 显示', { exact: true }).selectOption('false');
      let saved = await context.save(), graph = saved.blueprints.find(graph => graph.id === graphId)!;
      const click = graph.nodes.find(node => node.type === 'eventClick')!, destination = graph.nodes.find(node => node.type === 'setUiProperty')!;
      assert.equal(destination.properties.componentId, textId);
      if (!graph.links.some(link => link.fromNodeId === click.id && link.toNodeId === destination.id)) {
        await button('自动排列蓝图').click(); await expect(button('自动排列蓝图')).toBeEnabled();
        const start = await point(canvas().locator(`[data-id="${click.id}"] .react-flow__handle[data-handleid="exec"]`));
        const end = await point(canvas().locator(`[data-id="${destination.id}"] .react-flow__handle[data-handleid="exec_in"]`));
        await page.mouse.move(start.x, start.y); await page.mouse.down(); await page.mouse.move(end.x, end.y, { steps: 20 }); await page.mouse.up();
      }
      await expect(canvas().locator('.react-flow__edge')).toHaveCount(1);
      saved = await context.save(); graph = saved.blueprints.find(graph => graph.id === graphId)!;
      assert.equal(graph.links.length, 1);
      await button('自动排列蓝图').click(); await expect(button('自动排列蓝图')).toBeEnabled();
      await context.save(); await context.capture('03-connected-behavior');
      const preview = await openUiPreviewWindow(context.app, page), errors: string[] = [];
      preview.on('pageerror', error => errors.push(error.message));
      const frame = preview.locator('.ui-logic-preview-frame');
      await expect(frame.getByText('点击按钮后这行消失', { exact: true })).toBeVisible();
      await frame.getByRole('button', { name: '隐藏说明', exact: true }).click();
      await expect(frame.getByText('点击按钮后这行消失', { exact: true })).toHaveCount(0);
      await context.capture('04-preview-click-result', preview);
      await preview.getByRole('button', { name: '关闭预览', exact: true }).click(); assert.deepEqual(errors, []);
    });

    await context.check('空页直接拖入对象自动存图，撤销重做保持对象引用和图身份', async () => {
      await events('drag_page'); await expect(nodes()).toHaveCount(1);
      const pendingId = await editor().getAttribute('data-ui-event-graph-id');
      const source = row(dragOwnerId); await expect(source).toHaveAttribute('draggable', 'true');
      await source.evaluate(element => element.addEventListener('dragstart', event => { element.setAttribute('data-trusted-drag', String(event.isTrusted)); }, { once: true }));
      await source.dragTo(canvas(), { targetPosition: { x: 250, y: 330 } });
      await expect(source).toHaveAttribute('data-trusted-drag', 'true'); await expect(nodes()).toHaveCount(2);
      await button('撤销').click(); await expect(nodes()).toHaveCount(1); await expectWorkbenchSaved(page);
      await button('重做').click(); await expect(nodes()).toHaveCount(2);
      const saved = await context.save(), graph = saved.blueprints.find(item => item.id === pendingId)!;
      assert.equal(graph.nodes.find(node => node.type === 'getUiObject')?.properties.objectId, dragOwnerId);
      await context.capture('05-drag-creates-graph');
    });

    await context.check('已有两张事件图保留选择与原内容，不自动合并', async () => {
      await events('legacy_page'); const picker = page.getByLabel('当前页面事件图', { exact: true });
      await expect(picker.locator('option')).toHaveCount(2);
      for (const graph of initial.blueprints) { await picker.selectOption(graph.id); await expect(nodes()).toHaveCount(graph.nodes.length); }
      await expectWorkbenchSaved(page); const saved = await context.read();
      assert.deepEqual(saved.blueprints.filter(graph => graph.uiPageId === 'legacy_page'), initial.blueprints);
      await context.capture('06-legacy-graphs');
    });

    await context.check('更多事件可展开并定位，深浅主题199px组件参数完整可用', async () => {
      await events(); const control = await member(ownerId, clickId);
      const more = control.locator('details').filter({ has: page.locator(':scope > summary', { hasText: '更多事件' }) });
      await more.locator(':scope > summary').click();
      const extra = more.getByRole('button').first(), label = await extra.getAttribute('aria-label'); assert.ok(label);
      await extra.click(); await expect(nodes()).toHaveCount(4); await context.save();
      await context.setWindowWidth(1024);
      const separator = page.getByRole('separator', { name: '调整事件图属性栏宽度', exact: true }); await separator.press('Home');
      await expect(separator).toHaveAttribute('aria-valuenow', '199');
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.setTheme(theme); const compact = await member(ownerId, clickId);
        await expect(compact.getByRole('button', { name: label, exact: true })).toHaveText('定位 →');
        await context.assertNoHorizontalOverflow('事件详情 · ' + theme, details(), 199);
        await context.assertNoHorizontalOverflow('事件详情内容 · ' + theme, details().locator('.ui-event-detail-scroll'));
        await context.capture('07-' + theme + '-199');
      }
      await context.restoreWidth();
    });

    await context.check('保存重开保留两张自动图及旧多图，浏览重开不重复生成', async () => {
      const saved = await context.save(); await context.reopen(); page = context.page;
      await events(); await expect(editor()).toHaveAttribute('data-ui-event-graph-id', graphId); await expect(nodes()).toHaveCount(4);
      await expectWorkbenchSaved(page); assert.deepEqual(await context.read(), saved);
      assert.equal(saved.blueprints.length, 4);
      assert.deepEqual(validateProject(saved).filter(issue => issue.severity === 'error'), []);
      context.evidence.graphs = saved.blueprints.map(graph => ({ id: graph.id, pageId: graph.uiPageId, nodes: graph.nodes.length, links: graph.links.length }));
    });
  },
} } });
