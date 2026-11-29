import { createElement, lazy, Suspense, useState, type ComponentType, type ReactNode } from 'react';
import { errorMessage } from '../core/error-message';

type Placement = 'panel' | 'window' | 'overlay';

export function WorkspaceStatus({ label, placement = 'panel', error, retry, leave, children }: { label: string; placement?: Placement; error?: string; retry?: () => void; leave?: () => void; children?: ReactNode }) {
  return <div className={`workspace-load-status workspace-load-${placement}`} role={retry ? 'alert' : 'status'}>
    <span>{retry ? `未能打开${label}：${error}` : `正在打开${label}…`}</span>
    {retry && <button className="small-button" type="button" onClick={retry}>重新加载</button>}
    {leave && <button className="small-button" type="button" onClick={leave}>{placement === 'window' ? '关闭窗口' : '返回'}</button>}
    {children}
  </div>;
}

export function lazyWorkspace<Props extends object>(label: string, load: () => Promise<ComponentType<Props>>, placement: Placement = 'panel', leave?: (props: NoInfer<Props>) => void) {
  type Mount = { values: Props; retry: () => void };
  const createChunk = () => lazy(async () => {
    try {
      const Loaded = await load();
      return { default: ({ values }: Mount) => createElement(Loaded, values) };
    } catch (cause) {
      cached = undefined;
      return { default: ({ values, retry }: Mount) => <WorkspaceStatus label={label} placement={placement} error={errorMessage(cause)} retry={retry} leave={leave && (() => leave(values))} /> };
    }
  });
  let cached: ReturnType<typeof createChunk> | undefined;
  const chunk = () => cached ??= createChunk();
  return function DeferredWorkspace(props: Props) {
    const [View, setView] = useState(chunk);
    return <Suspense fallback={<WorkspaceStatus label={label} placement={placement} leave={leave && (() => leave(props))} />}>
      <View values={props} retry={() => setView(chunk)} />
    </Suspense>;
  };
}
