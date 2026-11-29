import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Plus, Search } from 'lucide-react';
import { effectiveUiTheme, makeId, type BlueprintGraph, type Project, type UiComponent } from '../core/model';
import { preferenceInfo } from '../core/preferences';
import { blueprintResources } from '../core/project-resources';
import { isUiActionModule, uiActionModuleOptions, type UiActionModuleImplementation } from '../core/ui-action-module';
import { uiActionGroups, uiActionInfo } from '../core/ui-action-authoring';
import { uiAnimationPresets } from '../core/ui-animation-presets';
import { uiClickDialogActions, uiClickDialogPageOptions, uiClickDialogPassAction, uiClickStepBranches, uiClickStepInfo } from '../core/ui-click-steps';
import type { ComponentValue } from '../core/component-v2-schema';
import { dataDialogTransferProblem } from '../core/ui-interaction-transfer';
import type { UiClickLeafStep, UiClickPlan } from '../core/ui-interaction-stack-schema';
import { uiInspectorSearchMatches } from '../core/ui-inspector-session';
import type { UiValueItemType, UiValueStack, UiValueType } from '../core/ui-value-stack-schema';
import { uiValueLiteral } from './UiValueSourceEditor';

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
  return blueprintResources(project).filter(graph => !graph.uiPageId && !graph.componentDefinition && !graph.script && !isUiActionModule(graph)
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

export function clickStepPlans(project: Project, planId?: string, inBranch = false) {
  const library = project.ui.clickPlans ?? [];
  const byId = new Map(library.map(plan => [plan.id, plan])), visited = new Set<string>(), memo = new Map<string, number>();
  const height = (plan: UiClickPlan): number => {
    if (plan.id === planId || visited.has(plan.id) || visited.size >= 32) return Infinity;
    const known = memo.get(plan.id);
    if (known !== undefined) return known;
    visited.add(plan.id);
    let depth = 0;
    const inspect = (step: UiClickLeafStep, nested: number) => {
      if (step.kind !== 'plan') return;
      const target = byId.get(step.planId);
      depth = Math.max(depth, target?.reusable ? nested + height(target) : Infinity);
    };
    for (const step of plan.steps) {
      inspect(step, 0);
      for (const branch of uiClickStepBranches(step)) {
        depth = Math.max(depth, 1);
        branch.steps.forEach(child => inspect(child, 1));
      }
    }
    visited.delete(plan.id); memo.set(plan.id, depth);
    return depth;
  };
  return library.filter(plan => plan.reusable && height(plan) <= Number(!inBranch));
}

type Selection = { id: string; name: string; description?: string; create: (id: string) => UiClickLeafStep };
type Group = 'builtin' | 'local' | 'extension';
type Choice = {
  id: string; name: string; description: string; group: Group; detail?: string; problem?: string;
  create?: (id: string) => UiClickLeafStep; choices?: readonly Selection[]; newModule?: UiActionModuleImplementation;
};
const groupNames: Record<Group, string> = { builtin: '内置步骤', local: '我的步骤', extension: '扩展里的步骤' };

function planExtensionNames(project: Project, planId: string) {
  return (project.extensions?.installed ?? []).filter(extension => extension.resources.some(resource => resource.kind === 'clickPlan' && resource.projectId === planId)).map(extension => extension.name);
}

function availableChoices(project: Project, component: UiComponent, pageId: string, planId: string | undefined, inBranch: boolean): Choice[] {
  const dialogs = clickStepDialogPages(project, pageId), dialogActions = !dataDialogTransferProblem(project, pageId) ? uiClickDialogActions(project, pageId) : [];
  const variables = project.variables.filter(variable => !variable.source);
  const actions = uiActionGroups(project, component, pageId).flatMap(group => group.actions).filter(action => action !== 'blueprint');
  const graphs = clickStepBlueprints(project);
  const presets = uiAnimationPresets(effectiveUiTheme(project.ui));
  const builtin = (kind: UiClickLeafStep['kind'], value: Partial<Choice>): Choice => ({ id: kind, ...uiClickStepInfo[kind], group: 'builtin', ...value });
  return [
    builtin('condition', { create: id => ({ id, kind: 'condition', condition: stepLiteral('boolean', true) }) }),
    builtin('dialog', { choices: dialogs.map(page => ({ ...page, create: id => stepForDialog(project, page.id, id) })), problem: dialogs.length ? undefined : '此处没有可等待结果的弹窗。' }),
    builtin('setVariable', { choices: variables.map(variable => ({ id: variable.id, name: variable.name, create: id => ({ id, kind: 'setVariable', variableId: variable.id, value: stepLiteral(variable.type, variable.initial) }) })), problem: variables.length ? undefined : '请先在参数集中添加可写参数。' }),
    builtin('animation', { choices: presets.map(preset => ({ id: preset.id, name: preset.name, create: id => ({ id, kind: 'animation', presetId: preset.id }) })) }),
    builtin('sound', { choices: project.assets.filter(asset => asset.kind === 'audio').map(asset => ({ id: asset.id, name: asset.name, create: id => ({ id, kind: 'sound', asset: stepLiteral('asset', asset.id) }) })), problem: project.assets.some(asset => asset.kind === 'audio') ? undefined : '请先导入音频素材。' }),
    builtin('builtin', { choices: actions.map(action => ({ id: action, name: uiActionInfo[action].name, description: uiActionInfo[action].description, create: id => stepForAction(project, action, id) })), problem: actions.length ? undefined : '当前页面没有可用的系统操作。' }),
    builtin('blueprint', { choices: graphs.map(graph => ({ id: graph.id, name: graph.name, description: graph.description, create: id => ({ id, kind: 'blueprint', graphId: graph.id }) })), problem: graphs.length ? undefined : '请先新建可独立调用的蓝图。' }),
    ...(dialogActions.length ? [builtin('finishDialog', { choices: dialogActions.map(action => ({ id: action.id, name: action.label, create: id => ({ id, kind: 'finishDialog', actionId: action.id }) })) })] : []),
    builtin('stop', { create: id => ({ id, kind: 'stop' }) }),
    ...clickStepPlans(project, planId, inBranch).map(preset => {
      const sources = planExtensionNames(project, preset.id);
      return { id: 'plan:' + preset.id, name: preset.name, description: preset.description || '执行已保存的步骤组合。', detail: ['步骤预设', ...sources].join(' · '), group: sources.length ? 'extension' : 'local', create: id => ({ id, kind: 'plan', planId: preset.id }) } satisfies Choice;
    }),
    ...uiActionModuleOptions(project).map(module => ({ ...module, id: 'module:' + module.id, create: (id: string) => ({ id, kind: 'module', graphId: module.id }) } satisfies Choice)),
    ...(['blueprint', 'script'] as const).map(kind => ({ id: 'create:' + kind, name: `新建动作模块（${kind === 'script' ? '脚本实现' : '蓝图实现'}）`, description: '创建并添加可复用的模块；在模块中声明输入、放行和输出。', group: 'local', newModule: kind } satisfies Choice)),
  ];
}

export function UiClickStepsMenu({ project, component, pageId, planId, inBranch = false, onAdd, onCreate }: {
  project: Project; component: UiComponent; pageId: string; planId?: string; inBranch?: boolean;
  onAdd: (step: (id: string) => UiClickLeafStep) => boolean;
  onCreate: (implementation: UiActionModuleImplementation) => boolean;
}) {
  const id = useId(), trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null), search = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false), [query, setQuery] = useState(''), [picker, setPicker] = useState(''), [target, setTarget] = useState('');
  const options = useMemo(() => open ? availableChoices(project, component, pageId, planId, inBranch) : [], [open, project, component, pageId, planId, inBranch]);
  const picked = options.find(option => option.id === picker), selected = picked?.choices?.find(option => option.id === target);
  const matches = options.filter(option => uiInspectorSearchMatches(query, [groupNames[option.group], option.name, option.description, option.detail ?? '', ...(option.choices ?? []).flatMap(choice => [choice.name, choice.description ?? ''])]));
  const closeOnSuccess = (success: boolean) => { if (success) menu.current?.hidePopover(); };
  const dismissOnEscape = (event: KeyboardEvent<HTMLElement>) => {
    const popover = menu.current;
    if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || !popover?.matches(':popover-open')) return;
    event.preventDefault();
    event.stopPropagation();
    popover.hidePopover();
    trigger.current?.focus({ preventScroll: true });
  };
  return <>
    <button ref={trigger} className="small-button" type="button" aria-expanded={open} aria-haspopup="dialog" aria-controls={id} popoverTarget={id} onKeyDown={dismissOnEscape} onClick={event => {
      if (open || !menu.current) return;
      const bounds = event.currentTarget.getBoundingClientRect(), width = Math.min(330, window.innerWidth - 16), height = Math.min(420, window.innerHeight - 16);
      Object.assign(menu.current.style, { width: `${width}px`, maxHeight: `${height}px`, left: `${Math.max(8, Math.min(bounds.right - width, window.innerWidth - width - 8))}px`, top: `${Math.max(8, Math.min(bounds.bottom + 4, window.innerHeight - height - 8))}px` });
      setPicker(''); setTarget(''); setQuery('');
    }}><Plus size={13} aria-hidden="true" />添加步骤</button>
    <div id={id} ref={menu} className="ui-click-steps-menu" popover="auto" role="dialog" aria-label="可添加的点击步骤" onToggle={event => {
      const visible = event.currentTarget.matches(':popover-open'); setOpen(visible);
      if (visible) search.current?.focus({ preventScroll: true });
    }} onKeyDownCapture={dismissOnEscape} onKeyDown={event => {
      if (event.nativeEvent.isComposing || event.keyCode === 229 || event.target instanceof HTMLSelectElement || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
      const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('input:not(:disabled), select:not(:disabled), button:not(:disabled)'));
      const index = controls.indexOf(document.activeElement as HTMLElement);
      if (index < 0 || !controls.length) return;
      event.preventDefault(); event.stopPropagation(); controls[(index + (event.key === 'ArrowDown' ? 1 : controls.length - 1)) % controls.length]?.focus();
    }}>
      {picked ? <div className="ui-click-steps-menu-pick">
        <button type="button" className="text-button" onClick={() => { setPicker(''); requestAnimationFrame(() => search.current?.focus({ preventScroll: true })); }}>返回步骤列表</button>
        <label>{picked.name}<select aria-label="选择步骤目标" autoFocus value={target} onChange={event => setTarget(event.currentTarget.value)}>
          <option value="" disabled>请选择</option>{picked.choices?.map(choice => <option key={choice.id} value={choice.id}>{choice.name}</option>)}
        </select></label>
        {selected?.description && <small>{selected.description}</small>}
        <button type="button" className="small-button" disabled={!selected} onClick={() => { if (selected) closeOnSuccess(onAdd(selected.create)); }}>添加选定步骤</button>
      </div> : <>
        <label className="ui-click-steps-menu-search"><Search size={14} aria-hidden="true" /><input ref={search} type="search" aria-label="搜索步骤名称或说明" placeholder="搜索名称或说明…" value={query} onChange={event => setQuery(event.currentTarget.value)} /></label>
        {(Object.keys(groupNames) as Group[]).map(group => {
          const items = matches.filter(option => option.group === group);
          if (query.trim() && !items.length) return null;
          return <section key={group} aria-label={groupNames[group]} data-ui-click-add-group={group}>
            <h4>{groupNames[group]}</h4>
            {!items.length && <p className="muted">暂无可用步骤。</p>}
            {items.map(option => <button key={option.id} type="button" aria-label={option.name} disabled={!!option.problem} title={option.problem ?? option.description} data-ui-click-add-option={option.id} onClick={() => {
              if (option.choices?.length) { setPicker(option.id); setTarget(option.choices.length === 1 ? option.choices[0].id : ''); }
              else if (option.newModule) closeOnSuccess(onCreate(option.newModule));
              else if (option.create) closeOnSuccess(onAdd(option.create));
            }}><span>{option.name}</span>{option.detail && <small>{option.detail}</small>}<small>{option.problem ?? option.description}</small></button>)}
          </section>;
        })}
        {!matches.length && <p role="status" className="muted">没有匹配的步骤。</p>}
      </>}
    </div>
  </>;
}
