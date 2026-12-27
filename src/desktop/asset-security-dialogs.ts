import { dialog, type BrowserWindow, type MessageBoxOptions } from 'electron';
import { configureNetworkAssetAccess, NetworkAssetAccess } from './network-asset-access';

export function configureDesktopAssetSecurity(owner: () => BrowserWindow | undefined) {
  const show = (options: MessageBoxOptions) => {
    const window = owner();
    return window && !window.isDestroyed() ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options);
  };
  return configureNetworkAssetAccess(new NetworkAssetAccess({
    async confirm(request) {
      const answer = await show({ type: 'warning', title: '读取网络共享素材', message: '此作品要求访问网络共享。是否允许本次使用该共享？',
        detail: `作品：${request.project.name}\n作品目录：${request.directory}\n网络共享：${request.share}\n素材：${request.assetName}\n文件：${request.file}\n\n连接可能向该服务器发送 Windows 身份验证信息。拒绝仍可打开和编辑作品。`,
        buttons: ['不读取', '允许读取此共享'], defaultId: 0, cancelId: 0, noLink: true });
      return answer.response === 1;
    },
    async cancelSlowRead(request, finished) {
      const answer = await show({ type: 'info', title: '正在等候网络素材', message: `正在读取共享文件：${request.assetName}`, detail: request.file,
        buttons: ['取消读取', '继续等待'], defaultId: 0, cancelId: 0, noLink: true, signal: finished });
      return answer.response === 0;
    },
  }));
}
