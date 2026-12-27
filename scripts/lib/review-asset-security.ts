import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { createProject, type Project } from '../../src/core/model';
import { colorContrast, editorThemes, type EditorTheme } from '../../src/renderer/editor-theme';
import type { ReviewDesktopContext } from './review-desktop-context';
import { reviewDialogs } from './review-native-dialog';
import { openStoryMode } from './story-workspace';

const networkTitle = '读取网络共享素材';
const slowTitle = '正在等候网络素材';
const deniedShare = '\\\\vns-review.invalid\\not-approved';
const fixtureShare = '\\\\vns-review.invalid\\local-fixture';
const fixturePath = fixtureShare + '\\sample.png';
const codePath = 'scripts/review-inert.rpy';
const inert = '旧版脚本兼容素材，仅供查阅。\n';
const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
type NetworkEvent = { kind: 'open' | 'read' | 'stalled' | 'closed' | 'blocked'; file: string; offset?: number; length?: number; operation?: string };
type GameEvent = { executable: string; directory: string; book: string; pid?: number; closed: boolean; code?: number | null; signal?: NodeJS.Signals | null };
type MainProbe = { network: NetworkEvent[]; games: GameEvent[]; stallBody: boolean };
export type ReviewAssetProbe = () => Promise<MainProbe>;
type ProbeGlobal = typeof globalThis & { reviewAssetProbe?: MainProbe };

function fixturePng() {
  const png = new PNG({ width: 24, height: 16 });
  for (let offset = 0; offset < png.data.length; offset += 4) {
    png.data.set([40 + offset % 128, 100 + offset % 80, 210, 255], offset);
  }
  return PNG.sync.write(png);
}

async function installReviewAssetProbe(app: ElectronApplication, fixture: Buffer): Promise<ReviewAssetProbe> {
  await app.evaluate((_electron, { fixturePath, image }) => {
    const children = process.getBuiltinModule('node:child_process') as typeof import('node:child_process');
    const filesystem = process.getBuiltinModule('node:fs') as typeof import('node:fs');
    const { EventEmitter } = process.getBuiltinModule('node:events') as typeof import('node:events');
    const state = (globalThis as ProbeGlobal).reviewAssetProbe = { network: [], games: [], stallBody: false } as MainProbe;
    const bytes = Buffer.from(image, 'base64');
    const normalized = (name: string) => name.replaceAll('/', '\\').replace(/^\\\\\?\\UNC\\/i, '\\\\').toLowerCase();
    const isUnc = (value: unknown): value is string => typeof value === 'string' && /^\\\\(?![?.]\\)/.test(normalized(value));
    const blockDirectFs = (owner: object, keys: string[]) => {
      const methods = owner as Record<string, unknown>;
      for (const key of keys) {
        const method = methods[key];
        if (typeof method !== 'function') continue;
        methods[key] = new Proxy(method, { apply(target, receiver, args) {
          const remote = args.slice(0, key.startsWith('copyFile') ? 2 : 1).find(isUnc);
          if (remote) {
            state.network.push({ kind: 'blocked', file: remote, operation: key });
            throw new Error('验收禁止主进程直接访问 UNC。');
          }
          return Reflect.apply(target, receiver, args);
        } });
      }
    };
    const fileMethods = ['access', 'stat', 'lstat', 'realpath', 'readlink', 'readdir', 'open', 'readFile', 'copyFile'];
    blockDirectFs(filesystem, [...fileMethods, ...fileMethods.map(method => method + 'Sync'), 'exists', 'existsSync', 'createReadStream']);
    blockDirectFs(filesystem.promises, fileMethods);
    children.spawn = new Proxy(children.spawn, { apply(target, receiver, parameters) {
      const [executable, args, options] = parameters as [string, string[] | undefined, { env?: NodeJS.ProcessEnv } | undefined];
      const remote = args?.find(isUnc);
      if (remote) {
        if (normalized(remote) !== normalized(fixturePath) || executable !== process.execPath || args?.length !== 4 || args[0] !== '-e' || args[2] !== '--' || options?.env?.ELECTRON_RUN_AS_NODE !== '1') {
          state.network.push({ kind: 'blocked', file: remote, operation: 'spawn' });
          throw new Error('验收只允许注入指定网络素材读进程，不启动真实 UNC 进程。');
        }
        state.network.push({ kind: 'open', file: remote });
        const pipe = new EventEmitter(), stall = state.stallBody;
        let readCount = 0, killed = false;
        const fake = Object.assign(pipe, {
          exitCode: null,
          kill() {
            if (killed) return false;
            killed = true;
            state.network.push({ kind: 'closed', file: remote });
            setImmediate(() => pipe.emit('close', null, 'SIGKILL'));
            return true;
          },
          send({ offset, length }: { offset: number; length: number }, callback: (error: Error | null) => void) {
            readCount++;
            const stalled = stall && readCount === 2;
            state.network.push({ kind: stalled ? 'stalled' : 'read', file: remote, offset, length });
            setImmediate(() => {
              callback(null);
              if (!killed && !stalled) pipe.emit('message', { bytes: bytes.subarray(offset, offset + length) });
            });
            return true;
          },
        });
        Object.defineProperty(fake, 'killed', { get: () => killed });
        setImmediate(() => { if (!killed) pipe.emit('message', { info: { real: remote, size: bytes.length, stamp: 'local-fixture' } }); });
        return fake;
      }
      const child = Reflect.apply(target, receiver, parameters) as ReturnType<typeof children.spawn>;
      const book = args?.at(-1);
      if (args?.[0] === '--path' && args.at(-2) === '--' && book && normalized(book).endsWith('\\story.json')) {
        const run: GameEvent = { executable, directory: args[1], book, pid: child.pid, closed: false };
        state.games.push(run);
        child.once('close', (code, signal) => Object.assign(run, { closed: true, code, signal }));
      }
      return child;
    } });
  }, { fixturePath, image: fixture.toString('base64') });
  return () => app.evaluate(() => (globalThis as ProbeGlobal).reviewAssetProbe!);
}

async function changeReviewTheme(page: Page, theme: EditorTheme) {
  await page.getByRole('button', { name: '作品设置', exact: true }).click();
  const settings = page.getByRole('dialog', { name: '作品设置', exact: true });
  await settings.getByRole('button', { name: '编辑器外观', exact: true }).click();
  await settings.getByRole('group', { name: '编辑器配色', exact: true }).getByRole('button', { name: new RegExp('^' + editorThemes[theme].name) }).click();
  await expect(page.locator('html')).toHaveAttribute('data-editor-theme', theme);
  await settings.getByRole('button', { name: '关闭作品设置', exact: true }).click();
}

async function playTextContrast(play: Locator) {
  const targets = {
    '试玩状态': '.play-session-heading > div > span',
    '作品标题': '.play-session-heading h2',
    '试玩说明': '.play-session-tip',
    '预览起点标题': '.play-watch > h3:first-child',
    '预览起点名称': '.play-origin > strong',
    '预览起点详情': '.play-origin > p',
    '剧情入口说明': '.play-origin > span',
  };
  const toHex = (value: string) => {
    const parts = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(value);
    assert.ok(parts, `预期为不透明 sRGB 颜色：${value}`);
    return '#' + parts.slice(1).map(channel => Number(channel).toString(16).padStart(2, '0')).join('');
  };
  return Promise.all(Object.entries(targets).map(async ([name, selector]) => {
    const text = play.locator(selector);
    await expect(text).toBeVisible();
    const { foreground, background } = await text.evaluate(element => {
      const foreground = getComputedStyle(element).color;
      for (let surface: Element | null = element; surface; surface = surface.parentElement) {
        const background = getComputedStyle(surface).backgroundColor;
        if (background !== 'rgba(0, 0, 0, 0)') return { foreground, background };
      }
      throw new Error('未找到试玩文字底色。');
    });
    const ratio = colorContrast(toHex(foreground), toHex(background));
    assert.ok(ratio >= 4.5, `${name}对比度不足 4.5:1：${foreground} / ${background} = ${ratio.toFixed(2)}:1`);
    return { name, foreground, background, ratio: Number(ratio.toFixed(2)) };
  }));
}

export async function prepareReviewCodeAsset(project: Project, fixtureDirectory: string) {
  const source = path.join(fixtureDirectory, 'review-inert.rpy');
  await fs.writeFile(source, inert, { flag: 'wx' });
  project.assets.push({ id: 'review_inert', name: '旧版脚本兼容素材', kind: 'script', path: codePath, externalPath: source });
  return fs.realpath(source);
}

export async function checkReviewAssetSecurity(context: ReviewDesktopContext, source: string, registerProbe: (read: ReviewAssetProbe) => void) {
  const { app, page, project, profile, fixtureDirectory, check, capture, evidence } = context;
  const dialogs = await reviewDialogs(context), png = fixturePng(), probe = await installReviewAssetProbe(app, png);
  registerProbe(probe);
  evidence.injection = '核对原生弹窗参数，仅替换按钮应答和隔离工程选择。固定 PNG 在网络读进程 IPC 边界应答，不打开 UNC。记录 Godot 试玩子进程的启动和关闭。';
  const play = page.locator('.play-workspace');
  await check('旧脚本仅保留为兼容素材，Godot 试玩不加载脚本', async () => {
    const passage = project.nodes.find(node => node.kind === 'passage')!;
    await openStoryMode(page, 'script');
    await page.locator('#line-' + passage.lines[0].id + ' .dialogue-input').click();
    await page.getByRole('button', { name: '作品设置', exact: true }).click();
    const settings = page.getByRole('dialog', { name: '作品设置', exact: true });
    await settings.getByRole('button', { name: '试玩设置', exact: true }).click();
    await settings.getByLabel('试玩方式', { exact: true }).selectOption('window');
    await settings.getByRole('button', { name: '使用当前段落', exact: true }).click();
    await settings.getByRole('button', { name: '开始试玩', exact: true }).click();
    await expect(play).toHaveAttribute('data-preview-state', 'running', { timeout: 90_000 });
    await expect(play.getByText('游戏正在独立窗口中运行')).toBeVisible();
    const { games } = await probe();
    assert.equal(games.length, 1);
    const [game] = games;
    assert.ok(game.pid && !game.closed);
    const session = path.dirname(game.book);
    assert.equal(await fs.realpath(path.dirname(session)), await fs.realpath(path.join(profile, 'temp')));
    assert.match(path.basename(session), /^vns-godot-[a-z0-9]{6}$/i);
    assert.equal(game.directory, path.join(session, 'player'));
    const book = JSON.parse(await fs.readFile(game.book, 'utf8'));
    assert.equal(book.entryId, passage.id);
    assert.equal(book.nodes[passage.id].lines[0].text, passage.lines[0].text);
    assert.ok(!Object.hasOwn(book.assets, 'review_inert'));
    for (const directory of [session, game.directory]) {
      assert.ok(!(await fs.readdir(directory)).some(name => /[.]rpyc?$/i.test(name)));
    }
    assert.equal(await fs.readFile(source, 'utf8'), inert);
    assert.deepEqual(await dialogs.records(), []);
    evidence.game = { executable: game.executable, pid: game.pid, sourceSha256: sha256(inert) };
    await capture('01-Godot独立窗口试玩');
  });
  await check('深浅主题的试玩状态和预览起点文字对比度至少 4.5:1', async () => {
    if (!await play.locator('.play-watch').isVisible()) await play.getByRole('button', { name: '运行状态', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-editor-theme', 'codexLight');
    const light = await playTextContrast(play);
    await changeReviewTheme(page, 'codexDark');
    const dark = await playTextContrast(play);
    evidence.playContrast = { codexLight: light, codexDark: dark };
    await capture('01b-深色主题试玩状态');
    await changeReviewTheme(page, 'codexLight');
  });
  await check('停止试玩后 Godot 子进程退出', async () => {
    await play.locator('.play-stop').click();
    await expect(play).toHaveCount(0);
    await expect.poll(async () => (await probe()).games.map(game => game.closed), { timeout: 15_000 }).toEqual([true]);
    assert.deepEqual(await dialogs.records(), []);
    await capture('02-停止Godot试玩');
  });

  const network = createProject('网络素材授权隔离夹具');
  const denied = { id: 'review_denied', name: '未允许的共享图片', kind: 'image' as const, path: 'assets/denied.png', externalPath: deniedShare + '\\sample.png' };
  const allowed = { id: 'review_allowed', name: '本地应答的共享图片', kind: 'image' as const, path: 'assets/allowed.png', externalPath: fixturePath };
  network.assets.push(denied, allowed);
  const networkFile = path.join(fixtureDirectory, 'network', 'project.vns.json');
  await fs.mkdir(path.dirname(networkFile));
  await fs.writeFile(networkFile, JSON.stringify(network), { flag: 'wx' });
  await dialogs.queue({ kind: 'open', path: networkFile });
  await page.getByRole('button', { name: '打开工程', exact: true }).click();
  await expect(page.locator('.project-title strong')).toHaveText(network.name);
  await expect(page.locator('.project-title')).toHaveAttribute('title', networkFile);
  assert.deepEqual((await probe()).network, []);

  const read = (relative: string, range?: string) => page.evaluate(async ({ relative, range }) => {
    let response: Response | undefined;
    try {
      response = await fetch(window.studio!.assetUrl(relative), { cache: 'no-store', signal: AbortSignal.timeout(10_000), headers: range ? { Range: range } : undefined });
      return { status: response.status, type: response.headers.get('Content-Type'), range: response.headers.get('Content-Range'), bytes: Array.from(new Uint8Array(await response.arrayBuffer())), error: null };
    } catch (error) { return { status: response?.status ?? 0, bytes: [], error: String(error) }; }
  }, { relative, range });
  const assertDenied = (result: Awaited<ReturnType<typeof read>>) => {
    assert.ok(result.status === 404 || result.status === 0 && result.error && !/TimeoutError|AbortError/.test(result.error), JSON.stringify(result));
  };
  const sharePrompt = async (index: number, share: string, file: string, name: string, button: string) => {
    await expect.poll(async () => (await dialogs.records()).length).toBe(index + 1);
    const record = (await dialogs.records())[index];
    assert.equal(record.title, networkTitle); assert.equal(record.selected, button); assert.ok(!record.unexpected);
    assert.deepEqual(record.buttons, ['不读取', '允许读取此共享']);
    for (const detail of [share, file, name, network.name, path.dirname(networkFile), 'Windows 身份验证信息']) assert.ok(record.detail?.includes(detail), `授权提示缺少：${detail}`);
  };
  await check('首次请求先提示网络来源，拒绝时没有进入读取进程或直接文件 I/O', async () => {
    await dialogs.queue({ kind: 'message', title: networkTitle, button: '不读取', hold: true });
    const pending = read(denied.path);
    try {
      await sharePrompt(1, deniedShare, denied.externalPath, denied.name, '不读取');
      assert.deepEqual((await probe()).network, []);
    } finally { await dialogs.release().catch(() => undefined); }
    assertDenied(await pending); assert.deepEqual((await probe()).network, []);
    assertDenied(await read(denied.path));
    assert.equal((await dialogs.records()).length, 2);
    assert.deepEqual((await probe()).network, []);
    await capture('03-拒绝网络来源后保持工程打开');
  });
  await check('明确允许另一共享后，真实素材协议返回注入 PNG 和 Range 边界', async () => {
    await dialogs.queue({ kind: 'message', title: networkTitle, button: '允许读取此共享', hold: true });
    const pending = read(allowed.path, 'bytes=16-31');
    try {
      await sharePrompt(2, fixtureShare, allowed.externalPath, allowed.name, '允许读取此共享');
      assert.deepEqual((await probe()).network, []);
    } finally { await dialogs.release().catch(() => undefined); }
    const result = await pending;
    assert.equal(result.status, 206); assert.equal(result.type, 'image/png');
    assert.equal(result.range, `bytes 16-31/${png.length}`); assert.deepEqual(Buffer.from(result.bytes), png.subarray(16, 32));
    await expect.poll(async () => (await probe()).network.map(event => event.kind)).toEqual(['open', 'read', 'read', 'closed']);
    await page.locator('[data-workspace-tab="assets"]').click();
    await page.getByLabel('资源显示范围').selectOption('all');
    const thumbnail = page.locator('[data-content-key="asset:review_allowed"] img');
    await expect.poll(() => thumbnail.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight])).toEqual([24, 16]);
    await capture('04-允许后真实资源缩略图');
    await page.locator('[data-workspace-tab="script"]').click();
    await expect(thumbnail).toHaveCount(0);
  });
  await check('网络响应头后停住首个数据块，慢读取消真实终止响应和读进程', async () => {
    const before = (await probe()).network.length;
    await app.evaluate(() => { (globalThis as ProbeGlobal).reviewAssetProbe!.stallBody = true; });
    await dialogs.queue({ kind: 'message', title: slowTitle, button: '取消读取', hold: true });
    const pending = read(allowed.path, 'bytes=16-31');
    try {
      await expect.poll(async () => (await dialogs.records()).length, { timeout: 7000 }).toBe(4);
      const request = (await dialogs.records())[3];
      assert.equal(request.title, slowTitle); assert.ok(!request.unexpected);
      assert.deepEqual(request.buttons, ['取消读取', '继续等待']); assert.equal(request.selected, '取消读取');
      assert.equal(request.detail, fixturePath);
      assert.deepEqual((await probe()).network.slice(before).map(event => event.kind), ['open', 'read', 'stalled']);
    } finally { await dialogs.release().catch(() => undefined); }
    const result = await pending;
    assert.ok(result.error && !/TimeoutError|AbortError/.test(result.error), '取消应使响应失败，而非等到探测超时。'); assert.deepEqual(result.bytes, []);
    await expect.poll(async () => (await probe()).network.slice(before).map(event => event.kind)).toEqual(['open', 'read', 'stalled', 'closed']);
    assertDenied(await read(allowed.path));
    assert.equal((await dialogs.records()).length, 4);
    await capture('05-取消慢读后保持工程打开');
  });
  const records = await dialogs.records();
  assert.ok(records.every(record => !record.unexpected));
  assert.equal(records[0].title, '打开作品'); assert.equal(records[0].selected, networkFile);
  const networkEvents = (await probe()).network;
  assert.ok(networkEvents.every(event => event.kind !== 'blocked' && event.file === fixturePath));
  assert.equal(networkEvents.filter(event => event.kind === 'open').length, networkEvents.filter(event => event.kind === 'closed').length);
  evidence.dialogs = records;
  evidence.syntheticPng = { sha256: sha256(png), bytes: png.length };
}
