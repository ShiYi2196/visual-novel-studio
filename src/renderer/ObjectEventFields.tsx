import { useEffect, useRef, useState } from 'react';
import type { ObjectEventLocation } from '../core/blueprint-trace';
import { errorMessage } from '../core/error-message';
import type { BlueprintGraph, Project, StoryLine } from '../core/model';
import { bindObjectEvent, objectEventLabel, unbindObjectEvent } from '../core/object-event';
import { isObjectEventAction, type ObjectEventAction } from '../core/object-event-actions';
import { actionTiming } from '../core/performance-timing';
import { projectGraphs } from '../core/project-resources';
import { sameProjectValue } from '../core/project-history';
import { objectEventBlueprintCandidate, storyEventBlueprintProblem } from '../core/story-event-blueprint';
import type { StoryEventStarter } from '../core/story-event-starter';
import type { Commit } from './editor';
import { GraphResourceOptions } from './GraphResourceOptions';
import type { AssetUrl } from './StageEditor';
import { eventInputEdit, StoryEventInputs, type EventInputs } from './StoryEventInputs';
import { StoryEventStarterFields } from './StoryEventStarterFields';

type Props = {
  project: Project; nodeId: string; line: StoryLine; commit: Commit; openBlueprint: (id: string) => void;
  busy?: boolean; index?: number; assetUrl?: AssetUrl;
};

type PendingBinding = {
  graph: BlueprintGraph; inputs?: EventInputs; expected: ObjectEventAction; speakerId?: string;
};

export type ObjectEventReveal = ObjectEventLocation & { consumed: () => void };

export function ObjectEventDetails(props: Props & { index: number; reveal?: ObjectEventReveal }) {
  const [open, setOpen] = useState(false);
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const target = details.current, request = props.reveal;
    if (!target || !request) return;
    target.open = true;
    setOpen(true);
    const frame = requestAnimationFrame(() => {
      target.querySelector('summary')?.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'center' });
      request.consumed();
    });
    return () => cancelAnimationFrame(frame);
  }, [props.reveal]);
  const action = props.line.actions[props.index];
  if (!isObjectEventAction(action)) return null;
  const graphId = action.afterBlueprintId;
  return <details ref={details} className="interaction-blueprint" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>对象事件{graphId && ` · ${projectGraphs(props.project).find(graph => graph.id === graphId)?.name ?? '蓝图已缺失'}`}</summary>
    {open && <ObjectEventFields {...props} />}
  </details>;
}

export function ObjectEventFields(props: Props) {
  const { project, line, busy, index } = props;
  const [selected, setSelected] = useState<number>();
  const commands = line.actions.flatMap((action, position) => isObjectEventAction(action) && (index === undefined || position === index)
    ? [{ action, position, label: objectEventLabel(project, line, action, position) }] : []);
  const command = commands.find(item => item.position === selected) ?? commands.find(item => item.action.afterBlueprintId) ?? commands[0];
  if (!command) return <p>先用「角色」显示立绘，或在本句添加图片、文字等对象指令，再为它设置自动执行的蓝图。</p>;
  return <div className="object-event-fields" role="group" aria-label="对象事件设置">
    {index === undefined && <label>本句指令<select value={command.position} disabled={busy} onChange={event => setSelected(Number(event.target.value))}>
      {commands.map(item => <option key={item.position} value={item.position}>{item.position + 1}. {item.label}{item.action.afterBlueprintId ? ' · 已绑定' : ''}</option>)}
    </select></label>}
    <ObjectEventBinding key={`${line.id}/${command.position}`} {...props} {...command} select={() => setSelected(command.position)} />
  </div>;
}

function ObjectEventBinding({ project, nodeId, line, commit, openBlueprint, busy, assetUrl, action, position, label, select }: Props & {
  action: ObjectEventAction; position: number; label: string; select: () => void;
}) {
  const [error, setError] = useState('');
  const [pending, setPending] = useState<PendingBinding>();
  const [creating, setCreating] = useState<{ expected: ObjectEventAction; speakerId?: string }>();
  const starterButton = useRef<HTMLButtonElement>(null);
  const cancelStarter = () => {
    setCreating(undefined);
    setError('');
    requestAnimationFrame(() => starterButton.current?.focus());
  };
  const wait = actionTiming(action).wait || action.kind === 'visual' && action.transitionWait;
  const graphs = projectGraphs(project);
  const bound = graphs.find(graph => graph.id === action.afterBlueprintId);
  const graph = pending?.graph ?? bound;
  const inputs = pending ? pending.inputs : action.afterBlueprintInputs;
  const stale = pending && (!sameProjectValue(action, pending.expected) || line.speakerId !== pending.speakerId
    || !sameProjectValue(graphs.find(item => item.id === pending.graph.id)?.exposedInputs, pending.graph.exposedInputs));
  const problem = stale ? '指令或蓝图参数已改变，请取消后重新选择。' : graph ? storyEventBlueprintProblem(project, graph, inputs)
    : action.afterBlueprintId ? '蓝图已缺失，请重新选择或解除绑定。' : undefined;
  const change = (graphId?: string, values?: EventInputs, editingInputs = false, starter?: StoryEventStarter) => {
    const request = { nodeId, lineId: line.id, index: position, expected: action, expectedSpeakerId: line.speakerId };
    try {
      let created = '';
      const target = graphs.find(item => item.id === graphId);
      const inputEdit = editingInputs && target ? eventInputEdit(target, action.afterBlueprintInputs, values) : undefined;
      const title = inputEdit?.label ?? (graphId === '' ? '解除对象事件' : graphId ? '绑定对象事件' : '新建并绑定对象事件');
      const result = commit(title, draft => {
        if (graphId === '') unbindObjectEvent(draft, request);
        else created = bindObjectEvent(draft, { ...request, graphId, inputs: values, expectedPins: target?.exposedInputs, starter });
      }, { separate: !!pending || (inputEdit?.separate ?? true) });
      if (result === false) return setError('未应用修改，请先完成当前编辑。');
      select();
      setPending(undefined);
      setCreating(undefined);
      setError('');
      if (graphId === undefined && created && !starter) openBlueprint(created);
    } catch (cause) { setError(errorMessage(cause)); }
  };
  const edit = (target: BlueprintGraph, values?: EventInputs) => {
    setError('');
    if (pending || storyEventBlueprintProblem(project, target, values)) {
      setPending({ graph: target, inputs: values, expected: action, speakerId: line.speakerId });
    } else change(target.id, values, bound === target);
  };
  if (creating) {
    const changed = !sameProjectValue(action, creating.expected) || line.speakerId !== creating.speakerId;
    return <>
      {changed ? <><p role="alert">指令已改变，请重新选择。</p><button type="button" className="small-button" onClick={cancelStarter}>取消创建</button></>
        : <StoryEventStarterFields project={project} disabled={busy} create={starter => change(undefined, undefined, false, starter)}
          cancel={cancelStarter} />}
      {error && <p role="alert">{error}</p>}
    </>;
  }
  return <>
    <label>执行蓝图<select value={graph?.id ?? action.afterBlueprintId ?? ''} disabled={busy || !!pending} onChange={event => {
      const target = graphs.find(item => item.id === event.target.value);
      if (target) edit(target);
    }}>
      <option value="" disabled>选择已有蓝图</option>
      {action.afterBlueprintId && !bound && <option disabled value={action.afterBlueprintId}>蓝图已缺失</option>}
      <GraphResourceOptions project={project} graphs={graphs.filter(item => item === bound || objectEventBlueprintCandidate(item))} paths />
    </select></label>
    {graph && <StoryEventInputs key={graph.id} project={project} graph={graph} inputs={inputs} onChange={values => edit(graph, values)} assetUrl={assetUrl} speakerId={line.speakerId} disabled={busy || stale} />}
    {pending ? <div className="module-action-row">
      <button type="button" className="small-button" disabled={busy || !!problem} onClick={() => change(pending.graph.id, pending.inputs, pending.graph.id === bound?.id)}>{pending.graph.id === bound?.id ? '应用参数' : '确认绑定'}</button>
      <button type="button" className="small-button" disabled={busy} onClick={() => { setPending(undefined); setError(''); }}>取消</button>
      <span>尚未应用</span>
    </div> : <div className="module-action-row">
      {bound && <button type="button" className="small-button" disabled={busy} onClick={() => openBlueprint(bound.id)}>编辑蓝图</button>}
      {action.afterBlueprintId ? <button type="button" className="small-button" disabled={busy} onClick={() => change('')}>解除绑定</button>
        : <><button ref={starterButton} type="button" className="small-button" disabled={busy} onClick={() => { setCreating({ expected: action, speakerId: line.speakerId }); setError(''); }}>从示例创建</button>
          <button type="button" className="small-button" disabled={busy} onClick={() => change()}>新建并绑定蓝图</button></>}
    </div>}
    {(error || problem) && <p role="alert">{error || problem}</p>}
    <p>{label}后，{wait ? '按指令设置等待，再执行蓝图。' : '立即执行蓝图，动画可同时播放。'}</p>
  </>;
}
