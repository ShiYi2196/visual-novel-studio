import { BrowserWindow, dialog, type IpcMainInvokeEvent } from 'electron';
import { desktopIpc as ipcMain } from './desktop-ipc';
import { audioCopyBytes, audioCopyName, writeAudioCopy } from './asset-audio-copy';

export function registerAudioCopyHandler(owns: (event: IpcMainInvokeEvent) => boolean) {
  ipcMain.handle('studio:audio-copy', async (event, name: unknown, wav: unknown) => {
    const owner = BrowserWindow.fromWebContents(event.sender);
    if (!owns(event) || !owner || typeof name !== 'string' || name.length > 1024) throw new Error('请从资源管理器的音频预览另存副本。');
    const bytes = audioCopyBytes(wav);
    const selected = await dialog.showSaveDialog(owner, { title: '另存音频副本', defaultPath: audioCopyName(name), filters: [{ name: 'WAV 音频', extensions: ['wav'] }] });
    if (selected.canceled || !selected.filePath || owner.isDestroyed() || !owns(event)) return null;
    await writeAudioCopy(selected.filePath, bytes);
    return selected.filePath;
  });
}
