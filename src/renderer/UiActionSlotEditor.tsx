import { useRef, useState, type CSSProperties, type DragEventHandler } from 'react';
import { ChevronDown, ChevronRight, GitBranch, GripVertical, Layers, MoreHorizontal } from 'lucide-react';
import { uiPage } from '../core/ui-pages';
import { makeId, type Project, type UiComponent } from '../core/model';
import { cloneData } from '../core/clone-data';
import { uiActionSlotReplacement, uiActionTerminates } from '../core/ui-action-slot-authoring';
import { uiClickDialogActions, uiClickDialogPassAction, uiClickPlanRows, uiClickStepLabel } from '../core/ui-click-steps';
import { uiClickStepValues, type UiClickPlan, type UiClickStep } from '../core/ui-interaction-stack-schema';
import { uiValueSourceAtoms } from '../core/ui-value-stack-schema';
import { clickStepDialogPages, stepForDialog, stepLiteral, UiClickStepsMenu } from './UiClickStepsChoices';
import { UiClickStepFields } from './UiClickStepsFields';
import { ParameterContextMenu, type ParameterMenuAction } from './ParameterContextMenu';
import './ui-action-slots.css';

type Props = {
  project: Project; component: UiComponent; pageId: string; plan: UiClickPlan; step?: UiClickStep; label: string; disabled?: boolean; depth?: number;
  onChange: (step: UiClickStep | undefined, separate?: boolean) => boolean;
  onOpenDefinition?: (graphId: string, nodeId?: string) => void;
  extraMenuActions?: ParameterMenuAction[];
  sequenceItem?: {
    index: number; count: number; onMove: (direction: number) => void; onCopy: () => void; onRemove: () => void;
    onDragStart: DragEventHandler<HTMLButtonElement>; onDragEnd: DragEventHandler<HTMLButtonElement>;
  };
};

function copyAction(step: UiClickStep): UiClickStep {
  const copy = cloneData(step), rows = [...uiClickPlanRows({ steps: [copy] })], ids = new Map(rows.map(row => [row.id, makeId('step')]));
  for (const row of rows) {
    row.id = ids.get(row.id)!;
    for (const [, value] of uiClickStepValues(row)) for (const atom of uiValueSourceAtoms(value.base)) if (atom.kind === 'stepOutput' && ids.has(atom.stepId)) atom.stepId = ids.get(atom.stepId)!;
  }
  return copy;
}

export function UiActionSlotEditor(props: Props) {
  const { project, component, pageId, plan, step, label, disabled, onChange, onOpenDefinition, depth = 0, sequenceItem, extraMenuActions = [] } = props;
  const [open, setOpen] = useState(true), [pending, setPending] = useState<{ before: string; next: UiClickStep }>();
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  const menuButton = useRef<HTMLButtonElement>(null);
  const dragging = useRef<string>(undefined);
  const caption = !step || step.kind === 'noop' ? '无操作' : step.kind === 'condition' ? '条件分支' : step.kind === 'dialog' ? uiPage(project, step.pageId)?.name ?? '缺失界面' : step.kind === 'module' || step.kind === 'blueprint' ? project.blueprints.find(graph => graph.id === step.graphId)?.name ?? '缺失功能' : step.kind === 'animation' ? '播放界面动画' : step.kind === 'setVariable' ? '修改参数' : uiClickStepLabel(project, step).replace(/^执行系统操作 · /, '');
  const inactive = step?.enabled === false;
  const hasBody = !!step && !['noop', 'stop'].includes(step.kind) && !(step.kind === 'builtin' && !['start', 'setPlayerPreference'].includes(step.action));
  const put = (next: UiClickStep) => {
    const previous = step?.id.startsWith('@') ? { ...step, id: makeId('step') } : step;
    const selected = uiActionSlotReplacement(previous, next);
    if (previous && previous.kind !== 'noop' && selected === next && JSON.stringify(previous) !== JSON.stringify(next)) {
      setPending({ before: JSON.stringify(step), next }); return true;
    }
    setOpen(true); return onChange(selected, true);
  };
  const choose = (create: (id: string) => UiClickStep) => put(create(makeId('step')));
  const child = (value: UiClickStep | undefined, childLabel: string, change: Props['onChange'], item?: Props['sequenceItem']) => <UiActionSlotEditor {...props} key={value?.id ?? childLabel} step={value} label={childLabel} depth={depth + 1} onChange={change} sequenceItem={item} extraMenuActions={undefined} />;
  const groupValue = (steps: UiClickStep[]): UiClickStep | undefined => steps.length > 1 ? { id: '@root', kind: 'sequence', steps } : steps[0];
  const setBranch = (value: string | boolean, next?: UiClickStep, separate = true) => {
    if (!step || step.kind !== 'condition' && step.kind !== 'dialog') return false;
    if (step.kind === 'condition' && typeof value === 'boolean') return onChange({ ...step, branches: [true, false].map(branchValue => ({ value: branchValue, steps: branchValue === value ? next ? [next] : [] : step.branches?.find(branch => branch.value === branchValue)?.steps ?? (branchValue ? [] : [{ id: makeId('step'), kind: 'stop' }]) })) }, separate);
    if (step.kind === 'dialog' && typeof value === 'string') {
      const pass = uiClickDialogPassAction(project, step.pageId, step.passActionId);
      const actions = uiClickDialogActions(project, step.pageId);
      const old = step.branches ?? actions.map(action => ({ value: action.id, steps: action.id === pass ? [] : [{ id: makeId('step'), kind: 'stop' as const }] }));
      const branches = old.some(branch => branch.value === value) ? old.map(branch => branch.value === value ? { ...branch, steps: next ? [next] : [] } : branch) : [...old, { value, steps: next ? [next] : [] }];
      return onChange({ ...step, passActionId: undefined, branches }, separate);
    }
    return false;
  };
  const sequenceChange = (change: (steps: UiClickStep[]) => void, separate = true) => {
    if (step?.kind !== 'sequence') return false;
    const steps = cloneData(step.steps); change(steps); return onChange({ ...step, id: step.id === '@root' ? makeId('step') : step.id, steps }, separate);
  };
  const move = (id: string, destination: number) => sequenceChange(rows => {
    const from = rows.findIndex(row => row.id === id);
    if (from < 0) throw new Error('操作顺序已变化。');
    const target = Math.max(0, Math.min(rows.length - 1, destination));
    rows.splice(target, 0, rows.splice(from, 1)[0]);
  });
  const branchChoices = step?.kind === 'condition' ? [{ value: true, label: '满足时' }, { value: false, label: '不满足时' }]
    : step?.kind === 'dialog' ? [...uiClickDialogActions(project, step.pageId).map(action => ({ value: action.id, label: `为「${action.label}」执行` })), ...step.branches?.filter(branch => !uiClickDialogActions(project, step.pageId).some(action => action.id === branch.value)).map(branch => ({ value: branch.value, label: '失效结果 · ' + branch.value })) ?? []] : [];
  const branchDefault = (value: boolean | string): UiClickStep | undefined => {
    if (step?.kind !== 'condition' && step?.kind !== 'dialog') return;
    const found = step.branches?.find(branch => branch.value === value);
    if (found) return groupValue(found.steps);
    const stops = step.branches?.length || (step.kind === 'condition' ? value === false : value !== uiClickDialogPassAction(project, step.pageId, step.passActionId));
    return stops ? { id: '@empty-' + value, kind: 'stop' } : undefined;
  };
  const menuActions: ParameterMenuAction[] = [
    ...extraMenuActions,
    ...(inactive && step ? [{ label: '恢复执行', run: () => onChange({ ...step, enabled: undefined }, true) }] : []),
    ...(sequenceItem ? [
      { label: '复制操作', run: sequenceItem.onCopy },
      { label: '上移', disabled: sequenceItem.index === 0, run: () => sequenceItem.onMove(-1) },
      { label: '下移', disabled: sequenceItem.index === sequenceItem.count - 1, run: () => sequenceItem.onMove(1) },
      { label: '删除操作', danger: true, separator: true, run: sequenceItem.onRemove },
    ] : step && step.kind !== 'noop' && !inactive ? [{ label: '清空动作', run: () => put({ id: makeId('step'), kind: 'noop' }) }] : []),
  ];
  const ActionIcon = step?.kind === 'condition' ? GitBranch : step?.kind === 'sequence' ? Layers : undefined;
  return <div className="ui-action-slot" style={{ '--ui-action-depth': depth } as CSSProperties} data-action-slot={step?.id ?? 'empty'} data-action-kind={step?.kind ?? 'noop'} data-depth={depth} data-sequence-item={!!sequenceItem || undefined} data-action-inactive={inactive || undefined}>
    <div className="ui-action-slot-head" data-ui-click-operations-heading={depth === 0 || undefined}>
      <span className="ui-action-slot-label">
        {sequenceItem && <button type="button" className="icon-button ui-action-sequence-grip" disabled={disabled} draggable={!disabled} aria-label={`移动${label}`} title="拖动排序；上下方向键也可调整" onDragStart={sequenceItem.onDragStart} onDragEnd={sequenceItem.onDragEnd} onKeyDown={event => {
          if (['ArrowUp', 'ArrowDown'].includes(event.key)) { event.preventDefault(); event.stopPropagation(); sequenceItem.onMove(event.key === 'ArrowUp' ? -1 : 1); }
        }}><GripVertical size={12} /></button>}
        {hasBody && <button type="button" className="icon-button ui-action-slot-fold" aria-label={`${open ? '收起' : '展开'}${label}`} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}</button>}
        <span title={label}>{sequenceItem ? sequenceItem.index + 1 : label}</span>
      </span>
      <div className="ui-action-slot-control">
        <UiClickStepsMenu {...{ project, component, pageId }} caption={caption} icon={ActionIcon && <ActionIcon size={13} aria-hidden="true" />} label={`选择${label}动作`} operationProblem={disabled ? '当前操作不可编辑。' : inactive ? '旧项已停用，可在更多菜单中恢复或删除。' : undefined} onAdd={choose} onCreate={kind => put({ id: makeId('step'), kind: 'module', graphId: '@create:' + kind })} />
        {menuActions.length > 0 && <button ref={menuButton} type="button" className="icon-button ui-action-slot-more" disabled={disabled} aria-label={`${label}更多操作`} aria-haspopup="menu" aria-expanded={!!menu} title="更多操作" onClick={event => {
          const bounds = event.currentTarget.getBoundingClientRect(); setMenu({ x: bounds.right, y: bounds.bottom });
        }}><MoreHorizontal size={13} /></button>}
      </div>
    </div>
    {menu && !disabled && <ParameterContextMenu {...menu} label={`${label}更多操作`} actions={menuActions} close={() => { setMenu(undefined); menuButton.current?.focus({ preventScroll: true }); }} />}
    {inactive && <small className="ui-action-inactive-note">旧项已停用</small>}
    {pending && <div role="alertdialog" aria-label="替换动作" className="ui-click-steps-notice"><p>替换当前动作及其配置？可撤销。</p><button type="button" className="text-button" onClick={() => setPending(undefined)}>取消</button><button type="button" className="small-button" disabled={disabled || pending.before !== JSON.stringify(step)} onClick={() => { if (onChange(pending.next, true)) { setPending(undefined); setOpen(true); } }}>替换动作</button></div>}
    {step && open && hasBody && <fieldset className="ui-action-slot-body" disabled={disabled || inactive}>
      {step.kind === 'condition' && <label className="ui-click-steps-field"><span>判断来源</span><select aria-label="判断来源" value={step.kind} onChange={event => {
        if (event.currentTarget.value === 'dialog') {
          const page = clickStepDialogPages(project, pageId)[0]; if (!page || step.kind !== 'condition') return;
          const branches = uiClickDialogActions(project, page.id).map(action => ({ value: action.id, steps: cloneData((action.role === 'accept' || action.role === 'cancel' ? step.branches?.find(branch => branch.value === (action.role === 'accept'))?.steps : undefined) ?? (action.role === 'accept' ? [] : [{ id: makeId('step'), kind: 'stop' as const }])) }));
          put({ ...stepForDialog(project, page.id, step.id), branches, passActionId: undefined });
        }
      }}><option value="condition">参数条件</option><option value="dialog" disabled={!clickStepDialogPages(project, pageId).length}>询问弹窗并等待结果</option></select></label>}
      <UiClickStepFields {...{ project, component, pageId, plan, step, onOpenDefinition }} slot onChange={onChange} />
      {branchChoices.map(branch => <div className="ui-action-slot-branch" key={String(branch.value)} data-action-branch={String(branch.value)}>{child(branchDefault(branch.value), branch.label, (next, separate) => setBranch(branch.value, next, separate))}</div>)}
      {step.kind === 'sequence' && <div className="ui-action-sequence" role="group" aria-label={`${label}顺序操作`}>
        {step.steps.map((item, index) => <div key={item.id} className="ui-action-sequence-item" data-sequence-id={item.id} onDragOver={event => { if (dragging.current) event.preventDefault(); }} onDrop={event => { if (dragging.current) { event.preventDefault(); event.stopPropagation(); move(dragging.current, index); dragging.current = undefined; } }}>
          {child(item, `第${index + 1}项`, (next, separate) => sequenceChange(rows => { rows[index] = next ?? { id: item.id, kind: 'noop' }; }, separate), {
            index, count: step.steps.length, onMove: direction => move(item.id, index + direction),
            onCopy: () => sequenceChange(rows => { rows.splice(index + 1, 0, copyAction(item)); }),
            onRemove: () => sequenceChange(rows => { rows.splice(index, 1); }),
            onDragStart: event => { event.stopPropagation(); dragging.current = item.id; event.dataTransfer.setData('text/plain', item.id); },
            onDragEnd: () => { dragging.current = undefined; },
          })}
          {step.steps.slice(0, index).some(uiActionTerminates) && <small role="status" className="ui-action-unreachable">前面已结束流程，此项不会执行。</small>}
        </div>)}
        <button type="button" className="text-button" disabled={step.steps.length >= 256} onClick={() => sequenceChange(rows => { rows.push({ id: makeId('step'), kind: 'noop' }); })}>＋ 添加操作</button>
      </div>}
    </fieldset>}
  </div>;
}
