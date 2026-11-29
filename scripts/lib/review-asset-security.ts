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

const codeTitle = '信任作品中的原生代码';
const networkTitle = '读取网络共享素材';
const slowTitle = '正在等候网络素材';
const deniedShare = '\\\\vns-review.invalid\\not-approved';
const fixtureShare = '\\\\vns-review.invalid\\local-fixture';
const fixturePath = fixtureShare + '\\sample.png';
const codePath = 'scripts/review-inert.rpy';
const inert = 'label review_asset_security_fixture:\n    return\n';
const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
type Dialogs = Awaited<ReturnType<typeof reviewDialogs>>;
type NetworkEvent = { kind: 'open' | 'read' | 'stalled' | 'closed' | 'blocked'; file: string; offset?: number; length?: number; operation?: string };
type RenpyEvent = { command: string; directory: string; pid?: number; closed: boolean; code?: number | null; signal?: NodeJS.Signals | null };
type MainProbe = { network: NetworkEvent[]; renpy: RenpyEvent[]; stallBody: boolean };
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
    const state = (globalThis as ProbeGlobal).reviewAssetProbe = { network: [], renpy: [], stallBody: false } as MainProbe;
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
      if (args?.[0] && /[\\/]renpy\.py$/i.test(args[0])) {
        const run: RenpyEvent = { command: args.at(-1)!, directory: args.at(-2)!, pid: child.pid, closed: false };
        state.renpy.push(run);
        child.once('close', (code, signal) => Object.assign(run, { closed: true, code, signal }));
      }
      return child;
    } });
  }, { fixturePath, image: fixture.toString('base64') });
  return () => app.evaluate(() => (globalThis as ProbeGlobal).reviewAssetProbe!);
}

async function fingerprint(dialogs: Dialogs, index: number, project: Project, relative: string, source: string, contents: string, button: string) {
  await expect.poll(async () => (await dialogs.records()).length).toBe(index + 1);
  const record = (await dialogs.records())[index];
  assert.equal(record.title, codeTitle); assert.equal(record.selected, button); assert.ok(!record.unexpected);
  assert.deepEqual(record.buttons, ['取消', '信任此精确指纹']);
  for (const text of [project.name, `game/${relative}`, source, sha256(contents)]) assert.ok((record.detail ?? '').includes(text), `指纹提示缺少：${text}`);
  const digest = /完整内容指纹：([0-9a-f]{64})/.exec(record.detail ?? '')?.[1];
  assert.ok(digest);
  return digest;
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
    '占位标题': '.play-placeholder > strong',
    '占位正文': '.play-placeholder > p:first-of-type',
    '重试说明': '.play-placeholder > p:last-of-type',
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
  project.assets.push({ id: 'review_inert', name: '无副作用的隔离脚本', kind: 'script', path: codePath, externalPath: source });
  return fs.realpath(source);
}

export async function checkReviewAssetSecurity(context: ReviewDesktopContext, source: string, registerProbe: (read: ReviewAssetProbe) => void) {
  const { app, page, project, projectFile, profile, fixtureDirectory, check, capture, evidence } = context;
  const dialogs = await reviewDialogs(context), png = fixturePng(), probe = await installReviewAssetProbe(app, png);
  registerProbe(probe);
  evidence.injection = '原生弹窗调用的所属窗口、标题、选项和详细信息由 reviewDialogs 核对；仅替换按钮应答与隔离工程选择，不替换信任判断。固定 PNG 在网络读进程 IPC 边界应答，不打开 UNC；原生 SDK 子进程记录后原样启动。截图为真实编辑器画面，不是系统弹窗截图。';
  const play = page.locator('.play-workspace');
  const codeChoice = (button: string, hold = false) => ({ kind: 'message' as const, title: codeTitle, button, hold });
  const verifyNoSdk = async (count: number) => assert.equal((await probe()).renpy.length, count);
  const codeProofs: string[] = [];
  evidence.codeFingerprints = codeProofs;

  await check('拒绝原生代码指纹，授权等待中及拒绝后均未启动 SDK', async () => {
    await dialogs.queue(codeChoice('取消', true));
    await page.getByRole('button', { name: '试玩', exact: true }).click();
    try {
      codeProofs.push(await fingerprint(dialogs, 0, project, codePath, source, inert, '取消'));
      await verifyNoSdk(0);
    } finally { await dialogs.release().catch(() => undefined); }
    await expect(play).toHaveAttribute('data-preview-state', 'failed');
    await expect(play.locator('.play-placeholder')).toContainText('未信任此作品的原生代码指纹');
    await verifyNoSdk(0);
    await capture('01-拒绝原生代码');
  });
  await check('深浅主题的试玩占位和预览起点文字对比度至少 4.5:1', async () => {
    await expect(page.locator('html')).toHaveAttribute('data-editor-theme', 'codexLight');
    const light = await playTextContrast(play);
    await changeReviewTheme(page, 'codexDark');
    const dark = await playTextContrast(play);
    evidence.playContrast = { codexLight: light, codexDark: dark };
    await capture('01b-深色主题试玩占位');
    await changeReviewTheme(page, 'codexLight');
  });
  await check('显式批准同一个精确指纹，安全夹具真实编译并启动试玩', async () => {
    await play.getByLabel('试玩显示方式').selectOption('window');
    await dialogs.queue(codeChoice('信任此精确指纹', true));
    await page.getByRole('button', { name: '重试试玩', exact: true }).click();
    try {
      assert.equal(await fingerprint(dialogs, 1, project, codePath, source, inert, '信任此精确指纹'), codeProofs[0]);
      await verifyNoSdk(0);
    } finally { await dialogs.release().catch(() => undefined); }
    await expect(play).toHaveAttribute('data-preview-state', 'running', { timeout: 90_000 });
    await expect(play.getByText('游戏正在独立窗口中运行')).toBeVisible();
    const runs = (await probe()).renpy;
    assert.deepEqual(runs.map(run => run.command), ['compile', 'run']);
    assert.ok(runs.every(run => run.pid && run.directory === runs[0].directory));
    assert.equal(runs[0].code, 0);
    const build = await fs.realpath(runs[0].directory), relative = path.relative(profile, build);
    assert.ok(relative.startsWith('builds' + path.sep) && !path.isAbsolute(relative));
    const copied = path.join(build, 'game', codePath);
    assert.equal(sha256(await fs.readFile(copied)), sha256(inert));
    assert.ok((await fs.stat(copied + 'c')).size > 0);
    await capture('02-精确授权后真实试玩');
    await play.locator('.play-stop').click();
    await expect(play).toHaveCount(0);
    await expect.poll(async () => (await probe()).renpy.every(run => run.closed)).toBe(true);
    evidence.approved = { fingerprint: codeProofs[0], sourceSha256: sha256(inert), build };
  });
  await check('分别改变源字节和最终游戏路径，均须重新核对指纹', async () => {
    const restart = (input: Project) => page.evaluate(input => window.studio!.preview(input, { mode: 'window' }), input);
    const saved = JSON.parse(await fs.readFile(projectFile, 'utf8')) as Project;
    const updated = inert + '\n', moved = 'scripts/review-inert-moved.rpy';
    await fs.writeFile(source, updated);
    await dialogs.queue(codeChoice('取消'));
    const denied = await restart(saved);
    assert.equal(denied.ok, false); assert.match(JSON.stringify(denied.diagnostics), /未信任此作品的原生代码指纹/);
    codeProofs.push(await fingerprint(dialogs, 2, project, codePath, source, updated, '取消'));
    await verifyNoSdk(2);
    await fs.writeFile(source, inert);
    const relocated = { ...saved, assets: saved.assets.map(asset => asset.id === 'review_inert' ? { ...asset, path: moved } : asset) };
    await dialogs.queue(codeChoice('取消'));
    const deniedMove = await restart(relocated);
    assert.equal(deniedMove.ok, false); assert.match(JSON.stringify(deniedMove.diagnostics), /未信任此作品的原生代码指纹/);
    codeProofs.push(await fingerprint(dialogs, 3, project, moved, source, inert, '取消'));
    assert.equal(new Set(codeProofs).size, 3); await verifyNoSdk(2);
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
      await sharePrompt(5, deniedShare, denied.externalPath, denied.name, '不读取');
      assert.deepEqual((await probe()).network, []);
    } finally { await dialogs.release().catch(() => undefined); }
    assertDenied(await pending); assert.deepEqual((await probe()).network, []);
    assertDenied(await read(denied.path));
    assert.equal((await dialogs.records()).length, 6);
    assert.deepEqual((await probe()).network, []);
    await capture('03-拒绝网络来源后保持工程打开');
  });
  await check('明确允许另一共享后，真实素材协议返回注入 PNG 和 Range 边界', async () => {
    await dialogs.queue({ kind: 'message', title: networkTitle, button: '允许读取此共享', hold: true });
    const pending = read(allowed.path, 'bytes=16-31');
    try {
      await sharePrompt(6, fixtureShare, allowed.externalPath, allowed.name, '允许读取此共享');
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
      await expect.poll(async () => (await dialogs.records()).length, { timeout: 7000 }).toBe(8);
      const request = (await dialogs.records())[7];
      assert.equal(request.title, slowTitle); assert.ok(!request.unexpected);
      assert.deepEqual(request.buttons, ['取消读取', '继续等待']); assert.equal(request.selected, '取消读取');
      assert.equal(request.detail, fixturePath);
      assert.deepEqual((await probe()).network.slice(before).map(event => event.kind), ['open', 'read', 'stalled']);
    } finally { await dialogs.release().catch(() => undefined); }
    const result = await pending;
    assert.ok(result.error && !/TimeoutError|AbortError/.test(result.error), '取消应使响应失败，而非等到探测超时。'); assert.deepEqual(result.bytes, []);
    await expect.poll(async () => (await probe()).network.slice(before).map(event => event.kind)).toEqual(['open', 'read', 'stalled', 'closed']);
    assertDenied(await read(allowed.path));
    assert.equal((await dialogs.records()).length, 8);
    await capture('05-取消慢读后保持工程打开');
  });
  const records = await dialogs.records();
  assert.ok(records.every(record => !record.unexpected));
  assert.equal(records[4].title, '打开作品'); assert.equal(records[4].selected, networkFile);
  const networkEvents = (await probe()).network;
  assert.ok(networkEvents.every(event => event.kind !== 'blocked' && event.file === fixturePath));
  assert.equal(networkEvents.filter(event => event.kind === 'open').length, networkEvents.filter(event => event.kind === 'closed').length);
  evidence.dialogs = records;
  evidence.syntheticPng = { sha256: sha256(png), bytes: png.length };
}
