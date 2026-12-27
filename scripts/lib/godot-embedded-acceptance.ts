import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import type { RuntimeEvent } from '../../src/core/bridge';
import { readingActionVisible } from '../../src/core/preview-reading';
import type { aihongInteraction } from './aihong-interaction';
import { captureAuthorUiPage, closeAuthorUiElectron, launchAuthorUiElectron, readyAuthorUiWindow, type AuthorUiFixture, type AuthorUiProcess } from './author-ui-desktop-fixture';
import { openStoryMode } from './story-workspace';
import { viewportFrame } from './godot-release-probe';

const execute = promisify(execFile);
const display = { width: 1340, height: 810, theme: process.argv.includes('--light') ? 'codexLight' : 'codexDark', scale: 1 } as const;
type Sample = ReturnType<typeof aihongInteraction>['options'];
type Session = { id: string; windowId: string; pid: number };
type Bounds = [left: number, top: number, width: number, height: number];
type InternalViewport = { width: number; height: number };
type NativeFrame = { owner: string; className: string; style: number; gamePid: number; visible: boolean; editor: Bounds; game: Bounds; image?: string | null; blocked?: string };
type StandaloneFrame = { gamePid: number; visible: boolean; onScreen: boolean; foreground: boolean; hit: boolean; editorForeground: boolean; stableMs: number; image?: string | null };
type GameInput = 'note' | 'close-page' | 'Enter' | 'F6' | 'F5' | 'Escape' | '1' | '2';
type ProbeAction = 'inspect' | 'capture' | 'geometry' | 'game' | GameInput;
type WindowAction = 'window-inspect' | 'window-activate' | 'window-cover' | 'window-hide' | 'window-minimize' | 'window-offscreen' | 'window-capture' | 'window-observe';

async function buildProbe(root: string, temp: string) {
  const compiler = path.join(process.env.SystemRoot ?? 'C:/Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
  const file = path.join(temp, 'GodotEmbeddedProbe.exe');
  const args = ['/nologo', '/noconfig', '/platform:x64', '/utf8output', '/codepage:65001', '/reference:System.dll', '/reference:System.Core.dll',
    '/reference:System.Drawing.dll', '/reference:System.Web.Extensions.dll', `/out:${file}`,
    path.join(root, 'scripts/lib/GodotEmbeddedProbe.cs'), path.join(root, 'scripts/lib/GodotTestKeys.cs')];
  await execute(compiler, args, { cwd: temp, windowsHide: true, timeout: 30000 });
  return file;
}

async function windowsProbe(file: string, app: ElectronApplication, mainId: number, expectedPid: number) {
  const editor = await app.evaluate(({ BrowserWindow }, windowId) => {
    const main = BrowserWindow.fromId(windowId)!;
    const handle = main.getNativeWindowHandle();
    return { hwnd: handle.length === 8 ? handle.readBigUInt64LE().toString() : String(handle.readUInt32LE()), pid: process.pid };
  }, mainId);
  assert.equal(editor.pid, expectedPid);
  assert.match(editor.hwnd, /^[1-9]\d{0,18}$/);
  const inspect = async (session: Session, action: ProbeAction | WindowAction | 'closed' | 'window-pin-cover', cover?: string) => {
    assert.match(session.windowId, /^[1-9]\d{0,18}$/);
    assert.notEqual(session.windowId, editor.hwnd);
    assert.ok(session.pid > 0 || action === 'inspect' || action === 'window-inspect');
    const args = [editor.hwnd, String(editor.pid), session.windowId, String(session.pid), action];
    if (action === 'window-pin-cover') {
      assert.ok(cover && cover !== editor.hwnd);
      args.push(cover);
    }
    const { stdout } = await execute(file, args, { cwd: path.dirname(file), windowsHide: true, timeout: 12000, maxBuffer: 16000000, encoding: 'utf8' });
    return JSON.parse(stdout);
  };
  const probe = async (session: Session, action: ProbeAction = 'inspect') => {
    const result: NativeFrame = await inspect(session, action);
    assert.equal(result.owner, editor.hwnd);
    assert.equal(result.className, 'Engine');
    assert.equal(result.style >>> 30, 2, '应为编辑器拥有的 WS_POPUP，不能是 WS_CHILD。');
    assert.ok(result.gamePid > 0 && result.gamePid !== editor.pid);
    if (session.pid) assert.equal(result.gamePid, session.pid);
    return result;
  };
  const closed = (session: Session) => expect.poll(async () => (await inspect(session, 'closed')).closed,
    { message: '旧 Godot 窗口应销毁，进程应退出。', timeout: 12000 }).toBe(true);
  return { editor, probe, inspect, closed };
}

async function activateEditor(app: ElectronApplication, mainId: number, restore = false) {
  await app.evaluate(async ({ BrowserWindow }, { id, restore }) => {
    const editor = BrowserWindow.fromId(id)!;
    if (restore && !editor.isMinimized()) {
      await new Promise<void>(resolve => {
        const timer = setTimeout(resolve, 1000);
        editor.once('minimize', () => { clearTimeout(timer); resolve(); });
        editor.minimize();
      });
    }
    if (restore || editor.isMinimized()) editor.restore();
    editor.show();
    editor.moveTop();
    editor.focus();
    editor.webContents.focus();
  }, { id: mainId, restore });
}

export async function checkStandaloneWindow(root: string, temp: string, output: string, app: ElectronApplication,
  page: Page, mainId: number, pid: number, event: RuntimeEvent) {
  assert.ok(event.mode === 'window' && event.windowId && event.sessionId && event.visible);
  const { inspect, closed } = await windowsProbe(await buildProbe(root, temp), app, mainId, pid);
  const session = { id: event.sessionId, windowId: event.windowId, pid: 0 };
  const read = (action: WindowAction = 'window-inspect'): Promise<StandaloneFrame> => inspect(session, action);
  const activateNativeEditor = () => read('window-activate');
  const first = await read();
  assert.ok(first.gamePid > 0 && first.visible && first.onScreen, JSON.stringify(first));
  session.pid = first.gamePid;
  const interactive = { gamePid: session.pid, visible: true, onScreen: true, foreground: true, hit: true, minimized: false };
  const workspace = page.locator('.play-workspace');
  const focus = workspace.getByRole('button', { name: '显示游戏窗口', exact: true });
  const problem = workspace.locator('.play-window-problem');
  if (event.windowObscured) await expect(problem).toContainText('独立窗口可能被遮挡');
  const observations: object[] = [first];
  const help = workspace.locator('.play-window-help');
  const checkHelp = async () => {
    await help.locator('summary').click();
    await expect(help.getByRole('button', { name: '改在编辑器内重新试玩' })).toBeEnabled();
    await expect(help).toContainText('未保存的进度会丢失');
    await help.locator('summary').click();
  };
  for (const action of ['window-cover', 'window-minimize', 'window-hide', 'window-offscreen'] as const) {
    let prepared: StandaloneFrame | undefined, sample: StandaloneFrame | undefined, after: StandaloneFrame | undefined;
    let step = '激活隔离编辑器';
    try {
      await page.bringToFront();
      await activateEditor(app, mainId);
      const readEditor = async () => {
        prepared = await read();
        if (!prepared.editorForeground) await activateNativeEditor();
        return prepared;
      };
      await expect.poll(readEditor, { message: '模拟窗口操作前应让编辑器接收输入', timeout: 6000 }).toMatchObject({ editorHit: true });
      step = '准备窗口初始状态';
      if (action === 'window-minimize') {
        await workspace.getByRole('button', { name: '暂停', exact: true }).click();
        await expect(workspace).toHaveAttribute('data-preview-state', 'paused');
      }
      const before = action === 'window-minimize' ? { minimized: true } : action === 'window-hide' ? { visible: false }
        : action === 'window-offscreen' ? { onScreen: false } : { visible: true, onScreen: true, hit: false, editorHit: true };
      prepared = await read(action);
      await expect.poll(readEditor, { message: `检查窗口初始状态 ${action}`, timeout: 6000 }).toMatchObject({ ...before, editorForeground: true });
      if (action === 'window-minimize') await checkHelp();
      observations.push({ action: `${action}-before`, ...prepared });
      step = '显示游戏窗口';
      const [restored] = await Promise.all([read(action === 'window-cover' ? 'window-capture' : 'window-observe'), focus.click()]);
      sample = { ...restored, image: undefined };
      await expect(focus).toHaveAttribute('aria-busy', 'false', { timeout: 10000 });
      step = '复查前台和鼠标命中';
      after = await read();
      expect(sample, `显示游戏窗口 ${action}`).toMatchObject(interactive);
      assert.ok(restored.stableMs >= 200 || (after.foreground && after.hit), '未观测到稳定的窗口前台与鼠标命中');
      expect(after, `显示完成后仍可操作 ${action}`).toMatchObject(interactive);
      await expect(problem).toHaveCount(0);
      await expect(workspace).toHaveAttribute('data-preview-state', action === 'window-cover' ? 'running' : 'paused');
      observations.push({ action, ...sample, after });
      if (action === 'window-cover') {
        assert.ok(restored.image && Buffer.byteLength(restored.image, 'base64') > 15000, '独立窗口被遮挡或内容为空');
        await fs.writeFile(path.join(output, 'standalone-game.png'), Buffer.from(restored.image, 'base64'));
      }
    } catch (error) {
      const message = await problem.allTextContents();
      const pending = await focus.getAttribute('aria-busy', { timeout: 1000 }).catch(() => null);
      const phase = await workspace.getAttribute('data-preview-state', { timeout: 1000 }).catch(() => null);
      const failure = { action, step, first, before: prepared, sample, after: after ?? await read().catch(() => null), message, pending, phase };
      await fs.writeFile(path.join(output, 'window-failure.json'), JSON.stringify(failure, null, 2));
      console.error('独立窗口恢复失败', failure);
      throw error;
    }
  }
  await fs.writeFile(path.join(output, 'standalone-window.json'), JSON.stringify(observations, null, 2));
  return () => closed(session);
}

async function coverGameCenter(app: ElectronApplication, mainId: number, [left, top, width, height]: Bounds) {
  return app.evaluateHandle(({ BrowserWindow, screen }, { mainId, center }) => {
    const parent = BrowserWindow.fromId(mainId)!;
    const point = screen.screenToDipPoint(center);
    return new BrowserWindow({
      parent, x: point.x - 72, y: point.y - 32, width: 144, height: 64, show: false,
      title: '试玩窗口遮挡测试', frame: false, skipTaskbar: true, focusable: false,
      backgroundColor: '#253349', webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
  }, { mainId, center: { x: left + Math.floor(width / 2), y: top + Math.floor(height / 2) } });
}

export async function checkWindowFallback(root: string, temp: string, output: string, app: ElectronApplication, page: Page,
  mainId: number, pid: number, event: RuntimeEvent, events: RuntimeEvent[], capture: () => Promise<Buffer>,
  scenario: 'startup' | 'blocked' | 'cover', internalViewport?: InternalViewport) {
  assert.ok(event.mode === 'window' && event.windowId && event.sessionId && event.visible);
  const { inspect, closed } = await windowsProbe(await buildProbe(root, temp), app, mainId, pid);
  const session = { id: event.sessionId, windowId: event.windowId, pid: 0 };
  const initial = await inspect(session, 'window-inspect');
  session.pid = initial.gamePid;
  const workspace = page.locator('.play-workspace');
  const problem = workspace.locator('.play-window-problem');
  const blockedDesktop = scenario !== 'cover';
  if (blockedDesktop) {
    assert.equal(event.windowObscured, true);
    assert.ok(initial.visible && initial.onScreen && !initial.editorForeground && !initial.editorHit && !initial.foreground && !initial.hit);
    await expect(problem).toContainText('独立窗口可能被遮挡');
    await expect(problem.getByRole('button', { name: '改在编辑器内重新试玩' })).toBeEnabled();
    await fs.writeFile(path.join(output, 'startup-window.json'), JSON.stringify(initial, null, 2));
  }
  if (scenario !== 'startup') {
    if (!blockedDesktop) await activateEditor(app, mainId);
    const cover = blockedDesktop ? undefined : await coverGameCenter(app, mainId, initial.game);
    try {
      const overlay = await cover?.evaluate(window => {
        window.showInactive();
        const handle = window.getNativeWindowHandle();
        const id = handle.length === 8 ? handle.readBigUInt64LE().toString() : String(handle.readUInt32LE());
        return { id, bounds: window.getBounds() };
      });
      const coverId = overlay?.id;
      const covered = coverId ? { hit: false, editorWindowAtCenter: coverId, centerTopmost: true } : { hit: false };
      if (coverId) {
        await activateEditor(app, mainId);
        const prepared = await inspect(session, 'window-cover');
        if (!prepared.editorForeground) await activateEditor(app, mainId, true);
        await inspect(session, 'window-pin-cover', coverId);
        await inspect(session, 'window-activate');
      }
      await expect.poll(() => inspect(session, 'window-inspect'), {
        message: '检查编辑器前台与独立窗口中心的实际遮挡 ' + JSON.stringify({ game: initial.game, overlay }), timeout: 6000,
      }).toMatchObject(coverId ? { ...covered, editorForeground: true } : covered);
      const before = await inspect(session, 'window-inspect');
      assert.ok(before.visible && before.onScreen);
      expect(before).toMatchObject(covered);
      if (coverId) assert.equal(before.editorForeground, true, '测试遮挡层不能抢占编辑器焦点');
      const focus = workspace.getByRole('button', { name: '显示游戏窗口', exact: true });
      await focus.click();
      await expect(focus).toHaveAttribute('aria-busy', 'false', { timeout: 12000 });
      const after = await inspect(session, 'window-inspect');
      await fs.writeFile(path.join(output, 'fallback-window.json'), JSON.stringify({ before, after, blockedDesktop, overlay }, null, 2));
      if (coverId) expect(after).toMatchObject({ ...covered, foreground: true });
      assert.ok(!after.foreground || !after.hit, '只有前台和鼠标命中均恢复时，窗口才算已成功显示');
      if (after.foreground && after.hasHit) {
        await expect(problem).toContainText('游戏已在前台，但画面被其他窗口挡住了');
        await expect(problem).toContainText('请移开遮挡的窗口');
        await expect(problem).not.toContainText('Alt+Tab');
      } else {
        await expect(problem).toContainText('Windows 未能将游戏窗口带到前台');
        await expect(problem).toContainText('Alt+Tab');
      }
    } finally {
      if (cover) await cover.evaluate(window => window.destroy()).finally(() => cover.dispose());
    }
  }
  if (scenario === 'startup') await expect(problem).toContainText('Alt+Tab');
  await expect(problem).toContainText('未保存的进度会丢失');
  await fs.writeFile(path.join(output, 'fallback-error.png'), await capture());
  const waitEmbedded = async (previous: string) => {
    const next = () => events.find(item => item.kind === 'preview' && item.mode === 'embedded' && item.sessionId !== previous && item.windowId && item.visible);
    await expect.poll(next, { timeout: 40000 }).toBeDefined();
    await expect(workspace.getByRole('group', { name: '阅读控制' })).toHaveAttribute('data-menu', 'title');
    await expect(workspace.getByRole('button', { name: '读快存', exact: true })).toBeEnabled();
    await expect(problem).toHaveCount(0);
    return next()!;
  };
  await problem.getByRole('button', { name: '改在编辑器内重新试玩' }).click();
  const embedded = await waitEmbedded(session.id);
  await closed(session);
  const composite = await createEmbeddedGameCapture(root, temp, app, mainId, pid, internalViewport);
  await fs.writeFile(path.join(output, 'fallback-embedded.png'), await composite(await capture(), embedded));
  await page.keyboard.press('F5');
  const restarted = await waitEmbedded(embedded.sessionId!);
  await fs.writeFile(path.join(output, 'fallback-restart.png'), await composite(await capture(), restarted));
  await workspace.getByRole('button', { name: '读快存', exact: true }).click();
  await expect.poll(() => events.some(item => item.sessionId === restarted.sessionId && item.kind === 'position' && item.nodeId === 'ai_choice_demo')).toBe(true);
  await fs.writeFile(path.join(output, 'fallback-restored.png'), await composite(await capture(), restarted));
  assert.deepEqual(events.filter(item => item.phase === 'compiling').map(item => item.mode), ['window', 'embedded', 'embedded']);
}

type Probe = Awaited<ReturnType<typeof windowsProbe>>['probe'];

export async function createEmbeddedGameCapture(root: string, temp: string, app: ElectronApplication, mainId: number, pid: number, internalViewport?: InternalViewport) {
  const { probe } = await windowsProbe(await buildProbe(root, temp), app, mainId, pid);
  let session: Session | undefined;
  return async (editorPng: Buffer, event: RuntimeEvent, checkFrame?: (game: PNG) => void) => {
    assert.ok(event.windowId && event.sessionId && event.mode === 'embedded');
    if (!session || event.sessionId !== session.id) {
      session = { id: event.sessionId, windowId: event.windowId, pid: 0 };
      session.pid = (await probe(session)).gamePid;
    }
    assert.equal(session.windowId, event.windowId);
    const frame = await probe(session, internalViewport ? 'geometry' : 'game');
    assert.ok(frame.visible, '内嵌游戏窗口不可见。');
    let gameBytes: Buffer;
    if (internalViewport) {
      gameBytes = await viewportFrame(temp, session.pid, () => assert.equal(app.process().exitCode, null));
      const current = await probe(session, 'geometry');
      assert.deepEqual(current.editor, frame.editor);
      assert.deepEqual(current.game, frame.game);
    } else {
      assert.ok(frame.image, frame.blocked ?? '未能读取当前内嵌游戏窗口。');
      gameBytes = Buffer.from(frame.image, 'base64');
    }
    const editor = PNG.sync.read(editorPng);
    const game = PNG.sync.read(gameBytes);
    const [left, top, width, height] = frame.game;
    const offsetLeft = left - frame.editor[0], offsetTop = top - frame.editor[1];
    const expectedWidth = internalViewport ? Math.min(width, Math.floor(height * internalViewport.width / internalViewport.height)) : width;
    const expectedHeight = internalViewport ? Math.min(height, Math.floor(width * internalViewport.height / internalViewport.width)) : height;
    assert.deepEqual([game.width, game.height], [expectedWidth, expectedHeight]);
    assert.ok(offsetLeft >= 0 && offsetTop >= 0 && offsetLeft + width <= editor.width && offsetTop + height <= editor.height);
    if (checkFrame) checkFrame(game);
    else {
      const colors = new Set<number>();
      for (let row = 0; row < game.height; row += 12) for (let column = 0; column < game.width; column += 12) {
        colors.add(game.data.readUInt32LE((row * game.width + column) * 4));
      }
      assert.ok(colors.size > 100, '游戏画面为空或内容不足。');
    }
    PNG.bitblt(game, editor, 0, 0, game.width, game.height,
      offsetLeft + Math.floor((width - game.width) / 2), offsetTop + Math.floor((height - game.height) / 2));
    return PNG.sync.write(editor);
  };
}

function layoutControls(app: ElectronApplication, page: Page, mainId: number, probe: Probe) {
  const viewport = page.locator('.play-viewport[aria-label="游戏画面"]');
  const measurements: object[] = [];
  async function resize(width: number, height: number, zoom: number) {
    const scale = await app.evaluate(({ BrowserWindow, screen }, size) => {
      const window = BrowserWindow.fromId(size.mainId)!;
      const area = screen.getDisplayMatching(window.getBounds()).workArea;
      const frame = window.getBounds(), content = window.getContentBounds();
      window.setContentSize(Math.min(size.width, area.width - frame.width + content.width - 12), Math.min(size.height, area.height - frame.height + content.height - 12));
      window.setPosition(area.x + 6, area.y + 6);
      window.webContents.setZoomFactor(size.zoom);
      return screen.getDisplayMatching(window.getBounds()).scaleFactor;
    }, { mainId, width, height, zoom });
    await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBeCloseTo(scale * zoom, 2);
  }
  async function aligned(session: Session, label: string) {
    await expect(viewport).toHaveAttribute('data-present', 'true');
    await expect(viewport).toBeInViewport({ ratio: .99 });
    let measured!: NativeFrame;
    await expect.poll(async () => {
      const css = await viewport.evaluate(async element => {
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        const bounds = element.getBoundingClientRect();
        return { left: bounds.left, top: bounds.top, right: bounds.right, bottom: bounds.bottom, ratio: devicePixelRatio, innerWidth, innerHeight };
      });
      measured = await probe(session);
      const [originLeft, originTop, width, height] = measured.editor;
      const [left, top, gameWidth, gameHeight] = measured.game;
      const pixels = (edge: number) => Math.round(edge * css.ratio);
      const delta = Math.max(Math.abs(left - originLeft - pixels(css.left)), Math.abs(top - originTop - pixels(css.top)),
        Math.abs(left + gameWidth - originLeft - pixels(css.right)), Math.abs(top + gameHeight - originTop - pixels(css.bottom)),
        Math.abs(width - pixels(css.innerWidth)), Math.abs(height - pixels(css.innerHeight)));
      const inside = left >= originLeft && top >= originTop && left + gameWidth <= originLeft + width && top + gameHeight <= originTop + height;
      if (!measured.visible || !inside || gameWidth < 300 || gameHeight < 160 || delta > 2) return { css, measured, delta, inside };
      measurements.push({ label, css, ...measured, delta });
      return true;
    }, { timeout: 10000, message: `${label}：核对编辑器客户区原点、CSS 视口、DPI、缩放与实际游戏边界。` }).toBe(true);
    return measured.game;
  }
  async function hidden(session: Session, label: string) {
    await expect.poll(async () => (await probe(session)).visible, { message: label, timeout: 8000 }).toBe(false);
    measurements.push({ label, visible: false, gamePid: session.pid });
  }
  return { resize, aligned, hidden, measurements };
}

function comparePresentation(pixels: PNG, editor: PNG, background: PNG, frame: NativeFrame) {
  const [originLeft, originTop, width, height] = frame.editor;
  const [left, top, gameWidth, gameHeight] = frame.game;
  assert.deepEqual([pixels.width, pixels.height], [width, height]);
  assert.deepEqual([editor.width, editor.height], [width, height]);
  const offsetLeft = left - originLeft, offsetTop = top - originTop;
  let editorDifference = 0, editorCount = 0, backdropDifference = 0, backdropCount = 0, face = 0, note = 0;
  for (let row = 0; row < height; row += 2) for (let column = 0; column < width; column += 2) {
    const index = (row * width + column) * 4;
    const horizontal = (column - offsetLeft + .5) / gameWidth, vertical = (row - offsetTop + .5) / gameHeight;
    if (horizontal < 0 || horizontal >= 1 || vertical < 0 || vertical >= 1) {
      for (let channel = 0; channel < 3; channel++) editorDifference += Math.abs(pixels.data[index + channel] - editor.data[index + channel]);
      editorCount++;
    } else if (horizontal > .4 && horizontal < .6 && vertical > .18 && vertical < .8) {
      const reference = (Math.floor(vertical * background.height) * background.width + Math.floor(horizontal * background.width)) * 4;
      for (let channel = 0; channel < 3; channel++) backdropDifference += Math.abs(pixels.data[index + channel] - background.data[reference + channel]);
      backdropCount++;
    } else if (horizontal > .22 && horizontal < .28 && vertical > .25 && vertical < .39 && pixels.data[index] > 170) face++;
    else if (horizontal > .64 && horizontal < .82 && vertical > .46 && vertical < .6 && pixels.data[index] > 190 && pixels.data[index + 1] > 160 && pixels.data[index] > pixels.data[index + 2] + 30) note++;
  }
  return { editorDifference: editorDifference / (3 * editorCount), backdropDifference: backdropDifference / (3 * backdropCount), face, note };
}

async function capturePresentation(root: string, output: string, fixture: AuthorUiFixture, app: ElectronApplication, page: Page, probe: Probe, session: Session) {
  const asset = fixture.project.assets.find(item => item.id === 'ai_story_banquet');
  assert.ok(asset?.kind === 'image');
  const original = path.join(root, 'resources/templates/aihong/assets/ai_story_banquet.png');
  const background = PNG.sync.read(await fs.readFile(original));
  await page.bringToFront();
  const main = await app.browserWindow(page);
  await main.evaluate(window => { window.show(); window.focus(); window.webContents.focus(); }).finally(() => main.dispose());
  const editor = PNG.sync.read((await captureAuthorUiPage(app, page, page, root, fixture)).png);
  let evidence!: ReturnType<typeof comparePresentation> & { source: string };
  await expect.poll(async () => {
    let frame = await probe(session, 'capture');
    let png: Buffer, source = 'uncovered-editor';
    if (frame.image) png = Buffer.from(frame.image, 'base64');
    else {
      if (frame.blocked !== '隔离编辑器和播放器均未处于前台') return { blocked: frame.blocked, editor: frame.editor, game: frame.game };
      frame = await probe(session, 'game');
      if (!frame.image) return '本次游戏窗口未提供画面';
      const game = PNG.sync.read(Buffer.from(frame.image, 'base64'));
      const [left, top, width, height] = frame.game;
      assert.deepEqual([game.width, game.height], [width, height]);
      const composite = new PNG({ width: editor.width, height: editor.height });
      PNG.bitblt(editor, composite, 0, 0, editor.width, editor.height, 0, 0);
      PNG.bitblt(game, composite, 0, 0, width, height, left - frame.editor[0], top - frame.editor[1]);
      png = PNG.sync.write(composite);
      source = 'electron-capture-page-and-godot-print-window';
    }
    evidence = { source, ...comparePresentation(PNG.sync.read(png), editor, background, frame) };
    if (!(evidence.editorDifference < 8 && evidence.backdropDifference < 14 && evidence.face > 30 && evidence.note > 30)) return evidence;
    await fs.writeFile(path.join(output, 'aihong-embedded.png'), png);
    return true;
  }, { message: '整窗截图必须同时显示本次编辑器、夜宴背景、王生立绘和字条。', timeout: 18000 }).toBe(true);
  return evidence;
}

function observePlay(page: Page, events: RuntimeEvent[], probe: Probe) {
  const workspace = page.locator('.play-workspace');
  const button = (name: string) => workspace.getByRole('button', { name, exact: true });
  const controls = workspace.getByRole('group', { name: '阅读控制' });
  const reading = (name: string) => controls.getByRole('button', { name, exact: true });
  const latest = (session: Session, filter: (event: RuntimeEvent) => boolean) => events.filter(event => event.sessionId === session.id && filter(event)).at(-1);
  const position = (session: Session) => latest(session, event => event.kind === 'position');
  const flags = (session: Session) => latest(session, event => !!event.reading)?.reading;
  const phase = (session: Session) => latest(session, event => !!event.phase)?.phase;
  async function press(session: Session, key: GameInput) {
    assert.equal(events.filter(event => event.phase === 'compiling').at(-1)?.sessionId, session.id);
    await page.evaluate(() => window.studio!.controlPreview?.('focus'));
    await probe(session, key);
  }
  async function status(session: Session, expected: 'paused' | 'running') {
    await expect(workspace).toHaveAttribute('data-preview-state', new RegExp(`^(${expected}|failed)$`), { timeout: 12000 });
    assert.equal(await workspace.getAttribute('data-preview-state'), expected, await workspace.innerText());
    await expect.poll(() => phase(session)).toBe(expected);
  }
  async function started(previous?: Session, offset = 0) {
    const firstFrame = () => events.slice(offset).find(event => event.kind === 'preview' && event.sessionId !== previous?.id
      && (event.phase === 'running' || event.phase === 'paused' || event.phase === 'failed'));
    await expect.poll(firstFrame, { timeout: 40000, message: '等待本次 Godot 会话上报首帧及原生窗口。' }).toBeDefined();
    const event = firstFrame()!;
    assert.equal(event.engine, 'godot');
    assert.equal(event.phase, 'running', event.message);
    assert.equal(event.mode, 'embedded');
    assert.ok(event.sessionId && event.windowId, '内嵌试玩应上报会话和窗口句柄。');
    const session = { id: event.sessionId, windowId: event.windowId, pid: 0 };
    session.pid = (await probe(session)).gamePid;
    await status(session, 'running');
    await expect(workspace.getByRole('region', { name: '独立窗口试玩' })).toHaveCount(0);
    await expect(controls).toBeVisible();
    const canLoad = previous !== undefined;
    await expect.poll(() => flags(session)?.canLoad).toBe(canLoad);
    if (!readingActionVisible(flags(session)!, 'load')) await expect(reading('读快存')).toHaveCount(0);
    else await expect(reading('读快存')).toBeEnabled({ enabled: canLoad });
    return session;
  }
  async function interaction(session: Session, interactionId: string) {
    await expect.poll(() => position(session)).toMatchObject({ nodeId: interactionId, variables: { ai_caution: 0, object_event_total: 7 },
      hotspots: [{ status: 'available' }, { status: 'available' }, { status: 'object' }, { id: 'check_clue', status: 'condition' }] });
    const report = workspace.getByRole('region', { name: '互动区域状态' });
    await expect(report).toContainText('可点击 2 / 4');
    await expect(report).toContainText('问问王生');
    await expect(report).toContainText('查看字条');
    const clue = report.getByRole('listitem').filter({ hasText: '检查线索' });
    await expect(clue).toContainText('大于或等于9');
    await expect(clue).toContainText('当前值 对象事件累计值 7');
    await clue.scrollIntoViewIfNeeded();
    await expect(clue).toBeInViewport({ ratio: .99 });
    await expect(reading('快存')).toBeEnabled();
    await expect(reading('自动')).toBeDisabled();
  }
  return { workspace, button, reading, latest, position, flags, phase, press, status, started, interaction };
}

export async function observeEmbeddedStory(root: string, temp: string, app: ElectronApplication, page: Page) {
  const native = await app.browserWindow(page);
  const owner = await native.evaluate(window => ({ id: window.id, pid: process.pid })).finally(() => native.dispose());
  const { probe, closed } = await windowsProbe(await buildProbe(root, temp), app, owner.id, owner.pid);
  const events: RuntimeEvent[] = [];
  await page.exposeFunction('observeGodotStory', (event: RuntimeEvent) => { events.push(event); });
  await page.evaluate(() => {
    const bridge = window as unknown as { observeGodotStory(event: RuntimeEvent): void };
    window.studio!.onRuntimeEvent(event => bridge.observeGodotStory(event));
  });
  const play = observePlay(page, events, probe);
  const capture = async (session: Session) => {
    const frame = await probe(session, 'game');
    assert.ok(frame.visible && frame.image, frame.blocked ?? '未能读取当前内嵌游戏窗口。');
    const png = Buffer.from(frame.image, 'base64');
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], frame.game.slice(2));
    return png;
  };
  return { ...play, capture, closed, events };
}

async function checkReading(play: ReturnType<typeof observePlay>, session: Session) {
  const { reading, flags, position, status } = play;
  await expect(reading('快进')).toBeDisabled();
  await reading('回顾').click();
  await status(session, 'paused');
  await expect(reading('回顾')).toHaveAttribute('aria-pressed', 'true');
  await expect(reading('快存')).toBeDisabled();
  await expect(reading('读快存')).toBeDisabled();
  await expect(reading('纯净模式')).toBeDisabled();
  await expect.poll(() => flags(session)?.reviewing).toBe(true);
  await reading('回顾').click();
  await status(session, 'running');
  await expect(reading('回顾')).toHaveAttribute('aria-pressed', 'false');
  assert.equal(position(session)?.lineId, 'ai_friend_reply');
  for (const pressed of [true, false]) {
    await reading('自动').click();
    await expect(reading('自动')).toHaveAttribute('aria-pressed', String(pressed));
    await expect.poll(() => flags(session)?.mode).toBe(pressed ? 'auto' : '');
    assert.equal(position(session)?.lineId, 'ai_friend_reply');
  }
  for (const clean of [true, false]) {
    await reading('纯净模式').click();
    await expect(reading('纯净模式')).toHaveAttribute('aria-pressed', String(clean));
    await expect.poll(() => flags(session)?.clean).toBe(clean);
  }
}

async function godotHostNames(temp: string) {
  return (await fs.readdir(temp)).filter(name => name.startsWith('vns-godot-'));
}

async function embeddedMedia(temp: string, session: Session, project: AuthorUiFixture['project'], options: Sample) {
  const names = await godotHostNames(temp);
  assert.equal(names.length, 1, '隔离临时目录中应只保留一个 Godot 宿主。');
  const [hostName] = names;
  assert.match(hostName, /^vns-godot-[0-9a-zA-Z]{6}$/);
  const host = path.join(temp, hostName);
  assert.equal(await fs.realpath(host), host);
  assert.ok((await fs.lstat(path.join(host, 'player'))).isDirectory(), 'Godot 宿主应保留播放器目录。');
  const runName = `run-${session.id}`;
  await expect.poll(async () => (await fs.readdir(host)).filter(name => name.startsWith('run-')),
    { timeout: 15000, message: 'Godot 宿主应回收旧会话，只保留当前会话目录。' }).toEqual([runName]);
  const directory = path.join(host, runName);
  assert.equal(await fs.realpath(directory), directory);
  const mediaDirectory = path.join(directory, 'media');
  assert.equal(await fs.realpath(mediaDirectory), mediaDirectory);
  const story: { sessionId: string; entryId: string; interactionId: string; assets: Record<string, { kind: string; path: string }> } =
    JSON.parse(await fs.readFile(path.join(directory, 'story.json'), 'utf8'));
  assert.equal(story.sessionId, session.id, 'story.json 应属于当前内嵌试玩会话。');
  assert.equal(story.entryId, options.entryId);
  assert.equal(story.interactionId, options.interactionId);
  const sampleSize = 8;
  const identities = new Map<string, string>();
  for (const asset of project.assets) {
    const media = story.assets[asset.id];
    if (!media || asset.externalPath || asset.externalFiles?.[asset.path] || !['image', 'audio', 'font'].includes(asset.kind)) continue;
    assert.equal(media.kind, asset.kind);
    const file = path.resolve(media.path);
    assert.equal(path.dirname(file), mediaDirectory, `素材 ${asset.id} 应位于当前会话的素材目录。`);
    const info = await fs.lstat(file, { bigint: true });
    assert.ok(info.isFile(), `素材 ${asset.id} 应为普通文件。`);
    const { dev, ino, birthtimeNs, nlink } = info;
    assert.equal(nlink, 1n, `素材 ${asset.id} 应为与原作隔离的单链接副本。`);
    identities.set(asset.id, `${dev}/${ino}/${birthtimeNs}`);
    if (identities.size === sampleSize) break;
  }
  assert.equal(new Set(identities.values()).size, sampleSize, '应取得 8 份独立的本地图片、音频或字体副本。');
  return { hostName, runName, identities };
}

export async function checkGodotEmbedded(root: string, output: string, fixture: AuthorUiFixture, options: Sample) {
  const temp = path.join(fixture.profile, 'temp');
  const probeFile = await buildProbe(root, temp);
  const record: AuthorUiProcess = { normalCloseRequested: false, closeObserved: false, fallback: false };
  const app = await launchAuthorUiElectron(root, fixture, display, record);
  const events: RuntimeEvent[] = [], errors: string[] = [];
  app.context().on('weberror', event => errors.push(event.error().message));
  const page = await app.firstWindow();
  try {
    const native = await readyAuthorUiWindow(app, page, root, fixture, display, record);
    assert.ok(record.mainWindowId);
    const { editor, probe, closed } = await windowsProbe(probeFile, app, record.mainWindowId, native.pid);
    const layout = layoutControls(app, page, record.mainWindowId, probe);
    const play = observePlay(page, events, probe);
    const { workspace, button, reading, status, position, press } = play;
    const preferenceKey = 'vns:preview-settings:' + fixture.project.id;
    const preferences = { blueprintDebug: true, blueprintBreakpoints: options.blueprintBreakpoints };
    await page.evaluate(({ key, saved }) => localStorage.setItem(key, JSON.stringify(saved)),
      { key: preferenceKey, saved: { ...preferences, engine: 'renpy' } });
    await page.reload();
    await openStoryMode(page, 'script');
    await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? '{}'), preferenceKey),
      { message: '旧试玩偏好应迁移到 Godot 内嵌模式并保留断点。' }).toMatchObject({ ...preferences, engine: 'godot', mode: 'embedded' });
    const receivedAt = new WeakMap<RuntimeEvent, number>();
    await page.exposeFunction('observeEmbeddedGodot', (event: RuntimeEvent) => {
      receivedAt.set(event, performance.now());
      events.push(event);
    });
    await page.evaluate(() => {
      const bridge = window as unknown as { observeEmbeddedGodot(event: RuntimeEvent): void };
      window.studio!.onRuntimeEvent(event => bridge.observeEmbeddedGodot(event));
    });
    function eventTime(event: RuntimeEvent) {
      const time = receivedAt.get(event);
      assert.ok(event.kind === 'preview' && event.engine === 'godot' && event.mode === 'embedded' && time !== undefined,
        '启动计时应来自本次接收的 Godot 内嵌试玩事件。');
      return time;
    }
    function startupTiming(session: Session, offset: number, actionAt: number, request?: RuntimeEvent) {
      const sessionEvents = events.slice(offset).filter(event => event.sessionId === session.id);
      const compiling = sessionEvents.find(event => event.phase === 'compiling');
      const running = sessionEvents.find(event => event.phase === 'running' && event.windowId);
      assert.ok(compiling, `会话 ${session.id} 缺少本轮编译事件。`);
      assert.ok(running && running.windowId === session.windowId && running.firstFramePending === false,
        `会话 ${session.id} 应在首帧完成后上报本次原生窗口。`);
      const compilingAt = eventTime(compiling);
      const runningAt = eventTime(running);
      const requestAt = request && eventTime(request);
      assert.ok(actionAt <= compilingAt && compilingAt <= runningAt, '试玩操作、编译和运行事件应按顺序到达。');
      if (requestAt !== undefined) assert.ok(actionAt <= requestAt && requestAt <= compilingAt, 'F5 重启请求应在按键后、新会话编译前到达。');
      return {
        sessionId: session.id, previousSessionId: request?.sessionId,
        actionToCompilingMs: Math.round(compilingAt - actionAt),
        actionToRunningMs: Math.round(runningAt - actionAt),
        compilingToRunningMs: Math.round(runningAt - compilingAt),
        requestToRunningMs: requestAt === undefined ? undefined : Math.round(runningAt - requestAt),
      };
    }
    await layout.resize(display.width, display.height, 1);
    await page.locator(`#node-${options.interactionId} .passage-header`).click();
    const initialOffset = events.length;
    const initialStart = performance.now();
    await page.getByRole('button', { name: '试玩互动', exact: true }).click();
    const session = await play.started(undefined, initialOffset);
    const initialTiming = startupTiming(session, initialOffset, initialStart);
    await play.interaction(session, options.interactionId);
    const initialVariables = position(session)!.variables;
    await expect(reading('存读档')).toBeEnabled();
    await reading('存读档').click();
    await expect.poll(() => play.flags(session)?.menu).toBe('slots');
    await expect(reading('关闭存读档')).toHaveAttribute('aria-pressed', 'true');
    await reading('关闭存读档').click();
    await expect.poll(() => play.flags(session)?.menu).toBeUndefined();
    await play.interaction(session, options.interactionId);
    assert.deepEqual(position(session)!.variables, initialVariables);
    const original = await layout.aligned(session, '初始互动');
    const presentation = await capturePresentation(root, output, fixture, app, page, probe, session);
    await press(session, 'F6');
    await status(session, 'paused');
    await expect(reading('快存')).toBeDisabled();
    await layout.aligned(session, '原生 F6 暂停');
    await page.getByRole('button', { name: '作品设置', exact: true }).click();
    const settings = page.getByRole('dialog', { name: '作品设置' });
    await expect(settings).toBeVisible();
    await layout.hidden(session, '作品设置不应被游戏遮挡');
    await settings.getByRole('button', { name: '完成', exact: true }).click();
    await expect(settings).toHaveCount(0);
    await layout.aligned(session, '关闭设置恢复视口');
    const main = await app.browserWindow(page);
    try {
      await main.evaluate(window => window.minimize());
      await expect.poll(() => main.evaluate(window => window.isMinimized())).toBe(true);
      await layout.hidden(session, '最小化隐藏试玩');
      await main.evaluate(window => window.restore());
      await layout.aligned(session, '恢复最小化的编辑器');
      await expect(settings).toHaveCount(0);
      await status(session, 'paused');
    } finally { await main.dispose(); }
    await button('继续').click();
    await status(session, 'running');
    await button('暂停').click();
    await status(session, 'paused');
    await press(session, 'F6');
    await status(session, 'running');

    await layout.resize(1080, 700, 1.125);
    const compact = await layout.aligned(session, '缩小窗口并放大界面');
    assert.ok(Math.abs(compact[2] - original[2]) > 20, '调整窗口后游戏视口应实际变宽或变窄。');
    assert.ok(await page.evaluate(() => window.innerWidth < 980));
    await button('蓝图调试').click();
    await expect(workspace.locator('.play-debug-pane')).toBeVisible();
    await layout.hidden(session, '窄屏调试不应被游戏遮挡');
    await layout.resize(display.width, display.height, 1);
    const debug = await layout.aligned(session, '宽屏调试');
    assert.ok(debug[2] < original[2] - 20, '宽屏调试侧栏应挤出可见的游戏空间。');
    await button('蓝图调试').click();
    await layout.aligned(session, '收起调试');

    const watch = workspace.locator('.play-watch');
    const cautionValue = watch.locator('.play-variable').filter({ hasText: '谨慎' }).locator('output');
    async function visitFriend(current: Session) {
      await press(current, '1');
      await status(current, 'paused');
      await expect(workspace.locator('.blueprint-debug-status')).toContainText('在断点执行前暂停');
      await expect.poll(() => play.latest(current, event => !!event.blueprintDebug)?.blueprintDebug)
        .toMatchObject({ sessionId: current.id, phase: 'paused', site: options.blueprintBreakpoints[0] });
      assert.equal(position(current)?.variables?.ai_caution, 0);
      await layout.aligned(current, '王生互动断点');
      await button('断点继续').click();
      await status(current, 'running');
      await expect.poll(() => position(current)).toMatchObject({ lineId: 'ai_friend_reply', variables: { ai_caution: 8, object_event_total: 7 } });
      await button('蓝图调试').click();
      await expect(cautionValue).toHaveText('0 → 8');
    }

    await reading('快存').click();
    await expect(reading('读快存')).toBeEnabled();
    await expect.poll(() => play.flags(session)?.canLoad).toBe(true);
    await visitFriend(session);
    await checkReading(play, session);
    await button('返回编辑').click();
    await expect(workspace).toHaveCount(0);
    await expect.poll(() => play.phase(session)).toBe('paused');
    await layout.hidden(session, '返回编辑应保留会话并隐藏游戏');
    await page.getByRole('button', { name: '返回试玩画面', exact: true }).click();
    await status(session, 'running');
    assert.equal(play.latest(session, event => !!event.windowId)?.windowId, session.windowId);
    await layout.aligned(session, '回到同一窗口');
    await expect(workspace.locator('.play-current-line')).toContainText('王生压低声音');
    await reading('读快存').click();
    await play.interaction(session, options.interactionId);
    const recent = watch.getByRole('button', { name: /^最近变化 · [1-9]\d*$/ });
    await recent.click();
    const history = watch.locator('.play-variable-history');
    const caution = history.locator('.play-variable-change').filter({ hasText: '谨慎' });
    await expect(caution.locator('output')).toHaveText(['8 → 0', '0 → 8']);
    await expect(caution.nth(1).getByRole('button', { name: /第 1 行/ })).toBeVisible();
    await caution.nth(1).scrollIntoViewIfNeeded();
    await expect(caution.first()).toBeInViewport({ ratio: .99 });
    await expect(caution.nth(1)).toBeInViewport({ ratio: .99 });
    await watch.screenshot({ path: path.join(output, 'aihong-variable-history.png') });
    await recent.click();
    await expect(history).toBeHidden();
    await layout.resize(1120, 720, 1.125);
    await layout.aligned(session, '缩放后点击字条');
    await press(session, 'note');
    await expect.poll(() => position(session)).toMatchObject({ lineId: 'ai_note_reply', variables: { ai_caution: 0, object_event_total: 7 } });
    const { nodeId, lineId, variables } = position(session)!;
    await reading('快存').click();
    await reading('回退').click();
    await play.interaction(session, options.interactionId);

    const initialMedia = await embeddedMedia(temp, session, fixture.project, options);
    const restarts: { session: Session; runName: string; restartMs: number; reusedMediaCount: number }[] = [];
    const restartTimings: ReturnType<typeof startupTiming>[] = [];
    let current = session;
    for (let round = 1; round <= 3; round++) {
      await visitFriend(current);
      await expect(reading('回退')).toBeEnabled();
      const restartOffset = events.length;
      const restartStart = performance.now();
      await press(current, 'F5');
      const next = await play.started(current, restartOffset);
      const restartMs = Math.round(performance.now() - restartStart);
      const requests = events.slice(restartOffset).filter(event => event.restartRequested);
      assert.deepEqual(requests.map(event => event.sessionId), [current.id], '每次原生 F5 应只触发当前会话的一次重启请求。');
      assert.notEqual(next.id, current.id);
      assert.equal(next.pid, session.pid, '同作品内嵌 F5 应保留 Godot 进程。');
      assert.equal(next.windowId, session.windowId, '同作品内嵌 F5 应保留原生游戏窗口。');
      restartTimings.push(startupTiming(next, restartOffset, restartStart, requests[0]));
      const media = await embeddedMedia(temp, next, fixture.project, options);
      assert.equal(media.hostName, initialMedia.hostName, '内嵌 F5 应保留原宿主目录。');
      assert.deepEqual(media.identities, initialMedia.identities, 'F5 应将 8 个未变化的隔离副本原样移入新会话。');
      await play.interaction(next, options.interactionId);
      assert.deepEqual(position(next)?.variables, initialVariables, 'F5 应从互动起点重建全部剧情变量。');
      await expect(cautionValue).toHaveText('0');
      await expect.poll(() => play.flags(next)).toMatchObject({ canBack: false, canLoad: true, mode: '', clean: false, reviewing: false });
      await expect(reading('回退')).toBeDisabled();
      await layout.aligned(next, `原生 F5 第 ${round} 次重建会话`);
      const startupPositions = events.slice(restartOffset).filter(event => event.sessionId === next.id && event.kind === 'position');
      for (const event of startupPositions) {
        assert.equal(event.nodeId, options.interactionId, '读快存前，新会话只能上报互动起点。');
        assert.equal(event.lineId, undefined, '重启时不应短暂显示上一轮对白。');
        assert.equal(event.variables?.ai_caution, 0, '重启时不应沿用上一轮的谨慎值。');
      }
      await reading('读快存').click();
      await expect.poll(() => position(next)).toMatchObject({ nodeId, lineId, variables });
      await expect(workspace.locator('.play-current-line')).toContainText('字条上只写了四个字。');
      await reading('回退').click();
      await play.interaction(next, options.interactionId);
      restarts.push({ session: next, runName: media.runName, restartMs, reusedMediaCount: media.identities.size });
      current = next;
    }
    await layout.resize(1440, 920, 1);
    const stage = page.locator('.preview-interaction-stage.editing');
    const report = workspace.getByRole('region', { name: '互动区域状态' });
    for (const [name, field] of [['检查线索', 'condition'], ['杨军爷', 'object'], ['查看字条', 'area']] as const) {
      const region = report.getByRole('button', { name: `定位互动区域 ${name}`, exact: true });
      await region.scrollIntoViewIfNeeded();
      await expect(region).toBeVisible();
      if (field === 'condition') await report.screenshot({ path: path.join(output, 'aihong-region-report.png') });
      await region.click();
      await expect(workspace).toHaveCount(0);
      await expect.poll(() => play.phase(current)).toBe('paused');
      await layout.hidden(current, `定位${name}时隐藏游戏窗口`);
      await expect(stage).toBeVisible();
      const selection = stage.getByRole('combobox', { name: '选择互动区域', exact: true });
      await expect(selection.locator('option:checked')).toHaveText(name);
      if (field === 'condition') {
        const conditions = stage.locator('.interaction-conditions');
        await expect(conditions).toHaveJSProperty('open', true);
        await expect(conditions.locator('.interaction-condition-fields')).toBeInViewport({ ratio: .95 });
        await expect(conditions.locator('summary')).toContainText('大于或等于9');
      } else if (field === 'object') {
        await expect(stage.getByRole('combobox', { name: '点击对象', exact: true }).locator('option:checked')).toContainText('杨军爷');
      } else {
        await expect(stage.locator('.interaction-hotspot[aria-pressed="true"]')).toContainText('查看字条');
      }
      await expect(page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'false');
      await page.screenshot({ path: path.join(output, `aihong-region-${field}.png`) });
      if (field === 'condition') await page.getByRole('button', { name: '暂停实时预览', exact: true }).click();
      if (field === 'object') await page.getByRole('group', { name: '预览内容' }).getByRole('button', { name: '结构', exact: true }).click();
      await page.getByRole('button', { name: '返回试玩画面', exact: true }).click();
      await status(current, 'running');
      await play.interaction(current, options.interactionId);
      await layout.aligned(current, `定位${name}后返回原会话`);
    }
    await button('停止试玩（Shift+F5）').click();
    await expect(workspace).toHaveCount(0);
    await closed(session);
    await expect.poll(() => godotHostNames(temp), { timeout: 15000, message: '停止重启后的试玩应释放整个 Godot 宿主目录。' }).toEqual([]);
    assert.deepEqual(events.filter(event => event.phase === 'failed' || event.kind === 'diagnostics'), []);
    const offset = events.length;
    const titleStart = performance.now();
    await page.getByRole('button', { name: '试玩', exact: true }).click();
    const title = await play.started(undefined, offset);
    assert.notEqual(title.pid, current.pid, '完整停止后启动标题试玩应创建新的 Godot 进程。');
    assert.notEqual(title.id, current.id, '完整停止后启动标题试玩应创建新的会话。');
    const titleTiming = startupTiming(title, offset, titleStart);
    await layout.aligned(title, '作品标题');
    await expect(workspace.locator('.play-origin')).toHaveAttribute('data-preview-origin', 'launch');
    await expect.poll(() => play.flags(title)).toMatchObject({ menu: 'title', canSlots: true, canSave: false, canLoad: false });
    await expect(reading('快存')).toHaveCount(0);
    await expect(reading('回顾')).toHaveCount(0);
    await expect(reading('存读档')).toBeEnabled();
    const controls = workspace.getByRole('group', { name: '阅读控制' });
    for (const pause of [true, false, true]) {
      const start = events.length;
      await press(title, '2');
      await expect(controls).toHaveAttribute('data-menu', 'uiWait');
      await expect(controls).toContainText('Esc 取消');
      await expect(controls.getByRole('button')).toHaveCount(0);
      await expect.poll(() => play.flags(title)).toMatchObject({ menu: 'uiWait', canSlots: false, canLoad: false, canSave: false });
      if (pause) {
        await press(title, 'F6');
        await status(title, 'paused');
        await expect(controls).toContainText('按钮操作已暂停');
        const waitingFrame = await probe(title, 'game');
        assert.ok(waitingFrame.image);
        await fs.writeFile(path.join(output, 'aihong-embedded-wait.png'), Buffer.from(waitingFrame.image, 'base64'));
        await controls.screenshot({ path: path.join(output, 'aihong-embedded-wait-controls.png') });
        await press(title, 'F6');
        await status(title, 'running');
        await expect(controls).toContainText('按钮操作等待中');
      }
      await press(title, 'Escape');
      await expect(controls).toHaveAttribute('data-menu', 'title');
      await expect(reading('存读档')).toBeEnabled();
      const menus = events.slice(start).filter(event => event.sessionId === title.id && event.reading).map(event => event.reading!.menu);
      assert.deepEqual(menus, ['uiWait', 'title'], '每次按键应只触发一次等待和取消，不能打开存档页。');
    }
    await reading('存读档').click();
    await expect(reading('关闭存读档')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => play.flags(title)?.menu).toBe('slots');
    await status(title, 'running');
    await layout.aligned(title, '标题读取存档');
    const frame = await probe(title, 'game');
    assert.ok(frame.image, '没有取得内嵌存档画面');
    await fs.writeFile(path.join(output, 'aihong-embedded-slots.png'), Buffer.from(frame.image, 'base64'));
    await reading('关闭存读档').click();
    await expect.poll(() => play.flags(title)?.menu).toBe('title');
    await expect(reading('存读档')).toHaveAttribute('aria-pressed', 'false');
    await button('停止试玩（Shift+F5）').click();
    await expect(workspace).toHaveCount(0);
    await closed(title);
    await expect.poll(() => godotHostNames(temp), { timeout: 15000, message: '停止标题试玩应释放整个 Godot 宿主目录。' }).toEqual([]);
    const sessionIds = [session.id, ...restarts.map(restart => restart.session.id), title.id];
    assert.equal(new Set(sessionIds).size, sessionIds.length, '每次试玩和 F5 都应分配全新的会话 ID。');
    assert.deepEqual(events.filter(event => event.phase === 'compiling').map(event => event.sessionId), sessionIds);
    let activeSessionId: string | undefined;
    for (const event of events) {
      if (event.phase === 'compiling') activeSessionId = event.sessionId;
      if (event.kind === 'position') assert.equal(event.sessionId, activeSessionId, '新会话开始编译后，旧会话不应再上报剧情位置。');
    }
    assert.deepEqual(events.slice(offset).filter(event => event.phase === 'failed'), []);
    assert.deepEqual(events.slice(offset).flatMap(event => event.diagnostics ?? []), []);
    assert.deepEqual(errors, []);
    const transitions = events.filter(event => event.phase || event.reading || event.kind === 'position' || event.restartRequested)
      .map(({ sessionId, engine, mode, phase, windowId, reading, lineId, nodeId, variables, restartRequested }) => ({ sessionId, engine, mode, phase, windowId, reading, lineId, nodeId, caution: variables?.ai_caution, restartRequested }));
    const { session: restarted, restartMs, reusedMediaCount } = restarts[0];
    const restartTimesMs = restarts.map(restart => restart.restartMs);
    const sortedTimes = [...restartTimesMs].sort((left, right) => left - right);
    const restartSummary = {
      count: restartTimesMs.length, minMs: sortedTimes[0], medianMs: sortedTimes[Math.floor(sortedTimes.length / 2)], maxMs: sortedTimes.at(-1),
      hostName: initialMedia.hostName, initialRunName: initialMedia.runName,
    };
    await fs.writeFile(path.join(output, 'embedded.json'), JSON.stringify({
      editor, session, restarted, restartMs, reusedMediaCount, restartTimesMs, restartSummary, restarts,
      eventTimings: { initial: initialTiming, restarts: restartTimings, title: titleTiming },
      title, presentation, measurements: layout.measurements, transitions,
    }, null, 2));
    const timings = [initialTiming, ...restartTimings, titleTiming];
    console.log('《哀鸿》Windows 内嵌实机通过，依次为首次互动、三轮 F5、停止后标题（毫秒）', {
      操作到编译: timings.map(timing => timing.actionToCompilingMs),
      操作到运行: timings.map(timing => timing.actionToRunningMs),
      F5请求到运行: restartTimings.map(timing => timing.requestToRunningMs),
      F5含轮询和探针: restartTimesMs,
    });
  } catch (error) {
    console.error(events.slice(-16).map(event => [event.phase ?? event.kind, event.message, event.lineId, event.reading?.menu, event.reading?.mode]), errors);
    const capture = await captureAuthorUiPage(app, page, page, root, fixture).catch(() => undefined);
    if (capture) await fs.writeFile(path.join(output, 'embedded-renderer-failure.png'), capture.png);
    throw error;
  } finally { if (!record.closeObserved) await closeAuthorUiElectron(app, record); }
}
