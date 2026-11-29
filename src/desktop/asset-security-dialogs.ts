import { dialog, type BrowserWindow, type MessageBoxOptions } from 'electron';
import { configureProjectCodeConfirmation } from './runtime-extension-library';
import { configureNetworkAssetAccess, NetworkAssetAccess } from './network-asset-access';

export function configureDesktopAssetSecurity(owner: () => BrowserWindow | undefined) {
  const show = (options: MessageBoxOptions) => {
    const window = owner();
    return window && !window.isDestroyed() ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options);
  };
  const network = configureNetworkAssetAccess(new NetworkAssetAccess({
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
  const code = configureProjectCodeConfirmation(async (request, signal) => {
    const baseline = request.target === 'old-game';
    for (let offset = 0; offset < request.files.length; offset += 8) {
      const next = offset + 8 < request.files.length;
      const displayed = request.files.slice(offset, offset + 8).map(file => `${request.target}/${file.destination}\n  来源：${file.source}\n  SHA-256：${file.sha256}`).join('\n');
      const answer = await show({ type: 'warning', title: baseline ? '核对旧版存档兼容基线' : '信任作品中的原生代码', message: baseline ? '此作品附带的旧版编译基线没有本机生成记录。只应信任已知来源的编译数据。' : '这些素材含可执行代码，将以你的 Windows 账户权限运行。',
        detail: `作品：${request.projectName}\n作品目录：${request.directory}\n文件 ${offset + 1}–${Math.min(offset + 8, request.files.length)} / ${request.files.length}\n完整内容指纹：${request.fingerprint}\n\n${displayed}\n\n仅在了解代码来源及用途时信任。内容、路径或目的位置变化后须重新确认。`,
        buttons: ['取消', next ? '查看下一组文件' : '信任此精确指纹'], defaultId: 0, cancelId: 0, noLink: true, signal });
      signal?.throwIfAborted();
      if (answer.response !== 1) return false;
    }
    return request.files.length > 0;
  });
  return () => { network(); code(); };
}
