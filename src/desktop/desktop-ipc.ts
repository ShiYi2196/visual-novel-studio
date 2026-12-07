import { ipcMain } from 'electron';
import { createDesktopIpc, desktopWindows } from './desktop-window-security';

export const desktopIpc = createDesktopIpc(ipcMain, desktopWindows);
