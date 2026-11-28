import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { ProjectHubInfo, ProjectSession } from '../core/bridge';
import { errorMessage } from '../core/error-message';
import App from './App';
import { ProjectBrowser } from './ProjectBrowser';

export function EditorStartup() {
  const [info, setInfo] = useState<ProjectHubInfo>();
  const [session, setSession] = useState<ProjectSession>();
  const [error, setError] = useState(''), [retry, setRetry] = useState(0);
  const [closing,setClosing]=useState(false),[closeError,setCloseError]=useState('');
  const browserBusy=useRef(false),closingRef=useRef(false);
  const bridge = window.studio;
  useEffect(() => { if (!bridge?.getProjectHub) return; let active = true; void bridge.getProjectHub().then(value => { if (active) { setInfo(value); if (value.direct) setSession(value.direct); } }).catch(error => { if (active) setError(errorMessage(error)); }); return () => { active = false; }; }, [bridge, retry]);
  useEffect(() => {
    if (session || !bridge?.getProjectHub) return;
    let active=true,closingSession:ProjectSession|undefined;
    const unsubscribe=bridge.onCloseRequested?.(() => {
      if(!closingSession)throw new Error('尚未取得当前工程，窗口保持打开。');
      return {project:closingSession.project,dirty:false};
    },async()=>{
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
  }, [bridge, session]);
  if (!bridge?.getProjectHub) return <App />;
  if (session) return <App initialSession={session} />;
  if (!info) return <main className="project-startup-error" aria-label="项目窗口">
    <h1>{error ? '未能读取项目列表' : '正在打开叙事工坊'}</h1>
    {error ? <><p role="alert">{error}</p><p>确认项目目录可访问，再重新读取。不会更改工程文件。</p><button type="button" className="small-button" autoFocus disabled={closing} onClick={() => { setError(''); setRetry(value => value + 1); }}>重新读取项目列表</button></> : <p role="status">正在读取项目列表…</p>}
    {closeError && <p role="alert">{closeError}</p>}
  </main>;
  return <ProjectBrowser bridge={bridge} initial={info} onOpen={setSession} onBusyChange={busy=>{browserBusy.current=busy;}} closing={closing} closeError={closeError} />;
}
