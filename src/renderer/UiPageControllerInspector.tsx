import { useMemo, useState, type ReactNode } from 'react';
import { UiReferenceSelect } from './UiReferenceSelect';
import { ArrowUpRight, ClipboardPaste, Copy, MoreHorizontal, Plus, Settings2, Trash2 } from 'lucide-react';
import { effectiveUiComponents, inheritanceReaches, type Project, type UiComponent } from '../core/model';
import { uiControllerRouteLimit, uiControllerSchema, uiControllerSlotSource, type UiController, type UiControllerRoute, type UiControllerSlotSource } from '../core/ui-controller-schema';
import { resolveUiControllerPage, uiControllerChoices, uiControllerRouteKey, uiControllerTargetMatches } from '../core/ui-controller-routes';
import { indexUiAuthorRoutes } from '../core/ui-author-routes';
import { projectGraphs } from '../core/project-resources';
import { uiBehaviorInstanceDisplay } from '../core/ui-object-inventory';
import { mergeUiControllerLogic, uiControllerSingletonSlot } from '../core/ui-controller-sharing';
import { editTarget, templatePage } from '../core/ui-component-templates';
import { pageAndBindingFormat, requireProjectFormat, uiConfirmationProjectFormat } from '../core/project-format';
import { uiPage } from '../core/ui-pages';
import { uiComponentTargetLabels } from '../core/ui-component-targets';
import { uiStageDisplayName } from '../core/ui-names';
import { uiRepeatRow } from '../core/ui-repeat';
import type { UiProperty } from '../core/ui-properties';
import { componentName } from './UiNames';
import { UiControllerSourceSelect, uiControllerSourceLabel as routeLabel } from './UiControllerSourceSelect';
import { Field } from './components';
import { UiPropertyGroup } from './UiPropertyGroup';
import { UiActiveCheckbox, uiInspectorInactiveSource } from './UiActiveCheckbox';
import { useShowComponentSwitches } from './UiComponentSwitches';
import { UiPageControllerShareActions } from './UiPageControllerShareActions';
import type { Commit } from './editor';
import { localComponentRoutesProblem, moveRoutesToComponents } from '../core/ui-local-component-routes';
import './ui-page-controller.css';

export type UiPageControllerLink = { owner: UiComponent; route: UiControllerRoute; label: string; behavior?: boolean; instanceId?: string; instanceName?: string; inactive?: string };
export type UiInspectorSelectSource = (id: string, groupId?: string, route?: UiControllerRoute) => void;

export function uiPageControllerTextLink(links: readonly UiPageControllerLink[]) {
  return links.find(({ route }) => route.kind === 'text' || (route.kind === 'display' || route.kind === 'pageInput') && route.property === 'text');
}

export function uiPageControllerTitle(project: Project, pageId: string) {
  return `${uiPage(project, pageId)?.name ?? '页面'}控制器`;
}

export function uiPageControllerInstallProblem(component: UiComponent, peers: readonly UiComponent[]) {
  if (!component.objectRoot || component.objectId) return '控制器需要挂载在对象根，可与图像等组件共用同一个对象。';
  if (uiRepeatRow(peers, component)) return '控制器不能装在按数据重复的记录行中。';
}

function controllerLinkReader(project: Project, peers: UiComponent[], resolved?: ReturnType<typeof resolveUiControllerPage>) {
  const authored = indexUiAuthorRoutes(project, peers, undefined, resolved), targets = new Map<string, UiPageControllerLink[]>();
  let graphs: Map<string, ReturnType<typeof projectGraphs>[number]> | undefined;
  return (id: string) => {
    const cached = targets.get(id);
    if (cached) return cached;
    const links = (authored.get(id) ?? []).map(({ owner, route, target, behavior }): UiPageControllerLink => {
      const instance = behavior && owner.scriptBehaviors?.find(item => item.id === behavior.behaviorId);
      if (instance) graphs ??= new Map(projectGraphs(project).map(graph => [graph.id, graph]));
      const ownerReason = uiInspectorInactiveSource(project, owner, peers), targetReason = target !== owner && uiInspectorInactiveSource(project, target, peers);
      const inactive = (behavior ? instance?.enabled === false ? '实例已停用' : undefined : owner.controller?.enabled === false ? '控制器已停用' : undefined)
        ?? ownerReason ?? (targetReason ? `目标：${targetReason}` : undefined);
      return { owner, route, label: routeLabel(project, route), inactive, ...(behavior ? { behavior: true, instanceId: behavior.behaviorId, instanceName: instance && uiBehaviorInstanceDisplay(instance, graphs?.get(instance.graphId)).name } : {}) };
    });
    targets.set(id, links); return links;
  };
}

const controllerLinkReaders = new WeakMap<Project, WeakMap<UiComponent[], ReturnType<typeof controllerLinkReader>>>();

export function uiPageControllerLinks(project: Project, components: UiComponent[], targetId: string, resolved?: ReturnType<typeof resolveUiControllerPage>): UiPageControllerLink[] {
  let pages = controllerLinkReaders.get(project);
  if (!pages) controllerLinkReaders.set(project, pages = new WeakMap());
  let read = pages.get(components);
  if (!read) pages.set(components, read = controllerLinkReader(project, components, resolved));
  return read(targetId);
}

export function uiPageControllerProperties(component: UiComponent, links: readonly UiPageControllerLink[]): UiProperty[] {
  return links.flatMap(({ route }): UiProperty[] => {
    if (route.kind === 'text') return ['text'];
    if (route.kind === 'display' || route.kind === 'pageInput') return [route.property === 'asset' ? component.kind === 'video' ? 'video' : 'image' : route.property];
    if (route.kind === 'input' || route.kind === 'preference' || route.kind === 'pageOutput') return ['numberValue', 'stringValue', 'booleanValue', 'normalizedValue', 'optionIndex'];
    return [];
  });
}

export function UiPageControllerLinkNotice({ links, title, onSelect, omitActions = false }: { links: readonly UiPageControllerLink[]; title: string; onSelect?: UiInspectorSelectSource; omitActions?: boolean }) {
  const visible = omitActions ? links.filter(link => link.route.kind !== 'action') : links;
  if (!visible.length) return null;
  return <div className="ui-page-controller-links" aria-label="控制器来源" role="note">{visible.map((link, index) => <div key={`${link.owner.id}/${uiControllerRouteKey(link.route)}/${index}`}>
    <span>{link.inactive ? `「${link.label}」已接线，暂停：${link.inactive}` : `「${link.label}」由${link.instanceName ?? (link.behavior ? '自定义组件' : title)}驱动`}</span>{onSelect ? <button type="button" className="text-button" onClick={() => onSelect(link.owner.id, link.instanceId ? `script-behavior-${link.instanceId}` : 'page-controller', link.route)}><ArrowUpRight size={12} aria-hidden="true" />定位{componentName(link.owner)}</button> : <small>所在对象：{componentName(link.owner)}</small>}
  </div>)}</div>;
}

export function updateUiPageController(project: Project, pageId: string, componentId: string, update: (target: UiComponent, components: UiComponent[]) => void) {
  const page = templatePage(project, pageId), component = page?.components.find(item => item.id === componentId);
  if (!page || !component) throw new Error('控制器所在对象已不存在。');
  const problem = uiPageControllerInstallProblem(component, page.components);
  if (problem) throw new Error(problem);
  update(editTarget(project, page, component), page.components);
  requireProjectFormat(project, pageAndBindingFormat(project));
}

export function setUiControllerSlots(target: UiComponent, { openSlots, ...controller }: UiController) {
  target.controller = uiControllerSchema.parse(openSlots?.length ? { ...controller, openSlots } : controller);
}

function appendedRouteProblem(project: Project, components: readonly UiComponent[], pageId: string, ownerId: string, routeIndex: number) {
  return resolveUiControllerPage(project, components, pageId).problems.find(item => item.ownerId === ownerId && !item.behavior && (item.routeIndex === routeIndex || item.routeIndex === undefined))?.message;
}

export function UiPageControllerInspector({ project, component, peers, pageId, commit, disabled, onSelect, onRemoved, compact = false, heading, handle, inDialog = false, initialRoute }: {
  project: Project; component: UiComponent; peers: UiComponent[]; pageId: string; commit: Commit; disabled: boolean;
  onSelect?: (id: string) => void; onRemoved?: () => void; compact?: boolean; heading?: string; handle?: ReactNode; inDialog?: boolean; initialRoute?: UiControllerRoute;
}) {
  const showSwitches = useShowComponentSwitches();
  const [sourceChoice, setSourceChoice] = useState(''), [notice, setNotice] = useState(''), [shareMode, setShareMode] = useState<'copy' | 'paste'>();
  const [showAllRoutes, setShowAllRoutes] = useState(false);
  const controller = component.controller;
  const inactiveOwner = useMemo(() => uiInspectorInactiveSource(project, component, peers), [project, component, peers]);
  const title = heading ?? uiPageControllerTitle(project, pageId);
  const choices = useMemo(() => uiControllerChoices(project, component.page, pageId), [project, component.page, pageId]);
  const choicesByKey = useMemo(() => new Map(choices.map(choice => [choice.key, choice])), [choices]);
  const names = useMemo(() => uiComponentTargetLabels(peers), [peers]);
  const problems = useMemo(() => resolveUiControllerPage(project, peers, pageId).problems.filter(problem => problem.ownerId === component.id && !problem.behavior), [project, peers, pageId, component.id]);
  if (!controller) return null;
  const controllerRow = (source: UiControllerSlotSource, index: number, target?: string) => {
    const key = uiControllerRouteKey(source);
    return { key, id: `${target ? 'connected' : 'open'}/${key}/${index}`, index, source, label: choicesByKey.get(key)?.label ?? routeLabel(project, source), target };
  };
  const rows = [...controller.routes.map((route, index) => controllerRow(uiControllerSlotSource(route), index, route.targetId)),
    ...(controller.openSlots ?? []).map((source, index) => controllerRow(source, index))];
  const focusedRow = initialRoute && !showAllRoutes ? rows.find(row => row.target === initialRoute.targetId && row.key === uiControllerRouteKey(initialRoute)) : undefined;
  const atSlotLimit = rows.length >= uiControllerRouteLimit;
  const available = choices.filter(choice => choice.route.kind !== 'stage' && (!uiControllerSingletonSlot(choice.route) || !rows.some(row => row.key === choice.key)));
  const selectedChoice = available.find(choice => choice.key === sourceChoice);
  const targetKinds = new Map<string, ReturnType<typeof uiComponentTargetLabels>>();
  const update = (label: string, change: (target: UiComponent, siblings: UiComponent[], draft: Project) => void) => {
    if (disabled) return false;
    try {
      let applied = false;
      const result = commit(label, draft => updateUiPageController(draft, pageId, component.id, (target, siblings) => {
        if (!target.controller) throw new Error('控制器已不存在。');
        change(target, siblings, draft); applied = true;
      }), { separate: true });
      if (result === false || !applied) return false;
      setNotice(''); return true;
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); return false; }
  };
  const requireCurrentRow = (current: UiController, row: typeof rows[number]) => {
    const actual = row.target ? current.routes[row.index] : current.openSlots?.[row.index];
    if (!actual || uiControllerRouteKey(actual) !== row.key || row.target && current.routes[row.index].targetId !== row.target) throw new Error('控制器槽位已更改，请重新选择。');
  };
  const unlink = (row: typeof rows[number], keepSlot: boolean) => {
    update(keepSlot ? '解除控制器关联' : '移除控制器槽位', target => {
      const current = target.controller!;
      requireCurrentRow(current, row);
      const routes = [...current.routes], openSlots = [...(current.openSlots ?? [])];
      if (row.target) {
        const [removed] = routes.splice(row.index, 1);
        if (keepSlot) openSlots.push(uiControllerSlotSource(removed));
      } else openSlots.splice(row.index, 1);
      setUiControllerSlots(target, { ...current, routes, openSlots });
    });
  };
  const connect = (row: typeof rows[number], targetId: string) => {
    if (!targetId) { unlink(row, true); return; }
    const route = { ...row.source, targetId };
    update('设置控制器关联', (target, siblings, draft) => {
      const candidate = siblings.find(item => item.id === targetId);
      if (!candidate || candidate.id === target.id || !uiControllerTargetMatches(draft, route, candidate, siblings, pageId)) throw new Error('此组件不适合该控制器槽位，请重新选择。');
      const current = target.controller!;
      requireCurrentRow(current, row);
      const routes = [...current.routes], openSlots = [...(current.openSlots ?? [])];
      const nextIndex = row.target ? row.index : routes.length;
      if (!row.target) openSlots.splice(row.index, 1);
      routes[nextIndex] = route;
      const controller = { ...current, routes, openSlots };
      const owner = { ...target, controller };
      const problem = appendedRouteProblem(draft, siblings.map(item => item.id === owner.id ? owner : item), pageId, owner.id, nextIndex);
      if (problem) throw new Error(problem);
      setUiControllerSlots(target, controller);
      if (owner.page !== 'custom') {
        const instances = draft.ui.instances ?? [], active = draft.ui.activeInstanceId;
        for (const instance of instances) {
          if (instance.id === active || active && !inheritanceReaches(instances, instance.id, active, item => item.baseUiId)) continue;
          const downstream = effectiveUiComponents({ ...draft.ui, activeInstanceId: instance.id }).filter(item => item.page === owner.page);
          if (downstream.find(item => item.id === owner.id)?.controller !== target.controller) continue;
          const inheritedProblem = appendedRouteProblem({ ...draft, ui: { ...draft.ui, activeInstanceId: instance.id } }, downstream, pageId, owner.id, nextIndex);
          if (inheritedProblem) throw new Error(`方案“${instance.name}”：${inheritedProblem}`);
        }
      }
    });
  };
  const fields = <div className="ui-page-controller" data-ui-page-controller={component.id}>
      {!focusedRow && (compact ? <div className="ui-card-inline-tools">
        <details className="ui-card-menu" onClick={event => event.stopPropagation()}>
          <summary className="icon-button" aria-label={`${title}更多操作`} title="更多操作"><MoreHorizontal size={14} aria-hidden="true" /></summary>
          <div className="ui-card-menu-items" role="menu">
            <button type="button" role="menuitem" disabled={disabled || !controller.routes.length && !controller.openSlots?.length} onClick={event => { (event.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open'); setShareMode('copy'); }}><Copy size={13} aria-hidden="true" />导出页面逻辑文本…</button>
            <button type="button" role="menuitem" disabled={disabled} onClick={event => { (event.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open'); setShareMode('paste'); }}><ClipboardPaste size={13} aria-hidden="true" />从分享文本导入页面逻辑…</button>
            <button type="button" role="menuitem" className="danger-text" disabled={disabled} onClick={event => { (event.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open'); if (update(`移除${title}`, target => { delete target.controller; })) onRemoved?.(); }}><Trash2 size={13} aria-hidden="true" />移除{title}</button>
          </div>
        </details>
      </div> : <p className="ui-object-help">选择页面的来源或动作，再连接到同页的目标。可以连接本对象上的组件，也可以连接其他对象或组件；外观仍各自设置。</p>)}
      {rows.length ? <ol className="ui-page-controller-routes" aria-label="控制器槽位">{rows.map((row, position) => {
        if (focusedRow && row !== focusedRow) return null;
        let targets = targetKinds.get(row.key);
        if (!targets) {
          targets = names.filter(({ component: candidate }) => candidate.id !== component.id && uiControllerTargetMatches(project, row.source, candidate, peers, pageId));
          targetKinds.set(row.key, targets);
        }
        const problemsForRow = row.target ? problems.filter(problem => problem.routeIndex === row.index) : [];
        const targetId = row.target;
        return <li key={row.id} data-ui-controller-route={row.key} tabIndex={focusedRow && disabled ? -1 : undefined} data-dialog-initial={focusedRow && disabled ? true : undefined}>
          <strong>{row.label}</strong>
          <Field label="目标组件" layout="stacked"><UiReferenceSelect label={`${row.label}目标组件${rows.some((other, index) => other.label === row.label && index !== position) ? `（${position + 1}）` : ''}`} initialFocus={!!focusedRow && !disabled} value={row.target} disabled={disabled}
            empty={targets.length ? '未连接 · 选择目标组件…' : row.source.kind === 'stageDisplay' ? '请先在同页对象上添加演出显示组件' : '同页没有符合能力的目标'} missing="原目标已不存在或不再适用" options={targets.map(({ component: candidate, label }) => ({ id: candidate.id, name: label }))} onChange={id => connect(row, id)} /></Field>
          <div className="ui-page-controller-row-actions">
            {targetId && names.some(item => item.component.id === targetId) && onSelect && <button type="button" className="text-button" onClick={() => onSelect(targetId)}><ArrowUpRight size={13} />定位目标</button>}
            {row.target && <button type="button" className="text-button" disabled={disabled} onClick={() => unlink(row, true)}>解除关联</button>}
            <button type="button" className="text-button danger-text" disabled={disabled} aria-label={`移除${row.label}槽位`} onClick={() => unlink(row, false)}><Trash2 size={13} />移除</button>
          </div>
          {!row.target && !choicesByKey.has(row.key) && !(row.source.kind === 'action' && row.source.action === 'setPlayerPreference') && <p className="ui-inspector-notice" role="alert">此槽位的来源已不存在，或不适用于当前页面。</p>}
          {problemsForRow.map(problem => <p key={problem.message} className="ui-inspector-notice" role="alert">{problem.message}</p>)}
        </li>;
      })}</ol> : <p className="ui-object-help">还没有槽位，可以先保存空控制器。</p>}
      {focusedRow ? <button type="button" className="text-button" onClick={() => setShowAllRoutes(true)}>管理全部接线</button> : <>
      <div className="ui-page-controller-add">
        <Field label="来源或动作" layout="stacked"><UiControllerSourceSelect label="控制器来源或动作" value={selectedChoice?.key ?? ''} disabled={disabled || atSlotLimit || !available.length} choices={available} onChange={setSourceChoice} empty="选择要添加的来源或动作…" /></Field>
        <button type="button" className="small-button" disabled={disabled || atSlotLimit || !selectedChoice} onClick={() => {
          if (atSlotLimit || !selectedChoice) return;
          if (update('添加控制器槽位', (target, _siblings, draft) => {
            const current = target.controller!;
            const choice = uiControllerChoices(draft, target.page, pageId).find(item => item.key === selectedChoice.key);
            if (!choice) throw new Error('槽位来源已变化，请重新选择。');
            if (uiControllerSingletonSlot(choice.route) && [...current.routes, ...(current.openSlots ?? [])].some(slot => uiControllerRouteKey(slot) === choice.key)) throw new Error('已有相同的系统专用槽位。');
            setUiControllerSlots(target, { ...current, openSlots: [...(current.openSlots ?? []), choice.route] });
          })) setSourceChoice('');
        }}><Plus size={13} />添加槽位</button>
      </div>
      {atSlotLimit && <p className="ui-object-help">已达 {uiControllerRouteLimit} 个槽位上限，请移除已有槽位后再添加。</p>}
      {!!controller.openSlots?.length && <p className="ui-object-help">未连接的槽位随工程保存，接上目标前不会改变页面运行。</p>}
      {compact ? shareMode && <UiPageControllerShareActions key={pageId + '/' + component.id + '/' + shareMode} mode={shareMode} onCloseExternal={() => setShareMode(undefined)} project={project} page={component.page} pageId={pageId} controller={controller} disabled={disabled} onApply={(logic, mapping) => update('粘贴页面控制器逻辑', (target, _siblings, draft) => {
        setUiControllerSlots(target, mergeUiControllerLogic(draft, target.page, target.controller, logic, mapping, pageId));
      })} /> : <UiPageControllerShareActions key={pageId + '/' + component.id} project={project} page={component.page} pageId={pageId} controller={controller} disabled={disabled} onApply={(logic, mapping) => update('粘贴页面控制器逻辑', (target, _siblings, draft) => {
        setUiControllerSlots(target, mergeUiControllerLogic(draft, target.page, target.controller, logic, mapping, pageId));
      })} />}
      </>}
      {problems.filter(problem => problem.routeIndex === undefined).map(problem => <p key={problem.message} role="alert" className="ui-inspector-notice">{problem.message}</p>)}
      {notice && <p className="ui-inspector-notice" role="alert">{notice}</p>}
      <button type="button" className="text-button" disabled={disabled} onClick={() => {
        const problem = localComponentRoutesProblem(project, pageId, component.id);
        if (problem) { setNotice(problem); return; }
        try { if (commit('整理旧控制器接线', draft => moveRoutesToComponents(draft, pageId, component.id), { separate: true }) !== false) onRemoved?.(); }
        catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
      }}>整理到各组件</button>
      {!compact && <button type="button" className="text-button danger-text" disabled={disabled} onClick={() => { if (update(`移除${title}`, target => { delete target.controller; })) onRemoved?.(); }}><Trash2 size={13} />移除{title}</button>}
    </div>;
  return <div className="ui-card-shell ui-logic-activity-shell">
    {showSwitches && !focusedRow && <div className="ui-logic-active-control"><UiActiveCheckbox label="启用页面控制器" checked={controller.enabled !== false} disabled={disabled}
      description="停用只暂停页面控制器的联动，保留接线和对象外观" onChange={enabled => update(enabled ? '启用页面控制器' : '停用页面控制器', (target, _siblings, draft) => {
        if (enabled) delete target.controller!.enabled;
        else { target.controller!.enabled = false; requireProjectFormat(draft, uiConfirmationProjectFormat); }
      })} /></div>}
    {inDialog ? fields : <UiPropertyGroup id="page-controller" title={title} icon={handle ?? <Settings2 size={15} />} summary={controller.enabled === false ? '已停用' : inactiveOwner ? `随对象停用 · ${inactiveOwner}` : rows.length ? `${controller.routes.length} 项关联 · ${controller.openSlots?.length ?? 0} 项未连接` : '尚未关联'} defaultOpen searchKeywords={['页面控制器 启用 停用 添加槽位 数据来源 动作 目标 解除关联 分享逻辑 粘贴 从分享文本导入页面逻辑', ...rows.map(row => row.label)]}>{fields}</UiPropertyGroup>}
  </div>;
}
