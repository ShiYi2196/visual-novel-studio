import { BrowserWindow, dialog, type IpcMainInvokeEvent } from 'electron';
import { desktopIpc as ipcMain } from './desktop-ipc';
import { imageCopyBytes, imageCopyName, writeImageCopy } from './asset-image-copy';

export function registerImageCopyHandler(owns: (event: IpcMainInvokeEvent) => boolean) {
  ipcMain.handle('studio:image-copy', async (event, name: unknown, png: unknown) => {
    const owner = BrowserWindow.fromWebContents(event.sender);
    if (!owns(event) || !owner || typeof name !== 'string' || name.length > 1024) throw new Error('请从资源管理器的图片预览另存副本。');
    const bytes = imageCopyBytes(png);
    const selected = await dialog.showSaveDialog(owner, { title: '另存图片副本', defaultPath: imageCopyName(name), filters: [{ name: 'PNG 图片', extensions: ['png'] }] });
    if (selected.canceled || !selected.filePath || owner.isDestroyed() || !owns(event)) return null;
    await writeImageCopy(selected.filePath, bytes);
    return selected.filePath;
  });
}
