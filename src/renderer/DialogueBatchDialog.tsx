import { useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { ClipboardList, Image, X } from 'lucide-react';
import { isDraft, original } from 'immer';
import { dialogueBatchLimit, dialogueInsertionPoint, insertDialogueBatch, planDialogueBatch, type SpeakerAssignment } from '../core/passage-dialogue-batch';
import { errorMessage } from '../core/error-message';
import type { PassageNode, Project } from '../core/model';
import type { Commit } from './editor';
import { WorkbenchDialog } from './WorkbenchDialog';
import './dialogue-batch.css';

export interface DialogueBatchTarget {
  passage: PassageNode;
  afterId?: string;
  characters: Project['characters'];
}

type Group = ReturnType<typeof planDialogueBatch>['groups'][number];

function AssignmentField({ group, labels, choose }: {
  group: Group; labels: Map<string, string>; choose: (value: SpeakerAssignment) => void;
}) {
  const [opened, setOpened] = useState(false);
  const loadOptions = () => { if (!opened) flushSync(() => setOpened(true)); };
  const status = group.assignment === 'create' ? '将新建' : group.assignment === 'keep' && group.reason ? group.reason : `${group.count} 句`;
  return <label className="batch-speaker-field">
    <span title={group.name}>{group.name}</span><small>{status}</small>
    <select aria-label={`${group.name}的说话人`} value={group.assignment} onFocus={() => setOpened(true)}
      onPointerDown={loadOptions} onMouseDown={loadOptions} onBlur={() => setOpened(false)} onChange={event => choose(event.target.value as SpeakerAssignment)}>
      <option value="keep">保留原文作旁白</option>
      <option value="narration">去掉名字作旁白</option>
      {group.canCreate && <option value="create">新建角色「{group.name}」</option>}
      {opened ? [...labels].map(([id, label]) => <option key={id} value={`character:${id}`}>{label}</option>)
        : group.assignment.startsWith('character:') && <option value={group.assignment}>{labels.get(group.assignment.slice(10))}</option>}
    </select>
  </label>;
}

export function DialogueBatchDialog({ project, target, commit, close, added }: {
  project: Project; target: DialogueBatchTarget; commit: Commit; close: () => void; added: (id: string) => void;
}) {
  const [source, setSource] = useState('');
  const [assignments, setAssignments] = useState<ReadonlyMap<string, SpeakerAssignment>>(() => new Map());
  const [showPortraits, setShowPortraits] = useState(false);
  const [error, setError] = useState('');
  const { passage, afterId, characters } = target;
  const { index, emptyId } = dialogueInsertionPoint(passage, afterId);
  const destination = emptyId ? `从第 ${index + 1} 行空白处填入` : afterId ? `在第 ${index} 行后插入` : '添加到段尾';
  const plan = useMemo(() => planDialogueBatch(project, { source, assignments, showPortraits }), [project, source, assignments, showPortraits]);
  const labels = useMemo(() => {
    const counts = new Map<string, number>();
    for (const character of characters) counts.set(character.name, (counts.get(character.name) ?? 0) + 1);
    return new Map(characters.map((character, position) => [character.id, counts.get(character.name) === 1 ? character.name : `${character.name}（角色列表第 ${position + 1} 位）`]));
  }, [characters]);
  const newCount = plan.groups.filter(group => group.assignment === 'create').length;
  const portraits = plan.rows.filter(row => row.showPortrait).length;
  const kept = plan.groups.filter(group => group.assignment === 'keep').length;
  const problem = plan.problem || error;
  return <WorkbenchDialog label="批量添加对白" onCancel={close} isolateEscape>
    <form className="dialog batch-dialog" onSubmit={event => {
      event.preventDefault();
      if (!plan.rows.length) return;
      try {
        let firstId = '';
        const accepted = commit('批量添加对白', draft => {
          const before = isDraft(draft) ? original(draft)! : project;
          if (before.id !== project.id || before.characters !== characters || before.nodes.find(node => node.id === passage.id) !== passage) {
            throw new Error('段落或角色资料已变化。请复制输入的文字，关闭后再试。');
          }
          firstId = insertDialogueBatch(draft, passage.id, afterId, { source, assignments, showPortraits });
        }, { separate: true });
        if (accepted === false || !firstId) { setError('未添加对白，请检查工程是否允许修改。'); return; }
        added(firstId);
      } catch (cause) { setError(errorMessage(cause)); }
    }}>
      <div className="dialog-header"><ClipboardList size={19} /><h2>批量添加对白</h2>
        <button type="button" className="icon-button" aria-label="关闭" onClick={close}><X size={17} /></button>
      </div>
      <div className="batch-content">
        <section className="batch-text">
          <label htmlFor="batch-source">粘贴剧本 <small>每行一句，空行跳过，最多 {dialogueBatchLimit} 句</small></label>
          <textarea id="batch-source" aria-label="待添加的对白" data-dialog-initial value={source} spellCheck={false}
            placeholder={'阿宁：雨停了吗？\n街上的灯亮了。\n【小满】再等一会儿。'}
            onChange={event => { setSource(event.target.value); setError(''); }} />
          <p>支持「角色名：台词」和「【角色名】台词」。普通文字按旁白添加，不执行剧本指令。</p>
          {plan.groups.length > 0 && <><strong>说话人 <small>同一个名字一起设置</small></strong>
            <div className="batch-assignments">{plan.groups.map(group => <AssignmentField key={group.key} group={group} labels={labels}
              choose={value => { setAssignments(previous => new Map(previous).set(group.key, value)); setError(''); }} />)}</div></>}
        </section>
        <section className="batch-review" aria-label="对白预览">
          <strong>预览 <small aria-live="polite">{plan.rows.length} 句{newCount > 0 && ` · 新建 ${newCount} 个角色`}{kept > 0 && ` · ${kept} 个名字保留原文`}</small></strong>
          <div className="batch-dialogue-list" tabIndex={0}>
            {plan.rows.map((row, position) => <div key={position} data-speaker={!!(row.speakerId || row.newSpeaker)}>
              <small>{position + 1}</small>
              <b>{row.speakerId ? labels.get(row.speakerId) : row.newSpeaker || '旁白'}{row.showPortrait && <Image size={13} aria-label="显示立绘" />}</b><span>{row.text}</span>
            </div>)}
            {!plan.rows.length && <p>{plan.problem ? '请先调整左侧的文字。' : '输入文字后，在这里检查台词和说话人。'}</p>}
          </div>
          <label className="batch-portraits"><input type="checkbox" checked={showPortraits} onChange={event => setShowPortraits(event.target.checked)} />
            发言时显示默认立绘{showPortraits && `（${portraits} 句）`}</label>
          <p>无立绘的角色只显示署名。可在本句「角色」里补充立绘。</p>
        </section>
      </div>
      {problem && <p role="alert" className="danger-text">{problem}</p>}
      <footer><span title={passage.name}>{passage.name} · {destination}，可一次撤销</span>
        <button type="button" className="small-button" onClick={close}>取消</button>
        <button type="submit" className="primary" disabled={!plan.rows.length}>添加 {plan.rows.length} 句</button>
      </footer>
    </form>
  </WorkbenchDialog>;
}
