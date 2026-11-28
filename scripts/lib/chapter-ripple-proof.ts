import assert from 'node:assert/strict';
import { expect, type CDPSession, type Page } from '@playwright/test';

const selector = '[data-dock-panel="preview"] .preview-stage-viewport [data-ripple-ready="true"] canvas';
type RawRipple = { width: number; height: number; min: number; max: number; opaqueSamples: number; sha256: string;
  difference: { changedPixels: number; alphaChanges: number; maxRgb: number; sumRgb: number } };
type RippleMonitor = { canvas: HTMLCanvasElement; gl: WebGLRenderingContext; texture: WebGLTexture; program: WebGLProgram; uploads: number; captureAt?: number; result?: Promise<RawRipple>; release(): void };
type RippleWindow = Window & { chapterRippleProof?: RippleMonitor };

export async function startRippleProof(page: Page) {
  await expect(page.locator(selector)).toHaveCount(1);
  await page.evaluate(selector => {
    const canvas = document.querySelector<HTMLCanvasElement>(selector)!, gl = canvas.getContext('webgl');
    if (!gl || gl.isContextLost()) throw new Error('The visible chapter ripple must use the actual WebGL renderer');
    const texture: WebGLTexture | null = gl.getParameter(gl.TEXTURE_BINDING_2D), program: WebGLProgram | null = gl.getParameter(gl.CURRENT_PROGRAM);
    if (!texture || !program) throw new Error('Ripple source and program must already be bound');
    const host = window as RippleWindow; if (host.chapterRippleProof) throw new Error('Previous ripple proof is still installed');
    const previous = { texImage2D: Object.getOwnPropertyDescriptor(gl, 'texImage2D'), texSubImage2D: Object.getOwnPropertyDescriptor(gl, 'texSubImage2D'), drawArrays: Object.getOwnPropertyDescriptor(gl, 'drawArrays') };
    const audit: RippleMonitor = { canvas, gl, texture, program, uploads: 0, release: () => {
      for (const key of ['texImage2D', 'texSubImage2D', 'drawArrays'] as const) { const descriptor = previous[key]; if (descriptor) Object.defineProperty(gl, key, descriptor); else Reflect.deleteProperty(gl, key); }
      delete host.chapterRippleProof;
    } };
    host.chapterRippleProof = audit;
    for (const method of ['texImage2D', 'texSubImage2D'] as const) Object.defineProperty(gl, method, { configurable: true, value: new Proxy(gl[method], { apply(target, receiver, args) { audit.uploads++; return Reflect.apply(target, receiver, args); } }) });
    const time = gl.getUniformLocation(program, 'u_time')!;
    let firstFrame: Uint8Array | undefined;
    Object.defineProperty(gl, 'drawArrays', { configurable: true, value: new Proxy(gl.drawArrays, { apply(target, receiver, args) {
      const draw = Reflect.apply(target, receiver, args);
      if (audit.captureAt === undefined || document.fullscreenElement || Number(gl.getUniform(program, time)) !== audit.captureAt || gl.getParameter(gl.FRAMEBUFFER_BINDING) !== null) return draw;
      const width = gl.drawingBufferWidth, height = gl.drawingBufferHeight;
      if (width !== Math.round(canvas.clientWidth * devicePixelRatio) || height !== Math.round(canvas.clientHeight * devicePixelRatio)) return draw;
      audit.captureAt = undefined;
      audit.result = (async () => {
        const data = new Uint8Array(width * height * 4); gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data);
        let min = 255, max = 0, opaqueSamples = 0;
        for (let index = 0; index < data.length; index += 4 * 97) { min = Math.min(min, data[index]); max = Math.max(max, data[index]); if (data[index + 3]) opaqueSamples++; }
        const difference = { changedPixels: 0, alphaChanges: 0, maxRgb: 0, sumRgb: 0 };
        if (firstFrame) {
          if (firstFrame.length !== data.length) throw new Error('Wave buffer dimensions changed in paused-frame comparison');
          for (let offset = 0; offset < data.length; offset += 4) {
            const red = Math.abs(data[offset] - firstFrame[offset]), green = Math.abs(data[offset + 1] - firstFrame[offset + 1]), blue = Math.abs(data[offset + 2] - firstFrame[offset + 2]);
            const alphaChanged = data[offset + 3] !== firstFrame[offset + 3];
            if (alphaChanged) difference.alphaChanges++;
            if (red || green || blue || alphaChanged) { difference.changedPixels++; difference.maxRgb = Math.max(difference.maxRgb, red, green, blue); difference.sumRgb += red + green + blue; }
          }
        } else firstFrame = data;
        const hash = await crypto.subtle.digest('SHA-256', data); return { width, height, min, max, opaqueSamples, difference, sha256: Array.from(new Uint8Array(hash), octet => octet.toString(16).padStart(2, '0')).join('') };
      })(); return draw;
    } }) });
  }, selector);
}

export async function armRawRipple(page: Page, seconds: number) {
  await page.evaluate(seconds => { const audit = (window as RippleWindow).chapterRippleProof!; audit.result = undefined; audit.captureAt = seconds; }, seconds);
}

export async function takeRawRipple(page: Page) {
  await expect.poll(() => page.evaluate(() => !!(window as RippleWindow).chapterRippleProof?.result), { timeout: 8000 }).toBe(true);
  const frame = await page.evaluate(async () => (await (window as RippleWindow).chapterRippleProof!.result)!);
  assert.ok(frame.opaqueSamples > 1000 && frame.max - frame.min > 12, '波纹默认帧缓冲必须是实际非空图像，不能比较已清除的后缓冲');
  return frame;
}

export function matchesPausedRipple(frame: RawRipple, reference: RawRipple) {
  if (frame.width !== reference.width || frame.height !== reference.height) return false;
  const { changedPixels, alphaChanges, maxRgb } = frame.difference;
  return frame.sha256 === reference.sha256 || (alphaChanges === 0 && maxRgb === 1 && changedPixels <= frame.width * frame.height / 10000);
}

export async function readRipple(page: Page) {
  return page.evaluate(selector => {
    const original = (window as RippleWindow).chapterRippleProof!, canvas = document.querySelector<HTMLCanvasElement>(selector);
    if (!canvas || !original) throw new Error('Ripple disappeared during the render-mode switch');
    const gl = canvas.getContext('webgl')!, source = canvas.parentElement!.querySelector('img')!, bounds = canvas.getBoundingClientRect();
    const program: WebGLProgram | null = gl.getParameter(gl.CURRENT_PROGRAM); if (!program) throw new Error('Ripple shader program missing');
    const uniform = (name: string) => { const location = gl.getUniformLocation(program, name); if (!location) throw new Error('Missing ripple shader uniform: ' + name); return gl.getUniform(program, location); };
    const style = getComputedStyle(source), dpr = window.devicePixelRatio;
    return { inFullscreen: !!document.fullscreenElement, dpr, ready: !gl.isContextLost() && getComputedStyle(canvas).visibility === 'visible',
      shown: [bounds.width, bounds.height], local: [canvas.clientWidth, canvas.clientHeight], buffer: [canvas.width, canvas.height], gpuBuffer: [gl.drawingBufferWidth, gl.drawingBufferHeight],
      sameCanvas: canvas === original.canvas && gl === original.gl, sameSourceTexture: gl.getParameter(gl.TEXTURE_BINDING_2D) === original.texture, sameProgram: program === original.program, textureUploads: original.uploads,
      source: { url: source.currentSrc, width: source.naturalWidth, height: source.naturalHeight, fit: style.objectFit, position: style.objectPosition, shaderFit: Array.from(uniform('u_fit') as Float32Array) },
      shader: { time: Number(uniform('u_time')), strength: Number(uniform('u_strength')), speed: Number(uniform('u_speed')) } };
  }, selector);
}

export function verifyRippleSize(sample: Awaited<ReturnType<typeof readRipple>>, playing: boolean, reference?: Awaited<ReturnType<typeof readRipple>>) {
  assert.ok(sample.ready && sample.sameCanvas && sample.sameProgram && sample.sameSourceTexture && sample.textureUploads === 0, '必须保持同一已绘制的波纹画布、shader、原图贴图，不可重新上传：' + JSON.stringify(sample));
  assert.ok(sample.source.url && sample.source.width > 0 && sample.source.height > 0); assert.deepEqual(sample.source.shaderFit, [1, 1]); assert.deepEqual(sample.buffer, sample.gpuBuffer);
  const required = (playing ? sample.shown : sample.local).map(value => playing ? Math.ceil(value * sample.dpr - 1e-5) : Math.round(value * sample.dpr));
  assert.ok(required.every(value => value > 0));
  assert.ok(sample.buffer.every((value, axis) => value >= required[axis] && value <= required[axis] + (playing ? 2 : 0)), (playing ? '播放必须覆盖实际物理像素，不可沿用过大的作者缓冲' : '暂停必须恢复原始局部画布的精确物理分辨率') + JSON.stringify({ sample, required }));
  if (reference) { assert.deepEqual(sample.source, reference.source); assert.deepEqual(sample.shader, reference.shader, '同一姿态的波纹时钟、强度、速度不得变化'); }
}

export async function switchRippleFullscreen(page: Page, session: CDPSession, fullscreen: boolean) {
  const label = fullscreen ? '放大预览' : '还原预览';
  const response = await session.send('Runtime.evaluate', { expression: `document.querySelector('[data-dock-panel="preview"] button[aria-label="${label}"]').click()`, userGesture: true });
  assert.ok(!response.exceptionDetails, `未能点击${label}`);
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(fullscreen);
}

export async function stopRippleProof(page: Page) {
  await page.evaluate(() => (window as RippleWindow).chapterRippleProof?.release());
}
