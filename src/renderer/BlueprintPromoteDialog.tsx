import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { blueprintMemberNameProblem } from '../core/blueprint-names';
import { blueprintNumericPresentation } from '../core/blueprint-presentation';
import { inputPromotionLimit, promotedInputNameProblem, type BlueprintInputSource } from '../core/blueprint-promote-input';
import { outputPromotionLimit, type BlueprintOutputSource } from '../core/blueprint-promote-output';
import { blueprintUsages } from '../core/blueprint-usages';
import type { BlueprintGraph, Project } from '../core/model';
import { BlueprintMemberType } from './BlueprintMembers';
import { IconButton } from './components';

type PromotionSource = BlueprintInputSource | BlueprintOutputSource;
export type BlueprintPromotionDraft = { choices: BlueprintInputSource[]; initial: BlueprintInputSource }
  | { choices: BlueprintOutputSource[]; initial: BlueprintOutputSource };

function outputLocation(source: BlueprintOutputSource) {
  if (!source.plan || source.problem) return '需手动接线';
  const { groups } = source.plan, first = groups[0][0];
  const count = groups.reduce((total, group) => total + group.length, 0);
  if (groups.length > 1) return `${count} 个出口，分 ${groups.length} 处写入`;
  if (source.plan.hasEarlyReturn) return count > 1 ? `${count} 个出口汇合，在返回前写入` : '提前返回之前';
  if (count > 1) return `${count} 个出口汇合${first.beforeReturn ? '，在返回前写入' : '后写入'}`;
  return first.beforeReturn ? '「结束并返回」之前' : `「${first.label}」之后`;
}

function outputHint(source: BlueprintOutputSource) {
  const plan = source.plan;
  if (!plan) return '';
  if (plan.hasEarlyReturn) {
    const normal = plan.groups.some(group => !group[0].beforeReturn);
    return `遇到提前返回时，先写入当前结果，再结束本次调用。${normal ? '正常走完的路线在末尾写入。' : ''}`;
  }
  return plan.hasLoop ? '经过循环时，等循环完成再写入。' : '';
}

function suggestedName(graph: BlueprintGraph, source: PromotionSource) {
  const name = source.label.trim();
  if (!('value' in source)) {
    const base = name && name.length <= 115 && !blueprintMemberNameProblem(name, []) ? name : '结果';
    if (!blueprintMemberNameProblem(base, graph.exposedOutputs)) return base;
    let suffix = 2;
    while (blueprintMemberNameProblem(base + suffix, graph.exposedOutputs)) suffix++;
    return base + suffix;
  }
  if (!promotedInputNameProblem(graph, name)) return name;
  const base = name.length < 115 && !promotedInputNameProblem({ ...graph, exposedInputs: [] }, name) ? name : '参数';
  let suffix = 2;
  while (promotedInputNameProblem(graph, base + suffix)) suffix++;
  return base + suffix;
}

export function BlueprintPromoteDialog({ project, graph, draft, onClose, onCreate }: {
  project: Project; graph: BlueprintGraph; draft: BlueprintPromotionDraft; onClose(): void;
  onCreate(source: PromotionSource, name: string): string | undefined;
}) {
  const dialog = useRef<HTMLDialogElement>(null), input = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState(draft.initial);
  const [name, setName] = useState(() => suggestedName(graph, source));
  const [error, setError] = useState('');
  const node = graph.nodes.find(item => item.id === source.nodeId);
  const usageCount = useMemo(() => blueprintUsages(project, graph.id).length, [project, graph.id]);
  const isInput = 'value' in source;
  const title = isInput ? '设为输入参数' : '设为输出结果';
  const problem = isInput ? inputPromotionLimit(graph, source) ?? promotedInputNameProblem(graph, name)
    : outputPromotionLimit(graph, source) ?? blueprintMemberNameProblem(name, graph.exposedOutputs);
  const unit = isInput && node && source.dataType === 'number' ? blueprintNumericPresentation(node, source.pinId).unit : undefined;
  const value = isInput ? source.value === '' ? '空文字' : typeof source.value === 'boolean' ? source.value ? '是' : '否' : String(source.value)
    : outputLocation(source);
  const literal = isInput && source.nodeType === 'literal';
  useEffect(() => {
    const element = dialog.current;
    element?.showModal(); input.current?.select();
    return () => element?.close();
  }, []);
  return createPortal(<dialog ref={dialog} className="blueprint-interface-dialog blueprint-promote-dialog" aria-label={title}
    onCancel={event => { event.preventDefault(); onClose(); }} onKeyDown={event => {
      event.stopPropagation();
      if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229) || ['F5', 'F6'].includes(event.key) || (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') event.preventDefault();
    }}><form onSubmit={event => { event.preventDefault(); if (!problem) setError(onCreate(source, name.trim()) ?? ''); }}>
    <header><h2>{title}</h2><IconButton title="关闭参数窗口" onClick={onClose}><X size={16} /></IconButton></header>
    <div className="blueprint-interface-dialog-body">
      <p>{isInput ? `调用「${graph.name}」时，可以单独调整这个值。` : `「${graph.name}」执行完成后，调用它的节点可以接出这个结果。`}</p>
      <label>要公开的值<select aria-label="要公开的值" value={source.pinId} disabled={draft.choices.length === 1} onChange={event => {
        const next = draft.choices.find(item => item.pinId === event.target.value);
        if (next) { setSource(next); setName(suggestedName(graph, next)); setError(''); }
      }}>{draft.choices.map(item => <option key={item.pinId} value={item.pinId}>{literal ? item.label : `${node?.name} · ${item.label}`}</option>)}</select></label>
      <div className="blueprint-promote-default"><BlueprintMemberType type={source.dataType} /><span>{isInput ? '默认值' : '写入位置'}</span><strong>{value}{unit && ` ${unit}`}</strong></div>
      <label>{isInput ? '参数名称' : '结果名称'}<input ref={input} autoFocus aria-label={isInput ? '输入参数名称' : '输出结果名称'} aria-invalid={!!problem} value={name} maxLength={120} placeholder={isInput ? '例如，加数、等待秒数' : '例如，总分、是否达标'} onChange={event => { setName(event.target.value); setError(''); }} /></label>
      {(problem || error) && <p className="blueprint-member-error" role="alert">{problem || error}</p>}
      {isInput ? <p className="muted">{usageCount ? `已有 ${usageCount} 处调用或绑定，未填写时沿用原值。` : '未填写时沿用原值。'}{literal ? `固定值节点会在原处变为「读取输入」，保留原有的 ${source.outgoing?.length ?? 0} 条连线。` : '自动添加「读取输入」并接线。断开这条线后，节点仍用原值。'}</p>
        : !source.problem && source.plan && <p className="muted">{usageCount ? `已有 ${usageCount} 处调用或绑定。` : ''}{outputHint(source)}{source.plan.groups.length > 1 ? '每条路线只写一次。' : '自动添加「写入输出」，保留原有数据线。'}计算使用写入时的变量值。</p>}
    </div>
    <footer><button type="button" className="small-button" onClick={onClose}>取消</button><button type="submit" className="primary" disabled={!!problem}>{literal ? '创建并替换' : '创建并接线'}</button></footer>
  </form></dialog>, document.body);
}
