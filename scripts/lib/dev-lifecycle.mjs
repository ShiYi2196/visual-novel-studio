export const DEV_EVENT_PREFIX = '[VNS_DEV_EVENT] ';

export function isDevWindowReady(line, pid) {
  if (!Number.isInteger(pid) || !line.startsWith(DEV_EVENT_PREFIX)) return false;
  try {
    const event = JSON.parse(line.slice(DEV_EVENT_PREFIX.length));
    return event?.event === 'main-window-ready' && event.pid === pid;
  } catch { return false; }
}

export function devExitMessage(ready, code, signal) {
  if (code !== 0 || signal) {
    const stage = ready ? '编辑器运行中异常退出' : '启动失败（主窗口尚未就绪）';
    return `${stage}：退出码 ${code ?? '未知'}，信号 ${signal ?? '无'}。`;
  }
  return ready ? '编辑器已关闭。' : '编辑器在主窗口就绪前关闭。';
}
