import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import { plainDirectory, readPlain } from './game-template-files';
import type { PagePresetsDesktopContext, PagePresetsDesktopModule } from './page-presets-desktop-context';
import { openUiPreviewWindow, showUiPreviewTestData } from './ui-preview-window';
import { createImageFrameFixture, imageFrameAssetPath, imageFrameIds, imageFrameModes, imageFramePage, imageFrameSentinels, imageFrameSize, imageFrameStates, prepareImageFrameFixtures, type ImageFrameMode, type ImageFrameState } from './ux26-image-frame-fixture';
import { afterPreviewPaint, frameLayout, gateColdImageFrames, imageFrameCapture, watchImageFrameInputs, type ImageFrameLayout } from './ux26-image-frames';

type Gate = Awaited<ReturnType<typeof gateColdImageFrames>>;
type Camera = Awaited<ReturnType<typeof imageFrameCapture>>;
type Tap = Awaited<ReturnType<typeof watchImageFrameInputs>>;
type Sample = Awaited<ReturnType<Camera['sample']>>;
type Point = ImageFrameLayout['hit'];

const setCaseVisibility = (preview: Page, mode: ImageFrameMode, visible: boolean) => preview.getByLabel('预演参数 ' + imageFrameIds(mode).visible, { exact: true }).selectOption(String(visible));
const atPoint = (event: Point, point: Point) => Math.abs(event.x - point.x) < .5 && Math.abs(event.y - point.y) < .5;

async function runMode(context: PagePresetsDesktopContext, preview: Page, gate: Gate, camera: Camera, tap: Tap, mode: ImageFrameMode, evidence: Record<string, unknown>) {
  const ids = imageFrameIds(mode), member = ids.picture !== ids.button;
  const start = await tap.snapshot(), requestStart = tap.requests().length;
  const assets = new Set(imageFrameStates.map(state => imageFrameAssetPath(mode, state)));
  assert.deepEqual(start.decodes.filter(call => assets.has(call.asset)), [], `${mode} 隐藏时不能开始解码。`);
  assert.deepEqual(tap.requests().filter(request => assets.has(request.asset)), [], `${mode} 隐藏时不能请求状态图。`);
  await preview.mouse.move(1, 1);
  await setCaseVisibility(preview, mode, true);
  await expect(preview.locator(`[data-preview-component="${ids.picture}"]`)).toBeVisible();
  const layout = await frameLayout(preview, mode);
  const status = () => preview.evaluate(ids => {
    const field = (id: string) => (document.querySelector(`[aria-label="预演参数 ${id}"]`) as HTMLSelectElement | HTMLInputElement | null)?.value;
    return { selected: field(ids.selected) === 'true', count: Number(field(ids.count)), width: Number(field(ids.width)), failure: Number(field(ids.failure)) };
  }, ids);
  const outer = () => preview.mouse.move(layout.outside.x, layout.outside.y);
  const inner = () => preview.mouse.move(layout.hit.x, layout.hit.y);
  const frames: (Omit<Sample, 'png'> & { stage: string; file?: string })[] = [];
  const checkpoints: Record<string, unknown> = {};
  evidence[mode] = { layout, frames, checkpoints };
  const sample = async (stage: string, allowed: readonly Sample['state'][], keep = false) => {
    const { png, ...observation } = await camera.sample(mode, layout);
    const usable = observation.backdropMatches && allowed.includes(observation.state);
    const record = { stage, ...observation, ...((keep || !usable) && { file: `${mode}-${String(frames.length).padStart(2, '0')}-${stage}.png` }) };
    frames.push(record);
    if (record.file) await fs.writeFile(path.join(context.output, record.file), png, { flag: 'wx' });
    assert.ok(usable, `${mode}/${stage}：实际窗口画面为 ${observation.state}，预期 ${allowed.join(' / ')}，证据 ${record.file}`);
    return observation.state;
  };
  const painted = async (stage: string, target: ImageFrameState, allowed: readonly Sample['state'][]) => {
    const deadline = Date.now() + 7000;
    let hits = 0;
    do {
      const observed = await sample(stage, hits ? [target] : allowed, hits === 1);
      hits = observed === target ? hits + 1 : 0;
      if (hits === 2) return;
    } while (Date.now() < deadline);
    assert.fail(`${mode}/${stage}：取证期间未稳定绘制 ${target}。`);
  };
  const checkpoint = async (phase: string, count: number, state: ImageFrameState, selected: boolean) => {
    const expected = { selected, ...(member && { count, width: imageFrameSize(state).width, failure: 0 }) };
    await expect.poll(async () => {
      const observed = await status();
      return member ? observed : { selected: observed.selected };
    }, { message: `${mode}/${phase}：蓝图状态及成功/失败加载反馈`, timeout: 6000 }).toEqual(expected);
    const key = `${mode}/${state}`;
    checkpoints[phase] = { ...expected, source: (await gate.status())[key] };
  };
  const beforeInteraction = async (state: ImageFrameState) => {
    const key = `${mode}/${state}`, asset = imageFrameAssetPath(mode, state);
    await expect.poll(async () => {
      const observation = await tap.snapshot(), source = (await gate.status())[key];
      return source.pending > 0 && observation.decodes.some(call => call.asset === asset && call.priority === 'low' && call.decoded === undefined);
    }, { message: `${key} 必须在使用此状态前开始真实预热`, timeout: 7000 }).toBe(true);
    const observation = await tap.snapshot(), source = (await gate.status())[key], calls = observation.decodes.filter(call => call.asset === asset);
    assert.equal(calls.length, 1, `${key} 只能启动一个预热 decode。`);
    assert.equal(source.starts.length, 1, `${key} 冷预热只能启动一次真实素材读取。`);
    assert.equal(source.opened.length, 0, `${key} 首次读取仍在闸门前，不能用热缓存伪造冷切换。`);
    assert.ok(source.hold && calls[0].priority === 'low' && calls[0].decoded === undefined);
    checkpoints[`${state}-preloaded`] = { decode: calls[0], source, beforeInteractionAt: observation.at };
    return observation.at;
  };
  const held = async (requested: ImageFrameState, previous: ImageFrameState, stage: string, count: number, selected: boolean) => {
    const key = `${mode}/${requested}`, asset = imageFrameAssetPath(mode, requested);
    const heldSource = () => gate.status().then(loads => loads[key]);
    const decoderWaiting = () => tap.snapshot().then(events => {
      const calls = events.decodes.filter(call => call.asset === asset);
      return calls.length === 1 && calls[0].decoded === undefined;
    });
    await expect.poll(async () => (await heldSource()).pending > 0 && await decoderWaiting(), { message: `${key} 必须由独立预览实际请求并进入冷文件读取闸门`, timeout: 7000 }).toBe(true);
    const first = await heldSource();
    assert.equal(first.opened.length, 0, `${key} 必须仍是冷素材，不能用缓存伪造延迟。`);
    for (let index = 0; index < 4; index++) {
      await afterPreviewPaint(preview);
      await sample(stage, [previous], index === 0 || index === 3);
    }
    const last = await heldSource();
    assert.ok(last.hold && last.pending && !last.opened.length && !last.released && await decoderWaiting(), `${key} 在全部采样帧后仍必须未交付。`);
    assert.equal(last.starts.length, first.starts.length, `${key} 由预热转为交互时不能重复读取同一素材。`);
    checkpoints[stage] = { requested: key, first, last, retainedImage: previous };
    await checkpoint(stage + '-logic', count, previous, selected);
  };
  await outer();
  await painted('initial-idle', 'idle', ['idle', 'blank', 'incomplete']);
  await checkpoint('initial', 1, 'idle', false);
  const hoverPrewarm = await beforeInteraction('hover'), pressPrewarm = await beforeInteraction('pressed');
  assert.ok(!(await tap.snapshot()).pointer.slice(start.pointer.length).some(event => event.component === ids.button), '必须无按钮输入即开始预热。');

  await inner();
  await held('hover', 'idle', 'cold-hover-held', 1, false);
  await gate.release(mode, 'hover');
  await painted('cold-hover-delivered', 'hover', ['idle', 'hover']);
  await checkpoint('hover-delivered', 2, 'hover', false);
  const selectedPrewarm = await beforeInteraction('selected');

  await tap.hold(mode, 'pressed');
  await preview.mouse.down();
  await held('pressed', 'hover', 'cold-press-held', 2, false);
  await gate.release(mode, 'pressed');
  const pressedPath = imageFrameAssetPath(mode, 'pressed');
  const pressedDecode = () => tap.snapshot().then(observed => observed.decodes.find(call => call.asset === pressedPath));
  await expect.poll(async () => (await pressedDecode())?.ok, { message: '原生按下图解码须成功，但尚未交付回调。', timeout: 7000 }).toBe(true);
  assert.equal((await pressedDecode())?.delivered, undefined);
  await sample('press-decoded-not-delivered', ['hover'], true);
  await outer();
  await painted('reverse-to-idle', 'idle', ['hover', 'idle']);
  await preview.mouse.up();
  await checkpoint('reversed', 3, 'idle', false);
  await tap.release(mode, 'pressed');
  await expect.poll(async () => (await pressedDecode())?.delivered ?? 0, { timeout: 6000 }).toBeGreaterThan(0);
  const stale = await pressedDecode(), reversed = (await tap.snapshot()).pointer.reverse().find(event => event.type === 'pointerup' && atPoint(event, layout.outside));
  assert.ok(stale?.ok && stale.decoded !== undefined && stale.delivered !== undefined && reversed && stale.decoded < reversed.at && stale.delivered >= reversed.at, '必须在反转前真实解码成功、反转后交付过期回调。');
  checkpoints.staleDecode = { ...stale, reversed };
  for (let index = 0; index < 3; index++) {
    await afterPreviewPaint(preview);
    await sample('stale-press-delivered', ['idle'], index === 2);
  }
  await checkpoint('ignored-stale-press', 3, 'idle', false);

  await inner();
  await painted('retry-hover', 'hover', ['idle', 'hover']);
  await checkpoint('retry-hover', 4, 'hover', false);
  await preview.mouse.down();
  await painted('retry-press', 'pressed', ['hover', 'pressed']);
  await checkpoint('retry-press', 5, 'pressed', false);
  await preview.mouse.up();
  await held('selected', 'pressed', 'cold-select-held', 5, true);
  await gate.release(mode, 'selected');
  await painted('cold-select-delivered', 'selected', ['pressed', 'selected']);
  await checkpoint('selection-delivered', 6, 'selected', true);

  const warm = await tap.snapshot();
  await outer();
  await sample('selected-pointer-out', ['selected'], true);
  await checkpoint('selected-pointer-out', 6, 'selected', true);
  await inner();
  await preview.mouse.down();
  await painted('warm-pressed', 'pressed', ['selected', 'pressed']);
  await checkpoint('warm-pressed', 7, 'pressed', true);
  await preview.mouse.up();
  await painted('warm-hover-release', 'hover', ['pressed', 'hover']);
  await checkpoint('warm-hover', 8, 'hover', false);
  await outer();
  await painted('warm-out', 'idle', ['hover', 'idle']);
  await checkpoint('warm-out', 9, 'idle', false);

  const rapidStart = (await tap.snapshot()).pointer.length;
  const destinations = [layout.hit, layout.outside, layout.hit, layout.outside, layout.hit, layout.outside];
  const burst = async () => {
    for (const [index, point] of destinations.entries()) {
      await preview.mouse.move(point.x, point.y);
      await expect.poll(async () => (await tap.snapshot()).pointer.length, { intervals: [5, 10], timeout: 2000 }).toBeGreaterThanOrEqual(rapidStart + index + 1);
    }
  };
  const continuous = async () => { for (let index = 0; index < 6; index++) await sample('warm-rapid-reversal', ['idle', 'hover']); };
  const rapid = await Promise.allSettled([burst(), continuous()]);
  for (const result of rapid) if (result.status === 'rejected') throw result.reason;
  await painted('rapid-final-idle', 'idle', ['idle', 'hover']);
  const final = await tap.snapshot(), pointer = final.pointer.slice(start.pointer.length), burstInputs = final.pointer.slice(rapidStart);
  assert.ok(pointer.length && pointer.every(event => event.trusted && event.mouse), `${mode} 的状态切换必须来自可信鼠标事件。`);
  assert.ok(pointer.some(event => event.type === 'pointerdown' && event.component === ids.button && event.buttons === 1));
  assert.ok(pointer.some(event => event.type === 'pointerup' && atPoint(event, layout.outside) && event.buttons === 0));
  const burstMoves = burstInputs.filter(event => event.type === 'pointermove');
  assert.equal(burstMoves.length, destinations.length);
  for (const [index, point] of destinations.entries()) {
    const event = burstMoves[index];
    assert.ok(atPoint(event, point), `第 ${index + 1} 个鼠标移动坐标错误：收到 (${event.x}, ${event.y})，预期 (${point.x}, ${point.y})。`);
  }
  const firstHover = pointer.find(event => event.type === 'pointermove' && atPoint(event, layout.hit) && event.component === ids.button), firstPress = pointer.find(event => event.type === 'pointerdown'), firstClick = pointer.find(event => event.type === 'pointerup' && atPoint(event, layout.hit) && event.component === ids.button);
  assert.ok(firstHover && firstHover.at >= hoverPrewarm && firstPress && firstPress.at >= pressPrewarm && firstClick && firstClick.at >= selectedPrewarm, '预热记录必须先于实机悬停、按下与选中输入。');
  assert.ok(frames.some(frame => frame.stage === 'warm-rapid-reversal' && frame.start <= final.epoch + burstMoves.at(-1)!.at && frame.end >= final.epoch + burstMoves[0].at), '必须在快速反转进行时取得实际绘制帧。');
  const decodes = final.decodes.slice(start.decodes.length), requests = tap.requests().slice(requestStart);
  assert.deepEqual(final.decodes.slice(warm.decodes.length).filter(event => assets.has(event.asset)), [], `${mode} 热切换不应重新启动已解码素材。`);
  for (const asset of assets) assert.equal(decodes.filter(call => call.asset === asset && call.ok).length, 1, `${asset} 在整轮只能成功解码一次。`);
  assert.equal(decodes.length, assets.size, '不能解码非当前可见组或重复启动已用素材。');
  assert.ok(requests.every(request => assets.has(request.asset)), '不请求未引用、其他页面或未显示的皮肤素材。');
  if (member) await expect.poll(async () => (await status()).width, { timeout: 6000 }).toBe(imageFrameSize('idle').width);
  const finalStatus = await status();
  if (member) assert.ok(finalStatus.width === imageFrameSize('idle').width && finalStatus.count >= 9 && finalStatus.count <= 15 && finalStatus.failure === 0, JSON.stringify(finalStatus));
  assert.equal(finalStatus.selected, false);
  checkpoints.rapid = { pointer, burstInputs, durationMs: burstMoves.at(-1)!.at - burstMoves[0].at, finalStatus, decodes, requests, gate: await gate.status() };
  assert.deepEqual(await frameLayout(preview, mode), layout, `${mode} 的采样坐标在整轮操作中不能漂移。`);
}

export const acceptance: PagePresetsDesktopModule = {
  fixture: ({ name }) => createImageFrameFixture(name),
  prepare: prepareImageFrameFixtures,
  async run(context) {
    const relative = path.relative(context.output, context.fixtureDirectory);
    assert.ok(relative.startsWith(`scratch${path.sep}`) && !path.isAbsolute(relative), '只能写入本模块的证据目录。');
    await plainDirectory(context.output);
    const projectBytes = () => readPlain(context.fixtureDirectory, path.relative(context.fixtureDirectory, context.projectFile), 32 * 1024 * 1024);
    const original = await projectBytes();
    const cases: Record<string, unknown> = {};
    const result = { mode: 'Electron webContents.capturePage，原始合成像素', isolation: '逐组显示；首图文件读取闸门真实延迟 decode，另延后一次按下图的真实成功回调；不替换 PNG、布局、输入或绘制',
      sentinels: imageFrameSentinels, cases, sentinelReads: {} as Record<string, unknown> };
    context.evidence.imageFrames = result;
    const gate = await gateColdImageFrames(context);
    let preview: Page | undefined, camera: Camera | undefined, tap: Tap | undefined;
    try {
      await context.design(imageFramePage);
      preview = await openUiPreviewWindow(context.app, context.page);
      await preview.getByLabel('画面缩放比例', { exact: true }).selectOption('fit');
      await showUiPreviewTestData(preview);
      camera = await imageFrameCapture(context, preview);
      tap = await watchImageFrameInputs(preview);
      await afterPreviewPaint(preview);
      for (const mode of imageFrameModes) {
        await context.check(`${mode}：可见状态预热去重，冷悬停、按下反转、选中与热缓存不露底，过期加载不写入界面事件`, () => runMode(context, preview!, gate, camera!, tap!, mode, cases));
        if (mode !== imageFrameModes.at(-1)) {
          await setCaseVisibility(preview, mode, false);
          await expect(preview.locator(`[data-preview-component="${imageFrameIds(mode).picture}"]`)).toHaveCount(0);
        }
      }
      const sentinels = new Set(imageFrameSentinels.map(asset => asset.path));
      const reads = await gate.status();
      result.sentinelReads = Object.fromEntries(imageFrameSentinels.map(asset => [asset.id, reads[asset.id]]));
      for (const asset of imageFrameSentinels) assert.deepEqual(reads[asset.id].starts, [], `${asset.path} 不应到达独立预演的实际素材读取路径。`);
      assert.deepEqual((await tap.snapshot()).decodes.filter(call => sentinels.has(call.asset)), []);
      assert.deepEqual(tap.requests().filter(request => sentinels.has(request.asset)), []);
      await context.capture('独立预览最后一组状态图像', preview);
      assert.deepEqual(await projectBytes(), original, '独立预览与采样不能修改夹具工程。');
    } finally {
      try { await tap?.dispose(); }
      finally {
        try { await camera?.dispose(); }
        finally {
          try { await gate.dispose(); }
          finally { if (preview && !preview.isClosed()) await preview.close(); }
        }
      }
    }
  },
};

export const ux26ImageFramesAcceptance = acceptance;
