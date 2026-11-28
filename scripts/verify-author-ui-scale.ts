import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { assetCategoryNames } from '../src/core/asset-library';
import { blueprintFromPerformance } from '../src/core/blueprint-authoring';
import { createProject, projectSchema, type PassageNode, type Project } from '../src/core/model';
import { arrangePerformanceTimeline, performanceTimeline } from '../src/core/performance-timeline';
import { addProjectGraphs } from '../src/core/project-resources';
import { createVisualObject } from '../src/core/visual-object';
import { saveProject } from '../src/desktop/project-store';
import { largeProjectFixture, largeProjectIds, largeProjectSize, largeProjectVoicePath, largeProjectVoiceWav } from '../tests/fixtures/large-project';
import { scaleFrames, scaleGaps, scalePoint, scaleSummary, withScaleProbe, type ScaleProbe, type ScaleResult, type ScaleWatch } from './lib/author-ui-scale';
import { createBlueprintPerformanceFixture } from './lib/blueprint-performance-fixture';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { createTimelineEditingSurfaceFixture } from './lib/timeline-editing-surface-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const suites = ['story', 'blueprint', 'assets', 'timeline'] as const;
type Suite = typeof suites[number];
const [only, ...options] = process.argv.slice(2);
assert.ok(!only || only === 'all' || suites.some(suite => suite === only), '用法：verify-author-ui-scale.ts [all|story|blueprint|assets|timeline] [--strict-timing]');
assert.ok(options.length <= 1 && options.every(option => option === '--strict-timing'), '未知的规模验收选项。');
const selected = !only || only === 'all' ? suites : [only as Suite];
const strictTiming = options.includes('--strict-timing');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
assert.equal(path.resolve('.').toLowerCase(), root.toLowerCase(), '请从编辑器目录启动。');
assert.ok(!process.env.VNS_INSTALLED_EXE, '规模验收只接受本轮统一构建后的开发版。');
const family = path.join(root, 'artifacts', 'author-ui-2026-11-28', 'scale');
const viewport = { width: 1600, height: 1000 };
const hash = (source: Buffer | string) => createHash('sha256').update(source).digest('hex');
const read = async (file: string) => projectSchema.parse(JSON.parse(await fs.readFile(file, 'utf8')));
const shown = (name: string, selector: string): ScaleWatch => ({ name, selector, read: 'text' });
const attr = (name: string, selector: string, attribute: string): ScaleWatch => ({ name, selector, read: 'attribute', attribute });
const pointed = async (page: Page, target: Locator) => { const point = await scalePoint(target); await page.mouse.click(point.x, point.y); };
const save = async (page: Page) => {
  await expect(page.locator('.dirty-dot')).toHaveCount(1);
  await page.getByRole('button', { name: '保存工程', exact: true }).click();
  await expect(page.locator('.dirty-dot')).toHaveCount(0);
};
const tab = (page: Page, id: string) => page.locator(`[data-workspace-tab="${id}"]`);

type RunReport = {
  suite: Suite; status: 'running' | 'passed' | 'failed'; phase: string; strictTiming: boolean;
  fixture: Record<string, unknown>; build: Record<string, string>; environment: Record<string, unknown>;
  browser: Record<string, unknown>; evidence: Record<string, unknown>; samples: Record<string, ScaleResult[]>;
  diagnostics: string[]; timingWarnings: string[]; errors: string[]; screenshots: string[];
  process?: { pid?: number; normalClose: boolean; exitCode: number | null; signal: NodeJS.Signals | null };
  cleanup?: Awaited<ReturnType<typeof cleanVerificationDirectories>>;
};
type Run = { page: Page; file: string; initial: Project; report: RunReport; screenshot: (label: string) => Promise<void>; probe: (label: string, config: ScaleProbe, action: () => Promise<void>) => Promise<ScaleResult> };

function warning(report: RunReport, key: string, name: string, floor: number, multiplier: number) {
  const inputs = report.samples[key].flatMap(sample => sample.signals[name].pairedInputToPaintOpportunity.samplesMs);
  assert.ok(inputs.length, `${key}/${name} 没有可计量的输入到画面数据。`);
  const idle = Number(report.evidence.idleFrameP95Ms ?? 0), budget = Math.max(floor, idle * multiplier);
  const summary = scaleSummary(inputs);
  report.evidence[key + 'Latency'] = { name, ...summary, advisoryBudgetMs: budget };
  if (summary.p95Ms !== null && summary.p95Ms > budget) report.timingWarnings.push(`${key}/${name} p95 ${summary.p95Ms.toFixed(1)}ms 超过本机参考线 ${budget.toFixed(1)}ms。`);
}

function countBypass(report: RunReport, key: string, names: string[]) {
  for (const name of names) {
    const windows = report.samples[key].map(sample => {
      const counter = sample.regions[name];
      assert.ok(counter?.found, `${key} 缺少用于旁路计数的区域：${name}`);
      return { ...counter, sampledFrames: sample.raw.frames.length, ratio: counter.frames / Math.max(1, sample.raw.frames.length) };
    });
    report.evidence[key + ':' + name] = windows;
    if (windows.some(window => window.frames > 4 && window.ratio > .2)) report.diagnostics.push(`${key}/${name} 在超过 20% 采样帧持续发生 DOM 改动；请结合原始计数定位。`);
  }
}

const assetCount = 1200;
const assetCategory = 'scene';
const assetFolder = 'scale';
const assetId = (number: number) => 'scale_asset_' + String(number).padStart(4, '0');
const assetName = (number: number) => '规模素材 ' + String(number).padStart(4, '0');
const stageInstance = 'scale_timeline_object_00';
const timelineName = '规模验收 · 连续动作';
const timelineTrackCount = 12;
const timelineClipCount = 48;

async function makeFixture(suite: Suite, file: string, report: RunReport): Promise<Project> {
  const directory = path.dirname(file);
  let project: Project;
  if (suite === 'story') {
    project = largeProjectFixture();
    const voice = path.join(directory, largeProjectVoicePath);
    await fs.mkdir(path.dirname(voice), { recursive: true });
    await fs.writeFile(voice, largeProjectVoiceWav());
    report.fixture = largeProjectSize(project);
  } else if (suite === 'blueprint') {
    const base = createBlueprintPerformanceFixture(500);
    project = base.project;
    report.fixture = { nodes: base.graph.nodes.length, links: base.graph.links.length, unrelatedNodes: base.other.nodes.length };
  } else if (suite === 'assets') {
    project = createProject('资源长列表规模验收');
    const directoryName = `assets/${assetFolder}`;
    await fs.mkdir(path.join(directory, directoryName), { recursive: true });
    const image = new PNG({ width: 16, height: 16 });
    image.data.fill(224);
    const bytes = PNG.sync.write(image);
    project.assets = Array.from({ length: assetCount }, (_, index) => {
      const id = assetId(index + 1);
      return { id, name: assetName(index + 1), kind: 'image', category: assetCategory, path: `${directoryName}/${id}.png`, width: 16, height: 16 };
    });
    for (let index = 0; index < project.assets.length; index += 24) {
      await Promise.all(project.assets.slice(index, index + 24).map(asset => fs.writeFile(path.join(directory, asset.path), bytes)));
    }
    report.fixture = { assets: assetCount, dimensions: [16, 16], bytesPerImage: bytes.length, uniqueMediaFiles: assetCount };
  } else {
    await createTimelineEditingSurfaceFixture(file);
    project = await read(file);
    const visuals = Array.from({ length: timelineClipCount }, (_, index) => {
      const object = createVisualObject('solid');
      Object.assign(object, { instanceId: 'scale_timeline_object_' + String(index).padStart(2, '0'), name: `色块 ${index + 1}`,
        color: index ? ['#4cabc8', '#ac64b7', '#487bc0'][index % 3] : '#ffbc48', width: .075, height: .09, layer: index ? 10 + index % 11 : 100, duration: index ? 2 : 12 });
      const row = index ? .14 + ((index - 1) % 11) * .064 : .86;
      object.curves = { x: [{ at: 0, value: .12, easing: 'linear' }, { at: object.duration, value: .88, easing: 'linear' }], y: [{ at: 0, value: row, easing: 'linear' }] };
      return object;
    });
    const graph = blueprintFromPerformance(project, visuals, timelineName);
    graph.id = 'scale_dense_timeline'; graph.timelineComponent = true; graph.performanceKind = 'standalone';
    addProjectGraphs(project, graph);
    const tracks = Array.from({ length: timelineTrackCount }, (_, index) => ({ id: 'scale_track_' + index, name: `规模轨道 ${index + 1}` }));
    const model = performanceTimeline(project, graph);
    assert.equal(model.clips.length, timelineClipCount);
    arrangePerformanceTimeline(project, graph, model.clips.map((clip, index) => ({ ...clip,
      at: index ? Math.floor((index - 1) / (timelineTrackCount - 1)) * 2 : 0,
      trackId: tracks[index ? 1 + (index - 1) % (timelineTrackCount - 1) : 0].id })), tracks);
    report.fixture = { graphId: graph.id, tracks: tracks.length, clips: model.clips.length, movingInstance: stageInstance, durationSeconds: 12 };
  }
  project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  await saveProject(file, project);
  return read(file);
}

async function story(run: Run) {
  const { page, file, initial, report, probe, screenshot } = run;
  await tab(page, 'script').click();
  await page.getByRole('group', { name: '剧本编辑模式' }).getByRole('button', { name: '流程编辑', exact: true }).click();
  const directory = page.getByRole('complementary', { name: '剧情目录', exact: true });
  const flow = page.getByRole('region', { name: '剧本流程编辑', exact: true });
  const canvasSelector = '[aria-label="剧本流程编辑"] [aria-label="流程图"]';
  const previewSelector = '.story-flow-editor .story-preview-content';
  const dialogueSelector = previewSelector + ' .ui-dialogue-preview';
  const canvas = page.locator(canvasSelector);
  await expect(flow).toBeVisible();
  await expect(directory).toContainText('100 章');
  await expect(page.locator(previewSelector)).toBeVisible();
  report.phase = '百章目录远距离真实点击定位';
  const lastChapter = initial.chapters.length - 1;
  for (const index of [lastChapter, 0, lastChapter - 1, 1, lastChapter]) {
    const chapter = initial.chapters[index];
    const target = directory.getByRole('button', { name: chapter.name, exact: true });
    const point = await scalePoint(target);
    const result = await probe('chapter-navigation', {
      input: { type: 'click', selector: '.story-directory .chapter-label' },
      watch: [attr('scope', canvasSelector, 'data-flow-scope')],
    }, async () => {
      await page.mouse.click(point.x, point.y);
      await expect(canvas).toHaveAttribute('data-flow-scope', `chapter:${chapter.id}`);
    });
    assert.equal(result.signals.scope.last, `chapter:${chapter.id}`);
  }
  const id = largeProjectIds.passage(lastChapter, 1, 0);
  const passage = initial.nodes.find((node): node is PassageNode => node.kind === 'passage' && node.id === id)!;
  const line = passage.lines[0];
  await directory.locator('.tree-node').filter({ hasText: passage.name }).click();
  await expect(page.locator(previewSelector)).toHaveAttribute('data-preview-key', `${id}/${line.id}`);
  await expect(page.locator(dialogueSelector)).toContainText(line.text);
  const card = canvas.locator(`[data-id="${id}"].react-flow__node`);
  await card.getByRole('button', { name: '编辑段落台词', exact: true }).click();
  const input = card.getByRole('textbox', { name: '段落台词', exact: true });
  await expect(input).toBeFocused();
  const source = await input.inputValue(), offset = source.indexOf(line.text) + line.text.length;
  assert.ok(source.includes(line.text), '未找到固定台词的实际编辑框内容。');
  await input.evaluate((element: HTMLTextAreaElement, offset) => element.setSelectionRange(offset, offset), offset);
  report.phase = '真实中文输入至段落卡和右预览';
  let appended = '';
  for (let index = 0; index < 20; index++) {
    const text = `测${String(index + 1).padStart(2, '0')}`;
    appended += text;
    const result = await probe('story-typing', {
      input: { type: 'beforeinput', selector: '.story-passage-input' },
      watch: [{ name: 'textarea', selector: `${canvasSelector} [data-id="${id}"] .story-passage-input`, read: 'value' }, shown('preview', dialogueSelector)],
      regions: [{ name: 'directory', selector: '.story-directory' }, { name: 'globalHeader', selector: '.app-header', excludeWithin: '.project-title' }],
    }, async () => {
      await page.keyboard.insertText(text);
      await expect(input).toHaveValue(source.slice(0, offset) + appended + source.slice(offset));
      await expect(page.locator(dialogueSelector)).toContainText(line.text + appended);
    });
    assert.ok(String(result.signals.preview.last).includes(line.text + appended));
  }
  warning(report, 'chapter-navigation', 'scope', 550, 20);
  warning(report, 'story-typing', 'preview', 140, 6);
  countBypass(report, 'story-typing', ['directory', 'globalHeader']);
  await input.press('Escape');
  await save(page);
  const saved = await read(file);
  assert.deepEqual(largeProjectSize(saved), largeProjectSize(initial));
  const savedNodes = new Map(saved.nodes.map(node => [node.id, node]));
  for (const node of initial.nodes) {
    if (node.kind !== 'passage') continue;
    const after = savedNodes.get(node.id);
    assert.ok(after?.kind === 'passage');
    assert.deepEqual(after.lines, node.id !== id ? node.lines : node.lines.map(original => original.id !== line.id ? original : { ...original, text: line.text + appended }));
  }
  report.evidence.target = { chapterId: initial.chapters[lastChapter].id, passageId: id, lineId: line.id, retainedLineCount: largeProjectSize(saved).lines, savedText: line.text + appended };
  await screenshot('story-live-preview');
}

async function blueprint(run: Run) {
  const { page, initial, file, report, probe, screenshot } = run;
  await tab(page, 'blueprint').click();
  const graph = initial.blueprints[0], nodeId = 'perf_edit';
  await page.getByLabel('蓝图资源', { exact: true }).selectOption(`graph:${graph.id}`);
  const canvasSelector = '[aria-label="蓝图节点画布"]', canvas = page.locator(canvasSelector);
  const nodeSelector = `${canvasSelector} .react-flow__node[data-id="${nodeId}"]`;
  const node = page.locator(nodeSelector), title = node.locator('.graph-node-title');
  await expect(page.locator('.blueprint-status')).toContainText(`${graph.nodes.length} 个节点`);
  await expect(canvas.locator('.react-flow__node').first()).toBeAttached();
  if (await page.getByRole('button', { name: '展开蓝图属性', exact: true }).isVisible()) await page.getByRole('button', { name: '展开蓝图属性', exact: true }).click();
  await canvas.press('Escape');
  const outline = page.locator('.blueprint-node-outline').getByRole('button', { name: '性能输入', exact: true });
  await outline.click();
  await expect(node).toHaveClass(/selected/);
  await canvas.evaluate(async element => {
    let prior: string | undefined, stable = 0;
    for (let frame = 0; frame < 90; frame++) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      const current = element.querySelector('.react-flow__viewport')?.getAttribute('style');
      stable = current && current === prior ? stable + 1 : 0;
      prior = current ?? undefined;
      if (stable >= 8) return;
    }
    throw new Error('蓝图定位完成后视口仍未停稳。');
  });
  await screenshot('blueprint-before-drag');
  report.phase = '500 节点蓝图真实高频拖拽';
  const readGeometry = async () => title.evaluate(element => {
    const pane = element.closest('.react-flow')!.getBoundingClientRect();
    const rect = element.getBoundingClientRect();
    const y = rect.top + rect.height / 2;
    for (const fraction of [.5, .35, .25, .15]) {
      const x = rect.left + rect.width * fraction, hit = document.elementFromPoint(x, y);
      if (hit && element.contains(hit) && !hit.closest('button, .nodrag') && x >= pane.left + 70 && y >= pane.top + 45 && x + 140 <= pane.right && y + 85 <= pane.bottom) return { x, y };
    }
    return undefined;
  });
  const from = await readGeometry();
  assert.ok(from, '选中的节点标题没有可命中的画布拖动空间。');
  const before = await node.getAttribute('style');
  const mountedNodes = await canvas.locator('.react-flow__node').count();
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  try {
    const result = await probe('blueprint-drag', {
      input: { type: 'pointermove', selector: canvasSelector, held: true },
      watch: [attr('movedNode', nodeSelector, 'style'), attr('neighbor', `${canvasSelector} .react-flow__node[data-id="perf_target"]`, 'style')],
      regions: [{ name: 'inspector', selector: '.blueprint-properties' }, { name: 'otherNodes', selector: `${canvasSelector} .react-flow__nodes`, excludeWithin: nodeSelector }, { name: 'globalHeader', selector: '.app-header', excludeWithin: '.project-title' }],
    }, async () => {
      await page.mouse.move(from.x + 72, from.y + 44, { steps: 36 });
      await scaleFrames(page, 2);
      await page.mouse.move(from.x - 42, from.y - 22, { steps: 36 });
      await scaleFrames(page, 2);
      await page.mouse.move(from.x + 120, from.y + 64, { steps: 48 });
      await expect.poll(() => node.getAttribute('style')).not.toBe(before);
      const during = await title.boundingBox();
      assert.ok(during && during.y + during.height / 2 > from.y + 40, '松开前节点还没有真实出现在拖动后的坐标。');
    });
    assert.ok(result.inputCount >= 20 && result.signals.movedNode.updates >= 3, '没有观察到连续可信输入与多帧节点位移。');
    assert.equal(result.signals.neighbor.updates, 0, '无关节点的几何位置在拖动时发生变化。');
  } finally { await page.mouse.up(); }
  warning(report, 'blueprint-drag', 'movedNode', 140, 6);
  countBypass(report, 'blueprint-drag', ['inspector', 'otherNodes', 'globalHeader']);
  await save(page);
  const saved = await read(file);
  const savedGraph = saved.blueprints.find(item => item.id === graph.id)!;
  const positions = (nodes: typeof graph.nodes) => nodes.filter(node => node.id !== nodeId).map(node => [node.id, node.x, node.y]);
  const moved = savedGraph.nodes.find(node => node.id === nodeId)!, original = graph.nodes.find(node => node.id === nodeId)!;
  assert.ok(moved.x > original.x + 20 && moved.y > original.y + 20);
  assert.deepEqual(positions(savedGraph.nodes), positions(graph.nodes));
  assert.deepEqual(savedGraph.links, graph.links);
  assert.deepEqual(saved.blueprints[1], initial.blueprints[1]);
  report.evidence.moved = { nodeId, mountedNodes, before: [original.x, original.y], after: [moved.x, moved.y] };
  await screenshot('blueprint-after-drag');
}

async function assets(run: Run) {
  const { page, file, report, probe, screenshot } = run;
  const before = hash(await fs.readFile(file));
  await tab(page, 'assets').click();
  const browser = page.locator('.content-browser.content-workspace');
  await browser.getByRole('navigation', { name: '资源文件夹', exact: true }).getByRole('button', { name: /^项目资源/ }).click();
  await browser.getByRole('button', { name: '列表视图', exact: true }).click();
  report.phase = '从项目资源进入素材真实文件夹';
  const folderRoute = [assetCategoryNames[assetCategory], assetFolder];
  const breadcrumb = browser.locator('.content-breadcrumb');
  for (const [index, part] of folderRoute.entries()) {
    await browser.locator('.content-items.list').getByTitle(`双击打开 ${part}`, { exact: true }).dblclick();
    await expect(breadcrumb.locator(':scope > span > button')).toHaveText(folderRoute.slice(0, index + 1));
  }
  const search = browser.getByRole('textbox', { name: '搜索资源和蓝图', exact: true });
  const searchSelector = '.content-workspace [aria-label="搜索资源和蓝图"]';
  const listSelector = '.content-workspace .content-items.list';
  const list = page.locator(listSelector);
  const statusSelector = '.content-workspace .content-status [role="status"]';
  const rowSelector = `${listSelector} [data-content-key^="asset:scale_asset_"]`;
  const rows = page.locator(rowSelector);
  const row = (number: number) => page.locator(`${listSelector} [data-content-key="asset:${assetId(number)}"]`);
  const typeSearch = async (text: string) => { await search.focus(); await search.press('Control+a'); await page.keyboard.insertText(text); };
  await expect(page.locator(statusSelector)).toContainText(`${assetCount} 项资源`, { timeout: 15000 });
  await expect(row(1)).toBeVisible();
  const mountedAtStart = await rows.count();
  assert.ok(mountedAtStart > 10 && mountedAtStart <= 128, `长资源列表未限制首屏 DOM 规模：${mountedAtStart}/${assetCount}`);
  await expect(row(1).locator('img')).toHaveJSProperty('naturalWidth', 16);
  const scrollStart = await list.evaluate(element => ({ top: element.scrollTop, max: element.scrollHeight - element.clientHeight }));
  assert.ok(scrollStart.max > 1500, '列表没有可以验证的足够滚动范围。');
  const hit = await scalePoint(list);
  await page.mouse.move(hit.x, hit.y);
  report.phase = '1200 个实际媒体文件列表滚轮滚动';
  const wheel = await probe('asset-wheel', {
    input: { type: 'wheel', selector: listSelector },
    watch: [{ name: 'scroll', selector: listSelector, read: 'scrollTop' }],
    regions: [{ name: 'folderTree', selector: '.content-workspace .content-tree' }, { name: 'globalHeader', selector: '.app-header' }],
  }, async () => {
    for (let burst = 0; burst < 3; burst++) {
      for (let index = 0; index < 4; index++) await page.mouse.wheel(0, 125);
      await scaleFrames(page, 2);
    }
    await expect.poll(() => list.evaluate(element => element.scrollTop)).toBeGreaterThan(scrollStart.top + 900);
  });
  assert.ok(wheel.inputCount >= 4 && wheel.signals.scroll.updates >= 2, '没有观察到连续滚轮与多帧滚动。');
  assert.equal(await rows.count(), mountedAtStart);
  const visible = await list.evaluate(element => {
    const viewport = element.getBoundingClientRect();
    return [...element.querySelectorAll('[data-content-key]')].filter(item => {
      const rect = item.getBoundingClientRect(); return rect.bottom > viewport.top && rect.top < viewport.bottom;
    }).map(item => item.getAttribute('data-content-key'));
  });
  assert.ok(visible.length > 1 && !visible.includes(`asset:${assetId(1)}`));
  await expect(list.locator(`[data-content-key="${visible[0]}"] img`)).toHaveJSProperty('naturalWidth', 16);
  await screenshot('assets-wheel-scrolled');
  report.phase = '资源分页、全表尾项键盘导航与真实搜索';
  const next = browser.getByRole('button', { name: '下一页资源', exact: true });
  const pageSelector = '.content-workspace .content-page-controls span';
  await probe('asset-next-page', { input: { type: 'click', selector: '.content-workspace [aria-label="下一页资源"]' },
    watch: [shown('page', pageSelector), { name: 'firstRowOfPage', selector: `${listSelector} [data-content-key="asset:${assetId(mountedAtStart + 1)}"]`, read: 'present' }],
  }, async () => {
    await pointed(page, next);
    await expect(row(mountedAtStart + 1)).toBeVisible();
    await expect(row(1)).toHaveCount(0);
  });
  await probe('asset-end-key', { input: { type: 'keydown', selector: listSelector, key: 'End' },
    watch: [shown('page', pageSelector), attr('lastRow', `${listSelector} [data-content-key="asset:${assetId(assetCount)}"]`, 'aria-pressed')],
  }, async () => {
    await list.press('End');
    await expect(row(assetCount)).toHaveAttribute('aria-pressed', 'true');
    await expect(row(assetCount)).toBeInViewport();
  });
  assert.ok(await rows.count() <= 128);
  for (const number of [assetCount, 1, 601, 929, 1024]) {
    await probe('asset-search', { input: { type: 'beforeinput', selector: searchSelector }, watch: [shown('results', statusSelector), shown('firstRow', rowSelector + ' strong')] }, async () => {
      await typeSearch(assetName(number));
      await expect(rows).toHaveCount(1);
      await expect(row(number)).toBeVisible();
      await expect(row(number).locator('strong')).toHaveText(assetName(number));
    });
  }
  warning(report, 'asset-wheel', 'scroll', 130, 5);
  warning(report, 'asset-next-page', 'page', 250, 10);
  warning(report, 'asset-end-key', 'lastRow', 320, 12);
  warning(report, 'asset-search', 'firstRow', 230, 10);
  countBypass(report, 'asset-wheel', ['folderTree', 'globalHeader']);
  report.evidence.list = { folderRoute, initial: scrollStart, mountedAtStart, visibleAfterWheel: visible, lastReachable: assetId(assetCount) };
  await screenshot('assets-found-far-item');
  assert.equal(hash(await fs.readFile(file)), before, '资源浏览、分页和选中不应改写工程。');
}

async function timeline(run: Run) {
  const { page, file, report, probe, screenshot } = run;
  const before = hash(await fs.readFile(file));
  await tab(page, 'assets').click();
  const content = page.locator('.content-browser.content-workspace');
  await content.getByLabel('资源显示范围', { exact: true }).selectOption('all');
  await content.getByRole('textbox', { name: '搜索资源和蓝图', exact: true }).fill(timelineName);
  await content.locator('[data-content-key="timeline:scale_dense_timeline"]').dblclick();
  const preview = '[data-dock-panel="preview"] .performance-preview';
  const clock = `${preview} [aria-label="当前预览时间"]`, head = '[role="slider"][aria-label="时间轴播放头"]';
  const ruler = '[aria-label="时间轴画布"] .timeline-ruler';
  const stage = `${preview} [data-visual-instance="${stageInstance}"] > g[transform]`;
  const previewPhase = `${preview} [data-preview-phase]`;
  const timeHead = page.locator(head), surface = page.getByLabel('时间轴画布', { exact: true });
  await expect(surface).toBeVisible();
  await expect(surface.locator('.timeline-track[data-track-id]')).toHaveCount(timelineTrackCount);
  await expect(surface.locator('.timeline-clip')).toHaveCount(timelineClipCount);
  await timeHead.press('Home');
  await expect(timeHead).toHaveAttribute('aria-valuenow', '0');
  await expect(page.locator(stage)).toBeAttached();
  const regions = [{ name: 'library', selector: '[data-dock-panel="library"]' }, { name: 'inspector', selector: '[data-dock-panel="inspector"]' },
    { name: 'staticTracks', selector: '[aria-label="时间轴画布"]', excludeWithin: '.timeline-ruler, .timeline-scrub-line, .timeline-scrub-guide, .lifetime-head' }];
  const watches = [attr('playhead', head, 'aria-valuenow'), shown('clock', clock), attr('stagePose', stage, 'transform')];
  const rulerGeometry = await page.locator(ruler).evaluate(element => {
    const scroll = element.closest<HTMLElement>('.timeline-scroll')!;
    const rail = element.getBoundingClientRect(), clip = scroll.getBoundingClientRect();
    const top = Math.max(rail.top, clip.top), bottom = Math.min(rail.bottom, clip.bottom);
    const origin = clip.left + scroll.clientLeft + 130 - scroll.scrollLeft;
    const zoom = Number(scroll.dataset.zoom), end = Math.min(4.5, (Math.min(rail.right, clip.right, innerWidth) - origin - 45) / zoom);
    const x = origin + zoom * .75, y = (top + bottom) / 2;
    const okay = bottom > top && end >= 2.25 && document.elementFromPoint(x, y)?.closest('.timeline-ruler') === element;
    return { x, y, endX: origin + zoom * end, end, zoom, okay };
  });
  assert.ok(rulerGeometry.okay, '找不到指定时域内可命中的时间标尺。');
  const { x, y, endX, end, zoom } = rulerGeometry;
  report.phase = '48 片段时间轴真实连续拖动播放头';
  await page.keyboard.down('Shift');
  try {
    await page.mouse.move(x, y);
    await page.mouse.down();
    try {
      await expect.poll(async () => Number(await timeHead.getAttribute('aria-valuenow'))).toBeGreaterThan(.4);
      const result = await probe('timeline-scrub', { input: { type: 'pointermove', selector: ruler, held: true }, watch: watches, regions }, async () => {
        for (const fraction of [.65, .3, .75, 1]) {
          await page.mouse.move(x + (endX - x) * fraction, y, { steps: 36 });
          await scaleFrames(page, 2);
        }
        await expect.poll(async () => Math.abs(Number(await timeHead.getAttribute('aria-valuenow')) - end)).toBeLessThan(Math.max(.06, 2 / zoom));
      });
      assert.ok(result.inputCount >= 20 && result.signals.playhead.updates >= 4 && result.signals.stagePose.updates >= 4, '拖动途中未观察到足够的真实播放头和舞台变化。');
    } finally { await page.mouse.up(); }
  } finally { await page.keyboard.up('Shift'); }
  warning(report, 'timeline-scrub', 'stagePose', 155, 6);
  countBypass(report, 'timeline-scrub', ['library', 'inspector', 'staticTracks']);
  await screenshot('timeline-scrubbed');
  await timeHead.press('Home');
  await expect(timeHead).toHaveAttribute('aria-valuenow', '0');
  const play = page.getByRole('button', { name: '播放预览', exact: true });
  const pause = page.getByRole('button', { name: '暂停预览', exact: true });
  report.phase = '真实预览播放、画面与旁路更新计数';
  for (let iteration = 0; iteration < 2; iteration++) {
    await timeHead.press('Home');
    await expect(timeHead).toHaveAttribute('aria-valuenow', '0');
    const result = await probe('timeline-play', { input: { type: 'click', selector: `${preview} button[aria-label="播放预览"]` }, watch: watches, regions }, async () => {
      await pointed(page, play);
      await expect(pause).toBeVisible();
      await page.waitForFunction(selector => Number(document.querySelector(selector)?.getAttribute('aria-valuenow')) >= 2.8, head, { timeout: 15000 });
    });
    assert.equal(result.inputCount, 1);
    assert.ok(result.signals.stagePose.updates >= 8 && result.signals.playhead.updates >= 8 && result.signals.clock.updates >= 8, '播放期间没有持续观察到真实舞台、时间读数和播放头变化。');
    const cadence = result.signals.stagePose.updateGaps.p95Ms;
    const budget = Math.max(75, Number(report.evidence.idleFrameP95Ms ?? 0) * 3);
    if (cadence !== null && cadence > budget) report.timingWarnings.push(`timeline-play 第 ${iteration + 1} 次真实舞台帧间 p95 ${cadence.toFixed(1)}ms 超过本机参考线 ${budget.toFixed(1)}ms。`);
    await pointed(page, pause);
    await expect(page.locator(previewPhase)).toHaveAttribute('data-preview-phase', 'paused');
    const stopped = await timeHead.getAttribute('aria-valuenow');
    await scaleFrames(page, 8);
    await expect(timeHead).toHaveAttribute('aria-valuenow', stopped!);
    assert.ok(Number(stopped) >= 2.8 && Number(stopped) < 12, '未在真实运行中段完成暂停。');
  }
  countBypass(report, 'timeline-play', ['library', 'inspector', 'staticTracks']);
  warning(report, 'timeline-play', 'stagePose', 155, 6);
  await screenshot('timeline-paused-midplay');
  assert.equal(hash(await fs.readFile(file)), before, '播放定位不应改写工程文件。');
  await expect(page.locator('.dirty-dot')).toHaveCount(0);
}

const workloads: Record<Suite, (run: Run) => Promise<void>> = { story, blueprint, assets, timeline };

async function runSuite(suite: Suite, build: RunReport['build']) {
  const output = await fs.mkdtemp(path.join(family, `${suite}-run-`));
  console.log(`开始 ${suite} 规模验收：${output}`);
  const fixture = path.join(output, 'fixture'), profile = path.join(output, 'profile');
  const file = path.join(fixture, 'workload', 'project.vns.json'), isolatedContent = path.join(fixture, 'content');
  const report: RunReport = { suite, status: 'running', phase: '准备隔离工程', strictTiming, fixture: {}, build,
    environment: { platform: os.platform(), release: os.release(), arch: os.arch(), model: os.cpus()[0]?.model, logicalCpus: os.cpus().length, memoryBytes: os.totalmem(), node: process.version, requestedViewport: viewport },
    browser: {}, evidence: {}, samples: {}, diagnostics: [], timingWarnings: [], errors: [], screenshots: [] };
  const previousEnvironment = { VNS_CONTENT_ROOT: process.env.VNS_CONTENT_ROOT, VNS_TEST_ROOT: process.env.VNS_TEST_ROOT };
  let app: ElectronApplication | undefined, page: Page | undefined;
  const describe = (error: unknown) => error instanceof Error ? error.stack ?? error.message : String(error);
  const screenshot = async (label: string) => {
    const name = `${label}.png`;
    await page!.screenshot({ path: path.join(output, name), timeout: 20000 });
    report.screenshots.push(name);
  };
  try {
    assert.equal((await fs.realpath(output)).toLowerCase(), output.toLowerCase());
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.mkdir(isolatedContent);
    process.env.VNS_CONTENT_ROOT = isolatedContent;
    process.env.VNS_TEST_ROOT = fixture;
    const initial = await makeFixture(suite, file, report);
    report.fixture.sha256 = hash(await fs.readFile(file));
    app = await launchDesktopFixture({ root, profile, projectFile: file });
    page = await app.firstWindow({ timeout: 60000 });
    page.setDefaultTimeout(25000);
    page.on('pageerror', error => report.errors.push('页面异常：' + error.message));
    await expect(page.locator('.project-title strong')).toHaveText(initial.name, { timeout: 60000 });
    await app.evaluate(({ BrowserWindow }, size) => {
      const window = BrowserWindow.getAllWindows()[0];
      if (window.isMaximized()) window.unmaximize();
      window.setContentSize(size.width, size.height);
      window.webContents.setBackgroundThrottling(false);
      window.show(); window.focus();
    }, viewport);
    assert.equal(path.resolve(fileURLToPath(page.url())), path.join(root, 'dist/index.html'));
    await page.evaluate('globalThis.__name = value => value');
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    report.browser = await page.evaluate(() => ({ userAgent: navigator.userAgent, width: innerWidth, height: innerHeight, scale: devicePixelRatio, focus: document.hasFocus(), visibility: document.visibilityState,
      supportLongTaskObserver: PerformanceObserver.supportedEntryTypes.includes('longtask') }));
    assert.equal(report.browser.visibility, 'visible', '性能采样只能在可见的真实窗口运行。');
    const idle = scaleSummary(scaleGaps(await scaleFrames(page, 36)));
    report.evidence.idleFrames = idle;
    report.evidence.idleFrameP95Ms = idle.p95Ms;
    report.phase = '进入待测工作区';
    const target = page;
    await workloads[suite]({ page, initial, file, report, screenshot, probe: (label, config, action) => withScaleProbe(target, config, action, data => (report.samples[label] ??= []).push(data)) });
    report.evidence.finalFileSha256 = hash(await fs.readFile(file));
    if (strictTiming) assert.deepEqual(report.timingWarnings, [], '显式启用的时延警戒未通过。');
    report.status = 'passed';
  } catch (error) {
    report.errors.push(describe(error));
    if (page && !page.isClosed()) await screenshot('failure').catch(captureError => report.errors.push(`失败截图不可用：${String(captureError)}`));
  } finally {
    const child = app?.process();
    const exited = () => !child || child.exitCode !== null || child.signalCode !== null;
    let normalClose = false;
    if (app && child) {
      try {
        if (!exited()) {
          await app.evaluate(({ BrowserWindow }) => { setImmediate(() => { for (const window of BrowserWindow.getAllWindows()) window.close(); }); });
          await expect.poll(exited, { timeout: 15000 }).toBe(true);
        }
        normalClose = child.exitCode === 0 && child.signalCode === null;
        assert.ok(normalClose, '独立 Electron 未经真实关窗正常退出。');
      } catch (error) {
        report.errors.push(`关闭隔离 Electron：${describe(error)}`);
        if (!exited()) await app.close().catch(closeError => report.errors.push(`应急关闭失败：${String(closeError)}`));
      }
      report.process = { pid: child.pid, normalClose, exitCode: child.exitCode, signal: child.signalCode };
    }
    for (const [name, value] of Object.entries(previousEnvironment)) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
    try {
      assert.ok(exited(), '隔离进程仍在运行，保留当前运行的目录。');
      report.cleanup = await cleanVerificationDirectories(output, ['fixture', 'profile']);
      assert.deepEqual(report.cleanup.errors, []);
    } catch (error) { report.errors.push(`清理隔离工程和配置：${describe(error)}`); }
    if (report.errors.length || report.status !== 'passed') report.status = 'failed';
    const reportFile = path.join(output, 'report.json');
    await fs.writeFile(reportFile, JSON.stringify({ ...report, method: {
      response: '仅捕获可信 Chromium 输入，记录事件时间与捕获处理时间；在实际 DOM 信号变化后的下一次 requestAnimationFrame 记录呈现机会。高频动作记录最新已配送输入与采样变化的配对及合并数量，不是每个输入都有独立帧。不是物理屏幕扫描时间。',
      sideEffects: 'MutationObserver 只统计旁路的已提交 DOM 变化、目标、回调与采样帧，不代表 React 渲染、CSS 合成器或 GPU 内部调用数。时间轴舞台为真实 SVG 几何更新。',
      timing: '以浏览器空闲帧节奏和保守下限共同设警戒；默认仅告警，结构/数据完整性硬断言。raw 使用统一浏览器 performance 时间原点；截图不进入计时区间。',
      isolation: '合成工程、独立 Electron profile、空独立资源库；未运行真实作者工程、历史证据或参照工程。',
    } }, null, 2));
    console.log(`${suite} ${report.status}: ${reportFile}`);
    for (const warning of [...report.timingWarnings, ...report.diagnostics]) console.warn(warning);
    for (const error of report.errors) console.error(error);
  }
  return report.status === 'passed';
}

const html = await fs.readFile(path.join(root, 'dist/index.html'), 'utf8');
const bundles = [...html.matchAll(/(?:src|href)="\.\/assets\/([^"?#]+\.(?:js|css))"/g)].map(match => match[1]);
assert.ok(bundles.some(bundle => bundle.endsWith('.js')) && bundles.some(bundle => bundle.endsWith('.css')), '未找到本轮统一构建资源。');
const build = Object.fromEntries(await Promise.all(['dist/index.html', 'dist-desktop/main.cjs', 'dist-desktop/preload.cjs', ...bundles.map(bundle => 'dist/assets/' + bundle)]
  .map(async file => [file, hash(await fs.readFile(path.join(root, file)))])));
for (const directory of [path.join(root, 'artifacts'), path.dirname(family), family]) {
  await fs.mkdir(directory, { recursive: true });
  assert.equal((await fs.realpath(directory)).toLowerCase(), directory.toLowerCase(), '不接受重定向的性能证据路径。');
}
for (const suite of selected) if (!await runSuite(suite, build)) process.exitCode = 1;
