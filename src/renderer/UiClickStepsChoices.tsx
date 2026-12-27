import { useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronDown, Plus, Search } from 'lucide-react';
import { effectiveUiTheme, makeId, type BlueprintGraph, type Project, type UiComponent } from '../core/model';
import { preferenceInfo } from '../core/preferences';
import { blueprintResources } from '../core/project-resources';
import { isUiActionModule, uiActionModuleOptions, type UiActionModuleImplementation } from '../core/ui-action-module';
import { uiActionGroups, uiActionInfo } from '../core/ui-action-authoring';
import { uiAnimationPresets } from '../core/ui-animation-presets';
import { uiClickEventDescription } from '../core/ui-button-events';
import { defaultConfirmationPageId } from '../core/ui-confirmation';
import { uiClickDialogActions, uiClickDialogPageOptions, uiClickDialogPassAction, uiClickStepInfo } from '../core/ui-click-steps';
import type { ComponentValue } from '../core/component-v2-schema';
import { dataDialogTransferProblem } from '../core/ui-interaction-transfer';
import type { UiClickLeafStep } from '../core/ui-interaction-stack-schema';
import { uiInspectorSearchMatches } from '../core/ui-inspector-session';
import type { UiValueItemType, UiValueStack, UiValueType } from '../core/ui-value-stack-schema';
import { uiValueLiteral } from './UiValueSourceEditor';
import { StoryEntryFields } from './StoryPlaybackFields';
import type { StoryEntryTarget } from '../core/new-game-schema';
import { resolveStoryEntry } from '../core/story-entry';
import { uiCallablePageOptions } from '../core/ui-page-callable';
import { ChoiceGroupHeading, ChoiceGroupTools, navigateChoiceMenu, useChoiceGroups } from './ChoiceGroups';

export function stepLiteral(type: UiValueType, value?: ComponentValue, itemType?: UiValueItemType): UiValueStack {
  return { version: 1, type, ...(itemType ? { itemType } : {}), base: uiValueLiteral(type, value, itemType) };
}

type Action = Extract<UiClickLeafStep, { kind: 'builtin' }>['action'];

export function stepForAction(project: Project, action: Action, id = makeId('step')): Extract<UiClickLeafStep, { kind: 'builtin' }> {
  if (action !== 'setPlayerPreference') return { id, kind: 'builtin', action };
  const preference = 'musicVolume';
  const info = preferenceInfo(project, preference);
  return { id, kind: 'builtin', action, preference, value: stepLiteral(info.type, info.initial) };
}

export function clickStepBlueprints(project: Project): BlueprintGraph[] {
  return blueprintResources(project).filter(graph => !graph.native && !graph.uiPageId && !graph.componentDefinition && !graph.script && !isUiActionModule(graph)
    && (graph.kind !== 'ui' || graph.nodes.some(node => node.type === 'event')));
}

export function clickStepDialogPages(project: Project, pageId: string) {
  return uiClickDialogPageOptions(project).filter(page => page.id !== pageId);
}

export function stepForDialog(project: Project, pageId: string, id: string): Extract<UiClickLeafStep, { kind: 'dialog' }> {
  const choices = uiClickDialogActions(project, pageId).filter(action => action.role !== 'cancel');
  const defaultAction = uiClickDialogPassAction(project, pageId);
  const passActionId = choices.some(action => action.id === defaultAction) ? undefined : choices[0]?.id;
  return { id, kind: 'dialog', pageId, ...(passActionId ? { passActionId } : {}) };
}

type Selection = { id: string; name: string; description?: string; create: (id: string) => UiClickLeafStep };
type Group = 'builtin' | 'local' | 'extension';
type Choice = {
  id: string; name: string; description: string; group: Group; category?: string; detail?: string; problem?: string;
  create?: (id: string) => UiClickLeafStep; choices?: readonly Selection[]; newModule?: UiActionModuleImplementation;
  storyPicker?: boolean;
  first?: boolean; run?: () => boolean;
};
const groupNames: Record<Group, string> = { builtin: '内置', local: '本项目', extension: '扩展' };
const stepCategories: Partial<Record<UiClickLeafStep['kind'], string>> = { noop: '流程控制', sequence: '流程控制', condition: '流程控制', stop: '流程控制', dialog: '界面弹窗', finishDialog: '弹窗结果', playStory: '剧情播放', sound: '音乐播放', animation: '显示与设置', setVariable: '参数', blueprint: '自定义逻辑' };

function availableChoices(project: Project, component: UiComponent, pageId: string, quickConfirm: boolean): Choice[] {
  const dialogActions = !dataDialogTransferProblem(project, pageId) ? uiClickDialogActions(project, pageId) : [];
  const variables = project.variables.filter(variable => !variable.source);
  const actions = uiActionGroups(project, component, pageId).flatMap(group => group.actions).filter(action => action !== 'blueprint');
  const graphs = clickStepBlueprints(project);
  const presets = uiAnimationPresets(effectiveUiTheme(project.ui));
  const builtin = (kind: UiClickLeafStep['kind'], value: Partial<Choice>): Choice => ({ id: kind, ...uiClickStepInfo[kind], group: 'builtin', category: stepCategories[kind] ?? '自定义逻辑', ...value });
  return [
    ...(quickConfirm ? [{ id: 'quick-confirm', group: 'builtin' as const, name: '添加执行前确认', description: '在主操作前显示系统确认对话框，不改变独立点击事件与音效的顺序。', first: true, create: (id: string) => stepForDialog(project, defaultConfirmationPageId, id) }] : []),
    builtin('noop', { create: id => ({ id, kind: 'noop' }) }),
    builtin('sequence', { create: id => ({ id, kind: 'sequence', steps: [] }) }),
    builtin('condition', { create: id => ({ id, kind: 'condition', condition: stepLiteral('boolean', true), branches: [{ value: true, steps: [] }, { value: false, steps: [{ id: makeId('step'), kind: 'stop' }] }] }) }),
    ...uiCallablePageOptions(project, pageId).map(page => ({ ...page, id: 'dialog:' + page.id, create: (id: string) => stepForDialog(project, page.id, id) })),
    builtin('playStory', { storyPicker: true, problem: project.nodes.some(node => node.kind === 'passage') ? undefined : '请先在剧本中添加一个段落。' }),
    builtin('setVariable', { choices: variables.map(variable => ({ id: variable.id, name: variable.name, create: id => ({ id, kind: 'setVariable', variableId: variable.id, value: stepLiteral(variable.type, variable.initial) }) })), problem: variables.length ? undefined : '请先在参数集中添加可写参数。' }),
    builtin('animation', { choices: presets.map(preset => ({ id: preset.id, name: preset.name, create: id => ({ id, kind: 'animation', presetId: preset.id }) })) }),
    builtin('sound', { choices: project.assets.filter(asset => asset.kind === 'audio').map(asset => ({ id: asset.id, name: asset.name, create: id => ({ id, kind: 'sound', asset: stepLiteral('asset', asset.id) }) })), problem: project.assets.some(asset => asset.kind === 'audio') ? undefined : '请先导入音频素材。' }),
    ...actions.map(action => ({ id: 'builtin:' + action, name: uiActionInfo[action].name, description: uiActionInfo[action].description, category: uiActionInfo[action].group, group: 'builtin' as const, create: (id: string) => stepForAction(project, action, id) })),
    builtin('blueprint', { choices: graphs.map(graph => ({ id: graph.id, name: graph.name, description: graph.description, create: id => ({ id, kind: 'blueprint', graphId: graph.id }) })), problem: graphs.length ? undefined : '请先新建可独立调用的蓝图。' }),
    ...(dialogActions.length ? [builtin('finishDialog', { choices: dialogActions.map(action => ({ id: action.id, name: action.label, create: id => ({ id, kind: 'finishDialog', actionId: action.id }) })) })] : []),
    builtin('stop', { create: id => ({ id, kind: 'stop' }) }),
    ...uiActionModuleOptions(project).map(module => ({ ...module, id: 'module:' + module.id, create: (id: string) => ({ id, kind: 'module', graphId: module.id }) } satisfies Choice)),
    ...(['blueprint', 'script'] as const).map(kind => ({ id: 'create:' + kind, name: `新建动作模块（${kind === 'script' ? '脚本实现' : '蓝图实现'}）`, description: '创建并添加可复用的模块；在模块中声明输入、放行和输出。', group: 'local', newModule: kind } satisfies Choice)),
  ];
}

export function UiClickStepsMenu({ project, component, pageId, quickConfirm = false, operationProblem, onAdd, onCreate, onAddEvent, label, caption, icon, hideCreation = false }: {
  project: Project; component: UiComponent; pageId: string; quickConfirm?: boolean; operationProblem?: string;
  onAdd: (step: (id: string) => UiClickLeafStep, first?: boolean) => boolean;
  onCreate: (implementation: UiActionModuleImplementation) => boolean;
  onAddEvent?: () => boolean;
  label?: string; caption?: string; icon?: ReactNode; hideCreation?: boolean;
}) {
  const id = useId(), trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null), search = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false), [query, setQuery] = useState(''), [picker, setPicker] = useState(''), [target, setTarget] = useState('');
  const [storyTarget, setStoryTarget] = useState<StoryEntryTarget>();
  const groups = useChoiceGroups(query);
  const [highlight, setHighlight] = useState('');
  const options = useMemo<Choice[]>(() => open ? [
    ...(onAddEvent ? [{ id: 'click-event', name: '添加点击时事件', description: uiClickEventDescription, group: 'builtin' as const, run: onAddEvent }] : []),
    ...(operationProblem ? [] : availableChoices(project, component, pageId, quickConfirm).filter(choice => !hideCreation || !choice.newModule)),
  ] : [], [open, project, component, pageId, quickConfirm, operationProblem, onAddEvent, hideCreation]);
  const picked = options.find(option => option.id === picker), selected = picked?.choices?.find(option => option.id === target);
  const matches = options.filter(option => uiInspectorSearchMatches(query, [groupNames[option.group], option.category ?? '自定义逻辑', option.name, option.description, option.detail ?? '', ...(option.choices ?? []).flatMap(choice => [choice.name, choice.description ?? ''])]));
  const categories = [...new Set(matches.map(option => option.category ?? '自定义逻辑'))];
  const highlighted = matches.find(option => option.id === highlight && groups.expanded(option.category ?? '自定义逻辑'));
  const closeOnSuccess = (success: boolean) => { if (success && menu.current?.matches(':popover-open')) menu.current.hidePopover(); };
  const dismissOnEscape = (event: KeyboardEvent<HTMLElement>) => {
    const popover = menu.current;
    if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || !popover?.matches(':popover-open')) return;
    event.preventDefault();
    event.stopPropagation();
    popover.hidePopover();
    trigger.current?.focus({ preventScroll: true });
  };
  return <>
    <button ref={trigger} className={caption ? 'ui-action-slot-select' : 'small-button ui-click-steps-add'} type="button" aria-label={label ?? '添加操作'} aria-expanded={open} aria-haspopup="dialog" aria-controls={id} popoverTarget={id} disabled={!!operationProblem && !onAddEvent} title={operationProblem ?? caption ?? '添加操作'} onKeyDown={dismissOnEscape} onClick={event => {
      if (open || !menu.current) return;
      const bounds = event.currentTarget.getBoundingClientRect(), width = Math.min(330, window.innerWidth - 16), height = Math.min(420, window.innerHeight - 16);
      Object.assign(menu.current.style, { width: `${width}px`, maxHeight: `${height}px`, left: `${Math.max(8, Math.min(bounds.right - width, window.innerWidth - width - 8))}px`, top: `${Math.max(8, Math.min(bounds.bottom + 4, window.innerHeight - height - 8))}px` });
      setPicker(''); setTarget(''); setStoryTarget(undefined); setQuery(''); setHighlight('');
    }}>{caption ? <>{icon && <span className="ui-action-kind-icon">{icon}</span>}<span>{caption}</span><ChevronDown size={12} aria-hidden="true" /></> : <><Plus size={13} aria-hidden="true" />添加</>}</button>
    <div id={id} ref={menu} className="ui-click-steps-menu" popover="auto" role="dialog" aria-label="可添加的点击步骤" onToggle={event => {
      const visible = event.currentTarget.matches(':popover-open'); setOpen(visible);
      if (visible) search.current?.focus({ preventScroll: true });
    }} onKeyDownCapture={dismissOnEscape} onKeyDown={navigateChoiceMenu}>
      {picked ? <div className="ui-click-steps-menu-pick">
        <button type="button" className="text-button" onClick={() => { setPicker(''); requestAnimationFrame(() => search.current?.focus({ preventScroll: true })); }}>返回步骤列表</button>
        {picked.storyPicker ? <StoryEntryFields project={project} value={storyTarget} onChange={setStoryTarget} inlinePicker /> : <label>{picked.name}<select aria-label="选择步骤目标" autoFocus value={target} onChange={event => setTarget(event.currentTarget.value)}>
          <option value="" disabled>请选择</option>{picked.choices?.map(choice => <option key={choice.id} value={choice.id}>{choice.name}</option>)}
        </select></label>}
        {selected?.description && <small>{selected.description}</small>}
        <button type="button" className="small-button" disabled={picked.storyPicker ? !storyTarget || !resolveStoryEntry(project, storyTarget).node : !selected} onClick={() => {
          if (picked.storyPicker && storyTarget && resolveStoryEntry(project, storyTarget).node) closeOnSuccess(onAdd(id => ({ id, kind: 'playStory', entry: storyTarget, mode: 'jump' })));
          else if (selected) closeOnSuccess(onAdd(selected.create));
        }}>添加选定步骤</button>
      </div> : <>
        <div className="ui-click-steps-menu-search"><Search size={14} aria-hidden="true" /><input ref={search} type="search" aria-label="搜索步骤名称或说明" placeholder="搜索名称或说明…" value={query} onChange={event => { setQuery(event.currentTarget.value); setHighlight(''); }} /><ChoiceGroupTools onChange={expanded => groups.setExpanded(categories, expanded)} /></div>
        <div className="ui-click-steps-menu-results">
        {categories.map(category => {
          const items = matches.filter(option => (option.category ?? '自定义逻辑') === category);
          if (!items.length) return null;
          return <section key={category} aria-label={category} data-ui-click-add-group={category}>
            <ChoiceGroupHeading name={category} count={items.length} expanded={groups.expanded(category)} onChange={expanded => groups.setExpanded([category], expanded)} />
            {groups.expanded(category) && items.map(option => <button key={option.id} type="button" aria-label={option.name} aria-description={option.problem ?? option.description} disabled={!!option.problem} title={option.problem ?? option.description} data-choice-group-item data-ui-click-add-option={option.id} onPointerMove={() => setHighlight(option.id)} onFocus={() => setHighlight(option.id)} onClick={() => {
              if (option.run) closeOnSuccess(option.run());
              else if (option.storyPicker || option.choices?.length) { setPicker(option.id); setTarget(option.choices?.length === 1 ? option.choices[0].id : ''); }
              else if (option.newModule) closeOnSuccess(onCreate(option.newModule));
              else if (option.create) closeOnSuccess(onAdd(option.create, option.first));
            }}><span>{option.name}</span><small>{option.detail ?? groupNames[option.group]}</small></button>)}
          </section>;
        })}
        {!matches.length && <p role="status" className="muted">没有匹配的步骤。</p>}
        </div>
        <div className="ui-click-steps-menu-description" aria-live="polite">{highlighted ? <><strong>{highlighted.name}</strong><span>{highlighted.problem ?? highlighted.description}</span></> : <span>选择功能查看说明；点击分类展开或收起。</span>}</div>
      </>}
    </div>
  </>;
}
