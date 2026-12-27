import { promises as fs } from 'node:fs';
import path from 'node:path';
import { app, dialog, shell, type BrowserWindow } from 'electron';
import { createAndroidSigningSession } from './android-signing-session';
import { createAndroidToolSettings } from './android-tool-settings';
import { desktopIpc as ipcMain } from './desktop-ipc';
import { createGameExportService, type GameExportHost } from './game-export-service';
import { checkGodotRelease, exportGodotRelease } from './godot-release';

export function registerGameExportHandlers(host: GameExportHost & { window: () => BrowserWindow }) {
  const androidTools = createAndroidToolSettings(app.getPath('userData'), async title => {
    const choice = await dialog.showOpenDialog(host.window(), { title, buttonLabel: '使用此目录', properties: ['openDirectory'] });
    return choice.canceled ? null : choice.filePaths[0] ?? null;
  });
  const readAndroidTools = () => androidTools('read');
  const signing = createAndroidSigningSession(host, readAndroidTools, async (action, packageName) => {
    const filters = [{ name: 'Android 签名文件', extensions: ['p12'] }];
    if (action === 'create') {
      const choice = await dialog.showSaveDialog(host.window(), { title: '新建签名文件 · ' + packageName,
        defaultPath: path.join(app.getPath('documents'), packageName + '.p12'), filters });
      return choice.canceled ? null : choice.filePath ?? null;
    }
    const choice = await dialog.showOpenDialog(host.window(), { title: '选择原签名文件 · ' + packageName,
      filters, properties: ['openFile'] });
    return choice.canceled ? null : choice.filePaths[0] ?? null;
  });
  const service = createGameExportService(host, {
    readAndroidTools, signing: signing.grants,
    checkGodot: checkGodotRelease,
    exportGodot: exportGodotRelease,
    chooseDirectory: async (title, defaultPath) => {
      const choice = await dialog.showOpenDialog(host.window(), { title, defaultPath, properties: ['openDirectory', 'createDirectory'] });
      return choice.canceled ? null : choice.filePaths[0] ?? null;
    },
    isDirectory: async directory => (await fs.stat(directory)).isDirectory(),
    openPath: directory => shell.openPath(directory),
  });

  ipcMain.handle('studio:export', (_event, input: unknown, signingId?: unknown) => service.exportGame(input, signingId));
  ipcMain.handle('studio:export-check', (_event, input: unknown, signingId?: unknown) => service.checkExport(input, signingId));
  ipcMain.handle('studio:android-signing', (_event, request: unknown, input?: unknown) => signing.request(request, input));
  ipcMain.handle('studio:export-directory', (_event, current: unknown) => service.chooseExportDirectory(current));
  ipcMain.handle('studio:android-tools', (_event, action: unknown) => androidTools(action));
  ipcMain.handle('studio:open-export-directory', (_event, directory: unknown) => service.openExportDirectory(directory));
}
