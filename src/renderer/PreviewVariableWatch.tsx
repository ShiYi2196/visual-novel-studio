import { useState } from 'react';
import { History, LocateFixed, Star } from 'lucide-react';
import type { RuntimeEvent } from '../core/bridge';
import type { Project, Variable, VariableValue } from '../core/model';
import { parameterDisplayValue } from '../core/parameter-sets';
import { previewChangeLimit, previewVariableSample, type PreviewVariableChange, type PreviewVariableWatch as Watch } from '../core/preview-variable-watch';

export type LocatePreviewChange = (location: NonNullable<PreviewVariableChange['location']>) => void;

function displayValue(project: Project, variable: Variable, value: VariableValue) {
  if (variable.type === 'asset') return parameterDisplayValue(project, variable, value);
  if (typeof value === 'boolean') return value ? '是' : '否';
  return value === '' ? '空文本' : String(value);
}

export function PreviewVariableWatch({ project, watch, position, onToggle, onLocate }: {
  project: Project; watch: Watch; position?: RuntimeEvent; onToggle: (variableId: string) => void; onLocate: LocatePreviewChange;
}) {
  const [query, setQuery] = useState('');
  const [changesOnly, setChangesOnly] = useState(false);
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [history, setHistory] = useState(false);
  if (!watch.fields.length) return <><h3>剧情状态</h3><p className="play-note">本工程还没有设置剧情状态。</p></>;
  const samples = position?.variables;
  const variables = watch.fields.map(field => {
    const sample = previewVariableSample(field.variable, samples);
    return { ...field, sample, changed: sample !== undefined && sample !== field.initial };
  });
  const changed = variables.filter(item => item.changed).length;
  const filter = query.trim().toLowerCase();
  const matches = (variable: Variable) => (!pinnedOnly || watch.pinned.has(variable.id)) && variable.name.toLowerCase().includes(filter);
  const visible = variables.filter(item => matches(item.variable) && (!changesOnly || item.changed));
  const story = visible.filter(item => item.group === 'story');
  const records = watch.changes.filter(change => matches(change.variable));
  const row = ({ variable, sample, initial, changed, group }: typeof visible[number]) => {
    const pinned = watch.pinned.has(variable.id);
    const pinLabel = `${pinned ? '取消关注' : '关注'}「${variable.name}」`;
    const value = sample === undefined && position ? '未上报' : displayValue(project, variable, sample ?? initial);
    return <div className="play-variable" key={variable.id} data-changed={changed}>
      <span>{group === 'story' && <button type="button" className="play-variable-pin" aria-label={pinLabel} title={pinLabel} aria-pressed={pinned} onClick={() => {
        if (pinned && watch.pinned.size === 1) setPinnedOnly(false);
        onToggle(variable.id);
      }}><Star size={14} fill={pinned ? 'currentColor' : 'none'} /></button>}{variable.name}</span>
      <output title={value}>{changed && <small>{displayValue(project, variable, initial)} → </small>}{value}</output>
    </div>;
  };
  const groupRows = (group: 'settings' | 'data', name: string) => {
    const rows = visible.filter(item => item.group === group);
    if (!rows.length) return null;
    return filter || changesOnly ? rows.map(row) : <details className="play-settings-watch"><summary>{name} · {rows.length}</summary>{rows.map(row)}</details>;
  };
  return <>
    <h3>剧情状态 <button type="button" className="small-button" aria-pressed={history} onClick={() => setHistory(value => !value)} title={history ? '返回当前状态' : '按时间查看剧情状态的变化'}>
      <History size={13} />最近变化 · {watch.changes.length}
    </button></h3>
    <div className="play-watch-filters">
      {!history && <button type="button" className="small-button" aria-pressed={changesOnly} disabled={!samples && !changesOnly} onClick={() => setChangesOnly(value => !value)} title="只看与本次起始值不同的状态">只看变化 · {changed}</button>}
      <button type="button" className="small-button" aria-pressed={pinnedOnly} disabled={!watch.pinned.size} onClick={() => setPinnedOnly(value => !value)} title="点击状态名称旁的星标关注">只看关注 · {watch.pinned.size}</button>
      {history && <button type="button" className="small-button" onClick={() => setHistory(false)}>返回当前值</button>}
    </div>
    {variables.length > 6 && <input type="search" aria-label="搜索剧情状态" placeholder="搜索状态名称" value={query} onChange={event => setQuery(event.target.value)} />}
    {history ? <section className="play-variable-history" aria-label="剧情状态变化记录">
      <p className="play-note">按游戏上报的位置记录，保留最近 {previewChangeLimit} 条。回退和读档也会产生记录。</p>
      {records.map(({ number, variable, before, after, location }) => <div className="play-variable-change" key={number}>
        <strong>{variable.name}</strong><output><small>{displayValue(project, variable, before)} → </small>{displayValue(project, variable, after)}</output>
        {location ? <button type="button" title="暂停试玩，定位到观察到变化的剧情" onClick={() => onLocate(location)}>
          <LocateFixed size={13} />{location.label}
        </button> : <small>未上报剧情位置</small>}
      </div>)}
      {!records.length && <p className="play-note">{filter || pinnedOnly ? '没有匹配的变化记录。' : '还没有观察到剧情状态变化。'}</p>}
    </section> : <>
      {!position && <p className="play-note">尚未收到游戏数据，以下为本次起始值。</p>}
      {story.filter(item => watch.pinned.has(item.variable.id)).map(row)}
      {story.filter(item => !watch.pinned.has(item.variable.id)).map(row)}
      {groupRows('data', '只读游戏数据')}
      {groupRows('settings', '游戏设置')}
      {!visible.length && <p className="play-note">{filter || pinnedOnly ? '没有匹配的状态。' : '当前没有变化。'}</p>}
    </>}
  </>;
}
