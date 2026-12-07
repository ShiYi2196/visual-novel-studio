import { useEffect, useState, type KeyboardEvent } from 'react';
import { ChevronRight, ChevronsDownUp, ChevronsUpDown } from 'lucide-react';
import { changeChoiceGroups, choiceGroupExpanded, type ChoiceGroupState } from './choice-group-state';
import './choice-groups.css';

export function useChoiceGroups(query: string) {
  const [state, setState] = useState<ChoiceGroupState>({ browsing: {} });
  useEffect(() => { setState(previous => previous.search && previous.search.query !== query.trim() ? { browsing: previous.browsing } : previous); }, [query]);
  return {
    expanded: (group: string) => choiceGroupExpanded(state, group, query),
    setExpanded: (groups: readonly string[], expanded: boolean) => setState(previous => changeChoiceGroups(previous, groups, expanded, query)),
  };
}

export function ChoiceGroupHeading({ name, count, expanded, onChange }: { name: string; count: number; expanded: boolean; onChange(value: boolean): void }) {
  return <button type="button" className="choice-group-heading" data-choice-group-heading aria-label={name} aria-expanded={expanded} onClick={() => onChange(!expanded)} onKeyDown={event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.ctrlKey || event.altKey || event.metaKey) return;
    event.preventDefault(); event.stopPropagation();
    if (event.key === 'ArrowRight' && expanded) event.currentTarget.parentElement?.querySelector<HTMLButtonElement>('[data-choice-group-item]:not(:disabled)')?.focus();
    else onChange(event.key === 'ArrowRight');
  }}><ChevronRight size={13} aria-hidden="true" /><span>{name}</span><small>{count}</small></button>;
}

export function ChoiceGroupTools({ onChange }: { onChange(expanded: boolean): void }) {
  return <span className="choice-group-tools"><button type="button" aria-label="展开所有分类" title="展开所有分类" onClick={() => onChange(true)}><ChevronsUpDown size={14} aria-hidden="true" /></button><button type="button" aria-label="折叠所有分类" title="折叠所有分类" onClick={() => onChange(false)}><ChevronsDownUp size={14} aria-hidden="true" /></button></span>;
}

export function navigateChoiceMenu(event: KeyboardEvent<HTMLElement>) {
  if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.ctrlKey || event.altKey || event.metaKey || event.target instanceof HTMLSelectElement) return;
  const target = event.target instanceof HTMLElement ? event.target : undefined;
  const searching = target instanceof HTMLInputElement && target.type === 'search' && !!target.value.trim();
  if (event.key === 'Enter' && searching && !event.repeat) {
    const option = event.currentTarget.querySelector<HTMLButtonElement>('[data-choice-group-item]:not(:disabled)');
    if (option) { event.preventDefault(); event.stopPropagation(); option.click(); }
    return;
  }
  if (event.key === 'ArrowLeft' && target?.matches('[data-choice-group-item]')) {
    const heading = target.parentElement?.querySelector<HTMLButtonElement>('[data-choice-group-heading]');
    if (heading) { event.preventDefault(); event.stopPropagation(); heading.focus(); }
    return;
  }
  if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
  const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('input:not(:disabled), select:not(:disabled), button:not(:disabled)')).filter(element => !element.closest('.choice-group-tools') && element.checkVisibility({ visibilityProperty: true }));
  const index = controls.indexOf(document.activeElement as HTMLElement);
  if (index < 0 || !controls.length) return;
  event.preventDefault(); event.stopPropagation();
  if (searching && event.key === 'ArrowDown') {
    const option = controls.find(element => element.matches('[data-choice-group-item]'));
    if (option) { option.focus(); return; }
  }
  controls[(index + (event.key === 'ArrowDown' ? 1 : controls.length - 1)) % controls.length]?.focus();
}
