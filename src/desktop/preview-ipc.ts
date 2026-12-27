import type { BrowserWindow } from 'electron';
import type { PreviewCommand, PreviewViewport } from '../core/bridge';
import type { Project } from '../core/model';
import { desktopIpc as ipcMain } from './desktop-ipc';
import { parseProject } from './project-store';
import type { PreviewService } from './preview-service';

export function registerPreviewHandlers(service: PreviewService, editor: () => BrowserWindow,
  capture: (project: Project) => { assertAvailable(): Promise<void> }) {
  ipcMain.handle('studio:preview', (_event, input: unknown, options: unknown = {}) => {
    const project = parseProject(input).project;
    const workspace = capture(project);
    return service.start(project, options, () => workspace.assertAvailable());
  });
  ipcMain.handle('studio:preview-control', (_event, command: PreviewCommand) => service.control(command));
  ipcMain.handle('studio:preview-reading', (_event, request: unknown) => service.readingControl(request));
  ipcMain.handle('studio:blueprint-debug-control', (event, request: unknown) => {
    const contents = editor().webContents;
    if (event.sender !== contents || event.senderFrame !== contents.mainFrame) throw new Error('只有主编辑器可控制当前试玩的蓝图调试。');
    return service.debugControl(request);
  });
  ipcMain.handle('studio:preview-viewport', (_event, viewport: PreviewViewport) => service.updateViewport(viewport));
}
