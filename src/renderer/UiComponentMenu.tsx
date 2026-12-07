import { useId, useMemo, useRef, useState, type RefObject } from 'react';
import { ArrowLeft, Boxes, Code2, Plus, Search, type LucideIcon } from 'lucide-react';
import type { BlueprintGraph, Project } from '../core/model';
import { filterUiComponentMenuOptions, uiComponentDefinitionOptions, type UiComponentMenuOption } from './ui-component-menu-options';
import './ui-object-components.css';
import './ui-component-menu.css';
import { OfficialBaseLink } from './OfficialBaseContext';
import { ChoiceGroupHeading, ChoiceGroupTools, navigateChoiceMenu, useChoiceGroups } from './ChoiceGroups';

type MenuResult = void | string | false;
type Implementation = 'blueprint' | 'script';
interface MenuPicker {
  label: string;
  selectLabel: string;
  submitLabel: string;
  placeholder: string;
  initial?: string;
  choices: { id: string; name: string }[];
}
export interface UiBuiltinMenuItem extends Omit<UiComponentMenuOption, 'group'> {
  ariaLabel?: string;
  icon?: LucideIcon;
  picker?: MenuPicker;
  select: (value: string) => MenuResult;
}

interface MenuProps {
  project: Project;
  builtins?: readonly UiBuiltinMenuItem[];
  options?: readonly BlueprintGraph[];
  onAdd?: (id: string) => MenuResult;
  onCreate?: (implementation: Implementation) => MenuResult;
  disabled?: boolean;
  context?: 'object' | 'control' | 'member';
  triggerRef?: RefObject<HTMLButtonElement | null>;
  onOpenChange?: (open: boolean) => void;
}

const contextNames = {
  object: ['为当前对象添加组件', '可添加的对象组件', '搜索对象组件'],
  control: ['为当前控件添加组件', '可添加的组件', '搜索可添加组件'],
  member: ['为当前组件添加组件', '可添加的组件', '搜索可添加组件'],
} as const;
const noDefinitions: readonly BlueprintGraph[] = [];
const noBuiltins: readonly UiBuiltinMenuItem[] = [];

export function UiComponentMenu({ project, builtins = noBuiltins, options = noDefinitions, onAdd, onCreate, disabled = false, context = 'member', triggerRef, onOpenChange }: MenuProps) {
  const id = useId(), menu = useRef<HTMLDivElement>(null), search = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false), [query, setQuery] = useState(''), [notice, setNotice] = useState('');
  const [pickerId, setPickerId] = useState(''), [choice, setChoice] = useState('');
  const categories = useChoiceGroups(query);
  const definitions = useMemo(() => uiComponentDefinitionOptions(project.extensions, options), [project.extensions, options]);
  const items: (UiBuiltinMenuItem & Pick<UiComponentMenuOption, 'group'>)[] = [
    ...builtins.map(item => ({ ...item, group: 'builtin' as const })),
    ...definitions.map(item => ({ ...item, id: 'definition:' + item.id, icon: item.implementation === 'script' ? Code2 : Boxes,
      ariaLabel: `添加自定义组件：${item.name}`, problem: onAdd ? undefined : '当前对象不能挂载组件。', select: () => onAdd?.(item.id) })),
    ...(onCreate ? (['blueprint', 'script'] as const).map(kind => ({ id: 'create:' + kind, group: 'local' as const,
      name: `新建并挂载组件（${kind === 'script' ? '脚本实现' : '蓝图实现'}）`, description: '在作品中创建可复用的组件定义，并挂到当前对象。',
      icon: kind === 'script' ? Code2 : Boxes, select: () => onCreate(kind) })) : []),
  ];
  if (!items.length) return null;
  const [triggerLabel, menuLabel, searchLabel] = contextNames[context];
  const groups = filterUiComponentMenuOptions(items, query);
  const selected = pickerId ? items.find(item => item.id === pickerId && item.picker) : undefined;
  const run = (item: UiBuiltinMenuItem, value = '') => {
    if (disabled || item.problem) return;
    try {
      const result = item.select(value);
      if (result === false || result) { setNotice(result || '未能添加，当前对象可能已变化。'); return; }
      menu.current?.hidePopover();
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };
  return <>
    <button ref={triggerRef} type="button" className={'small-button ' + (context === 'object' ? 'ui-object-add ui-object-add-full' : 'ui-shelf-add')} aria-label={triggerLabel} aria-expanded={open} aria-controls={id} disabled={disabled} popoverTarget={id} onClick={event => {
      if (open || !menu.current) return;
      const rect = event.currentTarget.getBoundingClientRect(), width = Math.min(352, window.innerWidth - 16), height = Math.min(440, window.innerHeight - 16);
      Object.assign(menu.current.style, { width: `${width}px`, left: `${Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))}px`, top: `${Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - height - 8))}px` });
      setQuery(''); setPickerId(''); setChoice(''); setNotice('');
    }}><Plus size={14} aria-hidden="true" />添加组件</button>
    <div ref={menu} id={id} popover="auto" className="ui-object-component-menu ui-categorized-add-menu ui-component-add-menu" role="group" aria-label={menuLabel} onToggle={event => {
      const next = event.currentTarget.matches(':popover-open'); setOpen(next); onOpenChange?.(next);
      if (next) search.current?.focus({ preventScroll: true });
    }} onKeyDown={navigateChoiceMenu}>
      {selected?.picker ? <>
        <button type="button" onClick={() => { setPickerId(''); setNotice(''); requestAnimationFrame(() => search.current?.focus()); }}><ArrowLeft size={14} aria-hidden="true" />返回组件列表</button>
        <div className="ui-object-input-source" role="group" aria-label={selected.picker.label}>
          <label>{selected.picker.label}<select aria-label={selected.picker.selectLabel} autoFocus value={choice} onChange={event => setChoice(event.currentTarget.value)}>
            <option value="">{selected.picker.placeholder}</option>{selected.picker.choices.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
          </select></label>
          <button type="button" className="small-button" disabled={disabled || !!selected.problem || !selected.picker.choices.some(item => item.id === choice)} onClick={() => run(selected, choice)}>{selected.picker.submitLabel}</button>
        </div>
      </> : <>
        <div className="ui-object-component-search"><Search size={14} aria-hidden="true" /><input ref={search} type="search" aria-label={searchLabel} placeholder="搜索名称或说明…" value={query} onChange={event => { setQuery(event.currentTarget.value); setNotice(''); }} /><ChoiceGroupTools onChange={expanded => categories.setExpanded(groups.map(group => group.id), expanded)} /></div>
        {groups.map(group => <section key={group.id} className="ui-add-category" aria-label={group.name} data-ui-add-group={group.id}>
          <ChoiceGroupHeading name={group.name} count={group.options.length} expanded={categories.expanded(group.id)} onChange={expanded => categories.setExpanded([group.id], expanded)} />
          {categories.expanded(group.id) && !group.options.length && <p className="ui-menu-empty">{group.id === 'extension' ? '没有可挂载的扩展组件' : group.id === 'local' ? '没有可挂载的作品组件' : '此处没有可添加的内置组件'}</p>}
          {categories.expanded(group.id) && group.options.map(item => { const Icon = item.icon ?? Plus; return <button key={item.id} type="button" aria-label={item.ariaLabel ?? item.name} disabled={disabled || !!item.problem} title={item.problem ?? item.description} data-choice-group-item data-ui-add-option={item.id} data-ui-system-presenter={item.id === 'systemPresenter' ? 'true' : undefined} onClick={() => {
            if (!item.picker) { run(item); return; }
            setNotice(''); setChoice(item.picker.initial ?? ''); setPickerId(item.id);
          }}><Icon size={14} aria-hidden="true" /><span>{item.name}{item.detail && <small className="ui-menu-origin">{item.detail}</small>}<small>{item.description}</small>{item.problem && <small className="ui-menu-problem">{item.problem}</small>}</span></button>; })}
        </section>)}
        {!groups.length && <p className="ui-menu-empty" role="status">没有匹配的组件。</p>}
        <OfficialBaseLink label="查看与复制内置组件…" onOpen={() => menu.current?.hidePopover()} />
      </>}
      {notice && <p className="ui-inspector-notice" role="alert">{notice}</p>}
    </div>
  </>;
}
