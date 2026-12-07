import { useEffect, useRef, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import type { ResourceContentLocation } from '../core/resource-sharing-bridge';

const sourceNames = { project: '项目文件', external: '外部引用', extension: '扩展原件', temporary: '未保存副本' };

export function ContentFileLocation({ resourceKey, revision, locate }: { resourceKey: string; revision: unknown; locate: (key: string, reveal: boolean) => Promise<ResourceContentLocation | null> }) {
  const [location, setLocation] = useState<ResourceContentLocation>();
  const [problem, setProblem] = useState('');
  const request = useRef(0);
  useEffect(() => { request.current++; setLocation(undefined); setProblem(''); return () => { request.current++; }; }, [resourceKey, revision]);
  const inspect = async (reveal: boolean) => {
    const pending = ++request.current;
    try { const result = await locate(resourceKey, reveal); if (result && pending === request.current) { setLocation(result); setProblem(''); } }
    catch (error) { if (pending === request.current) setProblem(error instanceof Error ? error.message : String(error)); }
  };
  return <div className="content-file-location">
    <button type="button" className="small-button" onClick={() => void inspect(false)}>查看磁盘位置</button>
    {location && <>
      <small>{sourceNames[location.source ?? (location.temporary ? 'temporary' : 'project')]}</small>
      <code title={location.file}>{location.file}</code>
      {location.derived && <small>由旧工程已保存内容展开；修改请在编辑器内保存。</small>}
      {location.modified && <small>有未保存修改；此处为磁盘中的已保存版本。</small>}
      {location.temporary && <small>尚无对应的已保存文件，当前为临时副本。</small>}
      {location.pendingFile && <><small>保存后位置</small><code title={location.pendingFile}>{location.pendingFile}</code></>}
      <button type="button" className="small-button" onClick={() => void inspect(true)}><ExternalLink size={13} />打开所在文件夹</button>
    </>}
    {problem && <small role="alert">{problem}</small>}
  </div>;
}
