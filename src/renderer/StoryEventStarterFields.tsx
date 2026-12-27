import { useMemo, useState } from 'react';
import type { Project } from '../core/model';
import { storyEventParameters, storyEventStarterProblem, type StoryEventStarter } from '../core/story-event-starter';

type Props = {
  project: Project; disabled?: boolean; allowOnce?: boolean; create: (starter: StoryEventStarter, once?: boolean) => void; cancel: () => void;
};

export function StoryEventStarterFields({ project, disabled, allowOnce, create, cancel }: Props) {
  const [kind, setKind] = useState<StoryEventStarter['kind']>('flag');
  const [name, setName] = useState('');
  const [existing, setExisting] = useState<{ variableId: string; name: string }>();
  const [amount, setAmount] = useState('1');
  const [flag, setFlag] = useState(true);
  const [once, setOnce] = useState(false);
  const parameters = useMemo(() => storyEventParameters(project, kind), [project, kind]);
  const target = existing ?? { name };
  const starter: StoryEventStarter = kind === 'flag' ? { ...target, kind, value: flag }
    : { ...target, kind, value: amount.trim() ? Number(amount) : NaN };
  const problem = storyEventStarterProblem(project, starter);
  const missing = existing && !parameters.some(item => item.id === existing.variableId && item.name === existing.name);
  const step = starter.kind === 'counter' && Number.isFinite(starter.value) ? starter.value : 0;
  const change = kind === 'flag' ? `设为${flag ? '开启' : '关闭'}` : `${step < 0 ? '减去' : '加上'} ${Math.abs(step)}`;
  return <fieldset className="story-event-starter" disabled={disabled} aria-label="事件蓝图示例"
    onKeyDown={event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel(); }
    }}>
    <legend>从示例创建</legend>
    <label>示例类型<select autoFocus value={kind} onChange={event => {
      setKind(event.target.value === 'flag' ? 'flag' : 'counter'); setExisting(undefined); setName(''); setOnce(false);
    }}><option value="flag">记录开关</option><option value="counter">累计数值</option></select></label>
    <label>故事参数<select value={missing ? ':missing:' : existing?.variableId ?? ''} onChange={event => {
      const selected = parameters.find(item => item.id === event.target.value);
      setExisting(selected && { variableId: selected.id, name: selected.name }); setOnce(false);
    }}>
      <option value="">新建{kind === 'flag' ? '开关' : '数值'}</option>
      {missing && <option disabled value=":missing:">原参数已改变</option>}
      {parameters.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
    </select></label>
    {!existing && <label>新参数名称<input type="text" value={name} maxLength={120} placeholder={kind === 'flag' ? '例如 已查看字条' : '例如 王生好感'}
      onChange={event => setName(event.target.value)} /></label>}
    {kind === 'flag' ? <label>设为<select value={String(flag)} onChange={event => { setFlag(event.target.value === 'true'); setOnce(false); }}>
      <option value="true">开启</option><option value="false">关闭</option>
    </select></label> : <label>每次增减<input type="number" step="any" value={amount} onChange={event => setAmount(event.target.value)} /></label>}
    {allowOnce && !existing && kind === 'flag' && flag && <label className="story-event-once">
      <input type="checkbox" checked={once} onChange={event => setOnce(event.target.checked)} />仅可点击一次
    </label>}
    {once && <p>保留原条件。点击后打开新开关，再次进入时该区域不可点击。读档或回退到点击前可再次点击。</p>}
    {problem && (!!name || !!existing) ? <p role="alert">{problem}</p> : <p>
      {target.name.trim() ? `每次执行时，将「${target.name.trim()}」${change}。` : kind === 'flag' ? '适合记录是否找到线索、是否见过某人。' : '适合累计好感或分数，填负数可以扣分。'}
      {!existing && `新参数从${kind === 'flag' ? '关闭' : ' 0 '}开始，跟随存档。`}
    </p>}
    <div className="module-action-row">
      <button type="button" className="small-button" disabled={!!problem} onClick={() => create(starter, allowOnce && once)}>创建并绑定</button>
      <button type="button" className="small-button" onClick={cancel}>取消创建</button>
    </div>
  </fieldset>;
}
