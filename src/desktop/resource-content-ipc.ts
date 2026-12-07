import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { dialog, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { desktopIpc as ipcMain } from './desktop-ipc';
import { z } from 'zod';
import type { ProjectSession } from '../core/bridge';
import { assetFiles, type Asset, type Project } from '../core/model';
import { resourceShareOptionsSchema } from '../core/resource-sharing-bridge';
import { describeResourceShare } from '../core/resource-share-data';
import { parseProject, type WriteQueue } from './project-store';
import { locateResourceAsset } from './resource-asset-store';
import { exportResourceShare, importResourceShare, readResourceShare, resourceShareExtension } from './resource-share';
import { withProjectAssetFile } from './network-asset-access';
import { assetSourceInfo } from './network-file-reader';
import { isResolvedSharedMedia } from './shared-extension-media';
import type { ExtensionLibrary } from './extension-library';
import { draftWorkspaceDirectory } from './project-working-directory';

interface ResourceContentHost {
  window: () => BrowserWindow;
  session: () => ProjectSession;
  epoch: () => number;
  directory: (project: Project) => string | undefined;
  library: () => ExtensionLibrary;
  writes: WriteQueue;
  userData: string;
}

export function registerResourceContentHandlers(host: ResourceContentHost) {
  const tickets = new Map<string, { file: string; digest: string; epoch: number; projectId: string }>();
  const stagedAssets = new Map<string, { asset: Asset; epoch: number; projectId: string }>();
  const keySchema = z.string().min(1).max(1024);
  const prepare = (event: IpcMainInvokeEvent, input: unknown) => {
    const window = host.window();
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('请通过主编辑器的资源管理器执行此操作。');
    const project = parseProject(input).project, epoch = host.epoch(), session = host.session();
    if (session.project.id !== project.id || session.locationMissing) throw new Error('作品已切换或原位置不可用，请重新选择资源。');
    const directory = host.directory(project);
    if (!directory) throw new Error('当前作品的资源位置不可用。');
    const current = () => {
      if (host.epoch() !== epoch || host.session().project.id !== project.id || host.session().path !== session.path) throw new Error('操作期间作品已切换，本次资源操作已取消。');
    };
    return { project, epoch, session, directory, current, window };
  };
  const allowSharedReveal = async (window: BrowserWindow) => (await dialog.showMessageBox(window, {
    type: 'warning', title: '查看扩展原始文件', message: '此位置属于共享扩展包。',
    detail: '移动、删除或修改文件可能影响其他作品和扩展更新。需要修改时，建议先复制到自己的作品。',
    buttons: ['打开所在位置', '取消'], defaultId: 1, cancelId: 1, noLink: true,
  })).response === 0;

  ipcMain.handle('studio:content-location', async (event, input: unknown, rawKey: unknown, rawReveal: unknown) => {
    const request = prepare(event, input), key = keySchema.parse(rawKey), reveal = z.boolean().optional().parse(rawReveal) ?? false;
    const { project, directory, window, current, session } = request;
    const show = async (file: string, folder: boolean, temporary: boolean, shared = false, external = false) => {
      current();
      if (reveal && shared && !await allowSharedReveal(window)) return null;
      current();
      if (reveal) {
        if (folder) { const problem = await shell.openPath(file); if (problem) throw new Error(problem); }
        else shell.showItemInFolder(file);
      }
      return { file, directory: folder, temporary, source: temporary ? 'temporary' as const : shared ? 'extension' as const : external ? 'external' as const : 'project' as const };
    };
    if (key.startsWith('asset:')) {
      const asset = project.assets.find(item => item.id === key.slice(6));
      if (!asset) throw new Error('所选素材已不存在。');
      return withProjectAssetFile(project, directory, asset, asset.path, async (file, signal) => {
        await assetSourceInfo(file, signal); signal?.throwIfAborted();
        const relative = path.relative(draftWorkspaceDirectory(host.userData, project.id), file);
        const staged = relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
        return show(file, false, staged || !session.path && !asset.externalPath && !asset.externalFiles?.[asset.path], isResolvedSharedMedia(directory, asset.path, file), Boolean(asset.externalPath || asset.externalFiles?.[asset.path]));
      }, { retry: true });
    }
    if (key.startsWith('package:')) {
      const record = project.extensions?.installed.find(item => item.id === key.slice(8));
      if (!record) throw new Error('所选扩展已不存在。');
      return show(await host.library().getDirectory(record.id, record.version), true, false, true);
    }
    return host.writes.run(async () => {
      current();
      const location = await locateResourceAsset(project, key, { projectFile: session.path, snapshotRoot: path.join(draftWorkspaceDirectory(host.userData, project.id), 'resource-snapshots'), guard: current });
      const result = await show(location.file, location.directory, location.temporary);
      return result && { ...location, source: result.source };
    });
  });

  ipcMain.handle('studio:resources-export', async (event, input: unknown, rawKeys: unknown, rawInclude: unknown) => {
    const { project, directory, window, current } = prepare(event, input);
    const keys = z.array(keySchema).min(1).max(65536).parse(rawKeys), includeAssets = z.boolean().parse(rawInclude);
    const choice = await dialog.showSaveDialog(window, { title: '导出资源包', defaultPath: `${project.name.replace(/[<>:"/\\|?*\x00-\x1f]/gu, '_')}-资源.${resourceShareExtension}`, filters: [{ name: '可分享资源包', extensions: [resourceShareExtension] }] });
    if (choice.canceled || !choice.filePath) return null;
    current();
    await host.writes.run(() => exportResourceShare(choice.filePath!, project, directory, keys, includeAssets, current));
    return choice.filePath;
  });

  ipcMain.handle('studio:resources-inspect', async (event, input: unknown) => {
    const { project, epoch, window, current } = prepare(event, input);
    const choice = await dialog.showOpenDialog(window, { title: '导入资源包', properties: ['openFile'], filters: [{ name: '可分享资源包', extensions: [resourceShareExtension] }] });
    if (choice.canceled || !choice.filePaths[0]) return null;
    current();
    const result = await readResourceShare(choice.filePaths[0]);
    current();
    for (const [token, entry] of tickets) if (entry.epoch !== epoch) tickets.delete(token);
    while (tickets.size >= 16) tickets.delete(tickets.keys().next().value!);
    const ticket = randomUUID();
    tickets.set(ticket, { file: choice.filePaths[0], digest: result.digest, epoch, projectId: project.id });
    return { ticket, summary: describeResourceShare(result.data) };
  });

  ipcMain.handle('studio:resources-import', async (event, input: unknown, rawTicket: unknown, rawOptions: unknown) => {
    const { project, epoch, current } = prepare(event, input), token = z.string().uuid().parse(rawTicket), options = resourceShareOptionsSchema.parse(rawOptions);
    const ticket = tickets.get(token);
    if (!ticket || ticket.epoch !== epoch || ticket.projectId !== project.id) throw new Error('资源包预览已过期，请重新选择文件。');
    return host.writes.run(async () => {
      current();
      const directory = path.join(draftWorkspaceDirectory(host.userData, project.id), 'shared-imports');
      const result = await importResourceShare(ticket.file, project, directory, { ...options, expectedDigest: ticket.digest }, current);
      const oldAssets = new Set(project.assets.map(asset => asset.id));
      for (const asset of result.project.assets) if (!oldAssets.has(asset.id)) {
        asset.externalFiles = Object.fromEntries(assetFiles(asset).map(file => [file, path.join(directory, ...file.split('/'))]));
        asset.externalPath = asset.externalFiles[asset.path];
      }
      current();
      for (const [file, staged] of stagedAssets) if (staged.epoch !== epoch || staged.projectId !== project.id) stagedAssets.delete(file);
      for (const asset of result.project.assets) if (!oldAssets.has(asset.id)) {
        for (const file of assetFiles(asset)) stagedAssets.set(file, { asset, epoch, projectId: project.id });
      }
      tickets.delete(token);
      return result;
    });
  });
  return (file: string): Asset | undefined => {
    const staged = stagedAssets.get(file);
    return staged?.epoch === host.epoch() && staged.projectId === host.session().project.id ? staged.asset : undefined;
  };
}
