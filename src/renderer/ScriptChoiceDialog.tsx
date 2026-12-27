import { useState } from 'react';
import { ArrowDown, ArrowRight, GitBranch, Minus, Plus, X } from 'lucide-react';
import { creatorChoiceOrdinals, insertCreatorChoice, updateCreatorChoice, type CreatorChoice, type DirectCreatorChoice, type RememberedCreatorChoice } from '../core/creator-choice';
import { errorMessage } from '../core/error-message';
import { WorkbenchDialog } from './WorkbenchDialog';
import type { Commit } from './editor';
import './script-choice-dialog.css';

const example: RememberedCreatorChoice = {
  prompt: '要带上门边的伞吗？', options: ['带上伞', '轻装出门'], bridge: '走到街口，雨忽然大了起来。',
  results: ['我撑开伞，沿着河岸慢慢走。', '我跑到屋檐下，遇见了一个也在等雨停的人。'],
};

export function ScriptChoiceDialog({ passageId, choiceId, initial, commit, close }: {
  passageId: string; choiceId?: string; initial?: CreatorChoice; commit: Commit; close: () => void;
}) {
  const [opened] = useState({ passageId, choiceId, initial });
  const [mode, setMode] = useState<'direct' | 'remember'>(initial && initial.mode !== 'direct' ? 'remember' : 'direct');
  const [direct, setDirect] = useState<DirectCreatorChoice>(initial?.mode === 'direct' ? initial : { mode: 'direct', prompt: '', options: ['', ''], bridge: '', results: ['', ''] });
  const [remembered, setRemembered] = useState<RememberedCreatorChoice>(initial && initial.mode !== 'direct' ? initial : { prompt: '', options: ['', ''], bridge: '', results: ['', ''] });
  const [error, setError] = useState('');
  const editing = !!opened.choiceId;
  const title = editing ? '修改玩家选择' : '在本段后添加选择';
  const draft = mode === 'direct' ? direct : remembered;
  const chooseMode = (next: 'direct' | 'remember') => { setMode(next); setError(''); };
  const setDraft = (next: CreatorChoice) => {
    if (next.mode === 'direct') setDirect(next);
    else setRemembered(next);
    setError('');
  };
  const field = (key: 'options' | 'results', index: number) => {
    const option = creatorChoiceOrdinals[index];
    const label = key === 'options' ? `选项${option}` : `选${option}后看到的旁白`;
    const input = <input required aria-label={label} value={draft[key][index]} placeholder={example[key][index] ?? label}
      autoFocus={!editing && key === 'options' && index >= 2 && index === draft.options.length - 1}
      onChange={event => {
        const values = [...draft[key]];
        values[index] = event.currentTarget.value;
        setDraft({ ...draft, [key]: values });
      }} />;
    return mode === 'direct' ? input : <label><span>{label}</span>{input}</label>;
  };
  return <WorkbenchDialog label={title} onCancel={close} isolateEscape>
    <form className="dialog creator-dialog creator-choice-dialog" onSubmit={event => {
      event.preventDefault();
      if (passageId !== opened.passageId || choiceId !== opened.choiceId) { setError('当前段落或选择已改变，请重新打开。'); return; }
      try {
        const accepted = commit(title, project => {
          if (choiceId) updateCreatorChoice(project, choiceId, draft, opened.initial);
          else insertCreatorChoice(project, passageId, draft);
        }, { separate: true });
        if (accepted === false) { setError('没有应用选择，请检查当前工程是否允许修改。'); return; }
        close();
      } catch (cause) { setError(errorMessage(cause)); }
    }}>
      <div className="dialog-header"><GitBranch size={19} /><h2>{title}</h2><button type="button" className="icon-button" aria-label="关闭" onClick={close}><X size={17} /></button></div>
      {editing ? <p><strong>{mode === 'direct' ? '直接分支' : '记住选择'}</strong> · 这里只改文字。要调整选项数量或连线，请使用「流程编辑」。</p> : <>
        <div className="creator-choice-modes" role="group" aria-label="分支方式">
          <button type="button" className="small-button" aria-pressed={mode === 'direct'} onClick={() => chooseMode('direct')}>直接分支</button>
          <button type="button" className="small-button" aria-pressed={mode === 'remember'} onClick={() => chooseMode('remember')}>记住选择</button>
        </div>
        <p>{mode === 'direct' ? '玩家选一项，看到对应的回应后就继续原来的剧情。每条回应是一段普通旁白，不创建参数。'
          : '工坊会记住玩家的选择。两条路线先经过同一句旁白，再显示各自的结果，最后继续原来的剧情。'}</p>
      </>}
      <label><span>问玩家什么？</span><input data-dialog-initial required value={draft.prompt} placeholder={example.prompt} onChange={event => setDraft({ ...draft, prompt: event.target.value })} /></label>
      {mode === 'direct' ? <div className="creator-choice-branches" data-editing={editing}>
        <div className="creator-choice-columns" aria-hidden="true"><span>玩家看到的选项</span><span>选中后看到的旁白</span></div>
        {direct.options.map((_, index) => <div className="creator-choice-row" key={index}>
          <span aria-hidden="true">{index + 1}</span>{field('options', index)}<ArrowRight size={15} aria-hidden="true" />{field('results', index)}
          {!editing && <button type="button" className="icon-button" disabled={direct.options.length <= 2} aria-label={`删除选项${creatorChoiceOrdinals[index]}`} title="删除这项及其回应" onClick={() => {
            setDraft({ ...direct, options: direct.options.filter((_, position) => position !== index), results: direct.results.filter((_, position) => position !== index) });
          }}><Minus size={16} /></button>}
        </div>)}
        {!editing && <div className="creator-choice-add">
          <button type="button" className="small-button" disabled={direct.options.length >= creatorChoiceOrdinals.length} onClick={() => {
            setDraft({ ...direct, options: [...direct.options, ''], results: [...direct.results, ''] });
          }}><Plus size={14} />添加选项</button>
          <span>可填 2～6 项</span>
        </div>}
      </div> : <>
        <div className="creator-pair">{field('options', 0)}{field('options', 1)}</div>
        <label><span><ArrowDown size={14} />无论选哪项，都会看到</span><input required value={remembered.bridge} placeholder={example.bridge} onChange={event => setDraft({ ...remembered, bridge: event.target.value })} /></label>
        <div className="creator-pair">{field('results', 0)}{field('results', 1)}</div>
      </>}
      {error && <p role="alert">{error}</p>}
      <footer>
        {!editing && <button type="button" className="small-button" title="切换到记住选择，查看带共同旁白的示例" disabled={[remembered.prompt, remembered.bridge, ...remembered.options, ...remembered.results].some(Boolean)} onClick={() => { setRemembered(example); chooseMode('remember'); }}>填入雨伞示例</button>}
        <span className="spacer" /><button type="button" className="small-button" onClick={close}>取消</button>
        <button type="submit" className="primary">{editing ? '应用修改' : '添加并自动连线'}</button>
      </footer>
    </form>
  </WorkbenchDialog>;
}
