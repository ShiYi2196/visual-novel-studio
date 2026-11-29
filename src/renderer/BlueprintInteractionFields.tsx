import { useMemo, useState } from 'react';
import { Pencil, RotateCcw } from 'lucide-react';
import type { BlueprintNode, BlueprintPin, BlueprintValue } from '../core/model';
import { dataDialogActions, defaultConfirmationPageId } from '../core/ui-confirmation';
import { uiClickDialogPageOptions } from '../core/ui-click-steps';
import { changedInteractionPorts, interactionBlueprintPins, interactionBlueprintProject } from '../core/blueprint-interaction';
import { uiPages } from '../core/ui-pages';
import { uiRepeatRow } from '../core/ui-repeat';
import { immutableAuthoringIndex } from './authoring-index';
import { BlueprintValueInput } from './BlueprintValueInput';
import { UiDesignColorField } from './UiDesignColorField';
import { IconButton } from './components';
import type { BlueprintFieldProps } from './BlueprintNodeFields';
import type { ClickPlanSourceProps } from './BlueprintClickPlanSource';
import { lazyWorkspace } from './lazy-workspace';

const DeferredPlanSource = lazyWorkspace('步骤预设内容', () => import('./BlueprintClickPlanSource').then(module => module.BlueprintClickPlanSource), 'overlay', props => props.onClose());

export function BlueprintClickPlanSourceButton(props: Omit<ClickPlanSourceProps, 'source' | 'onClose'>) {
  const [open, setOpen] = useState(false);
  const source = props.project.ui.clickPlans?.find(plan => plan.id === props.node.properties.planId && plan.reusable);
  if (!source) return null;
  return <><button type="button" className="text-button" onClick={() => setOpen(true)}><Pencil size={13} aria-hidden="true" />编辑预设内容…</button>
    {open && <DeferredPlanSource {...props} source={source} onClose={() => setOpen(false)} />}</>;
}

export function BlueprintInteractionFields({ project: original, graph, node, edit }: BlueprintFieldProps) {
  const project = useMemo(() => interactionBlueprintProject(original, { uiInstanceId: graph.uiInstanceId }), [original, graph.uiInstanceId]);
  const [pending, setPending] = useState<{ value: string; count: number; constants: number }>();
  const plan = node.type === 'runClickPlan', finish = node.type === 'finishDataDialog';
  const key = plan ? 'planId' : 'pageId', current = String(node.properties[key] || (plan ? '' : defaultConfirmationPageId));
  const label = plan ? '步骤预设' : '弹窗页面';
  const choices = plan ? (project.ui.clickPlans ?? []).filter(item => item.reusable) : uiClickDialogPageOptions(project);
  const actions = finish ? dataDialogActions(project, current) : [], actionId = String(node.properties.actionId ?? '');
  const change = (target: BlueprintNode, value: string) => {
    target.properties[key] = value;
    if (finish) {
      const options = dataDialogActions(project, value);
      if (!options.some(item => item.id === target.properties.actionId)) target.properties.actionId = (options.find(item => item.role === 'accept') ?? options[0])?.id ?? '';
    }
  };
  const confirm = (value: string) => { edit(target => change(target, value)); setPending(undefined); };
  const select = (value: string) => {
    const candidate = { ...node, properties: { ...node.properties } }; change(candidate, value);
    const pins = interactionBlueprintPins(candidate, project, graph) ?? [];
    const changed = changedInteractionPorts(node.pins, pins, plan ? project.ui.clickPlans?.find(item => item.id === current) : undefined, plan ? project.ui.clickPlans?.find(item => item.id === value) : undefined);
    const count = graph.links.filter(link => link.fromNodeId === node.id && changed.has(link.fromPinId) || link.toNodeId === node.id && changed.has(link.toPinId)).length;
    const constants = [...changed].filter(id => Object.hasOwn(node.properties, id)).length;
    if (count || constants) setPending({ value, count, constants }); else confirm(value);
  };
  return <>
    <label className="blueprint-inline-field"><span>{label}</span><select aria-label={`${node.name} · ${label}`} value={current} onChange={event => select(event.currentTarget.value)}><option value="" disabled>请选择{label}</option>{current && !choices.some(choice => choice.id === current) && <option value={current}>失效引用 · {current}</option>}{choices.map(choice => <option key={choice.id} value={choice.id}>{choice.name}</option>)}</select></label>
    {finish && <label className="blueprint-inline-field"><span>返回选项</span><select aria-label={`${node.name} · 返回选项`} value={actionId} onChange={event => { const value = event.currentTarget.value; edit(target => { target.properties.actionId = value; }); }}><option value="" disabled>请选择选项</option>{actionId && !actions.some(action => action.id === actionId) && <option value={actionId}>失效选项 · {actionId}</option>}{actions.map(action => <option key={action.id} value={action.id}>{action.label} · {action.id}</option>)}</select></label>}
    {pending && <div role="alertdialog" aria-label="确认更换调用接口"><p>目标端口不同，将移除 {pending.count} 条连线和 {pending.constants} 个固定值。此修改可撤销。</p><button type="button" onClick={() => confirm(pending.value)}>确认更换</button><button type="button" onClick={() => setPending(undefined)}>保留原配置</button></div>}
  </>;
}

export function BlueprintInteractionValue({ project: original, graph, node, pin, label, compact, edit }: BlueprintFieldProps & { pin: BlueprintPin; label: string; compact: boolean }) {
  const project = useMemo(() => interactionBlueprintProject(original, { uiInstanceId: graph.uiInstanceId }), [original, graph.uiInstanceId]);
  const port = node.type === 'runClickPlan' ? project.ui.clickPlans?.find(plan => plan.id === node.properties.planId)?.inputs?.find(item => 'arg_' + item.id === pin.id) : undefined;
  const explicit = Object.hasOwn(node.properties, pin.id), value = explicit ? node.properties[pin.id] : pin.defaultValue;
  const change = (value?: BlueprintValue) => edit(target => { if (value === undefined) delete target.properties[pin.id]; else target.properties[pin.id] = value; });
  const reset = explicit && <IconButton title={`${label} · 撤销固定值`} onClick={() => change()}><RotateCcw size={13} /></IconButton>;
  if (pin.dataType === 'list') return <div className="blueprint-reference-value"><small>{explicit ? '无效列表常量' : Array.isArray(port?.defaultValue) ? `预设默认列表 · ${port.defaultValue.length} 项` : '需要列表连线'}</small>{reset}</div>;
  if (port?.type === 'color') return <UiDesignColorField label={label} value={typeof value === 'string' ? value : ''} source={explicit ? undefined : value === undefined ? '未提供' : '预设默认值'} onChange={change} onReset={() => change()} canReset={explicit} />;
  if (port?.type === 'variable' || pin.dataType === 'ui') {
    const choices = port?.type === 'variable' ? project.variables : uiPages(project), current = typeof value === 'string' ? value : '';
    return <div className="blueprint-reference-value"><select aria-label={label} value={current} onChange={event => change(event.currentTarget.value)}><option value="">未选择</option>{current && !choices.some(item => item.id === current) && <option value={current}>失效引用 · {current}</option>}{choices.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>{reset}</div>;
  }
  const index = pin.dataType === 'component' ? immutableAuthoringIndex.ui(project) : undefined;
  const peers = index && (graph.uiPageId ? index.byPage.get(graph.uiPageId) ?? [] : index.all);
  const ids = peers && peers.filter(item => (port?.type === 'object' ? item.objectRoot : port?.type !== 'component' || !item.objectRoot) && !uiRepeatRow(peers, item)).map(item => item.id);
  return <div className="blueprint-reference-value"><BlueprintValueInput project={project} type={pin.dataType} label={label} compact={compact} componentIds={ids} value={value} onChange={change} />{reset}</div>;
}
