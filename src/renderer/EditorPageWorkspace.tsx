import { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, CopyPlus, MoreHorizontal, Plus, Search, Trash2, X } from 'lucide-react';
import { gamePresetCalls, gamePresetProblem, makeGamePreset, removeGamePreset, saveGamePreset, type GamePreset } from '../core/game-presets';
import { applyInvestigationScene, duplicateInvestigationScene, readInvestigationScene } from '../core/investigation-scene';
import { editorPagePresets, saveEditorPage } from '../core/editor-pages';
import { errorMessage } from '../core/error-message';
import { uiPageInterface } from '../core/ui-page-interface';
import type { Project } from '../core/model';
import { cloneData } from '../core/project-mutation';
import type { Commit } from './editor';
import { fallbackEditorPageId } from './editor-page-navigation';
import { InvestigationSceneEditor } from './InvestigationSceneEditor';
import { GamePresetFields } from './GamePresetFields';
import { GamePresetLayoutDesigner } from './GamePresetLayoutDesigner';
import { Empty, IconButton } from './components';
import { WorkbenchDialog } from './WorkbenchDialog';
import { EditorPageTextInput } from './EditorPageTextInput';
import './game-presets.css';
import './editor-pages.css';

export function EditorPageWorkspace({ project, pageId, commit, focus, onUse, onOpenPage, onOpenDefinition, onClose, onExtensions, onEditEnd }: {
  project: Project; pageId: string; commit: Commit; focus?: { presetId?: string; request: number };
  onUse: (id: string) => boolean | void; onOpenPage: (id: string, view?: 'design' | 'events') => void; onClose: () => void; onExtensions: () => void;
  onEditEnd: () => void; onOpenDefinition?: (id: string) => void;
}) {
  const definition = project.editorPages?.find(page => page.id === pageId), fallback = pageId === fallbackEditorPageId;
  const presets = useMemo(() => fallback ? project.gamePresets ?? [] : editorPagePresets(project, pageId), [project.gamePresets, project.editorPages, pageId, fallback]);
  const selectionKey = `vns-editor-page-selection:${project.id}:${pageId}`;
  const [selected, setSelected] = useState(() => { try { return focus?.presetId ?? localStorage.getItem(selectionKey) ?? undefined; } catch { return focus?.presetId; } }), [query, setQuery] = useState(''), [error, setError] = useState('');
  const [deleting, setDeleting] = useState(false), [configure, setConfigure] = useState(false);
  const [configuration, setConfiguration] = useState({ name: '', description: '', presetIds: [] as string[] });
  useEffect(() => { if (focus?.presetId) { setSelected(focus.presetId); setQuery(''); setError(''); } }, [focus?.request]);
  const visible = presets.filter(preset => !query.trim() || preset.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const current = visible.find(preset => preset.id === selected) ?? visible[0];
  useEffect(() => { if (current) { try { localStorage.setItem(selectionKey, current.id); } catch { return; } } }, [current?.id, selectionKey]);
  const owner = current && project.extensions?.installed.find(extension => extension.resources.some(resource => resource.kind === 'gamePreset' && resource.projectId === current.id));
  const pageOwner = definition && project.extensions?.installed.find(extension => extension.resources.some(resource => resource.kind === 'editorPage' && resource.projectId === definition.id));
  const problem = current && gamePresetProblem(project, current);
  const scene = useMemo(() => {
    if (!current?.scene) return undefined;
    try { return { value: readInvestigationScene(project, current) }; } catch (reason) { return { error: errorMessage(reason) }; }
  }, [project, current]);
  const apply = (label: string, change: (draft: Project) => void, separate = false) => {
    try { const accepted = commit(label, change, separate ? { separate: true } : undefined); if (accepted === false) return false; setError(''); return true; }
    catch (reason) { setError(errorMessage(reason)); return false; }
  };
  const editPreset = (change: (draft: GamePreset) => void) => {
    if (!current) return;
    apply('编辑玩法内容', draft => { const preset = cloneData(draft.gamePresets!.find(item => item.id === current.id)!); change(preset); saveGamePreset(draft, preset); });
  };
  const copy = (source: GamePreset) => {
    let created: string | undefined;
    if (apply('新建玩法内容', draft => {
      const original = draft.gamePresets?.find(preset => preset.id === source.id);
      if (!original) throw new Error('起步模板已不存在。');
      const name = original.name.slice(0, 113) + ' · 副本';
      const preset = original.scene ? duplicateInvestigationScene(draft, original.id, name) : { ...cloneData(original), ...makeGamePreset(original.pageId, name) };
      if (definition) preset.editorPageId = definition.id;
      saveGamePreset(draft, preset); created = preset.id;
    }, true)) { setSelected(created); setQuery(''); }
  };
  const renamePage = () => {
    if (!definition) return;
    setConfiguration({ name: definition.name, description: definition.description ?? '', presetIds: [...definition.presetIds] }); setConfigure(true);
  };
  if (!definition && !fallback) return <section className="editor-page-workspace"><Empty title="此编辑页暂不可用"><p>提供它的扩展已移除，或页面定义已改变。作品内容仍按各自的资源保留。</p><div className="button-row"><button onClick={onExtensions}>管理扩展</button><button onClick={onClose}>关闭标签</button></div></Empty></section>;
  return <section className="editor-page-workspace" aria-label={definition?.name ?? '全部玩法'}>
    <header className="editor-page-workspace-header"><h2>{definition?.name ?? '全部玩法'}</h2><small>{pageOwner?.name ?? '当前作品'}</small><div className="spacer" />
      {definition && !pageOwner && <IconButton title="编辑页设置" onClick={renamePage}><MoreHorizontal size={17} /></IconButton>}
      <IconButton title="关闭编辑页标签" onClick={onClose}><X size={16} /></IconButton>
    </header>
    <div className="game-preset-workspace"><aside>
      {definition && <details className="editor-page-new"><summary><Plus size={15} />新建</summary><div>{definition.presetIds.map(id => {
        const template = project.gamePresets?.find(preset => preset.id === id);
        return template && <button type="button" key={id} onClick={event => { event.currentTarget.closest('details')?.removeAttribute('open'); copy(template); }}>{template.name}</button>;
      })}</div></details>}
      <div className="search game-preset-search"><Search size={14} /><input aria-label="搜索页面内容" placeholder="搜索内容" value={query} onChange={event => setQuery(event.target.value)} /></div>
      <nav aria-label="编辑页内容">{visible.map(preset => <button type="button" key={preset.id} aria-current={preset.id === current?.id ? 'true' : undefined} onClick={() => { setSelected(preset.id); setDeleting(false); setError(''); }}><span>{preset.name}</span>{definition?.presetIds.includes(preset.id) && <small>起步模板</small>}</button>)}</nav>
    </aside><div className="game-preset-detail editor-page-detail">
      {current ? <><div className="editor-page-content-toolbar"><strong>{current.name}</strong><div className="spacer" />
        <button type="button" className={owner ? 'primary' : 'small-button'} onClick={() => copy(current)}><CopyPlus size={14} />{owner ? '复制并编辑' : '复制'}</button>
        <button type="button" className="small-button" disabled={!!problem || !!scene?.error} onClick={() => onUse(current.id)}><ArrowUpRight size={14} />在剧本使用</button>
        <button type="button" className="text-button" onClick={() => onOpenPage(current.pageId)}>页面与事件</button>
        {!owner && <IconButton title="删除内容" disabled={!!gamePresetCalls(project, current.id).length || !!definition?.presetIds.includes(current.id)} onClick={() => setDeleting(true)}><Trash2 size={15} /></IconButton>}
        {!owner && current.editorPageId && <details className="editor-page-content-more"><summary aria-label="内容更多操作"><MoreHorizontal size={16} /></summary><button type="button" onClick={() => editPreset(preset => { delete preset.editorPageId; })}>移到全部玩法</button></details>}
      </div>
      {owner && <p className="editor-page-source">{owner.name}提供的起步模板。复制后可自由修改。</p>}
      {problem && <p role="alert">{problem}</p>}{scene?.error && <p role="alert">{scene.error} <button type="button" onClick={() => onOpenPage(current.pageId)}>前往页面与事件</button></p>}
      <fieldset className="editor-page-content-fields" disabled={!!owner} onBlur={onEditEnd}>
        {scene?.value ? <InvestigationSceneEditor key={current.id} project={project} value={scene.value} presetId={current.id} commit={commit} onOpenEvents={() => onOpenPage(current.pageId, 'events')} onOpenDefinition={onOpenDefinition} deferNames onChange={value => apply('编辑场景交互', draft => { applyInvestigationScene(draft, value, current.id); })} /> : !current.scene && <>
          <div className="game-preset-basics"><label><span>名称</span><EditorPageTextInput key={current.id} label="玩法内容名称" value={current.name} onChange={name => editPreset(preset => { preset.name = name; })} /></label><label className="game-preset-description"><span>说明</span><textarea aria-label="玩法内容说明" value={current.description ?? ''} maxLength={1000} rows={2} onChange={event => editPreset(preset => { preset.description = event.target.value; })} /></label></div>
          <GamePresetFields key={current.id} project={project} pageId={current.pageId} layout={current.editorLayout} values={current.inputs} onChange={inputs => editPreset(preset => { preset.inputs = inputs; })} />
          {!owner && <GamePresetLayoutDesigner ports={uiPageInterface(project, current.pageId)?.inputs ?? []} layout={current.editorLayout} onChange={editorLayout => editPreset(preset => { preset.editorLayout = editorLayout; })} />}
        </>}
      </fieldset></> : <Empty title={query ? '没有匹配的内容' : '此页还没有内容'}>{query && <button type="button" onClick={() => setQuery('')}>清除搜索</button>}</Empty>}
      {error && <p role="alert" className="danger-text">{error}</p>}
    </div></div>
    {deleting && current && <WorkbenchDialog label="删除玩法内容" onCancel={() => setDeleting(false)}><div className="dialog"><h2>删除「{current.name}」？</h2><p>对应的游戏页面和事件图保留。</p><footer><button type="button" data-dialog-initial onClick={() => setDeleting(false)}>取消</button><button type="button" onClick={() => { if (apply('删除玩法内容', draft => removeGamePreset(draft, current.id), true)) setDeleting(false); }}>删除</button></footer>{error && <p role="alert">{error}</p>}</div></WorkbenchDialog>}
    {configure && definition && <WorkbenchDialog label="编辑页设置" onCancel={() => setConfigure(false)}><form className="dialog editor-page-create" onSubmit={event => {
      event.preventDefault(); if (apply('修改编辑页设置', draft => saveEditorPage(draft, { ...definition, ...configuration }), true)) setConfigure(false);
    }}><h2>编辑页设置</h2><label>名称<input data-dialog-initial aria-label="编辑页名称" required maxLength={120} value={configuration.name} onChange={event => setConfiguration(previous => ({ ...previous, name: event.target.value }))} /></label><label>说明<textarea maxLength={1000} value={configuration.description} onChange={event => setConfiguration(previous => ({ ...previous, description: event.target.value }))} /></label>
      <fieldset><legend>起步模板</legend>{project.gamePresets?.map(preset => <label key={preset.id} className="editor-page-template-choice"><input type="checkbox" checked={configuration.presetIds.includes(preset.id)} onChange={event => setConfiguration(previous => ({ ...previous, presetIds: event.target.checked ? [...previous.presetIds, preset.id] : previous.presetIds.filter(id => id !== preset.id) }))} />{preset.name}</label>)}</fieldset>
      {error && <p role="alert">{error}</p>}<footer><button type="button" onClick={() => setConfigure(false)}>取消</button><button type="submit" className="primary" disabled={!configuration.name.trim() || !configuration.presetIds.length}>应用</button></footer></form></WorkbenchDialog>}
  </section>;
}
