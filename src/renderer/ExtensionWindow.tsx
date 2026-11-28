import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { StudioBridge } from '../core/bridge';
import type { ExtensionWindowAction, ExtensionWindowContext } from '../core/extension-window';
import { errorMessage } from '../core/error-message';
import { ExtensionManager } from './ExtensionManager';

const studio = window.studio;
type ActionDetails = ExtensionWindowAction extends infer Action ? Action extends ExtensionWindowAction ? Omit<Action, 'sessionKey' | 'revision'> : never : never;

export function ExtensionWindow() {
  const [context, setContext] = useState<ExtensionWindowContext>();
  const [error, setError] = useState('');
  const [connectAttempt, setConnectAttempt] = useState(0);
  const [navigation, setNavigation] = useState<{ packageId: string; request: number }>();
  const sessionKey = useRef<string | undefined>(undefined);
  useEffect(() => {
    let active = true, received = false;
    const receive = (next: ExtensionWindowContext) => {
      received = true;
      if (!active) return;
      if (sessionKey.current && sessionKey.current !== next.sessionKey) setNavigation(undefined);
      sessionKey.current = next.sessionKey;
      setContext(previous => previous?.sessionKey === next.sessionKey && previous.revision === next.revision ? { ...next, project: previous.project } : next);
      setError('');
    };
    const unsubscribe = studio?.onExtensionWindowContext?.(receive);
    const unsubscribeNavigation = studio?.onExtensionWindowNavigate?.(packageId => {
      if (active) setNavigation(previous => ({ packageId, request: (previous?.request ?? 0) + 1 }));
    });
    const load = async () => {
      const initial = await studio?.getExtensionWindowContext?.();
      if (!active || received) return;
      if (!initial) throw new Error('未收到作品数据，请确认主编辑器已打开工程。');
      receive(initial);
    };
    void load().catch(reason => { if (active && !received) setError(errorMessage(reason)); });
    return () => { active = false; unsubscribe?.(); unsubscribeNavigation?.(); };
  }, [connectAttempt]);
  useEffect(() => { document.title = context ? `扩展 · ${context.project.name}` : '扩展'; }, [context?.project.name]);
  const request = useCallback(async (action: ActionDetails) => {
    if (!context || !studio?.requestExtensionWindowAction) throw new Error('主编辑器连接不可用，请重新打开扩展窗口。');
    const result = await studio.requestExtensionWindowAction({ ...action, sessionKey: context.sessionKey, revision: context.revision });
    if (result.status === 'failed') throw new Error(result.message || '主编辑器未能完成操作。');
    return result;
  }, [context?.sessionKey, context?.revision]);
  const currentRequest = useRef(request);
  currentRequest.current = request;
  const bridge = useMemo<StudioBridge | undefined>(() => studio && ({ ...studio,
    exportExtension: async (_project, selection, metadata) => (await currentRequest.current({ kind: 'export', selection, metadata: { ...metadata, description: metadata.description ?? '' } })).directory ?? null,
    saveExtensionDevelopmentSettings: async (_project, selection, metadata) => {
      const result = await currentRequest.current({ kind: 'development-settings', selection, metadata: { ...metadata, description: metadata.description ?? '' } });
      if (!result.developmentSettings) throw new Error(result.message || '保存开发配置已取消。');
      return result.developmentSettings;
    },
    repairExtensionMedia: async (_project, packageId) => {
      const result = await currentRequest.current({ kind: 'repair', packageId });
      if (!result.repair) throw new Error(result.message || '补齐素材已取消。');
      return result.repair;
    },
    setRuntimeExtensionTrust: async (manifest, trusted) => {
      const result = await currentRequest.current({ kind: 'runtime-trust', manifest, trusted });
      if (!result.runtimeInfo) throw new Error(result.message || '未能更新代码信任。');
      return result.runtimeInfo;
    },
    addRuntimeExtensionSource: async () => (await currentRequest.current({ kind: 'runtime-import' })).runtimeInfo ?? null,
    createRuntimeExtension: async () => (await currentRequest.current({ kind: 'runtime-create' })).directory ?? null,
    publishRuntimeExtension: async () => (await currentRequest.current({ kind: 'runtime-publish' })).runtimeInfo ?? null,
    addEditorPluginSource: async () => (await currentRequest.current({ kind: 'editor-plugin-import' })).editorPluginInfo ?? null,
    createEditorPlugin: async () => (await currentRequest.current({ kind: 'editor-plugin-create' })).directory ?? null,
    publishEditorPlugin: async () => (await currentRequest.current({ kind: 'editor-plugin-publish' })).editorPluginInfo ?? null,
    setEditorPluginEnabled: async (manifest, fingerprint, enabled) => {
      const result = await currentRequest.current({ kind: 'editor-plugin-enable', manifest, fingerprint, enabled });
      if (!result.editorPluginInfo) throw new Error(result.message || '启用操作已取消。');
      return result.editorPluginInfo;
    },
    runEditorPlugin: async (manifest, fingerprint, commandId, values) => {
      const result = await currentRequest.current({ kind: 'editor-plugin-run', manifest, fingerprint, commandId, values });
      if (!result.editorPluginPreview) throw new Error(result.message || '工具运行已取消。');
      return result.editorPluginPreview;
    },
    applyEditorPluginPreview: async token => {
      const result = await currentRequest.current({ kind: 'editor-plugin-apply', token });
      if (result.status !== 'completed') throw new Error(result.message || '应用修改已取消。');
      return result.message || '工具修改已应用，可在主编辑器撤销。';
    },
  }), []);
  if (!context || !bridge) return <main className="extension-window-loading">{error ? <section><p role="alert">扩展窗口连接失败：{error}</p><button type="button" className="small-button" onClick={() => { setError(''); setConnectAttempt(previous => previous + 1); }}>重新连接</button></section> : <span role="status">正在连接主编辑器…</span>}</main>;
  return <ExtensionManager key={context.sessionKey} project={context.project} studio={bridge} standalone
    blockedReason={error || context.blockedReason} canSave={!error && context.canSave} navigation={navigation}
    onSave={async () => (await request({ kind: 'save' })).message ?? ''}
    onApply={async (command, manifest, mount) => {
      const result = await request({ kind: 'apply', command, manifest, mount });
      if (result.status !== 'completed') throw new Error(result.message || '扩展操作已取消。');
      return result.message;
    }}
    onRuntimeEdit={async action => {
      const result = await request(action.kind === 'install' ? { kind: 'runtime-install', manifest: action.manifest } : { kind: 'runtime-remove', packageId: action.packageId });
      if (result.status !== 'completed') throw new Error(result.message || '高级代码扩展操作已取消。');
      return result.message;
    }}
    onClose={() => { void studio?.closeExtensionWindow?.().catch(reason => setError(errorMessage(reason))); }} />;
}
