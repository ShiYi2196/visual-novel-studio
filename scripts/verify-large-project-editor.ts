import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { projectSchema, targets, type PassageNode, type Project } from '../src/core/model';
import { saveProject } from '../src/desktop/project-store';
import { largeProjectDefaults, largeProjectFixture, largeProjectIds, largeProjectOptions, largeProjectSize, largeProjectVoicePath, largeProjectVoiceWav } from '../tests/fixtures/large-project';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { cleanVerificationDirectories, type VerificationCleanup } from './lib/verification-cleanup';
import { clickLargeProjectTarget, installLargeProjectMetrics, largeProjectBrowserSnapshot, largeProjectMetricSummary, measureLargeProjectInteraction, stopLargeProjectMetrics,
  type LargeProjectInteractionMetric, type LargeProjectMetricCondition } from './lib/large-project-metrics';

if (process.env.VNS_INSTALLED_EXE) throw new Error('本验收只运行统一构建后的开发版。');
const root = path.resolve('.');
const argument = (name: string) => {
  const index = process.argv.indexOf(name);
  if (index < 0) return undefined;
  const value = process.argv[index + 1];
  assert.ok(value && !value.startsWith('--'), `${name} 缺少参数值。`);
  return value;
};
const size = largeProjectOptions({
  chapters: Number(argument('--chapters') ?? largeProjectDefaults.chapters),
  scenesPerChapter: Number(argument('--scenes-per-chapter') ?? largeProjectDefaults.scenesPerChapter),
  passagesPerScene: Number(argument('--passages-per-scene') ?? largeProjectDefaults.passagesPerScene),
  linesPerPassage: Number(argument('--lines-per-passage') ?? largeProjectDefaults.linesPerPassage),
});
const runId = `${new Date().toISOString().replaceAll(':', '-')}-${randomUUID().slice(0, 8)}`;
const outputRoot = path.resolve(argument('--out-dir') ?? process.env.VNS_ARTIFACT_ROOT ?? 'artifacts/story-passage-cards-2026-11-27');
const relativeOutput = path.relative(root, outputRoot);
assert.ok(relativeOutput && relativeOutput !== '..' && !relativeOutput.startsWith('..' + path.sep) && !path.isAbsolute(relativeOutput), '证据目录必须在当前开发仓库内。');
const output = path.join(outputRoot, 'large-project-editor', `run-${runId}`);
const projectDirectory = path.join(output, 'fixture');
const projectFile = path.join(projectDirectory, 'project.vns.json');
const profile = path.join(output, 'profile');
const fixture = largeProjectFixture(size);
const enforceBudgets = process.argv.includes('--enforce-budgets');
const cpuProfile = process.argv.includes('--cpu-profile');
assert.ok(!(cpuProfile && enforceBudgets), '--cpu-profile 为诊断采样模式，不能与 --enforce-budgets 同时使用；正式性能预算必须单独运行。');
const limits = { cardInputP95Ms: 100, chapterNavigationP95Ms: 500, passageNavigationP95Ms: 500, modeSwitchP95Ms: 1500, saveP95Ms: 10_000, coldOpenUpperBoundMs: 15_000 };
const targetChapter = size.chapters - 1;
const targetScene = size.scenesPerChapter - 1;
const targetPassageId = largeProjectIds.passage(targetChapter, targetScene, 0);
const targetLineId = largeProjectIds.line(targetChapter, targetScene, 0, 1);
const targetKey = `${targetPassageId}/${targetLineId}`;
const initialTarget = fixture.nodes.find((node): node is PassageNode => node.id === targetPassageId && node.kind === 'passage')!;
const initialWords = initialTarget.lines[1].text;
const inputTokens = Array.from({ length: 30 }, (_, index) => `改${String(index + 1).padStart(2, '0')}`);
let expectedWords = initialWords;

type ProcessRecord = { pid?: number; exited: boolean; normal: boolean; exitCode?: number | null; signal?: NodeJS.Signals | null };
const report = {
  status: 'running' as 'running' | 'passed' | 'failed', runId, phase: '准备原创隔离夹具',
  fixture: { ...largeProjectSize(fixture), size, source: 'deterministic-synthetic', realAuthorProjectsRead: false },
  measurement: {
    interaction: '捕获实际点击或 beforeinput 起点；目标 DOM 和预览达到断言后再等待一帧。记录浏览器时钟，排除 Playwright 轮询及定位耗时。',
    coldOpen: '从请求启动独立 Electron 到观察到工程标题就绪的墙钟上界；包含自动化握手与轮询，不宣称精确首帧或已清空系统文件缓存。',
    input: '无文本稿与已有文本稿各三十次连续输入，每个样本实际插入三个中文/数字字符；两组独立统计，仅输入捕获后的响应，不包含系统输入法候选耗时。',
    cpuProfile: cpuProfile ? '诊断模式：目录导航、两组输入、首次切换各编辑模式时分别采集 CPU 调用栈。时延包含采样开销，不用于正式预算。' : '未启用 CPU 采样，性能预算不受 CPU Profiler 开销影响。',
    scope: 'Windows 开发版、合成100章级文字作品、真实右预览启用；没有据此声明任意素材量、移动设备或全部剧情路线已验证。',
  },
  checks: [] as { name: string; durationMs: number }[], metrics: [] as LargeProjectInteractionMetric[],
  summaries: {} as Record<string, ReturnType<typeof largeProjectMetricSummary>>,
  performance: { enforced: enforceBudgets, status: 'pending' as 'pending' | 'within-budgets' | 'above-budget' | 'diagnostic-only', limits, warnings: [] as string[] },
  diagnostics: { cpuProfile, profiles: [] as { metric: string; file: string; sha256: string; bytes: number; samples: number }[] },
  screenshots: [] as string[], processes: [] as ProcessRecord[], pageErrors: [] as string[], errors: [] as string[],
  evidence: {} as Record<string, unknown>, cleanup: undefined as VerificationCleanup | undefined,
};
let app: ElectronApplication | undefined;
let page!: Page;
let baseline: Project;
let failure: unknown;

const directory = () => page.getByRole('complementary', { name: '剧情目录', exact: true });
const flow = () => page.getByRole('region', { name: '剧本流程编辑', exact: true });
const canvas = () => flow().getByRole('region', { name: '流程图', exact: true });
const node = (id: string) => canvas().locator(`.react-flow__node[data-id="${id}"]`);
const card = () => node(targetPassageId);
const cardInput = () => card().getByRole('textbox', { name: '段落台词', exact: true });
const preview = () => page.locator('.story-preview-content');
const mode = (name: string) => page.getByRole('group', { name: '剧本编辑模式' }).getByRole('button', { name, exact: true });
const modeSelector = (name: string) => `[role="group"][aria-label="剧本编辑模式"] button[data-large-mode="${name}"]`;
const previewCondition = (key = targetKey, text?: string): LargeProjectMetricCondition => ({ selector: '.story-preview-content', visible: true,
  attribute: { name: 'data-preview-key', value: key }, text });
const read = async () => projectSchema.parse(JSON.parse(await fs.readFile(projectFile, 'utf8')));
const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const writeReport = () => fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));

async function check(name: string, work: () => Promise<void>) {
  report.phase = name;
  console.log(`开始：${name}`);
  await writeReport();
  const start = Date.now();
  await work();
  report.checks.push({ name, durationMs: Date.now() - start });
  await writeReport();
  console.log(`通过：${name}`);
}

async function screenshot(name: string) {
  const bytes = await app!.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
  assert.ok(bytes.length, '窗口截图为空。');
  await fs.writeFile(path.join(output, `${name}.png`), Buffer.from(bytes, 'base64'));
  report.screenshots.push(`${name}.png`);
}

async function launch() {
  const start = Date.now();
  app = await launchDesktopFixture({ root, profile, projectFile });
  report.processes.push({ pid: app.process().pid, exited: false, normal: false });
  page = await app.firstWindow({ timeout: 60000 });
  page.setDefaultTimeout(45000);
  page.on('pageerror', error => report.pageErrors.push(error.message));
  await expect(page.locator('.project-title strong')).toHaveText(fixture.name, { timeout: 60000 });
  const ready = Date.now();
  await page.evaluate('globalThis.__name = value => value');
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (window.isMaximized()) window.unmaximize();
    window.setContentSize(1600, 1000);
    window.webContents.setBackgroundThrottling(false);
    window.show();
    window.focus();
  });
  assert.equal(path.resolve(fileURLToPath(page.url())), path.join(root, 'dist/index.html'));
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  report.evidence.renderer = page.url();
  await installLargeProjectMetrics(page);
  return { requestedAt: new Date(start).toISOString(), readyAt: new Date(ready).toISOString(), upperBoundMs: ready - start };
}

async function close() {
  if (!app) return;
  const owned = app, child = owned.process(), record = report.processes.at(-1)!;
  const exited = () => child.exitCode !== null || child.signalCode !== null;
  try {
    if (!exited()) {
      await stopLargeProjectMetrics(page).catch(() => undefined);
      await owned.evaluate(({ BrowserWindow }) => { for (const window of BrowserWindow.getAllWindows()) window.close(); }).catch(() => undefined);
      await expect.poll(exited, { timeout: 15000 }).toBe(true);
    }
    record.normal = child.exitCode === 0 && child.signalCode === null;
    assert.ok(record.normal, '验收 Electron 没有正常退出。');
  } catch (error) {
    if (!exited()) await owned.close().catch(closeError => report.errors.push(`关闭独立验收进程：${String(closeError)}`));
    throw error;
  } finally {
    record.exited = exited();
    record.exitCode = child.exitCode;
    record.signal = child.signalCode;
    if (record.exited) app = undefined;
  }
}

async function visibleTarget(target: Locator) {
  await target.scrollIntoViewIfNeeded();
  await target.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

async function settleViewport() {
  await canvas().evaluate(async container => {
    let previous = '', steady = 0;
    for (let sample = 0; sample < 120 && steady < 6; sample++) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      const current = container.querySelector('.react-flow__viewport')?.getAttribute('style') ?? '';
      steady = current && current === previous ? steady + 1 : 0;
      previous = current;
    }
    if (steady < 6) throw new Error('流程视口未稳定。');
  });
}

async function measuredClick(name: string, target: Locator, trigger: string, conditions: LargeProjectMetricCondition[]) {
  await visibleTarget(target);
  const metric = await measureLargeProjectInteraction(page, name, 'click', trigger, conditions, () => clickLargeProjectTarget(page, target));
  report.metrics.push(metric);
  return metric;
}

async function changeMode(name: string, conditions: LargeProjectMetricCondition[], phase: string) {
  const target = mode(name);
  await target.evaluate((element, name) => element.setAttribute('data-large-mode', name), name);
  return measuredClick(phase, target, modeSelector(name), conditions);
}

async function selectChapter(chapter: number) {
  const name = fixture.chapters[chapter].name;
  if (await canvas().getAttribute('data-flow-scope') === `chapter:${fixture.chapters[chapter].id}`) return;
  return measuredClick('chapter-navigation', directory().getByRole('button', { name, exact: true }), '.story-directory .chapter-label', [
    { selector: '[aria-label="剧本流程编辑"] [aria-label="流程图"]', attribute: { name: 'data-flow-scope', value: `chapter:${fixture.chapters[chapter].id}` } },
    { selector: '.story-directory .chapter-row.active .chapter-label', text: name, visible: true },
    { selector: '.story-preview-content', visible: true },
  ]);
}

async function selectPassage(id: string) {
  const passage = fixture.nodes.find((node): node is PassageNode => node.id === id && node.kind === 'passage')!;
  return measuredClick('passage-navigation', directory().locator('.tree-node').filter({ hasText: passage.name }), '.story-directory .tree-node', [
    { selector: `.react-flow__node[data-id="${id}"].selected`, visible: true },
    previewCondition(`${id}/${passage.lines[0].id}`, passage.lines[0].text),
  ]);
}

async function locateTarget() {
  await selectChapter(targetChapter);
  await selectPassage(targetPassageId);
  await settleViewport();
  const { start } = await selectWords(cardInput(), expectedWords);
  await cardInput().evaluate((input: HTMLTextAreaElement, offset) => input.setSelectionRange(offset, offset), start);
  await cardInput().press('ArrowRight');
  await expect(preview()).toHaveAttribute('data-preview-key', targetKey);
  await expect(preview().locator('.ui-dialogue-preview')).toContainText(expectedWords);
  await cardInput().press('Escape');
}

async function selectWords(input: Locator, words: string) {
  const source = await input.inputValue();
  const start = source.indexOf(words);
  assert.ok(start >= 0, '编辑输入框中找不到指定台词。');
  assert.equal(source.indexOf(words, start + 1), -1, '指定台词不唯一，不能猜测编辑对象。');
  await input.focus();
  await input.evaluate((element: HTMLTextAreaElement, range) => element.setSelectionRange(range.start, range.end), { start, end: start + words.length });
  return { source, start };
}

async function profileInteraction<Result>(name: string, work: () => Promise<Result>): Promise<Result> {
  if (!cpuProfile) return work();
  const session = await page.context().newCDPSession(page);
  let started = false;
  try {
    await session.send('Profiler.enable');
    await session.send('Profiler.start');
    started = true;
    return await work();
  } finally {
    try {
      if (started) {
        const { profile: recorded } = await session.send('Profiler.stop');
        const file = `${name}.cpuprofile`;
        const data = JSON.stringify(recorded);
        await fs.writeFile(path.join(output, file), data);
        report.diagnostics.profiles.push({ metric: name, file, sha256: digest(data), bytes: Buffer.byteLength(data), samples: recorded.samples?.length ?? 0 });
      }
    } finally {
      await session.detach();
    }
  }
}

async function editCardInputSamples(name: string, tokens: string[]) {
  await card().getByRole('button', { name: '编辑段落台词', exact: true }).click();
  const input = cardInput();
  await expect(input).toBeFocused();
  const { source, start } = await selectWords(input, expectedWords);
  let inputValue = source;
  await input.evaluate((element: HTMLTextAreaElement, offset) => element.setSelectionRange(offset, offset), start + expectedWords.length);
  await profileInteraction(name, async () => {
    for (const token of tokens) {
      const insertion = start + expectedWords.length;
      expectedWords += token;
      inputValue = inputValue.slice(0, insertion) + token + inputValue.slice(insertion);
      const metric = await measureLargeProjectInteraction(page, name, 'beforeinput', '.story-passage-input', [
        { selector: '.story-passage-input', value: inputValue, visible: true }, previewCondition(targetKey, expectedWords),
      ], () => page.keyboard.insertText(token));
      report.metrics.push(metric);
      await expect(input).toBeFocused();
    }
  });
  await expect(input).toHaveValue(inputValue);
  await input.press('Escape');
}

function assertPreserved(project: Project) {
  assert.deepEqual(largeProjectSize(project), largeProjectSize(baseline));
  assert.equal(project.entryId, baseline.entryId);
  const actual = new Map(project.nodes.map(node => [node.id, node]));
  assert.deepEqual(new Set(actual.keys()), new Set(baseline.nodes.map(node => node.id)));
  assert.deepEqual(project.characters, baseline.characters);
  assert.deepEqual(project.assets, baseline.assets);
  assert.deepEqual(project.variables, baseline.variables);
  assert.deepEqual(project.chapters.map(chapter => [chapter.id, chapter.name]), baseline.chapters.map(chapter => [chapter.id, chapter.name]));
  assert.deepEqual(project.scenes.map(scene => [scene.id, scene.chapterId, scene.name]), baseline.scenes.map(scene => [scene.id, scene.chapterId, scene.name]));
  for (const original of baseline.nodes) {
    const saved = actual.get(original.id)!;
    assert.equal(saved.kind, original.kind);
    assert.equal(saved.sceneId, original.sceneId);
    assert.deepEqual(targets(saved), targets(original));
    if (original.kind !== 'passage') continue;
    assert.ok(saved.kind === 'passage');
    assert.deepEqual(saved.lines, original.lines.map(line => line.id === targetLineId ? { ...line, text: expectedWords } : line));
  }
}

async function save(phase = 'save') {
  await expect(page.locator('.dirty-dot')).toHaveCount(1);
  const target = page.getByRole('button', { name: '保存工程', exact: true });
  await target.evaluate(element => element.setAttribute('data-large-save', 'true'));
  await measuredClick(phase, target, '[data-large-save="true"]', [{ selector: '.dirty-dot', absent: true }, { selector: '.story-preview-content', visible: true }]);
  const project = await read();
  assertPreserved(project);
  return project;
}

function summarize() {
  for (const name of [...new Set(report.metrics.map(metric => metric.name))]) {
    report.summaries[name] = largeProjectMetricSummary(report.metrics.filter(metric => metric.name === name).map(metric => metric.eventToFrameMs));
  }
  if (cpuProfile) {
    report.performance.status = 'diagnostic-only';
    return;
  }
  const budget = (name: string, ceiling: number, label: string) => {
    const summary = report.summaries[name];
    if (summary?.p95Ms !== null && summary?.p95Ms !== undefined && summary.p95Ms > ceiling) report.performance.warnings.push(`${label} p95 ${summary.p95Ms.toFixed(2)}ms 超过本机警戒线 ${ceiling}ms。`);
  };
  budget('card-input', limits.cardInputP95Ms, '段落卡输入');
  budget('card-input-with-script', limits.cardInputP95Ms, '已有文本稿的段落卡输入');
  budget('chapter-navigation', limits.chapterNavigationP95Ms, '章节目录定位');
  budget('passage-navigation', limits.passageNavigationP95Ms, '段落目录定位');
  for (const name of ['mode-module', 'mode-text', 'mode-flow']) budget(name, limits.modeSwitchP95Ms, name);
  budget('save', limits.saveP95Ms, '保存');
  const cold = report.evidence.coldOpen as { upperBoundMs: number } | undefined;
  if (cold && cold.upperBoundMs > limits.coldOpenUpperBoundMs) report.performance.warnings.push(`首次打开观测上界 ${cold.upperBoundMs}ms 超过 ${limits.coldOpenUpperBoundMs}ms。`);
  report.performance.status = report.performance.warnings.length ? 'above-budget' : 'within-budgets';
}

await fs.mkdir(output, { recursive: true });
try {
  const resolvedOutput = await fs.realpath(output);
  const resolvedRelative = path.relative(await fs.realpath(root), resolvedOutput);
  assert.ok(resolvedRelative && resolvedRelative !== '..' && !resolvedRelative.startsWith('..' + path.sep) && !path.isAbsolute(resolvedRelative), '证据路径经解析后越出开发仓库。');
  const html = await fs.readFile(path.join(root, 'dist/index.html'), 'utf8');
  const rendererAssets = [...html.matchAll(/(?:src|href)="\.\/assets\/([^"?#]+\.(?:js|css))"/g)].map(match => match[1]);
  assert.ok(rendererAssets.some(file => file.endsWith('.js')) && rendererAssets.some(file => file.endsWith('.css')), '未找到统一构建后的渲染资源。');
  report.evidence.build = Object.fromEntries(await Promise.all(['dist/index.html', 'dist-desktop/main.cjs', ...rendererAssets.map(file => 'dist/assets/' + file)].map(async file => [file, digest(await fs.readFile(path.join(root, file)))])));
  report.evidence.environment = { platform: os.platform(), release: os.release(), architecture: os.arch(), logicalCpus: os.cpus().length,
    processor: os.cpus()[0]?.model, memoryBytes: os.totalmem(), node: process.version, viewport: { width: 1600, height: 1000 } };
  const audio = path.join(projectDirectory, largeProjectVoicePath);
  await fs.mkdir(path.dirname(audio), { recursive: true });
  await fs.writeFile(audio, largeProjectVoiceWav());
  await saveProject(projectFile, fixture);
  baseline = await read();
  await fs.copyFile(projectFile, path.join(output, 'initial-project.json'));
  report.evidence.fixtureBytes = (await fs.stat(projectFile)).size;
  report.evidence.initialProjectSha256 = digest(await fs.readFile(projectFile));

  await check('首次打开百章工程，进入流程编辑并保留左目录和右预览', async () => {
    report.evidence.coldOpen = await launch();
    await page.locator('.view-tabs').getByRole('button', { name: '剧本', exact: true }).click();
    await changeMode('流程编辑', [{ selector: '[aria-label="剧本流程编辑"]', visible: true }, { selector: '.story-preview-content', visible: true }], 'mode-flow-cold');
    await expect(mode('流程编辑')).toHaveAttribute('aria-pressed', 'true');
    await expect(directory()).toContainText(`${size.chapters} 章`);
    assert.equal(await directory().locator('.chapter-row').count(), size.chapters);
    await expect(directory().locator('.chapter-tree').first().getByRole('button', { name: '删除章节', exact: true })).toBeDisabled();
    await expect(directory().locator('.chapter-tree').last().getByRole('button', { name: '删除章节', exact: true })).toBeEnabled();
    await expect(directory().locator('.scene-row').first().getByRole('button', { name: '删除小章节', exact: true })).toBeDisabled();
    await expect(directory().locator('.scene-row').first().locator('small')).toHaveText(String(size.passagesPerScene + 3));
    await expect(preview()).not.toHaveAttribute('data-preview-phase', 'suspended');
    report.evidence.overview = await largeProjectBrowserSnapshot(page);
    await screenshot('01-hundred-chapter-overview');
  });

  await check('十二次跨章目录跳转及段落定位，预览身份始终跟随真实台词', async () => {
    const route = Array.from({ length: 12 }, (_, index) => index % 2 ? Math.floor(index / 2) % size.chapters : size.chapters - 1 - Math.floor(index / 2) % size.chapters);
    report.evidence.navigationRoute = route.map(chapter => fixture.chapters[chapter].id);
    await profileInteraction('directory-navigation', async () => {
      for (const chapter of route) {
        await selectChapter(chapter);
        await selectPassage(largeProjectIds.passage(chapter, size.scenesPerChapter - 1, 0));
        await settleViewport();
        await expect(preview()).not.toHaveAttribute('data-preview-phase', 'suspended');
      }
    });
    await locateTarget();
    report.evidence.afterNavigation = await largeProjectBrowserSnapshot(page);
    await screenshot('02-distant-chapter-preview');
  });

  await check('右预览开启时连续三十次编辑段落卡，不丢失台词和配音引用', async () => {
    assert.equal((await read()).scriptText, undefined, '首组输入须使用尚无文本稿的工程。');
    const unrelatedChapter = fixture.chapters[0].name;
    const collapse = directory().getByRole('button', { name: `收起目录章节：${unrelatedChapter}`, exact: true });
    await collapse.click();
    await expect(directory().getByRole('button', { name: `展开目录章节：${unrelatedChapter}`, exact: true })).toHaveAttribute('aria-expanded', 'false');
    await editCardInputSamples('card-input', inputTokens);
    await expect(directory().getByRole('button', { name: `展开目录章节：${unrelatedChapter}`, exact: true })).toHaveAttribute('aria-expanded', 'false');
    await expect(preview().getByLabel('试听配音：长篇验收配音', { exact: true })).toBeVisible();
    await save();
    report.evidence.afterInput = await largeProjectBrowserSnapshot(page);
    await screenshot('03-edited-card-live-preview');
  });

  await check('大工程撤销重做保持选中段落及预览，并恢复正式修改', async () => {
    await card().getByRole('button', { name: '编辑段落台词', exact: true }).click();
    const input = cardInput();
    const { source, start } = await selectWords(input, expectedWords);
    const replacement = '这是一句需要完整撤销的临时试改。';
    const after = source.slice(0, start) + replacement + source.slice(start + expectedWords.length);
    await page.keyboard.insertText(replacement);
    await expect(input).toHaveValue(after);
    await input.press('Control+z');
    await expect(input).toHaveValue(source);
    await input.press('Control+y');
    await expect(input).toHaveValue(after);
    await input.press('Control+z');
    await expect(input).toHaveValue(source);
    await input.press('Escape');
    await expect(preview().locator('.ui-dialogue-preview')).toContainText(expectedWords);
    const saved = await read();
    assertPreserved(saved);
  });

  await check('关闭跟随光标固定预览，重新开启后跟随另一句并返回原句', async () => {
    const metricCount = report.metrics.length;
    const follow = flow().getByRole('checkbox', { name: '跟随光标', exact: true });
    const otherLine = initialTarget.lines[2];
    const otherKey = `${targetPassageId}/${otherLine.id}`;
    await expect(follow).toBeChecked();
    await expect(preview()).toHaveAttribute('data-preview-key', targetKey);
    await expect(preview().locator('.ui-dialogue-preview')).toContainText(expectedWords);
    await card().getByRole('button', { name: '编辑段落台词', exact: true }).click();
    const input = cardInput();
    const originalSource = await input.inputValue();
    await follow.uncheck();
    await expect(follow).not.toBeChecked();
    await selectWords(input, otherLine.text);
    await input.press('ArrowLeft');
    await expect(card().getByRole('combobox', { name: '当前行发言人', exact: true })).toHaveValue(otherLine.speakerId ?? '');
    await expect(preview()).toHaveAttribute('data-preview-key', targetKey);
    await expect(preview().locator('.ui-dialogue-preview')).toContainText(expectedWords);
    const pinnedKey = await preview().getAttribute('data-preview-key');
    await follow.check();
    await expect(follow).toBeChecked();
    await expect(preview()).toHaveAttribute('data-preview-key', otherKey);
    await expect(preview().locator('.ui-dialogue-preview')).toContainText(otherLine.text);
    const followingKey = await preview().getAttribute('data-preview-key');
    await screenshot('08-cursor-preview-follow');
    await selectWords(input, expectedWords);
    await input.press('ArrowLeft');
    await expect(preview()).toHaveAttribute('data-preview-key', targetKey);
    await expect(preview().locator('.ui-dialogue-preview')).toContainText(expectedWords);
    await expect(input).toHaveValue(originalSource);
    await input.press('Escape');
    await expect(cardInput()).toHaveAttribute('data-active-line-id', targetLineId);
    assert.equal(report.metrics.length, metricCount, '预览跟随回归不能改变性能采样数量。');
    report.evidence.cursorPreviewFollow = { pinnedKey, followingKey, restoredKey: await preview().getAttribute('data-preview-key'), textUnchanged: true, performanceSamplesUnchanged: true };
  });

  await check('三轮流程、模块、文本切换保持当前台词和右预览', async () => {
    const dirtyBefore = await page.locator('.dirty-dot').count();
    const fileBefore = digest(await fs.readFile(projectFile));
    for (let cycle = 0; cycle < 3; cycle++) {
      const switchMode = (name: string, conditions: LargeProjectMetricCondition[], phase: string) => {
        const action = () => changeMode(name, conditions, phase);
        return cycle === 0 ? profileInteraction(phase, action) : action();
      };
      await switchMode('模块编辑', [{ selector: `#line-${targetLineId}.selected textarea.dialogue-input`, value: expectedWords, visible: true }, previewCondition()], 'mode-module');
      await expect(preview().locator('.ui-dialogue-preview')).toContainText(expectedWords);
      await switchMode('文本编辑', [{ selector: 'textarea[aria-label="中文文本剧本"]', visible: true }, { selector: '.story-preview-content', visible: true }], 'mode-text');
      assert.ok((await page.getByRole('textbox', { name: '中文文本剧本', exact: true }).inputValue()).includes(expectedWords));
      await switchMode('流程编辑', [{ selector: `[data-id="${targetPassageId}"].react-flow__node.selected`, visible: true }, previewCondition()], 'mode-flow');
      await settleViewport();
      await expect(cardInput()).toHaveAttribute('data-active-line-id', targetLineId);
    }
    await expect(page.locator('.dirty-dot')).toHaveCount(dirtyBefore);
    assert.equal(digest(await fs.readFile(projectFile)), fileBefore);
    report.evidence.afterModeSwitches = await largeProjectBrowserSnapshot(page);
    await screenshot('04-returned-flow-and-preview');
  });

  await check('模块及文本编辑产生真实改动，保存后各模式一致', async () => {
    await mode('模块编辑').click();
    const moduleInput = page.locator(`#line-${targetLineId} textarea.dialogue-input`);
    await selectWords(moduleInput, expectedWords);
    expectedWords += '模块编辑确认。';
    await page.keyboard.insertText(expectedWords);
    await expect(moduleInput).toHaveValue(expectedWords);
    await save();
    await mode('文本编辑').click();
    const textInput = page.getByRole('textbox', { name: '中文文本剧本', exact: true });
    const previous = expectedWords;
    await selectWords(textInput, previous);
    expectedWords += '文本编辑确认。';
    await page.keyboard.insertText(expectedWords);
    await page.getByRole('button', { name: '应用到项目', exact: true }).click();
    await save();
    await mode('流程编辑').click();
    await locateTarget();
    expect(await cardInput().inputValue()).toContain(expectedWords);
    await expect(preview().locator('.ui-dialogue-preview')).toContainText(expectedWords);
    await screenshot('05-three-mode-saved-content');
  });

  await check('已有文本稿时连续三十次编辑段落卡，保存同步正文且保留全部内容', async () => {
    const before = await read();
    assert.ok(before.scriptText?.content.includes(expectedWords), '第二组输入前必须已有应用并保存的文本稿。');
    const tokens = Array.from({ length: 30 }, (_, index) => `稿${String(index + 1).padStart(2, '0')}`);
    await editCardInputSamples('card-input-with-script', tokens);
    await expect(preview().getByLabel('试听配音：长篇验收配音', { exact: true })).toBeVisible();
    const saved = await save();
    assert.ok(saved.scriptText?.content.includes(expectedWords), '段落卡输入保存后文本稿须同步最新正文。');
    report.evidence.inputWithScript = { scriptTextPresentBeforeInput: true, samples: tokens.length, scriptTextSavedWithLatestWords: true,
      afterInput: await largeProjectBrowserSnapshot(page) };
    await screenshot('07-card-input-with-script');
  });

  await check('全文目录搜索命中远章指定台词，并跳转到它的稳定标识', async () => {
    const searchLine = baseline.nodes.find((node): node is PassageNode => node.id === largeProjectIds.passage(0, 0, 2) && node.kind === 'passage')!;
    const line = searchLine.lines[2];
    const query = line.text.split('。')[0];
    const search = directory().getByRole('textbox', { name: '搜索剧情目录', exact: true });
    await search.fill(query);
    const result = directory().locator('.story-search-result').filter({ hasText: line.text });
    await expect(result).toHaveCount(1);
    await measuredClick('search-navigation', result, '.story-search-result', [
      { selector: `.react-flow__node[data-id="${searchLine.id}"].selected`, visible: true }, previewCondition(`${searchLine.id}/${line.id}`, line.text),
    ]);
    await search.fill('');
    await locateTarget();
    report.evidence.finalBrowser = await largeProjectBrowserSnapshot(page);
  });

  await check('正常退出重开保留百章内容、流程模式、选中台词及静态预览', async () => {
    const saved = await read();
    assertPreserved(saved);
    assert.ok(saved.scriptText?.content.includes(expectedWords), '重开前保存的文本稿须包含最终正文。');
    await fs.copyFile(projectFile, path.join(output, 'saved-project.json'));
    const savedHash = digest(await fs.readFile(projectFile));
    await close();
    report.evidence.reopen = await launch();
    await expect(mode('流程编辑')).toHaveAttribute('aria-pressed', 'true');
    await expect(preview()).toHaveAttribute('data-preview-key', targetKey);
    await expect(preview().locator('.ui-dialogue-preview')).toContainText(expectedWords);
    await expect(preview()).toHaveAttribute('data-preview-phase', 'idle');
    await expect(card()).toHaveClass(/selected/);
    await expect(page.locator('.dirty-dot')).toHaveCount(0);
    assert.equal(digest(await fs.readFile(projectFile)), savedHash);
    const reopened = await read();
    assertPreserved(reopened);
    assert.ok(reopened.scriptText?.content.includes(expectedWords), '正常重开后文本稿须保持最终正文。');
    report.evidence.savedProjectSha256 = savedHash;
    report.evidence.afterReopen = await largeProjectBrowserSnapshot(page);
    await screenshot('06-reopened-large-project');
  });

  assert.deepEqual(report.pageErrors, []);
  summarize();
  if (enforceBudgets) assert.deepEqual(report.performance.warnings, [], '性能警戒线未通过；保留原始样本，不能提高门槛代替分析。');
  report.status = 'passed';
} catch (error) {
  failure = error;
  report.status = 'failed';
  report.errors.push(error instanceof Error ? error.stack ?? error.message : String(error));
  console.error(`失败：${report.phase}`, error);
  await fs.copyFile(projectFile, path.join(output, 'last-saved-project.json')).catch(copyError => report.errors.push(`保留最后工程快照：${String(copyError)}`));
  if (app) {
    report.evidence.failureBrowser = await largeProjectBrowserSnapshot(page).catch(browserError => ({ error: String(browserError) }));
    await screenshot('failure').catch(captureError => report.errors.push(`捕获失败画面：${String(captureError)}`));
  }
} finally {
  try { await close(); } catch (error) { failure ??= error; report.errors.push(`关闭验收进程：${String(error)}`); }
  try {
    assert.ok(!app && report.processes.every(process => process.exited), '验收进程尚未退出，保留它的工程和配置。');
    report.cleanup = await cleanVerificationDirectories(output, ['fixture', 'profile']);
    assert.deepEqual(report.cleanup.errors, []);
  } catch (error) { failure ??= error; report.errors.push(`清理本轮临时目录：${String(error)}`); }
  if (failure) report.status = 'failed';
  if (report.performance.status === 'pending') summarize();
  await writeReport();
  console.log(`${report.status === 'passed' ? '功能通过' : '失败'}：${path.join(output, 'report.json')}`);
  for (const warning of report.performance.warnings) console.log(`性能警戒：${warning}`);
}
if (failure) process.exitCode = 1;
