import { useState } from 'react';
import type { Project } from '../core/model';
import { makeId } from '../core/model';
import { saveEditorPage } from '../core/editor-pages';
import { makeGamePreset, saveGamePreset } from '../core/game-presets';
import { errorMessage } from '../core/error-message';
import type { Commit } from './editor';
import { editorPageOptions, gamePageLabel, presetDescription, type EditorPageStart } from './editor-page-options';
import { useInvestigationSceneTools } from './useInvestigationSceneTools';
import { useExtensionCapabilities } from './useExtensionCapabilities';
import { WorkbenchDialog } from './WorkbenchDialog';

export function EditorPageCreate({ project, commit, onClose, onCreated, onOpenUi, onExtensions }: {
  project: Project; commit: Commit; onClose: () => void; onCreated: (id: string) => void;
  onOpenUi: () => void; onExtensions: () => void;
}) {
  const capabilities = useExtensionCapabilities(project);
  const { gamePages, presets, initialMode, hasScene } = editorPageOptions(project, capabilities);
  const [name, setName] = useState(''), [requestedMode, setMode] = useState<EditorPageStart>(initialMode);
  const mode = (requestedMode === 'author' && hasScene || requestedMode === 'existing' && presets.length
    || requestedMode === 'page' && gamePages.length) ? requestedMode : initialMode;
  const [selected, setSelected] = useState<string[]>([]), [error, setError] = useState('');
  const [requestedPage, setGamePageId] = useState(gamePages[0]?.id ?? '');
  const gamePageId = gamePages.find(page => page.id === requestedPage)?.id ?? gamePages[0]?.id ?? '';
  const selectedPresets = selected.filter(id => presets.some(preset => preset.id === id));
  const { tools, status } = useInvestigationSceneTools(mode === 'author');
  if (!mode) return <WorkbenchDialog label="新建编辑页" onCancel={onClose}>
    <div className="dialog editor-page-create">
      <h2>新建编辑页</h2>
      <p>编辑页可以把游戏页面里的参数整理成表单，方便反复填写。</p>
      <p className="muted">先在「界面」新建自定义页面，或添加带有玩法预设的扩展。</p>
      <footer>
        <button type="button" onClick={onClose}>取消</button>
        <button type="button" onClick={() => { onClose(); onExtensions(); }}>管理扩展…</button>
        <button type="button" data-dialog-initial className="primary" onClick={() => { onClose(); onOpenUi(); }}>前往界面</button>
      </footer>
    </div>
  </WorkbenchDialog>;
  const canCreate = !!name.trim() && (mode === 'author' && !!tools || mode === 'page' && !!gamePageId
    || mode === 'existing' && selectedPresets.length > 0);
  return <WorkbenchDialog label="新建编辑页" onCancel={onClose}><form className="dialog editor-page-create" onSubmit={event => {
    event.preventDefault();
    if (!canCreate) return;
    try {
      const id = makeId('editor_page');
      const pageName = name.trim();
      const accepted = commit('新建编辑页', draft => {
        let presetIds = selectedPresets;
        if (mode === 'author') {
          if (!tools || !editorPageOptions(draft, capabilities).hasScene) throw new Error('场景交互预设已移除，请重新选择起步内容。');
          const scene = tools.makeInvestigationSceneDraft(pageName.slice(0, 113) + ' · 起步场景');
          presetIds = [tools.applyInvestigationScene(draft, scene).id];
        }
        if (mode === 'page') {
          const preset = makeGamePreset(gamePageId, pageName.slice(0, 113) + ' · 起步内容');
          saveGamePreset(draft, preset); presetIds = [preset.id];
        }
        saveEditorPage(draft, { id, name: pageName, kind: 'gamePresets', presetIds });
      }, { separate: true });
      if (accepted !== false) onCreated(id);
    } catch (reason) { setError(errorMessage(reason)); }
  }}>
    <h2>新建编辑页</h2>
    <label>名称<input data-dialog-initial aria-label="编辑页名称" value={name} maxLength={120} required onChange={event => setName(event.target.value)} /></label>
    <label>起步内容<select aria-label="编辑页起步内容" value={mode} onChange={event => { setMode(event.target.value as EditorPageStart); setError(''); }}>
      {!!presets.length && <option value="existing">已有玩法预设</option>}
      {!!gamePages.length && <option value="page">自定义游戏页面</option>}
      {hasScene && <option value="author">新建场景交互模板</option>}
    </select></label>
    {mode === 'author' && <p className="muted">制作场景交互模板。创建时会在当前作品中生成独立的游戏页面、事件图和起步场景，可随编辑页一起打包。</p>}
    {status}
    {mode === 'page' && <label>游戏页面<select aria-label="编辑页对应游戏页面" value={gamePageId} onChange={event => setGamePageId(event.target.value)}>{gamePages.map(page => <option key={page.id} value={page.id}>{gamePageLabel(project, page)}</option>)}</select></label>}
    {mode === 'existing' && <fieldset><legend>起步模板</legend>{presets.map(preset => <label key={preset.id} className="editor-page-template-choice">
      <input type="checkbox" checked={selected.includes(preset.id)} onChange={event => {
        const checked = event.target.checked;
        setSelected(previous => checked ? [...previous, preset.id] : previous.filter(id => id !== preset.id));
      }} />
      <span>{preset.name}<small>{presetDescription(project, preset)}</small></span>
    </label>)}</fieldset>}
    {error && <p role="alert">{error}</p>}
    <footer><button type="button" onClick={onClose}>取消</button><button type="submit" className="primary" disabled={!canCreate}>{mode === 'author' ? '创建场景交互编辑页' : '创建编辑页'}</button></footer>
  </form></WorkbenchDialog>;
}
