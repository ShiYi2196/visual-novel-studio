import type { Project, Variable } from '../core/model';
import { parameterSets, storyParametersId } from '../core/parameter-sets';

export function GroupedParameterOptions({ project, variables, valuePrefix = '' }: { project: Project; variables: readonly Variable[]; valuePrefix?: string }) {
  const sets = parameterSets(project);
  const groups = new Map(sets.map(set => [set.id, [] as Variable[]]));
  for (const variable of variables) (groups.get(variable.parameterSetId ?? storyParametersId) ?? groups.get(storyParametersId))?.push(variable);
  return <>{sets.map(set => {
    const members = groups.get(set.id)!;
    return members.length > 0 && <optgroup key={set.id} label={set.name}>{members.map(variable => <option key={variable.id} value={valuePrefix + variable.id}>{variable.name}</option>)}</optgroup>;
  })}</>;
}
