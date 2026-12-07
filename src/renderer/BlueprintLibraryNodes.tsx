import { useMemo, useState, type RefObject } from 'react';
import { Plus, Search } from 'lucide-react';
import { blueprintCatalog, blueprintCategories, type BlueprintNodeType } from '../core/blueprint';
import { completionScore } from '../core/text-completion';

const catalog = Object.entries(blueprintCatalog).filter(([type]) => !['showChapter', 'savedAction', 'switchScene'].includes(type));

export function BlueprintLibraryNodes({ queryMemory, allowed, atLimit, hasEntry, autoConnect, setAutoConnect, add }: {
  queryMemory: RefObject<string>; allowed(type: string): boolean | undefined; atLimit: boolean; hasEntry: boolean; autoConnect: boolean; setAutoConnect(value: boolean): void; add(type: BlueprintNodeType): void;
}) {
  const [query, setQuery] = useState(queryMemory.current);
  const groups = useMemo(() => {
    const result = new Map<string, typeof catalog>();
    for (const entry of catalog) {
      const [type, info] = entry;
      if (!allowed(type) || !completionScore(info.name, query, [type, info.hint, info.category, ...(info.keywords ?? [])])) continue;
      const group = result.get(info.category); if (group) group.push(entry); else result.set(info.category, [entry]);
    }
    return result;
  }, [query, allowed]);
  return <><div className="search"><Search size={13} /><input aria-label="搜索蓝图节点" placeholder="搜索节点或用途" value={query} onChange={event => { queryMemory.current = event.target.value; setQuery(event.target.value); }} /></div>
    <label className="blueprint-check"><input type="checkbox" checked={autoConnect} onChange={event => setAutoConnect(event.target.checked)} />添加时自动接线</label>
    {blueprintCategories.map(category => { const entries = groups.get(category); return entries && <details key={`${category}:${!!query.trim()}`} open={!!query.trim() || category === '常用演出' || category === '流程控制'}><summary>{category}<span>{entries.length}</span></summary>{entries.map(([type, info]) => <button key={type} className="blueprint-library-node" title={info.hint} disabled={atLimit || type === 'event' && hasEntry} onClick={() => add(type as BlueprintNodeType)}><Plus size={12} /><span>{info.name}</span></button>)}</details>; })}
    {!groups.size && <p className="blueprint-note">没有匹配的节点类型，试试其他名称或用途。</p>}
  </>;
}
