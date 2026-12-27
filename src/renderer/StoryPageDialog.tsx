import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { errorMessage } from '../core/error-message';
import { connectPageToStory, createCustomUiPage } from '../core/game-flow';
import type { Project } from '../core/model';
import { storyPageChoices } from '../core/page-call-blueprint';
import { uiPageDirectory } from '../core/ui-page-directory';
import { WorkbenchDialog } from './WorkbenchDialog';
import { emptyPageCall, PageCallFields, pageCallNeedsWait, pageCallOptions } from './PageCallFields';
import type { Commit } from './editor';

const createOption = '@create';

export function StoryPageDialog({ project, nodeId, lineId, commit, close, inserted }: {
  project: Project; nodeId: string; lineId: string; commit: Commit; close: () => void; inserted: () => void;
}) {
  const pages = useMemo(() => storyPageChoices(project), [project]);
  const groups = useMemo(() => uiPageDirectory(project, pages), [project, pages]);
  const [selected, setSelected] = useState(pages.length > 1 ? '' : pages[0]?.id ?? createOption);
  const [name, setName] = useState('');
  const [draft, setDraft] = useState(emptyPageCall);
  const [error, setError] = useState('');
  const passage = project.nodes.find(item => item.id === nodeId && item.kind === 'passage');
  const lines = passage?.kind === 'passage' ? passage.lines : [];
  const index = lines.findIndex(item => item.id === lineId);
  const line = lines[index];
  const creating = selected === createOption;
  const page = pages.find(item => item.id === selected);
  const disabled = !line || (creating ? !name.trim() : !page || pageCallNeedsWait(project, selected, draft));
  const insert = () => {
    if (disabled) return;
    try {
      const accepted = commit('在台词前插入页面', current => {
        const target = current.nodes.find(item => item.id === nodeId);
        if (target?.kind !== 'passage' || target.lines[index]?.id !== lineId || target.lines[index].text !== line.text) throw new Error('台词已变化，请重新选择。');
        if (creating && current.ui.customPages.some(item => item.name.trim() === name.trim())) throw new Error('已有同名页面，请直接选择它，或换个名称。');
        if (!creating && !storyPageChoices(current).some(item => item.id === selected)) throw new Error('页面已变化，请重新选择。');
        const pageId = creating ? createCustomUiPage(current, name.trim()).id : selected;
        connectPageToStory(current, pageId, nodeId, lineId, undefined, undefined, pageCallOptions(current, pageId, draft));
      }, { separate: true, storyEdit: 'performance' });
      if (accepted === false) throw new Error('无法插入页面，请检查当前项目是否允许修改。');
      inserted();
    } catch (cause) { setError(errorMessage(cause)); }
  };
  return <WorkbenchDialog label="插入页面" onCancel={close} isolateEscape>
    <form className="dialog story-page-dialog" onChangeCapture={() => setError('')} onSubmit={event => { event.preventDefault(); insert(); }}>
      <header className="dialog-header"><h2>插入页面</h2><button type="button" className="icon-button" aria-label="关闭" onClick={close}><X size={17} /></button></header>
      <div className="story-page-content">
        {line ? <div className="story-page-target"><span>在第 {index + 1} 句前打开</span><strong title={line.text}>{line.text || '本句演出'}</strong></div> : <p role="alert">台词已不存在，请重新选择。</p>}
        {pages.length > 0 && <label>选择页面<select aria-label="选择页面" data-dialog-initial value={selected} onChange={event => { setSelected(event.target.value); setDraft(emptyPageCall()); }}>
          {!page && !creating && <option value="">请选择</option>}
          {groups.map(group => <optgroup key={group.id} label={group.name}>{group.pages.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</optgroup>)}
          <option value={createOption}>＋ 新建页面</option>
        </select></label>}
        {creating ? <><label>新页面名称<input data-dialog-initial={!pages.length || undefined} autoComplete="off" maxLength={120} value={name} placeholder="例如，渡船时刻表" onChange={event => setName(event.target.value)} /></label>
          <p className="muted">新页面自带标题和关闭按钮。之后可在「界面」里修改。</p></>
          : page && <PageCallFields key={page.id} project={project} pageId={page.id} value={draft} onChange={setDraft} allowBindings />}
      </div>
      <footer>{error && <span className="game-flow-error" role="alert">{error}</span>}<div className="spacer" />
        <button type="button" className="small-button" onClick={close}>取消</button>
        <button type="submit" className="primary" disabled={disabled}>{creating ? '新建并插入' : '插入'}</button>
      </footer>
    </form>
  </WorkbenchDialog>;
}
