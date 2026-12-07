import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, ChevronDown, ChevronRight, GitBranch, GripVertical, MoreHorizontal, Plus } from 'lucide-react';
import { blueprintCatalog, blueprintInputSource, blueprintNodeSummary, blueprintTypesCompatible, type BlueprintNodeType } from '../core/blueprint';
import type { BlueprintGraph, BlueprintNode, Project } from '../core/model';
import { uiPageInterface } from '../core/ui-page-interface';
import { uiEventExecPins, uiPageEventEntries, uiPageEventList, type UiEventList, type UiPageEventPhase } from '../core/ui-page-event-list';
import { appendUiPageEventOperation, duplicateUiPageEventOperation, moveUiPageEventOperation, removeUiPageEventOperation, setUiPageEventValueSource, uiEventNodeRemovalProblem, uiEventSwapProblem, uiPageEventOperationChoices, updateUiPageEventNode, type UiEventEditTarget } from '../core/ui-page-event-authoring';
import { BlueprintInlineValue, BlueprintNodeFields } from './BlueprintNodeFields';
import { NodePicker } from './NodePicker';
import { ParameterContextMenu, type ParameterMenuAction } from './ParameterContextMenu';
import { UiPropertyGroup } from './UiPropertyGroup';
import type { Commit } from './editor';
import './ui-page-event-list.css';

interface Props {
  project: Project; pageId: string; commit: Commit; disabled?: boolean;
  onOpenGraph: (graphId: string, nodeId?: string) => void;
  onPageEvent: (phase: UiPageEventPhase) => void;
  onLocateComponent?: (id: string) => void;
}
interface RouteProps extends Props {
  graph: BlueprintGraph; target: UiEventEditTarget; phase: UiPageEventPhase;
  run: (label: string, edit: (draft: Project) => void, separate?: boolean) => boolean;
}

function AddOperation({ add, disabled, label = '添加操作' }: { add: (type: BlueprintNodeType) => void; disabled?: boolean; label?: string }) {
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  const button = useRef<HTMLButtonElement>(null);
  const close = () => { setMenu(undefined); button.current?.focus({ preventScroll: true }); };
  return <><button ref={button} type="button" className="text-button ui-event-add" aria-label={label} disabled={disabled} onClick={event => {
    const bounds = event.currentTarget.getBoundingClientRect(); setMenu({ x: bounds.left, y: bounds.bottom });
  }}><Plus size={13} />添加操作</button>{menu && createPortal(<NodePicker {...menu} title="添加页面操作" ariaLabel="添加页面操作" onClose={close} items={uiPageEventOperationChoices().map(choice => ({ id: choice.type, name: choice.name, hint: choice.hint, category: choice.category, choose: () => add(choice.type) }))} />, document.body)}</>;
}

function NodeParameters({ node, ...props }: RouteProps & { node: BlueprintNode }) {
  const { project, graph, target, run, onOpenGraph, onLocateComponent } = props;
  const edit = (change: (node: BlueprintNode) => void) => run('修改页面事件参数', draft => updateUiPageEventNode(draft, target, node.id, change));
  return <div className="ui-event-parameters">
    <BlueprintNodeFields {...{ project, graph, node, edit }} surface="inspector" />
    {node.pins.filter(pin => pin.direction === 'input' && pin.dataType !== 'exec' && (node.type !== 'setUiProperty' || pin.id === 'componentId')).map(pin => {
      const link = graph.links.find(link => link.toNodeId === node.id && link.toPinId === pin.id);
      const source = link && graph.nodes.find(node => node.id === link.fromNodeId);
      const sourceLabel = blueprintInputSource(project, graph, node.id, pin.id)?.label ?? '失效来源';
      const sources = [
        ...project.variables.filter(variable => blueprintTypesCompatible(variable.type, pin.dataType)).map(variable => ({ key: 'parameter:' + variable.id, kind: 'parameter' as const, id: variable.id, name: '参数 · ' + variable.name })),
        ...(uiPageInterface(project, target.pageId)?.inputs ?? []).filter(input => blueprintTypesCompatible(input.dataType, pin.dataType)).map(input => ({ key: 'pageInput:' + input.id, kind: 'pageInput' as const, id: input.id, name: '页面输入 · ' + input.name })),
      ];
      const selected = source?.type === 'getVariable' && (!source.properties.scope || ['project', 'player'].includes(String(source.properties.scope))) ? 'parameter:' + source.properties.variableId : source?.type === 'getPageInput' ? 'pageInput:' + source.properties.parameterId : undefined;
      return <div className="ui-event-parameter" key={pin.id}>
        <span className="ui-event-parameter-label">{pin.name}</span>
        <div className="ui-event-parameter-value">
          {link ? <button type="button" className="text-button ui-event-value-link" title={sourceLabel} onClick={() => onOpenGraph(graph.id, source?.id ?? node.id)}>来自：{sourceLabel}<ArrowUpRight size={12} /></button>
            : <BlueprintInlineValue {...{ project, graph, node, pin, edit, onLocateComponent }} />}
          {(sources.length > 0 || link) && <select className="ui-event-source" aria-label={`${node.name} · ${pin.name}来源`} title="选择固定值、作品参数或页面输入" value={link ? sources.some(item => item.key === selected) ? selected : '@linked' : ''} onChange={event => {
            const selected = sources.find(source => source.key === event.currentTarget.value);
            run('修改页面事件数据来源', draft => setUiPageEventValueSource(draft, target, node.id, pin.id, selected), true);
          }}><option value="">固定值</option>{link && !sources.some(item => item.key === selected) && <option value="@linked">事件图接线</option>}{sources.map(source => <option key={source.key} value={source.key}>{source.name}</option>)}</select>}
        </div>
      </div>;
    })}
  </div>;
}

function OperationRow({ node, list, index, ...props }: RouteProps & { node: BlueprintNode; list: UiEventList; index: number }) {
  const { project, graph, target, onOpenGraph, disabled, run } = props;
  const [open, setOpen] = useState(false), [menu, setMenu] = useState<{ x: number; y: number }>();
  const menuButton = useRef<HTMLButtonElement>(null);
  const row = list.rows[index], before = list.rows[index - 1], after = list.rows[index + 1];
  const move = (direction: number) => {
    const first = direction < 0 ? before?.node : node, second = direction < 0 ? node : after?.node;
    if (first && second) run('调整页面操作顺序', draft => moveUiPageEventOperation(draft, target, first.id, second.id), true);
  };
  const upward = !before || before.reference || uiEventSwapProblem(graph, before.node, node);
  const downward = !after || after.reference || uiEventSwapProblem(graph, node, after.node);
  const actions: ParameterMenuAction[] = [
    { label: '在事件图中定位', run: () => onOpenGraph(graph.id, node.id) },
    { label: '复制操作', disabled: disabled || !!row.reference || uiEventExecPins(node, 'output').length !== 1, run: () => run('复制页面操作', draft => duplicateUiPageEventOperation(draft, target, node.id), true) },
    { label: '上移', disabled: disabled || !!upward, run: () => move(-1) },
    { label: '下移', disabled: disabled || !!downward, run: () => move(1) },
    { label: '删除操作', danger: true, separator: true, disabled: disabled || !!row.reference || !!uiEventNodeRemovalProblem(graph, node), run: () => run('删除页面操作', draft => removeUiPageEventOperation(draft, target, node.id), true) },
  ];
  const title = blueprintCatalog[node.type].name;
  return <div className="ui-event-operation" data-event-operation={node.id} data-event-type={node.type}>
    <div className="ui-event-operation-head">
      <button type="button" className="icon-button ui-event-grip" aria-label={`移动${title}`} title="拖动到相邻操作调整顺序；也可使用上下方向键" disabled={disabled || !!row.reference || !!upward && !!downward} draggable={!disabled && !row.reference && (!upward || !downward)} onDragStart={event => { event.stopPropagation(); event.dataTransfer.setData('application/x-vns-page-event', JSON.stringify({ graph: graph.id, node: node.id, entry: target.entryId })); }} onKeyDown={event => {
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') { event.preventDefault(); event.stopPropagation(); if (event.key === 'ArrowUp' ? !upward : !downward) move(event.key === 'ArrowUp' ? -1 : 1); }
      }}><GripVertical size={12} /></button>
      <button type="button" className="ui-event-operation-toggle" aria-expanded={open} onClick={() => setOpen(!open)} aria-label={`${open ? '收起' : '展开'}${title}`}>
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}<span><strong>{title}</strong><small title={blueprintNodeSummary(project, graph, node)}>{row.reference ?? blueprintNodeSummary(project, graph, node)}</small></span>
      </button>
      <button type="button" className="icon-button" aria-label={`定位${title}节点`} title="在事件图中定位" onClick={() => onOpenGraph(graph.id, node.id)}><ArrowUpRight size={13} /></button>
      <button ref={menuButton} type="button" className="icon-button" aria-label={`${title}更多操作`} aria-expanded={!!menu} onClick={event => { const bounds = event.currentTarget.getBoundingClientRect(); setMenu({ x: bounds.right, y: bounds.bottom }); }}><MoreHorizontal size={13} /></button>
    </div>
    {menu && <ParameterContextMenu {...menu} label={`${title}更多操作`} actions={actions} close={() => { setMenu(undefined); menuButton.current?.focus({ preventScroll: true }); }} />}
    {open && (row.reference ? <p className="ui-page-help">{row.reference}，在事件图中编辑完整连接。</p> : <fieldset disabled={disabled} className="ui-event-parameters-fieldset"><NodeParameters {...props} node={node} /></fieldset>)}
    {row.branches.map(branch => <details key={branch.label} className="ui-event-branch" open><summary>{branch.label}</summary><OperationList {...props} list={branch.list} /></details>)}
  </div>;
}

function OperationList({ list, ...props }: RouteProps & { list: UiEventList }) {
  const { graph, target, phase, disabled, run } = props;
  return <div className="ui-event-operation-list">
    {list.rows.map((row, index) => <div key={row.node.id} onDragOver={event => { if (!disabled && event.dataTransfer.types.includes('application/x-vns-page-event')) event.preventDefault(); }} onDrop={event => {
      if (disabled) return;
      event.preventDefault(); event.stopPropagation();
      try {
        const source = JSON.parse(event.dataTransfer.getData('application/x-vns-page-event')) as { graph: string; node: string; entry: string };
        if (source.graph !== graph.id || source.entry !== target.entryId) return;
        const sourceIndex = list.rows.findIndex(row => row.node.id === source.node);
        if (Math.abs(sourceIndex - index) !== 1) return;
        const first = list.rows[Math.min(sourceIndex, index)].node.id, second = list.rows[Math.max(sourceIndex, index)].node.id;
        run('调整页面操作顺序', draft => moveUiPageEventOperation(draft, target, first, second), true);
      } catch { return; }
    }}><OperationRow {...props} list={list} node={row.node} index={index} /></div>)}
    {list.tail && <AddOperation disabled={disabled} add={type => run('添加页面操作', draft => { appendUiPageEventOperation(draft, target.pageId, phase, type, { ...target, port: list.tail! }); }, true)} />}
  </div>;
}

function EventSection({ phase, label, run, ...props }: Props & { phase: UiPageEventPhase; label: string; run: RouteProps['run'] }) {
  const entries = useMemo(() => uiPageEventEntries(props.project, props.pageId, phase), [props.project, props.pageId, phase]);
  return <details className="ui-page-event-section" data-page-event-phase={phase} open={phase === 'show' || entries.length > 0}>
    <summary><span>{label}</span><button type="button" className="text-button ui-event-phase-link" disabled={props.disabled} aria-label={'编辑' + label + '事件'} title={'打开' + label + '事件图'} onClick={event => { event.preventDefault(); event.stopPropagation(); props.onPageEvent(phase); }}><ArrowUpRight size={12} />事件图</button><small>{entries.length ? entries.length + ' 个入口' : '无操作'}</small></summary>
    <div className="ui-page-event-section-body">
      {entries.map(({ graph, node, editable }) => <div key={graph.id + ':' + node?.id} className="ui-page-event-entry">
        {(entries.length > 1 || !editable) && <div className="ui-event-entry-source"><span>{graph.name}</span>{!editable && <small>继承 / 共用</small>}</div>}
        {node && !graph.script && !graph.native ? <OperationList {...props} graph={graph} phase={phase} target={{ pageId: props.pageId, graphId: graph.id, entryId: node.id }} list={uiPageEventList(graph, node.id)} run={run} disabled={props.disabled || !editable} />
          : <button type="button" className="text-button" onClick={() => props.onOpenGraph(graph.id)}>打开 {graph.name}<ArrowUpRight size={12} /></button>}
      </div>)}
      {!entries.some(entry => entry.editable) && <AddOperation label={`为本页${label}添加操作`} disabled={props.disabled} add={type => run('添加页面事件操作', draft => { appendUiPageEventOperation(draft, props.pageId, phase, type); }, true)} />}
    </div>
  </details>;
}

export function UiPageEventList(props: Props) {
  const [notice, setNotice] = useState('');
  const run: RouteProps['run'] = (label, edit, separate = false) => {
    if (props.disabled) return false;
    try { setNotice(''); return props.commit(label, edit, { separate }) !== false; }
    catch (error) { setNotice(error instanceof Error ? error.message : String(error)); return false; }
  };
  return <UiPropertyGroup id="page-events" title="页面事件" icon={<GitBranch size={15} />} defaultOpen searchKeywords={['显示时', '创建时', '请求关闭时', '关闭完成时', '背景音乐', '播放音频', '条件分支', '事件图']}>
    <div className="ui-page-event-list">
      <EventSection {...props} run={run} phase="show" label="显示时" />
      <EventSection {...props} run={run} phase="closeRequested" label="请求关闭时" />
      <EventSection {...props} run={run} phase="closed" label="关闭完成时" />
      <details className="ui-page-secondary"><summary>创建与焦点事件</summary>
        <EventSection {...props} run={run} phase="created" label="创建时" />
        <EventSection {...props} run={run} phase="focusGained" label="获得焦点时" />
        <EventSection {...props} run={run} phase="focusLost" label="失去焦点时" />
      </details>
      {notice && <p role="alert" className="ui-page-help">{notice}</p>}
    </div>
  </UiPropertyGroup>;
}
