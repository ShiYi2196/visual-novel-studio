import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { ProjectHubInfo, ProjectSession } from '../core/bridge';
import { errorMessage } from '../core/error-message';
import { ProjectBrowser } from './ProjectBrowser';
import { WorkspaceStatus } from './lazy-workspace';

export function EditorStartup() {
  const [info, setInfo] = useState<ProjectHubInfo>();
  const [session, setSession] = useState<ProjectSession>();
  const [Workbench, setWorkbench] = useState<typeof import('./App')['default']>();
  const [loadError, setLoadError] = useState(''), [loadAttempt, setLoadAttempt] = useState(0);
  const [error, setError] = useState(''), [retry, setRetry] = useState(0);
  const [closing,setClosing]=useState(false),[closeError,setCloseError]=useState('');
  const browserBusy=useRef(false),closingRef=useRef(false);
  const bridge = window.studio;
  const openWorkbench = !!session || !bridge?.getProjectHub;
  useEffect(() => {
    if (!openWorkbench || Workbench) return;
    let active = true;
    void import('./App').then(module => { if (active) setWorkbench(() => module.default); }).catch(error => { if (active) setLoadError(errorMessage(error)); });
    return () => { active = false; };
  }, [openWorkbench, Workbench, loadAttempt]);
  useEffect(() => { if (!bridge?.getProjectHub) return; let active = true; void bridge.getProjectHub().then(value => { if (active) { setInfo(value); if (value.direct) setSession(value.direct); } }).catch(error => { if (active) setError(errorMessage(error)); }); return () => { active = false; }; }, [bridge, retry]);
  useEffect(() => {
    if (Workbench || !bridge?.getProjectHub) return;
    let active=true,closingSession:ProjectSession|undefined;
    const unsubscribe=bridge.onCloseRequested?.(() => {
      if(!closingSession)throw new Error('尚未取得当前工程，窗口保持打开。');
      return {project:closingSession.project,dirty:false};
    },async()=>{
      if(session){setCloseError('正在打开作品，请稍后再关闭。');return false;}
      if(browserBusy.current){setCloseError('正在处理项目操作，请等待完成后再关闭。');return false;}
      if(closingRef.current)return false;
      closingRef.current=true;
      flushSync(()=>{setClosing(true);setCloseError('');});
      try {
        const current=await bridge.getInitial();
        if(!active)return false;
        closingSession=current;return true;
      }catch(error){if(active)setCloseError(errorMessage(error));return false;}
    },error=>{
      closingRef.current=false;
      if(active){setClosing(false);if(error)setCloseError(error);}
    });
    return()=>{active=false;closingRef.current=false;unsubscribe?.();};
  }, [bridge, session, Workbench]);
  if (openWorkbench) return Workbench ? <Workbench initialSession={session} /> : <WorkspaceStatus label="作品编辑器" placement="window" error={loadError} retry={loadError ? () => { setLoadError(''); setLoadAttempt(value => value + 1); } : undefined}>
    {loadError && info && <button type="button" className="small-button" onClick={() => { setSession(undefined); setLoadError(''); setCloseError(''); }}>返回项目窗口</button>}
    {closeError && <p role="alert">{closeError}</p>}
  </WorkspaceStatus>;
  if (!info) return <main className="project-startup-error" aria-label="项目窗口">
    <h1>{error ? '未能读取项目列表' : '正在打开叙事工坊'}</h1>
    {error ? <><p role="alert">{error}</p><p>确认项目目录可访问，再重新读取。不会更改工程文件。</p><button type="button" className="small-button" autoFocus disabled={closing} onClick={() => { setError(''); setRetry(value => value + 1); }}>重新读取项目列表</button></> : <p role="status">正在读取项目列表…</p>}
    {closeError && <p role="alert">{closeError}</p>}
  </main>;
  return <ProjectBrowser bridge={bridge} initial={info} onOpen={setSession} onBusyChange={busy=>{browserBusy.current=busy;}} closing={closing} closeError={closeError} />;
}
