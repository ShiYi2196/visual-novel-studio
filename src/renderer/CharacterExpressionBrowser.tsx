import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Plus, Search, X } from 'lucide-react';
import type { Character, Project } from '../core/model';
import { completionScore } from '../core/text-completion';
import { IconButton } from './components';

type Expression = Character['expressions'][number];
type SourceFilter = 'all' | 'local' | 'inherited' | 'override';

export function CharacterExpressionBrowser({ expressions, localIds, inheritedIds, assets, renderExpression, add }: {
  expressions: Expression[];
  localIds: ReadonlySet<string>;
  inheritedIds: ReadonlySet<string>;
  assets: Project['assets'];
  renderExpression: (expression: Expression) => ReactNode;
  add?: () => string | undefined;
}) {
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState('');
  const grid = useRef<HTMLDivElement>(null);
  const added = useRef<string | undefined>(undefined);
  const [selectedSource, setSource] = useState<SourceFilter>('all');
  const source = inheritedIds.size ? selectedSource : 'all';
  const assetIndex = useMemo(() => new Map(assets.map(asset => [asset.id, asset])), [assets]);
  const filter = query.trim();
  const visible = expressions.filter(expression => {
    // 在筛选结果里改名或修改继承项时，保留正在操作的卡片直到焦点移出。
    if (expression.id === editing) return true;
    const local = localIds.has(expression.id);
    const inherited = inheritedIds.has(expression.id);
    if (source === 'local' && (!local || inherited)) return false;
    if (source === 'inherited' && local) return false;
    if (source === 'override' && (!local || !inherited)) return false;
    const asset = assetIndex.get(expression.assetId);
    return !filter || [expression.name, asset?.name, asset?.path].some(value => value && completionScore(value, filter) > 0);
  });
  const reset = () => { setQuery(''); setSource('all'); };
  useLayoutEffect(() => {
    if (!added.current) return;
    const input = grid.current?.querySelector<HTMLInputElement>('[data-expression-id="' + CSS.escape(added.current) + '"] input');
    added.current = undefined;
    input?.focus();
    input?.select();
  }, [expressions]);
  return <div className="character-expression-browser">
    <div className="character-expression-tools">
      <label className="character-expression-search"><Search size={15} aria-hidden="true" />
        <input aria-label="搜索表情或立绘" placeholder="搜索表情或立绘…" value={query}
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => { if (event.key === 'Escape' && query && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); setQuery(''); } }} />
      </label>
      {query && <IconButton title="清除表情搜索" onClick={() => setQuery('')}><X size={14} /></IconButton>}
      {inheritedIds.size > 0 && <select aria-label="表情来源" value={source} onChange={event => setSource(event.target.value as SourceFilter)}>
        <option value="all">全部来源</option>
        <option value="local">本地新增</option>
        <option value="inherited">继承</option>
        <option value="override">本地覆盖</option>
      </select>}
      {(filter || source !== 'all') && <small role="status">{visible.length} / {expressions.length} 个表情</small>}
      <button type="button" className="small-button" disabled={!add} title={add ? undefined : '请先导入立绘素材'} onClick={() => {
        added.current = add?.();
        if (added.current) reset();
      }}><Plus size={15} />添加表情</button>
    </div>
    {!visible.length && (filter || source !== 'all') && <div className="character-expression-empty" role="status">
      <span>没有匹配的表情</span><button type="button" className="small-button" onClick={reset}>清除筛选</button>
    </div>}
    <div className="character-expression-grid" ref={grid}
      onFocus={event => setEditing(event.target.closest<HTMLElement>('[data-expression-id]')?.dataset.expressionId ?? '')}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setEditing(''); }}>
      {visible.map(renderExpression)}
    </div>
  </div>;
}
