import { useMemo, useState } from 'react';
import { Link2, Pencil, Trash2, Unlink2 } from 'lucide-react';
import type { BlueprintGraph, BlueprintNode, BlueprintValue, Project } from '../core/model';
import { blueprintOutputLabel, defaultBlueprintValue } from '../core/blueprint';
import { timelineInputDestinations, timelineInputNameProblem, timelinePinGroup, timelineVariableActions, type TimelineParameterSource } from '../core/timeline-parameter-browser';
import { BlueprintInlineValue } from './BlueprintNodeFields';
import { BlueprintParameterValue } from './BlueprintCallFields';
import { TimelineParameterBrowser } from './TimelineParameterBrowser';
import { ParameterNameInput } from './ParameterNameInput';
import { TimelineVariableTarget, type TimelineVariableAction } from './TimelineVariableLabel';
import type { AssetUrl } from './StageEditor';

interface InputProps {
  project: Project; graph: BlueprintGraph; assetUrl: AssetUrl;
  onDefault: (id: string, value: BlueprintValue) => void; onRename: (id: string, name: string) => void;
}

export function TimelinePublicParameters({ project, graph, assetUrl, onDefault, onRename, onRemove }: InputProps & { onRemove: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const items = useMemo(() => {
    if (!open) return [];
    const byInput = timelineInputDestinations(graph);
    return graph.exposedInputs.map(pin => {
      const targets = (byInput.get(pin.id) ?? []).map(target => target.name);
      return { id: pin.id, name: pin.name, group: timelinePinGroup(pin), source: 'public' as const, pin, targets, keywords: targets.join(' ') };
    });
  }, [graph, open]);
  return <details className="timeline-resource-parameters" onToggle={event => { if (event.currentTarget === event.target) setOpen(event.currentTarget.open); }}>
    <summary title="每次调用时间轴时可单独给这些变量传值">时间轴变量{graph.exposedInputs.length ? ` · ${graph.exposedInputs.length}` : ''}</summary>
    {!graph.exposedInputs.length ? <p className="muted">此时间轴还没有变量。</p> : open && <TimelineParameterBrowser scope="timeline" items={items} render={({ pin, targets }) => <div key={pin.id} className="timeline-public-parameter">
      <div className="timeline-parameter-row-heading"><ParameterNameInput label={'变量名称 ' + pin.name} value={pin.name} problem={name => timelineInputNameProblem(name, pin.id, graph.exposedInputs)} onCommit={name => onRename(pin.id, name)} />
        <button type="button" className="icon-button danger-text" title="移除时间轴变量，关联的片段保留当前默认值" aria-label={'移除变量 ' + pin.name} onClick={() => onRemove(pin.id)}><Trash2 size={14} /></button></div>
      <small className="timeline-parameter-origin">默认值</small><div className="timeline-parameter-default"><BlueprintParameterValue project={project} graph={graph} pin={pin} value={pin.defaultValue ?? defaultBlueprintValue(pin.dataType)} assetUrl={assetUrl} onChange={value => onDefault(pin.id, value)} /></div>
      {targets.length > 1 ? <details className="timeline-parameter-destinations"><summary>关联 {targets.length} 项</summary><ul>{targets.map((name, index) => <li key={index}>{name}</li>)}</ul></details>
      : <small className="timeline-parameter-destinations">{targets.length ? `关联：${targets[0]}` : '未关联片段'}</small>}
    </div>} />}
  </details>;
}

export function TimelineNodeParameters({ project, graph, node, assetUrl, edit, onDefault, onRename, onExpose, onDisconnect, onBlueprint }: InputProps & {
  node: BlueprintNode; edit: (change: (node: BlueprintNode) => void) => void; onExpose: (pinId: string) => void;
  onDisconnect: (pinId: string) => void; onBlueprint: () => void;
}) {
  const [open, setOpen] = useState(false), [renaming, setRenaming] = useState<string>();
  const items = useMemo(() => !open ? [] : node.pins.filter(pin => pin.direction === 'input' && pin.dataType !== 'exec' && !['wait', 'layer'].includes(pin.id)).map(pin => {
    const link = graph.links.find(item => item.toNodeId === node.id && item.toPinId === pin.id);
    const reader = link && graph.nodes.find(item => item.id === link.fromNodeId);
    const input = reader?.type === 'getInput' ? graph.exposedInputs.find(item => item.id === reader.properties.inputId) : undefined;
    const source: TimelineParameterSource = input ? 'public' : link ? 'computed' : 'local';
    const argument = node.type === 'callFunction' && pin.id.startsWith('arg_');
    const localOrigin = argument ? (Object.hasOwn(node.properties, pin.id) ? '本次调用值' : '沿用调用默认值') : '片段值';
    const origin = input ? `时间轴变量 · ${input.name}` : reader && link ? `只读 · ${blueprintOutputLabel(project, graph, reader, link.fromPinId)}` : link ? '只读 · 缺失来源' : localOrigin;
    return { id: pin.id, name: pin.name, group: timelinePinGroup(pin), source, input, pin, origin, isVariable: argument, keywords: origin };
  }), [project, graph, node, open]);
  return <details className="timeline-clip-parameters" onToggle={event => { if (event.currentTarget === event.target) setOpen(event.currentTarget.open); }}><summary>变量</summary>
    {open && <TimelineParameterBrowser items={items} render={({ pin, input, source, origin }) => {
      const action: TimelineVariableAction = { scope: 'timeline', disabled: source !== 'local', label: input ? `已关联变量：${input.name}` : source === 'computed' ? '由蓝图连线控制' : undefined, run: () => onExpose(pin.id) };
      return <TimelineVariableTarget key={pin.id} fieldKey={pin.id} action={action}><div className="timeline-parameter" data-parameter-key={pin.id}>
      <div className="timeline-parameter-row-heading"><span>{pin.name}</span><small className="timeline-parameter-origin" data-source={source}>{origin}</small></div>
      {input ? <fieldset className="timeline-parameter-default"><legend className="timeline-parameter-origin" title="未单独赋值的调用使用此值">默认值</legend><BlueprintParameterValue project={project} graph={graph} pin={input} value={input.defaultValue ?? defaultBlueprintValue(input.dataType)} assetUrl={assetUrl} onChange={value => onDefault(input.id, value)} /></fieldset>
        : source === 'computed' ? <button type="button" className="text-button" onClick={onBlueprint}>查看蓝图连线</button> : <BlueprintInlineValue project={project} graph={graph} node={node} pin={pin} edit={edit} />}
      <div className="timeline-parameter-row-actions">{input ? <>
        <button type="button" className="text-button" title={'重命名时间轴变量 ' + input.name} aria-expanded={renaming === pin.id} onClick={() => setRenaming(previous => previous === pin.id ? undefined : pin.id)}><Pencil size={12} />改名</button>
        <button type="button" className="text-button" title="改回片段值，保留当前默认值。没有其他属性使用时，同时移除这个时间轴变量。" onClick={() => { setRenaming(undefined); onDisconnect(pin.id); }}><Unlink2 size={12} />解除关联</button>
      </> : source === 'local' && <button type="button" className="text-button" title="每次调用此时间轴时可单独设置这个值" onClick={action.run}><Link2 size={12} />{timelineVariableActions.timeline}</button>}</div>
      {input && renaming === pin.id && <ParameterNameInput value={input.name} label="重命名时间轴变量" autoFocus problem={name => timelineInputNameProblem(name, input.id, graph.exposedInputs)} onCommit={name => { onRename(input.id, name); setRenaming(undefined); }} />}
    </div></TimelineVariableTarget>;
    }} />}
  </details>;
}
