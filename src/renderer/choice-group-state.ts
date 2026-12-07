export interface ChoiceGroupState {
  browsing: Readonly<Record<string, boolean>>;
  search?: { query: string; expanded: Readonly<Record<string, boolean>> };
}

export function choiceGroupExpanded(state: ChoiceGroupState, group: string, query: string) {
  const term = query.trim();
  const values = term ? state.search?.query === term ? state.search.expanded : undefined : state.browsing;
  return values && Object.hasOwn(values, group) ? values[group] : true;
}

export function changeChoiceGroups(state: ChoiceGroupState, groups: readonly string[], expanded: boolean, query: string): ChoiceGroupState {
  const term = query.trim();
  const previous = term ? state.search?.query === term ? state.search.expanded : {} : state.browsing;
  const changed = { ...previous, ...Object.fromEntries(groups.map(group => [group, expanded])) };
  return term ? { ...state, search: { query: term, expanded: changed } } : { ...state, browsing: changed };
}
