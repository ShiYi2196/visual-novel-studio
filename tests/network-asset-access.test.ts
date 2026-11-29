import assert from 'node:assert/strict';
import nodeFs, { promises as fs } from 'node:fs';
import childProcesses from 'node:child_process';
import { EventEmitter } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { createProject, type Asset } from '../src/core/model';
import { withPortraitMetadata } from '../src/desktop/image-metadata';
import { checkLocalAssetLinks, configureNetworkAssetAccess, networkShare, NetworkAssetAccess, withProjectAssetFile, type NetworkAssetRequest } from '../src/desktop/network-asset-access';
import { openNetworkFile } from '../src/desktop/network-file-reader';
import { networkAssetResponse } from '../src/desktop/asset-response';
import { storedResourceName } from '../src/desktop/resource-paths';
import { serveProjectAsset } from '../src/desktop/project-asset-response';

const directory = path.resolve('artifacts/code-review-fixes-2026-11-29');
const file = '//fixture.invalid/illustrations/portrait.png';
const project = { id: 'network_fixture', name: '共享路径授权样例' };
const request: NetworkAssetRequest = { project, directory, file, share: '\\\\fixture.invalid\\illustrations', assetName: '立绘' };
const asset: Asset = { id: 'portrait', name: '立绘', kind: 'image', path: 'assets/portrait.png', externalPath: file };

function deferred<Value>() {
  let resolve!: (value: Value) => void;
  const promise = new Promise<Value>(done => { resolve = done; });
  return { promise, resolve };
}

test('拒绝或等待授权的立绘、协议和构建共用决议，开始前不探测模拟网络文件', async context => {
  const calls: string[] = [];
  for (const method of ['stat', 'lstat', 'realpath', 'open', 'readFile', 'access'] as const) context.mock.method(fs, method, async () => { calls.push(method); throw Error('禁止真实文件读取'); });
  const asked = deferred<NetworkAssetRequest>(), decision = deferred<boolean>();
  let questions = 0;
  context.after(configureNetworkAssetAccess(new NetworkAssetAccess({ confirm: async details => { questions++; asked.resolve(details); return decision.promise; } })));
  const owner = createProject(project.name);
  owner.assets.push(asset);
  owner.characters.push({ id: 'hero', name: '角色', color: '#ffffff', expressions: [{ id: 'normal', name: '普通', assetId: asset.id }] });
  const metadata = withPortraitMetadata(owner, directory);
  const protocol = assert.rejects(serveProjectAsset(owner, directory, asset, asset.path, new Request('https://example.invalid/portrait')), /未授权读取网络素材/);
  const first = await asked.promise;
  assert.equal(first.project.id, owner.id); assert.equal(first.share, request.share); assert.equal(first.file, file);
  assert.equal(questions, 1); assert.equal(calls.length, 0);
  decision.resolve(false);
  assert.equal(await metadata, owner); await protocol;
  await assert.rejects(withProjectAssetFile(owner, directory, asset, asset.path, async () => { calls.push('copy'); }), /未授权/);
  assert.equal(questions, 1); assert.equal(calls.length, 0);
});

test('授权按工程 ID、目录和共享隔离，主动重试只替换当前共享的拒绝决定', async () => {
  let questions = 0, reads = 0;
  const access = new NetworkAssetAccess({ confirm: async () => ++questions === 2 });
  const read = () => Promise.resolve(++reads);
  await assert.rejects(access.read(request, read), /未授权/);
  await assert.rejects(access.read(request, read), /未授权/);
  assert.equal(reads, 0); assert.equal(questions, 1);
  assert.equal(await access.read(request, read, { retry: true }), 1);
  assert.equal(await access.read({ ...request, share: request.share.toUpperCase(), file: '//fixture.invalid/illustrations/second.png' }, read), 2);
  await assert.rejects(access.read({ ...request, directory: path.join(directory, 'other') }, read), /未授权/);
  await assert.rejects(access.read({ ...request, project: { ...project, id: 'other' } }, read), /未授权/);
  await assert.rejects(access.read({ ...request, share: '\\\\fixture.invalid\\other' }, read), /未授权/);
  assert.equal(questions, 5); assert.equal(reads, 2);
});

test('请求撤销或慢读取取消后不进入下一次 I/O；用户主动引用本机外部不询问', async context => {
  const pending = deferred<boolean>(), asked = deferred<void>();
  const before = new NetworkAssetAccess({ confirm: async () => { asked.resolve(); return pending.promise; } });
  const cancel = new AbortController();
  let reads = 0;
  const denied = assert.rejects(before.read(request, async () => ++reads, { signal: cancel.signal }), /已停止样例/);
  await asked.promise; cancel.abort(new Error('已停止样例')); await denied; pending.resolve(true);
  assert.equal(reads, 0);
  const unblock = deferred<void>(), settled = deferred<void>();
  const slow = new NetworkAssetAccess({ confirm: async () => true, cancelSlowRead: async () => true }, 1, 10000);
  await assert.rejects(slow.read(request, async signal => {
    try { await unblock.promise; signal.throwIfAborted(); reads++; } finally { settled.resolve(); }
  }), /已取消网络素材读取/);
  unblock.resolve(); await settled.promise; assert.equal(reads, 0);
  let prompts = 0;
  context.after(configureNetworkAssetAccess(new NetworkAssetAccess({ confirm: async () => { prompts++; return false; } })));
  const local = path.resolve(directory, 'local-placeholder.png');
  assert.equal(await withProjectAssetFile(project, directory, { ...asset, externalPath: local }, asset.path, async source => source), local);
  assert.equal(prompts, 0);
});

test('UNC、扩展 UNC 和配套文件识别不依赖网络；禁止设备名与隐藏的共享跳转', async context => {
  assert.equal(networkShare(file), request.share);
  assert.equal(networkShare('\\\\?\\UNC\\fixture.invalid\\illustrations\\portrait.png'), request.share);
  assert.equal(networkShare('C:\\local\\portrait.png'), undefined);
  for (const invalid of ['\\\\.\\pipe\\portrait', '\\\\?\\GLOBALROOT\\Device\\test', '//fixture.invalid/share/../other/a.png', '//fixture.invalid/IPC$/file.png', '//fixture.invalid/share/name. /a.png']) assert.throws(() => networkShare(invalid));
  const companion = 'assets/companion.png';
  const grouped: Asset = { ...asset, externalPath: undefined, externalFiles: { [companion]: file }, spine: { version: '4.2', atlasPath: 'assets/layout.atlas', pages: [{ name: 'page', path: companion, width: 1, height: 1 }], animations: [], skins: [], bounds: { x: 0, y: 0, width: 1, height: 1 } } };
  let prompts = 0, reads = 0;
  context.after(configureNetworkAssetAccess(new NetworkAssetAccess({ confirm: async details => { prompts++; assert.equal(details.file, file); return false; } })));
  await assert.rejects(withProjectAssetFile(project, directory, grouped, companion, async () => ++reads), /未授权/);
  assert.equal(prompts, 1); assert.equal(reads, 0);
});

test('相对素材或工程根的链接暗指共享：打开保留登记名，协议探测在链接本身停止', async context => {
  const relative = 'assets/portrait.png', leaf = path.join(directory, relative);
  let link = path.dirname(leaf);
  const probes: string[] = [];
  const inspect = (current: string) => { probes.push(current); return { isSymbolicLink: () => current === link }; };
  context.mock.method(nodeFs, 'lstatSync', inspect); context.mock.method(nodeFs, 'readlinkSync', () => file);
  context.mock.method(fs, 'lstat', async (current: string) => inspect(current)); context.mock.method(fs, 'readlink', async () => file);
  syncBuiltinESMExports();
  try {
    assert.equal(storedResourceName(directory, relative, asset.id), relative);
    await assert.rejects(checkLocalAssetLinks(leaf, directory), /网络共享/);
    link = directory;
    await assert.rejects(checkLocalAssetLinks(leaf, directory), /网络共享/);
    assert.ok(probes.includes(link)); assert.ok(!probes.includes(leaf)); assert.ok(probes.every(current => !current.includes('fixture.invalid')));
  } finally { context.mock.restoreAll(); syncBuiltinESMExports(); }
});

test('授权前不创建读进程；中途取消会终止正在等候系统读取的子进程', async context => {
  const launched = deferred<void>(), closed = deferred<void>();
  let children = 0, kills = 0;
  class Reader extends EventEmitter {
    killed = false; exitCode = null;
    kill() { this.killed = true; kills++; queueMicrotask(() => { this.emit('close', null, 'SIGKILL'); closed.resolve(); }); return true; }
  }
  context.mock.method(childProcesses, 'spawn', () => { children++; launched.resolve(); return new Reader(); });
  syncBuiltinESMExports();
  try {
    await assert.rejects(openNetworkFile(file), /未授权/); assert.equal(children, 0);
    const access = new NetworkAssetAccess({ confirm: async () => true }), stop = new AbortController();
    const reading = assert.rejects(access.read(request, active => openNetworkFile(file, active), { signal: stop.signal }), /停止读取/);
    await launched.promise; stop.abort(new Error('停止读取')); await reading; await closed.promise;
    assert.equal(children, 1); assert.equal(kills, 1);
  } finally { context.mock.restoreAll(); syncBuiltinESMExports(); }
});

test('已返回媒体响应后慢速数据块仍可取消，空闲播放期间不计入读取超时', async () => {
  const started = deferred<void>(), stopped = deferred<void>(), closed = deferred<void>();
  let questions = 0;
  const access = new NetworkAssetAccess({ confirm: async () => { questions++; return true; }, cancelSlowRead: async () => true }, 5, 10000);
  const response = await access.read(request, signal => networkAssetResponse({ size: 128, real: file, stamp: 'mock', close: async () => { closed.resolve(); },
    read: async (_offset, length, active) => {
      if (length <= 64) return Buffer.alloc(length);
      started.resolve();
      return new Promise<Buffer>((_resolve, reject) => active!.addEventListener('abort', () => { stopped.resolve(); reject(active!.reason); }, { once: true }));
    },
  }, new Request('https://example.invalid/clip'), signal, (read, active) => access.read(request, read, { signal: active })));
  assert.equal(response.status, 200);
  const failure = assert.rejects(response.arrayBuffer(), /已取消网络素材读取/);
  await started.promise; await failure; await stopped.promise; await closed.promise;
  assert.equal(questions, 1);
});
