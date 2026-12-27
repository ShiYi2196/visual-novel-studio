import { useMemo, useState } from 'react';
import { ChevronRight, ExternalLink } from 'lucide-react';
import { errorMessage } from '../core/error-message';
import { storyObjectTrace, type PreviewSelection } from '../core/line-preview';
import type { BlueprintGraph, Project, StoryNode } from '../core/model';
import type { StoryObject } from '../core/story-object-schema';
import type { StoryObjectTraceRecord } from '../core/story-object-trace';
import { storyEventNames } from './component-event-labels';

type Props = {
  project: Project;
  selected: PreviewSelection;
  object: StoryObject;
  graphs: ReadonlyMap<string, BlueprintGraph>;
  hostLabels: ReadonlyMap<string, string>;
  openBlueprint: (id: string, selectedNodeId: string) => void;
};

const seconds = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3 });

function locationText(node: StoryNode | undefined, lineId?: string) {
  const name = node?.name || '未命名段落';
  if (node?.kind !== 'passage' || !lineId) return name;
  const index = node.lines.findIndex(line => line.id === lineId);
  if (index < 0) return name;
  const line = node.lines[index];
  const text = line.text.trim().replace(/\s+/gu, ' ');
  const excerpt = text.length > 20 ? `${text.slice(0, 20)}…` : text;
  return `${name} · 第 ${index + 1} ${line.silent ? '行（独立演出）' : '句'}${excerpt ? `「${excerpt}」` : ''}`;
}

function TraceEvent({ record, graph, component, location, hostLabels, openBlueprint }: Pick<Props, 'hostLabels' | 'openBlueprint'> & {
  record: StoryObjectTraceRecord; graph?: BlueprintGraph; component: string; location: string;
}) {
  const { entryNodeId, count, elapsed, sourceHostId } = record;
  const title = `${component} · ${storyEventNames[record.event]}${record.message ? `「${record.message}」` : ''}`;
  return <li data-trace-mount={record.mountId}>
    {entryNodeId && graph && !graph.script && graph.nodes.some(node => node.id === entryNodeId)
      ? <button type="button" title="定位到蓝图事件入口" onClick={() => openBlueprint(record.graphId, entryNodeId)}>
        {title} <ExternalLink size={12} aria-hidden="true" />
      </button> : <strong>{title}</strong>}
    <p>{location} · +{seconds.format(record.at)} 秒</p>
    {record.event === 'timer' && <div>
      {count !== undefined && `第 ${count} 次触发`}{count !== undefined && elapsed !== undefined && ' · '}
      {elapsed !== undefined && `累计 ${seconds.format(elapsed)} 秒`}
    </div>}
    {record.event === 'message' && <div>消息来自「{sourceHostId && hostLabels.get(sourceHostId) || '未知对象'}」</div>}
    {record.changes.map(change => <div key={`${change.kind}:${change.id}`} className="story-trace-change">
      {change.kind === 'variable' ? '参数' : '私有状态'}「{change.name}」{change.before} → <strong>{change.after}</strong>
    </div>)}
    {!!record.sent.length && <div>发送消息「{record.sent.join('」、「')}」</div>}
    {record.error && <p className="story-trace-warning">触发失败 · {record.error}</p>}
  </li>;
}

function TraceContents({ project, selected, object, graphs, hostLabels, openBlueprint }: Props) {
  const { trace, error } = useMemo(() => {
    try {
      return { trace: storyObjectTrace(project, selected, object.id) };
    } catch (cause) {
      return { error: errorMessage(cause) };
    }
  }, [project, selected, object.id]);
  if (!trace) return <p className="story-trace-warning">无法预演 · {error ?? '请重新选择本句或在场对象。'}</p>;

  const nodes = new Map(project.nodes.map(node => [node.id, node]));
  const names = object.components.map(component => component.name ?? graphs.get(component.graphId)?.name ?? '蓝图已缺失');
  const labels = new Map(object.components.map((component, index) => {
    const name = names[index];
    return [component.id, names.indexOf(name) === names.lastIndexOf(name) ? name : `${name}（组件 ${index + 1}）`];
  }));
  return <section aria-label="预演记录" data-trace-host={object.id}>
    <strong>预演至 {locationText(nodes.get(selected.nodeId), selected.lineId)}</strong>
    <p>按当前路线静态预演，不运行游戏。前文只累计明确等待，不计阅读时间。时间从各句或段落起点算起。</p>
    {trace.routeNote && <p>{trace.routeNote}</p>}
    {(trace.incomplete || trace.error) && <p className="story-trace-warning">预演不完整 · {trace.error ?? '部分路线或动作无法确定，以下仅显示能推算的结果。'}</p>}
    <ul aria-label="当前状态">{object.components.map(component => {
      const active = trace.active.includes(component.id);
      const status = component.enabled === false ? '已停用' : active ? '活跃' : trace.incomplete ? '状态未确定' : '未激活';
      return <li key={component.id} data-active={active}>{labels.get(component.id)} · {status}</li>;
    })}</ul>
    {trace.dropped > 0 && <p className="story-trace-warning">记录较多，已省略最早的 {trace.dropped} 条。</p>}
    {trace.records.length ? <ol aria-label="触发顺序" start={trace.dropped + 1}>
      {trace.records.map((record, index) => <TraceEvent key={trace.dropped + index} record={record} graph={graphs.get(record.graphId)}
        component={labels.get(record.mountId) ?? '未知组件'} location={locationText(nodes.get(record.nodeId), record.lineId)}
        hostLabels={hostLabels} openBlueprint={openBlueprint} />)}
    </ol> : <p>到本句为止，未记录到此对象的事件。</p>}
  </section>;
}

export function StoryObjectTrace(props: Props) {
  const [expanded, setExpanded] = useState(false);
  return <div className="story-object-trace">
    <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      <ChevronRight size={14} aria-hidden="true" />预演记录
    </button>
    {expanded && <TraceContents {...props} />}
  </div>;
}
