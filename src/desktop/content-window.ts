import { BrowserWindow, screen, type IpcMainEvent, type IpcMainInvokeEvent, type Rectangle } from 'electron';
import { desktopIpc as ipcMain } from './desktop-ipc';
import { desktopWindows, secureDesktopWindow } from './desktop-window-security';
import path from 'node:path';
import { checkedBrowserResourceSelection, type BrowserResourceSelection } from '../core/resource-session';
import { assertContentWindowRevision, contentWindowRequestSchema, contentWindowResultSchema, type ContentWindowContext, type ContentWindowResult } from '../core/content-window';

interface Options { editor: () => BrowserWindow; desktopDir: string; devUrl?: string }

export class ContentWindowController {
  private window?: BrowserWindow;
  private context?: ContentWindowContext;
  private bounds?: Rectangle;
  private loading?: Promise<void>;
  private sequence = 0;
  private pending?: { id: number; finish: (result: ContentWindowResult) => void };
  constructor(private options: Options) {}

  private owns(event: IpcMainInvokeEvent | IpcMainEvent, owner?: BrowserWindow) {
    return !!owner && !owner.isDestroyed() && event.sender === owner.webContents && desktopWindows.allows(event, ['editor', 'content']);
  }
  private assertOwner(event: IpcMainInvokeEvent, owner?: BrowserWindow) {
    if (!this.owns(event, owner)) throw new Error('请从当前作品的资源管理器执行此操作。');
  }
  private signal(open: boolean) {
    const editor = this.options.editor();
    if (!editor.isDestroyed() && !editor.webContents.isDestroyed()) editor.webContents.send('studio:content-window-state', open);
  }
  private update(context: ContentWindowContext) {
    if (!context?.project?.id || typeof context.session !== 'string' || !Number.isSafeInteger(context.revision)) throw new Error('资源管理器缺少有效的作品会话。');
    this.context = context;
    if (this.window && !this.window.isDestroyed()) this.window.webContents.send('studio:content-window-context', context);
  }
  private async open(context: ContentWindowContext) {
    this.update(context);
    if (this.window && !this.window.isDestroyed()) {
      const resource = this.window;
      await this.loading;
      if (!resource.isDestroyed()) { if (resource.isMinimized()) resource.restore(); resource.show(); resource.focus(); }
      return;
    }
    const owner = this.options.editor().getBounds(), saved = this.bounds;
    const area = screen.getDisplayMatching(saved ?? owner).workArea;
    const width = Math.min(saved?.width ?? 980, area.width), height = Math.min(saved?.height ?? 640, area.height);
    const bounds = { x: Math.max(area.x, Math.min(area.x + area.width - width, saved?.x ?? owner.x + 60)), y: Math.max(area.y, Math.min(area.y + area.height - height, saved?.y ?? owner.y + 90)), width, height };
    const resource = new BrowserWindow({ ...bounds, minWidth: Math.min(540, area.width), minHeight: Math.min(360, area.height),
      show: false, title: '资源管理器', backgroundColor: '#232b35', autoHideMenuBar: true,
      webPreferences: { preload: path.join(this.options.desktopDir, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false } });
    this.window = resource;
    resource.setMenuBarVisibility(false);
    secureDesktopWindow(resource, 'content', this.options);
    resource.webContents.on('render-process-gone', () => { if (!resource.isDestroyed()) resource.destroy(); });
    resource.on('page-title-updated', event => event.preventDefault());
    resource.on('close', event => {
      if (this.pending) { event.preventDefault(); return; }
      this.bounds = resource.getNormalBounds();
    });
    resource.on('closed', () => {
      if (this.window !== resource) return;
      this.window = undefined; this.context = undefined; this.loading = undefined;
      this.pending?.finish({ ok: false, message: '资源窗口已关闭。' }); this.pending = undefined;
      this.signal(false);
    });
    this.loading = this.options.devUrl ? resource.loadURL(new URL('#content-browser', this.options.devUrl).toString())
      : resource.loadFile(path.join(this.options.desktopDir, '..', 'dist', 'index.html'), { hash: 'content-browser' });
    try { await this.loading; if (!resource.isDestroyed()) { resource.show(); resource.focus(); this.signal(true); } }
    catch (error) { if (!resource.isDestroyed()) resource.destroy(); throw error; }
    finally { if (this.window === resource) this.loading = undefined; }
  }
  dispose() { if (this.window && !this.window.isDestroyed()) this.window.destroy(); this.context = undefined; }

  ownsResourceRequest(event: IpcMainInvokeEvent) { return !!this.context && this.owns(event, this.window); }

  registerHandlers() {
    ipcMain.on('studio:content-window-selection', (event, packet: BrowserResourceSelection | null) => {
      const current = this.context, editor = this.options.editor();
      if (!this.owns(event, this.window) || !current || !packet || editor.isDestroyed() || !checkedBrowserResourceSelection(current.project, current.session, packet)) return;
      editor.webContents.send('studio:content-window-selection', { session: current.session, assetId: packet.assetId });
    });
    ipcMain.handle('studio:content-window-open', (event, context) => { this.assertOwner(event, this.options.editor()); return this.open(context); });
    ipcMain.handle('studio:content-window-update', (event, context) => { this.assertOwner(event, this.options.editor()); if (this.window) this.update(context); });
    ipcMain.handle('studio:content-window-get', event => { this.assertOwner(event, this.window); return this.context ?? null; });
    ipcMain.handle('studio:content-window-close', event => { if (!this.owns(event, this.window)) this.assertOwner(event, this.options.editor()); this.window?.close(); });
    ipcMain.handle('studio:content-window-action', async (event, raw: unknown) => {
      this.assertOwner(event, this.window);
      const request = contentWindowRequestSchema.parse(raw), editor = this.options.editor(), resource = this.window;
      if (!this.context || editor.isDestroyed() || editor.webContents.isCrashed()) throw new Error('主编辑器未就绪。');
      assertContentWindowRevision(this.context, request);
      if (this.pending) throw new Error('请先完成上一个资源操作。');
      if (['edit', 'remove', 'open', 'create', 'createItemTable', 'import', 'dock', 'duplicateUiPage'].includes(request.operation.kind)) {
        if (editor.isMinimized()) editor.restore();
        editor.show(); editor.focus();
      }
      const result = await new Promise<ContentWindowResult>(finish => {
        const id = ++this.sequence;
        this.pending = { id, finish };
        editor.webContents.send('studio:content-window-action', { id, request });
      });
      if (result.ok && resource === this.window && request.operation.kind === 'dock') resource?.close();
      if ((request.operation.kind === 'edit' || request.operation.kind === 'remove') && resource === this.window && resource && !resource.isDestroyed() && !resource.isMinimized() && editor.isFocused()) resource.focus();
      return result;
    });
    ipcMain.on('studio:content-window-result', (event, packet) => {
      if (!this.owns(event, this.options.editor()) || !this.pending || packet?.id !== this.pending.id) return;
      const result = contentWindowResultSchema.safeParse(packet.result);
      this.pending.finish(result.success ? result.data : { ok: false, message: '主编辑器返回的操作结果无效。' }); this.pending = undefined;
    });
  }
}
