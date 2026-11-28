import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type CDPSession, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { armRawRipple, matchesPausedRipple, readRipple, startRippleProof, stopRippleProof, switchRippleFullscreen, takeRawRipple, verifyRippleSize } from './chapter-ripple-proof';

const stageSelector = '[data-dock-panel="preview"] .preview-stage-viewport';
const glyphSelector = 'circle[data-glyph-particle],canvas[data-glyph-batch][data-glyph-count]';
const round = (value: number) => Math.round(value * 10000) / 10000;
type PoseWindow = Window & { chapterPoseGate?: { restore(): void; settle(): Promise<void>; held(): number } };

async function state(page: Page) {
  return page.evaluate(({ stageSelector, glyphSelector }) => {
    const stage = document.querySelector(stageSelector)!, box = stage.getBoundingClientRect();
    const circles: Record<string, number> = {}, batches: Record<string, number> = {}, counts: number[] = [];
    for (const node of stage.querySelectorAll(glyphSelector)) {
      const layer = node.closest('svg[data-visual-instance]')?.getAttribute('data-visual-instance') ?? '';
      if (node instanceof HTMLCanvasElement) {
        const count = Number(node.dataset.glyphCount); counts.push(count);
        if (count > 0) batches[layer] = (batches[layer] ?? 0) + count;
      } else circles[layer] = (circles[layer] ?? 0) + 1;
    }
    return { playing: !!document.querySelector('[data-dock-panel="preview"] [aria-label="暂停预览"]'), clock: document.querySelector('[data-dock-panel="preview"] [aria-label="当前预览时间"]')?.textContent, head: document.querySelector('[role="slider"][aria-label="时间轴播放头"]')?.getAttribute('aria-valuenow'),
      circles, batches, counts, bounds: { x: box.x + scrollX, y: box.y + scrollY, width: box.width, height: box.height, scale: 1 }, held: (window as PoseWindow).chapterPoseGate?.held() ?? 0 };
  }, { stageSelector, glyphSelector });
}

async function failedBatchProbe(page: Page) {
  const observed = await state(page);
  const physical = await page.evaluate(stageSelector => {
    const stage = document.querySelector(stageSelector)!;
    const transform = (node: Element) => {
      const matrix = node.closest<SVGGElement>('g')?.getScreenCTM();
      return matrix ? { a: matrix.a, b: matrix.b, c: matrix.c, d: matrix.d, e: matrix.e, f: matrix.f,
        is2D: matrix.is2D ?? null, m14: matrix.m14 ?? null, m24: matrix.m24 ?? null, m34: matrix.m34 ?? null, m44: matrix.m44 ?? null } : null;
    };
    const layerId = (node: Element) => node.closest('svg[data-visual-instance]')?.getAttribute('data-visual-instance') ?? null;
    const circleLayers = new Map<string | null, { count: number; matrix: ReturnType<typeof transform> }>();
    for (const circle of stage.querySelectorAll('circle[data-glyph-particle]')) {
      const key = layerId(circle); if (!circleLayers.has(key)) circleLayers.set(key, { count: 0, matrix: transform(circle) });
      circleLayers.get(key)!.count++;
    }
    return { devicePixelRatio: window.devicePixelRatio, phase: stage.closest('[data-preview-phase]')?.getAttribute('data-preview-phase') ?? null,
      circleLayers: [...circleLayers].map(([layer, info]) => ({ layer, ...info })), canvases: [...stage.querySelectorAll('canvas')].map(canvas => {
        const foreign = canvas.closest('foreignObject'), bounds = canvas.getBoundingClientRect();
        const context = canvas.getContext('2d') ?? (canvas.closest('[data-ripple-ready]') ? canvas.getContext('webgl') : null);
        return { layer: layerId(canvas), batch: canvas.getAttribute('data-glyph-batch'), count: canvas.getAttribute('data-glyph-count'), label: canvas.getAttribute('aria-label'),
          size: [canvas.width, canvas.height], shown: [bounds.width, bounds.height], foreignDisplay: foreign ? getComputedStyle(foreign).display : null,
          foreignDisplayAttr: foreign?.getAttribute('display') ?? null, matrix: transform(canvas), context: context?.constructor.name ?? null,
          typeofIsContextLost: typeof context?.isContextLost, lost: typeof context?.isContextLost === 'function' ? context.isContextLost() : null };
      }) };
  }, stageSelector);
  return { observed, ...physical };
}

async function settle(page: Page) {
  await page.evaluate(async () => {
    const gate = (window as PoseWindow).chapterPoseGate;
    if (gate) await gate.settle(); else await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
}

async function freezeAndPlay(page: Page) {
  await page.evaluate(() => {
    const host = window as PoseWindow, nativeFrame = window.requestAnimationFrame, nativeCancel = window.cancelAnimationFrame;
    const callbacks = new Map<number, FrameRequestCallback>(); let counter = 0;
    const button = document.querySelector<HTMLButtonElement>('[data-dock-panel="preview"] button[aria-label="播放预览"]');
    if (host.chapterPoseGate || !button || button.disabled) throw new Error('Unexpected playback state before frame gate');
    host.chapterPoseGate = {
      settle: () => new Promise<void>(resolve => nativeFrame.call(window, () => nativeFrame.call(window, () => resolve()))),
      held: () => counter,
      restore: () => {
        window.requestAnimationFrame = nativeFrame; window.cancelAnimationFrame = nativeCancel;
        for (const callback of callbacks.values()) nativeFrame.call(window, callback);
        delete host.chapterPoseGate;
      },
    };
    window.requestAnimationFrame = callback => { const id = -(++counter); callbacks.set(id, callback); return id; };
    window.cancelAnimationFrame = id => { if (id < 0) callbacks.delete(id); else nativeCancel.call(window, id); };
    button.click();
  });
}

async function capture(session: CDPSession, clip: Awaited<ReturnType<typeof state>>['bounds']) {
  const result = await session.send('Page.captureScreenshot', { format: 'png', fromSurface: true, clip });
  return Buffer.from(result.data, 'base64');
}

async function windowStage(page: Page, session: CDPSession, clip: Awaited<ReturnType<typeof state>>['bounds']) {
  const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, x: scrollX, y: scrollY, dpr: devicePixelRatio }));
  const { data } = await session.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
  const windowPixels = PNG.sync.read(Buffer.from(data, 'base64')), ratio = viewport.dpr;
  assert.ok(Math.abs(windowPixels.width - viewport.width * ratio) < 2 && Math.abs(windowPixels.height - viewport.height * ratio) < 2, '整窗截图必须使用实际显示器物理像素');
  const inset = 2, left = Math.ceil((clip.x - viewport.x) * ratio) + inset, top = Math.ceil((clip.y - viewport.y) * ratio) + inset;
  const width = Math.floor((clip.x - viewport.x + clip.width) * ratio) - inset - left, height = Math.floor((clip.y - viewport.y + clip.height) * ratio) - inset - top;
  const stage = new PNG({ width, height }); PNG.bitblt(windowPixels, stage, left, top, width, height, 0, 0); return PNG.sync.write(stage);
}

async function framePair(page: Page, session: CDPSession, clip: Awaited<ReturnType<typeof state>>['bounds']) {
  await settle(page);
  const hide = () => page.evaluate(({ stageSelector, glyphSelector }) => {
    const sheet = document.createElement('style'); sheet.id = 'vns-probe-hide-glyphs';
    sheet.textContent = `${stageSelector} :is(${glyphSelector}) { visibility: hidden !important; }`; document.head.append(sheet);
    const node = document.querySelector(stageSelector)?.querySelector(glyphSelector);
    if (!node || getComputedStyle(node).visibility !== 'hidden') throw new Error('Could not isolate particle foreground');
  }, { stageSelector, glyphSelector });
  const show = () => page.evaluate(() => document.getElementById('vns-probe-hide-glyphs')?.remove());
  try {
    for (let attempt = 1; ; attempt++) {
      await hide(); await settle(page); const hiddenBefore = await capture(session, clip);
      await show(); await settle(page); const visible = await capture(session, clip);
      await hide(); await settle(page); const hidden = await capture(session, clip);
      const stable = hiddenBefore.equals(hidden) || PNG.sync.read(hiddenBefore).data.equals(PNG.sync.read(hidden).data);
      if (stable || attempt === 3) return { visible, hidden, hiddenBefore };
      console.log('静止底图两次采样不同，重新采集整组前景和底图：' + attempt);
      await show(); await settle(page);
    }
  } finally {
    await show(); await settle(page);
  }
}

async function solidFrame(page: Page, session: CDPSession, clip: Awaited<ReturnType<typeof state>>['bounds']) {
  try {
    await page.evaluate(({ stageSelector, glyphSelector }) => {
      const stage = document.querySelector(stageSelector)!, keep = new Set<Element>([stage]);
      for (const particle of stage.querySelectorAll(glyphSelector)) {
        for (let node: Element | null = particle; node && !keep.has(node); node = node.parentElement) keep.add(node);
      }
      for (const node of keep) for (const child of node.children) if (!keep.has(child) && !['defs', 'style'].includes(child.localName)) child.setAttribute('data-hide-for-glyph-proof', '');
      const style = document.createElement('style'); style.id = 'vns-probe-glyph-solid';
      style.textContent = `${stageSelector}, ${stageSelector} .text-stage { background: rgb(32,32,32) !important; } ${stageSelector} [data-hide-for-glyph-proof] { visibility: hidden !important; }`;
      document.head.append(style);
    }, { stageSelector, glyphSelector });
    return await framePair(page, session, clip);
  } finally {
    await page.evaluate(() => { document.getElementById('vns-probe-glyph-solid')?.remove(); document.querySelectorAll('[data-hide-for-glyph-proof]').forEach(item => item.removeAttribute('data-hide-for-glyph-proof')); });
    await settle(page);
  }
}

async function particleBounds(page: Page) {
  return page.evaluate(stageSelector => {
    const stage = document.querySelector(stageSelector)!, bounds = stage.getBoundingClientRect();
    return [...stage.querySelectorAll('circle[data-glyph-particle]')].map(circle => {
      const box = circle.getBoundingClientRect(); return [box.left - bounds.left, box.top - bounds.top, box.right - bounds.left, box.bottom - bounds.top];
    });
  }, stageSelector);
}

async function poseHash(page: Page) {
  const geometry = await page.evaluate(stageSelector => {
    const stage = document.querySelector(stageSelector)!;
    return [...stage.querySelectorAll<SVGSVGElement>('svg[data-visual-instance]')].map(svg => {
      const group = svg.querySelector<SVGGElement>(':scope > g > g'), transform = group?.getScreenCTM();
      return { layer: svg.getAttribute('data-visual-instance'), transform: transform ? [transform.a, transform.b, transform.c, transform.d, transform.e, transform.f] : [], opacity: group?.getAttribute('opacity'),
        circles: [...svg.querySelectorAll('circle[data-glyph-particle]')].map(circle => ['cx', 'cy', 'r', 'opacity'].map(key => circle.getAttribute(key))) };
    });
  }, stageSelector);
  return createHash('sha256').update(JSON.stringify(geometry)).digest('hex');
}

function particleSupport(boxes: number[][], width: number, height: number, cssWidth: number, cssHeight: number) {
  const support = new Uint8Array(width * height); let inside = 0, invalid = 0;
  for (const [left, top, right, bottom] of boxes) {
    if (![left, top, right, bottom].every(Number.isFinite) || right <= left || bottom <= top) { invalid++; continue; }
    if (right <= 0 || left >= cssWidth || bottom <= 0 || top >= cssHeight) continue;
    inside++;
    const startX = Math.max(0, Math.floor(left * width / cssWidth) - 2), endX = Math.min(width, Math.ceil(right * width / cssWidth) + 2);
    for (let row = Math.max(0, Math.floor(top * height / cssHeight) - 2); row < Math.min(height, Math.ceil(bottom * height / cssHeight) + 2); row++) support.fill(1, row * width + startX, row * width + endX);
  }
  return { support, inside, invalid, total: boxes.length };
}

function deltaStats(first: Buffer, second: Buffer) {
  const image = PNG.sync.read(first), other = PNG.sync.read(second); assert.equal(image.width, other.width); assert.equal(image.height, other.height);
  let energy = 0, max = 0, changed = 0;
  for (let offset = 0; offset < image.data.length; offset += 4) {
    let delta = 0; for (let channel = 0; channel < 3; channel++) { const gap = Math.abs(image.data[offset + channel] - other.data[offset + channel]); delta += gap; max = Math.max(max, gap); }
    if (delta) changed++; energy += delta;
  }
  return { energy, max, changed, mae: round(energy / (3 * image.width * image.height)) };
}

async function rippleAtSize(page: Page, playing: boolean, reference?: Awaited<ReturnType<typeof readRipple>>) {
  await expect.poll(async () => {
    try { verifyRippleSize(await readRipple(page), playing, reference); return 'ok'; } catch (error) { return String(error); }
  }, { timeout: 8000 }).toBe('ok');
  return readRipple(page);
}

async function clickFrozenTransport(page: Page, label: string) {
  await page.evaluate(label => {
    const button = document.querySelector<HTMLButtonElement>(`[data-dock-panel="preview"] button[aria-label="${label}"]`);
    if (!button || button.disabled) throw new Error('Missing frozen-frame playback control: ' + label); button.click();
  }, label);
  await settle(page);
}

async function checkFullscreenRipple(page: Page, session: CDPSession, output: string, seconds: number, original: Awaited<ReturnType<typeof state>>, windowed: Awaited<ReturnType<typeof readRipple>>) {
  try {
    await switchRippleFullscreen(page, session, true); await settle(page);
    const enlarged = await rippleAtSize(page, true, windowed), current = await state(page);
    assert.ok(enlarged.inFullscreen && current.playing && current.head === original.head && current.clock === original.clock);
    assert.ok(enlarged.buffer[0] * enlarged.buffer[1] > windowed.buffer[0] * windowed.buffer[1] * 1.05, '放大后的实际画布必须使用更大的播放缓冲');
    const playing = await framePair(page, session, current.bounds);
    await clickFrozenTransport(page, '暂停预览');
    const fullPaused = await rippleAtSize(page, false, enlarged), stopped = await state(page);
    assert.ok(!stopped.playing && stopped.head === original.head && stopped.clock === original.clock); assert.deepEqual(stopped.bounds, current.bounds);
    const paused = await framePair(page, session, current.bounds);
    const fullScene = deltaStats(playing.visible, paused.visible), background = deltaStats(playing.hidden, paused.hidden);
    const names = { play: `ripple-fullscreen-${seconds}s-play.png`, pause: `ripple-fullscreen-${seconds}s-pause.png` };
    await Promise.all([fs.writeFile(path.join(output, names.play), playing.visible), fs.writeFile(path.join(output, names.pause), paused.visible)]);
    if (fullScene.mae > .6 || background.mae > .6) {
      await Promise.all([fs.writeFile(path.join(output, `ripple-fullscreen-${seconds}s-play-background.png`), playing.hidden), fs.writeFile(path.join(output, `ripple-fullscreen-${seconds}s-pause-background.png`), paused.hidden)]);
      assert.fail('全屏同帧全景或背景超出原 RGB 误差门槛：' + JSON.stringify({ fullScene, background }));
    }
    await clickFrozenTransport(page, '播放预览'); await rippleAtSize(page, true, enlarged);
    await switchRippleFullscreen(page, session, false); await settle(page);
    await expect.poll(async () => (await state(page)).bounds, { timeout: 8000 }).toEqual(original.bounds);
    const returned = await rippleAtSize(page, true, windowed); assert.deepEqual(returned.buffer, windowed.buffer);
    return { enlarged, fullPaused, returned, fullScene, background, names };
  } finally {
    if (await page.evaluate(() => !!document.fullscreenElement)) { await switchRippleFullscreen(page, session, false); await settle(page); }
  }
}

function solidProof(hidden: Buffer) {
  const image = PNG.sync.read(hidden); let pixels = 0, wrong = 0;
  for (let row = 2; row < image.height - 2; row++) for (let column = 2; column < image.width - 2; column++) {
    pixels++; const offset = (row * image.width + column) * 4;
    if ([0, 1, 2].some(channel => image.data[offset + channel] !== 32)) wrong++;
  }
  return { pixels, wrong };
}

function foreground(pair: { visible: Buffer; hidden: Buffer }, support?: Uint8Array) {
  const visible = PNG.sync.read(pair.visible), hidden = PNG.sync.read(pair.hidden), { width, height } = visible;
  assert.equal(width, hidden.width); assert.equal(height, hidden.height);
  const size = width * height, channels = new Int16Array(size * 3), mask = new Uint8Array(size), tiles = new Float64Array(48);
  let energy = 0, massX = 0, massY = 0, pixels = 0;
  for (let index = 0; index < size; index++) {
    if (support && !support[index]) continue;
    const horizontal = index % width, vertical = Math.floor(index / width); let weight = 0;
    for (let channel = 0; channel < 3; channel++) {
      const delta = visible.data[index * 4 + channel] - hidden.data[index * 4 + channel]; channels[index * 3 + channel] = delta;
      weight += Math.abs(delta); if (Math.abs(delta) >= 3) mask[index] = 1;
    }
    if (mask[index]) pixels++;
    energy += weight; massX += weight * horizontal; massY += weight * vertical;
    tiles[Math.floor(vertical * 6 / height) * 8 + Math.floor(horizontal * 8 / width)] += weight;
  }
  return { width, height, channels, mask, tiles, pixels, energy, center: [massX / Math.max(1, energy), massY / Math.max(1, energy)] };
}

function overlap(reference: Uint8Array, candidate: Uint8Array, width: number, height: number) {
  let covered = 0;
  for (let index = 0; index < reference.length; index++) {
    if (!reference[index]) continue;
    const horizontal = index % width, vertical = Math.floor(index / width); let found = false;
    for (let row = Math.max(0, vertical - 1); row <= Math.min(height - 1, vertical + 1) && !found; row++) {
      for (let column = Math.max(0, horizontal - 1); column <= Math.min(width - 1, horizontal + 1); column++) if (candidate[row * width + column]) { found = true; break; }
    }
    if (found) covered++;
  }
  return covered;
}

function clipFringe(control: { visible: Buffer; hidden: Buffer }, restored: { visible: Buffer; hidden: Buffer }) {
  const visible = PNG.sync.read(control.visible), hidden = PNG.sync.read(control.hidden), actual = PNG.sync.read(restored.visible), base = PNG.sync.read(restored.hidden);
  const size = visible.width * visible.height, changed = new Uint8Array(size), foreground = new Uint8Array(size);
  const backgroundSites: { x: number; y: number; delta: number[] }[] = []; let count = 0;
  for (let index = 0; index < size; index++) {
    let backgroundChanged = false;
    for (let channel = 0; channel < 3; channel++) {
      const offset = index * 4 + channel;
      if (visible.data[offset] !== hidden.data[offset]) foreground[index] = 1;
      if (visible.data[offset] - hidden.data[offset] !== actual.data[offset] - base.data[offset]) changed[index] = 1;
      if (hidden.data[offset] !== base.data[offset]) backgroundChanged = true;
    }
    if (backgroundChanged && backgroundSites.length < 8) backgroundSites.push({ x: index % visible.width, y: Math.floor(index / visible.width), delta: [0, 1, 2].map(channel => base.data[index * 4 + channel] - hidden.data[index * 4 + channel]) });
    count += changed[index];
  }
  return { count, ratio: count / size, outsideGlyphsAndOnePixel: count - overlap(changed, foreground, visible.width, visible.height), backgroundSites };
}

function compare(reference: ReturnType<typeof foreground>, candidate: ReturnType<typeof foreground>) {
  const { width, height } = reference; assert.equal(width, candidate.width); assert.equal(height, candidate.height);
  const blockColumns = Math.ceil(width / 3), blockErrors = new Int32Array(blockColumns * Math.ceil(height / 3) * 3);
  let absoluteError = 0, maskError = 0, union = 0;
  for (let index = 0; index < reference.mask.length; index++) {
    const inMask = reference.mask[index] || candidate.mask[index]; if (inMask) union++;
    const cell = Math.floor(Math.floor(index / width) / 3) * blockColumns + Math.floor((index % width) / 3);
    for (let channel = 0; channel < 3; channel++) {
      const difference = reference.channels[index * 3 + channel] - candidate.channels[index * 3 + channel];
      blockErrors[cell * 3 + channel] += difference; absoluteError += Math.abs(difference); if (inMask) maskError += Math.abs(difference);
    }
  }
  const referenceEnergy = Math.max(1, reference.energy), candidateEnergy = Math.max(1, candidate.energy);
  const energyRatio = candidate.energy / referenceEnergy, foregroundRelativeL1 = absoluteError / referenceEnergy, activePixelRgbMae = maskError / Math.max(1, union * 3);
  const blockRelativeL1 = blockErrors.reduce((sum, value) => sum + Math.abs(value), 0) / referenceEnergy;
  const recall = overlap(reference.mask, candidate.mask, width, height) / Math.max(1, reference.pixels), precision = overlap(candidate.mask, reference.mask, width, height) / Math.max(1, candidate.pixels);
  const tileDistance = reference.tiles.reduce((sum, value, index) => sum + Math.abs(value / referenceEnergy - candidate.tiles[index] / candidateEnergy), 0) / 2;
  const centerDistance = Math.hypot(reference.center[0] - candidate.center[0], reference.center[1] - candidate.center[1]);
  const checks = { nonEmpty: reference.pixels >= 16 && candidate.pixels >= 16 && reference.energy >= 300 && candidate.energy >= 300, energy: energyRatio >= .75 && energyRatio <= 1.25,
    coverage: recall >= .85 && precision >= .85, position: tileDistance <= .13 && centerDistance <= Math.max(3, .005 * Math.hypot(width, height)),
    pixelError: foregroundRelativeL1 <= .62 && activePixelRgbMae <= 24 && blockRelativeL1 <= .3 };
  return { size: [width, height], referencePixels: reference.pixels, batchPixels: candidate.pixels, referenceEnergy: reference.energy, batchEnergy: candidate.energy,
    referenceCenter: reference.center.map(round), batchCenter: candidate.center.map(round), centerDistance: round(centerDistance), tileDistance: round(tileDistance),
    energyRatio: round(energyRatio), recallWithinOnePixel: round(recall), precisionWithinOnePixel: round(precision), foregroundRelativeL1: round(foregroundRelativeL1), activePixelRgbMae: round(activePixelRgbMae), blockRelativeL1: round(blockRelativeL1), checks };
}

export async function verifyBatchPose(page: Page, session: CDPSession, output: string, seconds: number) {
  const head = page.getByRole('slider', { name: '时间轴播放头', exact: true });
  const whole = Math.floor(seconds); await head.press('Home'); for (let index = 0; index < whole; index++) await head.press('Shift+ArrowRight');
  for (let index = 0; index < Math.round((seconds - whole) / .05); index++) await head.press('ArrowRight');
  await expect(head).toHaveAttribute('aria-valuenow', String(seconds)); await expect(page.getByLabel('当前预览时间', { exact: true })).toHaveText(`00:0${seconds.toFixed(2)}`);
  await expect.poll(() => page.locator(`${stageSelector} circle[data-glyph-particle]`).count()).toBeGreaterThan(0);
  await page.evaluate(() => document.fonts.ready.then(() => undefined)); await settle(page);
  const before = await state(page); assert.equal(before.playing, false); assert.equal(before.counts.length, 0); assert.ok(!('' in before.circles));
  const boxes = await particleBounds(page); assert.equal(boxes.length, Object.values(before.circles).reduce((sum, count) => sum + count, 0));
  const svg = await framePair(page, session, before.bounds), solidSvg = await solidFrame(page, session, before.bounds);
  let batch: typeof svg | undefined, solidBatch: typeof svg | undefined;
  await startRippleProof(page);
  try {
    const pausedRipple = await rippleAtSize(page, false);
    let rawOriginal: Awaited<ReturnType<typeof takeRawRipple>> | undefined, nativeOriginal: Buffer | undefined;
    if (seconds === 3.25) {
      await head.press('ArrowLeft'); await expect(head).toHaveAttribute('aria-valuenow', '3.2'); await armRawRipple(page, seconds);
      await head.press('ArrowRight'); await expect(head).toHaveAttribute('aria-valuenow', String(seconds)); rawOriginal = await takeRawRipple(page);
      await settle(page); nativeOriginal = await windowStage(page, session, before.bounds);
    }
    await freezeAndPlay(page); await settle(page);
    const during = await state(page); assert.equal(during.playing, true); assert.ok(during.held > 0); assert.equal(during.head, before.head); assert.equal(during.clock, before.clock); assert.deepEqual(during.bounds, before.bounds);
    assert.ok(during.counts.length > 0 && during.counts.every(value => Number.isInteger(value) && value >= 0)); assert.deepEqual(during.circles, {}); assert.deepEqual(during.batches, before.circles, '每个发射器的播放粒子数必须等于原 SVG 明细');
    const playingRipple = await rippleAtSize(page, true, pausedRipple);
    assert.ok(playingRipple.buffer[0] * playingRipple.buffer[1] < pausedRipple.buffer[0] * pausedRipple.buffer[1], '窗口内实际播放波纹缓冲应小于原姿态缓冲');
    batch = await framePair(page, session, before.bounds); solidBatch = await solidFrame(page, session, before.bounds); const after = await state(page);
    assert.equal(after.playing, true); assert.equal(after.head, before.head); assert.equal(after.clock, before.clock); assert.deepEqual(after.batches, before.circles);
    const reference = foreground(svg), candidate = foreground(batch);
    const { support, inside, invalid, total } = particleSupport(boxes, reference.width, reference.height, before.bounds.width, before.bounds.height);
    const maskedSvg = foreground(svg, support), maskedBatch = foreground(batch, support);
    const metrics = compare(reference, candidate), region = compare(maskedSvg, maskedBatch), isolated = compare(foreground(solidSvg), foreground(solidBatch));
    const background = { svgRepeat: deltaStats(svg.hiddenBefore, svg.hidden), batchRepeat: deltaStats(batch.hiddenBefore, batch.hidden), between: deltaStats(svg.hidden, batch.hidden), visible: deltaStats(svg.visible, batch.visible),
      solidSvgRepeat: deltaStats(solidSvg.hiddenBefore, solidSvg.hidden), solidBatchRepeat: deltaStats(solidBatch.hiddenBefore, solidBatch.hidden), solidBetween: deltaStats(solidSvg.hidden, solidBatch.hidden), purity: [solidProof(solidSvg.hidden), solidProof(solidBatch.hidden)],
      outsideBoxSvgEnergy: reference.energy - maskedSvg.energy, outsideBoxBatchEnergy: candidate.energy - maskedBatch.energy,
      outsideBoxSvgPixels: reference.pixels - maskedSvg.pixels, outsideBoxBatchPixels: candidate.pixels - maskedBatch.pixels };
    const offscreen = seconds === 5 && total > 0 && inside === 0 && invalid === 0;
    const emptyBuffers = offscreen ? await page.locator(`${stageSelector} canvas[data-glyph-batch]`).evaluateAll(nodes => nodes.map(node => {
      const canvas = node as HTMLCanvasElement, context = canvas.getContext('2d');
      return { width: canvas.width, height: canvas.height, pixel: context && canvas.width === 1 && canvas.height === 1 ? Array.from(context.getImageData(0, 0, 1, 1).data) : null };
    })) : undefined;
    const offscreenScene = offscreen ? [deltaStats(svg.visible, svg.hidden), deltaStats(batch.visible, batch.hidden)] : undefined;
    const emptyForeground = !!emptyBuffers && emptyBuffers.length === during.counts.length && emptyBuffers.every(buffer => buffer.pixel?.every(channel => channel === 0)) &&
      isolated.referenceEnergy === 0 && isolated.batchEnergy === 0 && !!offscreenScene && offscreenScene.every(delta => delta.max <= 1 && delta.mae <= .005);
    const passes = (values: Record<string, boolean>) => Object.values(values).every(Boolean);
    const stableBase = !background.svgRepeat.energy && !background.batchRepeat.energy && background.between.mae <= .6;
    const isolatedPositionDifference = stableBase && background.outsideBoxSvgEnergy === 0 && background.outsideBoxBatchEnergy > 0 && background.outsideBoxBatchPixels <= candidate.pixels * .005 && Object.entries(metrics.checks).every(([key, value]) => key === 'position' || value);
    const checks = { geometry: total > 0 && !invalid && (offscreen || inside > 0), dense: seconds !== 3.25 || Object.values(before.circles).every(count => count === 200),
      solidBackground: background.purity.every(proof => proof.wrong === 0) && !background.solidSvgRepeat.energy && !background.solidBatchRepeat.energy && !background.solidBetween.energy,
      fullScene: background.visible.mae <= .6 && background.between.mae <= .6,
      foreground: offscreen ? emptyForeground && stableBase : passes(isolated.checks) && passes(region.checks) && (passes(metrics.checks) || isolatedPositionDifference) };
    const names = { svg: `glyph-${seconds}s-svg.png`, batch: `glyph-${seconds}s-canvas.png`, metrics: `glyph-${seconds}s.json` };
    assert.ok(passes(checks), '同一姿态的粒子前景与暂停 SVG 不符：' + JSON.stringify({ checks, metrics, region, isolated, background }));
    let native: { frame: typeof svg; viewport: Buffer; raw: Awaited<ReturnType<typeof takeRawRipple>>; geometry: string } | undefined;
    if (seconds === 3.25) {
      await armRawRipple(page, seconds); await clickFrozenTransport(page, '暂停预览');
      const rawInPlace = await takeRawRipple(page), inPlace = await framePair(page, session, before.bounds), viewport = await windowStage(page, session, before.bounds);
      const inPlaceRgb = { full: deltaStats(svg.visible, inPlace.visible), background: deltaStats(svg.hidden, inPlace.hidden), viewport: deltaStats(nativeOriginal!, viewport) };
      await fs.writeFile(path.join(output, `ripple-${seconds}s-in-place.json`), JSON.stringify({ rawInPlace, rawOriginal, inPlaceRgb }, null, 2));
      assert.ok(rawOriginal && matchesPausedRipple(rawInPlace, rawOriginal), JSON.stringify(rawInPlace)); assert.ok(!inPlaceRgb.full.energy && !inPlaceRgb.background.energy, '未切全屏的同姿态播放→暂停必须逐像素相同：' + JSON.stringify(inPlaceRgb));
      try {
        await switchRippleFullscreen(page, session, true); await settle(page); await rippleAtSize(page, false, pausedRipple);
        await armRawRipple(page, seconds); await switchRippleFullscreen(page, session, false); await settle(page);
        await expect.poll(async () => (await state(page)).bounds).toEqual(before.bounds);
        await rippleAtSize(page, false, pausedRipple);
        const paused = await state(page); assert.ok(!paused.playing && paused.head === before.head && paused.clock === before.clock); assert.deepEqual(paused.circles, before.circles);
        native = { raw: await takeRawRipple(page), frame: await framePair(page, session, before.bounds), viewport: await windowStage(page, session, before.bounds), geometry: await poseHash(page) };
      } finally { if (await page.evaluate(() => !!document.fullscreenElement)) { await switchRippleFullscreen(page, session, false); await settle(page); } }
      const control = { rawOriginal, nativeRaw: native.raw, inPlaceRgb, clippedFull: deltaStats(svg.visible, native.frame.visible), clippedBackground: deltaStats(svg.hidden, native.frame.hidden), wholeViewport: deltaStats(nativeOriginal!, native.viewport) };
      await fs.writeFile(path.join(output, `ripple-${seconds}s-native-control.json`), JSON.stringify(control, null, 2));
      assert.ok(matchesPausedRipple(native.raw, rawOriginal), '只切全屏的基准缓冲偏差超出单灰阶量化容差：' + JSON.stringify(native.raw));
      await clickFrozenTransport(page, '播放预览'); await rippleAtSize(page, true, pausedRipple);
    }
    const fullscreen = seconds === 3.25 ? await checkFullscreenRipple(page, session, output, seconds, before, playingRipple) : undefined;
    if (seconds === 3.25) await armRawRipple(page, seconds);
    await clickFrozenTransport(page, '暂停预览');
    const restored = await rippleAtSize(page, false, pausedRipple); assert.deepEqual(restored.buffer, pausedRipple.buffer);
    const restoredState = await state(page); assert.ok(!restoredState.playing && restoredState.head === before.head && restoredState.clock === before.clock); assert.deepEqual(restoredState.bounds, before.bounds);
    const restoredFrame = await framePair(page, session, before.bounds), expected = native?.frame ?? svg;
    const restoredRgb = { full: deltaStats(expected.visible, restoredFrame.visible), background: deltaStats(expected.hidden, restoredFrame.hidden) };
    const restoredViewport = native ? await windowStage(page, session, before.bounds) : undefined;
    const viewportDelta = native && restoredViewport ? deltaStats(native.viewport, restoredViewport) : undefined;
    const rawRestored = seconds === 3.25 ? await takeRawRipple(page) : undefined;
    const restoredGeometry = native ? await poseHash(page) : undefined, fringe = native ? clipFringe(native.frame, restoredFrame) : undefined;
    const screenNoise = (delta: ReturnType<typeof deltaStats>) => delta.max <= 1 && delta.changed <= 8;
    const repeat = native ? { control: deltaStats(native.frame.hiddenBefore, native.frame.hidden), restored: deltaStats(restoredFrame.hiddenBefore, restoredFrame.hidden) } : undefined;
    const screenMatches = !!viewportDelta && screenNoise(viewportDelta) && screenNoise(restoredRgb.background) && !!repeat && screenNoise(repeat.control) && screenNoise(repeat.restored);
    const clippedOnly = !!native && screenMatches && native.geometry === restoredGeometry && restoredRgb.full.max <= 3 && restoredRgb.full.mae <= .01 && !!fringe && fringe.ratio <= .01 && fringe.outsideGlyphsAndOnePixel === 0;
    if (seconds === 3.25) {
      const nativeProof = { initial: rawOriginal, neverPlayedRoundTrip: native?.raw, playedRoundTrip: rawRestored, originalToRestored: { full: deltaStats(svg.visible, restoredFrame.visible), background: deltaStats(svg.hidden, restoredFrame.hidden), nativeViewport: deltaStats(nativeOriginal!, restoredViewport!) }, expectedControlToRestored: { ...restoredRgb, nativeViewport: viewportDelta, nativeGeometry: native?.geometry, restoredGeometry, repeat, screenMatches, clipFringe: fringe, clippedOnly } };
      await fs.writeFile(path.join(output, `ripple-${seconds}s-restore-proof.json`), JSON.stringify(nativeProof, null, 2));
      assert.ok(rawOriginal && rawRestored && matchesPausedRipple(rawRestored, rawOriginal), '全屏往返原始缓冲不得超出与始终暂停对照相同的单灰阶量化容差：' + JSON.stringify(rawRestored));
    }
    if (native ? !clippedOnly : restoredRgb.full.energy || restoredRgb.background.energy) {
      await Promise.all([fs.writeFile(path.join(output, `ripple-${seconds}s-restored.png`), restoredFrame.visible), fs.writeFile(path.join(output, `ripple-${seconds}s-restored-background.png`), restoredFrame.hidden)]);
      if (native) await Promise.all([fs.writeFile(path.join(output, `ripple-${seconds}s-control-background.png`), native.frame.hidden), fs.writeFile(path.join(output, `ripple-${seconds}s-control.png`), native.frame.visible), fs.writeFile(path.join(output, `ripple-${seconds}s-control-viewport.png`), native.viewport), fs.writeFile(path.join(output, `ripple-${seconds}s-restored-viewport.png`), restoredViewport!)]);
      assert.fail('同一屏幕状态和精确时间的暂停画面必须逐像素恢复：' + JSON.stringify({ ...restoredRgb, viewportDelta }));
    }
    const report = { seconds, names, byEmitter: before.circles, batchCounts: during.counts, offscreen, emptyBuffers, offscreenScene, geometry: { total, inside, invalid }, metrics, region, isolated, background, checks,
      ripple: { paused: pausedRipple, playing: playingRipple, restored, restoredRgb, fullscreen } };
    await Promise.all([fs.writeFile(path.join(output, names.svg), svg.visible), fs.writeFile(path.join(output, names.batch), batch.visible), fs.writeFile(path.join(output, names.metrics), JSON.stringify(report, null, 2))]);
    console.log(`播放 Canvas ${seconds}s: ${JSON.stringify({ geometry: report.geometry, fullShift: metrics.centerDistance, regionShift: region.centerDistance, isolatedShift: isolated.centerDistance, checks })}`);
    return report;
  } catch (error) {
    for (const [kind, pair] of Object.entries({ svg, batch, solidSvg, solidBatch })) if (pair) for (const [phase, pixels] of Object.entries(pair)) {
      await fs.writeFile(path.join(output, `glyph-${seconds}s-${kind}-${phase}.png`), pixels);
    }
    const probe = await failedBatchProbe(page).catch(reason => ({ error: String(reason) }));
    const name = `glyph-${seconds}s-probe.json`;
    const ripple = await readRipple(page).catch(reason => ({ error: String(reason) }));
    await fs.writeFile(path.join(output, name), JSON.stringify({ probe, ripple, error: String(error) }, null, 2));
    console.error(`播放批绘失败 ${seconds}s: ${JSON.stringify(probe)}`);
    throw new Error(`${String(error)}；失败时舞台状态见 ${name}`, { cause: error });
  } finally {
    try { await page.evaluate(() => document.querySelector<HTMLButtonElement>('[data-dock-panel="preview"] button[aria-label="暂停预览"]')?.click()); await settle(page); }
    finally { await page.evaluate(() => (window as PoseWindow).chapterPoseGate?.restore()); await stopRippleProof(page); }
  }
}
