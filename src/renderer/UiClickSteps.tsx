import { useMemo, useState } from 'react';
import { ListOrdered, ShieldCheck } from 'lucide-react';
import { makeId, type Project, type UiComponent } from '../core/model';
import { createUiActionModule, type UiActionModuleImplementation } from '../core/ui-action-module';
import { uiButtonClickPlan, uiClickDialogActions, uiClickPlanRows, uiClickStepLabel } from '../core/ui-click-steps';
import { commitUiClickStepsEdit, ensureUiClickPlan, removeUiButtonClickPlan, saveUiClickPlanPreset, setUiButtonClickPlanEnabled, uiClickStepsEditProblem, uiLegacyClickPrimaryStep, updateUiButtonClickPlan } from '../core/ui-click-steps-authoring';
import { convertUiClickStepsToBlueprint, uiClickStepsBlueprintProblem } from '../core/ui-click-steps-blueprint';
import { uiClickPlanProblems } from '../core/ui-click-steps-validation';
import { defaultConfirmationPageId } from '../core/ui-confirmation';
import type { UiClickLeafStep, UiClickPlan } from '../core/ui-interaction-stack-schema';
import { dataDialogTransferProblem } from '../core/ui-interaction-transfer';
import { uiPageComponents } from '../core/ui-logic';
import { stepForDialog } from './UiClickStepsChoices';
import { stepsAt, UiClickStepsRows } from './UiClickStepsRows';
import { UiPropertyGroup } from './UiPropertyGroup';
import type { Commit } from './editor';
import './ui-click-steps.css';

type GraphOpener = (graphId: string, nodeId?: string) => void;
type Branch = { parentId: string; value: string | boolean };

export function UiClickSteps({ project, component, pageId, commit, attachment, blocked, revealOn, onOpenDefinition, onOpenEventGraph }: {
  project: Project; component: UiComponent; pageId: string; commit: Commit; attachment?: ReturnType<typeof uiButtonClickPlan>;
  blocked?: boolean; revealOn?: string; onOpenDefinition?: GraphOpener; onOpenEventGraph?: GraphOpener;
}) {
  const mount = attachment?.mount, plan = attachment?.plan, planId = attachment?.planId;
  return <UiPropertyGroup id={`click-steps-${component.id}`} className="ui-click-steps-group" title="点击步骤堆栈" icon={<ListOrdered size={14} aria-hidden="true" />}
    summary={mount?.enabled === false ? '已停用' : plan ? `${plan.steps.length} 步` : mount ? '引用失效' : undefined} defaultOpen={!!mount} revealOn={revealOn}
    searchKeywords={['执行前确认 添加步骤 点击顺序 点击执行顺序 按钮 点击动作模块 条件 叠加弹窗 修改作品参数 动画预设 播放音效 调用蓝图 步骤预设 事件图', ...(plan ? Array.from(uiClickPlanRows(plan), step => uiClickStepLabel(project, step)) : [])]}>
    <UiClickStepsBody {...{ project, component, pageId, commit, plan, planId, mount, blocked, onOpenDefinition, onOpenEventGraph }} />
  </UiPropertyGroup>;
}

function UiClickStepsBody({ project, component, pageId, commit, plan, planId, mount, blocked, onOpenDefinition, onOpenEventGraph }: {
  project: Project; component: UiComponent; pageId: string; commit: Commit; plan?: UiClickPlan; planId?: string;
  mount?: NonNullable<ReturnType<typeof uiButtonClickPlan>>['mount']; blocked?: boolean; onOpenDefinition?: GraphOpener; onOpenEventGraph?: GraphOpener;
}) {
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const [expanded, setExpanded] = useState<string>();
  const [presetName, setPresetName] = useState<string>();
  const [restore, setRestore] = useState(false);
  const editProblem = useMemo(() => uiClickStepsEditProblem(project, pageId, component.id), [project, pageId, component.id]);
  const problems = useMemo(() => plan ? uiClickPlanProblems(project, plan, { pageId, component }) : [], [project, plan, pageId, component]);
  const disabled = !!editProblem || !!blocked;
  const hasPrimary = !!component.action;
  const primaryProblem = useMemo(() => {
    if (plan || !component.action) return;
    try { uiLegacyClickPrimaryStep(project, component, 'preview'); }
    catch (error) { return error instanceof Error ? error.message : String(error); }
  }, [project, component, plan]);
  const intendedPlan = (draft: Project) => {
    const target = uiPageComponents(draft, pageId).find(item => item.id === component.id);
    const current = target && uiButtonClickPlan(draft.ui, target);
    if (current?.planId !== planId || current?.mount.id !== mount?.id) throw new Error('当前按钮的步骤已变化，请重新选择。');
    return current;
  };
  const transact = (label: string, change: (draft: Project) => void, separate = true) => {
    if (disabled) return false;
    let applied = false;
    try {
      const result = commit(label, draft => { intendedPlan(draft); change(draft); applied = true; }, { separate });
      if (result === false || !applied) { setNotice({ text: '未应用。请确认当前对象及编辑权限后重试。', error: true }); return false; }
      setNotice(undefined); return true;
    } catch (error) { setNotice({ text: error instanceof Error ? error.message : String(error), error: true }); return false; }
  };
  const change = (edit: (draft: UiClickPlan) => void, separate = true) => transact('修改按钮点击步骤', draft => { updateUiButtonClickPlan(draft, pageId, component.id, edit, planId); }, separate);
  const add = (create: (id: string) => UiClickLeafStep, branch?: Branch) => {
    const id = makeId('step');
    const applied = change(draft => { stepsAt(draft, branch).push(create(id)); });
    if (applied) setExpanded(id);
    return applied;
  };
  const addModule = (implementation: UiActionModuleImplementation, branch?: Branch) => {
    const id = makeId('step');
    const applied = transact('新建并添加动作模块', draft => commitUiClickStepsEdit(draft, work => {
      const graphId = createUiActionModule(work, implementation);
      updateUiButtonClickPlan(work, pageId, component.id, plan => { stepsAt(plan, branch).push({ id, kind: 'module', graphId }); }, planId);
    }));
    if (applied) setExpanded(id);
    return applied;
  };
  const activate = (seed: 'primary' | 'empty', ask = false) => {
    const id = makeId('step');
    if (transact(ask ? '添加执行前确认步骤' : '启用按钮点击步骤', draft => commitUiClickStepsEdit(draft, work => {
      const plan = ensureUiClickPlan(work, pageId, component.id, seed);
      if (ask) updateUiButtonClickPlan(work, pageId, component.id, target => { target.steps.unshift(stepForDialog(work, defaultConfirmationPageId, id)); }, plan.id);
      setUiButtonClickPlanEnabled(work, pageId, component.id, true);
    }))) setExpanded(ask ? id : undefined);
  };
  const quick = () => {
    if (!plan) { activate('primary', true); return; }
    const id = makeId('step');
    if (change(draft => { draft.steps.unshift(stepForDialog(project, defaultConfirmationPageId, id)); })) setExpanded(id);
  };
  const canQuickConfirm = !component.confirmBeforeClick && pageId !== defaultConfirmationPageId && !dataDialogTransferProblem(project, defaultConfirmationPageId)
    && uiClickDialogActions(project, defaultConfirmationPageId).some(action => action.role !== 'cancel')
    && !plan?.steps.some(step => step.kind === 'dialog') && !primaryProblem;
  const openConvertedGraph = onOpenEventGraph ?? onOpenDefinition;
  const conversionProblem = useMemo(() => plan ? uiClickStepsBlueprintProblem(project, pageId, component.id) : undefined, [project, pageId, component.id, plan]);
  const convert = () => {
    let result: ReturnType<typeof convertUiClickStepsToBlueprint> | undefined;
    if (transact('将点击步骤转为事件图', draft => { result = convertUiClickStepsToBlueprint(draft, pageId, component.id, planId); }) && result) openConvertedGraph?.(result.graphId, result.nodeId);
  };
  const savePreset = () => {
    const name = presetName?.trim();
    if (!name) return;
    if (transact('另存按钮步骤预设', draft => {
      const current = intendedPlan(draft)?.plan;
      if (!current?.steps.length) throw new Error('请先添加要复用的步骤。');
      const problem = uiClickPlanProblems(draft, current, { pageId, component })[0];
      if (problem) throw new Error(`请先修正步骤：${problem.message}`);
      saveUiClickPlanPreset(draft, current, name);
    })) { setPresetName(undefined); setNotice({ text: `已保存「${name}」。其他按钮可从“我的步骤”添加。` }); }
  };
  return <div className="ui-click-steps" data-ui-click-steps data-ui-click-plan={planId}>
    {(editProblem || blocked) && <p role="status" className="ui-click-steps-notice">{editProblem ?? '页面逻辑正在管理这个按钮的主操作，请先解除此关联。'}</p>}
    {!plan && <>
      <p className="muted">需要依次完成多个操作时再启用；原点击事件与页面逻辑保持原位。</p>
      {mount && <p className="ui-click-steps-notice" role="alert">原步骤资源不可用。可新建步骤，或恢复原点击动作。</p>}
      {primaryProblem && <p className="ui-click-steps-notice" role="status">{primaryProblem}</p>}
      <div className="ui-click-steps-tools">
        <button type="button" className="small-button" disabled={disabled || !!primaryProblem} onClick={() => activate('primary')}>{hasPrimary ? '启用并带入原点击动作' : '启用点击步骤'}</button>
        {hasPrimary && <button type="button" className="text-button" disabled={disabled} onClick={() => activate('empty')}>启用空白步骤</button>}
        {canQuickConfirm && <button type="button" className="text-button" disabled={disabled} onClick={quick}><ShieldCheck size={13} aria-hidden="true" />添加执行前确认</button>}
      </div>
    </>}
    {plan && <>
      <label className="ui-click-steps-check"><input type="checkbox" aria-label="启用点击步骤堆栈" checked={mount?.enabled !== false} disabled={disabled} onChange={event => {
        const enabled = event.currentTarget.checked; transact(enabled ? '启用按钮点击步骤' : '停用按钮点击步骤', draft => setUiButtonClickPlanEnabled(draft, pageId, component.id, enabled));
      }} />启用点击步骤堆栈</label>
      <p className="muted">{mount?.enabled === false ? '步骤不会执行。若要恢复原点击动作，请移除堆栈。' : '步骤接管主操作。原点击事件仍按原顺序执行。'}{component.confirmBeforeClick && '旧二次确认仍先于整次按钮点击。'}</p>
      {plan.reusable && <p className="muted">这份步骤来自共享预设；调整步骤会为此按钮生成独立副本。</p>}
      {problems.length > 0 && <div className="ui-click-steps-diagnostics" aria-label="点击步骤诊断" role="status">
        {problems.slice(0, 3).map((problem, index) => <p key={index}>{problem.message}</p>)}{problems.length > 3 && <small>另有 {problems.length - 3} 项需要检查。</small>}
      </div>}
      {!plan.steps.length && <p className="muted">还没有步骤。当前按钮不会执行原主操作。</p>}
      <UiClickStepsRows {...{ project, component, pageId, plan, disabled, expanded, change, add, createModule: addModule, onOpenDefinition }} onExpand={setExpanded} />
      <div className="ui-click-steps-tools">
        {canQuickConfirm && <button type="button" className="text-button" disabled={disabled} onClick={quick}><ShieldCheck size={13} aria-hidden="true" />添加执行前确认</button>}
        <button type="button" className="text-button" disabled={disabled || !plan.steps.length} onClick={() => setPresetName(plan.name.slice(0, 115))}>另存为步骤预设…</button>
        <button type="button" className="text-button" disabled={disabled || !openConvertedGraph || !!conversionProblem} title={conversionProblem ?? '在蓝图中编辑真实执行线和分支'} onClick={convert}>转为事件图蓝图</button>
      </div>
      {conversionProblem && !disabled && plan.steps.length > 0 && !problems.length && <small className="muted">{conversionProblem}</small>}
      {presetName !== undefined && <div className="ui-click-steps-notice" role="group" aria-label="另存为步骤预设" onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === 'Enter' && event.target instanceof HTMLInputElement) { event.preventDefault(); event.stopPropagation(); savePreset(); }
        else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setPresetName(undefined); }
      }}>
        <label className="ui-click-steps-field">步骤预设名称<input aria-label="步骤预设名称" autoFocus maxLength={120} value={presetName} onChange={event => setPresetName(event.currentTarget.value)} /></label>
        <small className="muted">保存独立副本，不更改本按钮，也不会覆盖已有预设。</small>
        <div className="ui-click-steps-tools"><button type="button" className="small-button" disabled={disabled || !presetName.trim()} onClick={savePreset}>保存步骤预设</button><button type="button" className="text-button" onClick={() => setPresetName(undefined)}>取消</button></div>
      </div>}
    </>}
    {mount && (restore ? <div className="ui-click-steps-notice" role="alertdialog" aria-label="移除点击步骤堆栈">
      <p>移除这份步骤，恢复原点击动作；旧事件与确认设置不变。此操作可以撤销。</p>
      <div className="ui-click-steps-tools"><button type="button" className="text-button" autoFocus onClick={() => setRestore(false)}>保留步骤</button><button type="button" className="small-button" disabled={disabled} onClick={() => {
        if (transact('移除堆栈并恢复原点击动作', draft => { removeUiButtonClickPlan(draft, pageId, component.id); })) setRestore(false);
      }}>确认移除</button></div>
    </div> : <button type="button" className="text-button ui-click-steps-restore" disabled={disabled} onClick={() => setRestore(true)}>移除堆栈并恢复原点击动作…</button>)}
    {notice && <p className="ui-click-steps-notice" role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
  </div>;
}
