import { useMemo, useRef, useState } from 'react';
import { errorMessage } from '../core/error-message';
import { insertInteractionBlueprint, interactionBlueprintCall, interactionBlueprintOtherUses, separateInteractionBlueprint, updateInteractionBlueprintInputs } from '../core/interaction-blueprint';
import type { BlueprintGraph, InteractionHotspot, Project } from '../core/model';
import { sameProjectValue } from '../core/project-history';
import { projectGraphs } from '../core/project-resources';
import { objectEventBlueprintCandidate, storyEventBlueprintProblem } from '../core/story-event-blueprint';
import type { StoryEventStarter } from '../core/story-event-starter';
import type { Commit } from './editor';
import { GraphResourceOptions } from './GraphResourceOptions';
import type { AssetUrl } from './StageEditor';
import { StoryEventInputs, type EventInputs } from './StoryEventInputs';
import { StoryEventStarterFields } from './StoryEventStarterFields';

type Props = {
  project: Project;
  nodeId: string;
  hotspot: InteractionHotspot;
  assetUrl: AssetUrl;
  busy?: boolean;
  commit: Commit;
  selectNode: (id: string, lineId?: string) => void;
  openBlueprint: (id: string) => void;
};

type Call = NonNullable<ReturnType<typeof interactionBlueprintCall>>;

export function InteractionBlueprintAction(props: Props) {
  const [expanded, setExpanded] = useState(false);
  const { project, hotspot } = props;
  const target = project.nodes.find(node => node.id === hotspot.target);
  const call = interactionBlueprintCall(target);
  const graph = call && projectGraphs(project).find(item => item.id === call.graphId);
  return <details className="interaction-blueprint" inert={props.busy} aria-busy={props.busy} onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>点击后执行蓝图{call && ` · ${graph?.name ?? '蓝图已缺失'}`}</summary>
    {expanded && (call ? <BoundInteraction key={`${hotspot.id}/${call.node.id}/${call.graphId}`} {...props} call={call} graph={graph} />
      : !target || target.kind === 'start' ? <p>请先选择「点击后前往」的后续剧情。</p>
      : <NewInteractionCall key={`${hotspot.id}/${target.id}`} {...props} targetName={target.name} />)}
  </details>;
}

function NewInteractionCall({ project, nodeId, hotspot, commit, openBlueprint, assetUrl, targetName }: Props & { targetName: string }) {
  const [selected, setSelected] = useState<BlueprintGraph>();
  const [inputs, setInputs] = useState<EventInputs>();
  const [creating, setCreating] = useState(false);
  const starterButton = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState('');
  const choices = projectGraphs(project).filter(objectEventBlueprintCandidate);
  const chosen = choices.find(item => item.id === selected?.id);
  const problem = selected && (!chosen || !sameProjectValue(chosen.exposedInputs, selected.exposedInputs))
    ? '蓝图或参数已改变，请重新选择。' : chosen && storyEventBlueprintProblem(project, chosen, inputs);
  const insert = (graph?: BlueprintGraph, starter?: StoryEventStarter, once?: boolean) => {
    try {
      let added = '';
      const result = commit(graph ? '插入互动蓝图' : '新建并绑定互动蓝图', draft => {
        added = insertInteractionBlueprint(draft, { nodeId, hotspotId: hotspot.id, expectedTarget: hotspot.target,
          graphId: graph?.id, inputs: graph && inputs, expectedPins: graph?.exposedInputs, starter,
          once: once ? { expectedCondition: hotspot.condition } : undefined }).graphId;
      }, { separate: true });
      if (result === false || !added) return setError('未能插入蓝图，请先完成当前编辑。');
      setError('');
      if (!graph && !starter) openBlueprint(added);
    } catch (cause) { setError(errorMessage(cause)); }
  };
  if (creating) return <>
    <StoryEventStarterFields project={project} allowOnce create={(starter, once) => insert(undefined, starter, once)} cancel={() => {
      setCreating(false); setError(''); requestAnimationFrame(() => starterButton.current?.focus());
    }} />
    {error && <p role="alert">{error}</p>}
  </>;
  return <>
    <p>只在点击这个区域时执行，然后继续「{targetName}」。</p>
    {choices.length > 0 && <div className="module-action-row">
      <select aria-label="选择互动蓝图" value={chosen?.id ?? ''} onChange={event => {
        setSelected(choices.find(graph => graph.id === event.target.value)); setInputs(undefined); setError('');
      }}>
        <option value="">选择已有蓝图</option>
        <GraphResourceOptions project={project} graphs={choices} paths />
      </select>
    </div>}
    {chosen && <StoryEventInputs key={chosen.id} project={project} graph={chosen} inputs={inputs} assetUrl={assetUrl} onChange={values => { setInputs(values); setError(''); }} />}
    {(error || problem) && <p role="alert">{error || problem}</p>}
    <div className="module-action-row">
      {choices.length > 0 && <button type="button" className="small-button" disabled={!chosen || !!problem} onClick={() => chosen && insert(chosen)}>插入蓝图</button>}
      <button ref={starterButton} type="button" className="small-button" onClick={() => { setCreating(true); setError(''); }}>从示例创建</button>
      <button type="button" className="small-button" onClick={() => insert()}>新建并绑定蓝图</button>
    </div>
  </>;
}

function BoundInteraction({ project, nodeId, hotspot, commit, openBlueprint, selectNode, assetUrl, call, graph }: Props & { call: Call; graph?: BlueprintGraph }) {
  const [pending, setPending] = useState<{ inputs?: EventInputs; expected: Call['node']; graph: BlueprintGraph }>();
  const [error, setError] = useState('');
  const hasInputs = !!graph && (!!graph.exposedInputs.length || !!call.action.inputs);
  const uses = useMemo(() => interactionBlueprintOtherUses(project, nodeId, hotspot.id, call.node.id), [project, nodeId, hotspot.id, call.node.id]);
  const request = { nodeId, hotspotId: hotspot.id, expectedTarget: call.node.id, expected: call.node };
  const inputs = pending ? pending.inputs : call.action.inputs;
  const stale = pending && (!sameProjectValue(pending.expected, call.node) || !sameProjectValue(pending.graph.exposedInputs, graph?.exposedInputs));
  const problem = stale ? '演出或蓝图参数已改变，请取消后重新填写。' : graph && storyEventBlueprintProblem(project, graph, inputs);
  const apply = () => {
    try {
      const result = commit(pending ? '设置互动蓝图参数' : '为互动区域分离演出', draft => {
        if (pending) updateInteractionBlueprintInputs(draft, { ...request, expected: pending.expected, expectedPins: pending.graph.exposedInputs, inputs: pending.inputs });
        else separateInteractionBlueprint(draft, request);
      }, { separate: true });
      if (result === false) return setError('未应用修改，请先完成当前编辑。');
      setError('');
      setPending(undefined);
    } catch (cause) { setError(errorMessage(cause)); }
  };
  return <>
    <p>{call.line.playback?.onComplete === 'title' || !call.line.playback?.onComplete && graph?.playback?.onComplete === 'title'
      ? '执行完成后返回标题。' : `执行后前往「${project.nodes.find(node => node.id === call.node.next)?.name ?? '未连接'}」。`}</p>
    {uses.length ? <>
      <p role="status">另有 {uses.length} 个入口共用这段演出，包含「{uses[0]}」。单独设置会复制演出，保留原蓝图和后文。</p>
      <button type="button" className="small-button" onClick={apply}>为此区域单独设置</button>
    </> : graph && hasInputs && <StoryEventInputs project={project} graph={graph} inputs={inputs} assetUrl={assetUrl} speakerId={call.line.speakerId} disabled={!!stale}
      onChange={values => {
        setPending(sameProjectValue(values, call.action.inputs) ? undefined : { inputs: values, expected: call.node, graph }); setError('');
      }} />}
    {(error || problem) && <p role="alert">{error || problem}</p>}
    {pending ? <div className="module-action-row">
      <button type="button" className="small-button" disabled={!!problem || !!uses.length} onClick={apply}>应用参数</button>
      <button type="button" className="small-button" onClick={() => { setPending(undefined); setError(''); }}>取消</button>
      <span>请先应用参数，再保存工程。</span>
    </div> : <div className="module-action-row">
      <button type="button" className="small-button" onClick={() => selectNode(call.node.id, call.line.id)}>查看演出</button>
      {graph && <button type="button" className="small-button" onClick={() => openBlueprint(graph.id)}>编辑蓝图</button>}
    </div>}
  </>;
}
