import assert from 'node:assert/strict';
import { expect, type Locator, type Page } from '@playwright/test';
import { createBlueprintGraph } from '../../src/core/blueprint';
import { addProjectGraphs } from '../../src/core/project-resources';
import { createTimelinePreset } from '../../src/core/timeline-component';
import type { Project } from '../../src/core/model';
import { openUiPreviewWindow } from './ui-preview-window';
import { readReviewChunks } from './review-chunks';
import { reviewWindowTraffic } from './review-network';
import { closeReviewChild } from './review-child-close';
import { openStoryMode } from './story-workspace';
import type { ReviewDesktopContext } from './review-desktop-context';

const timelineId = 'review_workspace_timeline';
export function addReviewWorkspaceFixture(project: Project) {
  const graph = createBlueprintGraph('function', '工作区切换 · 逻辑');
  const timeline = createTimelinePreset(project, '工作区切换 · 演出'); timeline.id = timelineId;
  addProjectGraphs(project, graph, timeline);
}

export async function checkReviewWorkspaces(context: ReviewDesktopContext) {
  const { page, app, capture, check, evidence } = context;
  const { fileFor, entry, summarize, closure } = await readReviewChunks();
  const nameOf = (file: string) => file.split('/').at(-1)!;
  const chunks = async (target: Page, required: string[] = []) => (await reviewWindowTraffic(app, target, [entry, ...required.map(fileFor)])).files.map(nameOf);
  const samples: { name: string; chunks: string[]; frames: number; fallbackFrames: number; blankFrames: number }[] = [];
  const startup = await reviewWindowTraffic(app, page, [entry, fileFor('App')], true);
  const staticImports = closure('EditorStartup', 'App');
  assert.deepEqual(staticImports.files.filter(file => !startup.rendererFiles.includes(file)), [], '静态剧本依赖没有同窗口完成请求。');
  evidence.initialNetwork = { staticImports, totalLocal: summarize(startup.files), renderer: summarize(startup.rendererFiles), workerRequests: summarize(startup.workerRequestFiles),
    executedWorkers: summarize(startup.workerExecutionFiles), workerMethod: '独立 Worker 全局位置与已就绪消息处理器验证；没有 webRequest 完成事件的 Worker 不计入请求总量。', ...startup };
  const initial = startup.files.map(nameOf); assert.ok(initial.length, '需能读取开发构建实际首屏资源条目。');
  assert.ok(initial.includes(nameOf(entry)) && initial.includes(nameOf(fileFor('App'))));
  for (const name of ['Blueprint', 'BlueprintGraphEditor', 'PerformanceTimeline', 'UiEditor', 'UiLogicEditor', 'ContentBrowser', 'ExtensionAuthor', 'AiAssistant', 'StoryFlowEditor']) assert.ok(!initial.includes(nameOf(fileFor(name))), `默认剧本不应提前加载 ${name}。`);
  const visit = async (name: string, change: () => Promise<unknown>, visible: Locator) => {
    const trace = await page.evaluateHandle(() => {
      let request = 0;
      const value = { frames: 0, fallbackFrames: 0, blankFrames: 0 };
      const sample = () => {
        const surface = document.querySelector<HTMLElement>('.workspace-editor');
        value.frames++;
        if (surface) {
          if (surface.querySelector('.workspace-load-status')) value.fallbackFrames++;
          if (![...surface.children].some(element => element.getBoundingClientRect().height > 0 && element.getBoundingClientRect().width > 0 && (element.textContent?.trim() || element.querySelector('svg,canvas,img,textarea,input')))) value.blankFrames++;
        } else value.blankFrames++;
        request = requestAnimationFrame(sample);
      };
      request = requestAnimationFrame(sample);
      return { stop: () => { cancelAnimationFrame(request); return value; } };
    });
    try {
      await change(); await expect(visible).toBeVisible({ timeout: 25_000 });
      await expect(page.locator('.workspace-load-status[role="alert"]')).toHaveCount(0);
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      const result = await trace.evaluate(handle => handle.stop());
      assert.ok(result.frames && !result.blankFrames, `${name}：${JSON.stringify(result)}`);
      samples.push({ name, chunks: await chunks(page), ...result });
    } finally { await trace.evaluate(handle => handle.stop()).catch(() => undefined); await trace.dispose(); }
  };
  const tab = (id: string) => page.locator(`[data-workspace-tab="${id}"]`);
  const button = (target: Page | Locator, name: string) => target.getByRole('button', { name, exact: true });
  const mode = () => page.getByLabel('剧本编辑模式', { exact: true });
  const uiMode = () => page.getByLabel('界面编辑模式', { exact: true });
  const selectors: Record<string, string> = { script: '.story-author-editor, .dialogue-input, .text-script-input', flowchart: '.unified-flow-workspace', blueprint: '.generic-blueprint-workspace', ui: '.ui-canvas', assets: '.workspace-editor .content-items', characters: '.character-library', variables: '.parameter-sets-workspace' };
  await check('全部工作区冷切换、子模式和时间轴加载；文本修改切走后保留', async () => {
    await openStoryMode(page, 'script');
    const line = page.getByLabel('第1行对白', { exact: true }), draft = '跨工作区仍保留的正文。'; await line.fill(draft); await line.press('Tab');
    const ids = await page.locator('[data-workspace-tab]').evaluateAll(elements => elements.map(element => element.getAttribute('data-workspace-tab')!));
    assert.deepEqual([...ids].sort(), Object.keys(selectors).sort(), '所有工作区都要有已就绪断言。');
    for (const id of ids) {
      const selector = selectors[id];
      await visit(id, () => tab(id).click(), page.locator(selector).filter({ visible: true }).first());
      await expect(tab(id)).toHaveAttribute('aria-pressed', 'true');
      if (id === 'script') {
        await visit('文本编辑', () => button(mode(), '文本编辑').click(), page.locator('.text-code-surface textarea:visible').first());
        await visit('剧本流程', () => button(mode(), '流程编辑').click(), page.getByLabel('剧本流程编辑', { exact: true }));
        await capture('剧本流程首次加载'); await visit('模块编辑', () => button(mode(), '模块编辑').click(), line);
      }
      if (id === 'ui') {
        await visit('界面事件图', () => button(uiMode(), '事件图').click(), page.getByLabel('事件图页面', { exact: true }));
        await visit('界面设计', () => button(uiMode(), '设计').click(), page.getByLabel('设计页面', { exact: true }));
      }
      if (id === 'blueprint' || id === 'flowchart') await capture('工作区-' + id);
    }
    await tab('assets').click();
    const content = page.locator('.workspace-editor .content-browser');
    const scope = content.getByLabel('资源显示范围', { exact: true });
    if (!await scope.isVisible()) await content.locator('.content-filter-toggle').click();
    await scope.selectOption('all');
    await visit('时间轴预设', () => content.locator(`[data-content-key="timeline:${timelineId}"]`).dblclick(), page.getByRole('group', { name: '时间轴视图', exact: true }));
    await capture('时间轴首次加载');
    await openStoryMode(page, 'script'); await expect(line).toHaveValue(draft); await expect(page.locator('.dirty-dot')).toHaveCount(1);
    await button(page, '保存工程').click(); await expect(page.locator('.dirty-dot')).toHaveCount(0);
    const final = await chunks(page);
    for (const [phase, feature] of Object.entries({ flowchart: 'Blueprint', blueprint: 'BlueprintGraphEditor', ui: 'UiEditor', assets: 'ContentBrowser', '时间轴预设': 'PerformanceTimeline', '界面事件图': 'UiLogicEditor', '剧本流程': 'StoryFlowEditor' })) {
      assert.ok(samples.find(item => item.name === phase)?.chunks.includes(nameOf(fileFor(feature))), `${phase} 应实际加载 ${feature}。`);
    }
    Object.assign(evidence, { initialChunks: initial, workspaces: samples, accumulatedChunks: final });
  });
  await check('扩展、AI、资源及界面预览独立窗口有真实内容并能关闭；无在线请求', async () => {
    const windows: { hash: string; chunks: string[]; id: number }[] = [], requests: string[] = [];
    page.context().on('request', request => { if (/^https?:/i.test(request.url())) requests.push(new URL(request.url()).origin); });
    const open = async (hash: string, change: () => Promise<unknown>) => {
      const [child] = await Promise.all([app.waitForEvent('window', { timeout: 20000 }), change()]);
      await child.waitForURL(url => url.hash === hash && url.protocol === 'file:', { timeout: 20000 });
      return child;
    };
    const inspect = async (child: Page, name: string, content: Locator, required: string[]) => {
      await expect(content).toBeVisible({ timeout: 20_000 });
      const handle = await app.browserWindow(child); const id = await handle.evaluate(native => native.id).finally(() => handle.dispose());
      const scripts = await chunks(child, required); assert.ok(scripts.length && !scripts.includes(nameOf(fileFor('App'))), '独立窗口不应加载主工作台。'); windows.push({ hash: new URL(child.url()).hash, chunks: scripts, id });
      await capture(name, child);
    };
    const ext = await open('#extensions', () => button(page, '扩展').click());
    const manager = ext.getByRole('dialog', { name: '扩展', exact: true }); await inspect(ext, '独立扩展窗口', manager, ['ExtensionWindow']);
    await button(manager, '制作扩展…').click(); const maker = ext.getByRole('dialog', { name: '制作扩展', exact: true }); await expect(maker).toBeVisible();
    await expect.poll(() => chunks(ext)).toContain(nameOf(fileFor('ExtensionAuthor')));
    await capture('扩展制作首次加载', ext); await button(maker, '返回扩展').click(); await closeReviewChild(ext, page, () => button(manager, '关闭扩展').click());
    const ai = await open('#ai-assistant', () => button(page, 'AI 助手').click());
    await inspect(ai, '独立AI窗口未发送请求', ai.getByLabel('发给 AI 的内容', { exact: true }), ['AiWindow', 'AiAssistant']); await closeReviewChild(ai, page, () => button(ai, '关闭 AI 助手').click());
    await tab('assets').click();
    const resource = await open('#content-browser', () => page.locator('.workspace-editor').getByRole('button', { name: /在独立资源窗口中打开/ }).click());
    await inspect(resource, '独立资源窗口', resource.getByLabel('独立资源窗口', { exact: true }), ['ContentWindow', 'ContentBrowser']);
    await closeReviewChild(resource, page, () => resource.keyboard.press('Control+Space'));
    await tab('ui').click(); await button(uiMode(), '设计').click(); await page.getByLabel('设计页面', { exact: true }).selectOption('main');
    const preview = await openUiPreviewWindow(app, page);
    await inspect(preview, '独立界面预览', preview.getByLabel('UI 交互预览', { exact: true }), ['UiPreviewWindow']); await closeReviewChild(preview, page, () => button(preview, '关闭预览').click());
    assert.equal(new Set(windows.map(window => window.id)).size, 4); assert.deepEqual(requests, []);
    evidence.independentWindows = windows;
  });
}
