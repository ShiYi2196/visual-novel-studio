import { useMemo, useRef, useState, type ReactNode } from 'react';
import { GitBranch, Trash2 } from 'lucide-react';
import { makeId, type Project, type UiComponent } from '../core/model';
import { createUiActionModule, type UiActionModuleImplementation } from '../core/ui-action-module';
import { uiButtonClickPlan, uiClickDialogActions, uiClickPlanRows } from '../core/ui-click-steps';
import { appendUiButtonClickStep, clearUiButtonClickOperations, commitUiClickStepsEdit, convertUiLegacyClickConfirmation, duplicateUiButtonClickStep, removeUiButtonClickStep, setUiButtonClickPlanEnabled, uiClickStepsAppendProblem, uiClickStepsEditProblem, updateUiButtonClickPlan, type UiClickStepBranch } from '../core/ui-click-steps-authoring';
import { convertUiClickStepsToBlueprint, uiClickStepsBlueprintProblem } from '../core/ui-click-steps-blueprint';
import { uiClickPlanProblems } from '../core/ui-click-steps-validation';
import { defaultConfirmationPageId } from '../core/ui-confirmation';
import type { UiClickLeafStep, UiClickPlan } from '../core/ui-interaction-stack-schema';
import { dataDialogTransferProblem } from '../core/ui-interaction-transfer';
import { uiPageComponents } from '../core/ui-logic';
import { UiClickStepsRows } from './UiClickStepsRows';
import { UiConfirmBeforeClick } from './UiConfirmBeforeClick';
import type { Commit } from './editor';
import './ui-click-steps.css';
import { uiLegacyClickPrimaryStep, updateUiButtonActionSlot } from '../core/ui-click-steps-authoring';
import { uiActionSlotRoot } from '../core/ui-action-slot-authoring';
import { UiActionSlotEditor } from './UiActionSlotEditor';
import { cloneData } from '../core/clone-data';

type GraphOpener = (graphId: string, nodeId?: string) => void;
const noOperations: UiClickPlan = { version: 1, id: 'empty', name: '点击操作', steps: [] };

export function UiClickSteps({ project, component, pageId, commit, attachment, blocked, singleRoute, primary, prefix, onAddEvent, onOpenClickEvent, onOpenDefinition, onOpenEventGraph }: {
  project: Project; component: UiComponent; pageId: string; commit: Commit; attachment?: ReturnType<typeof uiButtonClickPlan>;
  blocked?: boolean; singleRoute?: boolean; primary?: ReactNode; prefix?: ReactNode; onAddEvent?: () => boolean;
  onOpenDefinition?: GraphOpener; onOpenEventGraph?: GraphOpener;
  onOpenClickEvent?: () => boolean;
}) {
  const mount = attachment?.mount, plan = attachment?.plan, planId = attachment?.planId;
  const [notice, setNotice] = useState('');
  const [expanded, setExpanded] = useState<string>();
  const surface = useRef<HTMLElement>(null);
  const editProblem = useMemo(() => uiClickStepsEditProblem(project, pageId, component.id), [project, pageId, component.id]);
  const appendProblem = useMemo(() => uiClickStepsAppendProblem(project, pageId, component.id), [project, pageId, component.id]);
  const problems = useMemo(() => plan ? uiClickPlanProblems(project, plan, { pageId, component }) : [], [project, plan, pageId, component]);
  const disabled = !!editProblem || !!blocked;
  const oldMountDisabled = mount?.enabled === false;
  const mountProblem = oldMountDisabled ? '旧操作已停用' : mount && !plan ? '原操作引用已失效' : undefined;
  const displayed = useMemo(() => {
    if (plan) return plan;
    if (mount || blocked) return;
    try {
      const action = uiLegacyClickPrimaryStep(project, component, 'primary_action');
      return { ...noOperations, steps: action ? [action] : [] };
    } catch { return; }
  }, [project, component, plan, mount, blocked]);
  const transact = (label: string, change: (draft: Project) => void, separate = true) => {
    if (disabled) return false;
    let applied = false;
    try {
      const result = commit(label, draft => {
        const target = uiPageComponents(draft, pageId).find(item => item.id === component.id);
        const current = target && uiButtonClickPlan(draft.ui, target);
        if (!target || current?.planId !== planId || current?.mount.id !== mount?.id || current?.mount.enabled !== mount?.enabled) throw new Error('当前按钮的点击操作已变化，请重试。');
        change(draft);
        applied = true;
      }, { separate });
      if (result === false || !applied) { setNotice('修改未应用。'); return false; }
      setNotice(''); return true;
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); return false; }
  };
  const change = (edit: (draft: UiClickPlan) => void, separate = true) => transact('修改按钮点击操作', draft => { updateUiButtonClickPlan(draft, pageId, component.id, edit, planId); }, separate);
  const add = (create: (id: string) => UiClickLeafStep, branch?: UiClickStepBranch, first?: boolean) => {
    const id = makeId('step');
    const applied = transact('添加点击操作', draft => commitUiClickStepsEdit(draft, work => {
      const next = appendUiButtonClickStep(work, pageId, component.id, create(id), branch, planId);
      if (first && !branch && next.steps.length > 1) updateUiButtonClickPlan(work, pageId, component.id, updated => { updated.steps.unshift(updated.steps.pop()!); }, next.id);
    }));
    if (applied) setExpanded(id);
    return applied;
  };
  const createModule = (implementation: UiActionModuleImplementation, branch?: UiClickStepBranch) => {
    const id = makeId('step');
    const applied = transact('新建并添加动作模块', draft => commitUiClickStepsEdit(draft, work => {
      const graphId = createUiActionModule(work, implementation);
      appendUiButtonClickStep(work, pageId, component.id, { id, kind: 'module', graphId }, branch, planId);
    }));
    if (applied) setExpanded(id);
    return applied;
  };
  const duplicate = (id: string, branch?: UiClickStepBranch) => {
    let copy: string | undefined;
    if (transact('复制点击操作', draft => { copy = duplicateUiButtonClickStep(draft, pageId, component.id, id, branch, planId); })) {
      setExpanded(copy);
      return copy;
    }
  };
  const remove = (id: string, branch?: UiClickStepBranch) => transact('删除点击操作', draft => { removeUiButtonClickStep(draft, pageId, component.id, id, branch, planId); });
  const clear = () => {
    if (!transact('清除旧点击操作', draft => commitUiClickStepsEdit(draft, work => {
      clearUiButtonClickOperations(work, pageId, component.id, planId);
      if (oldMountDisabled) setUiButtonClickPlanEnabled(work, pageId, component.id, true);
    }))) return;
    setExpanded(undefined);
    requestAnimationFrame(() => surface.current?.querySelector<HTMLButtonElement>('.ui-click-steps-add:not(:disabled)')?.focus({ preventScroll: true }));
  };
  const convertConfirmation = () => {
    let id: string | undefined;
    if (transact('转换旧确认操作', draft => { id = convertUiLegacyClickConfirmation(draft, pageId, component.id, planId).id; })) setExpanded(id);
  };
  const quickConfirm = !component.confirmBeforeClick && pageId !== defaultConfirmationPageId && !dataDialogTransferProblem(project, defaultConfirmationPageId)
    && uiClickDialogActions(project, defaultConfirmationPageId).some(action => action.role !== 'cancel')
    && !(plan && Array.from(uiClickPlanRows(plan)).some(step => step.kind === 'dialog'));
  const openConvertedGraph = onOpenEventGraph ?? onOpenDefinition;
  const conversionProblem = useMemo(() => plan?.steps.length ? uiClickStepsBlueprintProblem(project, pageId, component.id) : undefined, [project, pageId, component.id, plan]);
  const convert = () => {
    let result: ReturnType<typeof convertUiClickStepsToBlueprint> | undefined;
    if (transact('将点击操作转为事件图', draft => { result = convertUiClickStepsToBlueprint(draft, pageId, component.id, planId); }) && result) openConvertedGraph?.(result.graphId, result.nodeId);
  };
  return <section ref={surface} className="ui-click-steps" role="group" aria-label="点击操作" data-ui-click-steps={component.id} data-ui-click-plan={planId}>
    {(!displayed || mountProblem) && !singleRoute && !(primary && !prefix && !attachment && !component.confirmBeforeClick) && <header className="ui-click-steps-heading"><strong tabIndex={-1} data-ui-click-operations-heading>点击操作</strong>
      {!!plan?.steps.length && openConvertedGraph && !disabled && !oldMountDisabled && <button type="button" className="icon-button" aria-label="转为事件图蓝图"
        title={conversionProblem ?? '转为事件图蓝图'} disabled={!!conversionProblem} onClick={convert}><GitBranch size={14} aria-hidden="true" /></button>}
    </header>}
    {component.confirmBeforeClick && <UiConfirmBeforeClick {...{ project, component, pageId, disabled }} onConvert={convertConfirmation} />}
    {mountProblem && <div className="ui-click-steps-legacy-status" role="status"><span>{mountProblem}</span>
      {!disabled && <button type="button" className="icon-button" aria-label="清除旧点击操作" title="清除旧点击操作（可撤销）" onClick={clear}><Trash2 size={13} aria-hidden="true" /></button>}
    </div>}
    {problems.length > 0 && <div className="ui-click-steps-diagnostics" aria-label="点击操作诊断" role="status">
      {problems.slice(0, 3).map((problem, index) => <p key={index}>{problem.message}</p>)}{problems.length > 3 && <small>另有 {problems.length - 3} 项需要检查。</small>}
    </div>}
    {displayed && !mountProblem ? <>
      {prefix && <ol className="ui-click-steps-external" aria-label="先执行的点击逻辑">{prefix}</ol>}
      <UiActionSlotEditor {...{ project, component, pageId }} plan={displayed} step={uiActionSlotRoot(displayed)} label={prefix ? '随后执行' : '点击时'} disabled={disabled} onOpenDefinition={onOpenDefinition}
        extraMenuActions={[
          ...(onOpenClickEvent ? [{ label: '编辑点击事件图', run: onOpenClickEvent }] : []),
          ...(plan?.steps.length && openConvertedGraph && !oldMountDisabled ? [{ label: '转为事件图蓝图', disabled: !!conversionProblem, run: convert }] : []),
        ]} onChange={(next, separate = true) => transact('修改按钮点击动作', draft => {
        const steps = next ? [cloneData(next)] : [];
        for (const row of uiClickPlanRows({ steps })) if (row.kind === 'module' && (row.graphId === '@create:script' || row.graphId === '@create:blueprint')) row.graphId = createUiActionModule(draft, row.graphId === '@create:script' ? 'script' : 'blueprint');
        updateUiButtonActionSlot(draft, pageId, component.id, target => { target.steps = steps; }, planId);
      }, separate)} />
    </> : <UiClickStepsRows {...{ project, component, pageId, expanded, change, add, createModule, duplicate, remove, onOpenDefinition, quickConfirm, onAddEvent, primary, prefix }}
      disabled={disabled || oldMountDisabled} operationProblem={editProblem ?? mountProblem ?? appendProblem} plan={plan ?? noOperations} onExpand={setExpanded}
      empty={!primary && !prefix && !plan?.steps.length && !mountProblem && !blocked} />}
    {notice && <p className="ui-click-steps-notice" role="alert">{notice}</p>}
  </section>;
}
