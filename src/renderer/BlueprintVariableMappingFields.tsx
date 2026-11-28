import { useId, useState } from 'react';
import { blueprintStateScopes } from '../core/blueprint-state';
import type { BlueprintVariableMappingGroup } from '../core/blueprint-clipboard-mapping';

function VariableMappingRow({ group, value, onChange }: { group: BlueprintVariableMappingGroup; value: string; onChange(value: string): void }) {
  const [active, setActive] = useState(false), detailsId = useId();
  const target = value && !group.problem ? group.options.find(option => option.value === value) : undefined;
  const options = group.problem ? [] : active || group.options.length <= 64 ? group.options : target ? [target] : [];
  const unavailable = group.problem ?? (!group.options.length ? '目标工程中没有作用域和类型均匹配的变量。' : undefined);
  return <div className="blueprint-mapping-row" data-mapped={target ? true : undefined}>
    <div className="blueprint-mapping-heading"><strong>{group.name}</strong><span>读取 {group.readCount} · 写入 {group.writeCount}</span></div>
    <div id={detailsId} className="blueprint-mapping-meta">
      <span>{group.scope ? blueprintStateScopes[group.scope].name : '作用域未知'} · {group.typeLabel}</span>
      {group.pageId && <span>来源页面：<code>{group.pageId}</code></span>}<span>标识：<code>{group.id}</code></span>
    </div>
    <select aria-label={`将${group.name}映射到`} aria-describedby={detailsId} aria-invalid={value && !target ? true : undefined}
      disabled={!value && !!unavailable} value={value} onChange={event => onChange(event.target.value)}
      onFocus={() => setActive(true)} onPointerDown={() => setActive(true)} onBlur={() => setActive(false)}>
      <option value="">保留原引用 · {group.currentLabel}</option>
      {!!value && !target && <option value={value} disabled>已选目标失效，请重新选择</option>}
      {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
    {target && <small className="blueprint-mapping-result">{group.writeCount ? `${group.writeCount} 个节点将写入` : `${group.readCount} 个节点将读取`}「{target.label}」。</small>}
    {unavailable && <small className="blueprint-mapping-note">{unavailable}</small>}
  </div>;
}

export function BlueprintVariableMappingFields({ groups, choices, onChoose }: {
  groups: BlueprintVariableMappingGroup[]; choices: ReadonlyMap<string, string>; onChoose(key: string, value: string): void;
}) {
  if (!groups.length) return null;
  return <section className="blueprint-mapping" aria-label="变量映射">
    <h3>变量映射 <span>{groups.length} 项</span></h3>
    <div className="blueprint-mapping-list">{groups.map(group => <VariableMappingRow key={group.key} group={group}
      value={choices.get(group.key) ?? ''} onChange={value => onChoose(group.key, value)} />)}</div>
  </section>;
}
