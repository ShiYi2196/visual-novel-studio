import { useEffect, useRef, useState } from 'react';
import { Folder } from 'lucide-react';
import type { AndroidToolAction, AndroidToolDirectories, StudioBridge } from '../core/bridge';

type ToolSettings = NonNullable<StudioBridge['androidTools']>;

function message(error: unknown) {
  const detail = error instanceof Error ? error.message : String(error);
  return detail.replace(/^Error invoking remote method 'studio:android-tools': (?:Error: )?/, '');
}

export function AndroidToolFields({ tools, missing, refresh }: {
  tools: ToolSettings; missing?: string; refresh: () => void;
}) {
  const section = useRef<HTMLDetailsElement>(null);
  const [paths, setPaths] = useState<AndroidToolDirectories>({});
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    tools('read').then(value => { if (active) setPaths(value); }, reason => { if (active) setError(message(reason)); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [tools]);
  useEffect(() => {
    if ((missing || error) && section.current) section.current.open = true;
  }, [missing, error]);

  async function change(action: AndroidToolAction) {
    setBusy(true);
    setError('');
    try {
      const value = await tools(action);
      setPaths(value);
      refresh();
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  const custom = !!(paths.javaHome || paths.androidSdk);
  return <details className="android-tool-fields" ref={section}>
    <summary>本机工具 · {missing || error ? '需要检查' : custom ? '已指定目录' : '自动查找'}</summary>
    <small>只在这台电脑上生效，不写入作品。导出会运行所选目录中的程序，请只选择信任的安装目录。</small>
    <div><span>JDK 17 或以上</span><code title={paths.javaHome}>{paths.javaHome || '自动查找'}</code>
      <button type="button" className="small-button" disabled={busy} onClick={() => change('chooseJava')}><Folder size={14} />选择 JDK</button></div>
    <div><span>Android SDK</span><code title={paths.androidSdk}>{paths.androidSdk || '自动查找'}</code>
      <button type="button" className="small-button" disabled={busy} onClick={() => change('chooseSdk')}><Folder size={14} />选择 SDK</button></div>
    {error ? <p className="export-errors" role="alert">{error}</p> : missing && <p className="export-errors">{missing}</p>}
    {(custom || error) && <button type="button" className="small-button" disabled={busy} onClick={() => change('reset')}>恢复自动查找</button>}
  </details>;
}
