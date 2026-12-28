import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, Edit3, Film, Gauge, Image as ImageIcon, Layers, List, MousePointer2, Music, Scan, SlidersHorizontal, Sparkles, Square, Trash2, Type, X } from 'lucide-react';
import type { BlueprintGraph, Project, UiButtonState, UiComponent } from '../core/model';
import { uiParameterCandidates } from '../core/ui-parameter-object-authoring';
import { isUiPageMedia, uiPageMediaFields, uiPageMediaNames } from '../core/ui-page-media';
import { uiBuiltinAdapter } from '../core/ui-builtin-components';
import { hasUiPresenterWiring } from '../core/ui-system-presenters';
import { resolveUiControllerPage } from '../core/ui-controller-routes';
import type { uiTableAuthoring } from '../core/ui-table-authoring';
import { UiTableControlField, UiTableField } from './UiTableRepeatFields';
import { uiInspectorMemberSearch } from '../core/ui-inspector-search';
import { uiInspectorMemberDescription, type UiInspectorEditor } from '../core/ui-inspector-sections';
import { uiInspectorViewComponent } from '../core/ui-inspector-collection';
import { collectionSupports } from '../core/ui-collection-layout';
import type { UiHierarchyRow } from '../core/ui-hierarchy';
import { addUiObjectComponent, addUiObjectInputReceiver, addUiObjectPageMedia, addUiObjectStageDisplay, moveUiObjectComponent, removeUiObjectComponent, setUiObjectStageDisplayFit, uiObjectComponentOptions, uiObjectInputReceiverProblem, uiObjectMembers, uiObjectRemovalProblem, uiObjectStageDisplayProblem } from '../core/ui-objects';
import { projectUiObjectComponents } from '../core/ui-object-projection';
import { uiInstalledComponentType, type UiObjectInventory } from '../core/ui-object-inventory';
import { uiComponentCatalog } from '../core/ui-component-catalog';
import { uiPlaybackComponent, uiPlaybackGuidance, uiPlaybackPlacementHint, uiPlaybackRowProblem } from '../core/ui-player-capabilities';
import { componentName, componentNames, uiStageDisplayName } from '../core/ui-names';
import { UiPropertyGroup } from './UiPropertyGroup';
import { UiPropertyControlProvider, UiPropertyControlRepairs } from './UiPropertyControl';
import { UiInspectorContent } from './UiInspectorContent';
import { UiCommonAppearance } from './UiCommonAppearance';
import { UiComponentRegionFields } from './UiComponentRegionFields';
import { UiTextStyleFields } from './UiTextStyleFields';
import { UiInspectorOpacity } from './UiInspectorVisibility';
import { UiInspectorInteraction, UiInspectorVisibilityRule } from './UiInspectorInteraction';
import { UiCollectionInspector } from './UiCollectionInspector';
import { UiPreferenceFields } from './PlayerPreferences';
import { UiFlowInspector } from './UiFlowInspector';
import { UiPageMediaFields } from './UiPageMediaFields';
import { UiAudioSourceFields } from './UiAudioSourceFields';
import { addUiAudioSource } from '../core/ui-audio-source';
import { UiPropertyCapabilities } from './UiPropertyCapabilities';
import { UiObjectButtonBehaviors, UiObjectInteractionImages, type uiInspectorMemberLabels } from './UiObjectComponents';
import { UiPageControllerInspector, UiPageControllerLinkNotice, uiPageControllerLinks, uiPageControllerProperties, uiPageControllerTextLink, type UiInspectorSelectSource } from './UiPageControllerInspector';
import { UiScriptBehaviors } from './UiScriptBehaviors';
import { UiComponentCardList, type UiInspectorCard } from './UiComponentCardList';
import { UiComponentMenu, type UiBuiltinMenuItem } from './UiComponentMenu';
import { gameRuntimeObjectCards } from './GameRuntimeObjectCards';
import { uiBuiltinMenuItemsForHost } from './ui-builtin-authoring';
import { useUiInspectorContext, useUiInspectorGroupPreference } from './UiInspectorContext';
import { Field } from './components';
import { UiComponentActiveToggle, uiInspectorInactiveSource } from './UiActiveCheckbox';
import type { FlowInspectorTarget } from './UiFlowEditing';
import type { Commit, EditUiComponent } from './editor';
import type { AssetUrl } from './StageEditor';
import { UiDropdownMenu, type UiMenuItem } from './UiDropdownMenu';
import { useComponentDefinitionActions } from './ComponentDefinitionMenu';

export { UiDropdownMenu, type UiMenuItem } from './UiDropdownMenu';

export function UiCapabilitiesDialog({ project, targets, initialTargetId, onClose }: {
  project: Project;
  targets: readonly { id: string; label: string; component: UiComponent }[];
  initialTargetId: string;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [selectedId, setSelectedId] = useState(initialTargetId);
  const currentTarget = targets.find(item => item.id === selectedId) ?? targets[0];

  useLayoutEffect(() => {
    const element = dialogRef.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  if (!currentTarget) return null;
  return createPortal(<dialog ref={dialogRef} className="dialog ui-capabilities-dialog" aria-label="蓝图可用项" onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => {
    if (event.target === event.currentTarget) onClose();
  }} onKeyDown={event => event.stopPropagation()}>
    <div className="ui-capabilities-dialog-header">
      <h2>蓝图可用项</h2>
      <button type="button" className="icon-button" aria-label="关闭蓝图可用项" onClick={onClose}><X size={15} aria-hidden="true" /></button>
    </div>
    {targets.length > 1 && <div className="ui-capabilities-dialog-tabs" role="tablist" aria-label="查看组件能力">
      {targets.map(item => <button key={item.id} type="button" role="tab" aria-selected={item.id === currentTarget.id} className={item.id === currentTarget.id ? 'active' : undefined} onClick={() => setSelectedId(item.id)}>{item.label}</button>)}
    </div>}
    <div className="ui-capabilities-dialog-body">
      <UiPropertyCapabilities project={project} component={currentTarget.component} embedded />
    </div>
  </dialog>, document.body);
}

function memberIcon(member: UiComponent): ReactNode {
  if (member.stageDisplay) return <Scan size={14} aria-hidden="true" />;
  if (member.audioSource || isUiPageMedia(member)) return <Music size={14} aria-hidden="true" />;
  switch (member.kind) {
    case 'text': return <Type size={14} aria-hidden="true" />;
    case 'image': return <ImageIcon size={14} aria-hidden="true" />;
    case 'panel': return <Square size={14} aria-hidden="true" />;
    case 'button': return <MousePointer2 size={14} aria-hidden="true" />;
    case 'progress': return <Gauge size={14} aria-hidden="true" />;
    case 'video': return <Film size={14} aria-hidden="true" />;
    case 'spine': return <Sparkles size={14} aria-hidden="true" />;
    case 'preference':
    case 'preferenceChoice': return <SlidersHorizontal size={14} aria-hidden="true" />;
    default: return <List size={14} aria-hidden="true" />;
  }
}

interface InlineCardsProps {
  project: Project;
  root: UiComponent;
  peers: UiComponent[];
  pageId: string;
  inventory?: UiObjectInventory;
  memberLabels: ReturnType<typeof uiInspectorMemberLabels>;
  focusedMemberId?: string;
  focusSequence?: number;
  query: string;
  commit: Commit;
  makeMemberCommit: (member: UiComponent) => Commit;
  makeMemberEdit: (member: UiComponent) => EditUiComponent;
  disabled: boolean;
  assetUrl: AssetUrl;
  state: UiButtonState;
  onStateChange?: (state: UiButtonState) => void;
  onSelect?: UiInspectorSelectSource;
  sourceActions?: (target: UiComponent) => UiMenuItem[];
  onOpenGraph?: (graphId: string) => void;
  onOpenDefinition?: (graphId: string) => void;
  onReveal?: (groupId: string) => void;
  onParameter?: (id: string) => void;
  onCapabilities?: (target: UiComponent) => void;
  scriptOptions?: BlueprintGraph[];
  describedBuiltins?: readonly UiBuiltinMenuItem[];
  onAddScript?: (graphId: string) => string | undefined;
  onCreateScript?: (kind: 'script' | 'blueprint') => string | undefined;
  arrangeEnabled: boolean;
  scrollEnabled: boolean;
  repeatEnabled: boolean;
  onEnableArrange: () => void;
  onEnableScroll: () => void;
  onEnableRepeat: () => void;
  controllerProjection?: ReturnType<typeof resolveUiControllerPage>;
  tableAuthoring?: ReturnType<typeof uiTableAuthoring>;
  controllerTitle: string;
  previewComponent?: UiComponent;
  previewSceneRows?: readonly UiHierarchyRow[];
  navigateFlow?: (target: FlowInspectorTarget, componentId?: string) => void;
  active?: boolean;
}

export function UiInlineObjectCards({
  project, root, peers, pageId, memberLabels, focusedMemberId, focusSequence = 0, query, commit,
  makeMemberCommit, makeMemberEdit, disabled, assetUrl, state, onStateChange, onSelect, onOpenGraph, onOpenDefinition, onReveal, sourceActions,
  onParameter, onCapabilities, scriptOptions, describedBuiltins, onAddScript, onCreateScript, arrangeEnabled, scrollEnabled, repeatEnabled,
  onEnableArrange, onEnableScroll, onEnableRepeat, controllerProjection, tableAuthoring, controllerTitle, previewComponent, previewSceneRows,
  navigateFlow, active = true,
}: InlineCardsProps) {
  const members = useMemo(() => uiObjectMembers(peers, root.id).filter(item => item.objectId === root.id), [peers, root.id]);
  const presentationPeers = useMemo(() => projectUiObjectComponents(peers), [peers]);
  const projected = controllerProjection?.components ?? [];
  const drawingMembers = useMemo(() => members.filter(member => member.kind !== 'button' && !member.audioSource && !isUiPageMedia(member)), [members]);
  const options = useMemo(() => uiObjectComponentOptions(project, pageId, root.id).map(option => {
    const requiredAsset = uiComponentCatalog[option.kind].asset;
    const missing = requiredAsset && requiredAsset !== 'image' && !project.assets.some(asset => asset.kind === requiredAsset);
    return { ...option, name: option.kind === 'button' ? '点击交互' : option.name, problem: option.problem ?? (missing ? '请先导入对应素材。' : undefined) };
  }), [project, pageId, root.id]);
  const removalProblems = useMemo(() => new Map<string, string | undefined>(members.map(member => [member.id, uiObjectRemovalProblem(project, member.id)])), [project, members]);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const [problem, setProblem] = useState('');

  const parameters = useMemo(() => uiParameterCandidates(project), [project]);
  const stageProblem = useMemo(() => uiObjectStageDisplayProblem(project, pageId, root.id), [project, pageId, root.id]);
  const addMember = (create: (draft: Project) => UiComponent) => {
    let createdId: string | undefined;
    if (disabled || commit('添加对象组件', draft => { createdId = create(draft).id; }, { separate: true }) === false || !createdId) return '当前对象不可编辑。';
    setProblem(''); onSelect?.(createdId);
  };
  const addOption = (kind: UiComponent['kind'], patch?: Partial<UiComponent>, unconnected = false) => addMember(draft => unconnected && (kind === 'preference' || kind === 'preferenceChoice')
    ? addUiObjectInputReceiver(draft, pageId, root.id, kind) : addUiObjectComponent(draft, pageId, root.id, kind, patch));
  const removeMember = (member: UiComponent) => {
    if (disabled) return;
    try {
      let removed = false;
      if (commit('移除对象组件', draft => { removeUiObjectComponent(draft, pageId, member.id); removed = true; }, { separate: true }) === false || !removed) return;
      setProblem('');
      if (focusedMemberId === member.id) onSelect?.(root.id);
      triggerRef.current?.focus({ preventScroll: true });
    } catch (error) { setProblem(error instanceof Error ? error.message : String(error)); }
  };
  const moveMember = (member: UiComponent, direction: -1 | 1) => {
    if (disabled || member.editor?.locked) return;
    try {
      let moved = false;
      if (commit(direction < 0 ? '组件向后绘制' : '组件向前绘制', draft => { moved = moveUiObjectComponent(draft, pageId, member.id, direction); }, { separate: true }) === false || !moved) return;
      setProblem('');
    } catch (error) { setProblem(error instanceof Error ? error.message : String(error)); }
  };

  const rowProblem = useMemo(() => uiPlaybackRowProblem(project, peers, root), [project, peers, root]);
  const playbackHint = useMemo(() => rowProblem ?? uiPlaybackPlacementHint(project, root.page, pageId), [rowProblem, project, root.page, pageId]);
  const builtins = options.flatMap<UiBuiltinMenuItem>(({ kind, name, problem: optionProblem }) => {
    const media = uiPlaybackComponent(kind);
    const hint = media && !rowProblem ? playbackHint : undefined;
    const description = uiBuiltinAdapter(kind).description;
    const keywords = [kind, hint ? description : '', kind === 'image' ? '图片 底图 底板 地板 色块 背景' : ''].join(' ');
    const base = { id: kind, name, description: hint ?? description, keywords, ariaLabel: `添加${name}组件`, problem: media && rowProblem ? rowProblem : optionProblem };
    if (kind !== 'preference' && kind !== 'preferenceChoice') return [{ ...base, select: () => addOption(kind) }];
    const receiverProblem = uiObjectInputReceiverProblem(project, pageId, root.id, kind);
    const receiver = { ...base, icon: SlidersHorizontal, ariaLabel: `添加未连接的${name}`, problem: receiverProblem, select: () => addOption(kind, undefined, true) };
    if (optionProblem && optionProblem === receiverProblem) return [receiver];
    return [receiver, { ...base, id: kind + ':source', name: `${name} · 指定来源`, icon: SlidersHorizontal, description: '添加时连接到玩家设置或作品变量。',
      picker: { label: '选择组件输入来源', selectLabel: '对象组件输入来源', submitLabel: '添加输入组件', placeholder: '请选择输入来源…',
        choices: [{ id: 'player', name: '玩家设置（添加后选择具体设置）' }, ...parameters.map(parameter => ({ id: `parameter:${parameter.id}`, name: `${parameter.name} · ${parameter.type === 'number' ? '数值' : parameter.type === 'boolean' ? '开关' : '文字'}` }))] },
      select: value => {
        if (value === 'player') return addOption(kind);
        const parameter = parameters.find(item => `parameter:${item.id}` === value);
        return parameter ? addOption(kind, { name: parameter.name, text: '', preference: undefined, parameterId: parameter.id }) : '输入来源已变化，请重新选择。';
      } }];
  });
  builtins.push(
    { id: 'audioSource', name: '音频播放', ariaLabel: '添加音频播放组件', description: '独立音源，可由事件图播放、暂停和停止；混音分组控制整体音量。', keywords: '声音 音效 背景音乐 语音 循环', icon: Music, select: () => addMember(draft => addUiAudioSource(draft, pageId, root.id)) },
    { id: 'stageDisplay', name: uiStageDisplayName, ariaLabel: `添加${uiStageDisplayName}组件`, description: '在此对象内显示当前剧情的背景、角色与演出。', keywords: '主舞台 背景 立绘 完整显示 填充裁切', icon: Scan, problem: stageProblem, select: () => addMember(draft => addUiObjectStageDisplay(draft, pageId, root.id)) },
    { id: 'arrange', name: '排列子对象', ariaLabel: '开启排列子对象', description: '设置子对象横向或纵向排列、间距和内边距。', detail: arrangeEnabled ? '已开启' : undefined, icon: Layers, select: onEnableArrange },
    { id: 'scroll', name: '裁剪与滚动', ariaLabel: '开启裁剪与滚动', description: '裁剪超出范围的子对象，设置横向或纵向滚动。', detail: scrollEnabled ? '已开启' : undefined, icon: Layers, select: onEnableScroll },
    { id: 'repeat', name: '每条记录显示一行', ariaLabel: '开启每条记录显示一行', description: '将本对象作为列表行，按存档、历史或选项等数据重复显示。', detail: repeatEnabled ? '已开启' : undefined, icon: List, select: onEnableRepeat },
  );
  for (const [type, description] of [['indicator', '为指定的台词文字设置句末继续图标。']] as const) {
    const field = uiPageMediaFields[type], name = uiPageMediaNames[field];
    builtins.push({ id: field, name, description, ariaLabel: `添加${name}组件`, icon: Music, problem: peers.some(item => item[field]) ? `此页已有${name}组件，请编辑现有组件。` : undefined, select: () => addMember(draft => addUiObjectPageMedia(draft, pageId, root.id, type)) });
  }
  const rootDescribedBuiltins = new Map([...uiBuiltinMenuItemsForHost(project, root, pageId, commit), ...(describedBuiltins ?? [])].map(item => [item.id, item]));
  const mountHosts = members.flatMap(member => uiBuiltinMenuItemsForHost(project, member, pageId, makeMemberCommit(member)).map(item => ({ member, item })));
  const activeHosts = focusedMemberId && mountHosts.some(({ member }) => member.id === focusedMemberId) ? mountHosts.filter(({ member }) => member.id === focusedMemberId) : mountHosts;
  const groups = new Map<string, typeof activeHosts>();
  for (const host of activeHosts) {
    const group = groups.get(host.item.id) ?? [];
    group.push(host); groups.set(host.item.id, group);
  }
  for (const [id, hosts] of groups) {
    const { item, member } = hosts[0];
    const candidates = hosts.filter(host => !host.item.problem);
    rootDescribedBuiltins.set(id, hosts.length === 1 ? { ...item, detail: componentName(member) } : {
      ...item, problem: candidates.length ? undefined : '本对象的适用组件已挂载或已锁定。',
      picker: { label: '选择挂载目标', selectLabel: '内置组件挂载目标', submitLabel: '添加内置组件', placeholder: '选择同一对象的组件…',
        choices: candidates.map(candidate => ({ id: candidate.member.id, name: componentName(candidate.member) })) },
      select: value => candidates.find(candidate => candidate.member.id === value)?.item.select(''),
    });
  }
  const runtime = gameRuntimeObjectCards(project, pageId, root, commit, onParameter, onOpenDefinition, onReveal);
  const scriptChoices = runtime ? [...new Map([...(scriptOptions ?? []), ...runtime.definitions].map(graph => [graph.id, graph])).values()] : scriptOptions;
  const addButton = <UiComponentMenu key={root.id} project={project} builtins={[...rootDescribedBuiltins.values(), ...builtins, ...(runtime?.builtins ?? [])]} options={scriptChoices} onAdd={runtime ? id => {
    const definition = runtime.definitions.find(graph => graph.id === id);
    return definition ? runtime.attach(definition) : onAddScript?.(id);
  } : onAddScript} onCreate={onCreateScript} runtimeCanvas={!!runtime} disabled={disabled} triggerRef={triggerRef} />;
  const modernRoot = uiComponentWithModernBehaviors(root);
  const presenterWiring = hasUiPresenterWiring(root, peers);

  const memberCards = members.map<UiInspectorCard>((member, memberIndex) => {
      const display = projected.find(item => item.id === member.id) ?? member;
      const entry = memberLabels.get(member.id);
      const displayName = entry?.name ?? (member.name || uiInstalledComponentType(member));
      const paintIndex = drawingMembers.findIndex(item => item.id === member.id);
      const media = isUiPageMedia(member) || !!member.audioSource, fixedHost = member.kind === 'button' || media;
      const paintGroup = drawingMembers.filter(item => (item.childLayer === 'background') === (member.childLayer === 'background'));
      const groupIndex = paintGroup.findIndex(item => item.id === member.id), behind = paintGroup[groupIndex - 1], ahead = paintGroup[groupIndex + 1];
      const behindProblem = disabled ? '当前对象不可编辑' : member.editor?.locked ? '请先解锁此组件' : !behind ? '已经是本对象最后方的显示组件' : behind.editor?.locked ? '请先解锁相邻组件' : undefined;
      const aheadProblem = disabled ? '当前对象不可编辑' : member.editor?.locked ? '请先解锁此组件' : !ahead ? '已经是本对象最前方的显示组件' : ahead.editor?.locked ? '请先解锁相邻组件' : undefined;
      return { id: `member:${member.id}`, title: displayName, render: handle => <UiInlineMemberCard
        handle={handle}
        project={project}
        member={member}
        tableAuthoring={tableAuthoring}
        display={display}
        peers={peers}
        presentationPeers={presentationPeers}
        pageId={pageId}
        playbackHint={uiPlaybackComponent(member.kind) ? playbackHint : undefined}
        displayName={displayName}
        paintOrder={fixedHost ? undefined : paintIndex + 1}
        focused={focusedMemberId === member.id}
        focusReveal={focusedMemberId === member.id ? `${member.id}:${focusSequence}` : undefined}
        defaultOpen={focusedMemberId === member.id || members.length <= 4 || memberIndex < 2}
        disabled={disabled}
        commit={makeMemberCommit(member)}
        edit={makeMemberEdit(member)}
        assetUrl={assetUrl}
        state={state}
        onStateChange={onStateChange}
        onSelect={onSelect}
        onOpenGraph={onOpenGraph}
        onOpenDefinition={onOpenDefinition}
        sourceActions={sourceActions}
        onParameter={onParameter}
        onCapabilities={onCapabilities}
        controllerProjection={controllerProjection}
        controllerTitle={controllerTitle}
        previewComponent={previewComponent}
        previewSceneRows={previewSceneRows}
        navigateFlow={navigateFlow}
        active={active}
        removalProblem={removalProblems.get(member.id)}
        canMove={!fixedHost}
        aheadProblem={aheadProblem}
        behindProblem={behindProblem}
        onMove={direction => moveMember(member, direction)}
        onRemove={() => removeMember(member)}
      /> };
    });
  const renderCards = (mounts: UiInspectorCard[]) => {
    const cards = [...memberCards, ...mounts, ...(runtime?.cards ?? [])];
    if (presenterWiring) cards.push({ id: 'presenter', title: '系统呈现接线', render: handle => <UiPageControllerInspector project={project} component={root} peers={peers} pageId={pageId} commit={commit} disabled={disabled} onSelect={onSelect} heading="系统呈现接线" handle={handle} compact /> });
    return <UiComponentCardList project={project} pageId={pageId} host={root} cards={cards} disabled={disabled} />;
  };
  return <div className="ui-inline-cards" data-ui-object-components={root.id}>
    {!query.trim() && <div className="ui-inline-components-heading"><span>组件</span>{addButton}</div>}
    {modernRoot.scriptBehaviors?.length ? <UiScriptBehaviors project={project} component={modernRoot} peers={peers} pageId={pageId} commit={commit} disabled={disabled} onOpenGraph={onOpenDefinition} renderCards={renderCards} /> : renderCards([])}
    {!members.length && !runtime?.cards.length && !root.controller && !root.scriptBehaviors?.length && !Object.values(root.events ?? {}).some(Boolean) && !query.trim() && (
      <p className="ui-object-empty">添加文字、图像或点击交互。</p>
    )}
    {problem && <p className="ui-inspector-notice" role="alert">{problem}</p>}
  </div>;
}

function UiInlineMemberCard({
  project, member, tableAuthoring, display, peers, presentationPeers, pageId, playbackHint, displayName, paintOrder, focused, focusReveal, defaultOpen,
  disabled, commit, edit, assetUrl, state, onStateChange, onSelect, onOpenGraph, onOpenDefinition, onParameter, sourceActions,
  onCapabilities, controllerProjection, controllerTitle, previewComponent, previewSceneRows, navigateFlow, active,
  removalProblem, canMove, aheadProblem, behindProblem, onMove, onRemove, handle,
}: {
  project: Project;
  member: UiComponent;
  tableAuthoring?: ReturnType<typeof uiTableAuthoring>;
  display: UiComponent;
  peers: UiComponent[];
  presentationPeers: UiComponent[];
  pageId: string;
  playbackHint?: string;
  displayName: string;
  paintOrder?: number;
  handle?: ReactNode;
  focused: boolean;
  focusReveal?: string;
  defaultOpen: boolean;
  disabled: boolean;
  commit: Commit;
  edit: EditUiComponent;
  assetUrl: AssetUrl;
  state: UiButtonState;
  onStateChange?: (state: UiButtonState) => void;
  onSelect?: UiInspectorSelectSource;
  sourceActions?: (target: UiComponent) => UiMenuItem[];
  onOpenGraph?: (graphId: string) => void;
  onOpenDefinition?: (graphId: string) => void;
  onParameter?: (id: string) => void;
  onCapabilities?: (target: UiComponent) => void;
  controllerProjection?: ReturnType<typeof resolveUiControllerPage>;
  controllerTitle: string;
  previewComponent?: UiComponent;
  previewSceneRows?: readonly UiHierarchyRow[];
  navigateFlow?: (target: FlowInspectorTarget, componentId?: string) => void;
  active: boolean;
  removalProblem?: string;
  canMove: boolean;
  aheadProblem?: string;
  behindProblem?: string;
  onMove: (direction: -1 | 1) => void;
  onRemove: () => void;
}) {
  const shell = useRef<HTMLDivElement>(null);
  const [renameDraft, setRenameDraft] = useState<string>();
  const [, setCardOpen] = useUiInspectorGroupPreference(`member-${member.id}`, defaultOpen);
  const finishRename = (apply: boolean, focusMenu = true) => {
    if (apply && renameDraft !== undefined && renameDraft !== (member.name ?? '')) edit(target => { target.name = renameDraft || undefined; }, { separate: true });
    setRenameDraft(undefined);
    if (focusMenu) shell.current?.querySelector<HTMLElement>('.ui-card-header-menu summary')?.focus({ preventScroll: true });
  };
  const [memberNotice, setMemberNotice] = useState('');
  const definitionActions = useComponentDefinitionActions(project);
  const memberLocked = !!member.editor?.locked;
  const cardDisabled = disabled || memberLocked;
  const inactiveSource = useMemo(() => uiInspectorInactiveSource(project, member, peers), [project, member, peers]);
  const table = member.kind === 'text' || member.kind === 'image' ? tableAuthoring?.tableFor(member) : undefined;
  const controllerLinks = useMemo(() => uiPageControllerLinks(project, peers, member.id, controllerProjection), [project, peers, member.id, controllerProjection]);
  const controllerProperties = useMemo(() => {
    const properties = uiPageControllerProperties(member, controllerLinks);
    if (member.tableFieldId && (member.kind === 'text' || member.kind === 'image')) properties.push(member.kind);
    if (member.tableControl && member.tableControl.role !== 'empty' && member.kind === 'text') properties.push('text');
    return properties;
  }, [member, controllerLinks]);
  const viewDriven = controllerLinks.some(({ route }) => route.kind === 'view');
  const sourceView = viewDriven ? display : member;
  const viewMember = useMemo(() => uiInspectorViewComponent(project, sourceView, peers, previewSceneRows), [project, sourceView, peers, previewSceneRows]);
  const inputDriven = controllerLinks.some(({ route }) => route.kind === 'input' || route.kind === 'preference');
  const controlledInput = inputDriven ? display : undefined;
  const presentationMember = controlledInput ?? (viewDriven || collectionSupports(viewMember) ? viewMember : presentationPeers.find(item => item.id === member.id) ?? member);
  const stageDisplay = member.stageDisplay;
  const pageMedia = isUiPageMedia(member) || !!member.audioSource;
  const panel = useMemo(() => {
    const source = uiPageControllerTextLink(controllerLinks) ?? controllerLinks.find(({ route }) => {
      if (member.kind === 'button') return route.kind === 'action';
      return route.kind !== 'stage' && route.kind !== 'action' && !((route.kind === 'display' || route.kind === 'pageInput') && route.property === 'visible');
    });
    return uiInspectorMemberDescription(project, presentationMember, {
      display, peers, pageId, table, source: source?.label, driven: controllerProperties,
      visibilitySource: controllerProperties.includes('visible') ? '来自' + controllerTitle : undefined,
    });
  }, [project, presentationMember, display, peers, pageId, table, controllerLinks, controllerProperties, controllerTitle, member.kind]);
  const { summary, click: clickReceiver, collection } = panel;
  const searching = !!useUiInspectorContext()?.query.trim();
  const search = useMemo(() => searching ? uiInspectorMemberSearch(project, presentationMember, panel) : undefined, [searching, project, presentationMember, panel]);

  const menuItems: UiMenuItem[] = [
    ...definitionActions(),
    { key: 'rename', label: renameDraft !== undefined ? '完成重命名' : '重命名组件', icon: <Edit3 size={13} aria-hidden="true" />, disabled: cardDisabled, onSelect: () => {
      if (renameDraft !== undefined) { finishRename(true); return; }
      setCardOpen(true); setRenameDraft(member.name ?? '');
    } },
    ...(canMove ? [
      { key: 'move-ahead', label: '显示层级上移', icon: <ArrowUp size={13} aria-hidden="true" />, disabled: !!aheadProblem, title: aheadProblem ?? '显示在相邻组件前方', onSelect: () => onMove(1) },
      { key: 'move-behind', label: '显示层级下移', icon: <ArrowDown size={13} aria-hidden="true" />, disabled: !!behindProblem, title: behindProblem ?? '显示在相邻组件后方', onSelect: () => onMove(-1) },
    ] : []),
    ...(!stageDisplay && (!pageMedia || member.audioSource) && onCapabilities ? [
      { key: 'capabilities', label: '查看蓝图可用项…', icon: <Layers size={13} aria-hidden="true" />, dividerBefore: true, onSelect: () => onCapabilities(member) },
    ] : []),
    { key: 'remove', label: `移除${displayName}组件`, icon: <Trash2 size={13} aria-hidden="true" />, danger: true, dividerBefore: true, disabled: cardDisabled || !!removalProblem, title: memberLocked ? '请先解锁此组件' : removalProblem ?? `移除${displayName}组件`, disabledReason: memberLocked ? '请先解锁此组件。' : removalProblem, onSelect: onRemove },
  ];

  const modernMember = uiComponentWithModernBehaviors(member);
  const renderEditor = (editor: UiInspectorEditor) => {
    switch (editor) {
      case 'region': return <UiComponentRegionFields project={project} component={member} edit={edit} />;
      case 'audio': return <UiAudioSourceFields project={project} component={member} pageId={pageId} edit={edit} assetUrl={assetUrl} />;
      case 'stage': return stageDisplay && <>
        <p className="ui-object-help">{stageDisplay.source === 'story' ? '来源：当前剧情' : controllerLinks.some(({ route }) => route.kind === 'stageDisplay') ? '沿用原演出接线' : '原演出接线尚未连接'}</p>
        <Field label="显示方式"><select aria-label="演出显示方式" value={stageDisplay.fit} onChange={event => {
          const fit = event.currentTarget.value === 'cover' ? 'cover' : 'contain';
          try {
            if (commit('演出显示方式', draft => setUiObjectStageDisplayFit(draft, pageId, member.id, fit), { separate: true }) !== false) setMemberNotice('');
          } catch (error) { setMemberNotice(error instanceof Error ? error.message : String(error)); }
        }}><option value="contain">完整显示</option><option value="cover">填充裁切</option></select></Field>
      </>;
      case 'indicator': return <UiPageMediaFields project={project} component={member} peers={peers} pageId={pageId} edit={edit} assetUrl={assetUrl} embedded />;
      case 'flow': return <UiFlowInspector project={project} component={member} previewComponent={previewComponent} commit={commit} edit={edit} assetUrl={assetUrl} target={{ kind: 'map' }} active={active} onNavigate={target => navigateFlow?.(target, member.id)} />;
      case 'container': return <p className="ui-object-help">此容器不绘制外观。需要颜色、边框或图片时，请添加图像组件。</p>;
      case 'content': return <>
        {tableAuthoring && <UiTableField table={table} pageId={pageId} member={member} authoring={tableAuthoring} edit={edit} />}
        <UiInspectorContent project={project} component={member.kind === 'image' ? member : presentationMember} peers={peers}
          previewRows={previewSceneRows} state={state} edit={edit} assetUrl={assetUrl} onParameter={onParameter} fields={panel.fields} controlledInput={controlledInput} />
      </>;
      case 'image-icons': return <UiObjectInteractionImages project={project} component={member} peers={peers} assetUrl={assetUrl} edit={edit} />;
      case 'text-style': return <UiTextStyleFields project={project} component={presentationMember} edit={edit} assetUrl={assetUrl} state={state} onStateChange={onStateChange} />;
      case 'collection-content':
      case 'collection-layout':
      case 'collection-parts':
      case 'collection-interaction': {
        const sections = { 'collection-content': 'content', 'collection-layout': 'layout', 'collection-parts': 'appearance', 'collection-interaction': 'interaction' } as const;
        return collection && <UiCollectionInspector project={project} component={viewMember} edit={edit} assetUrl={assetUrl} description={collection} section={sections[editor]} />;
      }
      case 'appearance': return <UiCommonAppearance project={project} component={presentationMember} edit={edit} assetUrl={assetUrl} state={state} onStateChange={onStateChange} includeVisibility={false} compact />;
      case 'input-appearance': return <UiPreferenceFields project={project} component={controlledInput ?? member} edit={edit} assetUrl={assetUrl} section="appearance" onParameter={onParameter} />;
      case 'interaction': return <UiInspectorInteraction project={project} component={viewMember} pageId={pageId} edit={edit} commit={commit} assetUrl={assetUrl}
        onOpenGraph={onOpenGraph} onOpenDefinition={onOpenDefinition} onSelectComponent={onSelect} onParameter={onParameter} includeVisibility={false}
        controllerLinks={controllerLinks} controlledInput={controlledInput} compact
        extraSecondary={clickReceiver && <UiObjectButtonBehaviors project={project} component={member} pageId={pageId} edit={edit} />} />;
      case 'opacity': return <UiInspectorOpacity project={project} component={member} edit={edit} />;
      case 'visibility': return <UiInspectorVisibilityRule project={project} component={member} edit={edit} />;
    }
  };

  return <UiPropertyControlProvider project={project} component={member} pageId={pageId} commit={commit} disabled={cardDisabled} onOpenGraph={onOpenGraph} onParameter={onParameter} externallyDriven={controllerProperties}>
    <div ref={shell} className={`ui-card-shell${focused ? ' focused' : ''}`} data-ui-object-component={member.id} data-ui-object-paint-order={paintOrder} data-ui-member-focused={focused || undefined}>
    <UiPropertyGroup id={`member-${member.id}`} title={displayName} icon={handle ?? memberIcon(member)} summary={memberLocked ? `已锁定 · ${summary}` : inactiveSource ? `${inactiveSource} · ${summary}` : summary} defaultOpen={defaultOpen} revealOn={focusReveal}
      memoryScope={member.id} searchKeywords={search?.labels} searchGroupNames={search?.names} searchChildren="title" className={`ui-inline-component-card${clickReceiver && !memberLocked && !inactiveSource ? ' ui-click-component-card' : ''}${memberLocked || inactiveSource ? ' ui-component-state-notice' : ''}`}>
        <fieldset className="ui-inline-card-fieldset" disabled={cardDisabled}>
          {memberLocked && <p className="ui-object-help" role="status">此组件已锁定，属性仅供查看。</p>}
          <UiPropertyControlRepairs />
          {renameDraft !== undefined && <div className="ui-card-rename-row" onBlur={event => {
            if (event.relatedTarget instanceof Element && !event.currentTarget.contains(event.relatedTarget) && !shell.current?.querySelector('.ui-card-header-menu')?.contains(event.relatedTarget)) finishRename(true, false);
          }}>
            <Field label="组件名称"><input aria-label={`重命名${displayName}组件`} title="Enter 确认，Esc 取消" maxLength={120} autoFocus value={renameDraft} placeholder={displayName} onChange={event => setRenameDraft(event.target.value)} onKeyDown={event => {
              if (event.nativeEvent.isComposing || event.key !== 'Enter' && event.key !== 'Escape') return;
              event.preventDefault(); event.stopPropagation(); finishRename(event.key === 'Enter');
            }} /></Field>
            <button type="button" className="text-button" onClick={() => finishRename(true)}>完成</button>
          </div>}
            <UiPageControllerLinkNotice links={controllerLinks} title={controllerTitle} onSelect={onSelect} omitActions={clickReceiver} />
            {tableAuthoring && <UiTableControlField pageId={pageId} member={member} authoring={tableAuthoring} edit={edit} />}
            {playbackHint && <p className="ui-object-help" role="note" title={uiPlaybackGuidance} aria-description={uiPlaybackGuidance}>{playbackHint}。</p>}
            {clickReceiver && panel.visual && <p className="ui-object-help" role="note">此点击组件保留了旧式按钮的内置外观；新外观使用独立的文字和图像组件。</p>}
            {panel.sections.map(section => <UiPropertyGroup key={section.id} id={`member-${member.id}-${section.id}`} title={section.title} className="ui-member-section"
              summary={section.summary} defaultOpen={section.defaultOpen} inline={section.inline} searchKeywords={search?.sections.get(section.id)}
              searchChildren={section.searchChildren}>
              {section.editors.map(editor => <Fragment key={editor}>{renderEditor(editor)}</Fragment>)}
            </UiPropertyGroup>)}
            {!!modernMember.scriptBehaviors?.length && <UiScriptBehaviors project={project} component={modernMember} peers={peers} pageId={pageId} commit={commit} disabled={cardDisabled} onOpenGraph={onOpenDefinition} />}
            {memberNotice && <p className="ui-inspector-notice" role="alert">{memberNotice}</p>}
        </fieldset>
    </UiPropertyGroup>
    <div className="ui-card-header-menu">
      <UiComponentActiveToggle project={project} component={member} label={`启用${displayName}组件`} disabled={cardDisabled} edit={edit} />
      <UiDropdownMenu label={`${displayName}组件操作`} items={menuItems} sourceActions={sourceActions && (() => sourceActions(member))} propertySources />
    </div>
  </div></UiPropertyControlProvider>;
}

function uiComponentWithModernBehaviors(component: UiComponent): UiComponent {
  if (!component.scriptBehaviors?.some(behavior => !behavior.definition && !behavior.builtin)) return component;
  const scriptBehaviors = component.scriptBehaviors.filter(behavior => behavior.definition || behavior.builtin);
  return { ...component, scriptBehaviors: scriptBehaviors.length ? scriptBehaviors : undefined };
}
