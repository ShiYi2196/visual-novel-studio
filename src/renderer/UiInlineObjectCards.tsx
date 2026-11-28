import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, Boxes, Check, ClipboardPaste, Code2, Edit3, Film, Gauge, Image as ImageIcon, Layers, List, MoreHorizontal, MousePointer2, Music, Plus, Scan, Search, Settings2, SlidersHorizontal, Sparkles, Square, Trash2, Type, X } from 'lucide-react';
import type { BlueprintGraph, Project, UiButtonState, UiComponent } from '../core/model';
import { uiPartParameterCandidates } from '../core/ui-component-parts';
import { isUiPageMedia, uiPageMediaFields, uiPageMediaNames } from '../core/ui-page-media';
import { uiControlKindName } from '../core/ui-control-authoring';
import { resolveUiControllerPage } from '../core/ui-controller-routes';
import { uiControllerPageOutput } from '../core/ui-controller-page-ports';
import { mergeUiControllerLogic } from '../core/ui-controller-sharing';
import { uiInspectorSearchMatches } from '../core/ui-inspector-session';
import { uiInspectorSearchLabels, uiObjectMemberSearchLabels } from '../core/ui-inspector-search';
import { uiInspectorStyleSection } from '../core/ui-inspector-appearance';
import { uiInspectorUsesTextSection } from '../core/ui-inspector-content';
import { uiClickComponentHasOwnAppearance } from '../core/ui-click-component';
import { uiPropertyControlFor } from '../core/ui-property-control';
import { collectionComponentAtSize } from '../core/ui-collection-layout';
import { resolveUiLayout } from '../core/ui-layout';
import { addUiObjectComponent, addUiObjectInputReceiver, addUiObjectPageMedia, addUiObjectStageDisplay, moveUiObjectComponent, removeUiObjectComponent, setUiObjectStageDisplayFit, uiObjectComponentOptions, uiObjectInputReceiverProblem, uiObjectMembers, uiObjectRemovalProblem, uiObjectStageDisplayProblem } from '../core/ui-objects';
import { projectUiObjectComponents } from '../core/ui-object-projection';
import { uiInstalledComponentType, type UiObjectInventory } from '../core/ui-object-inventory';
import { uiComponentCatalog } from '../core/ui-component-catalog';
import { isUiStageDisplayActive } from '../core/ui-stage-display';
import { componentName, componentNames, uiStageDisplayName } from '../core/ui-names';
import { UiPropertyGroup } from './UiPropertyGroup';
import { UiPropertyControlProvider, UiPropertyControlRepairs } from './UiPropertyControl';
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
import { UiPageControllerInspector, UiPageControllerLinkNotice, setUiControllerSlots, uiPageControllerInstallProblem, uiPageControllerLinks, uiPageControllerProperties, uiPageControllerTextLink, updateUiPageController, type UiPageControllerLink } from './UiPageControllerInspector';
import { UiPageControllerShareActions } from './UiPageControllerShareActions';
import { UiScriptBehaviors } from './UiScriptBehaviors';
import { behaviorImplementation } from './ui-behavior-authoring';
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

export function UiDropdownMenu({ label, items, disabled = false, className = '' }: {
  label: string;
  items: readonly UiMenuItem[];
  disabled?: boolean;
  className?: string;
}) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);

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
      {items.map(item => <div key={item.key}>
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

const displayComponentKinds = new Set<UiComponent['kind']>(['text', 'image', 'progress', 'video', 'spine']);
const interactionComponentKinds = new Set<UiComponent['kind']>(['button', 'preference', 'preferenceChoice']);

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
  onParameter, onCapabilities, scriptOptions, onAddScript, onCreateScript, arrangeEnabled, scrollEnabled, repeatEnabled,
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

  const menuId = useId(), menuRef = useRef<HTMLDivElement>(null), triggerRef = useRef<HTMLButtonElement>(null);
  const [, setControllerOpen] = useUiInspectorGroupPreference('page-controller', true);
  const [menuOpen, setMenuOpen] = useState(false), [menuQuery, setMenuQuery] = useState(''), [problem, setProblem] = useState('');
  const [inputKind, setInputKind] = useState<'preference' | 'preferenceChoice'>(), [source, setSource] = useState('');
  const [pasteControllerOpen, setPasteControllerOpen] = useState(false);

  const parameters = uiPartParameterCandidates(project);
  const settingsPage = root.page === 'preferences' || root.page === 'voiceSettings';
  const controllerProblem = uiPageControllerInstallProblem(root, peers);
  const showController = !root.controller && uiInspectorSearchMatches(menuQuery, [controllerTitle, '页面控制器 关联 系统 数据 来源 动作']);
  const showPasteController = !root.controller && !controllerProblem && uiInspectorSearchMatches(menuQuery, ['从分享文本导入页面逻辑 粘贴控制器逻辑 分享']);
  const stageDescription = '接收同页控制器分配的当前演出画面，使用本对象的位置和大小。';
  const stageProblem = useMemo(() => uiObjectStageDisplayProblem(project, pageId, root.id), [project, pageId, root.id]);
  const showStage = uiInspectorSearchMatches(menuQuery, [uiStageDisplayName, stageDescription, '主舞台 背景 立绘 完整显示 填充裁切']);
  const visibleScripts = (scriptOptions ?? []).filter(script => uiInspectorSearchMatches(menuQuery, [script.name, '自定义组件', behaviorImplementation(script)]));
  const mediaOptions = ([['audio', '进入本页播放音乐，关闭时恢复、停止或继续播放。'], ['indicator', '为指定的台词文字设置句末继续图标。'], ['sound', '设置本页按钮或列表的悬停、点击音效。']] as const)
    .flatMap(([type, description]) => {
      const field = uiPageMediaFields[type], name = uiPageMediaNames[field];
      if (type === 'indicator' && root.page !== 'say' || !uiInspectorSearchMatches(menuQuery, [name, description])) return [];
      const itemProblem = peers.some(item => item[field]) ? `此页已有${name}组件，请编辑现有组件。` : undefined;
      return [{ type, name, description, problem: itemProblem }];
    });
  const creators = onCreateScript ? (['blueprint', 'script'] as const).filter(kind => uiInspectorSearchMatches(menuQuery, ['新建 自定义组件', kind === 'script' ? '脚本组件' : '蓝图组件'])) : [];
  const filteredOptions = options.filter(option => uiInspectorSearchMatches(menuQuery, [option.name, componentDescriptions[option.kind] ?? '', option.kind, option.kind === 'image' ? '图片 底图 底板 地板 色块 背景' : '']));
  const displayOptions = filteredOptions.filter(option => displayComponentKinds.has(option.kind) || !interactionComponentKinds.has(option.kind));
  const interactionOptions = filteredOptions.filter(option => interactionComponentKinds.has(option.kind));
  const showArrangeOption = uiInspectorSearchMatches(menuQuery, ['排列子对象 横向 纵向 间距 内边距 容器布局']);
  const showScrollOption = uiInspectorSearchMatches(menuQuery, ['裁剪与滚动 裁剪超出部分 滚动方向 滚动容器']);
  const showRepeatOption = uiInspectorSearchMatches(menuQuery, ['每条记录显示一行 按数据重复 列表 数据来源 重复行']);

  const addMember = (create: (draft: Project) => UiComponent) => {
    if (disabled) return;
    try {
      let createdId: string | undefined;
      if (commit('添加对象组件', draft => {
        createdId = create(draft).id;
      }, { separate: true }) === false || !createdId) return;
      setProblem('');
      menuRef.current?.hidePopover();
      onSelect?.(createdId);
    } catch (error) { setProblem(error instanceof Error ? error.message : String(error)); }
  };
  const addOption = (kind: UiComponent['kind'], patch?: Partial<UiComponent>, unconnected = false) => addMember(draft => unconnected && (kind === 'preference' || kind === 'preferenceChoice')
    ? addUiObjectInputReceiver(draft, pageId, root.id, kind) : addUiObjectComponent(draft, pageId, root.id, kind, patch));
  const addController = () => {
    if (disabled) return;
    try {
      let added = false;
      if (commit(`添加${controllerTitle}`, draft => updateUiPageController(draft, pageId, root.id, target => {
        if (target.controller) return;
        target.controller = { version: 1, routes: [] }; added = true;
      }), { separate: true }) === false || !added) return;
      setProblem(''); menuRef.current?.hidePopover(); setControllerOpen(true);
    } catch (error) { setProblem(error instanceof Error ? error.message : String(error)); }
  };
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

  const hasDisplayCategory = displayOptions.length > 0 || showStage;
  const hasInteractionCategory = interactionOptions.length > 0;
  const hasLayoutCategory = showArrangeOption || showScrollOption || showRepeatOption;
  const hasLogicCategory = showController || showPasteController || mediaOptions.length > 0 || visibleScripts.length > 0 || creators.length > 0;

  const addButton = <button ref={triggerRef} type="button" className="small-button ui-object-add ui-object-add-full" aria-label="为当前对象添加组件" aria-expanded={menuOpen} disabled={disabled} popoverTarget={menuId} onClick={event => {
    if (!menuRef.current || menuOpen) return;
    const rect = event.currentTarget.getBoundingClientRect(), width = Math.min(312, window.innerWidth - 16), height = Math.min(430, window.innerHeight - 16);
    Object.assign(menuRef.current.style, { width: `${width}px`, left: `${Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))}px`, top: `${Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - height - 8))}px` });
    setMenuQuery(''); setInputKind(undefined); setSource(''); setProblem('');
  }}><Plus size={14} aria-hidden="true" />添加组件或功能</button>;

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
    {!members.length && !root.controller && !root.scriptBehaviors?.length && !query.trim() && (
      <p className="ui-object-empty">空对象：点击下方添加文字、图像或点击交互。</p>
    )}
    {root.controller && <UiPageControllerInspector project={project} component={root} peers={peers} pageId={pageId} commit={commit} disabled={disabled} onSelect={onSelect} onRemoved={() => triggerRef.current?.focus({ preventScroll: true })} compact />}
    {!!root.scriptBehaviors?.length && <UiScriptBehaviors project={project} component={root} peers={peers} pageId={pageId} commit={commit} disabled={disabled} onOpenGraph={onOpenDefinition} fieldsFirst={compact} />}
    {!compact && !query.trim() && <div className="ui-inline-add-bar">{addButton}</div>}
    {pasteControllerOpen && <UiPageControllerShareActions key={`${pageId}/${root.id}/paste`} mode="paste" onCloseExternal={() => setPasteControllerOpen(false)} project={project} page={root.page} pageId={pageId} disabled={disabled} onApply={(logic, mapping) => {
      try {
        let applied = false;
        const result = commit('从分享文本创建页面控制器', draft => updateUiPageController(draft, pageId, root.id, target => {
          if (target.controller) throw new Error('对象上的控制器已变化，请重新打开粘贴窗口。');
          setUiControllerSlots(target, mergeUiControllerLogic(draft, target.page, undefined, logic, mapping, pageId));
          applied = true;
        }), { separate: true });
        if (result === false || !applied) return false;
        setControllerOpen(true);
        return true;
      } catch (error) { return error instanceof Error ? error.message : String(error); }
    }} />}
    <div ref={menuRef} id={menuId} popover="auto" className="ui-object-component-menu ui-categorized-add-menu" role="group" aria-label="可添加的对象组件" onKeyDown={event => {
      if (event.target instanceof HTMLSelectElement || !['ArrowUp', 'ArrowDown'].includes(event.key) || event.nativeEvent.isComposing) return;
      const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('input, select:not(:disabled), button:not(:disabled)'));
      const index = controls.indexOf(document.activeElement as HTMLElement);
      if (index < 0 || !controls.length) return;
      event.preventDefault(); controls[(index + (event.key === 'ArrowDown' ? 1 : controls.length - 1)) % controls.length]?.focus();
    }} onToggle={event => {
      const open = event.currentTarget.matches(':popover-open'); setMenuOpen(open);
      if (open) event.currentTarget.querySelector('input')?.focus({ preventScroll: true });
    }}>
      {!inputKind && <label className="ui-object-component-search"><Search size={14} aria-hidden="true" /><input type="search" aria-label="搜索对象组件" placeholder="搜索组件或功能…" value={menuQuery} onChange={event => setMenuQuery(event.currentTarget.value)} /></label>}
      {!inputKind && hasDisplayCategory && <div className="ui-add-category">
        <div className="ui-add-category-title">显示内容</div>
        {displayOptions.map(option => <button type="button" key={option.kind} aria-label={`添加${option.name}组件`} disabled={disabled || !!option.problem} title={option.problem} onClick={() => addOption(option.kind)}><Plus size={13} aria-hidden="true" /><span>{option.name}<small>{option.problem ?? componentDescriptions[option.kind] ?? '显示此页面的专用内容，并保留原有设置。'}</small></span></button>)}
        {showStage && <button type="button" aria-label={`添加${uiStageDisplayName}组件`} disabled={disabled || !!stageProblem} title={stageProblem} onClick={() => addMember(draft => addUiObjectStageDisplay(draft, pageId, root.id))}><Scan size={13} aria-hidden="true" /><span>{uiStageDisplayName}<small>{stageProblem ?? stageDescription}</small></span></button>}
      </div>}
      {!inputKind && hasInteractionCategory && <div className="ui-add-category">
        <div className="ui-add-category-title">交互与输入</div>
        {interactionOptions.map(option => {
          const kind = option.kind;
          if (kind === 'preference' || kind === 'preferenceChoice') {
            const receiverProblem = uiObjectInputReceiverProblem(project, pageId, root.id, kind);
            return <div className="ui-input-component-options" key={kind}>
              <button type="button" aria-label={`添加未连接的${option.name}`} disabled={disabled || !!receiverProblem} title={receiverProblem} onClick={() => addOption(kind, undefined, true)}><Plus size={13} aria-hidden="true" /><span>{option.name}<small>{receiverProblem ?? componentDescriptions[kind]}</small></span></button>
              {(!option.problem || option.problem !== receiverProblem) && <button type="button" className="ui-direct-input-option" aria-label={`添加${option.name}组件`} disabled={disabled || !!option.problem} title={option.problem} onClick={() => { setInputKind(kind); setSource(settingsPage ? 'player' : ''); }}><span>直接指定来源…</span></button>}
            </div>;
          }
          return <button type="button" key={kind} aria-label={`添加${option.name}组件`} disabled={disabled || !!option.problem} title={option.problem} onClick={() => addOption(kind)}><MousePointer2 size={13} aria-hidden="true" /><span>{option.name}<small>{option.problem ?? componentDescriptions[kind]}</small></span></button>;
        })}
      </div>}
      {!inputKind && hasLayoutCategory && <div className="ui-add-category">
        <div className="ui-add-category-title">布局与列表</div>
        {showArrangeOption && <button type="button" aria-label="开启排列子对象" disabled={disabled} onClick={() => { menuRef.current?.hidePopover(); onEnableArrange(); }}><Layers size={13} aria-hidden="true" /><span>排列子对象{arrangeEnabled ? ' · 已开启' : ''}<small>设置子对象横向/纵向自动排列、间距和内边距。</small></span></button>}
        {showScrollOption && <button type="button" aria-label="开启裁剪与滚动" disabled={disabled} onClick={() => { menuRef.current?.hidePopover(); onEnableScroll(); }}><Layers size={13} aria-hidden="true" /><span>裁剪与滚动{scrollEnabled ? ' · 已开启' : ''}<small>裁切超出范围的子对象或开启横向/纵向滚动。</small></span></button>}
        {showRepeatOption && <button type="button" aria-label="开启每条记录显示一行" disabled={disabled} onClick={() => { menuRef.current?.hidePopover(); onEnableRepeat(); }}><List size={13} aria-hidden="true" /><span>每条记录显示一行{repeatEnabled ? ' · 已开启' : ''}<small>将本对象作为列表行，按存档/历史/选项等数据重复显示。</small></span></button>}
      </div>}
      {!inputKind && hasLogicCategory && <div className="ui-add-category">
        <div className="ui-add-category-title">页面与自定义逻辑</div>
        {showController && <button type="button" aria-label={`添加${controllerTitle}`} disabled={disabled || !!controllerProblem} title={controllerProblem} onClick={addController}><Settings2 size={13} aria-hidden="true" /><span>{controllerTitle}<small>{controllerProblem ?? '集中连接此页的数据来源、动作和其他对象。'}</small></span></button>}
        {showPasteController && <button type="button" aria-label="从分享文本导入页面逻辑" disabled={disabled} onClick={() => { menuRef.current?.hidePopover(); setPasteControllerOpen(true); }}><ClipboardPaste size={13} aria-hidden="true" /><span>从分享文本导入页面逻辑…<small>粘贴他人分享的页面控制器槽位配置。</small></span></button>}
        {mediaOptions.map(({ type, name, description, problem: mediaProblem }) => <button type="button" key={type} aria-label={`添加${name}组件`} disabled={disabled || !!mediaProblem} title={mediaProblem} onClick={() => addMember(draft => addUiObjectPageMedia(draft, pageId, root.id, type))}><Music size={13} aria-hidden="true" /><span>{name}<small>{mediaProblem ?? description}</small></span></button>)}
        {visibleScripts.map(script => <button type="button" key={script.id} aria-label={`添加自定义组件：${script.name}`} disabled={disabled || !onAddScript} onClick={() => {
          const issue = onAddScript?.(script.id); setProblem(issue ?? ''); if (!issue) menuRef.current?.hidePopover();
        }}><Boxes size={13} aria-hidden="true" /><span>{script.name}<small>{behaviorImplementation(script)}</small></span></button>)}
        {creators.map(kind => <button key={kind} type="button" disabled={disabled} title="创建工程资源并挂载到当前对象" onClick={() => {
          const issue = onCreateScript?.(kind); setProblem(issue ?? ''); if (!issue) menuRef.current?.hidePopover();
        }}>{kind === 'script' ? <Code2 size={13} aria-hidden="true" /> : <Boxes size={13} aria-hidden="true" />}<span>新建并挂载{kind === 'script' ? '脚本组件' : '蓝图组件'}<small>创建可复用的自定义组件资源并挂载到本对象。</small></span></button>)}
      </div>}
      {!inputKind && !hasDisplayCategory && !hasInteractionCategory && !hasLayoutCategory && !hasLogicCategory && <p className="ui-object-help">没有匹配的组件或功能。</p>}
      {inputKind && <><button type="button" onClick={() => { setInputKind(undefined); setProblem(''); }}>返回组件列表</button><div className="ui-object-input-source" role="group" aria-label="选择组件输入来源"><label>控制哪项数据<select autoFocus aria-label="对象组件输入来源" value={source} onChange={event => setSource(event.currentTarget.value)}><option value="">请选择输入来源…</option>{settingsPage && <option value="player">玩家设置（添加后选择具体设置）</option>}{parameters.map(parameter => <option key={parameter.id} value={`parameter:${parameter.id}`}>{parameter.name} · {parameter.type === 'number' ? '数值' : parameter.type === 'boolean' ? '开关' : '文字'}</option>)}</select></label><button type="button" className="small-button" disabled={!source || disabled} onClick={() => {
        if (source === 'player') addOption(inputKind);
        else { const parameter = parameters.find(item => `parameter:${item.id}` === source); if (parameter) addOption(inputKind, { name: parameter.name, text: '', preference: undefined, parameterId: parameter.id }); }
      }}>添加输入组件</button></div></>}
      {problem && <p className="ui-inspector-notice" role="alert">{problem}</p>}
    </div>
    {problem && !menuOpen && <p className="ui-inspector-notice" role="alert">{problem}</p>}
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
  const visibleSummary = visibilityDriven ? `来自${controllerTitle}` : visibleControl ? `${visibleControl.control.mode === 'sync' ? '同步' : '跟随'}：${project.variables.find(item => item.id === visibleControl.control.parameterId)?.name ?? '参数已删除'}` : member.visible === false ? '默认隐藏' : member.visibleWhen ? '按条件显示' : '始终显示';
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
              <UiInspectorInteraction project={project} component={member} pageId={pageId} edit={edit} commit={commit} assetUrl={assetUrl} onOpenGraph={onOpenGraph} onParameter={onParameter} includeVisibility={false} controllerLinks={controllerLinks} controlledInput={controlledInput} compact extraSecondary={<>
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
                  <UiInspectorInteraction project={project} component={member} pageId={pageId} edit={edit} commit={commit} assetUrl={assetUrl} onOpenGraph={onOpenGraph} onParameter={onParameter} includeVisibility={false} controllerLinks={controllerLinks} controlledInput={controlledInput} compact />
                </UiPropertyGroup>
              </>}
              {isControl && <>
                <UiPreferenceFields project={project} component={controlledInput ?? member} edit={edit} assetUrl={assetUrl} section="appearance" onParameter={onParameter} />
                <UiInspectorInteraction project={project} component={member} pageId={pageId} edit={edit} commit={commit} assetUrl={assetUrl} onOpenGraph={onOpenGraph} onParameter={onParameter} includeVisibility={false} controllerLinks={controllerLinks} controlledInput={controlledInput} compact />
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
            {!!member.scriptBehaviors?.length && <UiScriptBehaviors project={project} component={member} peers={peers} pageId={pageId} commit={commit} disabled={cardDisabled} onOpenGraph={onOpenDefinition} />}
            {memberNotice && <p className="ui-inspector-notice" role="alert">{memberNotice}</p>}
            {removalProblem && <p className="ui-object-help ui-object-removal-problem">{removalProblem}</p>}
        </fieldset>
    </UiPropertyGroup>
    <div className="ui-card-header-menu">
      <UiComponentActiveToggle project={project} component={member} label={`启用${displayName}组件`} disabled={cardDisabled} edit={edit} />
      <UiDropdownMenu label={`${displayName}组件操作`} items={menuItems} disabled={disabled} />
    </div>
  </div></UiPropertyControlProvider>;
}
