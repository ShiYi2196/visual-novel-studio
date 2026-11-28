import { useId, useState, type ReactNode } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import { timelineParameterGroups, timelineParameterSources, type TimelineParameterItem, type TimelineParameterSource } from '../core/timeline-parameter-browser';
import './timeline-parameter-browser.css';

export function TimelineParameterBrowser<Item extends TimelineParameterItem & { isVariable?: boolean }>({ items, render, scope = 'clip', initiallyClosed = [] }: {
  items: readonly Item[]; render: (item: Item) => ReactNode; scope?: 'clip' | 'timeline'; initiallyClosed?: readonly string[];
}) {
  const [query, setQuery] = useState(''), [source, setSource] = useState<TimelineParameterSource | 'all'>(scope === 'clip' ? 'public' : 'all');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const browserId = useId();
  const variables = items.filter(item => item.source === 'public' || item.isVariable), variableView = source === 'public';
  const shown = variableView ? variables : items;
  const groups = timelineParameterGroups(shown, query, variableView ? 'all' : source), filtering = !!query.trim() || source === 'local' || source === 'computed';
  const count = [...groups.values()].reduce((total, members) => total + members.length, 0);
  const label = scope === 'clip' ? '片段属性' : '时间轴变量';
  return <div className="timeline-parameter-browser" role="group" aria-label={label}>
    <div className="timeline-parameter-tools"><div className="timeline-parameter-search"><Search size={14} aria-hidden="true" />
      <input type="search" aria-label={'搜索' + label} placeholder={scope === 'clip' && !variableView ? '搜索属性或变量…' : '搜索变量…'} value={query} onChange={event => setQuery(event.target.value)} />
      {query && <button type="button" className="icon-button" aria-label="清除搜索" title="清除搜索" onClick={() => setQuery('')}><X size={12} /></button>}
    </div>{scope === 'clip' && <select aria-label="属性来源筛选" value={source} onChange={event => setSource(event.target.value as typeof source)}>
      <option value="public">已设为变量</option><option value="all">全部属性</option>
      <option value="local">{timelineParameterSources.local}</option><option value="computed">{timelineParameterSources.computed}</option>
    </select>}</div>
    <div className="timeline-parameter-count" role="status">{filtering ? `匹配 ${count} / ${shown.length} 项` : variableView && !count ? '此片段还没有变量。' : scope === 'timeline' || variableView ? `${count} 个变量` : `${items.length} 项属性 · ${variables.length} 项已设为变量`}</div>
    {!count && variableView && !query.trim() ? <button type="button" className="text-button" onClick={() => setSource('all')}>查看全部属性</button>
      : !count && filtering && <button type="button" className="text-button" onClick={() => { setQuery(''); if (!variableView) setSource('all'); }}>清除筛选</button>}
    {[...groups].map(([name, members]) => {
      const key = source + ':' + name;
      const open = filtering || (expanded[key] ?? (variableView || !initiallyClosed.includes(name))), contentId = `${browserId}-${encodeURIComponent(name)}`;
      return <div className="timeline-parameter-group" key={name}>
        <button type="button" className="timeline-parameter-group-title" aria-expanded={open} aria-controls={contentId} disabled={filtering} onClick={() => setExpanded(previous => ({ ...previous, [key]: !open }))}><ChevronDown size={13} aria-hidden="true" /><strong>{name}</strong><small>{members.length}</small></button>
        <div id={contentId} className="timeline-parameter-group-content" hidden={!open}>{open && members.map(render)}</div>
      </div>;
    })}
  </div>;
}
