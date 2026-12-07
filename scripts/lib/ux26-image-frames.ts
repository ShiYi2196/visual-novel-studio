import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { plainDirectory } from './game-template-files';
import type { PagePresetsDesktopContext } from './page-presets-desktop-context';
import { imageFrameAssetPath, imageFrameBackdrop, imageFrameBorder, imageFrameColor, imageFrameIds, imageFrameModes, imageFrameSentinels, imageFrameStates, type ImageFrameMode, type ImageFrameState } from './ux26-image-frame-fixture';

type Point = { x: number; y: number };
type Box = Point & { width: number; height: number };
export type ImageFrameLayout = { viewport: [number, number]; dpr: number; plane: Box; button: Box; picture: Box; hit: Point; outside: Point; backdrop: Point };
const componentSelector = (id: string) => `[data-preview-component="${id}"]`;

export async function frameLayout(preview: Page, mode: ImageFrameMode): Promise<ImageFrameLayout> {
  const ids = imageFrameIds(mode);
  return preview.evaluate(selectors => {
    const bounds = (selector: string) => {
      const element = document.querySelector(selector);
      if (!element) throw new Error(`缺少像素采样目标 ${selector}`);
      const { x: left, y: top, width, height } = element.getBoundingClientRect();
      if (left < 0 || top < 0 || left + width > innerWidth || top + height > innerHeight || width < 30 || height < 30) throw new Error(`采样目标不完整: ${selector}, ${[left, top, width, height]}`);
      return { x: left, y: top, width, height };
    };
    const plane = bounds('[aria-label="参数联动预演画面"]'), button = bounds(selectors.button), picture = bounds(selectors.picture);
    const hit = { x: Math.round(button.x + button.width / 2), y: Math.round(button.y + button.height / 2) };
    const outside = { x: Math.round(plane.x + plane.width * .50), y: Math.round(plane.y + plane.height * .48) };
    const backdrop = { x: plane.x + plane.width * .50, y: plane.y + plane.height * .84 };
    if (!document.elementFromPoint(hit.x, hit.y)?.closest(selectors.button) || document.elementFromPoint(outside.x, outside.y)?.closest('[role="button"]')) {
      throw new Error(`鼠标中心被遮挡或移出点仍在按钮上：${JSON.stringify({ hit, outside })}`);
    }
    return { viewport: [innerWidth, innerHeight] as [number, number], dpr: devicePixelRatio, plane, button, picture, hit, outside, backdrop };
  }, { button: componentSelector(ids.button), picture: componentSelector(ids.picture) });
}

export function inspectImageFrame(png: Buffer, layout: ImageFrameLayout, mode: ImageFrameMode) {
  const image = PNG.sync.read(png), nine = mode.endsWith('-nine'), { picture, plane } = layout;
  const scale = plane.width / 1280;
  const insetX = nine ? imageFrameBorder * scale / 2 : picture.width * .10;
  const insetY = nine ? imageFrameBorder * scale / 2 : picture.height * .10;
  const columns = [insetX, picture.width / 2, picture.width - insetX], rows = [insetY, picture.height / 2, picture.height - insetY];
  const pixel = (css: Point) => {
    const pixelX = Math.floor(css.x * image.width / layout.viewport[0]), pixelY = Math.floor(css.y * image.height / layout.viewport[1]);
    assert.ok(pixelX >= 2 && pixelY >= 2 && pixelX < image.width - 2 && pixelY < image.height - 2, `像素样区越界: ${pixelX}, ${pixelY}`);
    const colors = new Set<string>();
    for (let row = pixelY - 2; row <= pixelY + 2; row++) for (let column = pixelX - 2; column <= pixelX + 2; column++) {
      const start = 4 * (row * image.width + column);
      colors.add(image.data.toString('hex', start, start + 4));
    }
    return { css, x: pixelX, y: pixelY, colors: [...colors] };
  };
  const matches = (sample: ReturnType<typeof pixel>, rgb: readonly number[]) => sample.colors.every(color =>
    color.slice(6) === 'ff' && rgb.every((channel, index) => Math.abs(channel - parseInt(color.slice(index * 2, index * 2 + 2), 16)) <= 3));
  const probes = rows.flatMap((row, rowIndex) => columns.map((column, columnIndex) => ({ cell: rowIndex * 3 + columnIndex, sample: pixel({ x: picture.x + column, y: picture.y + row }) })));
  if (nine) for (const ratio of [.17, .83]) probes.push({ cell: 4, sample: pixel({ x: picture.x + picture.width * ratio, y: picture.y + picture.height / 2 }) });
  const backdrop = pixel(layout.backdrop), backdropColor = [1, 3, 5].map(offset => parseInt(imageFrameBackdrop.slice(offset, offset + 2), 16));
  const state = imageFrameStates.find(candidate => probes.every(({ cell, sample }) => matches(sample, imageFrameColor(candidate, cell))));
  return { state: state ?? (probes.every(({ sample }) => matches(sample, backdropColor)) ? 'blank' as const : 'incomplete' as const), backdropMatches: matches(backdrop, backdropColor), probes, backdrop, dimensions: [image.width, image.height] };
}

export function afterPreviewPaint(preview: Page) {
  return preview.evaluate(() => new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('预览未完成两帧绘制。')), 5000);
    requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(timeout); resolve(); }));
  }));
}

export async function imageFrameCapture(context: PagePresetsDesktopContext, preview: Page) {
  assert.ok(context.app.windows().includes(preview) && preview !== context.page && preview.url().endsWith('#ui-preview'), '仅为本轮独立预览取证。');
  for (const page of [context.page, preview]) assert.equal(path.relative(path.join(context.root, 'dist/index.html'), fileURLToPath(page.url())), '', '取证窗口必须加载当前开发构建。');
  await expect(context.page.locator('.project-title')).toHaveAttribute('title', context.projectFile);
  const native = await context.app.browserWindow(preview), url = preview.url();
  try {
    await native.evaluate(window => {
      window.setContentSize(1100, 790);
      window.webContents.setZoomFactor(1);
      window.webContents.setBackgroundThrottling(false);
      window.focus();
    });
  } catch (error) { await native.dispose(); throw error; }
  return {
    async sample(mode: ImageFrameMode, layout: ImageFrameLayout) {
      const frame = await native.evaluate(async (window, url) => {
        if (window.webContents.getURL() !== url) throw new Error('取证窗口地址已变化。');
        const start = Date.now(), png = (await window.webContents.capturePage()).toPNG().toString('base64');
        return { start, end: Date.now(), png };
      }, url);
      const png = Buffer.from(frame.png, 'base64');
      return { png, start: frame.start, end: frame.end, ...inspectImageFrame(png, layout, mode) };
    },
    dispose: () => native.dispose(),
  };
}

export async function gateColdImageFrames(context: PagePresetsDesktopContext) {
  const dir = path.dirname(context.projectFile), relative = path.relative(context.fixtureDirectory, dir);
  assert.ok(relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
  await plainDirectory(dir);
  const fixtures = [
    ...imageFrameModes.flatMap(mode => imageFrameStates.map(state => ({ id: `${mode}/${state}`, path: imageFrameAssetPath(mode, state), hold: state !== 'idle' }))),
    ...imageFrameSentinels.map(asset => ({ ...asset, hold: false })),
  ];
  const files = await Promise.all(fixtures.map(async fixture => {
    const file = path.join(dir, fixture.path);
    assert.ok((await fs.lstat(file)).isFile());
    const real = await fs.realpath(file);
    assert.equal(path.relative(file, real), '');
    return { id: fixture.id, file: real, hold: fixture.hold };
  }));
  await context.app.evaluate('void (globalThis.__name ??= value => value)');
  const gate = await context.app.evaluateHandle(({ app }, files) => {
    if (app.isPackaged) throw new Error('只允许在本轮隔离开发进程内延迟素材。');
    const io = (process.getBuiltinModule('node:fs') as typeof import('node:fs')).promises as { open: typeof import('node:fs/promises').open };
    const nativePath = process.getBuiltinModule('node:path') as typeof import('node:path');
    const normal = (file: string) => process.platform === 'win32' ? nativePath.normalize(file).toLowerCase() : nativePath.normalize(file);
    const original = io.open;
    const entries = files.map(file => ({ ...file, starts: [] as number[], opened: [] as number[], released: undefined as number | undefined, pending: [] as (() => void)[] }));
    const byPath = new Map(entries.map(entry => [normal(entry.file), entry]));
    const wrapped: typeof original = async (...arguments_) => {
      const [file] = arguments_, entry = typeof file === 'string' ? byPath.get(normal(file)) : undefined;
      if (!entry) return original(...arguments_);
      entry.starts.push(Date.now());
      if (entry.hold) await new Promise<void>(resolve => entry.pending.push(resolve));
      const handle = await original(...arguments_);
      entry.opened.push(Date.now());
      return handle;
    };
    io.open = wrapped;
    const allow = (entry: typeof entries[number]) => {
      if (!entry.hold) return;
      entry.hold = false;
      entry.released = Date.now();
      for (const resume of entry.pending.splice(0)) resume();
    };
    return {
      status: () => Object.fromEntries(entries.map(({ id, starts, opened, released, hold, pending }) => [id, { starts, opened, released, hold, pending: pending.length }])),
      release: (id: string) => {
        const entry = entries.find(entry => entry.id === id);
        if (!entry) throw new Error(`不存在的隔离素材 ${id}`);
        allow(entry);
      },
      restore: () => { for (const entry of entries) allow(entry); if (io.open === wrapped) io.open = original; },
    };
  }, files);
  return {
    status: () => gate.evaluate(gate => gate.status()),
    release: (mode: ImageFrameMode, state: ImageFrameState) => gate.evaluate((gate, id) => gate.release(id), `${mode}/${state}`),
    dispose: async () => { try { await gate.evaluate(gate => gate.restore()); } finally { await gate.dispose(); } },
  };
}

export async function watchImageFrameInputs(preview: Page) {
  const files = [...imageFrameModes.flatMap(mode => imageFrameStates.map(state => imageFrameAssetPath(mode, state))), ...imageFrameSentinels.map(asset => asset.path)];
  await preview.evaluate('void (globalThis.__name ??= value => value)');
  const tap = await preview.evaluateHandle(files => {
    const observed = new Set(files), original = HTMLImageElement.prototype.decode;
    const decodes: { asset: string; priority: string; started: number; decoded?: number; delivered?: number; ok?: boolean }[] = [];
    const held = new Map<string, (() => void)[]>();
    const pointer: { type: string; x: number; y: number; buttons: number; trusted: boolean; mouse: boolean; component?: string; at: number }[] = [];
    const types = ['pointermove', 'pointerdown', 'pointerup', 'pointercancel'];
    const listener = (event: Event) => {
      if (!(event instanceof PointerEvent) || !(event.target instanceof Element) || !event.target.closest('[aria-label="参数联动预演画面"]')) return;
      pointer.push({ type: event.type, x: event.clientX, y: event.clientY, buttons: event.buttons, trusted: event.isTrusted, mouse: event.pointerType === 'mouse',
        component: event.target.closest<HTMLElement>('[data-preview-component]')?.dataset.previewComponent, at: performance.now() });
    };
    const decode = function (this: HTMLImageElement) {
      const result = original.call(this), url = this.currentSrc || this.src;
      let asset: string;
      try {
        const source = new URL(url);
        if (source.protocol !== 'studio-asset:' || source.hostname !== 'project') return result;
        asset = decodeURIComponent(source.pathname.slice(1));
      } catch { return result; }
      if (!observed.has(asset)) return result;
      const entry: typeof decodes[number] = { asset, priority: this.fetchPriority, started: performance.now() };
      decodes.push(entry);
      return result.then(async () => {
        entry.ok = true; entry.decoded = performance.now();
        const pending = held.get(asset);
        if (pending) await new Promise<void>(resolve => pending.push(resolve));
        entry.delivered = performance.now();
      }, error => {
        entry.ok = false; entry.decoded = entry.delivered = performance.now();
        throw error;
      });
    };
    const release = (asset: string) => {
      const pending = held.get(asset);
      if (!pending) throw new Error(`没有暂挂解码 ${asset}`);
      held.delete(asset);
      for (const resume of pending) resume();
    };
    HTMLImageElement.prototype.decode = decode;
    for (const type of types) document.addEventListener(type, listener, true);
    return {
      snapshot: () => ({ decodes, pointer, at: performance.now(), epoch: performance.timeOrigin }),
      hold: (asset: string) => {
        if (!observed.has(asset) || held.has(asset)) throw new Error(`不能暂挂解码 ${asset}`);
        held.set(asset, []);
      },
      release,
      restore: () => {
        if (HTMLImageElement.prototype.decode === decode) HTMLImageElement.prototype.decode = original;
        for (const asset of held.keys()) release(asset);
        for (const type of types) document.removeEventListener(type, listener, true);
      },
    };
  }, files);
  const requests: { asset: string; started: number }[] = [];
  const observed = new Set(files);
  const onRequest = (request: { url(): string }) => {
    const source = new URL(request.url());
    if (source.protocol !== 'studio-asset:' || source.hostname !== 'project') return;
    const asset = decodeURIComponent(source.pathname.slice(1));
    if (observed.has(asset)) requests.push({ asset, started: Date.now() });
  };
  preview.on('request', onRequest);
  return {
    snapshot: () => tap.evaluate(tap => tap.snapshot()),
    requests: () => [...requests],
    hold: (mode: ImageFrameMode, state: ImageFrameState) => tap.evaluate((tap, asset) => tap.hold(asset), imageFrameAssetPath(mode, state)),
    release: (mode: ImageFrameMode, state: ImageFrameState) => tap.evaluate((tap, asset) => tap.release(asset), imageFrameAssetPath(mode, state)),
    dispose: async () => {
      preview.off('request', onRequest);
      try { await tap.evaluate(tap => tap.restore()); } finally { await tap.dispose(); }
    },
  };
}
