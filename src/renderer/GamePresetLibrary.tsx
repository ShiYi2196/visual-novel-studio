import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, CopyPlus, MapPin, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { gamePresetCalls, gamePresetProblem, makeGamePreset, removeGamePreset, saveGamePreset, type GamePreset } from '../core/game-presets';
import { type Project } from '../core/model';
import { errorMessage } from '../core/error-message';
import type { Commit } from './editor';
import { editorPageOptions, gamePageLabel, presetDescription, presetExtension, presetRemovalProblem, resourceSource } from './editor-page-options';
import { extensionCapabilityKeywords } from '../core/extension-capabilities';
import { useExtensionCapabilities } from './useExtensionCapabilities';
import { uiPageInterface } from '../core/ui-page-interface';
import { gamePresetSchema } from '../core/game-preset-schema';
import { completionScore } from '../core/text-completion';
import { Empty, IconButton } from './components';
import { investigationSceneDraftSchema, type InvestigationSceneDraft } from '../core/investigation-scene-schema';
import { GamePresetFields, GamePresetLayoutDesigner, InvestigationSceneEditor } from './lazy-preset-editors';
import { useInvestigationSceneTools } from './useInvestigationSceneTools';
import './game-presets.css';

function sceneRevision(project: Project, id: string): string {
  const preset = project.gamePresets?.find(item => item.id === id);
  return JSON.stringify({ preset, page: project.ui.customPages.find(item => item.id === preset?.pageId), graph: project.blueprints.find(item => item.id === preset?.scene?.bindings.graphId) });
}

export function GamePresetLibrary({ project, commit, onClose, initialId, onUse, onOpenPage }: {
  project: Project; commit: Commit; onClose: (selectedId?: string) => void; initialId?: string; onUse?: (presetId: string) => boolean | void; onOpenPage?: (pageId: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null), caller = useRef(document.activeElement as HTMLElement | null);
  const search = useRef<HTMLInputElement>(null), draftName = useRef<HTMLInputElement>(null), deleteCancel = useRef<HTMLButtonElement>(null);
  const draftOrigin = useRef<string | undefined>(undefined), deleteOrigin = useRef<HTMLButtonElement>(null);
  const capabilities = useExtensionCapabilities(project);
  const { gamePages, hasScene } = editorPageOptions(project, capabilities);
  const presets = project.gamePresets ?? [];
  const { tools, status } = useInvestigationSceneTools(presets.some(preset => !!preset.scene));
  const pages = project.ui.customPages;
  const [selected, select] = useState<string | undefined>(initialId ?? presets[0]?.id), [draft, setDraft] = useState<GamePreset>(), [baseline, setBaseline] = useState<GamePreset>(), [source, setSource] = useState<string>();
  const [query, setQuery] = useState('');
  const [sceneDraft, setSceneDraft] = useState<{ value: InvestigationSceneDraft; baseline: string; sourceId?: string; revision?: string; copy?: boolean }>();
  const pageNames = useMemo(() => new Map(pages.map(page => [page.id, page.name])), [pages]);
  const filter = query.trim();
  const visible = useMemo(() => presets.filter(item => {
    if (!filter) return true;
    const entry = capabilities.byProjectId.get(item.id);
    const aliases = entry ? extensionCapabilityKeywords(entry) : [];
    return completionScore(item.name, filter, [pageNames.get(item.pageId) ?? '', ...aliases]) > 0;
  }), [presets, pageNames, filter, capabilities]);
  const [deleting, setDeleting] = useState(false), [notice, setNotice] = useState(''), [error, setError] = useState('');
  const current = visible.find(item => item.id === selected) ?? visible[0];
  const canAdd = current && capabilities.canAdd(current.id);
  const owner = current && presetExtension(project, current.id);
  const uses = useMemo(() => current ? gamePresetCalls(project, current.id) : [], [project.nodes, current]);
  const removalProblem = current && presetRemovalProblem(project, current.id, uses.length);
  useEffect(() => { const element = dialog.current, previous = caller.current; element?.showModal(); return () => { element?.close(); if (previous?.isConnected) previous.focus({ preventScroll: true }); }; }, []);
  useEffect(() => { if (draft) { draftName.current?.focus(); draftName.current?.select(); } }, [draft?.id]);
  useEffect(() => { if (deleting) deleteCancel.current?.focus(); }, [deleting]);
  const editing = !!draft || !!sceneDraft;
  const canDiscard = () => !(draft && JSON.stringify(draft) !== JSON.stringify(baseline) || sceneDraft && JSON.stringify(sceneDraft.value) !== sceneDraft.baseline) || window.confirm('放弃尚未保存的预设修改？');
  const close = () => { if (canDiscard()) onClose(current?.id); };
  const clearSearch = () => { setQuery(''); setError(''); setNotice(''); setDeleting(false); search.current?.focus(); };
  const restoreFocus = (origin?: string | HTMLElement | null) => requestAnimationFrame(() => {
    if (!dialog.current?.open) return;
    const target = typeof origin === 'string' ? dialog.current.querySelector<HTMLElement>(`[data-preset-action="${origin}"]`) : origin?.isConnected ? origin : null;
    const fallback = dialog.current.querySelector<HTMLElement>('nav [aria-current="true"]') ?? dialog.current.querySelector<HTMLElement>('.game-preset-search input, .game-preset-create:not(:disabled)');
    (target ?? fallback)?.focus({ preventScroll: true });
  });
  const cancelDraft = () => { setDraft(undefined); setSceneDraft(undefined); setError(''); restoreFocus(draftOrigin.current); };
  const cancelDelete = () => { setDeleting(false); restoreFocus(deleteOrigin.current); };
  const escape = () => { if (deleting) cancelDelete(); else if (editing) { if (canDiscard()) cancelDraft(); } else close(); };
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
  const startScene = (preset?: GamePreset, copy = false) => {
    if (!tools) return;
    try {
      const value = preset ? tools.readInvestigationScene(project, preset) : tools.makeInvestigationSceneDraft();
      if (copy) value.name = value.name.slice(0, 114) + ' · 副本';
      draftOrigin.current = preset ? copy ? 'copy' : 'edit' : 'create-scene';
      setSceneDraft({ value, baseline: JSON.stringify(value), sourceId: preset?.id, revision: preset ? sceneRevision(project, preset.id) : undefined, copy });
      setError(''); setNotice(''); setDeleting(false);
    } catch (reason) { setError(errorMessage(reason)); }
  };
  const submit = (label: string, action: (next: Project) => void) => { try { if (commit(label, action, { separate: true }) === false) throw new Error('本次修改未应用。'); setError(''); return true; } catch (reason) { setError(errorMessage(reason)); return false; } };
  const problem = useMemo(() => current && gamePresetProblem(project, current), [project, current]);
  const draftSchema = draft && gamePresetSchema.safeParse(draft);
  const draftProblem = draft && (draftSchema && !draftSchema.success ? '填写页配置尚未完整，请检查名称、选项、表格列与画布绑定。' : gamePresetProblem(project, draft));
  const sceneProblem = sceneDraft && !investigationSceneDraftSchema.safeParse(sceneDraft.value).success ? '请填写场景和互动点名称，并保持互动区域在画面内。' : undefined;
  return createPortal(<dialog ref={dialog} className={`dialog game-preset-dialog${sceneDraft || current?.scene ? ' is-investigation' : ''}`} aria-label="玩法预设" onCancel={event => { event.preventDefault(); escape(); }} onKeyDown={event => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') { event.preventDefault(); if (event.target === search.current && query) clearSearch(); else escape(); }
    if (['F5', 'F6'].includes(event.key) || (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') event.preventDefault();
  }}>
    <header><h2>玩法预设</h2><IconButton title="关闭玩法预设" onClick={close}><X size={17} /></IconButton></header>
    <div className="game-preset-workspace"><aside>
      <button type="button" className="small-button game-preset-create" data-preset-action="create" title={!gamePages.length ? '先在「界面」新建自定义页面' : undefined} disabled={editing || !gamePages.length} onClick={() => start(makeGamePreset(gamePages[0].id, '新玩法预设'), 'create')}><Plus size={15} />新建预设</button>
      {hasScene && <button type="button" className="small-button game-preset-create" data-preset-action="create-scene" disabled={editing || !tools} title="在当前作品新建独立的场景交互页面和事件图" onClick={() => startScene()}><MapPin size={15} />新建作品场景</button>}
      {status}
      {!!presets.length && <div className="search game-preset-search"><Search size={14} aria-hidden="true" /><input ref={search} aria-label="搜索玩法预设" placeholder="搜索预设或页面" disabled={editing} value={query} onChange={event => { setQuery(event.target.value); setError(''); setNotice(''); setDeleting(false); }} />{query && <IconButton title="清除搜索" disabled={editing} onClick={clearSearch}><X size={13} /></IconButton>}</div>}
      {!!presets.length && <small className="game-preset-count" role="status">{filter ? `${visible.length} / ${presets.length}` : presets.length} 个预设</small>}
      <nav aria-label="玩法预设列表" onKeyDown={moveFocus}>{visible.map(item => {
        const description = presetDescription(project, item);
        return <button type="button" key={item.id} aria-label={item.name} title={`${item.name} · ${pageNames.get(item.pageId) ?? '页面缺失'} · ${description}`} disabled={editing} aria-current={item.id === current?.id ? 'true' : undefined} onClick={() => choose(item.id)}><span>{item.name}</span><small>{description}</small></button>;
      })}</nav>
    </aside><section className="game-preset-detail">{sceneDraft && tools ? <form onSubmit={event => {
      event.preventDefault(); let savedId: string | undefined;
      if (submit('保存互动场景', next => {
        if (sceneDraft.sourceId && sceneRevision(next, sceneDraft.sourceId) !== sceneDraft.revision) throw new Error('此场景的页面或事件图在编辑期间已变化，请取消并重新打开。');
        const existing = sceneDraft.copy && sceneDraft.sourceId ? tools.duplicateInvestigationScene(next, sceneDraft.sourceId, sceneDraft.value.name).id : sceneDraft.sourceId;
        savedId = tools.applyInvestigationScene(next, sceneDraft.value, existing).id;
      })) { select(savedId); setSceneDraft(undefined); setQuery(''); setNotice('互动场景已保存到作品，可撤销。'); restoreFocus(); }
    }}>
      <InvestigationSceneEditor project={project} value={sceneDraft.value} onChange={value => setSceneDraft(previous => previous && ({ ...previous, value }))} />
      {sceneProblem && <p role="status">{sceneProblem}</p>}{error && <p role="alert" className="danger-text">{error}</p>}
      <footer><button type="button" className="small-button" onClick={cancelDraft}>取消编辑</button><button type="submit" className="primary" disabled={!!sceneProblem}>保存场景</button></footer>
    </form> : draft ? <form onSubmit={event => { event.preventDefault(); if (submit('保存玩法预设', next => { if (JSON.stringify(next.gamePresets?.find(item => item.id === draft.id)) !== source) throw new Error('此预设在填写期间已变化，请取消并重新编辑。'); saveGamePreset(next, draft); })) { select(draft.id); setQuery(''); setDraft(undefined); setNotice('已保存到当前作品，可撤销。'); restoreFocus(); } }}>
      <div className="game-preset-basics">
        <label><span>预设名称</span><input ref={draftName} aria-label="预设名称" required maxLength={120} value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
        <label><span>游戏页面</span><select aria-label="预设游戏页面" value={draft.pageId} title={!!uses.length && current?.id === draft.id ? '剧本仍在使用此预设，不能更换页面' : undefined} disabled={!!uses.length && current?.id === draft.id} onChange={event => { const pageId = event.target.value; if ((!Object.keys(draft.inputs ?? {}).length && !draft.editorLayout) || window.confirm('更换页面会清除本预设的输入值和填写页编排，继续？')) setDraft({ ...draft, pageId, inputs: undefined, editorLayout: undefined }); }}>
          {!gamePages.some(page => page.id === draft.pageId) && <option value={draft.pageId}>{pageNames.get(draft.pageId) ?? '缺失的游戏页面'}</option>}
          {gamePages.map(page => <option value={page.id} key={page.id}>{gamePageLabel(project, page)}</option>)}</select></label>
        <label className="game-preset-description"><span>说明</span><textarea aria-label="预设说明" rows={2} maxLength={1000} value={draft.description ?? ''} onChange={event => setDraft({ ...draft, description: event.target.value })} /></label>
      </div>
      <GamePresetLayoutDesigner ports={uiPageInterface(project, draft.pageId)?.inputs ?? []} layout={draft.editorLayout} onChange={editorLayout => setDraft(previous => previous && ({ ...previous, editorLayout }))} />
      <p className="muted">填写效果实时预览；拖动画布互动区也会更新对应输入。</p>
      <GamePresetFields key={`${draft.id}:${draft.pageId}`} project={project} pageId={draft.pageId} layout={draft.editorLayout} values={draft.inputs} onChange={inputs => setDraft(previous => previous && ({ ...previous, inputs }))} />
      {draftProblem && <p role="status">{draftProblem}</p>}{error && <p role="alert" className="danger-text">{error}</p>}
      <footer><button type="button" className="small-button" onClick={cancelDraft}>取消编辑</button><button type="submit" className="primary" disabled={!!draftProblem}>保存预设</button></footer>
    </form> : current ? <><h3>{current.name}</h3>{current.description && <p>{current.description}</p>}<dl><dt>游戏页面</dt><dd>{pageNames.get(current.pageId) ?? '页面缺失'}</dd><dt>来源</dt><dd>{resourceSource(owner)}{owner && ` · ${owner.version}`}</dd><dt>剧本调用</dt><dd>{uses.length ? uses.map(node => node.name).join('、') : '尚未使用'}</dd></dl>
      {problem && <p role="alert">{problem}</p>}
      {current.scene && <p className="muted">{current.scene.bindings.points.length} 个互动点 · 完成互动后将结果交还剧本。</p>}
      <div className="game-preset-actions">{!owner && <button type="button" className="small-button" data-preset-action="edit" disabled={!!current.scene && !tools} onClick={() => current.scene ? startScene(current) : start(current, 'edit')}><Pencil size={14} />{current.scene ? '编辑场景' : '编辑预设'}</button>}
      {canAdd && <button type="button" className={owner ? 'primary' : 'small-button'} data-preset-action="copy" disabled={!!current.scene && !tools} onClick={() => current.scene ? startScene(current, true) : start({ ...current, ...makeGamePreset(current.pageId, (current.name.slice(0, 115) + ' · 副本')) }, 'copy')}><CopyPlus size={14} />{current.scene ? '复制为作品场景' : '复制为作品预设'}</button>}
      {canAdd && onUse && <button type="button" className="small-button" disabled={!!problem} onClick={() => { if (onUse(current.id) !== false) onClose(); }}><ArrowUpRight size={14} />在剧本使用</button>}
      {onOpenPage && <button type="button" className="text-button" onClick={() => { onOpenPage(current.pageId); onClose(); }}>编辑页面与事件</button>}
      {!owner && <button ref={deleteOrigin} type="button" className="icon-button" title={removalProblem ?? '删除预设'} aria-label="删除预设" disabled={!!removalProblem} onClick={() => setDeleting(true)}><Trash2 size={15} /></button>}</div>
      {deleting && <div className="game-preset-delete" role="alertdialog" aria-label="删除玩法预设"><p>删除「{current.name}」？游戏页面保留。</p><div className="game-preset-actions"><button ref={deleteCancel} type="button" className="small-button" onClick={cancelDelete}>取消</button><button type="button" className="small-button danger-text" onClick={() => { if (submit('删除玩法预设', next => removeGamePreset(next, current.id))) { select(visible.find(item => item.id !== current.id)?.id); if (presets.length === 1) setQuery(''); setDeleting(false); setNotice('预设已删除，可撤销。'); restoreFocus(); } }}>确认删除</button></div></div>}
    </> : <Empty title={filter ? '没有匹配的预设' : '暂无玩法预设'}>{filter ? <button type="button" className="small-button" onClick={clearSearch}>清除搜索</button> : <p>{gamePages.length ? '从已有自定义游戏页面新建预设。' : '先在「界面」新建自定义页面，或从「＋ → 管理扩展」添加玩法预设。'}</p>}</Empty>}
    {!editing && error && <p role="alert" className="danger-text">{error}</p>}{notice && <p role="status">{notice}</p>}</section></div>
  </dialog>, document.body);
}
