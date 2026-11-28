import { useEffect, useState } from 'react';
import { FolderOpen, RefreshCw } from 'lucide-react';
import type { ExtensionStorageInfo, StudioBridge } from '../core/bridge';
import { errorMessage } from '../core/error-message';
import type { Project } from '../core/model';

export function ExtensionStoragePanel({ project, packageId, version, studio, onProblems }: { project: Project; packageId: string; version: string; studio: StudioBridge; onProblems?: (hasProblems: boolean) => void }) {
  const [info, setInfo] = useState<ExtensionStorageInfo>();
  const [error, setError] = useState(''), [checking, setChecking] = useState(false), [opening, setOpening] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!studio.extensionStorage) return;
    let active = true;
    setChecking(true); setError('');
    void studio.extensionStorage(project, packageId).then(result => { if (active) setInfo(result); }, reason => { if (active) { setInfo(undefined); setError(errorMessage(reason)); } })
      .finally(() => { if (active) setChecking(false); });
    return () => { active = false; };
  }, [project, packageId, studio, revision]);
  useEffect(() => {
    const check = () => setRevision(value => value + 1);
    window.addEventListener('focus', check);
    return () => window.removeEventListener('focus', check);
  }, []);
  useEffect(() => { onProblems?.(!!error || !!info?.problems.length); }, [error, info, onProblems]);
  if (!studio.extensionStorage) return null;
  return <section className="extension-section extension-storage" aria-label="扩展存放位置">
    <h4>包目录与作品修改</h4>
    <p>新安装的原始文件放在共享包目录，按包与版本独立保存。页面、蓝图和外观的调整只保存在当前作品，更新时默认保留本地修改。</p>
    {info && <>
      <dl><div><dt>共享包目录</dt><dd data-extension-directory>{info.directory}</dd></div><div><dt>当前文件</dt><dd data-extension-storage-count>共享目录 {info.sharedFiles} 个 · 作品内副本 {info.localFiles} 个</dd></div></dl>
      {!!info.problems.length && <div className="extension-problems" role="alert"><strong>扩展文件需要处理</strong><ul>{info.problems.map((problem, index) => <li key={index}>{problem}</li>)}</ul><p>请从完整的对应版本补齐。已经改变的文件不会自动覆盖。</p></div>}
    </>}
    <p>搬到其他电脑或分享作品时，请用「另存为」收集所需文件；生成的游戏会自动携带素材。旧工程已有副本继续保留。</p>
    <div className="extension-actions"><button type="button" className="small-button" disabled={checking} onClick={() => setRevision(value => value + 1)}><RefreshCw size={14} />{checking ? '正在检查…' : '检查扩展文件'}</button>
      {studio.openExtensionDirectory && <button type="button" className="small-button" disabled={opening} onClick={() => {
        setOpening(true); setError('');
        void studio.openExtensionDirectory!(packageId, version).catch(reason => setError(errorMessage(reason))).finally(() => setOpening(false));
      }}><FolderOpen size={14} />打开共享包目录</button>}</div>
    {error && <p className="extension-error" role="alert">{error}</p>}
  </section>;
}
