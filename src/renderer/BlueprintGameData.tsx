import { useEffect, useState } from 'react';
import { ChevronRight, Database, Plus } from 'lucide-react';
import { gameData, gameDataGroups } from '../core/game-data';
import type { BlueprintNodeType } from '../core/blueprint';
import type { BlueprintValue } from '../core/model';
import { UiLibraryHeading, useUiLibrarySections, type UiLibraryCollapse } from './UiLibraryHeading';
import { BlueprintMemberType } from './BlueprintMembers';

export function BlueprintGameData({ projectId, search = '', disabled, add, collapse }: {
  projectId: string; search?: string; disabled?: boolean; collapse?: UiLibraryCollapse;
  add: (type: BlueprintNodeType, properties?: Record<string, BlueprintValue>) => void;
}) {
  const section = useUiLibrarySections('vns-blueprint-game-data:' + projectId);
  const [searchFolds, setSearchFolds] = useState<ReadonlySet<string>>(() => new Set());
  const query = search.trim().toLocaleLowerCase();
  useEffect(() => setSearchFolds(new Set()), [query]);
  const groups = gameDataGroups(gameData.filter(entry => !entry.list)).map(group => ({ ...group, entries: group.entries.filter(entry => !query || (group.name + entry.name + entry.description).toLocaleLowerCase().includes(query)) })).filter(group => group.entries.length);
  return <section className="blueprint-game-data ui-event-member-directory" aria-label="游戏数据" data-collapsed={collapse?.collapsed || undefined}>
    <UiLibraryHeading title="游戏数据" icon={<Database size={14} />} count={gameData.filter(entry => !entry.list).length} collapse={collapse} />
    {!collapse?.collapsed && groups.map(group => {
      const folded = section(group.name);
      const collapsed = query ? searchFolds.has(group.name) : folded.collapsed;
      const toggle = () => {
        if (!query) { folded.toggle(); return; }
        setSearchFolds(previous => {
          const next = new Set(previous);
          if (!next.delete(group.name)) next.add(group.name);
          return next;
        });
      };
      return <div key={group.name} className="blueprint-parameter-group" role="group" aria-label={'游戏数据 ' + group.name}>
        <button type="button" className="blueprint-parameter-group-toggle" aria-expanded={!collapsed} onClick={toggle}><ChevronRight size={12} aria-hidden="true" /><span>{group.name}</span><small>{group.entries.length}</small></button>
        {!collapsed && <div className="blueprint-parameter-group-items">{group.entries.map(entry => <button type="button" key={entry.key} className="blueprint-game-data-entry" title={entry.description + ' · 只读'} aria-label={'读取游戏数据 ' + entry.name} disabled={disabled} onClick={() => add('getGameData', { field: entry.key })}><BlueprintMemberType type={entry.type} /><span>{entry.name}</span><Plus size={12} /></button>)}</div>}
      </div>;
    })}
  </section>;
}
