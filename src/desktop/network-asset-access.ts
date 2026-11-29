import path from 'node:path';
import { promises as fs } from 'node:fs';
import type { Asset, Project } from '../core/model';
import { assetSourcePath, containedPath } from './project-store';
import { checkResourceLinksAsync } from './asset-local-path';

export type AssetOwner = Pick<Project, 'id' | 'name'>;
export type AssetReadOptions = { signal?: AbortSignal; retry?: boolean; settleOnAbort?: boolean };
export type NetworkAssetRequest = { project: AssetOwner; directory: string; assetName: string; share: string; file: string };
export type NetworkAssetPrompts = {
  confirm: (request: NetworkAssetRequest) => Promise<boolean>;
  cancelSlowRead?: (request: NetworkAssetRequest, finished: AbortSignal) => Promise<boolean>;
};

export function externalAssetFile(asset: Asset, relative = asset.path): string | undefined {
  return asset.externalFiles?.[relative] ?? (relative === asset.path ? asset.externalPath : undefined);
}

export function networkShare(file: string): string | undefined {
  let normalized = file.replaceAll('/', '\\');
  if (/^\\\\\?\\UNC\\/i.test(normalized)) normalized = '\\\\' + normalized.slice(8);
  if (/^\\\\\?\\[A-Za-z]:\\/.test(normalized)) normalized = normalized.slice(4);
  if (/^\\(?:\?\?\\|\\[?.]\\)/.test(normalized)) throw new Error('素材路径不能使用系统设备命名空间。');
  const invalidPart = (part: string) => /[<>:"|?*\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(part) || /[. ]$/.test(part) || /^(?:con|nul|aux|prn|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part);
  if (/^[A-Za-z]:\\/.test(normalized) && normalized.slice(3).split('\\').some(invalidPart)) throw new Error('本机素材路径不能使用设备名、数据流或不明确的路径。');
  if (process.platform === 'win32' && /^\\(?!\\)/.test(normalized)) throw new Error('本机素材须指定完整盘符或网络共享。');
  if (!normalized.startsWith('\\\\')) return;
  const parts = normalized.slice(2).split('\\');
  if (parts.length < 3 || parts.some(part => !part || invalidPart(part)) || /^(?:ipc\$|pipe|mailslot)$/i.test(parts[1])) throw new Error('网络素材必须明确指定服务器、共享文件夹和文件。');
  return `\\\\${parts[0]}\\${parts[1]}`;
}

export async function checkLocalAssetLinks(file: string, base = path.parse(file).root, signal?: AbortSignal, depth = 0): Promise<void> {
  if (!depth) await checkResourceLinksAsync(base, signal);
  const parts = path.relative(base, file).split(path.sep).filter(Boolean);
  if (depth >= 24 || parts.includes('..') || path.isAbsolute(path.relative(base, file))) throw new Error('素材路径离开允许的目录或经过过多链接。');
  let current = base;
  for (const [index, part] of parts.entries()) {
    signal?.throwIfAborted();
    current = path.join(current, part);
    const info = await fs.lstat(current).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; });
    if (!info) return;
    if (!info.isSymbolicLink()) continue;
    signal?.throwIfAborted();
    const target = await fs.readlink(current);
    if (networkShare(target)) throw new Error('素材链接指向未声明的网络共享，请在素材库直接引用共享文件并确认来源。');
    const resolved = path.resolve(path.dirname(current), target, ...parts.slice(index + 1));
    return checkLocalAssetLinks(resolved, base, signal, depth + 1);
  }
}

function waitFor<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const stopped = () => reject(signal.reason);
    signal.addEventListener('abort', stopped, { once: true });
    pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', stopped));
  });
}

type Reading = { controllers: Set<AbortController>; finished: AbortController; slow?: ReturnType<typeof setTimeout> };
const authorizedReads = new WeakMap<AbortSignal, string>();
export function assertNetworkAssetRead(file: string, signal?: AbortSignal) {
  const share = networkShare(file);
  if (share && (!signal || authorizedReads.get(signal) !== share.toLowerCase())) throw new Error('未授权读取网络素材。');
  signal?.throwIfAborted();
}
function permissionKey(request: NetworkAssetRequest) {
  const ownerPath = path.resolve(request.directory);
  return JSON.stringify([process.platform === 'win32' ? ownerPath.toLowerCase() : ownerPath, request.project.id, request.share.toLowerCase()]);
}

export class NetworkAssetAccess {
  private readonly decisions = new Map<string, boolean>();
  private readonly pending = new Map<string, Promise<boolean>>();
  private readonly reading = new Map<string, Reading>();
  private dialogs: Promise<unknown> = Promise.resolve();
  constructor(private readonly prompts: NetworkAssetPrompts, private readonly slowMs = 1500, private readonly timeoutMs = 20000) {}

  private permission(request: NetworkAssetRequest, retry?: boolean) {
    const key = permissionKey(request);
    const decision = this.decisions.get(key);
    if (decision !== undefined && (decision || !retry)) return Promise.resolve(decision);
    const active = this.pending.get(key);
    if (active) return active;
    const ask = this.dialogs.then(() => this.prompts.confirm(request)).then(allowed => {
      this.decisions.set(key, allowed === true);
      return allowed === true;
    }).finally(() => this.pending.delete(key));
    this.pending.set(key, ask);
    this.dialogs = ask.catch(() => false);
    return ask;
  }

  async read<T>(request: NetworkAssetRequest, operation: (signal: AbortSignal) => Promise<T>, options: AssetReadOptions = {}): Promise<T> {
    options.signal?.throwIfAborted();
    const allowed = this.permission(request, options.retry);
    if (!await (options.signal ? waitFor(allowed, options.signal) : allowed)) throw new Error(`未授权读取网络素材：${request.share}。如需重新授权，请在素材库选择“在文件夹中显示”。`);
    options.signal?.throwIfAborted();
    const key = permissionKey(request), controller = new AbortController();
    let group = this.reading.get(key);
    if (!group) {
      const active: Reading = { controllers: new Set(), finished: new AbortController() };
      this.reading.set(key, active); group = active;
      if (this.prompts.cancelSlowRead) active.slow = setTimeout(() => {
        void this.prompts.cancelSlowRead!(request, active.finished.signal).then(cancelled => {
          if (!cancelled || active.finished.signal.aborted) return;
          this.decisions.set(key, false);
          for (const member of active.controllers) member.abort(new Error('已取消网络素材读取。'));
        }, () => undefined);
      }, this.slowMs);
    }
    group.controllers.add(controller);
    authorizedReads.set(controller.signal, request.share.toLowerCase());
    const stop = () => controller.abort(options.signal?.reason);
    options.signal?.addEventListener('abort', stop, { once: true });
    const timeout = setTimeout(() => { this.decisions.set(key, false); controller.abort(new Error('网络素材读取超时，已停止等待。')); }, this.timeoutMs);
    let pending: Promise<T> | undefined;
    try { pending = operation(controller.signal); return await waitFor(pending, controller.signal); }
    finally {
      if (options.settleOnAbort && controller.signal.aborted) await pending?.catch(() => undefined);
      clearTimeout(timeout); group.controllers.delete(controller); authorizedReads.delete(controller.signal);
      if (!group.controllers.size) { group.finished.abort(); clearTimeout(group.slow); this.reading.delete(key); }
      options.signal?.removeEventListener('abort', stop);
    }
  }
}

let access = new NetworkAssetAccess({ confirm: async () => false });
export function configureNetworkAssetAccess(next: NetworkAssetAccess) {
  const previous = access;
  access = next;
  return () => { if (access === next) access = previous; };
}

export async function withProjectAssetFile<T>(project: AssetOwner, directory: string, asset: Asset, relative: string, operation: (file: string, signal?: AbortSignal) => Promise<T>, options: AssetReadOptions = {}): Promise<T> {
  options.signal?.throwIfAborted();
  const external = externalAssetFile(asset, relative), share = external && networkShare(external);
  if (external && share) return access.read({ project, directory, assetName: asset.name, share, file: external }, signal => operation(assetSourcePath(directory, asset, relative), signal), options);
  const declared = external ? path.resolve(external) : containedPath(directory, relative);
  await checkLocalAssetLinks(declared, external ? undefined : path.resolve(directory), options.signal);
  const resolved = assetSourcePath(directory, asset, relative);
  if (path.relative(declared, resolved)) await checkLocalAssetLinks(resolved, undefined, options.signal);
  options.signal?.throwIfAborted();
  return operation(resolved, options.signal);
}
