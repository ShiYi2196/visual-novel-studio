import type { ExtensionWindowAction, ExtensionWindowResult } from '../core/extension-window';

type PendingAction = {
  id: number;
  kind: ExtensionWindowAction['kind'];
  resolve: (result: ExtensionWindowResult) => void;
  cancelKey?: string;
  cancelled: boolean;
  started: boolean;
};

const cancelledPluginResult = { status: 'cancelled', message: '工具运行已取消，未应用本次修改提案。' } as const;

export class ExtensionWindowActions {
  private sequence = 0;
  private pending?: PendingAction;

  get pendingId() { return this.pending?.id; }

  start(kind: ExtensionWindowAction['kind'], resolve: PendingAction['resolve'], cancelKey?: string) {
    if (this.pending) throw new Error('上一个扩展操作还在等待主编辑器处理。');
    const id = ++this.sequence;
    this.pending = { id, kind, resolve, cancelKey, cancelled: false, started: false };
    return id;
  }

  claimEditorPluginRun(id: unknown) {
    const pending = this.pending;
    if (!pending || pending.id !== id || pending.kind !== 'editor-plugin-run' || pending.started) throw new Error('工具运行请求已失效，请重新运行。');
    if (pending.cancelled) throw new Error(cancelledPluginResult.message);
    pending.started = true;
  }

  cancelEditorPluginRun(cancelKey: string) {
    const pending = this.pending;
    if (!pending || pending.kind !== 'editor-plugin-run' || pending.cancelKey !== cancelKey || pending.cancelled) return false;
    pending.cancelled = true;
    return true;
  }

  finish(id: number, result: ExtensionWindowResult) {
    const pending = this.pending;
    if (pending?.id !== id) return;
    this.pending = undefined;
    pending.resolve(pending.cancelled ? cancelledPluginResult : result);
  }
}
