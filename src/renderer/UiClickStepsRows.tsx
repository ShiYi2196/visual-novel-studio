import { useId, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Copy, GripVertical, Trash2 } from 'lucide-react';
import type { Project, UiComponent } from '../core/model';
import type { UiActionModuleImplementation } from '../core/ui-action-module';
import { findUiClickPlan, uiClickDialogActions, uiClickPlanRows, uiClickStepBranches, uiClickStepLabel } from '../core/ui-click-steps';
import { uiClickStepList, type UiClickStepBranch } from '../core/ui-click-steps-authoring';
import type { UiClickLeafStep, UiClickPlan, UiClickStep } from '../core/ui-interaction-stack-schema';
import { UiClickStepsMenu } from './UiClickStepsChoices';
import { UiClickStepFields } from './UiClickStepsFields';

type ChangePlan = (edit: (plan: UiClickPlan) => void, separate?: boolean) => boolean;
type Common = {
  project: Project; component: UiComponent; pageId: string; plan: UiClickPlan; disabled?: boolean;
  expanded: string | undefined; onExpand: (stepId?: string) => void; change: ChangePlan;
  add: (create: (id: string) => UiClickLeafStep, branch?: UiClickStepBranch, first?: boolean) => boolean;
  createModule: (implementation: UiActionModuleImplementation, branch?: UiClickStepBranch) => boolean;
  duplicate: (id: string, branch?: UiClickStepBranch) => string | undefined;
  remove: (id: string, branch?: UiClickStepBranch) => boolean;
  onOpenDefinition?: (graphId: string, nodeId?: string) => void;
};

function resultBranches(step: UiClickStep) {
  if (step.kind !== 'condition' && step.kind !== 'dialog') throw new Error('此步骤不支持分支。');
  return step;
}

function addBranch(step: UiClickStep, value: string | boolean): UiClickStep {
  const parent = resultBranches(step);
  if (parent.kind === 'condition' && typeof value === 'boolean') return { ...parent, branches: [...parent.branches ?? [], { value, steps: [] }] };
  if (parent.kind === 'dialog' && typeof value === 'string') return { ...parent, passActionId: undefined, branches: [...parent.branches ?? [], { value, steps: [] }] };
  throw new Error('分支值不符合此步骤的结果类型。');
}

function removeBranch(step: UiClickStep, value: string | boolean): UiClickStep {
  const parent = resultBranches(step);
  return parent.kind === 'condition' ? { ...parent, branches: parent.branches?.filter(branch => branch.value !== value) }
    : { ...parent, branches: parent.branches?.filter(branch => branch.value !== value) };
}

export function UiClickStepsRows({ branch, prefix, primary, empty, operationProblem, quickConfirm, onAddEvent, ...props }: Common & {
  branch?: UiClickStepBranch; prefix?: ReactNode; primary?: ReactNode; empty?: boolean; operationProblem?: string; quickConfirm?: boolean; onAddEvent?: () => boolean;
}) {
  const { project, component, pageId, plan, change, disabled, add, createModule, duplicate, remove } = props;
  const rows = uiClickStepList(plan, branch);
  const full = rows.length >= (branch ? 64 : 256);
  const dragging = useRef<string>(undefined), list = useRef<HTMLOListElement>(null), opener = useRef<HTMLDivElement>(null);
  const [drop, setDrop] = useState<{ id: string; after: boolean }>();
  const [announcement, setAnnouncement] = useState('');
  const [pendingRemoval, setPendingRemoval] = useState<string>();
  const inSameList = (event: React.DragEvent<HTMLLIElement>) => event.target instanceof Element && event.target.closest('[data-ui-click-list]') === list.current?.parentElement;
  const focusRow = (id?: string) => requestAnimationFrame(() => {
    const row = id ? list.current?.querySelector<HTMLElement>(`:scope > [data-ui-click-step-id="${CSS.escape(id)}"] > .ui-click-steps-row-head`) : undefined;
    const target = row?.querySelector<HTMLElement>('.ui-click-steps-grip:not(:disabled), .ui-click-steps-row-title');
    (target ?? opener.current?.querySelector<HTMLElement>('button:not(:disabled)'))?.focus({ preventScroll: true });
  });
  const reorder = (id: string, targetId: string, after: boolean) => {
    if (disabled || id === targetId) return;
    let position = -1;
    if (!change(draft => {
      const current = uiClickStepList(draft, branch);
      const sourceIndex = current.findIndex(step => step.id === id), targetIndex = current.findIndex(step => step.id === targetId);
      if (sourceIndex < 0 || targetIndex < 0) throw new Error('点击步骤已变化，请重试。');
      const index = targetIndex - Number(sourceIndex < targetIndex) + Number(after);
      if (index === sourceIndex) return;
      const [item] = current.splice(sourceIndex, 1); current.splice(index, 0, item); position = index;
    }, true) || position < 0) return;
    setAnnouncement(`已移到第 ${position + 1} 步`); focusRow(id);
  };
  const replace = (expected: UiClickStep, next: UiClickStep, separate = false) => !disabled && change(draft => {
    const current = uiClickStepList(draft, branch), index = current.findIndex(step => step.id === expected.id && step.kind === expected.kind);
    if (index < 0) throw new Error('点击步骤已变化，请重试。');
    current[index] = next;
  }, separate);
  const deleteRow = (id: string, index: number) => {
    if (disabled || !remove(id, branch)) return;
    if (props.expanded === id) props.onExpand(branch?.parentId);
    setPendingRemoval(undefined);
    focusRow((rows[index + 1] ?? rows[index - 1])?.id);
  };
  const compact = !branch && !prefix && !rows.length && (!primary || component.action !== 'blueprint' && component.action !== 'setPlayerPreference');
  return <div className="ui-click-steps-stack" data-ui-click-list={branch ? 'branch' : 'main'} data-compact-list={compact || undefined}>
    {(rows.length > 0 || prefix || primary) && <ol ref={list} className="ui-click-steps-rows" aria-label={branch ? '分支操作' : '操作列表'}>
      {prefix}{primary && <li className="ui-click-steps-primary">{primary}</li>}
      {rows.map((step, index) => {
        const branchSlots = uiClickStepBranches(step);
        const label = step.kind === 'plan' ? `旧步骤调用 · ${findUiClickPlan(project.ui, step.planId)?.name ?? '原引用不可用'}` : uiClickStepLabel(project, step);
        const title = `第 ${index + 1} 步 ${label}`;
        const includesPreset = Array.from(uiClickPlanRows({ steps: [step] })).some(row => row.kind === 'plan');
        const move = (offset: number) => { const next = rows[index + offset]; if (next) reorder(step.id, next.id, offset > 0); };
        return <li key={step.id} data-ui-click-step-id={step.id} data-ui-click-step-kind={step.kind} data-drop={drop?.id === step.id ? drop.after ? 'after' : 'before' : undefined}
          onDragOver={event => {
            if (disabled || !inSameList(event) || !dragging.current || dragging.current === step.id) return;
            event.stopPropagation(); event.preventDefault(); event.dataTransfer.dropEffect = 'move';
            const bounds = event.currentTarget.getBoundingClientRect(), after = event.clientY >= bounds.top + bounds.height / 2;
            setDrop(current => current?.id === step.id && current.after === after ? current : { id: step.id, after });
          }} onDrop={event => {
            if (disabled || !inSameList(event) || !dragging.current) return;
            event.stopPropagation(); event.preventDefault();
            const bounds = event.currentTarget.getBoundingClientRect();
            reorder(dragging.current, step.id, event.clientY >= bounds.top + bounds.height / 2);
            dragging.current = undefined; setDrop(undefined);
          }}>
          <UiClickStepRow {...{ ...props, step, index, title, label, move }} showSequence={rows.length > 1} onDragStart={event => {
            if (disabled) return;
            event.stopPropagation(); dragging.current = step.id; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', step.id);
          }} onDragEnd={event => { event.stopPropagation(); dragging.current = undefined; setDrop(undefined); }}
            inBranch={!!branch} parentStepId={branch?.parentId} update={(next, separate) => replace(step, next, separate)}
            onDuplicate={includesPreset ? undefined : () => { const copy = duplicate(step.id, branch); if (copy) focusRow(copy); }}
            duplicateProblem={full ? '已达到操作数量上限' : undefined}
            onDelete={() => branchSlots.some(slot => slot.steps.length) ? setPendingRemoval(step.id) : deleteRow(step.id, index)} />
          {pendingRemoval === step.id && <div className="ui-click-steps-notice" role="alertdialog" aria-label="删除含分支的步骤">
            <p>此操作也会删除下列分支步骤，可撤销。</p>
            <div className="ui-click-steps-tools"><button type="button" className="text-button" onClick={() => setPendingRemoval(undefined)}>保留步骤</button><button type="button" className="small-button" onClick={() => deleteRow(step.id, index)}>删除步骤与分支</button></div>
          </div>}
        </li>;
      })}
    </ol>}
    {empty && <span className="ui-click-steps-empty">无操作</span>}
    <span className="ui-click-steps-announcement" aria-live="polite">{announcement}</span>
    {(!disabled || onAddEvent) && (!full || onAddEvent) && <div ref={opener} data-ui-click-add-step><UiClickStepsMenu {...{ project, component, pageId, onAddEvent }} quickConfirm={!branch && quickConfirm}
      operationProblem={operationProblem ?? (disabled ? '这些操作不可编辑。' : full ? '已达到操作数量上限。' : undefined)}
      onAdd={(factory, first) => add(factory, branch, first)} onCreate={implementation => createModule(implementation, branch)} /></div>}
  </div>;
}

function UiClickStepRow({ project, component, pageId, plan, step, index, title, label, showSequence, move, onDragStart, onDragEnd, inBranch, parentStepId, expanded, onExpand, update, onDelete, onDuplicate, duplicateProblem, change, add, createModule, duplicate, remove, onOpenDefinition, disabled }: Common & {
  step: UiClickStep; index: number; title: string; label: string; showSequence: boolean; move: (offset: number) => void; inBranch: boolean; parentStepId?: string;
  onDragStart: React.DragEventHandler<HTMLButtonElement>; onDragEnd: React.DragEventHandler<HTMLButtonElement>;
  update: (step: UiClickStep, separate?: boolean) => boolean; onDelete: () => void; onDuplicate?: () => void; duplicateProblem?: string;
}) {
  const bodyId = useId(), isOpen = expanded === step.id || !inBranch && uiClickStepBranches(step).some(slot => slot.steps.some(child => child.id === expanded));
  const caption = <span>{showSequence ? `${index + 1}. ` : ''}{label}</span>;
  return <>
    <div className="ui-click-steps-row-head" data-sequence={showSequence || undefined}>
      {showSequence && <button type="button" className="icon-button ui-click-steps-grip" disabled={disabled} draggable={!disabled} aria-label={`排序第 ${index + 1} 步`} title="拖动调整同级顺序（也可用上下方向键）" onDragStart={onDragStart} onDragEnd={onDragEnd}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.keyCode === 229 || !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
          event.preventDefault(); event.stopPropagation(); move(event.key === 'ArrowDown' ? 1 : -1);
        }}><GripVertical size={13} aria-hidden="true" /></button>}
      {step.kind === 'stop' ? <span className="ui-click-steps-row-caption">{caption}</span> : <button type="button" className="ui-click-steps-row-title" aria-label={`编辑${title}`} title={label} aria-expanded={isOpen} aria-controls={isOpen ? bodyId : undefined} onClick={() => onExpand(isOpen ? parentStepId : step.id)}>
        {caption}<ChevronDown size={12} aria-hidden="true" />
      </button>}
      <span className="ui-click-steps-row-tools">
        {(showSequence || step.enabled === false) && <input type="checkbox" data-ui-click-step-enabled aria-label={`启用${title}`} title={step.enabled === false ? '启用操作' : '停用操作'} disabled={disabled} checked={step.enabled !== false}
          onChange={event => update({ ...step, enabled: event.currentTarget.checked ? undefined : false }, true)} />}
        {onDuplicate && <button type="button" className="icon-button" disabled={disabled || !!duplicateProblem} aria-label={`复制${title}`} title={duplicateProblem ?? '复制操作'} onClick={onDuplicate}><Copy size={13} aria-hidden="true" /></button>}
        <button type="button" className="icon-button" disabled={disabled} aria-label={`删除${title}`} title="删除此操作" onClick={onDelete}><Trash2 size={13} aria-hidden="true" /></button>
      </span>
    </div>
    {step.kind !== 'stop' && isOpen && <fieldset id={bodyId} className="ui-click-steps-row-detail" disabled={disabled}>
      <UiClickStepFields {...{ project, component, pageId, plan, step, onOpenDefinition }} onChange={update} />
      {!inBranch && (step.kind === 'condition' || step.kind === 'dialog') && <UiClickStepBranches {...{ project, component, pageId, plan, expanded, onExpand, step, update, change, add, createModule, duplicate, remove, onOpenDefinition, disabled }} />}
    </fieldset>}
  </>;
}

function UiClickStepBranches({ project, step, update, ...props }: Common & { step: UiClickStep; update: (step: UiClickStep, separate?: boolean) => boolean }) {
  const [selected, setSelected] = useState(''), [pending, setPending] = useState<string>();
  const branches = uiClickStepBranches(step);
  const choices = step.kind === 'condition' ? [{ value: true, label: '条件成立' }, { value: false, label: '条件不成立' }]
    : step.kind === 'dialog' ? uiClickDialogActions(project, step.pageId).map(action => ({ value: action.id, label: action.label })) : [];
  const remaining = choices.filter(choice => !branches.some(branch => branch.value === choice.value));
  const picked = remaining.find(choice => String(choice.value) === selected) ?? remaining[0];
  const deleteBranch = (value: string | boolean) => {
    if (!update(removeBranch(step, value), true)) return;
    props.onExpand(step.id);
    setPending(undefined);
  };
  return <div className="ui-click-steps-branches" role="group" aria-label="结果分支">
    {branches.length > 0 && <><strong>结果分支</strong><small className="muted">未配置的结果会中止。</small></>}
    {branches.map(branch => {
      const key = String(branch.value), heading = choices.find(choice => choice.value === branch.value)?.label ?? `${key}（结果已失效）`;
      return <section className="ui-click-steps-branch" key={key} data-ui-click-branch={key} aria-label={`${heading}分支`}>
        <div className="ui-click-steps-branch-head"><strong>{heading}</strong><button type="button" className="icon-button" aria-label={`删除${heading}分支`} title="删除分支" onClick={() => {
          if (branch.steps.length) setPending(key); else deleteBranch(branch.value);
        }}><Trash2 size={13} aria-hidden="true" /></button></div>
        {pending === key && <div className="ui-click-steps-notice" role="alertdialog" aria-label="删除结果分支">
          <p>将删除此分支的 {branch.steps.length} 个步骤，可撤销。</p>
          <div className="ui-click-steps-tools"><button type="button" className="text-button" onClick={() => setPending(undefined)}>取消</button><button type="button" className="small-button" onClick={() => deleteBranch(branch.value)}>删除分支</button></div>
        </div>}
        <UiClickStepsRows {...{ ...props, project }} branch={{ parentId: step.id, value: branch.value }} />
      </section>;
    })}
    {picked && <div className="ui-click-steps-branch-add">
      <select aria-label="选择要处理的结果" title="选择要处理的结果" value={String(picked.value)} onChange={event => setSelected(event.currentTarget.value)}>{remaining.map(choice => <option key={String(choice.value)} value={String(choice.value)}>{choice.label}</option>)}</select>
      <button type="button" className="text-button" onClick={() => { if (update(addBranch(step, picked.value), true)) setSelected(''); }}>添加结果分支</button>
    </div>}
  </div>;
}
