import { spawn, type ChildProcess } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { assertNetworkAssetRead, networkShare } from './network-asset-access';

const worker = String.raw`
const fs = require('node:fs/promises'), path = require('node:path');
const file = process.argv[1];
let handle, initial, busy = true;
const stamp = info => [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join('/');
const fail = error => process.send({ error: error.message }, () => process.exit(1));
process.on('disconnect', () => process.exit(0));
process.on('message', async message => {
  try {
    if (busy || !handle || !Number.isSafeInteger(message.offset) || message.offset < 0 || !Number.isSafeInteger(message.length) || message.length < 0 || message.length > 1024 * 1024) throw Error('网络素材分块请求无效。');
    busy = true;
    const bytes = Buffer.alloc(message.length);
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, message.offset);
    if (stamp(await handle.stat({ bigint: true })) !== stamp(initial)) throw Error('正在读取的网络素材已改变。');
    busy = false;
    process.send({ bytes: bytes.subarray(0, bytesRead) });
  } catch (error) { fail(error); }
});
(async () => {
  const root = path.parse(file).root;
  let current = root;
  for (const part of file.slice(root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    if ((await fs.lstat(current)).isSymbolicLink()) throw Error('共享素材不能通过链接访问其他位置，请直接登记目标文件。');
  }
  handle = await fs.open(file, 'r'); initial = await handle.stat({ bigint: true });
  if (!initial.isFile() || initial.size > BigInt(Number.MAX_SAFE_INTEGER)) throw Error('网络素材不是普通文件。');
  const real = await fs.realpath(file);
  busy = false;
  process.send({ info: { real, size: Number(initial.size), stamp: stamp(initial) } });
})().catch(fail);
`;

export type NetworkFileInfo = { real: string; size: number; stamp: string };
export type NetworkFile = NetworkFileInfo & { read: (offset: number, length: number, signal?: AbortSignal) => Promise<Buffer>; close: () => Promise<void> };

export async function openNetworkFile(file: string, signal?: AbortSignal): Promise<NetworkFile> {
  assertNetworkAssetRead(file, signal);
  const source = /^\\\\\?\\UNC\\/i.test(file) ? '\\\\' + file.slice(8) : file;
  const child: ChildProcess = spawn(process.execPath, ['-e', worker, '--', source], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '' }, windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], serialization: 'advanced' });
  let failure: Error | undefined, rejectPending: ((error: Error) => void) | undefined;
  const fail = (error: Error) => { failure ??= error; rejectPending?.(failure); };
  const stopped = new Promise<void>(resolve => { child.once('close', () => { fail(new Error('网络文件读取进程已结束。')); resolve(); }); });
  child.on('error', fail);
  const close = async () => { if (child.exitCode === null && !child.killed) child.kill('SIGKILL'); await stopped; };
  async function response<T>(parse: (value: { info?: NetworkFileInfo; bytes?: Buffer; error?: string }) => T, current?: AbortSignal, command?: { offset: number; length: number }) {
    current?.throwIfAborted();
    if (failure) throw failure;
    if (rejectPending) throw new Error('同一素材不能同时读取多个文件块。');
    let received!: (message: Parameters<typeof parse>[0]) => void;
    const abort = () => { fail(current?.reason instanceof Error ? current.reason : new Error('网络素材读取已取消。')); void close(); };
    try {
      return await new Promise<T>((resolve, reject) => {
        rejectPending = reject;
        received = message => { try { if (message.error) throw new Error(message.error); resolve(parse(message)); } catch (error) { reject(error); } };
        child.once('message', received); current?.addEventListener('abort', abort, { once: true });
        if (command) child.send(command, error => { if (error) fail(error); });
      });
    } finally { rejectPending = undefined; child.removeListener('message', received); current?.removeEventListener('abort', abort); }
  }
  try {
    const info = await response(message => { if (!message.info) throw new Error('网络文件元数据不可用。'); return message.info; }, signal);
    if (networkShare(file)?.toLowerCase() !== networkShare(info.real)?.toLowerCase()) throw new Error('网络素材的真实位置与已授权共享不一致。');
    return { ...info, close, read(offset, length, active = signal) { return response(message => { if (!Buffer.isBuffer(message.bytes)) throw new Error('网络文件内容不可用。'); return message.bytes; }, active, { offset, length }); } };
  } catch (error) { await close(); throw error; }
}

export async function assetSourceInfo(file: string, signal?: AbortSignal): Promise<NetworkFileInfo> {
  if (networkShare(file)) {
    const source = await openNetworkFile(file, signal);
    try { return { real: source.real, size: source.size, stamp: source.stamp }; } finally { await source.close(); }
  }
  signal?.throwIfAborted();
  const real = await fs.realpath(file); signal?.throwIfAborted();
  const info = await fs.stat(real);
  if (!info.isFile()) throw new Error('素材不是普通文件。');
  return { real, size: info.size, stamp: `${info.size}/${info.mtimeMs}/${info.ctimeMs}` };
}

export async function readAssetBytes(file: string, limit: number, signal?: AbortSignal) {
  if (!networkShare(file)) return fs.readFile(file, { signal });
  const source = await openNetworkFile(file, signal);
  try {
    if (source.size > limit) throw new Error('网络素材超出本次读取的大小上限。');
    const result = Buffer.alloc(source.size);
    for (let offset = 0; offset < source.size;) {
      const bytes = await source.read(offset, Math.min(source.size - offset, 1024 * 1024), signal);
      if (!bytes.length) throw new Error('网络素材在读取时已改变。');
      bytes.copy(result, offset); offset += bytes.length;
    }
    return result;
  } finally { await source.close(); }
}

export async function copyNetworkFile(file: string, destination: string, signal: AbortSignal, exclusive = false) {
  const source = await openNetworkFile(file, signal);
  let handle;
  try {
    signal.throwIfAborted();
    handle = await fs.open(destination, exclusive ? 'wx' : 'w');
    for (let offset = 0; offset < source.size;) {
      const bytes = await source.read(offset, Math.min(source.size - offset, 1024 * 1024), signal);
      signal.throwIfAborted();
      if (!bytes.length) throw new Error('网络素材在复制时已改变。');
      await handle.writeFile(bytes); offset += bytes.length;
    }
  } finally { await Promise.all([source.close(), handle?.close()]); }
}
