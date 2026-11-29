import { sameProjectValue } from './project-history';
import { blueprintTaskProblems } from './blueprint-tasks';
import { editableUiComponent, effectiveUiTheme, makeId, type Project, type UiComponent } from './model';
import { uiInteractionProjectFormat, requireProjectFormat } from './project-format';
import { cloneData, mutateProject, projectReadSnapshot } from './project-mutation';
import { projectGraphs } from './project-resources';
import { projectReferences } from './project-references';
import { playerPreferences, validPlayerPreference } from './preferences';
import { uiActionAvailable, uiActionHostProblem } from './ui-availability';
import { findUiClickPlan, isUiClickStepsMount, uiButtonClickPlan, uiClickPlanRows, uiClickStepsMount } from './ui-click-steps';
import { uiClickPlanProblems } from './ui-click-steps-validation';
import { isConfirmationPage } from './ui-confirmation';
import { uiAncestors } from './ui-hierarchy';
import { uiClickPlanLibrarySchema, uiClickPlanSchema, uiClickStepsBuiltinType, type UiClickPlan, type UiClickStep } from './ui-interaction-stack-schema';
import { uiButtonPrimaryActionEditProblem, uiPageComponents } from './ui-logic';
import { componentName } from './ui-names';
import { uiRepeatRow } from './ui-repeat';
import { uiValueResourceTypes, type UiValueStack } from './ui-value-stack-schema';

export function uiClickLiteral(type: UiValueStack['type'], value: Extract<UiValueStack['base'], { kind: 'literal' }>['value'], itemType?: UiValueStack['itemType']): UiValueStack {
  const resource = uiValueResourceTypes.find(entry => entry === type);
  return { version: 1, type, ...(itemType ? { itemType } : {}), base: resource && typeof value === 'string' && value ? { kind: 'resource', resource, id: value } : { kind: 'literal', value: cloneData(value) } };
}

export function uiClickStepsEditProblem(project: Project, pageId: string, componentId: string) {
  const peers = uiPageComponents(project, pageId), button = peers.find(component => component.id === componentId && component.kind === 'button');
  if (!button) return '原按钮已不存在，请重新选择当前页的点击交互。';
  if (uiRepeatRow(peers, button)) return '重复列表中的按钮继续使用“本行操作”，不接管记录实例。';
  if (button.editor?.locked || uiAncestors(peers, button.id).some(ancestor => ancestor.editor?.locked)) return '按钮、所属对象或父对象已锁定，请先解锁。';
  return uiButtonPrimaryActionEditProblem(project, pageId, componentId);
}

export function uiLegacyClickPrimaryStep(project: Project, button: UiComponent, id = makeId('step')): UiClickStep | undefined {
  if (!button.action) return;
  const pageId = button.page === 'custom' ? project.ui.customPages.find(page => page.components.some(component => component.id === button.id))?.id : 'ui:' + button.page;
  if (!uiActionAvailable(effectiveUiTheme(project.ui), button.action) || uiActionHostProblem(button.action, button.page, !!pageId && isConfirmationPage(project, pageId))) throw new Error('原主操作在当前页面不可用，请保留原操作或选择空白步骤。');
  if (button.action === 'return' && (button.page === 'custom' || button.page === 'voiceSettings') || button.action.startsWith('minigame')) throw new Error('原主操作使用此页面的旧版返回或结算协议，不能无损带入步骤；请保留原操作或选择空白步骤。');
  if (button.action === 'blueprint') {
    const graph = projectGraphs(project).find(graph => graph.id === button.blueprintId);
    if (!graph || graph.componentDefinition || graph.script || graph.uiPageId || graph.exposedInputs.some(pin => pin.required && pin.defaultValue === undefined)) throw new Error('原主操作的蓝图需要专属页面或特殊实参，不能无损导入；请保留原操作或选择空白步骤。');
    const unsupported = blueprintTaskProblems(project, graph.id)[0];
    if (unsupported) throw new Error(`原调用无法在可暂停的步骤中无损执行：${unsupported.message}`);
    return { id, kind: 'blueprint', graphId: graph.id };
  }
  if (button.action !== 'setPlayerPreference') return { id, kind: 'builtin', action: button.action };
  const preference = button.preference, value = button.preferenceValue;
  if (!preference || value === undefined || !validPlayerPreference(preference, value) || button.preferenceCharacterId && preference !== 'characterVolume') throw new Error('原主操作的玩家设置无有效实参，不能无损导入。');
  return { id, kind: 'builtin', action: 'setPlayerPreference', preference, ...(button.preferenceCharacterId ? { characterId: button.preferenceCharacterId } : {}), value: uiClickLiteral(playerPreferences[preference].type, value) };
}

export function uiClickPlanUsageCount(project: Project, planId: string): number {
  return projectReferences(project).filter(reference => reference.kind === 'uiClickPlan' && reference.role === 'use' && reference.id === planId).length;
}

const assertPlan = (plan: UiClickPlan) => {
  const result = uiClickPlanSchema.safeParse(plan);
  if (!result.success) throw new Error(result.error.issues[0]?.message ?? '点击步骤配置无效。');
  return result.data;
};

function storePlan(project: Project, plan: UiClickPlan) {
  const existing = project.ui.clickPlans?.findIndex(item => item.id === plan.id) ?? -1;
  const plans = [...(project.ui.clickPlans ?? [])];
  if (existing < 0) plans.push(plan); else plans[existing] = plan;
  const valid = uiClickPlanLibrarySchema.safeParse(plans);
  if (!valid.success) throw new Error(valid.error.issues[0]?.message ?? '点击步骤预设配置无效。');
  project.ui.clickPlans = plans;
  requireProjectFormat(project, uiInteractionProjectFormat);
}

function editableButton(project: Project, pageId: string, componentId: string): UiComponent {
  const button = pageId.startsWith('ui:') ? editableUiComponent(project.ui, componentId)
    : project.ui.customPages.find(page => page.id === pageId)?.components.find(component => component.id === componentId);
  if (!button || button.kind !== 'button') throw new Error('按钮已不存在或当前界面方案的控件数量已达上限。');
  return button;
}

function checkedButton(project: Project, pageId: string, componentId: string) {
  const problem = uiClickStepsEditProblem(project, pageId, componentId);
  if (problem) throw new Error(problem);
  return uiPageComponents(project, pageId).find(component => component.id === componentId)!;
}

function mountPlan(button: UiComponent, planId: string) {
  const mount = uiClickStepsMount(button);
  if (mount) { mount.builtin = { type: uiClickStepsBuiltinType, version: 1, fields: { plan: planId } }; return; }
  if ((button.scriptBehaviors?.length ?? 0) >= 16) throw new Error('这个按钮已挂载 16 个组件，无法再添加点击步骤。');
  (button.scriptBehaviors ??= []).push({ id: makeId('click_mount'), graphId: '', event: 'click', inputs: {}, builtin: { type: uiClickStepsBuiltinType, version: 1, fields: { plan: planId } } });
}

function discardPrivatePlan(project: Project, planId?: string) {
  if (!planId || !project.ui.clickPlans?.some(plan => plan.id === planId && !plan.reusable) || uiClickPlanUsageCount(project, planId)) return;
  const remaining = project.ui.clickPlans.filter(plan => plan.id !== planId);
  if (remaining.length) project.ui.clickPlans = remaining; else delete project.ui.clickPlans;
}

export function commitUiClickStepsEdit<Result>(project: Project, edit: (draft: Project) => Result): Result {
  const before = projectReadSnapshot(project);
  let result!: Result;
  const next = mutateProject(before, draft => { result = edit(draft); });
  if (next !== before) for (const key of ['ui', 'blueprints', 'timelinePresets', 'contentBrowser', 'schemaVersion'] as const) {
    if (next[key] !== before[key]) Object.assign(project, { [key]: next[key] });
  }
  return result;
}

export function ensureUiClickPlan(project: Project, pageId: string, componentId: string, seed: 'empty' | 'primary' = 'primary'): UiClickPlan {
  const button = checkedButton(project, pageId, componentId), current = uiButtonClickPlan(project.ui, button);
  if (current?.plan) return current.plan;
  const primary = seed === 'primary' ? uiLegacyClickPrimaryStep(project, button) : undefined;
  const plan = assertPlan({ version: 1, id: makeId('click_plan'), name: `${componentName(button)} · 点击步骤`.slice(0, 120), steps: primary ? [primary] : [] });
  return commitUiClickStepsEdit(project, draft => {
    storePlan(draft, plan);
    mountPlan(editableButton(draft, pageId, componentId), plan.id);
    return plan;
  });
}

export function updateUiButtonClickPlan(project: Project, pageId: string, componentId: string, change: (plan: UiClickPlan) => void, expectedPlanId?: string): UiClickPlan {
  const button = checkedButton(project, pageId, componentId), current = uiButtonClickPlan(project.ui, button);
  if (expectedPlanId && current?.planId !== expectedPlanId) throw new Error('按钮步骤已变化，请重新打开后再操作。');
  const previous = current?.plan;
  const inherited = pageId.startsWith('ui:') && !!project.ui.activeInstanceId && !project.ui.instances?.find(instance => instance.id === project.ui.activeInstanceId)?.components.some(component => component.id === componentId);
  const fork = !!previous && (previous.reusable || inherited || uiClickPlanUsageCount(project, previous.id) > 1);
  const updated = previous ? cloneData(previous) : { version: 1 as const, id: makeId('click_plan'), name: `${componentName(button)} · 点击步骤`.slice(0, 120), steps: [] };
  change(updated);
  if (previous && sameProjectValue(previous, updated)) return previous;
  updated.id = previous && !fork ? previous.id : previous ? makeId('click_plan') : updated.id;
  delete updated.reusable;
  const plan = assertPlan(updated);
  if (plan.inputs?.some(port => port.defaultValue === undefined)) throw new Error('直接挂载到按钮的计划输入要有默认值。');
  return commitUiClickStepsEdit(project, draft => {
    storePlan(draft, plan);
    mountPlan(editableButton(draft, pageId, componentId), plan.id);
    if (previous?.id !== plan.id) discardPrivatePlan(draft, previous?.id);
    return plan;
  });
}

export function removeUiButtonClickPlan(project: Project, pageId: string, componentId: string): boolean {
  const button = checkedButton(project, pageId, componentId), attachment = uiButtonClickPlan(project.ui, button);
  if (!attachment) return false;
  return commitUiClickStepsEdit(project, draft => {
    const editable = editableButton(draft, pageId, componentId);
    const remaining = editable.scriptBehaviors?.filter(behavior => !isUiClickStepsMount(behavior));
    if (remaining?.length) editable.scriptBehaviors = remaining; else delete editable.scriptBehaviors;
    discardPrivatePlan(draft, attachment.planId);
    return true;
  });
}

export function setUiButtonClickPlanEnabled(project: Project, pageId: string, componentId: string, enabled: boolean) {
  const button = checkedButton(project, pageId, componentId), mount = uiClickStepsMount(button);
  if (!mount || (mount.enabled !== false) === enabled) return;
  commitUiClickStepsEdit(project, draft => {
    const editable = uiClickStepsMount(editableButton(draft, pageId, componentId))!;
    if (enabled) delete editable.enabled; else editable.enabled = false;
  });
}

export function saveUiClickPlanPreset(project: Project, source: UiClickPlan, name: string): UiClickPlan {
  const plan = assertPlan({ ...cloneData(source), version: 1, id: makeId('click_preset'), name, reusable: true });
  return commitUiClickStepsEdit(project, draft => { storePlan(draft, plan); return plan; });
}

export function updateUiClickPlanPreset(project: Project, planId: string, change: (plan: UiClickPlan) => void, shared = false): UiClickPlan {
  const old = findUiClickPlan(project.ui, planId);
  if (!old?.reusable) throw new Error('已保存的步骤预设不存在。');
  const updated = cloneData(old);
  change(updated);
  const plan = assertPlan({ ...updated, id: old.id, version: 1, reusable: true });
  if (sameProjectValue(old, plan)) return old;
  const usages = uiClickPlanUsageCount(project, planId);
  if (usages && !shared) throw new Error(`此预设仍由 ${usages} 处调用。请确认更新全部调用者，或另存副本。`);
  return commitUiClickStepsEdit(project, draft => {
    storePlan(draft, plan);
    const check = (owner: UiClickPlan, pageId?: string, component?: UiComponent) => {
      const problem = uiClickPlanProblems(draft, owner, { pageId, component })[0];
      if (problem) throw new Error(`${owner.name}：${problem.message}`);
    };
    const affected = new Set([plan.id]);
    for (let count = 0; count < 32; count++) {
      const oldSize = affected.size;
      for (const owner of draft.ui.clickPlans ?? []) if (!affected.has(owner.id) && Array.from(uiClickPlanRows(owner)).some(row => row.kind === 'plan' && affected.has(row.planId))) affected.add(owner.id);
      if (oldSize === affected.size) break;
    }
    for (const owner of draft.ui.clickPlans ?? []) if (affected.has(owner.id)) check(owner);
    const pages = new Map<string, readonly UiComponent[]>(draft.ui.customPages.map(page => [page.id, page.components]));
    for (const scheme of [undefined, ...(draft.ui.instances ?? []).map(scheme => scheme.id)]) {
      const scoped = { ...draft, ui: { ...draft.ui, activeInstanceId: scheme } };
      for (const component of [ ...draft.ui.components, ...((draft.ui.instances ?? []).find(item => item.id === scheme)?.components ?? []) ]) {
        const pageId = 'ui:' + component.page;
        for (const peer of uiPageComponents(scoped, pageId)) {
          const attachment = uiButtonClickPlan(scoped.ui, peer);
          if (attachment?.plan && affected.has(attachment.plan.id)) {
            if (attachment.plan.inputs?.some(port => port.defaultValue === undefined)) throw new Error('预设更新会使直接使用它的按钮缺少默认实参。');
            const problem = uiClickPlanProblems(scoped, attachment.plan, { pageId, component: peer })[0];
            if (problem) throw new Error(`${attachment.plan.name}：${problem.message}`);
          }
        }
      }
    }
    for (const [pageId, components] of pages) for (const component of components) {
      const attachment = uiButtonClickPlan(draft.ui, component);
      if (!attachment?.plan || !affected.has(attachment.plan.id)) continue;
      if (attachment.plan.inputs?.some(port => port.defaultValue === undefined)) throw new Error('预设更新会使直接使用它的按钮缺少默认实参。');
      check(attachment.plan, pageId, component);
    }
    if (usages && (!sameProjectValue(old.inputs ?? [], plan.inputs ?? []) || !sameProjectValue(old.outputs?.map(({ value: _stack, ...port }) => port) ?? [], plan.outputs?.map(({ value: _stack, ...port }) => port) ?? [])) && projectGraphs(project).some(graph => graph.nodes.some(node => node.type === 'runClickPlan' && node.properties.planId === planId))) throw new Error('已有蓝图依赖此预设的端口，不能更改接口；请另存副本。');
    return plan;
  });
}
