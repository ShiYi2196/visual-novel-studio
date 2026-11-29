import { useEffect, useState } from 'react';
import type { AiEditorAction, AiWorkspaceContext } from '../core/bridge';
import { AiAssistant } from './AiAssistant';
import { aiError } from './AiSettings';

const studio = window.studio;

export function AiWindow() {
  const [context, setContext] = useState<AiWorkspaceContext>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true, receivedUpdate = false;
    const unsubscribe = studio?.onAiContext?.(next => {
      receivedUpdate = true;
      if (active) { setContext(next); setError(''); }
    });
    if (!studio?.getAiContext) setError('此窗口未连接到叙事工坊。');
    else void studio.getAiContext().then(initial => {
      if (!active || receivedUpdate) return;
      if (initial) setContext(initial);
      else setError('主编辑器尚未提供当前作品。');
    }).catch(error => { if (active && !receivedUpdate) setError(aiError(error)); });
    return () => { active = false; unsubscribe?.(); };
  }, [attempt]);
  useEffect(() => { document.title = context ? `AI 助手 · ${context.project.name}` : 'AI 助手 · 叙事工坊'; }, [context?.project.name]);
  if (!studio || !context) return <main className="ai-window-loading" aria-label="AI 助手">
    <h2>{error ? '未能连接主编辑器' : '正在连接主编辑器'}</h2>
    {error ? <><p role="alert">{error}</p><p>确认主编辑器中已打开作品，再重新连接；也可关闭此窗，从主编辑器再次打开助手。</p><button type="button" className="small-button" autoFocus onClick={() => { setError(''); setAttempt(value => value + 1); }}>重新连接主编辑器</button></> : <p role="status">正在读取当前作品…</p>}
    <button type="button" className="small-button" onClick={() => window.close()}>关闭窗口</button>
  </main>;
  const run = async (action: AiEditorAction) => {
    if (!studio.runAiEditorAction) throw new Error('无法连接主编辑器，请重新打开助手。');
    return studio.runAiEditorAction(action);
  };
  return <AiAssistant key={context.project.id} {...context} standalone bridge={studio}
    assetUrl={id => { const asset = context.project.assets.find(asset => asset.id === id); return asset ? studio.assetUrl(asset.path) : undefined; }}
    onApply={async changes => { await run({ projectId: context.project.id, kind: 'apply', changes }); }}
    onApplyWorkflow={async proposal => { await run({ projectId: context.project.id, kind: 'workflow', proposal }); }}
    onLayout={layout=>run({projectId:context.project.id,kind:'layout',layout})}
    onNavigate={target=>run({projectId:context.project.id,kind:'navigate',target})}
    onCommand={command=>run({projectId:context.project.id,kind:'command',command})}
    onUndo={async () => { await run({ projectId: context.project.id, kind: 'undo' }); }}
    onLocate={async lineId => { await run({ projectId: context.project.id, kind: 'locate', lineId }); }}
    onClose={() => studio.closeAiWindow?.()} />;
}
