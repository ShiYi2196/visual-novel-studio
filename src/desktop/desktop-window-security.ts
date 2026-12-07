import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { BrowserWindow, IpcMain, IpcMainEvent, IpcMainInvokeEvent, WebContents } from 'electron';
import { desktopInvokeRoles, desktopSendRoles, type DesktopWindowRole } from './desktop-ipc-policy';

type SenderEvent = Pick<IpcMainInvokeEvent | IpcMainEvent, 'sender' | 'senderFrame'>;
type InvokeListener = (event: IpcMainInvokeEvent, ...args: any[]) => any;
type SendListener = (event: IpcMainEvent, ...args: any[]) => void;

function entryAddress(value: string) {
  try {
    const url = new URL(value);
    if (!['file:', 'http:', 'https:'].includes(url.protocol) || url.username || url.password) return undefined;
    url.hash = '';
    return url.href;
  } catch { return undefined; }
}

export function desktopEntryUrl(desktopDir: string, devUrl?: string) {
  const entry = entryAddress(devUrl || pathToFileURL(path.join(desktopDir, '..', 'dist', 'index.html')).href);
  if (!entry) throw new Error('编辑器入口地址无效。');
  return entry;
}

export function isDesktopEntry(entry: string, candidate: string) {
  return entryAddress(entry) !== undefined && entryAddress(candidate) === entryAddress(entry);
}

export function allowsDesktopNavigation(entry: string, target: string, mainFrame: boolean) {
  return mainFrame && isDesktopEntry(entry, target);
}

export class DesktopWindowRegistry {
  private windows = new WeakMap<WebContents, { role: DesktopWindowRole; entry: string }>();

  register(sender: WebContents, role: DesktopWindowRole, entry: string) {
    const address = entryAddress(entry);
    if (!address || sender.isDestroyed()) throw new Error('无法登记编辑器窗口。');
    if (this.windows.has(sender)) throw new Error('编辑器窗口已登记，不能重新分配权限。');
    this.windows.set(sender, { role, entry: address });
  }

  remove(sender: WebContents) { this.windows.delete(sender); }

  allows(event: SenderEvent, roles: readonly DesktopWindowRole[]) {
    const registered = this.windows.get(event.sender);
    try {
      return !!registered && !event.sender.isDestroyed() && event.senderFrame !== null && event.senderFrame === event.sender.mainFrame
        && roles.includes(registered.role) && isDesktopEntry(registered.entry, event.sender.getURL()) && isDesktopEntry(registered.entry, event.senderFrame.url);
    } catch { return false; }
  }

  assert(event: SenderEvent, roles: readonly DesktopWindowRole[]) {
    if (!this.allows(event, roles)) throw new Error('此操作不允许从当前窗口或页面发起。');
  }
}

export function createDesktopIpc(ipc: Pick<IpcMain, 'handle' | 'on'>, registry: DesktopWindowRegistry) {
  return {
    handle(channel: keyof typeof desktopInvokeRoles, listener: InvokeListener) {
      if (!Object.hasOwn(desktopInvokeRoles, channel)) throw new Error('IPC 操作尚未声明窗口权限：' + channel);
      ipc.handle(channel, (event, ...args) => {
        registry.assert(event, desktopInvokeRoles[channel]);
        return listener(event, ...args);
      });
    },
    on(channel: keyof typeof desktopSendRoles, listener: SendListener) {
      if (!Object.hasOwn(desktopSendRoles, channel)) throw new Error('IPC 消息尚未声明窗口权限：' + channel);
      ipc.on(channel, (event, ...args) => {
        if (registry.allows(event, desktopSendRoles[channel])) listener(event, ...args);
      });
    },
  };
}

export const desktopWindows = new DesktopWindowRegistry();

export function secureDesktopWindow(window: BrowserWindow, role: DesktopWindowRole, options: { desktopDir: string; devUrl?: string }) {
  const contents = window.webContents, entry = desktopEntryUrl(options.desktopDir, options.devUrl);
  desktopWindows.register(contents, role, entry);
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', event => { if (!allowsDesktopNavigation(entry, event.url, event.isMainFrame)) event.preventDefault(); });
  contents.on('will-frame-navigate', event => { if (!allowsDesktopNavigation(entry, event.url, event.isMainFrame)) event.preventDefault(); });
  contents.on('will-redirect', event => { if (!allowsDesktopNavigation(entry, event.url, event.isMainFrame)) event.preventDefault(); });
  contents.on('will-attach-webview', event => event.preventDefault());
  contents.once('destroyed', () => desktopWindows.remove(contents));
  return entry;
}
