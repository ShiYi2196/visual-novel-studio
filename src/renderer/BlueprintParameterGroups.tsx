import { useEffect, useState, type ReactNode } from 'react';
import { ChevronRight, Folder } from 'lucide-react';
import type { Project, Variable } from '../core/model';
import { useUiLibrarySections } from './UiLibraryHeading';
import { blueprintParameterGroups } from './blueprint-parameter-groups';
import './blueprint-parameter-groups.css';

export function BlueprintParameterGroups({ project, variables, search, renderVariable }: {
  project: Project; variables: readonly Variable[]; search: string; renderVariable(variable: Variable): ReactNode;
}) {
  const section = useUiLibrarySections('vns-blueprint-parameter-groups:' + project.id);
  const [searchFolds, setSearchFolds] = useState<ReadonlySet<string>>(() => new Set());
  const query = search.trim().toLocaleLowerCase();
  useEffect(() => setSearchFolds(new Set()), [query]);
  return blueprintParameterGroups(project, variables, search).map(({ set, variables, total }) => {
    const stored = section(set.id);
    const collapsed = query ? searchFolds.has(set.id) : stored.collapsed;
    const toggle = () => {
      if (!query) { stored.toggle(); return; }
      setSearchFolds(previous => {
        const folded = new Set(previous);
        if (!folded.delete(set.id)) folded.add(set.id);
        return folded;
      });
    };
    return <div key={set.id} className="blueprint-parameter-group" role="group" aria-label={'参数集 ' + set.name} data-parameter-set-id={set.id}>
      <button type="button" className="blueprint-parameter-group-toggle" aria-label={'参数集 ' + set.name} aria-expanded={!collapsed} title={set.name} onClick={toggle}>
        <ChevronRight size={12} aria-hidden="true" /><Folder size={13} aria-hidden="true" /><span>{set.name}</span><small>{variables.length === total ? total : `${variables.length}/${total}`}</small>
      </button>
      {!collapsed && <div className="blueprint-parameter-group-items">{variables.map(renderVariable)}</div>}
    </div>;
  });
}
