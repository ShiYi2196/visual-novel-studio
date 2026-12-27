import { useMemo, useState } from 'react';
import { Eye, EyeOff, Plus, Trash2 } from 'lucide-react';
import { makeId, type BlueprintGraph, type BlueprintPin, type MinigameDefinition, type Project } from '../core/model';
import type { UiScriptBehavior, UiScriptInput } from '../core/behavior-script-schema';
import { parameterSuits } from '../core/game-data';
import { componentDefinitionV2, componentFieldForPin, componentFieldPinType, componentFieldVisible, uiComponentArguments, uiComponentEvents } from '../core/component-v2-contract';
import type { ComponentEvent, ComponentField, ComponentValue } from '../core/component-v2-schema';
import { projectGraphs } from '../core/project-resources';
import { projectStageObjects } from '../core/stage-object-projection';
import { defaultStageObjectHotspot, stageObjectId, type StageObjectMount } from '../core/stage-object-schema';
import { uiPageInterface } from '../core/ui-page-interface';
import { uiRepeatRow } from '../core/ui-repeat';
import type { Commit } from './editor';
import { Field, IconButton } from './components';
import { ComponentFieldValueEditor, componentFieldInitialValue } from './ComponentFieldValueEditor';
import { NumberInput } from './NumberInput';
import { useExtensionCapabilities } from './useExtensionCapabilities';
import './stage-object-editor.css';

function gameInDraft(project: Project, gameId: string): MinigameDefinition | undefined {
  return project.minigames?.find(item => item.id === gameId);
}

function graphEvents(graph: BlueprintGraph) {
  return graph.componentDefinition?.version === 2 ? graph.componentDefinition.events ?? [] : [];
}

const stageEventLabels = { show: '页面显示', hide: '页面关闭', click: '点击热区', timer: '定时', message: '收到消息' } as const;

const stageEventValueSources = ['value', 'message', 'count', 'elapsed', 'messageName'] as const;
type StageEventValueSource = typeof stageEventValueSources[number];

function stageEventValueType(graph: BlueprintGraph, event: ComponentEvent, source: StageEventValueSource): string | undefined {
  if (source === 'messageName') return event.event === 'message' ? 'string' : undefined;
  if (source === 'count' || source === 'elapsed') return event.event === 'timer' ? 'number' : undefined;
  if ((source === 'message' || source === 'value') && event.event === 'message') return componentDefinitionV2(graph)?.messages?.find(message => message.name === event.message)?.payloadType;
}

function isStageEventValueSource(source: string): source is StageEventValueSource { return stageEventValueSources.some(kind => kind === source); }

function mountedGraphOptions(project: Project) {
  return projectGraphs(project).filter(graph => graph.componentDefinition?.version === 2 && !graph.actionModule
    && graph.kind === 'function' && !graph.native
    && graphEvents(graph).length > 0
    && graphEvents(graph).every(event => Object.hasOwn(stageEventLabels, event.event)));
}

function addMount(graph: BlueprintGraph): UiScriptBehavior {
  const events = graphEvents(graph), first = events.find(event => event.event === 'click') ?? events[0];
  return {
    id: makeId('stage_component'), graphId: graph.id, event: first?.event ?? 'click',
    version: 2, definition: true, inputs: {},
  };
}

function inputFor(behavior: UiScriptBehavior, pinId: string): UiScriptInput | undefined { return behavior.inputs[pinId]; }

function setInput(commit: Commit, gameId: string, targetId: string, behaviorId: string, pinId: string, input?: UiScriptInput) {
  commit('修改舞台组件字段', draft => {
    const target = gameInDraft(draft, gameId)?.stageObjects?.find(item => stageObjectId(item.target) === targetId);
    const behavior = target?.components.find(item => item.id === behaviorId);
    if (!behavior) return;
    if (input) behavior.inputs[pinId] = input;
    else delete behavior.inputs[pinId];
  }, { separate: true });
}

function StageComponentFields({ project, gameId, targetId, behavior, graph, commit }: { project: Project; gameId: string; targetId: string; behavior: UiScriptBehavior; graph: BlueprintGraph; commit: Commit }) {
  const pageId = gameInDraft(project, gameId)?.uiPageId;
  const pageComponents = project.ui.customPages.find(page => page.id === pageId)?.components ?? [];
  const pageInputs = pageId ? uiPageInterface(project, pageId)?.inputs ?? [] : [];
  const peers = pageComponents.filter(component => !uiRepeatRow(pageComponents, component));
  const events = uiComponentEvents(graph, behavior);
  const values = uiComponentArguments(graph, behavior, targetId, {}, { parameter: id => project.variables.find(item => item.id === id)?.initial, pageInput: (_page, id) => pageInputs.find(input => input.id === id)?.defaultValue });
  const groups = new Map<string, { pin: BlueprintPin; field: ComponentField }[]>();
  for (const pin of graph.exposedInputs) {
    const field = componentFieldForPin(graph, pin);
    if (!field || !componentFieldVisible(field, values)) continue;
    const group = field.group ?? '';
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push({ pin, field });
  }
  const valueFor = (input: UiScriptInput | undefined, fallback: unknown): ComponentValue | undefined => {
    if (!input) return fallback as ComponentValue | undefined;
    if (input.source === 'constant') return input.value;
    if (input.source === 'asset') return input.assetId;
    if (input.source === 'variable') return input.variableId;
    if (input.source === 'object') return input.objectId;
    if (input.source === 'component') return input.componentId;
    if (input.source === 'list') return input.values;
    return fallback as ComponentValue | undefined;
  };
  const inputForValue = (field: ComponentField, value: ComponentValue | undefined): UiScriptInput | undefined => {
    if (value === undefined) return undefined;
    if (field.type === 'asset' && typeof value === 'string') return { source: 'asset', assetId: value };
    if (field.type === 'variable' && typeof value === 'string') return { source: 'variable', variableId: value, access: field.access ?? 'read' };
    if (field.type === 'object' && typeof value === 'string') return { source: 'object', objectId: value };
    if (field.type === 'component' && typeof value === 'string') return { source: 'component', componentId: value };
    if (field.type === 'list' && Array.isArray(value)) return { source: 'list', itemType: field.itemType ?? 'string', values: value, ...(field.itemType === 'variable' && field.access ? { access: field.access } : {}) };
    return { source: 'constant', value };
  };
  return <div className="stage-object-component-fields">{[...groups].map(([group, fields]) => <section key={group} className="stage-object-field-group" aria-label={group || '舞台组件字段'}>
    {group && <strong>{group}</strong>}<div className="stage-object-field-grid">{fields.map(({ pin, field }) => {
    const stored = inputFor(behavior, pin.id), rawDefault = field.defaultValue ?? pin.defaultValue;
    const current = valueFor(stored, rawDefault);
    const set = (next?: UiScriptInput) => setInput(commit, gameId, targetId, behavior.id, pin.id, next);
    const change = (next: ComponentValue | undefined) => set(inputForValue(field, next));
    const label = `${behavior.name ?? graph.name} ${pin.name}`;
    const valueType = field.type === 'list' ? field.itemType : field.type;
    const choices = valueType === 'variable' ? project.variables.filter(item => (!field.variableType || item.type === field.variableType) && (field.access !== 'readWrite' || !item.source)).map(item => ({ id: item.id, name: item.name }))
      : valueType === 'object' || valueType === 'component' ? peers.filter(component => !!component.objectRoot === (valueType === 'object') && (!field.targetKind || (field.targetKind === 'stageDisplay' ? !!component.stageDisplay : !component.stageDisplay && component.kind === field.targetKind))).map(component => ({ id: component.id, name: component.name || component.id }))
      : valueType === 'asset' ? project.assets.filter(asset => !field.assetKind || asset.kind === field.assetKind).map(asset => ({ id: asset.id, name: asset.name })) : [];
    const variables = ['object', 'component', 'variable'].includes(field.type) ? [] : project.variables.filter(variable => parameterSuits(variable) && variable.type === componentFieldPinType(field));
    const inputs = field.type === 'variable' ? [] : pageInputs.filter(input => input.dataType === componentFieldPinType(field));
    const initial = componentFieldInitialValue({ ...field, defaultValue: rawDefault }) ?? choices[0]?.id;
    const source = !stored ? 'default' : ['constant', 'asset', 'variable', 'object', 'component', 'list'].includes(stored.source) ? 'fixed' : stored.source;
    const relevant = (kind: StageEventValueSource) => field.type === 'variable' ? [] : events.filter(event => stageEventValueType(graph, event, kind) === componentFieldPinType(field));
    const modes = [
      { id: 'default', label: '沿用定义默认值' }, { id: 'fixed', label: '此实例的固定值', disabled: initial === undefined },
      ...(variables.length ? [{ id: 'parameter', label: '作品变量的当前值' }] : []),
      ...(inputs.length ? [{ id: 'pageInput', label: '本页输入' }] : []),
      ...stageEventValueSources.flatMap(kind => relevant(kind).length && (!pin.required || relevant(kind).length === events.length) ? [{ id: kind, label: { value: '本次事件值', message: '消息内容', count: '定时累计次数', elapsed: '定时累计秒数', messageName: '消息名称' }[kind] }] : []),
    ];
    return <div key={pin.id} className="stage-object-instance-field" data-field-width={field.width ?? 'full'}>
      <Field label={`${pin.name} 来源`} hint={field.description}><select aria-label={`${label} 来源`} value={source} onChange={event => {
        const next = event.currentTarget.value;
        if (next === 'default') set();
        else if (next === 'fixed') change(initial);
        else if (next === 'parameter' && variables[0]) set({ source: 'parameter', parameterId: variables[0].id });
        else if (next === 'pageInput' && inputs[0] && pageId) set({ source: 'pageInput', pageId, parameterId: inputs[0].id });
        else if (isStageEventValueSource(next)) set({ source: next });
      }}>{!modes.some(mode => mode.id === source) && <option value={source} disabled>原来源已不适用</option>}{modes.map(mode => <option key={mode.id} value={mode.id} disabled={'disabled' in mode && mode.disabled === true}>{mode.label}</option>)}</select></Field>
      {(source === 'fixed' || source === 'default') && <Field label={pin.name} layout={field.type === 'list' || field.type === 'uiTransform' ? 'stacked' : 'inline'} hint={pin.required && current === undefined ? '必填' : undefined}><ComponentFieldValueEditor project={project} field={field} label={label} choices={choices} value={current} onChange={change} /></Field>}
      {stored?.source === 'parameter' && <Field label={`${pin.name} 变量`}><select aria-label={`${label} 变量`} value={stored.parameterId} onChange={event => set({ source: 'parameter', parameterId: event.currentTarget.value })}>{!variables.some(variable => variable.id === stored.parameterId) && <option value={stored.parameterId} disabled>原变量不适用</option>}{variables.map(variable => <option key={variable.id} value={variable.id}>{variable.name}</option>)}</select></Field>}
      {stored?.source === 'pageInput' && <Field label={`${pin.name} 页面输入`}><select aria-label={`${label} 页面输入`} value={stored.parameterId} onChange={event => { if (pageId) set({ source: 'pageInput', pageId, parameterId: event.currentTarget.value }); }}>{!inputs.some(input => input.id === stored.parameterId) && <option value={stored.parameterId} disabled>原页面输入不适用</option>}{inputs.map(input => <option key={input.id} value={input.id}>{input.name}</option>)}</select></Field>}
      {isStageEventValueSource(source) && relevant(source).length < events.length && <small role="status">没有同类型数据的事件沿用字段默认值；必填字段请使用每个事件都能提供的来源。</small>}
      {stored && <button type="button" className="text-button" onClick={() => set()}>恢复默认</button>}
    </div>;
  })}</div></section>)}</div>;
}

function StageObjectMountCard({ project, game, mount, commit, target, definitions }: {
  project: Project; game: MinigameDefinition; mount: StageObjectMount; commit: Commit;
  target?: ReturnType<typeof projectStageObjects>[number]; definitions: { graph: BlueprintGraph; label: string }[];
}) {
  const graphs = useMemo(() => new Map(projectGraphs(project).map(graph => [graph.id, graph])), [project]);
  const [graphId, setGraphId] = useState('');
  const selected = definitions.find(item => item.graph.id === graphId)?.graph;
  const setHotspot = (change: (next: NonNullable<StageObjectMount['hotspot']>) => void, label: string) => commit(label, draft => {
    const item = gameInDraft(draft, game.id)?.stageObjects?.find(candidate => stageObjectId(candidate.target) === stageObjectId(mount.target));
    if (!item) return;
    const next = { ...item.hotspot ?? defaultStageObjectHotspot };
    change(next);
    item.hotspot = next;
  }, { separate: true });
  const updateMount = (label: string, update: (item: StageObjectMount) => void) => commit(label, draft => {
    const item = gameInDraft(draft, game.id)?.stageObjects?.find(candidate => stageObjectId(candidate.target) === stageObjectId(mount.target));
    if (item) update(item);
  }, { separate: true });
  return <article className="stage-object-mount" data-stage-object-id={stageObjectId(mount.target)}>
    <header><div><strong>{target?.label ?? '舞台对象已缺失'}</strong><small>{target?.subtitle ?? stageObjectId(mount.target)}</small></div>
      <IconButton title={`移除舞台对象挂载：${target?.label ?? stageObjectId(mount.target)}`} onClick={() => commit('移除舞台对象挂载', draft => { const current = gameInDraft(draft, game.id); if (current) current.stageObjects = current.stageObjects?.filter(item => stageObjectId(item.target) !== stageObjectId(mount.target)); }, { separate: true })}><Trash2 size={14} /></IconButton></header>
    {!target && <p role="status">舞台对象引用失效，保留原配置；可移除后添加其他舞台对象。</p>}
    <div className="stage-object-hotspot-head"><label><input aria-label="启用舞台点击热区" type="checkbox" checked={!!mount.hotspot} onChange={event => updateMount('设置舞台点击热区', item => { if (event.target.checked) item.hotspot ??= { ...defaultStageObjectHotspot }; else delete item.hotspot; })} />点击热区</label>{mount.hotspot ? <span>可选对象的点击入口</span> : <span>未设置 · 组件仍可响应显示事件</span>}</div>
    {mount.hotspot && <div className="stage-object-hotspot-grid">{(['x', 'y', 'width', 'height'] as const).map(key => { const min = key === 'x' || key === 'y' ? -4 : .001; return <Field key={key} label={{ x: '横向偏移', y: '纵向偏移', width: '热区宽度', height: '热区高度' }[key]}><NumberInput aria-label={`${target?.label ?? '舞台对象'}${{ x: '横向偏移', y: '纵向偏移', width: '热区宽度', height: '热区高度' }[key]}`} value={mount.hotspot![key]} min={min} max={4} step={.01} onChange={event => { const value = event.target.valueAsNumber; if (Number.isFinite(value) && value >= min && value <= 4) setHotspot(hotspot => { hotspot[key] = value; }, '编辑舞台点击热区'); }} /></Field>; })}</div>}
    <div className="stage-object-component-add"><Field label="添加第二版组件"><select aria-label={`为${target?.label ?? '舞台对象'}添加组件`} value={selected?.id ?? ''} onChange={event => setGraphId(event.currentTarget.value)}><option value="">选择已定义的组件…</option>{definitions.map(({ graph, label }) => <option key={graph.id} value={graph.id}>{label}</option>)}</select></Field>
      <IconButton title="挂载第二版组件" disabled={!selected || mount.components.length >= 32} onClick={() => { if (!selected) return; updateMount('挂载舞台对象组件', item => { if (item.components.length < 32) item.components.push(addMount(selected)); }); setGraphId(''); }}><Plus size={15} /></IconButton></div>
    {!definitions.length && <small>请先创建含页面显示、页面关闭、点击、定时或消息事件的第二版组件。舞台对象不能提供数值变化和文字提交事件。</small>}
    {mount.components.map(behavior => {
      const graph = graphs.get(behavior.graphId);
      const events = graph ? [...new Set(graphEvents(graph).map(event => event.event))] : [];
      const labels = events.flatMap(event => event in stageEventLabels ? [stageEventLabels[event as keyof typeof stageEventLabels]] : []);
      return <section className="stage-object-component" key={behavior.id} data-stage-component-id={behavior.id}><header><div><strong>{graph?.name ?? '组件定义缺失'}</strong><small>同一实例：{labels.join('、') || '暂无试点可用事件'}</small></div><IconButton title="移除舞台对象组件" onClick={() => updateMount('移除舞台对象组件', item => { item.components = item.components.filter(component => component.id !== behavior.id); })}><Trash2 size={12} /></IconButton></header>
        {events.includes('click') && !mount.hotspot && <small>需启用对象的点击热区才能触发点击。</small>}
        {graph ? <StageComponentFields project={project} gameId={game.id} targetId={stageObjectId(mount.target)} behavior={behavior} graph={graph} commit={commit} /> : <p role="status">所引用的组件定义已缺失。</p>}</section>;
    })}
  </article>;
}

export function StageObjectEditor({ project, game, commit }: { project: Project; game?: MinigameDefinition; commit: Commit }) {
  const available = useMemo(() => projectStageObjects(project), [project]);
  const capabilities = useExtensionCapabilities(project);
  const definitions = useMemo(() => mountedGraphOptions(project).filter(graph => capabilities.canAdd(graph.id)).map(graph => {
    const source = capabilities.byProjectId.get(graph.id)?.source;
    return { graph, label: source ? `${graph.name} · ${source.name}` : graph.name };
  }), [project, capabilities]);
  const [targetId, setTargetId] = useState('');
  if (!game) return <div className="stage-object-editor-empty"><strong>舞台对象</strong><p>选择一个关联此页面的小游戏定义，即可在独立小游戏里挂载舞台组件，不影响普通台词或原时间轴。</p></div>;
  const active = game, mounts = active.stageObjects ?? [];
  const attached = new Set(mounts.map(mount => stageObjectId(mount.target)));
  return <section className="stage-object-editor compact-parameters" data-stage-object-editor="true"><header><div><strong>小游戏舞台对象</strong><small>只改本小游戏配置 · 角色和视觉对象按稳定身份连接</small></div><span>{mounts.length} 个对象</span></header>
    <div className="stage-object-outline" role="tree" aria-label="只读舞台对象大纲"><strong>工程对象大纲</strong>{available.length ? available.map(item => <div key={item.id} role="treeitem" data-stage-outline-id={item.id}><span>{item.label}</span><small>{item.subtitle}</small></div>) : <p>工程内尚无角色或视觉对象；先在剧情/舞台中创建对象，再回到小游戏设置。</p>}</div>
    <div className="stage-object-add"><Field label="添加舞台对象"><select aria-label="添加小游戏舞台对象" value={targetId} onChange={event => setTargetId(event.currentTarget.value)}><option value="">选择角色或视觉对象…</option>{available.filter(item => !attached.has(item.id)).map(item => <option key={item.id} value={item.id}>{item.label} · {item.subtitle}</option>)}</select></Field>
      <IconButton title="添加到本小游戏" disabled={!targetId || mounts.length >= 128} onClick={() => { const target = available.find(item => item.id === targetId)?.target; if (!target) return; commit('添加小游戏舞台对象', draft => { const current = gameInDraft(draft, active.id); if (!current) return; current.stageObjects ??= []; if (current.stageObjects.length < 128 && !current.stageObjects.some(mount => stageObjectId(mount.target) === stageObjectId(target))) current.stageObjects.push({ target, components: [] }); }, { separate: true }); setTargetId(''); }}><Plus size={15} /></IconButton></div>
    <div className="stage-object-mounts">{mounts.map(mount => <StageObjectMountCard key={stageObjectId(mount.target)} project={project} game={active} mount={mount} definitions={definitions} target={available.find(item => item.id === stageObjectId(mount.target))} commit={commit} />)}</div>
    {mounts.length > 0 && <small className="stage-object-editor-note">对象需在本小游戏进入时已上场，或在小游戏逻辑蓝图中先显示。仅添加挂载不会凭空创建舞台对象。</small>}
    {available.length > 0 && <small className="stage-object-editor-note"><Eye size={13} />点选透明热区会运行对应点击事件；对象可见且可操作时才参与点击。</small>}
    {mounts.length > 0 && <small className="stage-object-editor-note"><EyeOff size={13} />小游戏结束时恢复舞台对象的原始可见状态与变换。</small>}
    <small className="stage-object-editor-note">使用顶部“预览”，在“舞台玩法”中选择本玩法和参考台词，即可测试热区、组件状态及动画；预演测试值不会保存到作品。</small>
  </section>;
}
