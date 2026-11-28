import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { CopyPlus, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { gamePresetCalls, gamePresetProblem, makeGamePreset, removeGamePreset, saveGamePreset, type GamePreset } from '../core/game-presets';
import { type Project } from '../core/model';
import { errorMessage } from '../core/error-message';
import type { Commit } from './editor';
import { GamePresetFields } from './GamePresetFields';
import { GamePresetLayoutDesigner } from './GamePresetLayoutDesigner';
import { uiPageInterface } from '../core/ui-page-interface';
import { gamePresetSchema } from '../core/game-preset-schema';
import { completionScore } from '../core/text-completion';
import { Empty, IconButton } from './components';
import './game-presets.css';

export function GamePresetLibrary({ project, commit, onClose, initialId }: { project: Project; commit: Commit; onClose: () => void; initialId?: string }) {
  const dialog = useRef<HTMLDialogElement>(null), caller = useRef(document.activeElement as HTMLElement | null);
  const search = useRef<HTMLInputElement>(null), draftName = useRef<HTMLInputElement>(null), deleteCancel = useRef<HTMLButtonElement>(null);
  const draftOrigin = useRef<string | undefined>(undefined), deleteOrigin = useRef<HTMLButtonElement>(null);
  const presets = project.gamePresets ?? [], pages = project.ui.customPages;
  const [selected, select] = useState<string | undefined>(initialId ?? presets[0]?.id), [draft, setDraft] = useState<GamePreset>(), [baseline, setBaseline] = useState<GamePreset>(), [source, setSource] = useState<string>();
  const [query, setQuery] = useState('');
  const pageNames = useMemo(() => new Map(pages.map(page => [page.id, page.name])), [pages]);
  const filter = query.trim();
  const visible = useMemo(() => (project.gamePresets ?? []).filter(item => !filter || completionScore(item.name, filter, [pageNames.get(item.pageId) ?? '']) > 0), [project.gamePresets, pageNames, filter]);
  const [deleting, setDeleting] = useState(false), [notice, setNotice] = useState(''), [error, setError] = useState('');
  const current = visible.find(item => item.id === selected) ?? visible[0];
  const owner = useMemo(() => current && project.extensions?.installed.find(record => record.resources.some(resource => resource.kind === 'gamePreset' && resource.projectId === current.id)), [current, project.extensions]);
  const uses = useMemo(() => current ? gamePresetCalls(project, current.id) : [], [project.nodes, current]);
  useEffect(() => { const element = dialog.current, previous = caller.current; element?.showModal(); return () => { element?.close(); if (previous?.isConnected) previous.focus({ preventScroll: true }); }; }, []);
  useEffect(() => { if (draft) { draftName.current?.focus(); draftName.current?.select(); } }, [draft?.id]);
  useEffect(() => { if (deleting) deleteCancel.current?.focus(); }, [deleting]);
  const canDiscard = () => !draft || JSON.stringify(draft) === JSON.stringify(baseline) || window.confirm('放弃尚未保存的预设修改？');
  const close = () => { if (canDiscard()) onClose(); };
  const clearSearch = () => { setQuery(''); setError(''); setNotice(''); setDeleting(false); search.current?.focus(); };
  const restoreFocus = (origin?: string | HTMLElement | null) => requestAnimationFrame(() => {
    if (!dialog.current?.open) return;
    const target = typeof origin === 'string' ? dialog.current.querySelector<HTMLElement>(`[data-preset-action="${origin}"]`) : origin?.isConnected ? origin : null;
    const fallback = dialog.current.querySelector<HTMLElement>('nav [aria-current="true"]') ?? dialog.current.querySelector<HTMLElement>('.game-preset-search input, .game-preset-create:not(:disabled)');
    (target ?? fallback)?.focus({ preventScroll: true });
  });
  const cancelDraft = () => { setDraft(undefined); setError(''); restoreFocus(draftOrigin.current); };
  const cancelDelete = () => { setDeleting(false); restoreFocus(deleteOrigin.current); };
  const escape = () => { if (deleting) cancelDelete(); else if (draft) { if (canDiscard()) cancelDraft(); } else close(); };
  const choose = (id: string) => { select(id); setError(''); setNotice(''); setDeleting(false); };
  const moveFocus = (event: KeyboardEvent<HTMLElement>) => {
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')], index = items.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : event.key === 'ArrowDown' ? Math.min(index + 1, items.length - 1) : Math.max(0, index - 1);
    event.preventDefault(); items[next].focus(); items[next].click();
  };
  const start = (value: GamePreset, origin: string) => {
    if (current) select(current.id);
    draftOrigin.current = origin;
    setSource(JSON.stringify(presets.find(item => item.id === value.id)));
    setBaseline(value); setDraft(structuredClone(value)); setError(''); setNotice(''); setDeleting(false);
  };
  const submit = (label: string, action: (next: Project) => void) => { try { if (commit(label, action, { separate: true }) === false) throw new Error('本次修改未应用。'); setError(''); return true; } catch (reason) { setError(errorMessage(reason)); return false; } };
  const problem = useMemo(() => current && gamePresetProblem(project, current), [project, current]);
  const draftSchema = draft && gamePresetSchema.safeParse(draft);
  const draftProblem = draft && (draftSchema && !draftSchema.success ? '填写页配置尚未完整，请检查名称、选项、表格列与画布绑定。' : gamePresetProblem(project, draft));
  return createPortal(<dialog ref={dialog} className="dialog game-preset-dialog" aria-label="玩法预设" onCancel={event => { event.preventDefault(); escape(); }} onKeyDown={event => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') { event.preventDefault(); if (event.target === search.current && query) clearSearch(); else escape(); }
    if (['F5', 'F6'].includes(event.key) || (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') event.preventDefault();
  }}>
    <header><h2>玩法预设</h2><IconButton title="关闭玩法预设" onClick={close}><X size={17} /></IconButton></header>
    <div className="game-preset-workspace"><aside>
      <button type="button" className="primary small-button game-preset-create" data-preset-action="create" title={!pages.length ? '先在界面设计中创建自定义页面' : undefined} disabled={!!draft || !pages.length} onClick={() => start(makeGamePreset(pages[0].id, '新玩法预设'), 'create')}><Plus size={15} />新建预设</button>
      {!!presets.length && <div className="search game-preset-search"><Search size={14} aria-hidden="true" /><input ref={search} aria-label="搜索玩法预设" placeholder="搜索预设或页面" disabled={!!draft} value={query} onChange={event => { setQuery(event.target.value); setError(''); setNotice(''); setDeleting(false); }} />{query && <IconButton title="清除搜索" disabled={!!draft} onClick={clearSearch}><X size={13} /></IconButton>}</div>}
      {!!presets.length && <small className="game-preset-count" role="status">{filter ? `${visible.length} / ${presets.length}` : presets.length} 个预设</small>}
      <nav aria-label="玩法预设列表" onKeyDown={moveFocus}>{visible.map(item => <button type="button" key={item.id} aria-label={item.name} title={`${item.name} · ${pageNames.get(item.pageId) ?? '页面缺失'}`} disabled={!!draft} aria-current={item.id === current?.id ? 'true' : undefined} onClick={() => choose(item.id)}><span>{item.name}</span><small>{pageNames.get(item.pageId) ?? '页面缺失'}</small></button>)}</nav>
    </aside><section className="game-preset-detail">{draft ? <form onSubmit={event => { event.preventDefault(); if (submit('保存玩法预设', next => { if (JSON.stringify(next.gamePresets?.find(item => item.id === draft.id)) !== source) throw new Error('此预设在填写期间已变化，请取消并重新编辑。'); saveGamePreset(next, draft); })) { select(draft.id); setQuery(''); setDraft(undefined); setNotice('已保存到当前作品，可撤销。'); restoreFocus(); } }}>
      <div className="game-preset-basics">
        <label><span>预设名称</span><input ref={draftName} aria-label="预设名称" required maxLength={120} value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
        <label><span>游戏页面</span><select aria-label="预设游戏页面" value={draft.pageId} title={!!uses.length && current?.id === draft.id ? '剧本仍在使用此预设，不能更换页面' : undefined} disabled={!!uses.length && current?.id === draft.id} onChange={event => { const pageId = event.target.value; if ((!Object.keys(draft.inputs ?? {}).length && !draft.editorLayout) || window.confirm('更换页面会清除本预设的输入值和填写页编排，继续？')) setDraft({ ...draft, pageId, inputs: undefined, editorLayout: undefined }); }}>
          {!pageNames.has(draft.pageId) && <option value={draft.pageId}>缺失的游戏页面</option>}{pages.map(page => <option value={page.id} key={page.id}>{page.name}</option>)}</select></label>
        <label className="game-preset-description"><span>说明</span><textarea aria-label="预设说明" rows={2} maxLength={1000} value={draft.description ?? ''} onChange={event => setDraft({ ...draft, description: event.target.value })} /></label>
      </div>
      <GamePresetLayoutDesigner ports={uiPageInterface(project, draft.pageId)?.inputs ?? []} layout={draft.editorLayout} onChange={editorLayout => setDraft(previous => previous && ({ ...previous, editorLayout }))} />
      <p className="muted">填写效果实时预览；拖动画布调查区也会更新对应输入。</p>
      <GamePresetFields key={`${draft.id}:${draft.pageId}`} project={project} pageId={draft.pageId} layout={draft.editorLayout} values={draft.inputs} onChange={inputs => setDraft(previous => previous && ({ ...previous, inputs }))} />
      {draftProblem && <p role="status">{draftProblem}</p>}{error && <p role="alert" className="danger-text">{error}</p>}
      <footer><button type="button" className="small-button" onClick={cancelDraft}>取消编辑</button><button type="submit" className="primary" disabled={!!draftProblem}>保存预设</button></footer>
    </form> : current ? <><h3>{current.name}</h3>{current.description && <p>{current.description}</p>}<dl><dt>游戏页面</dt><dd>{pageNames.get(current.pageId) ?? '页面缺失'}</dd><dt>来源</dt><dd>{owner ? `${owner.name} · ${owner.version}` : '当前作品'}</dd><dt>剧本调用</dt><dd>{uses.length ? uses.map(node => node.name).join('、') : '尚未使用'}</dd></dl>
      {problem && <p role="alert">{problem}</p>}
      <div className="game-preset-actions">{!owner && <button type="button" className="small-button" data-preset-action="edit" onClick={() => start(current, 'edit')}><Pencil size={14} />编辑预设</button>}
      <button type="button" className={owner ? 'primary' : 'small-button'} data-preset-action="copy" onClick={() => start({ ...current, ...makeGamePreset(current.pageId, (current.name.slice(0, 115) + ' · 副本')) }, 'copy')}><CopyPlus size={14} />复制为作品预设</button>
      {!owner && <button ref={deleteOrigin} type="button" className="icon-button" title={uses.length ? '剧本仍在使用此预设' : '删除预设'} aria-label="删除预设" disabled={!!uses.length} onClick={() => setDeleting(true)}><Trash2 size={15} /></button>}</div>
      {deleting && <div className="game-preset-delete" role="alertdialog" aria-label="删除玩法预设"><p>删除「{current.name}」？游戏页面保留。</p><div className="game-preset-actions"><button ref={deleteCancel} type="button" className="small-button" onClick={cancelDelete}>取消</button><button type="button" className="small-button danger-text" onClick={() => { if (submit('删除玩法预设', next => removeGamePreset(next, current.id))) { select(visible.find(item => item.id !== current.id)?.id); if (presets.length === 1) setQuery(''); setDeleting(false); setNotice('预设已删除，可撤销。'); restoreFocus(); } }}>确认删除</button></div></div>}
    </> : <Empty title={filter ? '没有匹配的预设' : '暂无玩法预设'}>{filter ? <button type="button" className="small-button" onClick={clearSearch}>清除搜索</button> : <p>{pages.length ? '选择「新建预设」，填写一个游戏页面的输入。' : '先在「界面设计」中新建自定义页面，或从扩展库添加一个玩法预设包。'}</p>}</Empty>}
    {!draft && error && <p role="alert" className="danger-text">{error}</p>}{notice && <p role="status">{notice}</p>}</section></div>
  </dialog>, document.body);
}
