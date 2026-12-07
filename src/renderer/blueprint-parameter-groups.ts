import type { Project, Variable } from '../core/model';
import { parameterSetFor, parameterSets } from '../core/parameter-sets';

export function blueprintParameterGroups(project: Project, variables: readonly Variable[], search: string) {
  const groups = new Map(parameterSets(project).map(set => [set.id, { set, variables: [] as Variable[] }]));
  for (const variable of variables) if (!variable.source) groups.get(parameterSetFor(project, variable).id)?.variables.push(variable);
  const query = search.trim().toLocaleLowerCase();
  return [...groups.values()].flatMap(group => {
    const matches = !query || group.set.name.toLocaleLowerCase().includes(query);
    const filtered = matches ? group.variables : group.variables.filter(variable => variable.name.toLocaleLowerCase().includes(query));
    return filtered.length ? [{ ...group, variables: filtered, total: group.variables.length }] : [];
  });
}
