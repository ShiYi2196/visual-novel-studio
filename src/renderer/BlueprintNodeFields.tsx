import { authoringItem, noUiComponents } from '../core/authoring-index';
import { immutableAuthoringIndex } from './authoring-index';
import { uiSpineEvents } from '../core/ui-spine';
import { uiPlaybackNodeKind } from '../core/blueprint-ui-playback';
import { PlaybackAnimationField, PlaybackClipField, PlaybackTargetField } from './BlueprintPlaybackFields';
import { uiVideoEvents } from '../core/ui-video';
import { uiImageEvents } from '../core/ui-image';
import { isUiControlOptionNode } from '../core/ui-control-options';
import { BlueprintControlOptionFields } from './BlueprintControlOptionFields';
import { gameData, gameDataGroups } from '../core/game-data';
import { BlueprintPageFields, BlueprintPageTarget } from './BlueprintPageFields';
import { BlueprintInteractionFields, BlueprintInteractionValue } from './BlueprintInteractionFields';
import { interactionBlueprintProject, isInteractionBlueprintNode } from '../core/blueprint-interaction';
import { isUiObjectBlueprintNode } from '../core/blueprint-ui-object-nodes';
import { BlueprintUiObjectFields } from './BlueprintUiObjectFields';
import { isUiPageInterfaceNode } from '../core/ui-page-interface';
import { BlueprintTaskFields } from './BlueprintTaskFields';
import { isBlueprintTaskNode } from '../core/blueprint-tasks';
import { BlueprintChoiceFields } from './BlueprintChoiceFields';
import { isBlueprintChoiceType } from '../core/blueprint-choice';
import { numericNodeDefinition } from '../core/blueprints/numeric-registry';
import { backgroundTransitions, stageTransitionModes } from '../core/blueprints/stage-contracts';
import { stageTrackVisible } from '../core/blueprints/stage-flow-contracts';
import { stageAssetInput, stageNodeDefinition } from '../core/blueprints/stage-registry';
import { firstMusicTrack } from '../core/music-track-id';
import { Crosshair } from 'lucide-react';
import { IconButton } from './components';
import { MusicTrackInput } from './MusicTrackField';
import { blueprintComparisonOperations, blueprintMathOperations, blueprintNumericPresentation } from '../core/blueprint-presentation';
import { BlueprintFlowControlFields } from './BlueprintFlowControlFields';
import { isBlueprintFlowControl } from '../core/blueprint-flow-control';
import { BlueprintStateFields } from './BlueprintStateFields';
import { dataRowChoices, DataRowSelect } from './DataRowSelect';
import { blueprintStateScope, blueprintStateVariables } from '../core/blueprint-state';
import { uiPage, uiPages as allUiPages } from '../core/ui-pages';
import { uiAuthoringPages as uiPages } from '../core/ui-page-authoring-visibility';
import { projectGraphs } from '../core/project-resources';
import { uiAnimationPlayModes } from '../core/ui-animation-clips';
import { uiAnimationPresets } from '../core/ui-animation-presets';
import { uiControlValueType, uiInputEventComponents, uiTextInput } from '../core/ui-control-events';
import { uiButtonEvents } from '../core/ui-button-events';
import { uiComponentTargetLabels } from '../core/ui-component-targets';
import { standardUiEventPages } from '../core/ui-logic';
import { uiPageNames } from './UiNames';
import { isTimelineComponent } from '../core/timeline-component';
import { useMemo, useState, type ReactNode } from 'react';
import { parseUiComponentRouteProperty, serializeUiComponentRoute, uiComponentRouteSummary } from '../core/ui-behavior-graph';
import { uiControllerRouteKey } from '../core/ui-controller-routes';
import { uiBehaviorRouteChoices } from './ui-behavior-authoring';
import { UiControllerSourceSelect } from './UiControllerSourceSelect';
import { type BlueprintGraph, type BlueprintNode, type BlueprintPin, type Project, type VariableValue } from '../core/model';
import { isDataTableNode } from '../core/data-table-schema';
import { configureTableNode } from '../core/data-table-blueprint';
import { blueprintInputValue, blueprintKeyNames, blueprintPlaybackModes, blueprintTypeNames, defaultBlueprintValue, type BlueprintDataType } from '../core/blueprint';
import { uiProperties, uiPropertyApplies, type UiProperty } from '../core/ui';
import { uiPropertySources } from '../core/ui-properties';
import { playerPreferences } from '../core/preferences';
import { BlueprintValueInput } from './BlueprintValueInput';
import { ActorTransitionFields, BlueprintActorTransitionFields } from './ActorTransitionFields';
import { BlueprintActorMotionFields } from './CharacterMotions';
import { characterActorMotions } from '../core/actor-motion';
import { parseActorTransitions, graphShowsActors } from '../core/actor-transitions';
import { BlueprintParameterValue } from './BlueprintCallFields';
import { audioBusNames } from '../core/audio-clip';
import { VisualVariableNumberInput } from './VisualVariableNumberInput';
import { uiAnimationEasings, uiAnimationPropertyNames } from '../core/ui-animation';
import { NumberInput } from './NumberInput';
import { SpineSpeedValueInput } from './SpineSpeedInput';
import { CharacterPresetSelect, CharacterFramingSelect } from './CharacterPresets';
import { setBlueprintActorPlacementMode } from '../core/blueprint-actor-inputs';
import { ActorInstanceField, ActorLifetimeSelect } from './ActorInstanceFields';
import type { ShowActor } from '../core/actor-instance';
import { blueprintNodeAssetFilter } from '../core/blueprint-assets';
import { blueprintAssetNodeKind, blueprintAssetNodePresentation } from '../core/blueprint-asset-node';
import { AssetReferenceInput } from './AssetReferenceInput';
import { uiControlDefinition } from '../core/ui-control-properties';
import { blueprintUiPropertyControlTargets, type BlueprintUiPropertyControl } from '../core/blueprint-ui-property-control';
import { blueprintActorExpressionChoices, createBlueprintActorInputAnalysis } from '../core/blueprint-actor-inputs';
import { blueprintUiPropertyRowForPin } from '../core/blueprint-ui-property-batch';
import { blueprintUiPropertyAnalysis, BlueprintUiPropertyFields, BlueprintUiPropertyValue } from './BlueprintUiPropertyFields';
import { blueprintTransformFields, setBlueprintTransformField } from '../core/blueprint-ui-transform';
import { isUiTransform, uiTransformFields, uiTransformFieldNames, type BlueprintValue } from '../core/ui-transform-value';
import { UiTransformInput } from './UiTransformInput';
import { componentEventValueKeys, componentPageMessages, isComponentBlueprintNode } from '../core/component-v2-blueprint';
import { componentDefinitionV2 } from '../core/component-v2-contract';

export interface BlueprintFieldProps { project: Project; graph: BlueprintGraph; node: BlueprintNode; edit: (edit: (node: BlueprintNode) => void) => void }
function InlineField({ label, children }: { label: string; children: ReactNode }) { return <label className="blueprint-inline-field"><span>{label}</span>{children}</label>; }
function ButtonEventTargetField({ project, graph, node, edit, surface }: BlueprintFieldProps & { surface: 'card' | 'inspector' }) {
  const scope = typeof node.properties.uiInstanceId === 'string' && node.properties.uiInstanceId || graph.uiInstanceId;
  const choices = useMemo(() => {
    const index = immutableAuthoringIndex.ui(interactionBlueprintProject(project, { uiInstanceId: scope }));
    const pages = graph.uiPageId ? [{ id: graph.uiPageId, name: '' }] : allUiPages(project);
    const available = !scope || scope === 'base' || project.ui.instances?.some(instance => instance.id === scope);
    return new Map(pages.flatMap(({ id, name }) => {
      if (id.startsWith('ui:') && !available) return [];
      const peers = index.byPage.get(id) ?? noUiComponents;
      return uiComponentTargetLabels(peers, { scopeLabel: () => name }).filter(({ component }) => component.kind === 'button').map(({ component, label }) => [component.id, label] as const);
    }));
  }, [project, graph.uiPageId, scope]);
  const current = String(node.properties.componentId ?? ''), missing = !!current && !choices.has(current);
  return <label className="blueprint-inline-field" data-ui-button-event-target={surface}><span>目标</span>
    <select aria-label={`${node.name} · 按钮`} value={current} title={choices.get(current) ?? (missing ? `失效目标 · ${current}` : undefined)} onChange={event => { const next = event.currentTarget.value; edit(target => { target.properties.componentId = next; }); }}>
      <option value="">请选择按钮</option>{missing && <option value={current} disabled>失效目标 · {current}</option>}
      {[...choices].map(([id, label]) => <option key={id} value={id}>{label}</option>)}
    </select></label>;
}
function UiComponentRouteFields({ project, graph, node, edit }: BlueprintFieldProps) {
  const [chosenPage, setChosenPage] = useState('');
  const route = parseUiComponentRouteProperty(node);
  const mounted = project.ui.components.find(component => component.scriptBehaviors?.some(instance => instance.definition && instance.graphId === graph.id));
  const custom = !mounted && project.ui.customPages.find(page => page.components.some(component => component.scriptBehaviors?.some(instance => instance.definition && instance.graphId === graph.id)));
  const pageId = chosenPage || (route && 'pageId' in route ? route.pageId : mounted ? 'ui:' + mounted.page : custom ? custom.id : 'ui:say');
  const choices = useMemo(() => uiBehaviorRouteChoices(project, pageId), [project, pageId]);
  return <><InlineField label="浏览页面功能"><select aria-label="接线节点的功能页面" value={pageId} onChange={event => setChosenPage(event.currentTarget.value)}>
    {uiPages(project).map(page => <option key={page.id} value={page.id}>{page.name}</option>)}
  </select></InlineField><InlineField label="页面功能"><UiControllerSourceSelect label="接线节点的页面功能" value={route ? uiControllerRouteKey(route) : ''} choices={choices}
    empty="请选择页面功能" unavailable={route && uiComponentRouteSummary(route, project)} onChange={key => {
      const choice = choices.find(item => item.key === key);
      edit(target => { if (choice) target.properties.route = serializeUiComponentRoute(choice.route); else delete target.properties.route; });
    }} /></InlineField></>;
}
const actorInputAnalyses = new WeakMap<Project, ReturnType<typeof createBlueprintActorInputAnalysis>>();
export function blueprintActorInputSnapshot(project: Project, graph: BlueprintGraph, node: BlueprintNode) {
  let analysis = actorInputAnalyses.get(project);
  if (!analysis) { analysis = createBlueprintActorInputAnalysis(project); actorInputAnalyses.set(project, analysis); }
  return analysis(graph, node);
}
export function BlueprintActorInputMessages({ project, graph, node }: Pick<BlueprintFieldProps, 'project' | 'graph' | 'node'>) {
  const actor = blueprintActorInputSnapshot(project, graph, node);
  return <>{actor.problems.map(problem => <small key={problem.code} role="status">{problem.message}</small>)}</>;
}
export function blueprintActorMotionFields({ project, graph, node, edit }: BlueprintFieldProps) {
  if (node.type !== 'showCharacter' && node.type !== 'hideCharacter') return [];
  const { characterId } = blueprintActorInputSnapshot(project, graph, node);
  const phases = node.type === 'showCharacter' ? [['enter', 'actorMotion'], ['exit', 'actorExitMotion']] as const : [['exit', 'actorMotion']] as const;
  return phases.flatMap(([phase, key]) => {
    const raw = node.properties[key];
    return (raw !== undefined && raw !== '' || characterId && characterActorMotions(project, characterId, phase).length)
      ? [<BlueprintActorMotionFields key={key} project={project} characterId={characterId} phase={phase} raw={raw} onChange={value => edit(target => { target.properties[key] = value; })} />]
      : [];
  });
}
export function BlueprintInlineValue({ project, graph, node, pin, edit, label: labelOverride, inputOptions, onLocateComponent, surface = 'inspector' }: BlueprintFieldProps & { pin: BlueprintPin; label?: string; surface?: 'card' | 'inspector'; onLocateComponent?: (id: string) => void; inputOptions?: { type?: BlueprintDataType; fallback?: BlueprintValue; assetKind?: 'image' | 'audio'; min?: number; max?: number; step?: number | 'any' } }) {
  if (node.type === 'uiComponentRoute' && pin.id === 'target') return <small>连接“读取输入”的组件输出</small>;
  if (pin.dataType === 'tableRow' && pin.id === 'row') return <small>连接数据行或关联行</small>;
  if (node.type === 'tableRow' && pin.id === 'rows') return <small>连接“查询数据表”</small>;
  if (pin.dataType === 'uiObject') return <small>需要对象连线</small>;
  const uiIndex = () => immutableAuthoringIndex.ui(project);
  const key = pin.id === 'first_index' ? 'firstIndex' : pin.id === 'last_index' ? 'lastIndex' : pin.id;
  const value = blueprintInputValue(node, pin.id) ?? inputOptions?.fallback, label = labelOverride ?? `${node.name} · ${pin.name}`;
  if (isInteractionBlueprintNode(node.type)) return <BlueprintInteractionValue project={project} graph={graph} node={node} pin={pin} edit={edit} label={label} compact={surface === 'card'} />;
  const change = (value: BlueprintValue | undefined) => edit(target => { if (value === undefined) delete target.properties[key]; else target.properties[key] = value; if (key === 'componentId' && target.type === 'setUiControlRange') { const component = authoringItem(uiIndex().byId, value), range = component && uiControlDefinition(project,component)?.range; if (range) Object.assign(target.properties, {minimum:range.min,maximum:range.max,step:range.step}); } if (key === 'characterId') target.properties.expressionId = ''; if (key === 'pageId' && ['getVariable', 'setVariable'].includes(target.type) && blueprintStateScope(project, target) === 'page') { const variable = blueprintStateVariables(project, graph, 'page', String(value ?? ''))[0]; target.properties.variableId = variable?.id ?? ''; if (target.type === 'setVariable') target.properties.value = variable?.initial ?? 0; } });
  if (node.type === 'setTableField' && key === 'value') {
    const column = project.dataTables?.find(table => table.id === node.properties.tableId)?.structure.columns.find(column => column.id === node.properties.columnId);
    if (column?.targetTableId) return <DataRowSelect label={label} value={String(value ?? '')} write={change}
      choices={dataRowChoices(project.dataTables?.find(table => table.id === column.targetTableId))} />;
    if (column?.enumeration) return <select aria-label={label} value={String(value)} onChange={event => change(event.target.value)}>
      {column.enumeration.options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
    </select>;
    if (column?.type === 'asset') return <AssetReferenceInput project={project} kind="image" label={label} value={String(value ?? '')} empty="无图片" onChange={id => change(id ?? '')} />;
  }
  if (pin.dataType === 'uiTransform') return <UiTransformInput label={label} summaryLabel={surface === 'card' ? '变换' : undefined} value={isUiTransform(node.properties[key]) ? node.properties[key] : undefined} fallback={isUiTransform(pin.defaultValue) ? pin.defaultValue : undefined} onChange={change} />;
  if (node.type === 'setUiProperty' && blueprintUiPropertyRowForPin(node, pin.id)) return <BlueprintUiPropertyValue project={project} graph={graph} node={node} pin={pin} edit={edit} label={label} surface={surface} />;
  if (node.type === 'setSpineSpeed' && pin.id === 'speed') {
    return <SpineSpeedValueInput value={value ?? 1} onChange={change} label={label} />;
  }
  const playback = pin.id === 'componentId' && uiPlaybackNodeKind(node.type);
  if (playback) return <PlaybackTargetField {...{ project, graph, node, edit, label, surface, onLocateComponent }} kind={playback} />;
  if (node.type === 'playAudio' && pin.id === 'assetId') return <AssetReferenceInput project={project} compact={surface === 'card'} preview={surface === 'inspector'} kind="audio" label={label}
    value={typeof value === 'string' ? value : undefined} empty="沿用组件素材" onChange={change} />;
  const modes = pin.dataType === 'boolean' && blueprintPlaybackModes(node.type, pin.id);
  if (modes && typeof value === 'boolean') return <select aria-label={label} value={String(value)} onChange={event => change(event.currentTarget.value === 'true')}>
    <option value="true">{modes.true}</option><option value="false">{modes.false}</option>
  </select>;
  if (node.type === 'playSpine' && pin.id === 'animation') return <PlaybackAnimationField {...{ project, graph, node, edit, label, surface }} component={blueprintUiPropertyAnalysis(project).component(graph, node)} />;
  const called = ['callFunction', 'callMacro', 'startTask', 'debounce'].includes(node.type) ? projectGraphs(project).find(graph => graph.id === node.properties.graphId) : undefined;
  const argument = called?.exposedInputs.find(input => `arg_${input.id}` === pin.id);
  if (called?.native && argument) return <span title="旧脚本参数仅供查阅">{String(value ?? argument.defaultValue ?? '')}</span>;
  if (called && argument && isTimelineComponent(called) && pin.dataType === 'asset') return <div className="timeline-default-asset"><BlueprintParameterValue compact={surface === 'card'} project={project} graph={called} pin={argument} label={label} value={value ?? argument.defaultValue ?? ''} onChange={change} /><button type="button" className="text-button" title="未传入时沿用时间轴内的默认素材" aria-label={label + ' · 使用默认素材'} disabled={!Object.hasOwn(node.properties, key)} onClick={() => change(undefined)}>默认</button></div>;
  const componentField = (control: ReactNode) => pin.dataType !== 'component' || !onLocateComponent ? control : <div className="blueprint-reference-value">{control}<IconButton title={label + ' · 在设计中定位'} disabled={!value || !authoringItem(uiIndex().byId, value)} onClick={() => onLocateComponent(String(value))}><Crosshair size={13} /></IconButton></div>;
  if (called && argument) return componentField(<BlueprintParameterValue compact={surface === 'card'} project={project} graph={called} pin={argument} label={label} value={value ?? defaultBlueprintValue(pin.dataType)} onChange={change} componentIds={argument.dataType === 'component' && graph.uiPageId ? (uiIndex().byPage.get(graph.uiPageId) ?? noUiComponents).map(item => item.id) : undefined} />);
  if (surface === 'inspector' && node.type === 'savedAction' && pin.id === 'clip_volume' && typeof value === 'number') return <VisualVariableNumberInput settings={{ min: 0, max: 1, factor: 100, unit: '%', step: 1 }} value={value} onValue={change} aria-label={label} />;
  const options = pin.id === 'clip_bus' && node.type === 'savedAction' ? audioBusNames : pin.id === 'direction' && node.type === 'shake' ? { horizontal: '横向', vertical: '纵向' }
    : pin.id === 'modalMode' && node.type === 'showUiPage' ? { page: '沿用页面设置', modal: '拦截底层输入', modeless: '仅本层控件', passthrough: '完全穿透，仅显示' }
    : pin.id === 'saveMode' && node.type === 'showUiPage' ? { save: '保存游戏', load: '读取存档' }
    : pin.id === 'reason' && node.type === 'closeUiPage' ? { completed: '完成', cancelled: '取消' }
    : pin.id === 'effect' && node.type === 'showChapter' ? { '': '作品默认', ink: '笔触消散', fade: '淡入淡出', none: '无' } : undefined;
  if (options) return <select aria-label={label} value={String(value ?? '')} onChange={event => change(event.target.value)}>{!Object.hasOwn(options, String(value ?? '')) && <option value={String(value ?? '')}>{value ? '失效选项 · ' + value : '请选择'}</option>}{Object.entries(options).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>;
  if (pin.id === 'pageId' && isUiPageInterfaceNode(node.type)) return <BlueprintPageTarget project={project} graph={graph} node={node} edit={edit} />;
  if (pin.id === 'pageId') return <select aria-label={label} value={String(value ?? '')} onChange={event => change(event.target.value)}><option value="">选择页面</option>{!!value && !uiPage(project, String(value)) && <option value={String(value)}>缺失页面 · {String(value)}</option>}{uiPages(project).map(page => <option key={page.id} value={page.id} disabled={node.type === 'showUiPage' && (page.disabled || !!page.openProblem)} title={page.openProblem}>{page.name}{page.disabled ? '（已停用）' : node.type === 'showUiPage' && page.openProblem ? '（系统上下文）' : ''}</option>)}</select>;
  const actor = ['showCharacter', 'hideCharacter'].includes(node.type) && ['instanceId', 'presetId', 'expressionId', 'framingId'].includes(pin.id) ? blueprintActorInputSnapshot(project, graph, node) : undefined;
  const character = actor?.character;
  const actorField = (control: ReactNode) => <>{control}{actor && surface === 'inspector' && <>
    {actor.characterLinked || actor.runtimeCharacter || !character ? <small>{actor.characterDescription}{pin.id === 'expressionId' && actor.runtimeCharacter ? ' 留空使用实际角色的默认表情，也可输入适用于实际角色的表情名称。' : pin.id === 'presetId' && actor.runtimeCharacter ? ' 留空使用手动位置；default 表示实际角色默认站位，left／center／right 为通用站位。' : ''}</small> : null}
  </>}</>;
  if (pin.id === 'characterId' && node.type === 'showCharacter') return <select aria-label={label} value={String(value ?? '')} onChange={event => change(event.target.value)}><option value="">当前台词角色（自动）</option>{!!value && !project.characters.some(character => character.id === value) && <option value={String(value)}>缺失角色 · {String(value)}</option>}{project.characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>;
  if (pin.id === 'lifetime') return <ActorLifetimeSelect value={(value || undefined) as ShowActor['lifetime']} label={label} onChange={value => change(value ?? '')} />;
  if (pin.id === 'instanceId') return actorField(<ActorInstanceField project={project} characterId={character?.id} value={String(value ?? '')} label={label} onChange={value => change(value ?? '')} />);
  if (pin.id === 'presetId' && character) return actorField(<CharacterPresetSelect project={project} characterId={character.id} value={String(value ?? '')} label={label} allowManual={surface !== 'inspector'} onChange={next => {
    if (next || node.type !== 'showCharacter') change(next);
    else edit(draft => setBlueprintActorPlacementMode(project, graph, draft, 'manual'));
  }} />);
  if (pin.id === 'framingId' && node.type === 'showCharacter') return actorField(<CharacterFramingSelect project={project} characterId={character?.id} value={String(value ?? '')} label={label} onChange={change} />);
  if (pin.id === 'expressionId' && character) {
    const choices = blueprintActorExpressionChoices(character, value);
    return actorField(<select aria-label={label} value={String(value ?? '')} onChange={event => change(event.target.value)}><option value="">默认表情</option>{choices.map(choice => <option key={choice.value} value={choice.value}>{choice.label}</option>)}</select>);
  }
  const filter = pin.dataType === 'asset' ? stageAssetInput(node.type, pin.id)?.resource ?? blueprintNodeAssetFilter(node, pin.id, project) : undefined;
  const numeric = blueprintNumericPresentation(node, pin.id);
  const candidates = pin.dataType !== 'component' ? noUiComponents : graph.uiPageId ? (uiIndex().byPage.get(graph.uiPageId) ?? noUiComponents) : uiIndex().all;
  const componentIds = pin.dataType !== 'component' ? undefined : isUiControlOptionNode(node.type) ? candidates.filter(component => uiControlDefinition(project, component)?.choice).map(component => component.id) : graph.uiPageId ? candidates.map(component => component.id) : undefined;
  const control = <BlueprintValueInput compact={surface === 'card'} componentIds={componentIds} project={project} label={label} type={pin.dataType} value={value} onChange={change} assetKind={filter?.kind} assetCategory={filter?.category} {...numeric} {...inputOptions} />;
  if (actor) return actorField(control);
  return componentField(control);
}

/** Property-only settings sit beside the data pins, so ordinary edits need no inspector. */
export function BlueprintNodeFields({ project, graph, node, edit, surface = 'card' }: BlueprintFieldProps & { surface?: 'card' | 'inspector' }) {
  if (isUiObjectBlueprintNode(node.type)) return <BlueprintUiObjectFields project={project} graph={graph} node={node} edit={edit} />;
  if (isInteractionBlueprintNode(node.type)) return <BlueprintInteractionFields key={node.id} project={project} graph={graph} node={node} edit={edit} />;
  if (node.type === 'uiComponentRoute') return <UiComponentRouteFields key={node.id} project={project} graph={graph} node={node} edit={edit} />;
  if (isComponentBlueprintNode(node.type)) {
    const definition = componentDefinitionV2(graph), setProperty = (key: string, value: string) => edit(target => { target.properties[key] = value; });
    const states = (definition?.state ?? []).map(state => ({ id: state.id, name: `${state.name} · ${state.type}` }));
    const variables = (definition?.capabilities?.variables ?? []).map(capability => ({ id: capability.fieldId, name: graph.exposedInputs.find(pin => pin.id === capability.fieldId)?.name ?? capability.fieldId }));
    const messages = (definition?.messages ?? []).map(message => ({ id: message.name, name: `${message.name}${message.payloadType ? ` · ${message.payloadType}` : ''}` }));
    const pageMessages = componentPageMessages(project).filter(item => item.compatible).map(item => ({ id: item.message.name, name: `${item.message.name}${item.message.payloadType ? ` · ${item.message.payloadType}` : ''}` }));
    if (node.type === 'getComponentEventValue') return <InlineField label="事件数据"><select aria-label="组件事件数据" value={String(node.properties.key ?? 'self')} onChange={event => setProperty('key', event.currentTarget.value)}>{Object.entries(componentEventValueKeys).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select><small>定时事件提供累计次数与累计秒数；值类型会随选择更新。</small></InlineField>;
    if (node.type === 'getComponentState' || node.type === 'setComponentState') return <InlineField label="实例状态"><select aria-label="组件实例状态" value={String(node.properties.stateId ?? '')} onChange={event => setProperty('stateId', event.currentTarget.value)}><option value="">选择组件状态</option>{states.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></InlineField>;
    if (node.type === 'getComponentVariable' || node.type === 'setComponentVariable') return <InlineField label="作品变量字段"><select aria-label="组件作品变量字段" value={String(node.properties.fieldId ?? '')} onChange={event => setProperty('fieldId', event.currentTarget.value)}><option value="">选择已授权字段</option>{variables.filter(item => node.type === 'getComponentVariable' || definition?.capabilities?.variables?.find(capability => capability.fieldId === item.id)?.access === 'readWrite').map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></InlineField>;
    if (node.type === 'sendComponentMessage') return <InlineField label="发送消息"><select aria-label="组件消息名称" value={String(node.properties.message ?? '')} onChange={event => setProperty('message', event.currentTarget.value)}><option value="">选择已授权消息</option>{messages.filter(item => definition?.capabilities?.emits?.includes(item.id)).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></InlineField>;
    if (node.type === 'eventComponentMessage') return <><InlineField label="页面"><select aria-label="组件消息所属页面" value={String(node.properties.pageId ?? graph.uiPageId ?? '')} disabled={!!graph.uiPageId} onChange={event => setProperty('pageId', event.currentTarget.value)}><option value="">选择此事件图所属页面</option>{uiPages(project).map(page => <option key={page.id} value={page.id}>{page.name}</option>)}</select></InlineField><InlineField label="订阅消息"><select aria-label="收到组件消息名称" value={String(node.properties.message ?? '')} onChange={event => setProperty('message', event.currentTarget.value)}><option value="">选择页面可用消息</option>{pageMessages.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></InlineField></>;
    return null;
  }
  if (node.type === 'makeUiTransform') {
    const fields = blueprintTransformFields(node);
    return <details className="blueprint-transform-fields" open={surface === 'inspector' || undefined}><summary>选择覆盖项（{fields.length}）</summary>{uiTransformFields.map(field => {
      const linked = graph.links.some(link => link.toNodeId === node.id && link.toPinId === field);
      return <label className="blueprint-inline-field" key={field} title={linked ? '请先断开此项连线后再移除。' : undefined}><input type="checkbox" aria-label={`提供${uiTransformFieldNames[field]}引脚`} checked={fields.includes(field)} disabled={linked} onChange={event => edit(target => setBlueprintTransformField(target, field, event.target.checked))} /><span>{uiTransformFieldNames[field]}</span></label>;
    })}</details>;
  }
  const uiIndex = () => immutableAuthoringIndex.ui(project);
  if (node.type === 'setUiProperty') return <BlueprintUiPropertyFields project={project} graph={graph} node={node} edit={edit} surface={surface} />;
  const assetReference = blueprintAssetNodePresentation(project, node);
  if (assetReference) {
    const value = blueprintInputValue(node, 'value');
    const control = <AssetReferenceInput project={project} kind={assetReference.kind} category="all" compact={surface === 'card'} label={assetReference.kindName} value={typeof value === 'string' ? value : undefined} onChange={value => edit(target => {
      if (blueprintAssetNodeKind(target) === assetReference.kind) target.properties.value = value ?? '';
    })} />;
    return surface === 'card' ? control : <><InlineField label="素材">{control}</InlineField>{assetReference.missing && <small role="status">{assetReference.name}；原引用已保留，请重新选择。</small>}</>;
  }
  const propertyControls = blueprintUiPropertyAnalysis(project);
  const set = (key: string, value: BlueprintValue) => edit(target => {
    target.properties[key] = value;
    if (isDataTableNode(target.type) && ['tableId', 'columnId', 'mode'].includes(key)) {
      const table = project.dataTables?.find(item => item.id === target.properties.tableId);
      configureTableNode(target, table, key === 'columnId' ? table?.structure.columns.find(item => item.id === value) : undefined);
    }
    if (key === 'variableId' && target.type === 'setVariable') target.properties.value = project.variables.find(variable => variable.id === value)?.initial ?? 0;
    if (key === 'preference' && target.type === 'setPlayerPreference') target.properties.value = playerPreferences[value as keyof typeof playerPreferences]?.initial ?? 1;
  });
  const inspectorLabels: Record<string, string> = node.type === 'literal' ? { type: '固定值类型', value: '固定值' } : node.type === 'compare' ? { type: '比较的数据类型', operator: '比较方式' } : node.type === 'math' ? { operation: '计算方式' } : {};
  const fieldLabel = (key: string, label: string) => surface === 'inspector' ? inspectorLabels[key] ?? label : label;
  const accessibleLabel = (key: string, label: string) => surface === 'inspector' && inspectorLabels[key] ? inspectorLabels[key] : node.name + ' · ' + label;
  const select = (key: string, label: string, choices: Record<string, string>, fallback = '', retiredName?: string) => {
    const current = String(node.properties[key] ?? fallback);
    return <InlineField key={key} label={fieldLabel(key, label)}><select aria-label={accessibleLabel(key, label)} value={current} onChange={event => set(key, event.target.value)}><option value="">请选择</option>{current && !Object.hasOwn(choices, current) && <option value={current} disabled={!!retiredName}>{retiredName ? retiredName + '（旧脚本已停用）' : '失效选项 · ' + current}</option>}{Object.entries(choices).map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></InlineField>;
  };
  const list = (items: { id: string; name: string }[]) => Object.fromEntries(items.map(item => [item.id, item.name]));
  const fields: ReactNode[] = [], advancedFields: ReactNode[] = [];
  if (surface === 'inspector' && node.type === 'playAudio') {
    fields.push(<small key="audio-asset" className="blueprint-playback-hint">留空沿用音源的素材。试玩和发布时，请使用固定音频素材。</small>);
  }
  if (surface === 'inspector' && ['playUiAnimation', 'playUiAnimationPreset', 'animateUiProperty'].includes(node.type)) {
    fields.push(<small key="animation-wait" className="blueprint-playback-hint">显示、定时或悬停时要执行下一步，请{node.type === 'animateUiProperty' ? '关闭「等待结束」' : '选「立即继续」'}。</small>);
  }
  if (node.type === 'showCharacter') fields.push(<BlueprintActorInputMessages key="actor-inputs" project={project} graph={graph} node={node} />);
  const controlledPropertyHint = (target: BlueprintUiPropertyControl) => {
    const source = `参数“${target.parameterName}”`, mode = target.control.mode === 'follow' ? '单向跟随' : '双向同步';
    if (target.problem) return <small key="property-control" role="status">{target.problem} 原关联已保留；请在控件属性中修复来源。</small>;
    const behavior = node.type === 'getUiDefault' ? '读取保存的设计默认值，不读取当前参数值。'
      : node.type === 'getUiProperty' ? '读取参数驱动的当前有效值。'
      : node.type === 'resetUiProperty' ? '清除临时覆盖与动画后继续使用参数；不修改参数，也不解除关联。'
      : node.type === 'animateUiProperty' ? 'Godot 试玩和发布不能对已关联的属性播放动画，请改用未关联的属性。'
      : target.control.mode === 'follow' ? '这次赋值不会改写这一项。其他属性和控件事件仍可运行。'
      : '赋值会写回参数。共享此参数的属性随之更新；程序写入不触发用户改值事件。';
    return <small key="property-control" role={target.control.mode === 'follow' && ['setUiProperty', 'animateUiProperty', 'setSpineSpeed'].includes(node.type) ? 'status' : undefined}>{mode}{source}。{behavior}</small>;
  };
  if (isStageObjectBlueprintNode(node.type) && surface === 'inspector') fields.push(<StageObjectNodeFields key="stage-object" project={project} graph={graph} node={node} edit={edit} />);
  if (isUiPageInterfaceNode(node.type)) fields.push(<BlueprintPageFields key="pageInterface" project={project} graph={graph} node={node} edit={edit} surface={surface} />);
  if (isBlueprintTaskNode(node.type)) fields.push(<BlueprintTaskFields key="tasks" project={project} graph={graph} node={node} edit={edit} surface={surface} />);
  if (isBlueprintChoiceType(node.type)) fields.push(<BlueprintChoiceFields key="choices" project={project} graph={graph} node={node} edit={edit} surface={surface} />);
  if (['callFunction', 'callMacro'].includes(node.type) && graphShowsActors(project, String(node.properties.graphId))) advancedFields.push(<ActorTransitionFields key="actorTransitions" label="本次角色过渡" sources={{ label: '蓝图内角色与节点设置', unresolved: true }} value={parseActorTransitions(node.properties.actorTransitions)} onChange={value => set('actorTransitions', value ? JSON.stringify(value) : '')} />);
  if (['showCharacter'].includes(node.type)) advancedFields.push(<BlueprintActorTransitionFields key="actorTransitions" project={project} graph={graph} node={node} onChange={value => set('actorTransitions', value ? JSON.stringify(value) : '')} />);
  else if (['hideCharacter', 'switchScene'].includes(node.type)) fields.push(select(node.type === 'switchScene' ? 'mode' : 'transition', '过渡', node.type === 'hideCharacter' ? stageTransitionModes : backgroundTransitions, 'none'));
  advancedFields.push(...blueprintActorMotionFields({ project, graph, node, edit }));
  if (node.type === 'camera') fields.push(select('easing', '缓动', uiAnimationEasings, 'ease'));
  const numericDefinition = numericNodeDefinition(node.type);
  if (numericDefinition) {
    for (const field of numericDefinition.selectFields) fields.push(select(field.id, field.label, field.options, field.defaultValue));
  }
  if (node.type === 'math') fields.push(select('operation', '运算', blueprintMathOperations, 'add'));
  if (node.type === 'compare' || node.type === 'literal' || node.type === 'getMinigameValue') {
    const pin = node.pins.find(pin => pin.dataType !== 'exec'), actual = pin?.dataType ?? 'string';
    fields.push(<InlineField key="type" label={fieldLabel('type', '类型')}><select aria-label={accessibleLabel('type', '类型')} value={actual} onChange={event => edit(target => { const type = event.target.value as BlueprintDataType; for (const pin of target.pins) if (target.type !== 'compare' || ['a', 'b'].includes(pin.id)) { pin.dataType = type; pin.defaultValue = defaultBlueprintValue(type); delete target.properties[pin.id]; } if (target.type === 'compare') target.properties.operator = 'eq'; if (target.type === 'literal') target.properties.value = defaultBlueprintValue(type); if (target.type === 'getMinigameValue') target.properties.defaultValue = defaultBlueprintValue(type); })}>{(node.type === 'literal' ? ['number', 'string', 'boolean', 'asset', 'scene', 'character', 'ui', 'component', 'uiTransform'] : ['number', 'string', 'boolean']).map(type => <option key={type} value={type}>{blueprintTypeNames[type as BlueprintDataType]}</option>)}</select></InlineField>);
    if (node.type !== 'compare') fields.push(<InlineField key="value" label={fieldLabel('value', node.type === 'literal' ? '值' : '默认值')}><BlueprintValueInput compact={surface === 'card'} project={project} type={actual} label={accessibleLabel('value', '值')} value={node.properties[node.type === 'literal' ? 'value' : 'defaultValue']} onChange={value => set(node.type === 'literal' ? 'value' : 'defaultValue', value ?? defaultBlueprintValue(actual))} /></InlineField>);
  }
  if (node.type === 'compare') fields.push(select('operator', '比较', blueprintComparisonOperations(node.pins.find(pin => pin.id === 'a')?.dataType ?? 'number'), 'eq'));
  if (isBlueprintFlowControl(node.type)) fields.push(<BlueprintFlowControlFields key="flowControl" project={project} graph={graph} node={node} edit={edit} />);
  if (['getVariable', 'setVariable'].includes(node.type)) fields.push(<BlueprintStateFields key="state" project={project} graph={graph} node={node} edit={edit} />);
  if (isDataTableNode(node.type)) {
    const table = project.dataTables?.find(item => item.id === node.properties.tableId);
    const columns = table?.structure.columns ?? [];
    fields.push(select('tableId', '数据表', list(project.dataTables ?? [])));
    if (node.type === 'tableRow') {
      fields.push(select('mode', '行来源', { fixed: '指定行', index: '列表序号', ...(graph.uiPageId && { current: '重复列表当前行' }) }));
      if (node.properties.mode === 'fixed') {
        fields.push(select('rowId', '指定行', Object.fromEntries(dataRowChoices(table))));
      }
    } else if (node.type === 'tableField' || node.type === 'setTableField') {
      fields.push(select('columnId', '字段', list(columns.filter(column => node.type === 'tableField' || column.state))));
      const targetId = columns.find(column => column.id === node.properties.columnId)?.targetTableId;
      if (targetId) fields.push(<small key="targetTable">目标表 · {project.dataTables?.find(item => item.id === targetId)?.name ?? '已失效'}</small>);
    } else if (node.type === 'purchaseItem') {
      fields.push(select('priceId', '单价', list(columns.filter(column => column.type === 'number' && !column.state))),
        select('quantityId', '持有数量', list(columns.filter(column => column.type === 'number' && column.state))),
        select('variableId', '余额', list(project.variables.filter(item => item.type === 'number' && !item.source && !item.persistent))));
    }
  }
  if (node.type === 'getGameData') fields.push(<label key="gameData" className="blueprint-inline-field"><span>游戏数据</span><select aria-label={node.name + ' · 游戏数据'} value={String(node.properties.field ?? '')} onChange={event => edit(target => { target.properties.field = event.target.value; })}><option value="">选择只读数据</option>{gameDataGroups(gameData.filter(entry => !entry.list)).map(group => <optgroup key={group.name} label={group.name}>{group.entries.map(entry => <option key={entry.key} value={entry.key}>{entry.name}</option>)}</optgroup>)}</select></label>);
  if (node.type === 'getInput') fields.push(select('inputId', '输入参数', list(graph.exposedInputs)));
  if (node.type === 'setOutput') fields.push(select('outputId', '输出参数', list(graph.exposedOutputs)));
  if (['callFunction', 'callMacro'].includes(node.type)) {
    const graphs = projectGraphs(project);
    const called = graphs.find(item => item.id === node.properties.graphId);
    const candidates = graphs.filter(item => !item.native && item.id !== graph.id && isTimelineComponent(called) === isTimelineComponent(item));
    fields.push(select('graphId', isTimelineComponent(called) ? '时间轴预设' : '调用蓝图', list(candidates), '', called?.native ? called.name : undefined));
    if (called?.native) fields.push(<small key="retired" role="alert">「{called.name}」来自已停用的 Ren’Py 扩展，请更换蓝图。</small>);
  }
  if (node.type === 'effect') fields.push(select('effectId', '演出效果', list(project.effects)));
  if (isUiControlOptionNode(node.type)) fields.push(<BlueprintControlOptionFields key="control-options" project={project} graph={graph} node={node} edit={edit} />);
  if (node.type === 'focusUiComponent') fields.push(<small key="focus-contract">“请求已接受”只表示已排队；后一个被接受的请求替换前一个。实际焦点在宿主刷新后通过只读“输入焦点”查询。隐藏、禁用、只读、模态遮挡或离页取消旧请求，程序聚焦/释放不触发文字提交。</small>);
  if (['setUiControlRange', 'resetUiControlRange'].includes(node.type)) {
    fields.push(<small key="range-contract">范围限制本控件的有效显示值，不改控件当前值的来源，也不触发用户改值事件。上下限可相等，步长必须大于 0；玩家设置不能超出引擎边界。{node.type === 'resetUiControlRange' ? '重置只清除范围覆盖；已关联的范围参数与控制方式保持不变。' : '下限、上限和步长会先一起检查，再一次写入。'}</small>);
    if (node.type === 'setUiControlRange') {
      const controlled = propertyControls.writes(graph, node), invalid = controlled.find(item => item.problem), following = controlled.filter(item => item.control.mode === 'follow'), syncing = controlled.filter(item => item.control.mode === 'sync');
      if (invalid) fields.push(<small key="range-invalid" role="status">{invalid.problem} 请先修复范围属性的来源；本次整组范围不会写入。</small>);
      else if (following.length) fields.push(<small key="range-follow" role="status">{blueprintUiPropertyControlTargets(following)}为单向跟随参数，本次范围设置不会写入任何一项。</small>);
      else if (syncing.length) fields.push(<small key="range-sync">{blueprintUiPropertyControlTargets(syncing)}为双向同步，范围修改会写回相应参数。</small>);
      else if (propertyControls.contextDependent(graph, node)) fields.push(<small key="range-dynamic">按运行时控件的各项控制方式写入；任一项为单向跟随或数值无效时，整组范围都不修改。</small>);
    }
  }
  if (['getUiProperty', 'getUiDefault', 'resetUiProperty'].includes(node.type)) {
    const component = propertyControls.component(graph, node);
    fields.push(select('property', '组件属性', Object.fromEntries(Object.entries(uiProperties).filter(([key, info]) => (node.type !== 'resetUiProperty' || info.writable) && (!component || uiPropertyApplies(component, key as UiProperty, project))).map(([key, value]) => [key, value.name])), 'visible'));
    const info = uiProperties[node.properties.property as UiProperty];
    const target = propertyControls.property(graph, node);
    if (info?.unit && ['getUiProperty', 'getUiDefault'].includes(node.type)) fields.push(<small key="unit">单位：{info.unit}</small>);
    if (info?.description) fields.push(<small key="property-description">{info.description}</small>);
    if (target) fields.push(controlledPropertyHint(target));
    else if (propertyControls.contextDependent(graph, node) && node.type === 'resetUiProperty') fields.push(<small key="property-control">重置清除临时覆盖与动画，保留运行时控件的参数关联。</small>);
    if (!target && component && info && surface === 'inspector') fields.push(<small key="property-sources">{uiPropertySources(component, node.properties.property as UiProperty).join(' → ')}</small>);
  }
  if (node.type === 'playUiAnimation' || node.type === 'stopUiAnimationPlayback') fields.push(<InlineField key="animationId" label="界面动画">
    <PlaybackClipField {...{ project, graph, node, edit, surface }} label={accessibleLabel('animationId', '界面动画')} />
  </InlineField>);
  if(node.type==='playUiAnimationPreset') fields.push(select('presetId','通用动画预设',list(uiAnimationPresets(project.ui).map(preset=>({id:preset.id,name:preset.name+' · '+preset.duration+' 秒'})))));
  if (node.type === 'playUiAnimation') fields.push(select('playMode', '播放方向', uiAnimationPlayModes, 'forward'));
  if (node.type === 'playUiAnimation' && surface === 'inspector') {
    const controlled = propertyControls.writes(graph, node), invalid = controlled.find(item => item.problem), following = controlled.filter(item => item.control.mode === 'follow'), syncing = controlled.filter(item => item.control.mode === 'sync');
    if (invalid) fields.push(<small key="animation-invalid" role="status">{invalid.problem} 请先修复对应轨道属性的来源；这段动画不会启动。</small>);
    else if (following.length) fields.push(<small key="animation-follow" role="status">{blueprintUiPropertyControlTargets(following)}为单向跟随参数，这段动画不会启动。请调整对应轨道，或将属性改为双向同步/默认设置。</small>);
    else if (syncing.length) fields.push(<small key="animation-sync">{blueprintUiPropertyControlTargets(syncing)}为双向同步，动画变化会写回相应参数，关联属性随之更新。</small>);
  }
  if(node.type==='animateUiProperty'||node.type==='stopUiAnimation'){
    const component=propertyControls.component(graph, node);
    const choices=Object.fromEntries(Object.entries(uiAnimationPropertyNames).filter(([key])=>!component||uiPropertyApplies(component,key as UiProperty,project)));
    fields.push(select('property','动画属性',node.type==='stopUiAnimation'?{all:'全部属性',...choices}:choices,node.type==='stopUiAnimation'?'all':'opacity'));
    if(node.type==='animateUiProperty') {
      fields.push(select('easing','缓动',uiAnimationEasings,'ease'));
      const target = propertyControls.property(graph, node);
      if (target) fields.push(controlledPropertyHint(target));
      else if (propertyControls.contextDependent(graph, node)) fields.push(<small key="animation-control">运行时按目标属性的控制方式处理：单向跟随不启动动画，双向同步将动画变化写回参数。</small>);
    }
  }
  if (node.type === 'setSpineSpeed') { const target = propertyControls.property(graph, node, 'spineSpeed'); if (target) fields.push(controlledPropertyHint(target)); }
  if (node.type === 'playSpine') {
    const target = propertyControls.property(graph, node, 'spineLoop');
    if (target?.problem) fields.push(controlledPropertyHint(target));
    else if (target) fields.push(<small key="spine-loop-control">循环方式{target.control.mode === 'follow' ? `单向跟随参数“${target.parameterName}”，播放仍会执行，循环输入沿用参数值。` : `与参数“${target.parameterName}”双向同步，本次循环输入会写回参数。`}</small>);
  }
  if (['getPlayerPreference', 'setPlayerPreference'].includes(node.type)) fields.push(select('preference', '玩家选项', Object.fromEntries(Object.entries(playerPreferences).map(([key, value]) => [key, value.name])), 'musicVolume'));
  const route = stageNodeDefinition(node.type)?.route;
  if (route && 'select' in route) {
    const field = route.select;
    fields.push(select(field.id, field.label, field.options, field.defaultValue));
  }
  if (route && stageTrackVisible(route, node.properties)) {
    fields.push(<InlineField key="music-track" label="背景音乐轨道"><MusicTrackInput value={typeof node.properties.track === 'number' ? node.properties.track : undefined} label={accessibleLabel('track', '背景音乐轨道')} onChange={track => edit(target => { if (track === firstMusicTrack) delete target.properties.track; else target.properties.track = track; })} /></InlineField>);
  }
  if (node.type === 'eventClick' || node.type === 'eventButton') fields.push(<ButtonEventTargetField key="componentId" project={project} graph={graph} node={node} edit={edit} surface={surface} />);
  if (node.type === 'eventTextCommitted' || node.type === 'eventValueChanged') {
    const textCommit = node.type === 'eventTextCommitted', supportsEvent = textCommit ? uiTextInput : uiControlValueType;
    const choices = uiInputEventComponents(project, graph.uiPageId, node.properties.uiInstanceId || graph.uiInstanceId)
      .filter(component => supportsEvent(project, component)).map(component => ({ id: component.id, name: component.name || component.text || component.id }));
    fields.push(select('componentId', textCommit ? '输入控件' : '控件', list(choices)));
  }
  if (node.type === 'eventImage') fields.push(select('componentId', '图片', list((graph.uiPageId ? (uiIndex().byPage.get(graph.uiPageId) ?? noUiComponents) : uiIndex().all).filter(c => c.kind === 'image').map(c => ({ id: c.id, name: c.name || c.text || c.id })))), select('trigger', '触发时机', uiImageEvents, 'loaded'));
  if (node.type === 'eventSpine' || node.type === 'eventVideo') {
    const spine = node.type === 'eventSpine', label = spine ? '骨骼' : '视频';
    fields.push(<InlineField key="componentId" label={label}><PlaybackTargetField {...{ project, graph, node, edit, surface }} label={accessibleLabel('componentId', label)} kind={spine ? 'spine' : 'video'} /></InlineField>,
      select('trigger', '触发时机', spine ? uiSpineEvents : uiVideoEvents, spine ? 'completed' : 'ended'));
  }
  if(node.type==='eventButton')fields.push(select('trigger','触发时机',Object.fromEntries(Object.entries(uiButtonEvents).map(([id,e])=>[id,e.name+' · '+e.unreal])),'hover'));
  if (!graph.uiPageId&&(node.type === 'eventKey' || node.type === 'eventTimer')) fields.push(select('pageId', '界面', list([...project.ui.customPages, ...standardUiEventPages.filter(page => !project.ui.disabledPages?.includes(page.name)).map(page => ({...page,name:uiPageNames[page.name as keyof typeof uiPageNames]}))])));
  if (!graph.uiPageId&&['eventKey','eventTimer'].includes(node.type) && String(node.properties.pageId ?? '').startsWith('ui:')) fields.push(select('uiInstanceId', '作用方案', {'':'所有方案',base:'默认界面',...Object.fromEntries((project.ui.instances??[]).map(instance=>[instance.id,instance.name]))}));
  if (node.type === 'eventKey') fields.push(select('key', '按键', blueprintKeyNames, 'K_SPACE'));
  if (node.type === 'eventTimer') {
    fields.push(<InlineField key="interval" label="间隔秒数"><NumberInput aria-label={`${node.name} · 间隔秒数`} value={Number(node.properties.interval ?? 1)} onChange={event => set('interval', event.target.valueAsNumber)} /></InlineField>);
    fields.push(<InlineField key="repeat" label="循环"><input type="checkbox" aria-label={`${node.name} · 循环`} checked={node.properties.repeat !== false} onChange={event => set('repeat', event.target.checked)} /></InlineField>);
  }
  if (node.type === 'finishMinigame') fields.push(select('result', '结果', { success: '成功', failure: '失败', cancel: '取消' }, 'success'));
  if (['setMinigameValue', 'getMinigameValue', 'sceneAction', 'comment'].includes(node.type)) {
    const key = node.type === 'comment' ? 'text' : node.type === 'sceneAction' ? 'command' : 'key';
    fields.push(<InlineField key={key} label={key === 'key' ? '状态名称' : '内容'}><input aria-label={`${node.name} · 内容`} value={String(node.properties[key] ?? '')} onChange={event => set(key, event.target.value)} /></InlineField>);
  }
  return <>{fields}{advancedFields.length > 0 && (surface === 'inspector' ? advancedFields : <details className="blueprint-node-advanced"><summary>高级角色过渡{node.properties.actorTransitions && <small>已自定义</small>}</summary>{advancedFields}</details>)}</>;
}
import { StageObjectNodeFields } from './StageObjectNodeFields';
import { isStageObjectBlueprintNode } from '../core/stage-object-blueprint';
