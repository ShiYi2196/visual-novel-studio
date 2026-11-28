import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type CDPSession, type ElectronApplication, type Page } from '@playwright/test';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { createUiInspectorGeneralizationFixture } from './lib/ui-inspector-generalization-fixture';
import { uiFixturePng } from './lib/ui-fixture-image';
import { openUiPreviewWindow } from './lib/ui-preview-window';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (process.env.VNS_INSTALLED_EXE) throw new Error('This check must run against the local build.');
const baseline = process.argv.includes('--baseline');
const diagnoseCss = baseline && process.argv.includes('--diagnose-css');
const root = path.resolve('.'), base = path.join(root, 'artifacts/ui-inspector-wheel-2026-11-19');
const output = path.join(base, (baseline ? 'baseline-' : 'editor-') + randomUUID().slice(0, 8));
const projectFile = path.join(output, 'project/project.vns.json');
const fixture = createUiInspectorGeneralizationFixture().project;
fixture.id = 'inspector_wheel'; fixture.name = '属性面板滚动验收';
fixture.ui.components.find(c => c.id === 'qa_button_b')!.tooltip = '保留我的提示';
const errors: string[] = [], checks: string[] = [], runs: Record<string, unknown>[] = [];
const report: Record<string, unknown> = { status: 'running', baseline, runs, checks, errors, fixtureComponents: fixture.ui.components.length };
let app: ElectronApplication | undefined, page!: Page, cdp: CDPSession, phase = 'startup';
const write = () => fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
const shell = () => page.locator('.ui-inspector');
const viewport = () => page.locator('.ui-inspector-shell > .inspector-scroll');
const group = (id: string) => shell().locator(`.ui-inspector-view:not([hidden]) [data-ui-inspector-group="${id}"]`);
const chip = (name: string) => shell().locator(`[data-ui-installed-component="${name}"]`);
const button = (name: string) => page.getByRole('button', { name, exact: true });
async function launch() {
  app = await launchDesktopFixture({ root, projectFile, profile: path.join(output, 'profile'), confirmClose: true });
  page = await app.firstWindow(); page.setDefaultTimeout(9000); page.on('pageerror', e => errors.push(String(e)));
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]; if (win.isMaximized()) win.unmaximize();
    win.setContentSize(1340, 810); win.webContents.setBackgroundThrottling(false); win.show(); win.focus();
  });
  await expect(page.locator('.project-title strong')).toHaveText(fixture.name, { timeout: 45000 });
  await page.locator('[data-workspace-tab="ui"]').click();
  await page.evaluate('globalThis.__name = value => value');
  assert.ok(page.url().startsWith('file:') && decodeURIComponent(page.url()).includes('/dist/index.html'));
}
async function close() {
  if (!app) return;
  const process = app.process(); await app.close();
  await expect.poll(() => process.exitCode !== null || process.signalCode !== null).toBe(true); app = undefined;
}
async function select(id: string) {
  const object = fixture.ui.components.find(c => c.id === id)!;
  const picker = page.getByLabel('设计页面', { exact: true });
  if (await picker.inputValue() !== object.page) await picker.selectOption(object.page);
  const item = page.locator(`[data-hierarchy-id="${id}"]`); await item.locator('.ui-hierarchy-caption').click();
  await expect(item).toHaveAttribute('aria-selected', 'true');
}
async function expand(id: string) {
  const section = group(id);
  if (!(await section.evaluate(el => (el as HTMLDetailsElement).open))) await section.locator(':scope > summary').click();
  await expect(section).toHaveJSProperty('open', true);
}
const fraction = (n: number) => +n.toFixed(2);
const summary = (times: number[]) => { const sorted = [...times].sort((a, b) => a - b); return { count: sorted.length,
  medianMs: fraction(sorted[Math.floor((sorted.length - 1) * .5)] ?? 0), p95Ms: fraction(sorted[Math.floor((sorted.length - 1) * .95)] ?? 0), maxMs: fraction(sorted.at(-1) ?? 0), over25ms: sorted.filter(t => t > 25).length, over50ms: sorted.filter(t => t > 50).length }; };
const performanceMetrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
async function windowWheelListeners() {
  const obj = await cdp.send('Runtime.evaluate', { expression: 'window', objectGroup: 'wheel-listeners' });
  try {
    const rows = (await cdp.send('DOMDebugger.getEventListeners', { objectId: obj.result.objectId!, depth: 0 })).listeners;
    return rows.filter(row => row.type === 'wheel').map(row => ({ passive: row.passive, capture: row.useCapture }));
  } finally { await cdp.send('Runtime.releaseObjectGroup', { objectGroup: 'wheel-listeners' }); }
}
async function layerSnapshot() {
  const tree = new Promise<{ layers?: { layerId: string; backendNodeId?: number; scrollRects?: { type: string; rect: { width: number; height: number } }[] }[] }>(r => cdp.once('LayerTree.layerTreeDidChange', r));
  await cdp.send('LayerTree.enable');
  try {
    const obj = await cdp.send('Runtime.evaluate', { expression: 'document.querySelector(".ui-inspector-shell > .inspector-scroll")', objectGroup: 'wheel-scroller' });
    const node = (await cdp.send('DOM.describeNode', { objectId: obj.result.objectId })).node;
    const layers = (await Promise.race([tree, new Promise<{}>(r => setTimeout(() => r({}), 1200))])) as Awaited<typeof tree>;
    const scrollerLayers = layers.layers?.filter(l => l.backendNodeId === node.backendNodeId) ?? [];
    return { reasons: await Promise.all(scrollerLayers.map(async l => (await cdp.send('LayerTree.compositingReasons', { layerId: l.layerId })).compositingReasons)),
      existingLayers: layers.layers?.length, scrollRects: layers.layers?.flatMap(l => l.scrollRects?.map(r => ({ owner: l.backendNodeId === node.backendNodeId ? 'inspector' : 'other', type: r.type, width: r.rect.width, height: r.rect.height })) ?? []),
      color: await viewport().evaluate(el => getComputedStyle(el).backgroundColor) };
  } finally { await cdp.send('Runtime.releaseObjectGroup', { objectGroup: 'wheel-scroller' }); await cdp.send('LayerTree.disable'); }
}
const relevantTrace = ['Paint', 'PrePaint', 'RasterTask', 'UpdateLayerTree', 'Layerize', 'UpdateLayoutTree', 'Layout', 'CompositeLayers', 'DrawFrame', 'Commit', 'DroppedFrame', 'EventDispatch', 'ScrollLayer', 'GestureScrollUpdate'];
async function measure(name: string, withWheel: boolean) {
  phase = name;
  // Start over a real number field. ScrollTop is reset before the gesture, never during it.
  const start = await viewport().evaluate(el => {
    const pane = el as HTMLElement; (document.activeElement as HTMLElement)?.blur(); pane.scrollTop = 0;
    const n = [...pane.querySelectorAll<HTMLInputElement>('input[type="number"]')].find(i => i.getBoundingClientRect().height > 0);
    if (n) { const box = n.getBoundingClientRect(), outer = pane.getBoundingClientRect(); pane.scrollTop += box.y - outer.y - outer.height * .4; }
    const p = pane.getBoundingClientRect(), r = n?.getBoundingClientRect();
    const x = r ? r.x + r.width * .6 : p.x + p.width * .6, y = r ? r.y + r.height * .5 : p.y + p.height * .52;
    const hit = document.elementFromPoint(x, y)!;
    return { x, y, target: hit.tagName + ':' + (hit.getAttribute('type') ?? ''), within: pane.contains(hit), scrollTop: pane.scrollTop, max: pane.scrollHeight - pane.clientHeight, height: pane.clientHeight, width: pane.clientWidth, fields: pane.querySelectorAll('input,select,textarea').length, elements: pane.querySelectorAll('*').length, documentVisible: document.visibilityState, deviceScale: devicePixelRatio };
  });
  assert.ok(start.within && start.max > 450 && start.documentVisible === 'visible', JSON.stringify(start));
  await page.mouse.move(start.x, start.y); await page.waitForTimeout(190);
  const before = await performanceMetrics();
  const trace: Record<string, { count: number; totalMs: number }> = {}, paintNodes: Record<string, number> = {};
  const onTrace = (e: { value: Record<string, unknown>[] }) => {
    for (const event of e.value) if (typeof event.name === 'string' && relevantTrace.includes(event.name)) {
      const v = trace[event.name] ??= { count: 0, totalMs: 0 }; v.count++; v.totalMs += (typeof event.dur === 'number' ? event.dur : 0) / 1000;
      if (event.name === 'Paint') { const node = (event.args as { data?: { nodeName?: string } } | undefined)?.data?.nodeName ?? 'other'; paintNodes[node] = (paintNodes[node] ?? 0) + 1; }
    }
  };
  cdp.on('Tracing.dataCollected', onTrace);
  await cdp.send('Tracing.start', { categories: 'devtools.timeline,disabled-by-default-devtools.timeline.frame', transferMode: 'ReportEvents' });
  await viewport().evaluate(el => {
    const pane = el as HTMLElement, canvas = document.querySelector<HTMLElement>('.ui-canvas')!;
    const frameDeltas: number[] = [], scrollTimes: number[] = [], tops: number[] = [pane.scrollTop], long: number[] = [];
    let previous = 0, request = 0, wheelEvents = 0, canvasMutations = 0, panelMutations = 0;
    const frame = (now: number) => { if (previous) frameDeltas.push(now - previous); previous = now; request = requestAnimationFrame(frame); };
    const scroll = () => { scrollTimes.push(performance.now()); tops.push(pane.scrollTop); };
    // Both listeners are passive: measurement itself cannot block scrolling.
    const wheel = () => { wheelEvents++; };
    const obs = new PerformanceObserver(list => { for (const entry of list.getEntries()) long.push(entry.duration); }); obs.observe({ type: 'longtask' });
    const changes = new MutationObserver(rs => { for (const record of rs) { if (canvas.contains(record.target)) canvasMutations++; else panelMutations++; } });
    for (const obj of [pane, canvas]) changes.observe(obj, { subtree: true, attributes: true, childList: true, characterData: true });
    const canvasRect = () => { const r = canvas.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; };
    const before = canvasRect(); pane.addEventListener('scroll', scroll, { passive: true }); pane.addEventListener('wheel', wheel, { passive: true }); request = requestAnimationFrame(frame);
    (window as unknown as { stopUiWheel: () => unknown }).stopUiWheel = () => {
      obs.disconnect(); changes.disconnect(); cancelAnimationFrame(request); pane.removeEventListener('wheel', wheel); pane.removeEventListener('scroll', scroll);
      return { frameDeltas, scrollTimes, min: Math.min(...tops), max: Math.max(...tops), end: pane.scrollTop, before, after: canvasRect(), canvasMutations, panelMutations, long, wheelEvents };
    };
  });
  if (withWheel) {
    const dy = Math.min(72, Math.max(8, Math.floor((start.max - start.scrollTop) / 16)));
    for (const direction of [1, -1]) {
      for (let i = 0; i < 16; i++) { await page.mouse.wheel(0, dy * direction); await page.waitForTimeout(16); }
      await page.waitForTimeout(115);
    }
  } else await page.waitForTimeout(1100);
  const sample = await page.evaluate(() => (window as unknown as { stopUiWheel: () => { frameDeltas: number[]; scrollTimes: number[]; min: number; max: number; end: number; before: number[]; after: number[]; canvasMutations: number; panelMutations: number; long: number[]; wheelEvents: number } }).stopUiWheel());
  const after = await performanceMetrics();
  const eventDone = new Promise<void>(r => cdp.once('Tracing.tracingComplete', () => r())); await cdp.send('Tracing.end'); await eventDone; cdp.removeListener('Tracing.dataCollected', onTrace);
  for (const v of Object.values(trace)) v.totalMs = fraction(v.totalMs);
  const { frameDeltas, scrollTimes, long, ...s } = sample;
  const metrics = Object.fromEntries(['ScriptDuration', 'LayoutDuration', 'RecalcStyleDuration', 'TaskDuration', 'LayoutCount', 'RecalcStyleCount'].map(key => [key, fraction((after[key] - before[key]) * (key.endsWith('Duration') ? 1000 : 1))]));
  const result = { name, start, ...s, scrollEvents: scrollTimes.length, scrollGaps: summary(scrollTimes.slice(1).map((t, idx) => t - scrollTimes[idx])), frames: summary(frameDeltas), long: summary(long), metrics, trace, paintNodes };
  runs.push(result); await write(); console.log(name, JSON.stringify({ start, frames: result.frames, metrics, paints: trace.Paint, wheel: result.wheelEvents, range: result.max - result.min }));
  assert.deepEqual(s.before, s.after, 'Inspector wheel must not move or zoom the canvas');
  if (withWheel) { assert.ok(s.min + 120 < s.max && s.end < s.max - 100 && s.wheelEvents > 20); await expect(button('保存界面')).toBeDisabled(); }
}

async function wheelFocusedNumber() {
  const field = shell().getByLabel('宽度 %', { exact: true });
  await field.evaluate(el => { const pane = el.closest<HTMLElement>('.inspector-scroll')!; pane.scrollTop += el.getBoundingClientRect().y - pane.getBoundingClientRect().y - pane.clientHeight * .46; });
  await field.click(); await expect(field).toBeFocused();
  const xy = await field.boundingBox(); assert.ok(xy); const pointer = { x: xy.x + xy.width * .5, y: xy.y + xy.height * .5 };
  await page.mouse.move(pointer.x, pointer.y);
  assert.ok(await field.evaluate((el, p) => el === document.elementFromPoint(p.x, p.y), pointer), 'Wheel must hit the focused numeric input itself');
  const before = { top: await viewport().evaluate(el => el.scrollTop), width: await field.inputValue() };
  await page.mouse.wheel(0, 152); await page.waitForTimeout(240);
  const after = { top: await viewport().evaluate(el => el.scrollTop), width: await field.inputValue(), dirty: await button('保存界面').isEnabled(), focused: await field.evaluate(el => el === document.activeElement) };
  report.focusedInput = { before, after }; await write(); console.log('focused number', JSON.stringify({ before, after }));
  if (!baseline) { assert.equal(after.width, before.width); assert.equal(after.dirty, false); assert.equal(after.focused, true); assert.ok(after.top >= before.top + 80); }
  else if (after.dirty) { await field.press('Tab'); await button('撤销').click(); }
  return { before, after };
}
async function cssDiagnostics() {
  // This experiment changes only this fixture renderer; it does not change an author's project or product code.
  const options: Record<string, unknown> = {}; report.cssExperiments = options;
  const selector = '.ui-inspector-shell > .inspector-scroll';
  for (const stage of ['stock-handler', 'without-global-handler']) {
    if (stage === 'without-global-handler') {
      const result = await cdp.send('Runtime.evaluate', { expression: `(() => { const rows = (getEventListeners(window).wheel || []).filter(row => row.useCapture && !row.passive); for (const row of rows) window.removeEventListener('wheel',row.listener,true); return rows.length; })()`, includeCommandLineAPI: true, returnByValue: true });
      assert.equal(result.result.value, 1); assert.ok((await windowWheelListeners()).every(row => row.passive));
    }
    for (const [name, css] of Object.entries({ 'default': '', 'spin-hidden': '.ui-inspector input[type="number"]::-webkit-inner-spin-button { display:none!important }' })) {
      const sheet = css ? await page.addStyleTag({ content: css }) : undefined;
      options[stage + '/' + name] = await wheelFocusedNumber(); await sheet?.evaluate(el => el.parentNode?.removeChild(el));
    }
    for (const [name, rule] of Object.entries({ transparent: '', opaque: 'background-color:var(--editor-panel);', opaqueIsolation: 'background-color:var(--editor-panel);contain:paint;', scrollLayer: 'will-change:scroll-position;', opaquePaintLayer: 'background-color:var(--editor-panel);contain:paint;will-change:scroll-position;' })) {
      const sheet = rule ? await page.addStyleTag({ content: `${selector}{${rule}}` }) : undefined;
      await viewport().evaluate(async el => { el.scrollTop += 1; await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); });
      options[stage + '/layer-' + name] = await layerSnapshot(); await write(); await sheet?.evaluate(el => el.parentNode?.removeChild(el));
    }
  }
}
async function cancelledClose() {
  // The editor and IPC handshake stay real; replace only the OS modal so the
  // test can send an actual wheel before and after the user chooses Cancel.
  cdp = await page.context().newCDPSession(page);
  const scroll = viewport(); const box = (await scroll.boundingBox())!;
  await scroll.evaluate(el => { el.scrollTop = 90; }); await page.mouse.move(box.x + box.width * .6, box.y + box.height * .52);
  await app!.evaluate(({ BrowserWindow, dialog }) => {
    const real = dialog.showMessageBox;
    dialog.showMessageBox = (async (...args: Parameters<typeof real>) => {
      const options = args.at(-1) as Electron.MessageBoxOptions;
      if (options.title !== '保存工程') throw new Error('Unexpected close prompt: ' + options.title);
      const response = await new Promise<number>(resolve => { (globalThis as any).finishWheelClose = () => resolve(options.cancelId ?? 2); });
      dialog.showMessageBox = real; return { response, checkboxChecked: false };
    }) as typeof real;
    BrowserWindow.getAllWindows()[0].close();
  });
  await expect.poll(() => app!.evaluate(() => !!(globalThis as any).finishWheelClose)).toBe(true);
  await expect(page.locator('.app-shell')).toHaveAttribute('aria-busy', 'true');
  const during = await windowWheelListeners(); assert.ok(during.some(row => !row.passive && row.capture));
  const frozen = await scroll.evaluate(el => el.scrollTop); await page.mouse.wheel(0, 180); await page.waitForTimeout(140);
  assert.equal(await scroll.evaluate(el => el.scrollTop), frozen);
  await app!.evaluate(() => { (globalThis as any).finishWheelClose(); delete (globalThis as any).finishWheelClose; });
  await expect(page.locator('.app-shell')).toHaveAttribute('aria-busy', 'false');
  const restored = await windowWheelListeners(); assert.ok(restored.every(row => row.passive));
  await page.mouse.wheel(0, 180); await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBeGreaterThan(frozen + 80);
  await expect(button('保存界面')).toBeEnabled(); report.closeGuard = { during, restored, frozen, scrolled: await scroll.evaluate(el => el.scrollTop) };
  await cdp.detach(); checks.push('等待关闭决定时滚动冻结；选择取消后去掉全局阻塞监听、恢复滚动、保留草稿');
}
async function componentChecks() {
  phase = '文字分组与悬停提示'; await select('qa_button_a');
  await chip('title').getByRole('button', { name: '配置文字组件', exact: true }).click();
  const title = await group('content').locator(':scope > summary .ui-group-title').textContent();
  await expect(chip('tooltip')).toHaveCount(0);
  await chip('title').getByRole('button', { name: '移除文字组件', exact: true }).click();
  await expect(chip('title')).toHaveCount(0);
  const tooltipAfterRemoval = await chip('tooltip').count(); report.removal = { title, tooltipAfterRemoval };
  if (baseline) { checks.push('基线只记录按钮文字分组及卸下后的实际状态'); return; }
  assert.equal(title, '文字'); assert.equal(tooltipAfterRemoval, 0);
  await expect(group('content')).toHaveCount(0); assert.equal(await page.locator('.ui-canvas [data-component-id="qa_button_a"]').getAttribute('title'), null);
  await cancelledClose();
  await button('撤销').click(); await expect(chip('title')).toBeVisible(); await expect(chip('tooltip')).toHaveCount(0);
  await button('重做').click(); await expect(chip('title')).toHaveCount(0); await expect(chip('tooltip')).toHaveCount(0);
  await select('qa_text'); await chip('title').getByRole('button', { name: '配置文字组件' }).click(); await expect(group('content').locator(':scope > summary .ui-group-title')).toHaveText('文字');
  await select('qa_button_b'); await expect(chip('tooltip')).toBeVisible();
  await chip('title').getByRole('button', { name: '移除文字组件' }).click(); await chip('tooltip').getByRole('button', { name: '配置悬停提示组件' }).click();
  await expect(shell().getByRole('textbox', { name: '悬停提示', exact: true })).toHaveValue('保留我的提示');
  await expect(page.locator('.ui-canvas [data-component-id="qa_button_b"]')).toHaveAttribute('title', '保留我的提示');
  await button('保存界面').click(); await expect(page.locator('.ui-save-status')).toHaveText('已保存');
  await close(); await launch();
  await select('qa_button_a'); await expect(chip('title')).toHaveCount(0); await expect(chip('tooltip')).toHaveCount(0);
  await expect(chip('button')).toBeVisible();
  await select('qa_button_b'); await expect(chip('title')).toHaveCount(0); await chip('tooltip').getByRole('button', { name: '配置悬停提示组件' }).click(); await expect(shell().getByRole('textbox', { name: '悬停提示', exact: true })).toHaveValue('保留我的提示');
  const preview = await openUiPreviewWindow(app!, page); preview.on('pageerror', e => errors.push(String(e)));
  const b = preview.locator('[data-preview-component="qa_button_a"]'); await b.hover(); await expect(b).toBeVisible(); await b.click();
  await expect(preview.getByLabel('当前预演页面', { exact: true })).toHaveText('设置');
  checks.push('文字分组名称、普通与自定义提示两种按钮、撤销/重做、保存后完全退出重开、无可见文字仍能点击打开设置');
}
try {
  await fs.mkdir(path.dirname(projectFile), { recursive: true });
  await fs.writeFile(projectFile, JSON.stringify(fixture)); for (const a of fixture.assets) await fs.writeFile(path.join(path.dirname(projectFile), a.path), uiFixturePng());
  report.renderer = createHash('sha256').update(await fs.readFile(path.join(root, 'dist/index.html'))).digest('hex'); await launch();
  cdp = await page.context().newCDPSession(page); await cdp.send('Performance.enable');
  const wheelListeners = await windowWheelListeners(); report.windowWheelListeners = wheelListeners;
  if (!baseline) assert.ok(wheelListeners.every(row => row.passive), 'Ordinary editing must not register a window-wide blocking wheel listener');
  await select('qa_button_a'); for (const id of ['layout', 'content', 'appearance', 'interaction']) await expand(id);
  if (diagnoseCss) { await cssDiagnostics(); report.status = 'diagnosed'; }
  else {
  report.layerTree = await layerSnapshot();
  await page.evaluate(() => document.fonts.ready.then(() => undefined)); await measure('button-idle', false);
  await measure('button-first', true); await measure('button-repeat', true);
  await wheelFocusedNumber();
  await select('qa_save'); for (const id of ['layout', 'collection-layout', 'appearance']) await expand(id);
  await measure('save-slots-first', true); await measure('save-slots-repeat', true);
  checks.push('按钮和存档格：鼠标在属性区真正上下滚动，画布几何不变，工程保持已保存');
  await cdp.detach(); await componentChecks(); assert.deepEqual(errors, []); report.status = baseline ? 'baseline' : 'passed';
  }
} catch (error) {
  report.status = 'failed'; report.error = String(error); report.phase = phase;
  await page?.screenshot({ path: path.join(output, 'failure.png'), timeout: 4000 }).catch(() => {}); console.error(error); process.exitCode = 1;
} finally {
  await close(); report.cleanup = await cleanVerificationDirectories(output, ['project', 'profile']); await write(); console.log(output);
}
