import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, BookOpen, FilePlus2, FolderOpen, History, Search, X } from 'lucide-react';
import type { ProjectHubInfo, ProjectSession, RecentProject, StudioBridge } from '../core/bridge';
import type { ProjectTemplate } from '../core/project-templates';
import { projectFolderName } from '../core/project-folder-name';
import { errorMessage } from '../core/error-message';
import './project-browser.css';
import { TemplateManager } from './TemplateManager';
import { WorkbenchDialog } from './WorkbenchDialog';

export type ProjectBrowserSection = 'recent' | 'create' | 'templates';

interface BrowserFailure { label: string; detail: string; advice: string; retry?: () => Promise<void> }

const failureAdvice: Record<string, string> = {
  '读取项目列表': '确认工程所在磁盘可以访问。',
  '打开工程': '确认 project.vns.json 仍在原位置。工程已移动时，可重新定位或打开已有项目。',
  '重新定位工程': '请选择工程移动后的 project.vns.json，或返回原位置重试。',
  '创建工程': '检查名称和父文件夹。若文件夹已存在，可以改名，或选择「打开已有项目」。',
  '选择位置': '可以重新浏览，或直接填写父文件夹路径。',
  '恢复工程': '恢复副本尚未打开。确认原目录可访问，再重试。',
  '恢复编辑内容': '恢复副本尚未打开。确认原目录可访问，再重试。',
  '移除记录': '只操作最近列表，不会删除工程文件。',
};

export function ProjectBrowser({ bridge, initial, initialSection, onOpen, onReturn, onBusyChange, closing=false, closeError }: { bridge: StudioBridge; initial?: ProjectHubInfo; initialSection?: ProjectBrowserSection; onOpen: (session: ProjectSession) => void; onReturn?: () => void; onBusyChange?: (busy: boolean) => void; closing?: boolean; closeError?: string }) {
  const [info, setInfo] = useState(initial);
  const [section, setSection] = useState<ProjectBrowserSection>(initialSection ?? (initial?.recent.length ? 'recent' : 'create'));
  const [name, setName] = useState('我的视觉小说');
  const [directory, setDirectory] = useState(initial?.defaultDirectory ?? '');
  const [template, setTemplate] = useState<ProjectTemplate>('blank');
  const [query, setQuery] = useState(''), [busy, setBusy] = useState(''), [failure, setFailure] = useState<BrowserFailure>();
  const [recoveryChoice, setRecoveryChoice] = useState<RecentProject>();
  const [loading, setLoading] = useState(!initial), [reload, setReload] = useState(0);
  const failurePanel = useRef<HTMLDivElement>(null), recentSearch = useRef<HTMLInputElement>(null), heading = useRef<HTMLHeadingElement>(null);
  const returnFocus = useRef(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const pending=useRef(false),closingRef=useRef(closing),busyCallback=useRef(onBusyChange);
  closingRef.current=closing;busyCallback.current=onBusyChange;
  useEffect(() => {
    if (initial || !bridge.getProjectHub) return;
    let active = true;
    setLoading(true);
    void bridge.getProjectHub().then(value => {
      if (!active) return;
      setInfo(value); setDirectory(current => current || value.defaultDirectory);
      if (!initialSection) setSection(value.recent.length ? 'recent' : 'create');
    }).catch(error => {
      if (active) setFailure({ label: '读取项目列表', detail: errorMessage(error), advice: failureAdvice['读取项目列表'] });
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [bridge, initial, initialSection, reload]);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    return () => { if (onReturn) queueMicrotask(() => { if (!heading.current && returnFocus.current?.isConnected && !returnFocus.current.closest('[inert]')) returnFocus.current.focus({ preventScroll: true }); }); };
  }, []);
  useLayoutEffect(() => {
    if ((failure || closeError) && !document.querySelector('dialog:modal')) failurePanel.current?.focus();
  }, [failure, closeError]);
  const run = async (label: string, action: () => Promise<void>, retryable = false) => {
    if (pending.current||closingRef.current) return;
    pending.current=true;busyCallback.current?.(true);setBusy(label);setFailure(undefined);
    try { await action(); }
    catch (error) { setFailure({ label, detail: errorMessage(error), advice: failureAdvice[label] ?? '保留了当前选择。检查提示后可重试原操作。', retry: retryable ? action : undefined }); }
    finally { pending.current=false;busyCallback.current?.(false);setBusy(''); }
  };
  const switchSection = (next: ProjectBrowserSection) => { if (next !== section) { setSection(next); if (failure?.label !== '读取项目列表') setFailure(undefined); } };
  const openExisting = () => void run('打开工程', async () => { const session = await bridge.open(); if (session) onOpen(session); }, true);
  const openRecent = (item: RecentProject, fromRecovery: boolean) => void run(fromRecovery ? '恢复编辑内容' : '打开工程', async () => {
    const session = fromRecovery ? await bridge.recoverRecentProject!(item.path, item.projectId) : await bridge.openRecentProject!(item.path);
    setRecoveryChoice(undefined); onOpen(session);
  }, true);
  const chooseRecent = (item: RecentProject) => void run('打开工程', async () => {
    let current = item;
    if (bridge.getProjectHub) {
      const latest = await bridge.getProjectHub(); setInfo(latest);
      const samePath = latest.recent.filter(entry => entry.path === item.path);
      const matched = samePath.find(entry => entry.projectId === item.projectId) ?? (!item.projectId && samePath.length === 1 ? samePath[0] : undefined);
      if (!matched) throw new Error('最近项目记录已变化，请从更新后的列表重新选择。');
      current = matched;
    }
    if (current.privateRecoveryAvailable) { setRecoveryChoice(current); return; }
    onOpen(await bridge.openRecentProject!(current.path));
  }, true);
  const clearQuery = () => { setQuery(''); recentSearch.current?.focus(); };
  const filter = query.trim().toLocaleLowerCase();
  const recent = info?.recent.filter(item => `${item.name} ${item.path}`.toLocaleLowerCase().includes(filter)) ?? [];
  const templates: { id: ProjectTemplate; name: string; description: string; detail: string; available: boolean }[] = [
    { id: 'blank', name: '空白项目', description: '从第一句对白开始', detail: '基础章节、空白段落和默认游戏菜单。没有示例故事或素材。', available: true },
    ...(info?.templates ?? []).map(item => ({ ...item, detail: item.customized ? '使用本机保存的版本。内容与素材将复制到新工程。' : '内容与素材将复制到新工程。' })),
  ];
  const canCreate = !!info && !!name.trim() && templates.some(item => item.id === template && item.available);
  const createDraft = () => void run('创建工程草稿', async () => {
    const session = await bridge.create(name.trim(), template);
    if (session) onOpen(session);
  });
  return createPortal(<main className="project-browser" aria-label="项目窗口" inert={closing} onKeyDown={event => {
    if (event.key !== 'Escape' || (event.target as HTMLElement).closest('dialog')) return;
    if (section === 'recent' && query && event.target === recentSearch.current) { event.preventDefault(); clearQuery(); }
    else if (onReturn && !pending.current && !closingRef.current) { event.preventDefault(); onReturn(); }
  }}>
    <aside className="project-browser-sidebar"><div className="project-browser-brand"><BookOpen size={28} /><strong>叙事工坊</strong><span>Visual Novel Studio</span></div><nav aria-label="项目操作"><button type="button" disabled={!!busy} aria-pressed={section === 'recent'} onClick={() => switchSection('recent')}><History size={18} />最近项目</button><button type="button" disabled={!!busy} aria-pressed={section === 'create'} onClick={() => switchSection('create')}><FilePlus2 size={18} />新建项目</button><button type="button" disabled={!!busy} aria-pressed={section === 'templates'} onClick={() => switchSection('templates')}><BookOpen size={18} />模板库</button><button type="button" disabled={!!busy} onClick={openExisting}><FolderOpen size={18} />打开已有项目…</button></nav><div className="spacer" />{onReturn && <button type="button" className="small-button" disabled={!!busy} onClick={onReturn}>返回当前工程</button>}<p>选择一个工程，开始创作。</p></aside>
    <section className="project-browser-content"><header><div><small>项目窗口</small><h1 ref={heading} tabIndex={-1}>{section === 'recent' ? '继续你的故事' : section === 'templates' ? '管理你的模板' : '创建新的故事'}</h1><p>{section === 'recent' ? '打开最近使用的工程，或从其他文件夹选择项目。' : section === 'templates' ? '新建、复制或编辑模板，复用你的创作起点。' : '填写作品名和保存位置，选择已有模板或从空白开始。'}</p></div>{onReturn && <button type="button" className="icon-button" aria-label="关闭项目窗口" disabled={!!busy} onClick={onReturn}><X size={20} /></button>}</header>
      {(loading || busy || closing) && <p className="project-browser-status" role="status">{closing ? '正在关闭项目窗口…' : busy ? `${busy}，请稍候…` : '正在读取项目列表…'}</p>}
      {(failure || closeError) && <div ref={failurePanel} className="project-browser-error" role="alert" tabIndex={-1}>
        {failure && <><strong>{failure.label}未完成</strong><p>{failure.detail}</p><p>{failure.advice}</p>
          {failure.label === '读取项目列表' ? <button type="button" className="small-button" disabled={loading || !!busy} onClick={() => { setFailure(undefined); setReload(value => value + 1); }}>重新读取项目列表</button> : failure.retry && <button type="button" className="small-button" disabled={!!busy} onClick={() => void run(failure.label, failure.retry!, true)}>重试{failure.label}</button>}
        </>}{closeError && <p>{closeError}</p>}
      </div>}
      {info?.recovery && <div className="project-recovery"><div><strong>有未保存的新工程：{info.recovery.name}</strong><p>可恢复上次的编辑内容，再选择位置保存。</p></div><button className="small-button" disabled={!!busy} onClick={() => void run('恢复工程', async () => onOpen(await bridge.recoverDraftProject!()), true)}>恢复未保存工程</button></div>}
      {section === 'templates' ? info && <TemplateManager templates={info.templates} bridge={bridge} onOpen={onOpen} run={run} busy={busy} error={failure?.detail ?? ''} /> : section === 'recent' ? <>
        <div className="project-browser-search"><Search size={17} aria-hidden="true" /><input ref={recentSearch} aria-label="搜索最近项目" placeholder="按名称或路径搜索" value={query} onChange={event => setQuery(event.target.value)} />{query && <button type="button" className="icon-button" aria-label="清除最近项目搜索" onClick={clearQuery}><X size={15} /></button>}</div>
        <div className="recent-project-list">{recent.map(item => <article key={JSON.stringify([item.path, item.projectId])}>
          <button className="recent-project-open" disabled={!!busy || !item.available} onClick={() => chooseRecent(item)}><FolderOpen size={27} /><div><strong>{item.name}</strong><span title={item.path}>{item.path}</span><small>{item.available ? item.privateRecoveryAvailable ? '另有未保存的恢复内容' : item.lastOpenedAt ? `上次打开：${new Date(item.lastOpenedAt).toLocaleString('zh-CN')}` : '以前打开的工程' : item.recoveryAvailable ? '原工程已移动或不可用，仅剩恢复内容' : '原工程已移动或不可用，请重新定位'}</small></div>{item.available && <ArrowRight size={18} />}</button>
          <div className="recent-project-actions">{item.recoveryAvailable && bridge.recoverRecentProject && <button className="small-button" disabled={!!busy} onClick={() => openRecent(item, true)}>恢复编辑内容</button>}{bridge.relocateProject && <button className="small-button" disabled={!!busy} onClick={() => void run('重新定位工程', async () => { const next = await bridge.relocateProject!(item.path, undefined, item.projectId); if (next) onOpen(next); }, true)}>重新定位…</button>}</div>
          <button className="icon-button recent-project-forget" aria-label={`从最近项目移除 ${item.name}`} title="仅移除列表记录，不删除工程文件" disabled={!!busy} onClick={() => void run('移除记录', async () => { await bridge.forgetRecentProject!(item.path, item.projectId); setInfo(current => current && { ...current, recent: current.recent.filter(entry => entry.path !== item.path || entry.projectId !== item.projectId) }); })}><X size={16} /></button>
        </article>)}</div>
        {!recent.length && !loading && info && <div className="project-browser-empty"><FolderOpen size={32} /><h2>{filter ? '没有匹配的项目' : '这里还没有最近项目'}</h2><p>{filter ? '试试作品名称中的一部分，或直接打开工程。' : '创建一个新项目，或打开已有的 project.vns.json 文件。'}</p><button type="button" className="small-button" disabled={!!busy} onClick={filter ? clearQuery : () => switchSection('create')}>{filter ? '清除搜索' : '新建项目'}</button></div>}
      </> : <form onSubmit={event => { event.preventDefault(); if (canCreate && directory.trim()) void run('创建工程', async () => onOpen(await bridge.createProjectFromHub!(name.trim(), template, directory.trim()))); }}>
        <div className="project-create-fields"><label><span>作品名称</span><input aria-label="新项目名称" value={name} maxLength={200} disabled={!!busy} onChange={event => setName(event.target.value)} /></label><div className="project-create-location"><label htmlFor="project-new-directory">保存位置（父文件夹）</label><div className="project-directory-field"><input id="project-new-directory" aria-label="新项目保存位置" value={directory} disabled={!!busy} onChange={event => setDirectory(event.target.value)} /><button type="button" className="small-button" disabled={!!busy} onClick={() => void run('选择位置', async () => { const chosen = await bridge.chooseProjectDirectory!(); if (chosen) setDirectory(chosen); }, true)}>浏览…</button></div></div><p>将在此位置创建文件夹：<strong>{projectFolderName(name)}</strong>。同名文件夹不会被覆盖。</p></div>
        <h2 className="project-create-template-label">选择创作起点</h2>
        <div className="project-template-grid" role="group" aria-label="选择项目模板">{templates.map(item => <button key={item.id} type="button" aria-pressed={template === item.id} disabled={!!busy || !item.available} onClick={() => setTemplate(item.id)}><span className="project-template-icon">{item.id === 'blank' ? <FilePlus2 size={22} /> : <BookOpen size={22} />}</span><strong>{item.name}</strong><span>{item.description}</span><p>{item.detail}</p></button>)}</div>
        <div className="project-create-submit"><button type="button" className="small-button" disabled={!!busy || !canCreate} onClick={createDraft}>创建草稿</button><button type="submit" className="primary" disabled={!!busy || !canCreate || !directory.trim()}><FilePlus2 size={17} />{busy === '创建工程' ? '正在创建工程…' : '创建并打开项目'}</button></div>
      </form>}
    </section>
    {recoveryChoice && <WorkbenchDialog label="选择要打开的内容" busy={!!busy || closing} onCancel={() => { setRecoveryChoice(undefined); setFailure(undefined); }}><section className="dialog template-upgrade-dialog">
      <div className="dialog-header"><h2>选择要打开的内容</h2></div>
      <p>“{recoveryChoice.name}”有单独保留的未保存内容。当前位置的工程可能已经更换。</p>
      <p title={recoveryChoice.path}>{recoveryChoice.path}</p>
      <p>打开磁盘工程不会删除恢复内容，稍后仍可在最近项目中恢复。</p>
      {failure && <p role="alert" className="project-browser-error">{failure.detail}</p>}
      <div className="dialog-actions"><button type="button" className="small-button" data-dialog-initial disabled={!!busy} onClick={() => { setRecoveryChoice(undefined); setFailure(undefined); }}>取消</button><button type="button" className="small-button" disabled={!!busy} onClick={() => openRecent(recoveryChoice, false)}>打开磁盘工程</button><button type="button" className="primary" disabled={!!busy || !bridge.recoverRecentProject} onClick={() => openRecent(recoveryChoice, true)}>恢复编辑内容</button></div>
    </section></WorkbenchDialog>}
  </main>, document.body);
}
