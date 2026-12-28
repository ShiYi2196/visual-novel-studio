import { editorPluginCancelKeySchema, extensionWindowActionSchema, extensionWindowContextSchema, extensionWindowResultSchema, type ExtensionWindowContext, type ExtensionWindowResult } from '../core/extension-window';
import { BrowserWindow, screen, type IpcMainInvokeEvent, type Rectangle } from 'electron';
import { desktopIpc as ipcMain } from './desktop-ipc';
import { desktopWindows, secureDesktopWindow } from './desktop-window-security';
import path from 'node:path';
import { z } from 'zod';
import { ExtensionWindowActions } from './extension-window-actions';

const packageIdSchema = z.string().min(1).optional();
const actionResultMessageSchema = z.object({ id: z.number().int().positive(), result: z.unknown() });

export class ExtensionWindowController {
  private window?: BrowserWindow;
  private loading?: Promise<void>;
  private context?: ExtensionWindowContext;
  private signature = '';
  private bounds?: Rectangle;
  private busy = false;
  private contextRead = false;
  private initialNavigation?: { packageId: string };
  private actions = new ExtensionWindowActions();
  private handlersRegistered = false;

  constructor(private options: { editor: () => BrowserWindow; desktopDir: string; devUrl?: string; closing?: () => boolean; onContextChanged?: (context?: ExtensionWindowContext) => void }) {}

  currentContext() { return this.context; }

  claimEditorPluginRun(id: unknown) { this.actions.claimEditorPluginRun(id); }

  cancelEditorPluginRun(event: IpcMainInvokeEvent, cancelKey: string) {
    this.requireExtension(event);
    return this.actions.cancelEditorPluginRun(cancelKey);
  }

  private requireEditor(event: Pick<IpcMainInvokeEvent, 'sender' | 'senderFrame'>) {
    desktopWindows.assert(event, ['editor']);
    const editor = this.options.editor();
    if (!editor || editor.isDestroyed() || event.sender !== editor.webContents || event.senderFrame !== event.sender.mainFrame) throw new Error('此操作需要从主编辑器发起。');
    return editor;
  }

  private requireExtension(event: Pick<IpcMainInvokeEvent, 'sender' | 'senderFrame'>) {
    desktopWindows.assert(event, ['extensions']);
    const extension = this.window;
    if (!extension || extension.isDestroyed() || event.sender !== extension.webContents || event.senderFrame !== event.sender.mainFrame) throw new Error('此操作需要从扩展窗口发起。');
    return extension;
  }

  dialogOwner(event: IpcMainInvokeEvent) {
    if (this.options.closing?.()) throw new Error('主编辑器正在关闭，请稍后再操作扩展。');
    const extension = this.window;
    if (extension && !extension.isDestroyed() && event.sender === extension.webContents) return this.requireExtension(event);
    return this.requireEditor(event);
  }

  actionDialogOwner() {
    const extension = this.window;
    if (this.actions.pendingId && extension && !extension.isDestroyed()) return extension;
    const editor = this.options.editor();
    if (!editor || editor.isDestroyed()) throw new Error('主编辑器已关闭。');
    return editor;
  }

  private cancelAction(message = '窗口已关闭，返回结果已中止；重新打开作品可检查操作结果。') {
    const id = this.actions.pendingId;
    if (id !== undefined) this.actions.finish(id, { status: 'cancelled', message });
  }

  private update(raw: unknown) {
    const context = extensionWindowContextSchema.parse(raw);
    if (this.context && context.revision < this.context.revision) return;
    const signature = JSON.stringify(context);
    if (signature === this.signature) return;
    this.context = context;
    this.signature = signature;
    this.options.onContextChanged?.(context);
    const extension = this.window;
    if (extension && !extension.isDestroyed() && !extension.webContents.isDestroyed()) extension.webContents.send('studio:extensions-window-context', context);
  }

  private signal(open: boolean) {
    const editor = this.options.editor();
    if (editor && !editor.isDestroyed() && !editor.webContents.isDestroyed()) editor.webContents.send('studio:extensions-window-state', open);
  }

  private sendNavigation(extension: BrowserWindow, navigation: { packageId: string }) {
    if (this.window !== extension || extension.isDestroyed() || extension.webContents.isDestroyed() || this.initialNavigation !== navigation) return;
    extension.webContents.send('studio:extensions-window-navigate', navigation.packageId);
    if (this.contextRead) this.initialNavigation = undefined;
  }

  private rememberBounds(extension: BrowserWindow) {
    if (extension.isDestroyed()) return;
    this.bounds = extension.getNormalBounds();
    if (!extension.isMaximized() && !extension.isMinimized() && !extension.isFullScreen()) {
      const [positionX, positionY] = extension.getPosition(), [width, height] = extension.getSize();
      this.bounds = { x: positionX, y: positionY, width, height };
    }
  }

  async open(raw: unknown, rawPackageId?: unknown) {
    const packageId = packageIdSchema.parse(rawPackageId), editor = this.options.editor();
    if (!editor || editor.isDestroyed() || editor.webContents.isDestroyed()) throw new Error('主编辑器已关闭。');
    this.update(raw);
    const existing = this.window;
    if (existing && !existing.isDestroyed()) {
      if (packageId !== undefined) {
        const navigation = { packageId };
        this.initialNavigation = navigation;
        this.sendNavigation(existing, navigation);
      }
      await this.loading;
      if (this.window === existing && !existing.isDestroyed()) {
        if (existing.isMinimized()) existing.restore();
        existing.show();
        existing.focus();
      }
      return;
    }

    const editorBounds = editor.getBounds(), saved = this.bounds;
    const area = screen.getDisplayMatching(saved ?? editorBounds).workArea;
    const width = Math.min(saved?.width ?? 1100, area.width), height = Math.min(saved?.height ?? 800, area.height);
    const bounds = {
      x: Math.max(area.x, Math.min(area.x + area.width - width, saved?.x ?? editorBounds.x + 70)),
      y: Math.max(area.y, Math.min(area.y + area.height - height, saved?.y ?? editorBounds.y + 50)),
      width,
      height,
    };
    const extension = new BrowserWindow({ ...bounds, minWidth: Math.min(640, area.width), minHeight: Math.min(480, area.height),
      title: '扩展', backgroundColor: '#1c2024', show: false, movable: true, resizable: true,
      webPreferences: { preload: path.join(this.options.desktopDir, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
    extension.setBounds(bounds);
    this.window = extension;
    this.busy = false;
    this.contextRead = false;
    this.initialNavigation = packageId === undefined ? undefined : { packageId };
    extension.setMenuBarVisibility(false);
    secureDesktopWindow(extension, 'extensions', this.options);
    extension.on('close', event => {
      this.rememberBounds(extension);
      if (this.busy || this.actions.pendingId) {
        event.preventDefault();
        if (!extension.webContents.isDestroyed()) extension.webContents.send('studio:extensions-window-close-blocked');
      }
    });
    extension.on('closed', () => {
      if (this.window !== extension) return;
      this.window = undefined;
      this.loading = undefined;
      this.busy = false;
      this.contextRead = false;
      this.context = undefined;
      this.options.onContextChanged?.();
      this.signature = '';
      this.initialNavigation = undefined;
      this.cancelAction();
      this.signal(false);
    });
    extension.webContents.on('render-process-gone', () => {
      if (this.window !== extension) return;
      this.busy = false;
      this.cancelAction('扩展窗口意外退出，返回结果已中止；重新打开作品可检查操作结果。');
      if (!extension.isDestroyed()) extension.destroy();
    });
    const loading = this.options.devUrl
      ? extension.loadURL(new URL('#extensions', this.options.devUrl).toString())
      : extension.loadFile(path.join(this.options.desktopDir, '..', 'dist', 'index.html'), { hash: 'extensions' });
    this.loading = loading;
    try {
      await loading;
      if (this.window === extension && !extension.isDestroyed()) { extension.show(); extension.focus(); this.signal(true); }
    } catch (error) {
      if (!extension.isDestroyed()) extension.destroy();
      throw error;
    } finally {
      if (this.loading === loading) this.loading = undefined;
    }
  }

  assertIdleForEditorClose() {
    if (this.busy || this.actions.pendingId) throw new Error('请先完成或取消扩展窗口中的操作，再关闭主编辑器。');
  }

  close() {
    const extension = this.window;
    if (extension && !extension.isDestroyed()) extension.close();
  }

  dispose() {
    this.busy = false;
    this.cancelAction();
    const extension = this.window;
    if (extension && !extension.isDestroyed()) { this.rememberBounds(extension); extension.destroy(); }
    this.window = undefined;
    this.loading = undefined;
    this.context = undefined;
    this.options.onContextChanged?.();
    this.signature = '';
    this.contextRead = false;
    this.initialNavigation = undefined;
  }

  registerHandlers() {
    if (this.handlersRegistered) return;
    this.handlersRegistered = true;
    ipcMain.handle('studio:extensions-window-open', (event, context: unknown, packageId?: unknown) => { this.requireEditor(event); return this.open(context, packageId); });
    ipcMain.handle('studio:extensions-window-close', event => { this.dialogOwner(event); this.close(); });
    ipcMain.handle('studio:extensions-window-update', (event, context: unknown) => { this.requireEditor(event); this.update(context); });
    ipcMain.handle('studio:extensions-window-get', event => {
      const extension = this.requireExtension(event), navigation = this.initialNavigation;
      this.contextRead = true;
      if (navigation) setImmediate(() => this.sendNavigation(extension, navigation));
      return this.context ?? null;
    });
    ipcMain.handle('studio:extensions-window-busy', (event, busy: unknown) => { this.requireExtension(event); this.busy = z.boolean().parse(busy); });
    ipcMain.handle('studio:extensions-window-action', (event, raw: unknown, rawCancelKey: unknown) => {
      this.requireExtension(event);
      const action = extensionWindowActionSchema.parse(raw), context = this.context;
      if (this.options.closing?.()) throw new Error('主编辑器正在关闭，请稍后再操作扩展。');
      if (!context) throw new Error('扩展上下文已关闭。');
      if (action.sessionKey !== context.sessionKey) throw new Error('作品已切换，请根据当前作品重新操作。');
      if (action.revision !== context.revision) throw new Error('作品已更改，请根据当前内容重新操作。');
      if (action.kind === 'save') {
        if (!context.canSave) throw new Error(context.blockedReason || '当前作品暂时不能保存，请先完成主编辑器中的操作。');
      } else if (context.blockedReason) throw new Error(context.blockedReason);
      if (this.actions.pendingId) throw new Error('上一个扩展操作还在等待主编辑器处理。');
      const editor = this.options.editor();
      if (!editor || editor.isDestroyed() || editor.webContents.isDestroyed()) throw new Error('主编辑器已关闭。');
      const cancelKey = action.kind === 'editor-plugin-run' ? editorPluginCancelKeySchema.parse(rawCancelKey) : undefined;
      return new Promise<ExtensionWindowResult>(resolve => {
        const id = this.actions.start(action.kind, result => {
          resolve(result);
          if (action.kind === 'open-workspace' && result.status === 'completed' && !editor.isDestroyed()) {
            if (editor.isMinimized()) editor.restore();
            editor.show();
            editor.focus();
          }
        }, cancelKey);
        try { editor.webContents.send('studio:extensions-window-action', { id, action }); }
        catch { this.actions.finish(id, { status: 'failed', message: '无法向主编辑器发送操作，请重新打开扩展窗口。' }); }
      });
    });
    ipcMain.on('studio:extensions-window-action-result', (event, raw: unknown) => {
      const editor = this.options.editor();
      if (!editor || editor.isDestroyed() || event.sender !== editor.webContents || event.senderFrame !== event.sender.mainFrame || !this.actions.pendingId) return;
      const message = actionResultMessageSchema.safeParse(raw);
      if (!message.success || message.data.id !== this.actions.pendingId) return;
      const parsed = extensionWindowResultSchema.safeParse(message.data.result);
      this.actions.finish(message.data.id, parsed.success ? parsed.data : { status: 'failed', message: '主编辑器返回的操作结果无效。' });
    });
  }
}
