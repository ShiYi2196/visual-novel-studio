import { useState } from 'react';
import type { Project } from '../core/model';
import { makeId } from '../core/model';
import { saveEditorPage } from '../core/editor-pages';
import { applyInvestigationScene, makeInvestigationSceneDraft } from '../core/investigation-scene';
import { makeGamePreset, saveGamePreset } from '../core/game-presets';
import { errorMessage } from '../core/error-message';
import type { Commit } from './editor';
import { WorkbenchDialog } from './WorkbenchDialog';

export function EditorPageCreate({ project, commit, onClose, onCreated }: {
  project: Project; commit: Commit; onClose: () => void; onCreated: (id: string) => void;
}) {
  const [name, setName] = useState('场景交互'), [mode, setMode] = useState('investigation');
  const [selected, setSelected] = useState<string[]>([]), [error, setError] = useState('');
  const gamePages = project.ui.customPages.filter(page => !project.gamePresets?.some(preset => preset.scene && preset.pageId === page.id));
  const [gamePageId, setGamePageId] = useState(gamePages[0]?.id ?? '');
  return <WorkbenchDialog label="新建编辑页" onCancel={onClose}><form className="dialog editor-page-create" onSubmit={event => {
    event.preventDefault();
    try {
      const id = makeId('editor_page');
      const accepted = commit('新建编辑页', draft => {
        let presetIds = selected;
        if (mode === 'investigation') presetIds = [applyInvestigationScene(draft, makeInvestigationSceneDraft(name.trim() + ' · 起步场景')).id];
        if (mode === 'page') {
          const preset = makeGamePreset(gamePageId, name.trim() + ' · 起步内容');
          saveGamePreset(draft, preset); presetIds = [preset.id];
        }
        saveEditorPage(draft, { id, name: name.trim(), kind: 'gamePresets', presetIds });
      }, { separate: true });
      if (accepted !== false) onCreated(id);
    } catch (reason) { setError(errorMessage(reason)); }
  }}>
    <h2>新建编辑页</h2>
    <label>名称<input data-dialog-initial aria-label="编辑页名称" value={name} maxLength={120} required onChange={event => setName(event.target.value)} /></label>
    <label>起步内容<select aria-label="编辑页起步内容" value={mode} onChange={event => setMode(event.target.value)}><option value="investigation">场景交互玩法</option><option value="page" disabled={!gamePages.length}>自定义游戏页面</option><option value="existing" disabled={!project.gamePresets?.length}>已有玩法表单</option></select></label>
    {mode === 'page' && <label>游戏页面<select aria-label="编辑页对应游戏页面" value={gamePageId} onChange={event => setGamePageId(event.target.value)}>{gamePages.map(page => <option key={page.id} value={page.id}>{page.name}</option>)}</select></label>}
    {mode === 'existing' && <fieldset><legend>起步模板</legend>{project.gamePresets?.map(preset => <label key={preset.id} className="editor-page-template-choice"><input type="checkbox" checked={selected.includes(preset.id)} onChange={event => setSelected(previous => event.target.checked ? [...previous, preset.id] : previous.filter(id => id !== preset.id))} />{preset.name}</label>)}</fieldset>}
    {error && <p role="alert">{error}</p>}
    <footer><button type="button" onClick={onClose}>取消</button><button type="submit" className="primary" disabled={!name.trim() || mode === 'existing' && !selected.length || mode === 'page' && !gamePageId}>创建编辑页</button></footer>
  </form></WorkbenchDialog>;
}
