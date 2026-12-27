import { cloneData } from "../core/project-mutation";
import { GraphResourceOptions } from './GraphResourceOptions';
import { projectGraphs, withProjectGraphs } from '../core/project-resources';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import type { BlueprintGraph, BlueprintPin, Project, StageAction } from '../core/model';
import { availablePerformanceBlueprints, blueprintFromPerformance, blueprintGroup, exposePerformanceInputs, performanceInputs } from '../core/blueprint-authoring';
import { planQuickPerformance, quickPerformanceCommand, type QuickPerformancePlan, type QuickPerformanceScope } from '../core/quick-performance';
import type { TextSourceLocation } from '../core/text-script';
import { BlueprintCallFields, BlueprintParameterValue } from './BlueprintCallFields';
import { ActionEditor } from './Inspector';
import { stageActionCatalog } from '../core/stage-action-catalog';
import { authorableActions } from './editor';
import { Field } from './components';
import type { AssetUrl } from './StageEditor';
import './performance-tools.css';

export function EncapsulatePerformance({ project, actions, assetUrl, onClose, onCreate, timeline = false }: { project: Project; actions: StageAction[]; assetUrl: AssetUrl; onClose: () => void; onCreate: (graph: BlueprintGraph, group: string) => void; timeline?: boolean }) {
  const graph = useMemo(() => blueprintFromPerformance(project, actions), [project, actions]);
  const [name, setName] = useState(actions.some(action => action.kind === 'chapter') ? '章节入场' : '新的演出');
  const [group, setGroup] = useState('演出');
  const [parameters, setParameters] = useState(() => {
    const names = new Map<string, number>();
    return performanceInputs(graph).filter(input => !timeline || (input.pinId !== 'wait' && graph.nodes.find(node => node.id === input.nodeId)?.type !== 'delay')).map(input => { const count = (names.get(input.name) ?? 0) + 1; names.set(input.name, count); return { ...input, name: input.name + (count > 1 ? ` ${count}` : ''), enabled: true }; });
  });
  const [error, setError] = useState('');
  const create = () => {
    try {
      if (!name.trim()) throw new Error('请填写蓝图名称。');
      const next = cloneData(graph); next.name = name.trim();
      for (const input of parameters) {
        const node = next.nodes.find(node => node.id === input.nodeId);
        if (node) node.properties[input.pinId] = input.defaultValue;
      }
      exposePerformanceInputs(next, parameters.filter(input => input.enabled));
      onCreate(next, group);
    } catch (error) { setError(error instanceof Error ? error.message : String(error)); }
  };
  return createPortal(<div className="modal-backdrop" onKeyDown={event => { event.stopPropagation(); if (event.key === 'Escape') onClose(); }}><section className="performance-dialog" role="dialog" aria-modal="true" aria-label="封装演出为蓝图"><header><strong>封装演出为蓝图</strong><button className="icon-button" aria-label="关闭封装" onClick={onClose}><X size={17} /></button></header><div className="performance-dialog-body"><div className="field-row"><Field label="蓝图名称"><input aria-label="蓝图名称" autoFocus maxLength={120} value={name} onChange={event => setName(event.target.value)} /></Field><Field label="资源分组" hint="使用 / 嵌套分组，与资源管理器文件夹同步。"><input aria-label="资源分组" list="performance-groups" value={group} onChange={event => setGroup(event.target.value)} placeholder="演出 / 章节 / 入场" /><datalist id="performance-groups">{[...new Set(projectGraphs(project).map(graph => blueprintGroup(project, graph.id)).filter(Boolean))].map(path => <option key={path} value={path} />)}</datalist></Field></div><p>已选 {actions.length} 个演出。勾选的参数可在每次调用时单独填写，未填写时使用下方默认值。</p><div className="performance-parameters">{parameters.map((parameter, index) => {
    const parameterGraph = cloneData(graph); exposePerformanceInputs(parameterGraph, [{ ...parameter, name: '参数' }]);
    const pin: BlueprintPin = { ...parameterGraph.exposedInputs[0], name: parameter.name };
    return <div className="performance-parameter" key={`${parameter.nodeId}/${parameter.pinId}`}><label><input type="checkbox" aria-label={`公开${parameter.name}`} checked={parameter.enabled} onChange={event => setParameters(current => current.map((input, i) => i === index ? { ...input, enabled: event.target.checked } : input))} />公开输入</label><input aria-label={`输入名称 ${index + 1}`} maxLength={120} value={parameter.name} disabled={!parameter.enabled} onChange={event => setParameters(current => current.map((input, i) => i === index ? { ...input, name: event.target.value } : input))} /><BlueprintParameterValue project={project} graph={parameterGraph} pin={pin} value={parameter.defaultValue} assetUrl={assetUrl} label={`${parameter.name}默认值`} onChange={value => setParameters(current => current.map((input, i) => i === index ? { ...input, defaultValue: value } : input))} /></div>;
  })}</div>{!parameters.length && <p>这组演出保留完整设置；可进入蓝图继续修改或添加输入。</p>}{error && <p role="alert" className="performance-error">{error}</p>}</div><footer><button onClick={onClose}>取消</button><button className="primary" onClick={create}>封装并替换选中演出</button></footer></section></div>, document.body);
}

export interface PerformanceScopeChoice { key: string; label: string; scope: QuickPerformanceScope }

export function QuickPerformance({ project, source, sourceMap, scopes, initialScope, blocked, assetUrl, onClose, onApply }: {
  project: Project;
  source: string;
  sourceMap: readonly TextSourceLocation[];
  scopes: readonly PerformanceScopeChoice[];
  initialScope: string;
  blocked?: boolean;
  assetUrl: AssetUrl;
  onClose: () => void;
  onApply: (plan: QuickPerformancePlan, graph?: BlueprintGraph) => false | void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  const graphs = useMemo(() => availablePerformanceBlueprints(project), [project]);
  const callableGraphs = useMemo(() => graphs.filter(graph => !graph.native && graph.kind !== 'ui'), [graphs]);
  const choices = useMemo(() => withProjectGraphs({ ...project }, callableGraphs), [project, callableGraphs]);
  const actionCatalog = useMemo(() => stageActionCatalog(choices), [choices]);
  const actionChoices = useMemo(() => authorableActions.filter(([kind]) => actionCatalog.has(kind)), [actionCatalog]);
  const [scopeKey, setScopeKey] = useState(initialScope);
  const [advanced, setAdvanced] = useState(false);
  const [includeNarration, setIncludeNarration] = useState(false);
  const [action, setAction] = useState<StageAction>(() => actionCatalog.get('show')!());
  const [error, setError] = useState('');
  const scope = scopes.find(item => item.key === scopeKey) ?? scopes[0];
  const plan = useMemo(() => blocked ? undefined : planQuickPerformance(project, source, sourceMap, scope.scope, advanced ? { kind: 'custom', action, includeNarration } : { kind: 'speakerPortrait' }), [project, source, sourceMap, scope, advanced, action, includeNarration, blocked]);
  const affected = plan?.targets.length ?? 0;
  const graph = advanced && action.kind === 'blueprint' ? callableGraphs.find(graph => graph.id === action.blueprintId) : undefined;
  const apply = () => {
    if (!plan || !affected) return;
    try { setError(''); onApply(plan, graph); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); }
  };
  return createPortal(<dialog ref={dialog} className="performance-dialog compact quick-performance-dialog" aria-label="快捷演出" onCancel={event => { event.preventDefault(); onClose(); }} onKeyDown={event => {
    event.stopPropagation();
    if (['F5', 'F6'].includes(event.key) || (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') event.preventDefault();
  }}>
      <header><strong>快捷演出</strong><button type="button" className="icon-button" aria-label="关闭快捷演出" onClick={onClose}><X size={17} /></button></header>
      <div className="performance-dialog-body quick-performance-body">
        <Field label="添加范围"><select autoFocus aria-label="添加范围" value={scope.key} onChange={event => { setError(''); setScopeKey(event.target.value); }}>{scopes.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}</select></Field>
        {!advanced && <div className="quick-performance-recipe"><strong>显示发言人的立绘</strong><p>为有可用默认立绘的发言句添加 <code>@显示角色</code>，跟随发言人、默认表情和站位。跳过旁白和已有角色演出的台词。</p></div>}
        <details className="quick-performance-advanced" onToggle={event => { setError(''); setAdvanced(event.currentTarget.open); }}>
          <summary>高级：批量添加其他演出</summary>
          {advanced && <>
          <Field label="演出类型"><select aria-label="批量演出类型" value={action.kind} onChange={event => { const next = actionCatalog.get(event.target.value as StageAction['kind'])?.(); if (next) setAction(next); }}>{actionChoices.map(([kind, name]) => <option key={kind} value={kind}>{name}</option>)}</select></Field>
          {action.kind === 'blueprint' ? <>
            <Field label="蓝图 / 时间轴预设"><select aria-label="批量演出蓝图" value={action.blueprintId} onChange={event => setAction({ kind: 'blueprint', blueprintId: event.target.value })}><GraphResourceOptions project={project} graphs={callableGraphs} paths /></select></Field>
            <BlueprintCallFields project={choices} graph={graph} inputs={action.inputs} onChange={inputs => setAction({ ...action, inputs })} assetUrl={assetUrl} />
          </> : <ActionEditor project={choices} action={action} onChange={setAction} assetUrl={assetUrl} />}
          <label className="performance-narration"><input type="checkbox" disabled={action.kind === 'show' && !action.characterId} checked={includeNarration && !(action.kind === 'show' && !action.characterId)} onChange={event => setIncludeNarration(event.target.checked)} />包含旁白</label>
          </>}
        </details>
        {blocked && <p role="alert" className="performance-error">剧本有未完成或无效的指令，请修正后再添加演出。</p>}
        {plan && <section className="quick-performance-preview" aria-label="添加预览">
          <strong role="status">{affected ? `将为 ${affected} 句台词添加演出` : '没有需要添加演出的台词'}</strong>
          {Object.values(plan.skipped).some(Boolean) && <p>跳过：{[plan.skipped.narration ? `${plan.skipped.narration} 句旁白` : '', plan.skipped.noPortrait ? `${plan.skipped.noPortrait} 句无可用立绘` : '', plan.skipped.existing ? `${plan.skipped.existing} 句已有演出` : '', plan.skipped.unmapped ? `${plan.skipped.unmapped} 句无法定位` : ''].filter(Boolean).join('、')}。</p>}
          {!!affected && <><code className="quick-performance-command">{quickPerformanceCommand(project, plan)}</code><ul>{plan.targets.slice(0, 8).map(target => <li key={`${target.nodeId}/${target.line.id}`} title={`${target.nodeName} · ${target.speaker}：${target.line.text}`}><small>{target.nodeName}</small><span>{target.speaker}：{target.line.text || '（空白台词）'}</span></li>)}</ul>{affected > 8 && <p>另有 {affected - 8} 句未列出。</p>}</>}
        </section>}
        {error && <p role="alert" className="performance-error">{error}</p>}
      </div>
      <footer><button type="button" onClick={onClose}>取消</button><button type="button" className="primary" disabled={!affected || advanced && action.kind === 'blueprint' && !graph} onClick={apply}>添加到 {affected} 句台词</button></footer>
  </dialog>, document.body);
}
