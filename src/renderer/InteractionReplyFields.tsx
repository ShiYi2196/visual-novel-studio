import { useMemo, useState } from 'react';
import { errorMessage } from '../core/error-message';
import { interactionBlueprintCall } from '../core/interaction-blueprint';
import { applyInteractionReply, interactionReplyProblem, readInteractionReply, type InteractionReply } from '../core/interaction-reply';
import type { InteractionHotspot, Project } from '../core/model';
import { sameProjectValue } from '../core/project-history';
import { performancePlayback } from '../core/standalone-performance';
import type { Commit } from './editor';
import './interaction-reply.css';

type Props = {
  project: Project;
  nodeId: string;
  hotspot: InteractionHotspot;
  commit: Commit;
  selectNode: (id: string, lineId?: string) => void;
  busy?: boolean;
};

type Plan = Exclude<ReturnType<typeof readInteractionReply>, string>;

export function InteractionReplyFields(props: Props) {
  const [expanded, setExpanded] = useState(false);
  const { project, hotspot, nodeId } = props;
  const target = project.nodes.find(node => node.id === hotspot.target);
  const call = interactionBlueprintCall(target);
  const title = call && performancePlayback(project, call.line).onComplete === 'title';
  const after = title ? undefined : call ? project.nodes.find(node => node.id === call.node.next) : target;
  const text = after?.kind === 'passage' && !after.lines[0]?.silent ? after.lines[0]?.text : undefined;
  const caption = text ? `${Array.from(text).slice(0, 18).join('')}${Array.from(text).length > 18 ? '…' : ''}` : '';
  return <details className="interaction-reply" inert={props.busy} aria-busy={props.busy} onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>点击后回应{caption && ` · ${caption}`}{after?.kind === 'passage' && after.next === nodeId && ' · 返回此互动'}</summary>
    {expanded && <ReplyEditor key={`${nodeId}/${hotspot.id}`} {...props} />}
  </details>;
}

function ReplyEditor({ project, nodeId, hotspot, commit, selectNode }: Props) {
  const current = useMemo(() => readInteractionReply(project, nodeId, hotspot.id), [project, nodeId, hotspot.id]);
  const [pending, setPending] = useState<{ plan: Plan; input: InteractionReply }>();
  const [error, setError] = useState('');
  const plan = pending?.plan ?? current;
  if (typeof plan === 'string') return <p role="status">{plan}</p>;
  const input = pending?.input ?? plan.initial;
  const stale = pending && !sameProjectValue(plan, current);
  const problem = stale ? '互动连线或回应已改变，请放弃修改后重新填写。' : interactionReplyProblem(project, plan, input);
  const reset = () => { setPending(undefined); setError(''); };
  const change = (values: Partial<InteractionReply>) => {
    const changed = { ...input, ...values };
    setPending(sameProjectValue(changed, plan.initial) ? undefined : { plan, input: changed });
    setError('');
  };
  const apply = () => {
    if (problem || !pending) return;
    try {
      const result = commit(plan.reply ? '修改点击回应' : '添加点击回应', draft => {
        applyInteractionReply(draft, plan, input);
      }, { separate: true });
      if (result === false) return setError('请先完成当前编辑，再应用回应。');
      reset();
    } catch (cause) { setError(errorMessage(cause)); }
  };
  const view = plan.reply ?? plan.following;
  const prefix = plan.call ? '先执行点击蓝图，' : '';
  return <div className="interaction-reply-fields" role="group" aria-label="点击回应设置">
    {!plan.reply && plan.following && plan.following.id !== nodeId && <p>在「{plan.following.name}」前添加一句，保留原剧情。</p>}
    <div className="interaction-reply-options">
      <label>说话人<select aria-label="回应说话人" disabled={!!stale} value={input.speakerId ?? ''} onChange={event => change({ speakerId: event.target.value || undefined })}>
        <option value="">旁白</option>
        {input.speakerId && !project.characters.some(character => character.id === input.speakerId) && <option value={input.speakerId}>角色已缺失</option>}
        {project.characters.map(character => <option key={character.id} value={character.id}>{character.name}</option>)}
      </select></label>
      <label>回应后去向<select aria-label="回应后去向" disabled={!!stale || !plan.continuation || !plan.canReturn} value={input.route} onChange={event => change({ route: event.target.value === 'return' ? 'return' : 'continue' })}>
        {plan.continuation && <option value="continue">继续剧情</option>}
        {plan.canReturn && <option value="return">返回此互动</option>}
      </select></label>
    </div>
    <label>回应内容<input aria-label="回应内容" placeholder="例如，纸上只写着四个字。" value={input.text} disabled={!!stale} onChange={event => change({ text: event.target.value })}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Enter') { event.preventDefault(); apply(); }
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); reset(); }
      }} /></label>
    <p>{prefix}显示回应后{input.route === 'return' ? '回到此互动，玩家可以继续调查。' : `前往「${plan.continuation?.name}」。`}</p>
    {!plan.continuation && <p>还没有后续剧情。可在互动设置里连接取消出口，方便玩家离开。</p>}
    {(error || problem && (pending || plan.reply)) && <p role="alert">{error || problem}</p>}
    <div className="module-action-row">
      <button type="button" className="small-button" disabled={!!problem || !pending} onClick={apply}>{plan.reply ? '应用修改' : '添加回应'}</button>
      {pending ? <button type="button" className="small-button" onClick={reset}>放弃修改</button>
        : view && view.id !== nodeId && <button type="button" className="small-button" onClick={() => selectNode(view.id, plan.reply?.lines[0].id)}>{plan.reply ? '查看回应' : '查看后文'}</button>}
      {pending && !problem && <span>请先应用，再保存工程。</span>}
    </div>
  </div>;
}
