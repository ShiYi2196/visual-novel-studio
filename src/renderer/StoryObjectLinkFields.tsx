import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, ExternalLink } from 'lucide-react';
import { componentMessageSchema } from '../core/component-v2-schema';
import type { BlueprintGraph, Project } from '../core/model';
import { storyObjectLinks, storyObjectLinkVariables, type StoryObjectLinkRequest } from '../core/story-object-link';
import { maxStoryComponents, type StoryObject } from '../core/story-object-schema';
import type { StoryObjectOption } from '../core/story-objects';
import { GroupedParameterOptions } from './GroupedParameterOptions';

type Target = StoryObjectOption & { key: string; group: string; object?: StoryObject };
type Created = { mountId: string; variableId: string };
type Props = {
  project: Project;
  sender: Target;
  options: Target[];
  graphs: ReadonlyMap<string, BlueprintGraph>;
  full: boolean;
  create: (request: StoryObjectLinkRequest) => Created | undefined;
  onSelect: (key: string, ownerId: string, mountId: string) => void;
  openBlueprint: (id: string) => void;
};

function LinkPanel({ project, sender, options, graphs, full, create, onSelect, openBlueprint }: Props) {
  const [event, setEvent] = useState<StoryObjectLinkRequest['event']>('show');
  const [interval, setIntervalText] = useState('1');
  const [receiverKey, setReceiverKey] = useState<string>();
  const [operation, setOperation] = useState<StoryObjectLinkRequest['operation']>('increment');
  const [variableId, setVariableId] = useState('');
  const [name, setName] = useState('');
  const [created, setCreated] = useState<Created>();
  const newRow = useRef<HTMLLIElement>(null);
  const links = useMemo(() => storyObjectLinks(project, sender.target), [project, sender.target]);
  const variables = useMemo(() => storyObjectLinkVariables(project, operation), [project, operation]);
  const { hosts, present, others } = useMemo(() => {
    const hosts = new Map<string, Target>();
    const present: Target[] = [], others: Target[] = [];
    for (const option of options) {
      if (option.object) hosts.set(option.object.id, option);
      if (option.missing || option.key === sender.key) continue;
      if (option.group !== '本句在场') others.push(option);
      else if (option.target.kind === 'scene') present.unshift(option);
      else present.push(option);
    }
    return { hosts, present, others };
  }, [options, sender.key]);
  const receiver = receiverKey === undefined ? present[0] ?? others[0] : [...present, ...others].find(option => option.key === receiverKey);
  const seconds = Number(interval);
  const invalidTime = event === 'timer' && (!Number.isFinite(seconds) || seconds < .01 || seconds > 86400);
  const invalidName = !!name && (name.trim() !== name || !componentMessageSchema.safeParse({ name }).success);
  const invalidVariable = !!variableId && !variables.some(variable => variable.id === variableId);
  const problem = !present.length && !others.length ? '还没有接收方，请先添加另一个场景、角色或道具。'
    : !receiver ? '请选择另一个场景、角色或道具作为接收方。'
    : (receiver.object?.components.length ?? 0) >= maxStoryComponents ? '接收方的组件已满，请更换对象或先移除组件。'
    : invalidTime ? '间隔应为 0.01 到 86400 秒。'
    : invalidVariable ? '原参数已不可用，请重新选择。'
    : invalidName ? '名称只能使用中文、字母、数字、下划线、点、冒号和连字符。' : '';
  const submit = () => {
    if (!receiver || problem || sender.missing || full) return;
    const result = create({ sender: sender.target, receiver: receiver.target, event, operation,
      intervalSeconds: event === 'timer' ? seconds : undefined, variableId: variableId || undefined, name: name || undefined });
    if (result) {
      setCreated(result);
      setName('');
    }
  };
  useLayoutEffect(() => { newRow.current?.scrollIntoView({ block: 'nearest' }); }, [created]);
  const optionRow = (option: Target) => <option key={option.key} value={option.key}>{option.label}</option>;
  const graphButton = (graphId: string, role: string) => {
    const graph = graphs.get(graphId);
    return graph && !graph.script ? <button type="button" className="small-button" title={graph.name} onClick={() => openBlueprint(graphId)}>
      <ExternalLink size={12} aria-hidden="true" />打开{role}蓝图
    </button> : <span>蓝图不可用</span>;
  };
  return <section aria-label="对象联动">
    {sender.missing ? <p>请先重新指定目标，原有收发关系会保留。</p> : full ? <p>挂载已满，仍可查看现有联动。</p> : <>
      <p>发送方是「{sender.label}」。发送时接收方须已在场，联动才会生效。</p>
      <div className="story-link-row">
        <label>发送时机<select aria-label="发送时机" value={event} onChange={change => setEvent(change.currentTarget.value as StoryObjectLinkRequest['event'])}>
          <option value="show">进入时</option><option value="hide">离开时</option><option value="timer">每隔一段时间</option>
        </select></label>
        {event === 'timer' && <label>间隔（秒）<input type="number" min="0.01" max="86400" step="0.01" aria-label="联动间隔（秒）"
          value={interval} aria-invalid={invalidTime} onChange={change => setIntervalText(change.currentTarget.value)} /></label>}
        <label className="story-link-wide">接收方<select aria-label="接收方" value={receiver?.key ?? ''} title={receiver?.label}
          disabled={!present.length && !others.length} onChange={change => setReceiverKey(change.currentTarget.value)}>
          {!receiver && <option value="">请选择接收方</option>}
          {!!present.length && <optgroup label="本句在场">{present.map(optionRow)}</optgroup>}
          {!!others.length && <optgroup label="其他对象">{others.map(optionRow)}</optgroup>}
        </select></label>
      </div>
      <div className="story-link-row">
        <label>收到后<select aria-label="收到后" value={operation} onChange={change => {
          const next = change.currentTarget.value as StoryObjectLinkRequest['operation'];
          if (operation === 'increment' || next === 'increment') setVariableId('');
          setOperation(next);
        }}>
          <option value="increment">次数加一</option><option value="enable">打开开关</option><option value="disable">关闭开关</option>
        </select></label>
        <label className="story-link-wide">关联参数<select aria-label="联动参数" value={variableId} onChange={change => setVariableId(change.currentTarget.value)}>
          <option value="">新建{operation === 'increment' ? '数值' : '开关'}参数</option>
          {invalidVariable && <option value={variableId} disabled>原参数已不可用</option>}
          <GroupedParameterOptions project={project} variables={variables} />
        </select></label>
      </div>
      <div className="story-link-row">
        <label className="story-link-wide">联动名称（选填）<input aria-label="联动名称" value={name} placeholder="留空自动命名" maxLength={120}
          aria-invalid={invalidName} onChange={change => setName(change.currentTarget.value)} /></label>
        <button type="button" className="primary" disabled={!!problem} onClick={submit}>创建联动</button>
      </div>
      {problem ? <p role="alert">{problem}</p> : <p>一次新建并挂载两张可复用的蓝图，按 Ctrl+Z 一起撤销。</p>}
    </>}
    {!!links.length && <ul aria-label="收发关系">{links.map(link => {
      const send = link.direction === 'send';
      const peerRole = send ? '接收' : '发送';
      const added = created?.mountId === link.mountId;
      const parameter = added && project.variables.find(variable => variable.id === created?.variableId);
      return <li key={`${link.mountId}:${link.direction}:${link.name}`} data-link-mount={link.mountId} ref={added ? newRow : undefined}>
        <div><strong>{send ? '发送' : '接收'}「{link.name}」</strong>{graphButton(link.graphId, send ? '发送' : '接收')}</div>
        {parameter && <p role="status">联动已创建，关联参数「{parameter.name}」。</p>}
        {!link.peers.length && <p>未找到{peerRole}方，请检查对端组件是否已移除。</p>}
        {link.peers.map(peer => {
          const host = hosts.get(peer.objectId);
          if (!host?.object?.components.some(component => component.id === peer.mountId && component.graphId === peer.graphId)) {
            return <p key={peer.mountId}>未找到对应的{peerRole}方。</p>;
          }
          return <div key={peer.mountId}>
            <button type="button" className="story-link-peer" onClick={() => onSelect(host.key, peer.objectId, peer.mountId)}>
              {host.missing ? '重新指定' : '查看'}{peerRole}方 · {host.label}
            </button>
            {graphButton(peer.graphId, peerRole)}
          </div>;
        })}
      </li>;
    })}</ul>}
  </section>;
}

export function StoryObjectLinkFields(props: Props) {
  const [expanded, setExpanded] = useState(false);
  return <div className="story-object-link">
    <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      <ChevronRight size={14} aria-hidden="true" />对象联动
    </button>
    {expanded && <LinkPanel key={props.sender.key} {...props} />}
  </div>;
}
