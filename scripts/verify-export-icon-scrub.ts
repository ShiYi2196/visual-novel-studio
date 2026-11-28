import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { createProject, projectSchema, type Project } from '../src/core/model';
import { exportSettings, type ExportSettings, type ExportPlatform } from '../src/core/export-settings';
import { androidIconLayout } from '../src/core/icon-layout';
import { projectToText } from '../src/core/text-script';
import { saveProject } from '../src/desktop/project-store';
import { fitIcon, writeExportIcons } from '../src/runtime/export-icons';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

// Run after the final product build: corepack pnpm exec tsx scripts/verify-export-icon-scrub.ts
// Keyboard regression only: corepack pnpm exec tsx scripts/verify-export-icon-scrub.ts --keys-only
// PowerShell also accepts $env:VNS_EXPORT_UNDO_KEYS_ONLY='1' for the same isolated flow.
// Only this fresh run's project/profile/icon-export are temporary; reports and PNG evidence remain.
if (process.env.VNS_INSTALLED_EXE) throw new Error('图标拖动验收需要使用统一编译后的源码版编辑器。');
const keysOnly = process.argv.includes('--keys-only') || process.env.VNS_EXPORT_UNDO_KEYS_ONLY === '1';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
assert.equal(path.resolve('.').toLowerCase(), root.toLowerCase(), '请从 editor 工程目录运行验收。');
const output = path.join(root, keysOnly ? 'artifacts/export-undo-keys-2026-11-20' : 'artifacts/export-icon-scrub-2026-11-20', `editor-${new Date().toISOString().replaceAll(':', '-')}-${randomUUID()}`);
const projectDir = path.join(output, 'project'), projectFile = path.join(projectDir, 'project.vns.json'), profile = path.join(output, 'profile');
const iconFile = path.join(projectDir, 'assets/scrub-icon.png');
const pixelExportDir = path.join(output, 'pixel-export');
// The desktop fixture supplies project/profile paths. Also replace inherited
// test output routing so even an unintended save-as stays inside this run.
process.env.VNS_TEST_ROOT = projectDir;

const fixture = createProject('导出图标拖动隔离验收');
fixture.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
fixture.assets = [{ id: 'scrub_icon', name: '隔离图标', kind: 'image', category: 'ui', path: 'assets/scrub-icon.png', width: 96, height: 96 }];
const passage = fixture.nodes.find(node => node.kind === 'passage');
assert.ok(passage?.kind === 'passage');
passage.lines = Array.from({ length: keysOnly ? 12 : 400 }, (_, index) => ({ id: `icon_line_${index}`, text: `第 ${index + 1} 句：拖动图标时继续显示预览，松手再保存本次调整。`, actions: [] }));
const keyboardUiId = 'export_keys_ui_control';
if (keysOnly) {
  fixture.ui.pages = { main: { layout: 'custom' } };
  fixture.ui.components = [{ id: keyboardUiId, page: 'main', kind: 'text', name: '导出撤销独立草稿', text: '界面草稿基线', x: .12, y: .2, width: .18, height: .12, style: { fontSize: 28, textColor: '#f1f2e9' } }];
}
fixture.scriptText = { format: 'vns-text-1', content: projectToText(fixture) };
fixture.exportSettings = {
  ...exportSettings(fixture), platform: 'android', iconAssetId: 'scrub_icon',
  windows: { ...exportSettings(fixture).windows, iconScale: .75, iconX: -.1, iconY: .1 },
  android: { ...exportSettings(fixture).android, iconScale: 1.2, iconX: .15, iconY: -.2, iconBackgroundMode: 'transparent', iconBackground: '#345789' },
};

type IconKey = 'iconScale' | 'iconX' | 'iconY';
const labels: Record<IconKey, string> = { iconScale: '图标缩放 %', iconX: '图标水平位置 %', iconY: '图标垂直位置 %' };
const positionBounds = [-100, 100] as const;
const previewLabels = ['Windows图标预览', 'Android 圆角图标预览', 'Android 圆形图标预览'] as const;
interface CanvasSample {
  label: string | null; width: number; height: number; drawnWidth: number; drawnHeight: number;
  frameWidth: number; frameHeight: number; bytes: Buffer; png: PNG;
  sha256: string; opaquePixels: number; alphaArea: number; centerBlendWidth: number;
  content: { left: number; top: number; right: number; bottom: number } | null;
}
interface DragProbe {
  moves: number; inputs: number; dirtySeen: boolean; observer: MutationObserver; dispose: () => void;
}
declare global { interface Window { __vnsExportIconProbe?: DragProbe } }
const checks: string[] = [], errors: string[] = [], gestures: Record<string, unknown>[] = [], pixelExports: Record<string, unknown>[] = [];
const processes: { pid?: number; exited: boolean; forced?: boolean }[] = [];
const ownedProcesses: ReturnType<ElectronApplication['process']>[] = [];
const watched = new WeakSet<Page>();
const report: Record<string, unknown> = { status: 'running', checks, errors, gestures, pixelExports, processes, output, mode: keysOnly ? 'keyboard' : 'icon', fixtureLines: passage.lines.length, actualPackaging: false, pixelExportOnly: !keysOnly, fixturePattern: '96×96 透明图片中央的 8×8 四色图案' };
let app: ElectronApplication | undefined, page: Page | undefined, phase = '准备隔离工程';
let sourceIcon: PNG;
const referenceCache = new Map<string, PNG>();
const record = () => fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
const digest = async (file: string) => createHash('sha256').update(await fs.readFile(file)).digest('hex');
const read = async (): Promise<Project> => projectSchema.parse(JSON.parse(await fs.readFile(projectFile, 'utf8')));
const settings = () => page!.getByRole('dialog', { name: '作品设置', exact: true });
const field = (key: IconKey) => settings().getByLabel(labels[key], { exact: true });
const button = (name: string) => page!.getByRole('button', { name, exact: true });
const clean = () => expect(page!.locator('.dirty-dot')).toHaveCount(0);
const percent = (value: number) => String(Number((value * 100).toPrecision(15)));
const changedSettings = (base: ExportSettings, key: IconKey, value: number) => {
  const next = structuredClone(base); next[next.platform][key] = value / 100; return next;
};
function assertSettingsChange(before: Project, after: Project, expected: ExportSettings) {
  const flexibleScale = expected.windows.iconScale < .1 || expected.windows.iconScale > 2 || expected.android.iconScale < .1 || expected.android.iconScale > 2;
  const schemaVersion = before.schemaVersion >= 3 || flexibleScale ? 3 : before.schemaVersion;
  assert.deepEqual(exportSettings(after), expected);
  assert.equal(after.schemaVersion, schemaVersion, '首次提交旧范围外的缩放提升格式 3，之后普通倍率也不降级。');
  assert.deepEqual({ ...after, schemaVersion: before.schemaVersion, exportSettings: before.exportSettings }, before, '图标操作只允许改变导出设置及必要的工程格式版本。');
}
const noErrors = () => assert.deepEqual(errors, [], 'renderer 不应发生页面错误、崩溃或未捕获异常。');
async function check(name: string, run: () => Promise<void>) {
  phase = name; await run(); noErrors(); checks.push(name); await record(); console.log('通过 ' + name);
}
function watchErrors(renderer: Page) {
  if (watched.has(renderer)) return;
  watched.add(renderer);
  renderer.on('pageerror', error => errors.push(error.stack ?? error.message));
  renderer.on('crash', () => errors.push('renderer crash: ' + renderer.url()));
}
async function launch() {
  app = await launchDesktopFixture({ root, projectFile, profile, devUrl: '' });
  const child = app.process(); ownedProcesses.push(child); processes.push({ pid: child.pid, exited: false });
  // Attach before any title wait, settings click or other UI action.
  app.on('window', watchErrors); for (const renderer of app.windows()) watchErrors(renderer);
  page = await app.firstWindow(); watchErrors(page); page.setDefaultTimeout(8000);
  const cdp = await page.context().newCDPSession(page);
  cdp.on('Runtime.exceptionThrown', event => {
    const detail = event.exceptionDetails;
    errors.push('CDP: ' + (detail.exception?.description ?? detail.text));
  });
  await cdp.send('Runtime.enable');
  await app.evaluate(({ BrowserWindow, ipcMain }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win.isMaximized()) win.unmaximize();
    win.setContentSize(1440, 1000); win.webContents.setBackgroundThrottling(false);
    // Settings checks stay real and read-only. This acceptance cannot launch
    // packaging, tool downloads or a Ren'Py game even if the wrong button fires.
    for (const channel of ['studio:export', 'studio:export-setup', 'studio:preview']) {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, () => { throw new Error('图标验收禁止启动构建、下载或游戏：' + channel); });
    }
  });
  await expect(page.locator('.project-title strong')).toHaveText(fixture.name, { timeout: 45000 });
  assert.equal(path.resolve(fileURLToPath(page.url())).toLowerCase(), path.join(root, 'dist/index.html').toLowerCase());
  await page.evaluate('globalThis.__name = value => value');
  await clean(); noErrors();
}
async function close() {
  if (!app) return;
  const currentApp = app, child = currentApp.process(), owned = processes[processes.length - 1];
  app = undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      currentApp.close(),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('隔离 Electron 关闭超时。')), 15000); }),
    ]);
    await expect.poll(() => child.exitCode !== null || child.signalCode !== null, { timeout: 5000 }).toBe(true);
  } catch (error) {
    report.closeError = String(error); report.status = 'failed'; process.exitCode = 1;
    // Only the exact Electron ChildProcess created above may be terminated.
    if (child.exitCode === null && child.signalCode === null) { owned.forced = true; child.kill(); }
    await expect.poll(() => child.exitCode !== null || child.signalCode !== null, { timeout: 5000 }).toBe(true).catch(() => undefined);
    throw error;
  } finally { if (timer) clearTimeout(timer); owned.exited = child.exitCode !== null || child.signalCode !== null; }
}
async function openSettings() {
  if (!await settings().isVisible()) await page!.locator('.export-button').click();
  await expect(settings().getByRole('heading', { name: '游戏导出', exact: true })).toBeVisible();
  await expect(field('iconScale')).toBeEnabled();
  await expect(field('iconScale')).toHaveAttribute('aria-valuemin', '0');
  assert.equal(await field('iconScale').getAttribute('aria-valuemax'), null, '缩放不可保留旧 200% 上限。');
  for (const key of ['iconX', 'iconY'] as const) {
    await expect(field(key)).toHaveAttribute('aria-valuemin', String(positionBounds[0]));
    await expect(field(key)).toHaveAttribute('aria-valuemax', String(positionBounds[1]));
  }
  for (const [index, label] of previewLabels.entries()) {
    const canvas = settings().getByRole('img', { name: label, exact: true });
    await expect(canvas).toHaveCount(1);
    assert.equal(await canvas.evaluate(element => element.tagName), 'CANVAS');
    await expect(canvas).toHaveAttribute('width', String(index ? 288 : 256));
    await expect(canvas).toHaveAttribute('height', String(index ? 288 : 256));
  }
  await expect(settings().getByLabel('游戏图标裁切预览', { exact: true }).locator('img')).toHaveCount(0);
}
async function assertFields(expected: ExportSettings) {
  for (const key of Object.keys(labels) as IconKey[]) await expect(field(key)).toHaveValue(percent(expected[expected.platform][key]));
}
function pixelCoverage(png: PNG) {
  let opaquePixels = 0, alphaArea = 0, centerBlendWidth = 0, left = png.width, top = png.height, right = -1, bottom = -1;
  for (let y = 0; y < png.height; y++) for (let x = 0; x < png.width; x++) {
    const pixel = (y * png.width + x) * 4, alpha = png.data[pixel + 3];
    alphaArea += alpha / 255;
    if (alpha >= 128) opaquePixels++;
    if (alpha >= 16) { left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y); }
    // Once fully cropped, magnification still widens the transition between the central red values (225 and 42).
    if (y === Math.floor(png.height / 2) && alpha === 255 && png.data[pixel] > 60 && png.data[pixel] < 205) centerBlendWidth++;
  }
  return { opaquePixels, alphaArea: Number(alphaArea.toFixed(3)), centerBlendWidth, content: right < 0 ? null : { left, top, right, bottom } };
}
const canvasSummary = (samples: CanvasSample[]) => samples.map(({ bytes: _bytes, png: _png, ...summary }) => summary);
function centralView(png: PNG, size: number) {
  const result = new PNG({ width: size, height: size }), inset = (png.width - size) / 2;
  for (let row = 0; row < size; row++) {
    const start = ((row + inset) * png.width + inset) * 4;
    png.data.copy(result.data, row * size * 4, start, start + size * 4);
  }
  return result;
}
function reference(expected: ExportSettings) {
  return ['windows', 'android'].map(platform => {
    const appearance = expected[platform as ExportPlatform], cacheKey = platform + JSON.stringify(appearance);
    let png = referenceCache.get(cacheKey);
    if (!png) {
      const options = { x: appearance.iconX, y: appearance.iconY, background: appearance.iconBackgroundMode === 'solid' ? appearance.iconBackground : undefined };
      if (platform === 'windows') png = fitIcon(sourceIcon, 256, 0, { ...options, scale: appearance.iconScale });
      else {
        const layout = androidIconLayout(appearance.iconScale);
        png = centralView(fitIcon(sourceIcon, layout.canvas, layout.inset, { ...options, offsetExtent: layout.mask }), layout.mask);
      }
      if (referenceCache.size >= 24) referenceCache.delete(referenceCache.keys().next().value!);
      referenceCache.set(cacheKey, png);
    }
    return png;
  });
}
function comparePixels(actual: PNG, expected: PNG) {
  assert.equal(actual.width, expected.width); assert.equal(actual.height, expected.height);
  let differingPixels = 0, maxAlphaDelta = 0, maxPremultipliedDelta = 0;
  for (let at = 0; at < actual.data.length; at += 4) {
    const actualAlpha = actual.data[at + 3], expectedAlpha = expected.data[at + 3], alphaDelta = Math.abs(actualAlpha - expectedAlpha);
    let different = alphaDelta > 1;
    maxAlphaDelta = Math.max(maxAlphaDelta, alphaDelta);
    for (let channel = 0; channel < 3; channel++) {
      // Canvas stores premultiplied pixels; transparent edge RGB can round on
      // PNG encoding. Compare visible color with a two-level rounding allowance.
      const delta = Math.abs(actual.data[at + channel] * actualAlpha - expected.data[at + channel] * expectedAlpha) / 255;
      maxPremultipliedDelta = Math.max(maxPremultipliedDelta, delta); different ||= delta > 2;
    }
    if (different) differingPixels++;
  }
  return { differingPixels, maxAlphaDelta, maxPremultipliedDelta: Number(maxPremultipliedDelta.toFixed(3)) };
}
async function preview(): Promise<CanvasSample[]> {
  const actual = await settings().getByLabel('游戏图标裁切预览', { exact: true }).locator('canvas[role="img"]').evaluateAll(canvases => canvases.map(element => {
    const canvas = element as HTMLCanvasElement, rectangle = canvas.getBoundingClientRect(), frame = canvas.closest('.icon-preview-frame')!.getBoundingClientRect();
    return { label: canvas.getAttribute('aria-label'), width: canvas.width, height: canvas.height, drawnWidth: rectangle.width, drawnHeight: rectangle.height, frameWidth: frame.width, frameHeight: frame.height, data: canvas.toDataURL('image/png') };
  }));
  return actual.map(({ data, ...sample }) => {
    assert.ok(data.startsWith('data:image/png;base64,'), '预览必须提供可读取的真实 PNG 像素。');
    const bytes = Buffer.from(data.slice('data:image/png;base64,'.length), 'base64'), png = PNG.sync.read(bytes);
    return { ...sample, bytes, png, sha256: createHash('sha256').update(bytes).digest('hex'), ...pixelCoverage(png) };
  });
}
async function assertPreview(expected: ExportSettings) {
  const canonical = reference(expected); let actual: CanvasSample[] = [];
  await expect.poll(async () => {
    actual = await preview();
    return actual.length === 3 ? actual.map((sample, index) => comparePixels(sample.png, canonical[index ? 1 : 0]).differingPixels) : [];
  }, { message: '三个平台预览须与实际导出图标的大小、位置、透明度和颜色一致。' }).toEqual([0, 0, 0]);
  for (const [index, sample] of actual.entries()) {
    assert.equal(sample.label, previewLabels[index]); assert.equal(sample.width, index ? 288 : 256); assert.equal(sample.height, sample.width);
    assert.ok(Math.abs(sample.frameWidth - 88) < .1 && Math.abs(sample.frameHeight - 88) < .1, `${sample.label} 外框尺寸固定。`);
    assert.ok(Math.abs(sample.drawnWidth - sample.frameWidth) < .1 && Math.abs(sample.drawnHeight - sample.frameHeight) < .1, `${sample.label} 放大时仍使用固定显示尺寸。`);
  }
  assert.equal(actual[1].sha256, actual[2].sha256, 'Android 两种遮罩应使用同一张前景画布，CSS 圆角不写入图案像素。');
  await expect(settings().getByLabel('游戏图标裁切预览', { exact: true }).locator('img')).toHaveCount(0);
  return actual;
}
async function exportPixelEvidence(project: Project, samples: CanvasSample[], name: string) {
  // Generate only icon files in this run's isolated directory. Never invoke distribution,
  // download tools, or write to the author's project/profile.
  await writeExportIcons(project, pixelExportDir);
  const windowsBytes = await fs.readFile(path.join(pixelExportDir, 'game/gui/studio-window-icon.png'));
  const foregroundBytes = await fs.readFile(path.join(pixelExportDir, 'android-icon_foreground.png'));
  const background = PNG.sync.read(await fs.readFile(path.join(pixelExportDir, 'android-icon_background.png')));
  const foreground = PNG.sync.read(foregroundBytes), composed = new PNG({ width: foreground.width, height: foreground.height });
  for (let at = 0; at < composed.data.length; at += 4) {
    const alpha = foreground.data[at + 3] / 255, backgroundAlpha = background.data[at + 3] / 255, combined = alpha + backgroundAlpha * (1 - alpha);
    for (let channel = 0; channel < 3; channel++) composed.data[at + channel] = combined ? Math.round((foreground.data[at + channel] * alpha + background.data[at + channel] * backgroundAlpha * (1 - alpha)) / combined) : 0;
    composed.data[at + 3] = Math.round(combined * 255);
  }
  const android = centralView(composed, 288), windows = PNG.sync.read(windowsBytes);
  const comparisons = samples.map((sample, index) => comparePixels(sample.png, index ? android : windows));
  assert.ok(comparisons.every(comparison => comparison.differingPixels === 0), 'Canvas PNG 必须匹配同图案导出的 Windows PNG 和 Android 前景/背景中央裁切。');
  const ico = await fs.readFile(path.join(pixelExportDir, 'icon.ico'));
  const icoEntry = 6 + 3 * 16, icoLength = ico.readUInt32LE(icoEntry + 8), icoOffset = ico.readUInt32LE(icoEntry + 12);
  assert.equal(comparePixels(PNG.sync.read(ico.subarray(icoOffset, icoOffset + icoLength)), windows).differingPixels, 0, 'Windows ICO 的 256px PNG 与窗口图标一致。');
  await fs.writeFile(path.join(output, `${name}-windows-export.png`), windowsBytes);
  await fs.writeFile(path.join(output, `${name}-android-foreground.png`), foregroundBytes);
  await fs.writeFile(path.join(output, `${name}-android-export-view.png`), PNG.sync.write(android));
  for (const [index, sample] of samples.entries()) await fs.writeFile(path.join(output, `${name}-canvas-${index}.png`), sample.bytes);
  pixelExports.push({ name, settings: exportSettings(project), comparisons, canvases: canvasSummary(samples) });
}
async function save() {
  if (await settings().isVisible()) await settings().getByRole('button', { name: '完成', exact: true }).click();
  await button('保存工程').click(); await clean();
  const saved = await read(); await openSettings(); await assertFields(exportSettings(saved)); return saved;
}
async function selectPlatform(platform: ExportPlatform) {
  await openSettings();
  await settings().getByRole('group', { name: '导出平台', exact: true }).getByRole('button', { name: new RegExp('^' + (platform === 'android' ? 'Android' : 'Windows')) }).click();
  await expect(settings().locator('.icon-appearance-fields legend')).toHaveText((platform === 'android' ? 'Android' : 'Windows') + ' 图标调整');
}
async function startProbe(input: Locator) {
  await input.evaluate(element => {
    window.__vnsExportIconProbe?.dispose();
    const probe: DragProbe = { moves: 0, inputs: 0, dirtySeen: !!document.querySelector('.dirty-dot'), observer: new MutationObserver(() => { probe.dirtySeen ||= !!document.querySelector('.dirty-dot'); }), dispose: () => {} };
    const owner = element.closest('label')!;
    const move = () => { probe.moves++; }, change = () => { probe.inputs++; };
    owner.addEventListener('pointermove', move); element.addEventListener('input', change);
    probe.observer.observe(document.querySelector('.project-title')!, { childList: true, subtree: true });
    probe.dispose = () => { owner.removeEventListener('pointermove', move); element.removeEventListener('input', change); probe.observer.disconnect(); };
    window.__vnsExportIconProbe = probe;
  });
}
async function stopProbe() {
  return page!.evaluate(() => {
    const probe = window.__vnsExportIconProbe!; probe.dispose(); window.__vnsExportIconProbe = undefined;
    return { pointerMoves: probe.moves, inputEvents: probe.inputs, dirtySeen: probe.dirtySeen };
  });
}
async function beginDrag(key: IconKey) {
  const input = field(key);
  // Put the entire adjustment and preview area in view before capturing the
  // pointer. Screenshots taken during the gesture never scroll its owner.
  await input.evaluate(element => {
    const viewport = element.closest('.project-settings-content')!, section = element.closest('.icon-appearance-fields')!;
    viewport.scrollTop += section.getBoundingClientRect().top - viewport.getBoundingClientRect().top - 12;
  });
  const label = input.locator('xpath=ancestor::label[1]'), caption = label.locator('.field-label');
  await caption.scrollIntoViewIfNeeded(); const box = await caption.boundingBox(); assert.ok(box);
  const start = { x: box.x + box.width * .5, y: box.y + box.height * .5 }, width = await page!.evaluate(() => innerWidth);
  await startProbe(input); await page!.mouse.move(start.x, start.y); await page!.mouse.down();
  await expect(label).toHaveClass(/number-dragging/);
  return { input, label, start, width };
}
async function scrubPosition(key: 'iconX' | 'iconY', final: 'lower' | 'upper', cancel = false, screenshot = false) {
  const saved = await read(), base = exportSettings(saved), savedHash = await digest(projectFile), initialPreview = await assertPreview(base);
  await clean(); const { input, label, start, width } = await beginDrag(key);
  const [lower, upper] = positionBounds;
  // The X/Y fixture starts at 15%/-20% so Ctrl can cover both bounds in view.
  await page!.keyboard.down('Control');
  const lowX = Math.max(8, start.x - 130);
  const highX = Math.min(width - 8, start.x + 130);
  const lowOvershoot = Math.max(4, lowX - 30), highOvershoot = Math.min(width - 4, highX + 30);
  const sample = async (x: number, value: number) => {
    await page!.mouse.move(x, start.y, { steps: 28 }); await expect(input).toHaveValue(String(value));
    await clean(); noErrors(); return assertPreview(changedSettings(base, key, value));
  };
  let lowPreview: Awaited<ReturnType<typeof preview>> | undefined, highPreview: Awaited<ReturnType<typeof preview>> | undefined;
  let probe: Awaited<ReturnType<typeof stopProbe>> | undefined;
  try {
    highPreview = await sample(highX, upper);
    await sample(highOvershoot, upper);
    lowPreview = await sample(lowX, lower);
    await sample(lowOvershoot, lower);
    // A small reversal must leave the lower edge immediately; overshoot must
    // not create a long dead zone or leave an invalid value in the project.
    await page!.mouse.move(lowOvershoot + 6, start.y, { steps: 4 });
    await expect.poll(async () => Number(await input.inputValue())).toBeGreaterThan(lower);
    const reversed = Number(await input.inputValue()); assert.ok(reversed < upper);
    await clean(); await assertPreview(changedSettings(base, key, reversed));
    await sample(final === 'upper' ? highX : lowOvershoot, final === 'upper' ? upper : lower);
    if (screenshot) await page!.screenshot({ path: path.join(output, `${base.platform}-${key}-${cancel ? 'cancel-preview' : 'drag-preview'}.png`), timeout: 4000 });
    assert.equal(await digest(projectFile), savedHash, '按住鼠标时工程文件必须保持原样。');
    if (cancel) {
      await page!.keyboard.press('Escape'); await assertFields(base); await assertPreview(base); await clean();
      await expect(settings()).toBeVisible(); await expect(label).not.toHaveClass(/number-dragging/);
    }
    probe = await stopProbe(); assert.equal(probe.dirtySeen, false, '拖动预览期间不可提交主工程。');
    assert.notDeepEqual(canvasSummary(initialPreview), canvasSummary(lowPreview!), '真实鼠标拖过位置边界时图标像素必须改变。');
  } finally {
    await page!.keyboard.up('Control');
    await page!.mouse.up().catch(() => undefined);
    if (!probe) await stopProbe().catch(() => undefined);
  }
  await expect(label).not.toHaveClass(/number-dragging/); noErrors();
  if (cancel) { await clean(); await assertFields(base); assert.equal(await digest(projectFile), savedHash); }
  else {
    await expect(page!.locator('.dirty-dot')).toHaveCount(1);
    await assertFields(changedSettings(base, key, final === 'upper' ? upper : lower));
  }
  gestures.push({ platform: base.platform, key, cancelled: cancel, initial: percent(base[base.platform][key]), final: await input.inputValue(), bounds: [lower, upper], ...probe,
    previewPixels: { initial: canvasSummary(initialPreview), lower: canvasSummary(lowPreview!), upper: canvasSummary(highPreview!) } });
  return base;
}
async function scrubScale(final: 5 | 800, cancel = false, screenshot = false) {
  const saved = await read(), base = exportSettings(saved), savedHash = await digest(projectFile), initialPreview = await assertPreview(base);
  const initial = Number(percent(base[base.platform].iconScale));
  assert.ok(initial >= 50 && initial <= 200, '从常用缩放开始，实测同一次拖动跨越旧 10% 与 200% 边界。');
  await clean(); const { input, label, start, width } = await beginDrag('iconScale');
  const unit = Math.max(.01, 10 ** (Math.floor(Math.log10(initial)) - 1)), acceleratedRate = unit / 5 * 10;
  let pointerX = start.x, current = initial, rate = acceleratedRate;
  const visited: { intended: number; value: number; pixels: ReturnType<typeof canvasSummary> }[] = [];
  let probe: Awaited<ReturnType<typeof stopProbe>> | undefined;
  const sample = async (target: number) => {
    const delta = (target - current) / rate, targetX = pointerX + delta;
    assert.ok(targetX > 4 && targetX < width - 4, '缩放手势必须保持在实际窗口范围。');
    await page!.mouse.move(targetX, start.y, { steps: 16 });
    // Native mouse coordinates may round to device pixels. Check the actual
    // positive result within one movement unit; typed values are exact below.
    await expect.poll(async () => Math.abs(Number(await input.inputValue()) - target)).toBeLessThanOrEqual(Math.max(1, rate * 1.1));
    pointerX = targetX; current = Number(await input.inputValue());
    await clean(); noErrors(); const pixels = await assertPreview(changedSettings(base, 'iconScale', current));
    visited.push({ intended: target, value: current, pixels: canvasSummary(pixels) }); return pixels;
  };
  try {
    await page!.keyboard.down('Control');
    const oldUpper = await sample(200), enlarged = await sample(800);
    const activeIndex = base.platform === 'windows' ? 0 : 1;
    assert.ok(enlarged[activeIndex].alphaArea > oldUpper[activeIndex].alphaArea * 6, '小图案在 800% 时的真实像素面积应明显大于 200%。');
    await sample(25); await page!.keyboard.up('Control'); rate = unit / 5;
    await sample(10); await sample(5);
    assert.ok(current > 0 && current < 10, '真实拖动应能越过旧 10% 下限。');
    // Go below zero while holding the pointer. The gesture must stop at a
    // positive value, remain local, and reverse without an overshoot dead zone.
    await page!.keyboard.down('Control'); rate = acceleratedRate;
    const belowZeroX = pointerX - (current + 25) / rate;
    assert.ok(belowZeroX > 4);
    await page!.mouse.move(belowZeroX, start.y, { steps: 12 });
    const smallest = Number(await input.inputValue());
    assert.ok(Number.isFinite(smallest) && smallest > 0 && smallest < 5, '拖动跨过零时保留可用的小正数。');
    await clean(); await assertPreview(changedSettings(base, 'iconScale', smallest));
    pointerX = belowZeroX; current = smallest;
    await page!.mouse.move(pointerX + 6, start.y, { steps: 4 });
    await expect.poll(async () => Number(await input.inputValue())).toBeGreaterThan(smallest);
    pointerX += 6; current = Number(await input.inputValue());
    await clean(); await assertPreview(changedSettings(base, 'iconScale', current));
    if (final === 5) {
      await sample(25); await page!.keyboard.up('Control'); rate = unit / 5; await sample(5);
      assert.ok(current > 0 && current < 10);
    } else { await sample(final); assert.ok(current > 600); }
    if (screenshot) await page!.screenshot({ path: path.join(output, `${base.platform}-iconScale-${cancel ? 'cancel-preview' : 'drag-preview'}.png`), timeout: 4000 });
    assert.equal(await digest(projectFile), savedHash, '整个缩放手势按住鼠标时不得写入工程文件。');
    if (cancel) {
      await page!.keyboard.press('Escape'); await assertFields(base); await assertPreview(base); await clean();
      await expect(settings()).toBeVisible(); await expect(label).not.toHaveClass(/number-dragging/);
    }
    probe = await stopProbe(); assert.equal(probe.dirtySeen, false, '任意正缩放的拖动预览不可提前提交工程。');
    gestures.push({ platform: base.platform, key: 'iconScale', cancelled: cancel, initial, intendedFinal: final, final: cancel ? initial : current, smallestPositive: smallest, crossedOldBounds: [10, 200], ...probe, initialPixels: canvasSummary(initialPreview), visited });
  } finally {
    await page!.keyboard.up('Control'); await page!.mouse.up().catch(() => undefined);
    if (!probe) await stopProbe().catch(() => undefined);
  }
  await expect(label).not.toHaveClass(/number-dragging/); noErrors();
  if (cancel) { await clean(); await assertFields(base); assert.equal(await digest(projectFile), savedHash); }
  else { await expect(page!.locator('.dirty-dot')).toHaveCount(1); await assertFields(changedSettings(base, 'iconScale', current)); }
  return { before: base, finalPercent: current };
}
async function undoRedoGesture(before: ExportSettings, after: ExportSettings, onlyUndo = false) {
  const beforeProject = await read(); assert.deepEqual(exportSettings(beforeProject), before);
  await settings().getByRole('button', { name: '完成', exact: true }).click();
  await button('撤销').click(); await clean();
  if (onlyUndo) await expect(button('撤销')).toBeDisabled();
  await openSettings(); await assertFields(before); await assertPreview(before);
  await settings().getByRole('button', { name: '完成', exact: true }).click();
  await button('保存工程').click(); await clean();
  assert.deepEqual(await read(), beforeProject, '一次撤销完整还原旧缩放、格式版本和其余工程数据。');
  await button('重做').click(); await openSettings(); await assertFields(after); await assertPreview(after);
  assertSettingsChange(beforeProject, await save(), after);
}
async function typed(key: IconKey, text: string, result: number, finish: 'enter' | 'blur') {
  const beforeProject = await read(), before = exportSettings(beforeProject), savedHash = await digest(projectFile), input = field(key), value = Number(text);
  await clean(); await input.fill(text); await expect(input).toHaveValue(text);
  const valid = Number.isFinite(value) && (key === 'iconScale' ? value > 0 : value >= positionBounds[0] && value <= positionBounds[1]);
  await assertPreview(valid ? changedSettings(before, key, value) : before);
  await clean(); assert.equal(await digest(projectFile), savedHash, '未完成的数字输入只影响本地预览。');
  if (finish === 'enter') await input.press('Enter');
  else await settings().getByRole('heading', { name: '游戏导出', exact: true }).click();
  await expect(input).toHaveValue(String(result));
  const expected = changedSettings(before, key, result); await assertPreview(expected);
  const saved = await save(); assertSettingsChange(beforeProject, saved, expected); return saved;
}
async function invalidScale(text: string, finish: 'enter' | 'blur' | 'save') {
  const before = await read(), previous = exportSettings(before), hash = await digest(projectFile), initial = await assertPreview(previous), input = field('iconScale');
  await clean(); await input.fill(text); await expect(input).toHaveValue(text);
  await assertPreview(previous); await clean(); assert.equal(await digest(projectFile), hash, '非正数输入不能污染本地预览或工程。');
  if (finish === 'enter') await input.press('Enter');
  else if (finish === 'blur') await settings().getByRole('heading', { name: '游戏导出', exact: true }).click();
  else await input.press('Control+s');
  await expect(input).toHaveValue(percent(previous[previous.platform].iconScale)); await clean();
  assert.deepEqual(canvasSummary(await assertPreview(previous)), canvasSummary(initial));
  assert.equal(await digest(projectFile), hash); assert.deepEqual(await read(), before);
  assert.equal(await digest(iconFile), report.iconSha256); await expect(settings()).toBeVisible(); noErrors();
}
async function largeScalePixels(platform: ExportPlatform) {
  const before = exportSettings(await read()), inactive = platform === 'windows' ? 'android' : 'windows';
  assert.equal(before.platform, platform); const otherAppearance = structuredClone(before[inactive]);
  await typed('iconX', '0', 0, 'enter'); await typed('iconY', '0', 0, 'blur');
  const activeIndex = platform === 'windows' ? 0 : 1, inactiveIndices = platform === 'windows' ? [1, 2] : [0];
  let baseline: CanvasSample[] | undefined, earlier: CanvasSample[] | undefined;
  for (const scale of [5, 200, 800, 1600, 3200]) {
    const saved = await typed('iconScale', String(scale), scale, scale === 1600 ? 'blur' : 'enter');
    const samples = await assertPreview(exportSettings(saved));
    if (baseline) for (const index of inactiveIndices) assert.equal(samples[index].sha256, baseline[index].sha256, '输入缩放只能改变当前平台的像素。');
    if (scale === 5) assert.ok(samples[activeIndex].alphaArea > 0 && samples[activeIndex].alphaArea < 3, '缩小后应保留覆盖不到几个像素的中央图案。');
    if (scale === 200) { baseline = samples; earlier = samples; }
    if (scale > 200) {
      const next = samples[activeIndex], prev = earlier![activeIndex], full = next.width * next.height;
      assert.ok(next.alphaArea > baseline![activeIndex].alphaArea * 6, `${platform} ${scale}% 的图案面积须大于 200%。`);
      if (prev.alphaArea < full) assert.ok(next.alphaArea > prev.alphaArea, `${platform} ${scale}% 继续放大真实图案。`);
      else {
        assert.equal(next.alphaArea, full);
        assert.ok(prev.centerBlendWidth > 0 && Math.abs(next.centerBlendWidth - 2 * prev.centerBlendWidth) <= 2, '铺满画框后，放大一倍应让图案中央的颜色过渡宽度也翻倍。');
      }
      assert.ok(next.content && next.opaquePixels > 0);
      earlier = samples;
    }
    await exportPixelEvidence(saved, samples, `${platform}-${scale}-percent`);
    assert.deepEqual(exportSettings(saved)[inactive], otherAppearance); assert.equal(await digest(iconFile), report.iconSha256);
  }
  // Also cover a large fractional percentage without imposing a new upper cap.
  await typed('iconScale', '1637.25', 1637.25, 'enter');
}

async function keyboardChecks() {
  const window = page!, press = (combo: string) => window.keyboard.press(combo);
  const base = exportSettings(await read()), scale = field('iconScale');
  const verifyScale = async (n: number) => { await expect(scale).toHaveValue(String(n)); await assertPreview(changedSettings(base, 'iconScale', n)); };
  const done = () => settings().getByRole('button', { name: '完成', exact: true }).click();
  const section = (name: string) => settings().getByRole('button', { name, exact: true });
  await openSettings();
  await check('聚焦数值框：未回车、已回车的编辑各撤销一次，两种重做键还原预览', async () => {
    for (const [value, enter, redo] of [[800, false, 'Control+y'], [520, true, 'Control+Shift+z']] as const) {
      await scale.fill(String(value)); if (enter) await scale.press('Enter');
      await press('Control+z'); await verifyScale(120); await expect(scale).toBeFocused();
      await press(redo); await verifyScale(value); await press('Control+z'); await verifyScale(120); await clean();
    }
  });
  await check('先有已提交的缩放，再输入无效数字：第一次撤销只放弃输入，不吃掉上一项', async () => {
    await scale.fill('300'); await scale.press('Enter');
    for (const text of ['0', '-12', '']) { await scale.fill(text); await press('Control+z'); await verifyScale(300); }
    await press('Control+z'); await verifyScale(120); await clean();
  });
  for (const held of [false, true]) await check(held ? '按住鼠标时撤销，随后移动、松手均不回写，可重做' : '松开拖动后直接撤销，无须重新点击数值框', async () => {
    const { start } = await beginDrag('iconScale');
    try {
      await window.mouse.move(start.x + 40, start.y, { steps: 4 }); const moved = Number(await scale.inputValue()); assert.ok(moved > 120);
      if (!held) await window.mouse.up();
      await press('Control+z');
      if (held) { await window.mouse.move(start.x + 80, start.y); await window.mouse.up(); }
      await verifyScale(120); await clean(); await press('Control+y'); await verifyScale(moved);
      await press('Control+z'); await verifyScale(120); await clean();
    } finally { await window.mouse.up(); await stopProbe(); }
  });
  await check('版本代码、联网开关、屏幕方向各自撤销；普通文本保留原生输入撤销', async () => {
    const code = settings().getByLabel('版本代码下限', { exact: true }); const original = await code.inputValue();
    await code.fill('47'); await press('Control+z'); await expect(code).toHaveValue(original); await press('Control+y'); await expect(code).toHaveValue('47');
    const internet = settings().getByRole('checkbox', { name: /允许联网/ }); await internet.check(); await press('Control+z'); await expect(internet).not.toBeChecked();
    const orientation = settings().getByLabel('屏幕方向', { exact: true }); await orientation.focus(); await orientation.selectOption('portrait'); await press('Control+z'); await expect(orientation).toHaveValue('landscape');
    const version = settings().getByLabel('游戏版本', { exact: true }), text = await version.inputValue(); await version.focus(); await press('End'); await version.press('7');
    await press('Control+z'); await expect(version).toHaveValue(text); await expect(code).toHaveValue('47');
  });
  await check('图标素材弹窗的搜索和按钮不撤销导出修改', async () => {
    await scale.fill('640'); await scale.press('Enter'); await settings().getByRole('button', { name: '浏览游戏图标' }).click();
    const picker = window.getByRole('dialog', { name: /游戏图标资源浏览器/ }); const search = picker.getByLabel('搜索可选资源');
    await search.press('a'); await expect(search).toHaveValue('a'); await press('Control+z'); await expect(search).toHaveValue('');
    const cancel = picker.getByRole('button', { name: '取消', exact: true }); await cancel.focus(); await press('Control+z'); await cancel.click(); await verifyScale(640);
  });
  await check('从作品信息切到导出，撤销到边界后不修改作品名称', async () => {
    await section('作品信息').click(); const title = settings().getByLabel('作品名称', { exact: true }); const next = fixture.name + '已修改'; await title.fill(next);
    await section('游戏导出').click(); await scale.fill('240'); await scale.press('Enter'); await press('Control+z'); await press('Control+z'); await verifyScale(640);
    await section('作品信息').click(); await expect(title).toHaveValue(next); await done();
  });
  await check('从界面工作区打开导出，只撤销导出；原界面草稿与其撤销记录保留', async () => {
    await window.locator('[data-workspace-tab="ui"]').click(); const treeItem = window.locator(`[data-hierarchy-id="${keyboardUiId}"]`);
    await treeItem.locator('.ui-hierarchy-caption').click(); const name = window.getByLabel('控件显示名称', { exact: true }), original = await name.inputValue();
    await name.fill('未保存的界面草稿'); await openSettings(); await scale.fill('390'); await scale.press('Enter'); await press('Control+z'); await verifyScale(640);
    await press('Control+y'); await verifyScale(390); await done(); await expect(name).toHaveValue('未保存的界面草稿');
    await button('撤销').click(); await expect(name).toHaveValue(original); await openSettings(); await verifyScale(390);
  });
}

async function iconChecks() {
  await check('Android：任意正缩放、±100% 位置及三张固定尺寸可访问 Canvas 的真实图标像素', async () => {
    await openSettings(); const initial = exportSettings(await read());
    assert.equal(initial.platform, 'android'); await assertFields(initial); await assertPreview(initial); await clean();
  });
  await check('Android：同次拖动跨过 10%/200% 到 5%/800%，实时像素更新、松手仅一次撤销和重做', async () => {
    const { before, finalPercent } = await scrubScale(800, false, true);
    await undoRedoGesture(before, changedSettings(before, 'iconScale', finalPercent), true);
  });
  await check('Android：跨过旧缩放范围后 Esc 取消，恢复真实像素和值，弹窗与工程保持可用', async () => {
    await typed('iconScale', '120', 120, 'enter'); await scrubScale(5, true, true);
  });
  await check('Android：5%/800%/1600%/3200% 可输入保存，真实 PNG 图案面积继续增大且匹配导出像素', async () => {
    await largeScalePixels('android');
  });
  await check('Android：0、负数和负大数在回车/失焦/Ctrl+S 时保留原有效值，页面与工程不受损', async () => {
    await invalidScale('0', 'enter'); await invalidScale('-5', 'blur'); await invalidScale('-3200', 'save');
  });
  await check('Android：低于拖动最小值的 0.000125% 正数可输入保存并读回，显示精度不把缩放变为零', async () => {
    const saved = await typed('iconScale', '0.000125', .000125, 'enter');
    assert.equal(exportSettings(saved).android.iconScale, .00000125);
    assert.equal(exportSettings(await read()).android.iconScale, .00000125);
    await expect(field('iconScale')).toHaveValue('0.000125');
  });
  await check('Android：合法数字预览由 Ctrl+S 提交并保存，工程其余数据保持一致', async () => {
    const before = await read(), input = field('iconScale'), hash = await digest(projectFile);
    await input.fill('143.5'); await clean(); await assertPreview(changedSettings(exportSettings(before), 'iconScale', 143.5));
    assert.equal(await digest(projectFile), hash); await input.press('Control+s');
    await expect.poll(async () => exportSettings(await read()).android.iconScale).toBe(1.435); await clean();
    const saved = await read(); assertSettingsChange(before, saved, changedSettings(exportSettings(before), 'iconScale', 143.5));
    await assertFields(exportSettings(saved)); await assertPreview(exportSettings(saved));
    await settings().getByRole('heading', { name: '游戏导出', exact: true }).click();
  });
  await check('Android：X/Y 连续拖过双边界，取消与越界输入保持有效位置', async () => {
    await typed('iconX', '15', 15, 'enter'); await typed('iconY', '-20', -20, 'blur');
    const beforeX = await scrubPosition('iconX', 'upper'); await undoRedoGesture(beforeX, changedSettings(beforeX, 'iconX', 100));
    await typed('iconX', '15', 15, 'enter');
    const beforeY = await scrubPosition('iconY', 'lower'); await undoRedoGesture(beforeY, changedSettings(beforeY, 'iconY', -100));
    await typed('iconY', '-20', -20, 'blur');
    await scrubPosition('iconX', 'lower', true); await typed('iconX', '-999', -100, 'enter'); await typed('iconY', '999', 100, 'blur');
    await typed('iconX', '35', 35, 'enter'); await typed('iconY', '-25', -25, 'blur');
  });
  await check('Windows：独立缩放真实拖动跨过旧范围，5% 松手提交与 800% Esc 取消不改变 Android', async () => {
    const android = exportSettings(await read()).android;
    await selectPlatform('windows'); await assertFields(exportSettings({ ...fixture, exportSettings: { ...fixture.exportSettings!, platform: 'windows' } })); await save();
    const { before, finalPercent } = await scrubScale(5, false, true); await undoRedoGesture(before, changedSettings(before, 'iconScale', finalPercent));
    await typed('iconScale', '82', 82, 'enter'); await scrubScale(800, true, true);
    assert.deepEqual(exportSettings(await read()).android, android); assert.equal(await digest(iconFile), report.iconSha256);
  });
  await check('Windows：5%/800%/1600%/3200% 像素面积和真实 PNG/ICO 导出一致，Android 设置与画布独立', async () => {
    await largeScalePixels('windows');
    await typed('iconX', '-40.5', -40.5, 'enter'); await typed('iconY', '30.25', 30.25, 'blur');
  });
  await check('Windows：0/负数回车、失焦和保存恢复有效缩放，仍可继续编辑与保存', async () => {
    const android = exportSettings(await read()).android;
    await invalidScale('0', 'blur'); await invalidScale('-800', 'enter'); await invalidScale('0', 'save');
    await typed('iconScale', '1600', 1600, 'enter');
    assert.deepEqual(exportSettings(await read()).android, android); assert.equal(await digest(iconFile), report.iconSha256);
  });
  await check('Windows：超长导出名称提示越界并保留原设置，后续图标调整仍可保存', async () => {
    const before = await read(), hash = await digest(projectFile), location = settings().getByLabel('导出文件位置', { exact: true }), original = await location.inputValue();
    await location.fill('A'.repeat(81));
    await expect(settings().getByRole('alert').filter({ hasText: '已保留原设置' })).toContainText('导出文件位置');
    await clean(); assert.equal(await digest(projectFile), hash); await assertPreview(exportSettings(before));
    await settings().getByRole('heading', { name: '游戏导出', exact: true }).click(); await expect(location).toHaveValue(original);
    assert.deepEqual(exportSettings(await save()), exportSettings(before));
    await typed('iconScale', '3200', 3200, 'enter');
    assert.equal(exportSettings(await read()).fileName, exportSettings(before).fileName);
  });
  await check('保存并完整退出重开：Windows 3200% 与 Android 1600% 的独立缩放/位置/真实像素持久化', async () => {
    const windows = exportSettings(await read()).windows;
    await selectPlatform('android');
    const androidSelected = await save();
    assert.equal(exportSettings(androidSelected).platform, 'android');
    await typed('iconScale', '1600', 1600, 'enter');
    assert.deepEqual(exportSettings(await read()).windows, windows);
    await selectPlatform('windows'); await save();
    const before = await read(), hash = await digest(projectFile); report.savedSettings = exportSettings(before);
    assert.equal(exportSettings(before).windows.iconScale, 32); assert.equal(exportSettings(before).android.iconScale, 16);
    const pixelHashes = (await assertPreview(exportSettings(before))).map(sample => sample.sha256);
    await close(); await launch(); await openSettings(); await assertFields(exportSettings(before)); await assertPreview(exportSettings(before));
    assert.deepEqual((await assertPreview(exportSettings(before))).map(sample => sample.sha256), pixelHashes);
    await selectPlatform('android'); const androidView = { ...exportSettings(before), platform: 'android' as const };
    await assertFields(androidView); await assertPreview(androidView);
    await settings().getByRole('button', { name: '完成', exact: true }).click(); await button('撤销').click(); await clean();
    await openSettings(); await assertFields(exportSettings(before)); assert.equal(await digest(projectFile), hash);
    assert.deepEqual(await read(), before); assert.equal(await digest(iconFile), report.iconSha256);
  });
}

try {
  await fs.mkdir(output, { recursive: true }); await fs.mkdir(path.dirname(iconFile), { recursive: true });
  const icon = new PNG({ width: 96, height: 96 });
  for (let y = 0; y < 96; y++) for (let x = 0; x < 96; x++) {
    const offset = (y * 96 + x) * 4;
    icon.data[offset] = x < 48 ? 225 : 42; icon.data[offset + 1] = y < 48 ? 180 : 76;
    icon.data[offset + 2] = x < 48 ? 55 : 205; icon.data[offset + 3] = x >= 44 && x < 52 && y >= 44 && y < 52 ? 255 : 0;
  }
  await fs.writeFile(iconFile, PNG.sync.write(icon)); sourceIcon = PNG.sync.read(await fs.readFile(iconFile));
  if (!keysOnly) { await fs.mkdir(path.join(pixelExportDir, 'game/assets'), { recursive: true }); await fs.copyFile(iconFile, path.join(pixelExportDir, 'game/assets/scrub-icon.png')); }
  report.iconSha256 = await digest(iconFile); await saveProject(projectFile, fixture); await launch();
  if (keysOnly) await keyboardChecks(); else await iconChecks();
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.phase = phase; report.failure = error instanceof Error ? error.stack : String(error); process.exitCode = 1;
  console.error(report.failure);
  await page?.screenshot({ path: path.join(output, 'failure.png'), timeout: 4000 }).catch(() => undefined);
} finally {
  await fs.copyFile(projectFile, path.join(output, 'project-evidence.vns.json')).catch(() => undefined);
  await fs.copyFile(iconFile, path.join(output, 'icon-evidence.png')).catch(() => undefined);
  try { await close(); } catch { /* close records the exact owned-process failure */ }
  report.processExited = ownedProcesses.every(child => child.exitCode !== null || child.signalCode !== null);
  if (errors.length || report.closeError || !report.processExited) { report.status = 'failed'; process.exitCode = 1; }
  if (report.processExited) {
    try {
      const cleanup = await cleanVerificationDirectories(output, ['project', 'profile', 'pixel-export']); report.cleanup = cleanup;
      if (cleanup.errors.length) { report.status = 'failed'; process.exitCode = 1; }
    } catch (error) { report.cleanupError = String(error); report.status = 'failed'; process.exitCode = 1; }
  } else {
    report.cleanup = { retained: [projectDir, profile, pixelExportDir], reason: '本次隔离进程尚未退出，不清理活动目录。' };
  }
  await record(); console.log('REPORT ' + path.join(output, 'report.json'));
}
