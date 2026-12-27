import { useMemo, useState } from 'react';
import { ChevronRight, LocateFixed } from 'lucide-react';
import type { UiScriptBehavior } from '../core/behavior-script-schema';
import type { RuntimeEvent } from '../core/bridge';
import { errorMessage } from '../core/error-message';
import { gameRuntimeVisualPage } from '../core/game-runtime';
import type { BlueprintGraph, Project, Variable } from '../core/model';
import { parameterDisplayValue } from '../core/parameter-sets';
import type { PreviewComponentInstance as Instance, PreviewComponentWatch as Report } from '../core/preview-component-watch';
import { previewVariableSample } from '../core/preview-variable-watch';
import { storyObjectKey } from '../core/story-object-schema';
import { storyObjectOptions } from '../core/story-objects';
import type { UiPreviewActionHandler } from '../core/ui-preview-actions';

type Props = {
  project: Project;
  position?: RuntimeEvent;
  paused: boolean;
  blocked: boolean;
  onAction: UiPreviewActionHandler;
};

const normalize = (text: string) => text.toLowerCase().replace(/[\s·/]/gu, '');

function componentDirectory(project: Project) {
  const graphs = new Map(project.blueprints.map(graph => [graph.id, graph]));
  const targets = new Map(project.storyObjects?.length ? storyObjectOptions(project).map(option => [storyObjectKey(option.target), option.label] as const) : []);
  const inactiveRoots = new Set(gameRuntimeVisualPage(project)?.components.filter(root => root.active === false && !root.propertyControls?.active).map(root => root.id));
  const hosts = [
    ...(project.storyObjects ?? []).map(object => ({
      id: object.id, name: targets.get(storyObjectKey(object.target)) ?? '在场对象', story: true, enabled: true,
      mounts: object.components.filter(behavior => behavior.graphId).map(behavior => ({ behavior, enabled: behavior.enabled !== false })),
    })),
    ...(project.gameRuntime?.objects ?? []).map(object => ({
      id: object.id, name: `常驻 · ${object.name}`, story: false,
      enabled: object.enabled !== false && (!object.uiObjectId || !inactiveRoots.has(object.uiObjectId)),
      mounts: object.components.flatMap(component => component.behavior?.graphId
        ? [{ behavior: component.behavior, enabled: component.enabled !== false && component.behavior.enabled !== false }] : []),
    })),
  ];
  return hosts.flatMap(host => host.mounts.map(({ behavior, enabled }, index) => {
    const graph = graphs.get(behavior.graphId);
    const title = graph?.name ?? '蓝图已缺失';
    const duplicate = host.mounts.some((mount, slot) => slot !== index && mount.behavior.graphId === behavior.graphId);
    const name = [title, behavior.name !== title && behavior.name, duplicate && `组件 ${index + 1}`].filter(Boolean).join(' · ');
    return { hostId: host.id, host: host.name, story: host.story, graph, behavior, enabled: enabled && host.enabled, name, search: normalize(`${host.name} ${name}`) };
  }));
}

type Mount = ReturnType<typeof componentDirectory>[number];

function authorizedParameters(project: Project, graph: BlueprintGraph, behavior: UiScriptBehavior) {
  const variables = new Map(project.variables.map(variable => [variable.id, variable]));
  const authorized = new Map<string, Variable>();
  for (const { fieldId, access } of graph.componentDefinition?.capabilities?.variables ?? []) {
    const input = behavior.inputs[fieldId];
    if (input?.source !== 'variable' && !(input?.source === 'list' && input.itemType === 'variable')) continue;
    if (access === 'readWrite' && input.access !== 'readWrite') continue;
    for (const id of input.source === 'variable' ? [input.variableId] : input.values) {
      if (typeof id !== 'string') continue;
      const variable = variables.get(id);
      if (variable) authorized.set(id, variable);
    }
  }
  return [...authorized.values()];
}

function instanceStatus(mount: Mount, instance: Instance | undefined, paused: boolean, truncated: boolean) {
  if (instance) return paused || !instance.active ? '已暂停' : '活跃';
  if (!mount.enabled) return '已停用';
  return mount.story && !truncated ? '未在场' : '未上报';
}

function InstanceValues({ project, position, mount, instance, blocked, onAction }: Omit<Props, 'paused'> & { mount: Mount; instance?: Instance }) {
  const [notice, setNotice] = useState('');
  const { graph, behavior } = mount;
  const parameters = useMemo(() => graph ? authorizedParameters(project, graph, behavior) : [], [project, graph, behavior]);
  const definition = graph?.componentDefinition;
  const timers = definition?.events?.filter(event => event.event === 'timer') ?? [];
  const locate = async () => {
    if (!graph || blocked) return;
    try {
      const result = await onAction({ kind: 'locate', projectId: project.id, graphId: graph.id });
      if (result.status !== 'completed') setNotice(result.message);
    } catch (cause) { setNotice(errorMessage(cause)); }
  };
  return <section className="component-watch-values" aria-label="组件详情" data-watch-mount={behavior.id}>
    <header><strong>{mount.host} / {mount.name}</strong>
      {graph && <button type="button" className="small-button" disabled={blocked} title="暂停试玩并返回编辑器查看蓝图" onClick={() => void locate()}>
        <LocateFixed size={13} aria-hidden="true" />定位蓝图
      </button>}
    </header>
    {notice && <p role="alert">{notice}</p>}
    {instance?.clipped && <p className="component-watch-warning">本实例的数据已截断，部分字段或内容未完整上报。</p>}
    {instance && !!timers.length && <dl aria-label="计时次数">{timers.map((event, index) => <div key={event.id}>
      <dt>计时{timers.length > 1 && ` ${index + 1}`} · 每 {event.intervalSeconds} 秒</dt>
      <dd>{Object.hasOwn(instance.timers, event.id) ? `${instance.timers[event.id]} 次` : '未上报'}</dd>
    </div>)}</dl>}
    {instance && !!definition?.state?.length && <><h4>私有状态</h4><dl>{definition.state.map(field => {
      const value = Object.hasOwn(instance.state, field.id) ? instance.state[field.id] : undefined;
      return <div key={field.id}><dt>{field.name}</dt>
        <dd>{value === undefined ? '未上报' : typeof value === 'boolean' ? value ? '真' : '假' : value === '' ? '空文本' : value}</dd>
      </div>;
    })}</dl></>}
    {!!parameters.length && <><h4>授权参数</h4><dl>{parameters.map(variable => {
      const value = previewVariableSample(variable, position?.variables);
      return <div key={variable.id}><dt>{variable.name}</dt>
        <dd>{value === undefined ? '未上报' : value === '' && variable.type === 'string' ? '空文本' : parameterDisplayValue(project, variable, value)}</dd>
      </div>;
    })}</dl></>}
    {!instance && <p>当前没有该实例的私有状态和计时数据。</p>}
    {instance && !definition?.state?.length && !timers.length && !parameters.length && <p>这个组件没有私有状态、计时或授权参数。</p>}
  </section>;
}

function WatchList({ report, ...props }: Props & { report: Report }) {
  const { project, paused } = props;
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string>();
  const mounts = useMemo(() => componentDirectory(project), [project]);
  const filter = normalize(query);
  const samples = new Map(report.instances.map(instance => [instance.mountId, instance]));
  const truncated = report.total > report.instances.length;
  const matches = useMemo(() => mounts.filter(mount => mount.search.includes(filter)), [mounts, filter]);
  const rows = matches.map(mount => {
    const sample = samples.get(mount.behavior.id);
    const instance = sample?.hostId === mount.hostId && sample.graphId === mount.behavior.graphId ? sample : undefined;
    return { mount, instance, status: instanceStatus(mount, instance, paused, truncated) };
  });
  const selected = rows.find(row => row.mount.behavior.id === selectedId) ?? rows.find(row => row.instance?.active) ?? rows[0];
  return <>
    <input type="search" aria-label="搜索组件实例" placeholder="搜索对象或蓝图名" value={query} onChange={event => setQuery(event.currentTarget.value)} />
    {truncated && <p className="component-watch-warning">共 {report.total} 个实例，本次只上报 {report.instances.length} 个，启用数仅统计已上报实例。</p>}
    {selected ? <>
      <div className="component-watch-list" role="group" aria-label="组件实例">
        {rows.map(row => <button type="button" key={row.mount.behavior.id} aria-pressed={row === selected}
          onClick={() => setSelectedId(row.mount.behavior.id)}>
          <span>{row.mount.host}<small>{row.mount.name}</small></span><span>{row.status}</span>
        </button>)}
      </div>
      <InstanceValues key={selected.mount.behavior.id} {...props} mount={selected.mount} instance={selected.instance} />
    </> : <p>没有匹配的对象或蓝图。</p>}
  </>;
}

export function PreviewComponentWatch(props: Props) {
  const { project, position } = props;
  const [expanded, setExpanded] = useState(false);
  const report = position?.componentWatch;
  if (!report) return null;
  const hasBlueprint = project.storyObjects?.some(object => object.components.some(behavior => behavior.graphId))
    || project.gameRuntime?.objects.some(object => object.components.some(component => component.behavior?.graphId));
  if (!hasBlueprint) return null;
  const enabled = report.instances.filter(instance => instance.active).length;
  return <section className="component-watch" aria-label="组件监视器">
    <button className="component-watch-toggle" type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      <ChevronRight size={14} aria-hidden="true" />组件监视器<span>{report.total} 个实例 · 启用 {enabled}{report.total > report.instances.length && '+'}</span>
    </button>
    {expanded && <WatchList {...props} report={report} />}
  </section>;
}
