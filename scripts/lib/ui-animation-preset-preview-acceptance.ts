import assert from 'node:assert/strict';
import { expect, type Locator } from '@playwright/test';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { createProject, type BlueprintGraph, type BlueprintNode } from '../../src/core/model';
import { requireProjectFormat, uiAnimationPresetProjectFormat } from '../../src/core/project-format';
import { baseConfirmationInterface } from '../../src/core/ui-confirmation';
import { buildUiConfirmationLayout } from '../../src/core/ui-confirmation-layout';
import { createUiEventGraph, ensureUiPageEvent } from '../../src/core/ui-logic';
import { uiPageOpeningPresets } from '../../src/core/ui-page-opening';
import type { PagePresetsDesktopModule } from './page-presets-desktop-context';
import { openUiPreviewForTest } from './ui-preview-window';

const pageId = 'qa_preview_confirmation', presetId = 'qa_preview_enter', markerId = 'qa_preview_marker';
const overlayName = '灯塔航行确认', message = '要为这趟夜间航行签发通行证吗？';
const activate = '申请通行证', committed = '已签发许可证', finished = '退场动画完成次数';
const componentId = (role: string) => `${pageId}_${role}`;

export const uiAnimationPresetPreviewAcceptance: PagePresetsDesktopModule = {
  fixture({ name }) {
    const project = createProject(name);
    project.resourceSettings = { importMode: 'copy', directory: 'assets', ...project.resourceSettings, syncFolders: false };
    project.ui.pages = { main: { layout: 'custom' } };
    project.ui.animationPresets = [{ id: presetId, name: '灯塔入场', duration: 2, tracks: [
      { property: 'x', keys: [{ time: 0, value: -.12, easing: 'linear' }, { time: 2, value: 0, easing: 'linear' }] },
      { property: 'opacity', keys: [{ time: 0, value: .25, easing: 'linear' }, { time: 2, value: 1, easing: 'linear' }] },
      { property: 'scaleX', keys: [{ time: 0, value: .75, easing: 'linear' }, { time: 2, value: 1, easing: 'linear' }] },
      { property: 'scaleY', keys: [{ time: 0, value: .75, easing: 'linear' }, { time: 2, value: 1, easing: 'linear' }] },
    ] }];
    const layout = buildUiConfirmationLayout({ pageId, colors: { background: '#2c4b67', accent: '#187764' }, makeId: componentId });
    layout.components.push({ id: markerId, name: '独立标记', kind: 'text', page: 'custom', text: '灯塔通行证', x: .85, y: .18, width: .17, height: .08,
      layout: { version: 1, pivotX: .5, pivotY: .5 }, style: { background: '#1d5d61', align: 'center' } });
    project.ui.customPages.push({ id: pageId, name: overlayName, modal: true, opening: { ...uiPageOpeningPresets.dialog.value }, cancellation: { escape: true, backdrop: false }, components: layout.components });
    project.ui.pageInterfaces = { [pageId]: baseConfirmationInterface() };
    for (const [id, variable] of [['qa_committed', committed], ['qa_exited', finished]]) {
      project.variables.push({ id, name: variable, type: 'number', initial: 0, persistent: false });
    }
    const node = (graph: BlueprintGraph, type: BlueprintNode['type'], properties: BlueprintNode['properties']) => {
      const result = blueprintNodeDefaults(type, graph.nodes.length);
      Object.assign(result.properties, properties);
      graph.nodes.push(result);
      return result;
    };
    const wire = (graph: BlueprintGraph, from: BlueprintNode, output: string, to: BlueprintNode, input = 'exec_in') => {
      synchronizeBlueprintSignatures(project);
      assert.equal(connectBlueprintPins(graph, from.id, output, to.id, input), undefined);
    };
    const increment = (graph: BlueprintGraph, from: BlueprintNode, output: string, variableId: string) => {
      const read = node(graph, 'getVariable', { variableId });
      const add = node(graph, 'math', { b: 1 });
      const save = node(graph, 'setVariable', { variableId });
      wire(graph, read, 'value', add, 'a');
      wire(graph, add, 'result', save, 'value');
      wire(graph, from, output, save);
    };
    const issue = createBlueprintGraph('function', '签发许可证');
    project.blueprints.push(issue);
    increment(issue, issue.nodes[0], 'exec', 'qa_committed');
    project.ui.components.push({ id: 'qa_ask', name: activate, kind: 'button', page: 'main', text: activate, x: .1, y: .24, width: .25, height: .11, action: 'blueprint', blueprintId: issue.id,
      confirmBeforeClick: { pageId, inputs: { message } } });
    const graph = createUiEventGraph(project, pageId, overlayName);
    const entry = node(graph, 'playUiAnimationPreset', { componentId: layout.windowRootId, presetId, wait: false });
    const badge = node(graph, 'playUiAnimationPreset', { componentId: markerId, presetId, wait: false });
    wire(graph, graph.nodes[0], 'exec', entry);
    wire(graph, entry, 'exec_out', badge);
    const request = ensureUiPageEvent(project, pageId, overlayName, 'closeRequested');
    const exit = node(request.graph, 'playUiAnimationPreset', { componentId: layout.windowRootId, presetId: 'builtin_scale_out', duration: 2, wait: true });
    wire(request.graph, request.node, 'exec', exit);
    increment(request.graph, exit, 'exec_out', 'qa_exited');
    requireProjectFormat(project, uiAnimationPresetProjectFormat);
    return project;
  },
  async run(context) {
    const before = await context.read();
    await context.design('ui:main');
    const preview = await openUiPreviewForTest(context.app, context.page);
    const frame = preview.getByLabel('参数联动预演画面', { exact: true });
    const foreground = frame.locator(`[data-preview-page="${pageId}"]`);
    const window = foreground.locator(`[data-preview-component="${componentId('window_image')}"]`);
    const marker = foreground.locator(`[data-preview-component="${markerId}"]`);
    const pageName = preview.getByLabel('当前预演页面', { exact: true });
    const value = (name: string) => preview.getByLabel(`预演参数 ${name}`, { exact: true });
    const button = (scope: Locator, name: string) => scope.getByRole('button', { name, exact: true });
    const choose = (name: string) => button(frame, name).click();
    const time = preview.getByLabel('预演时间', { exact: true });
    const next = async () => {
      const previous = Number.parseFloat(await time.innerText());
      await preview.getByRole('button', { name: '推进 1 秒', exact: true }).click();
      await expect(time).toHaveText(`${(previous + 1).toFixed(2)} 秒`);
    };
    const pose = (target: Locator) => target.evaluate(element => {
      const layer = element.closest('[data-preview-page]')!.getBoundingClientRect();
      const box = element.getBoundingClientRect();
      return { x: (box.left + box.width / 2 - layer.left) / layer.width, width: box.width / layer.width, opacity: Number(getComputedStyle(element).opacity) };
    });
    const expectCount = async (exits: number, issues: number) => {
      await expect(value(finished)).toHaveValue(String(exits));
      await expect(value(committed)).toHaveValue(String(issues));
    };
    try {
      await preview.getByLabel('按时间预演', { exact: true }).check();
      await context.check('独立预览中真实按钮打开确认，同一入场预设驱动两个对象的移动缩放与淡入', async () => {
        await choose(activate);
        await expect(pageName).toHaveText(overlayName);
        await expect(foreground).toContainText(message);
        await expectCount(0, 0);
        const start = { window: await pose(window), marker: await pose(marker) };
        await next();
        const middle = { window: await pose(window), marker: await pose(marker) };
        await context.capture('01-独立预览双对象入场中间帧', frame);
        await next();
        const end = { window: await pose(window), marker: await pose(marker) };
        for (const subject of ['window', 'marker'] as const) {
          assert.ok(Math.abs(end[subject].x - start[subject].x - .12) < .012, JSON.stringify({ start, middle, end }));
          assert.ok(Math.abs(end[subject].x - middle[subject].x - .06) < .012);
          assert.ok(Math.abs(start[subject].width / end[subject].width - .75) < .02);
          assert.ok(Math.abs(middle[subject].width / end[subject].width - .875) < .02);
          assert.ok(Math.abs(start[subject].opacity - .25) < .02 && Math.abs(middle[subject].opacity - .625) < .02 && end[subject].opacity === 1);
        }
        context.evidence.previewEntry = { start, middle, end };
      });

      await context.check('关闭请求等待真实退场，屏蔽重复取消并在播完后只提交一次', async () => {
        const before = await pose(window);
        await choose('确定');
        await expect(foreground).toHaveAttribute('inert', '');
        await expectCount(0, 0);
        await next();
        const middle = await pose(window);
        assert.ok(Math.abs(middle.x - before.x) < .015 && middle.width < before.width && middle.width > before.width * .84 && middle.opacity > 0 && middle.opacity < 1, JSON.stringify({ before, middle }));
        await expect(pageName).toHaveText(overlayName);
        await expectCount(0, 0);
        await context.capture('02-退场等待且未交付确认结果', frame);
        await frame.press('Escape');
        await expectCount(0, 0);
        await next();
        await expect(foreground).toHaveCount(0);
        await expect(pageName).toHaveText('标题');
        await expectCount(1, 1);
        await context.capture('03-退场结束回到标题并提交一次', preview);
        context.evidence.previewExit = { before, middle, completion: { exits: 1, issued: 1 } };
      });

      await context.check('取消也等待退场但不会重复签发，预览不改动项目', async () => {
        await choose(activate);
        await next(); await next();
        await choose('取消');
        await next();
        await expect(foreground).toBeVisible();
        await expectCount(1, 1);
        await next();
        await expect(foreground).toHaveCount(0);
        await expectCount(2, 1);
        await expect(context.page.locator('.dirty-dot')).toHaveCount(0);
        assert.deepEqual(await context.read(), before);
        context.evidence.previewCancel = { exits: 2, issued: 1 };
      });
    } catch (error) {
      if (!preview.isClosed()) await context.capture('独立预览失败现场', preview).catch(() => undefined);
      throw error;
    } finally {
      await preview.close();
    }
  },
};
