import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, Check, Edit3, Film, Gauge, Image as ImageIcon, Layers, List, MoreHorizontal, MousePointer2, Music, Scan, SlidersHorizontal, Sparkles, Square, Trash2, Type, X } from 'lucide-react';
import type { BlueprintGraph, Project, UiButtonState, UiComponent } from '../core/model';
import { uiPartParameterCandidates } from '../core/ui-component-parts';
import { isUiPageMedia, uiPageMediaFields, uiPageMediaNames } from '../core/ui-page-media';
import { uiControlKindName } from '../core/ui-control-authoring';
import { resolveUiControllerPage } from '../core/ui-controller-routes';
import { uiControllerPageOutput } from '../core/ui-controller-page-ports';
import { uiInspectorSearchLabels, uiObjectMemberSearchLabels } from '../core/ui-inspector-search';
import { uiInspectorStyleSection } from '../core/ui-inspector-appearance';
import { uiInspectorUsesTextSection } from '../core/ui-inspector-content';
import { uiClickComponentHasOwnAppearance } from '../core/ui-click-component';
import { uiPropertyControlFor, uiPropertyControlSourceName } from '../core/ui-property-control';
import { collectionComponentAtSize } from '../core/ui-collection-layout';
import { resolveUiLayout } from '../core/ui-layout';
import { addUiObjectComponent, addUiObjectInputReceiver, addUiObjectPageMedia, addUiObjectStageDisplay, moveUiObjectComponent, removeUiObjectComponent, setUiObjectStageDisplayFit, uiObjectComponentOptions, uiObjectInputReceiverProblem, uiObjectMembers, uiObjectRemovalProblem, uiObjectStageDisplayProblem } from '../core/ui-objects';
import { projectUiObjectComponents } from '../core/ui-object-projection';
import { uiInstalledComponentType, type UiObjectInventory } from '../core/ui-object-inventory';
import { uiComponentCatalog } from '../core/ui-component-catalog';
import { isUiStageDisplayActive } from '../core/ui-stage-display';
import { componentName, componentNames, uiStageDisplayName } from '../core/ui-names';
import { UiPropertyGroup } from './UiPropertyGroup';
import { UiPropertyControlProvider, UiPropertyControlRepairs, useUiPropertySourceCardCommand } from './UiPropertyControl';
import { UiInspectorContent, inspectorCollectionKinds, uiInspectorContentSummary } from './UiInspectorContent';
import { UiCommonAppearance } from './UiCommonAppearance';
import { UiTextStyleFields } from './UiTextStyleFields';
import { UiInspectorOpacity } from './UiInspectorVisibility';
import { UiInspectorInteraction, UiInspectorVisibilityRule, uiInspectorInteractionSummary } from './UiInspectorInteraction';
import { UiCollectionInspector } from './UiCollectionInspector';
import { UiPreferenceFields } from './PlayerPreferences';
import { UiFlowInspector } from './UiFlowInspector';
import { UiPageMediaFields } from './UiPageMediaFields';
import { UiPropertyCapabilities } from './UiPropertyCapabilities';
import { UiObjectButtonBehaviors, UiObjectInteractionImages, type uiInspectorMemberLabels } from './UiObjectComponents';
import { UiPageControllerLinkNotice, uiPageControllerLinks, uiPageControllerProperties, uiPageControllerTextLink, type UiPageControllerLink } from './UiPageControllerInspector';
import { UiScriptBehaviors } from './UiScriptBehaviors';
import { UiLegacyComponentCard } from './UiLegacyComponentCard';
import { UiComponentMenu, type UiBuiltinMenuItem } from './UiComponentMenu';
import { uiBuiltinMenuItemsForHost } from './ui-builtin-authoring';
import { useUiInspectorGroupPreference } from './UiInspectorContext';
import { Field } from './components';
import { UiComponentActiveToggle, uiInspectorInactiveSource } from './UiActiveCheckbox';
import type { FlowInspectorTarget } from './UiFlowEditing';
import type { Commit, EditUiComponent } from './editor';
import type { AssetUrl } from './StageEditor';

export interface UiMenuItem {
  key: string;
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
  title?: string;
  danger?: boolean;
  active?: boolean;
  dividerBefore?: boolean;
  onSelect: () => void;
}

export function UiDropdownMenu({ label, items, disabled = false, className = '', propertySources = false }: {
  label: string;
  items: readonly UiMenuItem[];
  disabled?: boolean;
  className?: string;
  propertySources?: boolean;
}) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  const sources = useUiPropertySourceCardCommand();
  const entries: readonly UiMenuItem[] = propertySources && sources ? [sources, ...items] : items;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const element = detailsRef.current;
      if (element && !element.contains(event.target as Node)) {
        element.open = false;
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      const element = detailsRef.current;
      if (element?.open) {
        event.preventDefault(); event.stopPropagation();
        element.open = false;
        setOpen(false);
        element.querySelector<HTMLElement>('summary')?.focus({ preventScroll: true });
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  const close = () => {
    if (detailsRef.current) detailsRef.current.open = false;
    setOpen(false);
    detailsRef.current?.querySelector('summary')?.focus({ preventScroll: true });
  };

  return <details ref={detailsRef} className={`ui-card-menu ${className}`} onToggle={event => setOpen(event.currentTarget.open)} onClick={event => event.stopPropagation()} onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) { event.currentTarget.open = false; setOpen(false); }
  }} onKeyDown={event => {
    if (disabled || event.nativeEvent.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
    const element = event.currentTarget;
    if (event.key === 'Escape' && element.open) { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || !element.open && !event.key.startsWith('Arrow')) return;
    event.preventDefault(); event.stopPropagation(); element.open = true;
    const buttons = Array.from(element.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)'));
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'Home' || current < 0 && event.key === 'ArrowDown' ? 0 : event.key === 'End' || current < 0 ? buttons.length - 1 : (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus({ preventScroll: true });
  }}>
    <summary className="icon-button" aria-label={label} aria-haspopup="menu" aria-expanded={open} title={label} aria-disabled={disabled || undefined} onClick={event => {
      if (disabled) event.preventDefault();
    }}><MoreHorizontal size={14} aria-hidden="true" /></summary>
    <div className="ui-card-menu-items" role="menu" aria-label={label}>
      {entries.map(item => <div key={item.key}>
        {item.dividerBefore && <hr className="ui-card-menu-divider" />}
        <button type="button" role="menuitem" className={item.danger ? 'danger-text' : item.active ? 'active' : undefined} disabled={item.disabled} title={item.title} aria-label={item.label} onClick={event => {
          event.stopPropagation();
          close();
          item.onSelect();
        }}>
          {item.icon}
          <span>{item.label}</span>
          {item.active && <Check size={12} className="ui-card-menu-check" aria-hidden="true" />}
        </button>
      </div>)}
    </div>
  </details>;
}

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
  if (isUiPageMedia(member)) return <Music size={14} aria-hidden="true" />;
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

function memberCardSummary(project: Project, member: UiComponent, display: UiComponent, pageId: string, controllerLinks: readonly UiPageControllerLink[], waiting: boolean): string {
  if (member.stageDisplay) return `${isUiStageDisplayActive(display) ? '已关联' : '尚未关联'} · ${member.stageDisplay.fit === 'contain' ? '完整显示' : '填充裁切'}`;
  if (member.pageAudio) {
    const assetName = member.pageAudio.assetId ? project.assets.find(item => item.id === member.pageAudio?.assetId)?.name ?? '已选音乐' : '未选音乐';
    return assetName;
  }
  if (member.dialogueIndicator) {
    return member.dialogueIndicator.assetId ? project.assets.find(item => item.id === member.dialogueIndicator?.assetId)?.name ?? '已选图标' : '未设图标';
  }
  if (member.pageSound) {
    const count = Number(!!member.pageSound.hoverSoundId) + Number(!!member.pageSound.clickSoundId);
    return count ? `已设 ${count} 项音效` : '未设音效';
  }
  if (waiting) return '尚未关联';
  const linkedText = uiPageControllerTextLink(controllerLinks);
  if (linkedText) return linkedText.label;
  if (member.kind === 'button') {
    const actionLink = controllerLinks.find(({ route }) => route.kind === 'action');
    const summary = actionLink?.label ?? uiInspectorInteractionSummary(project, display, pageId, false);
    return member.confirmBeforeClick ? `${summary} · 二次确认` : summary;
  }
  if (member.kind === 'panel') return '不绘制外观';
  const controlled = controllerLinks.find(({ route }) => route.kind !== 'action' && route.kind !== 'stage' && !((route.kind === 'display' || route.kind === 'pageInput') && route.property === 'visible'));
  if (controlled) return controlled.label;
  return uiInspectorContentSummary(project, display);
}

const componentDescriptions: Partial<Record<UiComponent['kind'], string>> = {
  text: '显示固定文字，或接收页面逻辑写入的文字。',
  image: '显示纯色或图片，设置边框、圆角和交互状态；也可由页面逻辑赋值。',
  button: '接收点击、悬停和键盘操作，不绘制图文外观。',
  progress: '显示进度条或数值占比。',
  video: '播放视频并设置循环和封面。',
  spine: '播放骨骼动画并设置皮肤。',
  preference: '接收滑块、开关或文字输入，可在页面控制器中连接。',
  preferenceChoice: '提供选项菜单，可在页面控制器中连接。',
};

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
  onSelect?: (id?: string) => void;
  onOpenGraph?: (graphId: string) => void;
  onOpenDefinition?: (graphId: string) => void;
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
  controllerTitle: string;
  previewComponent?: UiComponent;
  previewSceneRows?: readonly { component: UiComponent; geometry?: { width: number; height: number } }[];
  navigateFlow?: (target: FlowInspectorTarget) => void;
  active?: boolean;
  compact?: boolean;
}

export function UiInlineObjectCards({
  project, root, peers, pageId, memberLabels, focusedMemberId, focusSequence = 0, query, commit,
  makeMemberCommit, makeMemberEdit, disabled, assetUrl, state, onStateChange, onSelect, onOpenGraph, onOpenDefinition,
  onParameter, onCapabilities, scriptOptions, describedBuiltins, onAddScript, onCreateScript, arrangeEnabled, scrollEnabled, repeatEnabled,
  onEnableArrange, onEnableScroll, onEnableRepeat, controllerProjection, controllerTitle, previewComponent, previewSceneRows,
  navigateFlow, active = true, compact = false,
}: InlineCardsProps) {
  const members = useMemo(() => uiObjectMembers(peers, root.id).filter(item => item.objectId === root.id), [peers, root.id]);
  const presentationPeers = useMemo(() => projectUiObjectComponents(peers), [peers]);
  const projected = controllerProjection?.components ?? [];
  const drawingMembers = useMemo(() => members.filter(member => member.kind !== 'button' && !isUiPageMedia(member)), [members]);
  const options = useMemo(() => uiObjectComponentOptions(project, pageId, root.id).map(option => {
    const requiredAsset = uiComponentCatalog[option.kind].asset;
    const missing = requiredAsset && requiredAsset !== 'image' && !project.assets.some(asset => asset.kind === requiredAsset);
    return { ...option, name: option.kind === 'button' ? '点击交互' : option.name, problem: option.problem ?? (missing ? '请先导入对应素材。' : undefined) };
  }), [project, pageId, root.id]);
  const removalProblems = useMemo(() => new Map<string, string | undefined>(members.map(member => [member.id, uiObjectRemovalProblem(project, member.id)])), [project, members]);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const [problem, setProblem] = useState('');

  const parameters = useMemo(() => uiPartParameterCandidates(project), [project]);
  const settingsPage = root.page === 'preferences' || root.page === 'voiceSettings';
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

  const builtins = options.flatMap<UiBuiltinMenuItem>(({ kind, name, problem: optionProblem }) => {
    const description = componentDescriptions[kind] ?? `显示本页的${name}。`;
    const base = { id: kind, name, description, keywords: [kind, kind === 'image' ? '图片 底图 底板 地板 色块 背景' : ''].join(' '), ariaLabel: `添加${name}组件`, problem: optionProblem };
    if (kind !== 'preference' && kind !== 'preferenceChoice') return [{ ...base, select: () => addOption(kind) }];
    const receiverProblem = uiObjectInputReceiverProblem(project, pageId, root.id, kind);
    const receiver = { ...base, icon: SlidersHorizontal, ariaLabel: `添加未连接的${name}`, problem: receiverProblem, select: () => addOption(kind, undefined, true) };
    if (optionProblem && optionProblem === receiverProblem) return [receiver];
    return [receiver, { ...base, id: kind + ':source', name: `${name} · 指定来源`, icon: SlidersHorizontal, description: '添加时连接到玩家设置或作品变量。',
      picker: { label: '选择组件输入来源', selectLabel: '对象组件输入来源', submitLabel: '添加输入组件', placeholder: '请选择输入来源…', initial: settingsPage ? 'player' : undefined,
        choices: [...(settingsPage ? [{ id: 'player', name: '玩家设置（添加后选择具体设置）' }] : []), ...parameters.map(parameter => ({ id: `parameter:${parameter.id}`, name: `${parameter.name} · ${parameter.type === 'number' ? '数值' : parameter.type === 'boolean' ? '开关' : '文字'}` }))] },
      select: value => {
        if (value === 'player' && settingsPage) return addOption(kind);
        const parameter = parameters.find(item => `parameter:${item.id}` === value);
        return parameter ? addOption(kind, { name: parameter.name, text: '', preference: undefined, parameterId: parameter.id }) : '输入来源已变化，请重新选择。';
      } }];
  });
  builtins.push(
    { id: 'stageDisplay', name: uiStageDisplayName, ariaLabel: `添加${uiStageDisplayName}组件`, description: '在此对象内显示同页页面逻辑分配的当前演出画面。', keywords: '主舞台 背景 立绘 完整显示 填充裁切', icon: Scan, problem: stageProblem, select: () => addMember(draft => addUiObjectStageDisplay(draft, pageId, root.id)) },
    { id: 'arrange', name: '排列子对象', ariaLabel: '开启排列子对象', description: '设置子对象横向或纵向排列、间距和内边距。', detail: arrangeEnabled ? '已开启' : undefined, icon: Layers, select: onEnableArrange },
    { id: 'scroll', name: '裁剪与滚动', ariaLabel: '开启裁剪与滚动', description: '裁剪超出范围的子对象，设置横向或纵向滚动。', detail: scrollEnabled ? '已开启' : undefined, icon: Layers, select: onEnableScroll },
    { id: 'repeat', name: '每条记录显示一行', ariaLabel: '开启每条记录显示一行', description: '将本对象作为列表行，按存档、历史或选项等数据重复显示。', detail: repeatEnabled ? '已开启' : undefined, icon: List, select: onEnableRepeat },
  );
  for (const [type, description] of [['audio', '进入本页播放音乐，关闭时恢复、停止或继续播放。'], ['indicator', '为指定的台词文字设置句末继续图标。'], ['sound', '设置本页按钮或列表的悬停、点击音效。']] as const) {
    if (type === 'indicator' && root.page !== 'say') continue;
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
  const addButton = <UiComponentMenu key={root.id} context="object" project={project} builtins={[...rootDescribedBuiltins.values(), ...builtins]} options={scriptOptions} onAdd={onAddScript} onCreate={onCreateScript} disabled={disabled} triggerRef={triggerRef} />;
  const modernRoot = uiComponentWithModernBehaviors(root);

  return <div className="ui-inline-cards" data-ui-object-components={root.id}>
    {compact && !query.trim() && <div className="ui-object-logic-actions">{addButton}</div>}
    {members.map((member, memberIndex) => {
      const display = projected.find(item => item.id === member.id) ?? member;
      const entry = memberLabels.get(member.id);
      const displayName = entry?.name ?? (member.name || uiInstalledComponentType(member));
      const paintIndex = drawingMembers.findIndex(item => item.id === member.id);
      const media = isUiPageMedia(member), fixedHost = member.kind === 'button' || media;
      const paintGroup = drawingMembers.filter(item => (item.childLayer === 'background') === (member.childLayer === 'background'));
      const groupIndex = paintGroup.findIndex(item => item.id === member.id), behind = paintGroup[groupIndex - 1], ahead = paintGroup[groupIndex + 1];
      const behindProblem = disabled ? '当前对象不可编辑' : member.editor?.locked ? '请先解锁此组件' : !behind ? '已经是本对象最后方的显示组件' : behind.editor?.locked ? '请先解锁相邻组件' : undefined;
      const aheadProblem = disabled ? '当前对象不可编辑' : member.editor?.locked ? '请先解锁此组件' : !ahead ? '已经是本对象最前方的显示组件' : ahead.editor?.locked ? '请先解锁相邻组件' : undefined;
      return <UiInlineMemberCard
        key={member.id}
        project={project}
        member={member}
        display={display}
        peers={peers}
        presentationPeers={presentationPeers}
        pageId={pageId}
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
      />;
    })}
    {!members.length && !root.controller && !root.scriptBehaviors?.length && !Object.values(root.events ?? {}).some(Boolean) && !query.trim() && (
      <p className="ui-object-empty">空对象：点击下方添加文字、图像或点击交互。</p>
    )}
    {!!modernRoot.scriptBehaviors?.length && <UiScriptBehaviors project={project} component={modernRoot} peers={peers} pageId={pageId} commit={commit} disabled={disabled} onOpenGraph={onOpenDefinition} />}
    <UiLegacyComponentCard project={project} component={root} peers={peers} pageId={pageId} commit={commit} disabled={disabled} onOpenGraph={onOpenDefinition} onOpenEventGraph={onOpenGraph} />
    {!compact && !query.trim() && <div className="ui-inline-add-bar">{addButton}</div>}
    {problem && <p className="ui-inspector-notice" role="alert">{problem}</p>}
  </div>;
}

function UiInlineMemberCard({
  project, member, display, peers, presentationPeers, pageId, displayName, paintOrder, focused, focusReveal, defaultOpen,
  disabled, commit, edit, assetUrl, state, onStateChange, onSelect, onOpenGraph, onOpenDefinition, onParameter,
  onCapabilities, controllerProjection, controllerTitle, previewComponent, previewSceneRows, navigateFlow, active,
  removalProblem, canMove, aheadProblem, behindProblem, onMove, onRemove,
}: {
  project: Project;
  member: UiComponent;
  display: UiComponent;
  peers: UiComponent[];
  presentationPeers: UiComponent[];
  pageId: string;
  displayName: string;
  paintOrder?: number;
  focused: boolean;
  focusReveal?: string;
  defaultOpen: boolean;
  disabled: boolean;
  commit: Commit;
  edit: EditUiComponent;
  assetUrl: AssetUrl;
  state: UiButtonState;
  onStateChange?: (state: UiButtonState) => void;
  onSelect?: (id?: string) => void;
  onOpenGraph?: (graphId: string) => void;
  onOpenDefinition?: (graphId: string) => void;
  onParameter?: (id: string) => void;
  onCapabilities?: (target: UiComponent) => void;
  controllerProjection?: ReturnType<typeof resolveUiControllerPage>;
  controllerTitle: string;
  previewComponent?: UiComponent;
  previewSceneRows?: readonly { component: UiComponent; geometry?: { width: number; height: number } }[];
  navigateFlow?: (target: FlowInspectorTarget) => void;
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
  const memberLocked = !!member.editor?.locked;
  const cardDisabled = disabled || memberLocked;
  const inactiveSource = useMemo(() => uiInspectorInactiveSource(project, member, peers), [project, member, peers]);
  const controllerLinks = useMemo(() => uiPageControllerLinks(project, peers, member.id, controllerProjection), [project, peers, member.id, controllerProjection]);
  const controllerProperties = useMemo(() => uiPageControllerProperties(member, controllerLinks), [member, controllerLinks]);
  const viewDriven = controllerLinks.some(({ route }) => route.kind === 'view');
  const sourceView = viewDriven ? display : member;
  const isCollection = inspectorCollectionKinds.has(sourceView.kind);
  const viewMember = useMemo(() => {
    if (!isCollection) return sourceView;
    const size = previewSceneRows?.find(row => row.component.id === sourceView.id)?.geometry
      ?? resolveUiLayout(peers, project).get(sourceView.id);
    return collectionComponentAtSize(project, sourceView, size);
  }, [isCollection, sourceView, previewSceneRows, peers, project]);
  const presentationMember = viewDriven || isCollection ? viewMember : presentationPeers.find(item => item.id === member.id) ?? member;
  const waiting = (member.kind === 'preference' || member.kind === 'preferenceChoice') && !display.parameterId && !display.preference && !uiControllerPageOutput(display);
  const inputDriven = controllerLinks.some(({ route }) => route.kind === 'input' || route.kind === 'preference');
  const controlledInput = inputDriven ? display : undefined;
  const visibilityDriven = controllerLinks.some(({ route }) => (route.kind === 'display' || route.kind === 'pageInput') && route.property === 'visible');
  const visibleControl = uiPropertyControlFor(project, member, 'visible');
  const visibleSummary = visibilityDriven ? `来自${controllerTitle}` : visibleControl ? `${visibleControl.control.mode === 'sync' ? '同步' : '跟随'}：${uiPropertyControlSourceName(project, visibleControl.control)}` : member.visible === false ? '默认隐藏' : member.visibleWhen ? '按条件显示' : '始终显示';
  const stageDisplay = member.stageDisplay;
  const pageMedia = isUiPageMedia(member);
  const clickReceiver = member.kind === 'button';
  const inputOnly = clickReceiver && !uiClickComponentHasOwnAppearance(member);
  const hasTextSection = uiInspectorUsesTextSection(member);
  const isControl = member.kind === 'preference' || member.kind === 'preferenceChoice';
  const styleSection = !stageDisplay && !pageMedia && !inputOnly ? uiInspectorStyleSection(project, controlledInput ?? viewMember) : undefined;
  const summary = memberCardSummary(project, member, display, pageId, controllerLinks, waiting);
  const searchKeywords = useMemo(() => [
    displayName,
    member.name ?? '',
    uiControlKindName(project, display) || uiInstalledComponentType(display),
    ...uiObjectMemberSearchLabels(project, presentationMember),
    '启用组件 停用组件',
    ...(!pageMedia || member.dialogueIndicator ? ['游戏中显示 运行时显示 显示状态'] : []),
    ...(presentationMember.kind === 'button' ? ['执行前二次确认 确认框 提示文字 界面变换'] : []),
    ...(stageDisplay ? [uiStageDisplayName, '完整显示 填充裁切'] : []),
    ...(pageMedia ? ['页面音乐 对白继续提示 页面交互音效 界面音效 悬停 点击'] : []),
  ], [displayName, member.name, member.dialogueIndicator, project, display, presentationMember, stageDisplay, pageMedia]);

  const menuItems: UiMenuItem[] = [
    { key: 'rename', label: renameDraft !== undefined ? '完成重命名' : '重命名组件', icon: <Edit3 size={13} aria-hidden="true" />, disabled: cardDisabled, onSelect: () => {
      if (renameDraft !== undefined) { finishRename(true); return; }
      setCardOpen(true); setRenameDraft(member.name ?? '');
    } },
    ...(canMove ? [
      { key: 'move-ahead', label: '在本对象内前移', icon: <ArrowDown size={13} aria-hidden="true" />, disabled: !!aheadProblem, title: aheadProblem ?? '移到本对象后一个显示组件的前方', onSelect: () => onMove(1) },
      { key: 'move-behind', label: '在本对象内后移', icon: <ArrowUp size={13} aria-hidden="true" />, disabled: !!behindProblem, title: behindProblem ?? '移到本对象前一个显示组件的后方', onSelect: () => onMove(-1) },
    ] : []),
    ...(!stageDisplay && !pageMedia && onCapabilities ? [
      { key: 'capabilities', label: '查看蓝图可用项…', icon: <Layers size={13} aria-hidden="true" />, dividerBefore: true, onSelect: () => onCapabilities(member) },
    ] : []),
    { key: 'remove', label: `移除${displayName}组件`, icon: <Trash2 size={13} aria-hidden="true" />, danger: true, dividerBefore: true, disabled: cardDisabled || !!removalProblem, title: memberLocked ? '请先解锁此组件' : removalProblem ?? `移除${displayName}组件`, onSelect: onRemove },
  ];

  const visibilityGroup = (!pageMedia || !!member.dialogueIndicator) && <UiPropertyGroup id={`member-${member.id}-visibility`} title={pageMedia ? '显示' : '显示与透明度'} summary={pageMedia ? visibleSummary : `${visibleSummary} · ${Math.round((member.style?.opacity ?? 1) * 100)}%`} searchKeywords={[...uiInspectorSearchLabels(project, member, 'visibility'), '游戏中显示 运行时显示 显示状态']}>
    {!pageMedia && <UiInspectorOpacity project={project} component={member} edit={edit} />}
    {!visibilityDriven && <UiInspectorVisibilityRule project={project} component={member} edit={edit} />}
  </UiPropertyGroup>;
  const modernMember = uiComponentWithModernBehaviors(member);

  return <UiPropertyControlProvider project={project} component={member} pageId={pageId} commit={commit} disabled={cardDisabled} onOpenGraph={onOpenGraph} onParameter={onParameter} externallyDriven={controllerProperties}>
    <div ref={shell} className={`ui-card-shell${focused ? ' focused' : ''}`} data-ui-object-component={member.id} data-ui-object-paint-order={paintOrder} data-ui-member-focused={focused || undefined}>
    <UiPropertyGroup id={`member-${member.id}`} title={displayName} icon={memberIcon(member)} summary={memberLocked ? `已锁定 · ${summary}` : inactiveSource ? `${inactiveSource} · ${summary}` : summary} defaultOpen={defaultOpen} revealOn={focusReveal} searchKeywords={searchKeywords} className="ui-inline-component-card">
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
            <UiPageControllerLinkNotice links={controllerLinks} title={controllerTitle} onSelect={onSelect} />
            {stageDisplay ? <>
              <p className="ui-object-help">{controllerLinks.some(({ route }) => route.kind === 'stageDisplay') ? '已关联演出画面，位置和大小跟随所属对象。' : '尚未连接页面逻辑的「演出显示」目标。'}</p>
              <Field label="显示方式"><select aria-label="演出显示方式" value={stageDisplay.fit} onChange={event => {
                const fit = event.currentTarget.value === 'cover' ? 'cover' : 'contain';
                try {
                  if (commit('演出显示方式', draft => setUiObjectStageDisplayFit(draft, pageId, member.id, fit), { separate: true }) !== false) setMemberNotice('');
                } catch (error) { setMemberNotice(error instanceof Error ? error.message : String(error)); }
              }}><option value="contain">完整显示</option><option value="cover">填充裁切</option></select></Field>
              {visibilityGroup}
            </> : pageMedia ? (
              <><UiPageMediaFields project={project} component={member} peers={peers} pageId={pageId} edit={edit} assetUrl={assetUrl} embedded />{visibilityGroup}</>
            ) : member.kind === 'flowchart' ? (
              <><UiFlowInspector project={project} component={member} previewComponent={previewComponent} commit={commit} edit={edit} assetUrl={assetUrl} target={{ kind: 'map' }} active={active} onNavigate={navigateFlow} />{visibilityGroup}</>
            ) : member.kind === 'panel' ? <>
              <p className="ui-object-help">此容器不绘制外观。需要颜色、边框或图片时，请添加图像组件。</p>
              {visibilityGroup}
            </> : clickReceiver ? <>
              {!inputOnly && <p className="ui-object-help" role="note">此点击组件保留了旧式按钮的内置外观；新外观使用独立的文字和图像组件。</p>}
              {!inputOnly && styleSection && <UiPropertyGroup id={`member-${member.id}-legacy-appearance`} title={styleSection.title} searchKeywords={uiInspectorSearchLabels(project, presentationMember, 'appearance')}>
                <UiCommonAppearance project={project} component={presentationMember} edit={edit} assetUrl={assetUrl} state={state} onStateChange={onStateChange} includeVisibility={false} compact />
              </UiPropertyGroup>}
              <UiInspectorInteraction project={project} component={member} pageId={pageId} edit={edit} commit={commit} assetUrl={assetUrl} onOpenGraph={onOpenGraph} onOpenDefinition={onOpenDefinition} onSelectComponent={onSelect} onParameter={onParameter} includeVisibility={false} controllerLinks={controllerLinks} controlledInput={controlledInput} compact extraSecondary={<>
                <UiObjectButtonBehaviors project={project} component={member} pageId={pageId} edit={edit} />
                {visibilityGroup}
              </>} />
            </> : <>
              <UiInspectorContent project={project} component={member.kind === 'image' ? member : presentationMember} peers={presentationPeers} edit={edit} commit={commit} assetUrl={assetUrl} pageId={pageId} onOpenGraph={onOpenGraph} onParameter={onParameter} includeBindings={false} controllerLinks={controllerLinks} controlledInput={controlledInput} />
              {member.kind === 'image' && <UiObjectInteractionImages project={project} component={member} peers={peers} assetUrl={assetUrl} edit={edit} />}
              {hasTextSection && <UiTextStyleFields project={project} component={presentationMember} edit={edit} assetUrl={assetUrl} state={state} onStateChange={onStateChange} />}
              {isCollection && <>
                <UiPropertyGroup id={`member-${member.id}-collection-layout`} title="列表排列" summary="行列、间距与浏览方式" searchKeywords={uiInspectorSearchLabels(project, presentationMember, 'collection-layout')}>
                  <UiCollectionInspector project={project} component={viewMember} edit={edit} assetUrl={assetUrl} section="layout" />
                </UiPropertyGroup>
                <UiPropertyGroup id={`member-${member.id}-collection-appearance`} title={styleSection?.title ?? '条目与部件样式'} searchKeywords={uiInspectorSearchLabels(project, presentationMember, 'appearance')}>
                  <UiCollectionInspector project={project} component={viewMember} edit={edit} assetUrl={assetUrl} section="appearance" />
                  <UiPropertyGroup id={`member-${member.id}-collection-common`} title="条目默认外观" summary="列表共用基础值" searchKeywords="基础 字体 字号 颜色 背景 底图">
                    <UiCommonAppearance project={project} component={presentationMember} edit={edit} assetUrl={assetUrl} state={state} onStateChange={onStateChange} includeVisibility={false} compact />
                  </UiPropertyGroup>
                </UiPropertyGroup>
                <UiPropertyGroup id={`member-${member.id}-collection-interaction`} title="列表交互" searchKeywords={uiInspectorSearchLabels(project, presentationMember, 'interaction')}>
                  <UiCollectionInspector project={project} component={viewMember} edit={edit} assetUrl={assetUrl} section="interaction" />
                  <UiInspectorInteraction project={project} component={member} pageId={pageId} edit={edit} commit={commit} assetUrl={assetUrl} onOpenGraph={onOpenGraph} onOpenDefinition={onOpenDefinition} onSelectComponent={onSelect} onParameter={onParameter} includeVisibility={false} controllerLinks={controllerLinks} controlledInput={controlledInput} compact />
                </UiPropertyGroup>
              </>}
              {isControl && <>
                <UiPreferenceFields project={project} component={controlledInput ?? member} edit={edit} assetUrl={assetUrl} section="appearance" onParameter={onParameter} />
                <UiInspectorInteraction project={project} component={member} pageId={pageId} edit={edit} commit={commit} assetUrl={assetUrl} onOpenGraph={onOpenGraph} onOpenDefinition={onOpenDefinition} onSelectComponent={onSelect} onParameter={onParameter} includeVisibility={false} controllerLinks={controllerLinks} controlledInput={controlledInput} compact />
              </>}
              {!isCollection && !isControl && styleSection && (member.kind === 'progress' || member.kind === 'image' ? (
                <UiCommonAppearance project={project} component={presentationMember} edit={edit} assetUrl={assetUrl} state={state} onStateChange={onStateChange} includeVisibility={false} compact />
              ) : (
                <UiPropertyGroup id={`member-${member.id}-appearance`} title={styleSection.title} searchKeywords={uiInspectorSearchLabels(project, presentationMember, 'appearance')}>
                  <UiCommonAppearance project={project} component={presentationMember} edit={edit} assetUrl={assetUrl} state={state} onStateChange={onStateChange} includeVisibility={false} compact />
                </UiPropertyGroup>
              ))}
              {visibilityGroup}
            </>}
            {!!modernMember.scriptBehaviors?.length && <UiScriptBehaviors project={project} component={modernMember} peers={peers} pageId={pageId} commit={commit} disabled={cardDisabled} onOpenGraph={onOpenDefinition} />}
            <UiLegacyComponentCard project={project} component={member} peers={peers} pageId={pageId} commit={commit} disabled={cardDisabled} onOpenGraph={onOpenDefinition} onOpenEventGraph={onOpenGraph} />
            {memberNotice && <p className="ui-inspector-notice" role="alert">{memberNotice}</p>}
            {removalProblem && <p className="ui-object-help ui-object-removal-problem">{removalProblem}</p>}
        </fieldset>
    </UiPropertyGroup>
    <div className="ui-card-header-menu">
      <UiComponentActiveToggle project={project} component={member} label={`启用${displayName}组件`} disabled={cardDisabled} edit={edit} />
      <UiDropdownMenu label={`${displayName}组件操作`} items={menuItems} disabled={disabled} propertySources />
    </div>
  </div></UiPropertyControlProvider>;
}

function uiComponentWithModernBehaviors(component: UiComponent): UiComponent {
  if (!component.scriptBehaviors?.some(behavior => !behavior.definition && !behavior.builtin)) return component;
  const scriptBehaviors = component.scriptBehaviors.filter(behavior => behavior.definition || behavior.builtin);
  return { ...component, scriptBehaviors: scriptBehaviors.length ? scriptBehaviors : undefined };
}
