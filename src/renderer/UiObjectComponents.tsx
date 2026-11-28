import { useId, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowUp, ArrowUpRight, Boxes, Plus, Search, Trash2 } from 'lucide-react';
import type { BlueprintGraph, Project, UiComponent } from '../core/model';
import { uiPartParameterCandidates } from '../core/ui-component-parts';
import { isUiPageMedia, uiPageMediaFields, uiPageMediaNames } from '../core/ui-page-media';
import { uiControlKindName } from '../core/ui-control-authoring';
import { resolveUiControllerPage } from '../core/ui-controller-routes';
import { hasUiBehaviorRoutes } from '../core/ui-behavior-routes';
import { uiControllerPageOutput } from '../core/ui-controller-page-ports';
import { mergeUiControllerLogic } from '../core/ui-controller-sharing';
import { uiInspectorSearchMatches } from '../core/ui-inspector-session';
import { uiInteractionIconLabels, uiInteractionIconSearch } from '../core/ui-inspector-appearance';
import { addUiObjectComponent, addUiObjectInputReceiver, addUiObjectPageMedia, addUiObjectStageDisplay, convertUiControlToObject, insertUiObject, moveUiObjectComponent, removeUiObjectComponent, uiObjectComponentOptions, uiObjectInputReceiverProblem, uiObjectMembers, uiObjectRemovalProblem, uiObjectStageDisplayProblem } from '../core/ui-objects';
import { uiObjectComponentHasInput } from '../core/ui-object-projection';
import { uiAncestors } from '../core/ui-hierarchy';
import { uiInstalledComponentType, type UiObjectInventory } from '../core/ui-object-inventory';
import { uiComponentCatalog } from '../core/ui-component-catalog';
import { setUiButtonBehavior, uiButtonBehaviorInstalled, uiButtonBehaviorNames, uiButtonBehaviorProblem, type UiButtonBehavior } from '../core/ui-button-behaviors';
import { splitLegacyUiButton, uiButtonSplitProblem } from '../core/ui-button-split';
import { uiInspectorButtonBehaviorSearchLabels } from '../core/ui-inspector-search';
import { isUiStageDisplayActive } from '../core/ui-stage-display';
import { componentName, componentNames, uiStageDisplayName } from '../core/ui-names';
import { UiPropertyGroup } from './UiPropertyGroup';
import { behaviorImplementation } from './ui-behavior-authoring';
import { useUiInspectorGroupActive, useUiInspectorGroupPreference } from './UiInspectorContext';
import { UiButtonBehaviorFields } from './UiButtonBehaviorFields';
import { Field } from './components';
import { UiAssetSelect } from './AssetPicker';
import { UiPageControllerInspector, setUiControllerSlots, uiPageControllerInstallProblem, uiPageControllerTitle, updateUiPageController } from './UiPageControllerInspector';
import { UiPageControllerShareActions } from './UiPageControllerShareActions';
import type { Commit, EditUiComponent } from './editor';
import type { AssetUrl } from './StageEditor';
import './ui-object-components.css';

interface ObjectProps {
  project: Project; component: UiComponent; pageId: string; commit: Commit; disabled: boolean;
  onSelect?: (id: string) => void;
}

const componentDescriptions: Partial<Record<UiComponent['kind'], string>> = {
  text: '显示固定文字，或接收页面控制器、蓝图写入的文字。',
  image: '显示纯色或图片，设置边框、圆角及交互状态，也可由页面逻辑赋值。',
  button: '只接收点击、悬停和键盘操作。按钮的图文和底色由独立组件绘制。',
  progress: '显示进度或其他数值。',
  video: '播放视频并设置循环和封面。',
  spine: '播放骨骼动画并设置皮肤。',
  preference: '接收玩家输入，来源可在页面控制器中连接。',
  preferenceChoice: '提供选项菜单，来源可在页面控制器中连接。',
};

export function uiInspectorMemberLabels(inventory?: UiObjectInventory) {
  const members = inventory?.entries.filter(entry => entry.kind === 'component') ?? [];
  const names = new Map<string, number>(), labels = new Map<string, number>(), positions = new Map<string, number>();
  for (const entry of members) {
    names.set(entry.name, (names.get(entry.name) ?? 0) + 1);
    labels.set(entry.label, (labels.get(entry.label) ?? 0) + 1);
  }
  return new Map(members.map(entry => {
    const position = (positions.get(entry.label) ?? 0) + 1;
    positions.set(entry.label, position);
    const name = (names.get(entry.name) ?? 0) > 1 ? entry.label : entry.name;
    const suffix = (labels.get(entry.label) ?? 0) > 1 ? ` #${position}` : '';
    return [entry.id, { name: name + suffix, label: entry.label + suffix }] as const;
  }));
}

export function UiObjectComponents({ project, component, peers, pageId, inventory, memberLabels, commit, disabled, onSelect, scriptOptions, onAddScript, onCreateScript, compact = false }: ObjectProps & { peers: UiComponent[]; inventory?: UiObjectInventory; memberLabels: ReturnType<typeof uiInspectorMemberLabels>; scriptOptions?: BlueprintGraph[]; onAddScript?: (id: string) => string | undefined; onCreateScript?: (kind: 'script' | 'blueprint') => string | undefined; compact?: boolean }) {
  const members = useMemo(() => uiObjectMembers(peers, component.id).filter(item => item.objectId === component.id), [peers, component.id]);
  const projected = useMemo(() => peers.some(item => item.controller) || hasUiBehaviorRoutes(project, peers) ? resolveUiControllerPage(project, peers, pageId).components : [], [project, peers, pageId]);
  const drawingMembers = useMemo(() => members.filter(member => member.kind !== 'button' && !isUiPageMedia(member)), [members]);
  const options = useMemo(() => uiObjectComponentOptions(project, pageId, component.id).map(option => {
    const requiredAsset = uiComponentCatalog[option.kind].asset;
    const missing = requiredAsset && requiredAsset !== 'image' && !project.assets.some(asset => asset.kind === requiredAsset);
    return { ...option, name: option.kind === 'button' ? '点击交互' : option.name, problem: option.problem ?? (missing ? '请先导入对应素材。' : undefined) };
  }), [project, pageId, component.id]);
  const removalProblems = useMemo(() => new Map<string, string | undefined>(members.map(member => [member.id, uiObjectRemovalProblem(project, member.id)])), [project, members]);
  const menuId = useId(), menu = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null);
  const [, setControllerOpen] = useUiInspectorGroupPreference('page-controller', true);
  const [menuOpen, setMenuOpen] = useState(false), [query, setQuery] = useState(''), [problem, setProblem] = useState('');
  const [inputKind, setInputKind] = useState<'preference' | 'preferenceChoice'>(), [source, setSource] = useState('');
  const parameters = uiPartParameterCandidates(project);
  const settingsPage = component.page === 'preferences' || component.page === 'voiceSettings';
  const controllerTitle = uiPageControllerTitle(project, pageId), controllerProblem = uiPageControllerInstallProblem(component, peers);
  const showController = !component.controller && uiInspectorSearchMatches(query, [controllerTitle, '页面控制器 关联 系统 数据 来源 动作']);
  const stageDescription = '接收同页控制器分配的当前演出画面，使用本对象的位置和大小。';
  const stageProblem = useMemo(() => uiObjectStageDisplayProblem(project, pageId, component.id), [project, pageId, component.id]);
  const showStage = uiInspectorSearchMatches(query, [uiStageDisplayName, stageDescription, '主舞台 背景 立绘 完整显示 填充裁切']);
  const visibleScripts = (scriptOptions ?? []).filter(script => uiInspectorSearchMatches(query, [script.name, '自定义组件', behaviorImplementation(script)]));
  const mediaOptions = ([['audio', '进入本页播放音乐，关闭时恢复、停止或继续播放。'], ['indicator', '为指定的台词文字设置句末继续图标。'], ['sound', '设置本页按钮或列表的悬停、点击音效。']] as const)
    .flatMap(([type, description]) => {
      const field = uiPageMediaFields[type], name = uiPageMediaNames[field];
      if (type === 'indicator' && component.page !== 'say' || !uiInspectorSearchMatches(query, [name, description])) return [];
      const problem = peers.some(item => item[field]) ? `此页已有${name}组件，请编辑现有组件。` : undefined;
      return [{ type, name, description, problem }];
    });
  const creators = onCreateScript ? (['blueprint', 'script'] as const).filter(kind => uiInspectorSearchMatches(query, ['新建 自定义组件', kind === 'script' ? '脚本组件' : '蓝图组件'])) : [];
  const visible = options.filter(option => uiInspectorSearchMatches(query, [option.name, componentDescriptions[option.kind] ?? '', option.kind]));
  const addMember = (create: (draft: Project) => UiComponent) => {
    if (disabled) return;
    try {
      let createdId: string | undefined;
      if (commit('添加对象组件', draft => {
        createdId = create(draft).id;
      }, { separate: true }) === false || !createdId) return;
      setProblem(''); menu.current?.hidePopover(); onSelect?.(createdId);
    } catch (error) { setProblem(error instanceof Error ? error.message : String(error)); }
  };
  const add = (kind: UiComponent['kind'], patch?: Partial<UiComponent>, unconnected = false) => addMember(draft => unconnected && (kind === 'preference' || kind === 'preferenceChoice')
    ? addUiObjectInputReceiver(draft, pageId, component.id, kind) : addUiObjectComponent(draft, pageId, component.id, kind, patch));
  const addController = () => {
    if (disabled) return;
    try {
      let added = false;
      if (commit(`添加${controllerTitle}`, draft => updateUiPageController(draft, pageId, component.id, target => {
        if (target.controller) return;
        target.controller = { version: 1, routes: [] }; added = true;
      }), { separate: true }) === false || !added) return;
      setProblem(''); menu.current?.hidePopover(); setControllerOpen(true);
    } catch (error) { setProblem(error instanceof Error ? error.message : String(error)); }
  };
  const remove = (member: UiComponent) => {
    if (disabled) return;
    try {
      let removed = false;
      if (commit('移除对象组件', draft => { removeUiObjectComponent(draft, pageId, member.id); removed = true; }, { separate: true }) === false || !removed) return;
      setProblem(''); trigger.current?.focus({ preventScroll: true });
    } catch (error) { setProblem(error instanceof Error ? error.message : String(error)); }
  };
  const move = (member: UiComponent, direction: -1 | 1) => {
    if (disabled || member.editor?.locked) return;
    try {
      let moved = false;
      if (commit(direction < 0 ? '组件向后绘制' : '组件向前绘制', draft => { moved = moveUiObjectComponent(draft, pageId, member.id, direction); }, { separate: true }) === false || !moved) return;
      setProblem('');
    } catch (error) { setProblem(error instanceof Error ? error.message : String(error)); }
  };
  const addButton = <button ref={trigger} type="button" className="small-button ui-object-add" aria-label="为当前对象添加组件" aria-expanded={menuOpen} disabled={disabled} popoverTarget={menuId} onClick={event => {
    if (!menu.current || menuOpen) return;
    const rect = event.currentTarget.getBoundingClientRect(), width = Math.min(300, window.innerWidth - 16), height = Math.min(390, window.innerHeight - 16);
    Object.assign(menu.current.style, { width: `${width}px`, left: `${Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))}px`, top: `${Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - height - 8))}px` });
    setQuery(''); setInputKind(undefined); setSource(''); setProblem('');
  }}><Plus size={14} aria-hidden="true" />添加组件</button>;
  const pasteController = !component.controller && !controllerProblem && <UiPageControllerShareActions key={pageId + '/' + component.id} project={project} page={component.page} pageId={pageId} disabled={disabled} onApply={(logic, mapping) => {
    try {
      let applied = false;
      const result = commit('从分享文本创建页面控制器', draft => updateUiPageController(draft, pageId, component.id, target => {
        if (target.controller) throw new Error('对象上的控制器已变化，请重新打开粘贴窗口。');
        setUiControllerSlots(target, mergeUiControllerLogic(draft, target.page, undefined, logic, mapping, pageId));
        applied = true;
      }), { separate: true });
      if (result === false || !applied) return false;
      setControllerOpen(true); return true;
    } catch (error) { return error instanceof Error ? error.message : String(error); }
  }} />;
  return <UiPropertyGroup id="object-components" title="对象组件" icon={<Boxes size={15} />} summary={inventory?.summary} defaultOpen searchKeywords={['添加组件 移除组件 组件设置 同一对象 绘制顺序 向后绘制 向前绘制 图层 前后遮挡', controllerTitle, uiStageDisplayName, inventory?.searchText ?? '', ...options.map(option => option.name), ...(scriptOptions ?? []).map(script => script.name)]}>
    <div className="ui-object-components" data-ui-object-components={component.id}>
      {compact ? <div className="ui-object-logic-actions">{addButton}{pasteController}</div> : <p className="ui-object-help">显示和输入组件共用这个对象的位置和大小；需要单独摆放的内容可以放入子对象。控制器可连接同页其他对象，不要求父子关系。</p>}
      {drawingMembers.length > 1 && <p className="ui-object-help">显示组件从后向前绘制，序号越大越靠前。点击交互单独接收输入，不占用显示组件的绘制顺序。</p>}
      {members.length ? <ul className="ui-object-component-list" aria-label="对象上的组件">{members.map(member => {
        const removalProblem = removalProblems.get(member.id), display = projected.find(item => item.id === member.id) ?? member;
        const waiting = (member.kind === 'preference' || member.kind === 'preferenceChoice') && !display.parameterId && !display.preference && !uiControllerPageOutput(display);
        const entry = memberLabels.get(member.id), name = entry?.name ?? (member.name || uiInstalledComponentType(member));
        const kindName = member.stageDisplay ? `${uiStageDisplayName} · ${isUiStageDisplayActive(display) ? '已关联' : '尚未关联'}` : waiting ? `${componentNames[member.kind]} · 尚未关联` : uiControllerPageOutput(display) ? `${componentNames[display.kind]} · 页面返回值` : uiControlKindName(project, display) || uiInstalledComponentType(display);
        const paintIndex = drawingMembers.findIndex(item => item.id === member.id), input = !waiting && uiObjectComponentHasInput(display), media = isUiPageMedia(member), fixedHost = member.kind === 'button' || media, locked = !!member.editor?.locked;
        const paintGroup = drawingMembers.filter(item => (item.childLayer === 'background') === (member.childLayer === 'background'));
        const groupIndex = paintGroup.findIndex(item => item.id === member.id), behind = paintGroup[groupIndex - 1], ahead = paintGroup[groupIndex + 1];
        const behindProblem = disabled ? '当前对象不可编辑' : locked ? '请先解锁此组件' : !behind ? '已经是最后方的显示组件' : behind.editor?.locked ? '请先解锁相邻组件' : undefined;
        const aheadProblem = disabled ? '当前对象不可编辑' : locked ? '请先解锁此组件' : !ahead ? '已经是最前方的显示组件' : ahead.editor?.locked ? '请先解锁相邻组件' : undefined;
        return <li key={member.id} data-ui-object-component={member.id} data-ui-object-paint-order={fixedHost ? undefined : paintIndex + 1}>
          <div className="ui-object-component-row"><button type="button" className="ui-object-component-configure" disabled={!onSelect} aria-label={`配置${name}组件`} title={entry?.label ?? name} onClick={() => onSelect?.(member.id)}><span><strong>{name}</strong><small>{kindName !== name && `${kindName} · `}{media ? '页面行为' : fixedHost ? '接收输入' : `绘制顺序 ${paintIndex + 1}`}{input && !fixedHost ? ' · 接收输入' : ''}{locked ? ' · 已锁定' : ''}</small></span><ArrowUpRight size={14} aria-hidden="true" /></button><div className="ui-object-component-actions">
            {!fixedHost && <><button type="button" className="icon-button" disabled={!!behindProblem} aria-label={`${name}向后绘制`} title={behindProblem ?? '向后绘制：移到前一个显示组件的后方'} onClick={() => move(member, -1)}><ArrowUp size={13} aria-hidden="true" /></button><button type="button" className="icon-button" disabled={!!aheadProblem} aria-label={`${name}向前绘制`} title={aheadProblem ?? '向前绘制：移到后一个显示组件的前方'} onClick={() => move(member, 1)}><ArrowDown size={13} aria-hidden="true" /></button></>}
            <button type="button" className="icon-button danger-text" disabled={disabled || locked || !!removalProblem} aria-label={`移除${name}组件`} title={locked ? '请先解锁此组件' : removalProblem ?? `移除${name}组件`} onClick={() => remove(member)}><Trash2 size={13} aria-hidden="true" /></button>
          </div></div>
          {removalProblem && <p className="ui-object-help ui-object-removal-problem">{removalProblem}</p>}
        </li>;
      })}</ul> : !component.controller && !component.scriptBehaviors?.length && <p className="ui-object-empty">这是一个空对象。添加文字、图像或交互等组件后，它才会显示内容或接受操作。</p>}
      {component.controller && <UiPageControllerInspector project={project} component={component} peers={peers} pageId={pageId} commit={commit} disabled={disabled} onSelect={onSelect} onRemoved={() => trigger.current?.focus({ preventScroll: true })} />}
      {!compact && <>{pasteController}{addButton}</>}
      <div ref={menu} id={menuId} popover="auto" className="ui-object-component-menu" role="group" aria-label="可添加的对象组件" onKeyDown={event => {
        if (event.target instanceof HTMLSelectElement || !['ArrowUp', 'ArrowDown'].includes(event.key) || event.nativeEvent.isComposing) return;
        const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('input, select:not(:disabled), button:not(:disabled)'));
        const index = controls.indexOf(document.activeElement as HTMLElement);
        if (index < 0 || !controls.length) return;
        event.preventDefault(); controls[(index + (event.key === 'ArrowDown' ? 1 : controls.length - 1)) % controls.length]?.focus();
      }} onToggle={event => {
        const open = event.currentTarget.matches(':popover-open'); setMenuOpen(open);
        if (open) event.currentTarget.querySelector('input')?.focus({ preventScroll: true });
      }}>
        {!inputKind && <label className="ui-object-component-search"><Search size={14} aria-hidden="true" /><input type="search" aria-label="搜索对象组件" placeholder="搜索组件…" value={query} onChange={event => setQuery(event.currentTarget.value)} /></label>}
        {!inputKind && showController && <button type="button" aria-label={`添加${controllerTitle}`} disabled={disabled || !!controllerProblem} title={controllerProblem} onClick={addController}><Plus size={13} aria-hidden="true" /><span>{controllerTitle}<small>{controllerProblem ?? '集中连接此页的内容来源、操作和其他对象。'}</small></span></button>}
        {!inputKind && showStage && <button type="button" aria-label={`添加${uiStageDisplayName}组件`} disabled={disabled || !!stageProblem} title={stageProblem} onClick={() => addMember(draft => addUiObjectStageDisplay(draft, pageId, component.id))}><Plus size={13} aria-hidden="true" /><span>{uiStageDisplayName}<small>{stageProblem ?? stageDescription}</small></span></button>}
        {!inputKind && mediaOptions.map(({ type, name, description, problem }) => <button type="button" key={type} aria-label={`添加${name}组件`} disabled={disabled || !!problem} title={problem} onClick={() => addMember(draft => addUiObjectPageMedia(draft, pageId, component.id, type))}><Plus size={13} aria-hidden="true" /><span>{name}<small>{problem ?? description}</small></span></button>)}
        {!inputKind && visible.map(option => {
          const kind = option.kind;
          if (kind === 'preference' || kind === 'preferenceChoice') {
            const receiverProblem = uiObjectInputReceiverProblem(project, pageId, component.id, kind);
            return <div className="ui-input-component-options" key={kind}>
              <button type="button" aria-label={`添加未连接的${option.name}`} disabled={disabled || !!receiverProblem} title={receiverProblem} onClick={() => add(kind, undefined, true)}><Plus size={13} aria-hidden="true" /><span>{option.name}<small>{receiverProblem ?? componentDescriptions[kind]}</small></span></button>
              {(!option.problem || option.problem !== receiverProblem) && <button type="button" className="ui-direct-input-option" aria-label={`添加${option.name}组件`} disabled={disabled || !!option.problem} title={option.problem} onClick={() => { setInputKind(kind); setSource(settingsPage ? 'player' : ''); }}><span>直接指定来源…</span></button>}
            </div>;
          }
          return <button type="button" key={kind} aria-label={`添加${option.name}组件`} disabled={disabled || !!option.problem} title={option.problem} onClick={() => add(kind)}><Plus size={13} aria-hidden="true" /><span>{option.name}<small>{option.problem ?? componentDescriptions[kind] ?? '显示此页面的专用内容，并保留原有设置。'}</small></span></button>;
        })}
        {!inputKind && visibleScripts.map(script => <button type="button" key={script.id} aria-label={`添加自定义组件：${script.name}`} disabled={disabled || !onAddScript} onClick={() => {
          const issue = onAddScript?.(script.id); setProblem(issue ?? ''); if (!issue) menu.current?.hidePopover();
        }}><Boxes size={13} aria-hidden="true" /><span>{script.name}<small>{behaviorImplementation(script)}</small></span></button>)}
        {!inputKind && creators.map(kind => <button key={kind} type="button" disabled={disabled} title="创建工程资源并挂载到当前对象" onClick={() => {
          const issue = onCreateScript?.(kind); setProblem(issue ?? ''); if (!issue) menu.current?.hidePopover();
        }}><Plus size={13} aria-hidden="true" />新建并挂载{kind === 'script' ? '脚本组件' : '蓝图组件'}</button>)}
        {!inputKind && !visible.length && !visibleScripts.length && !creators.length && !showController && !showStage && !mediaOptions.length && <p className="ui-object-help">没有匹配的组件。</p>}
        {inputKind && <><button type="button" onClick={() => { setInputKind(undefined); setProblem(''); }}><ArrowLeft size={14} aria-hidden="true" />返回组件列表</button><div className="ui-object-input-source" role="group" aria-label="选择组件输入来源"><label>控制哪项数据<select autoFocus aria-label="对象组件输入来源" value={source} onChange={event => setSource(event.currentTarget.value)}><option value="">请选择输入来源…</option>{settingsPage && <option value="player">玩家设置（添加后选择具体设置）</option>}{parameters.map(parameter => <option key={parameter.id} value={`parameter:${parameter.id}`}>{parameter.name} · {parameter.type === 'number' ? '数值' : parameter.type === 'boolean' ? '开关' : '文字'}</option>)}</select></label><button type="button" className="small-button" disabled={!source || disabled} onClick={() => {
          if (source === 'player') add(inputKind);
          else { const parameter = parameters.find(item => `parameter:${item.id}` === source); if (parameter) add(inputKind, { name: parameter.name, text: '', preference: undefined, parameterId: parameter.id }); }
        }}>添加输入组件</button></div></>}
        {problem && <p className="ui-inspector-notice" role="alert">{problem}</p>}
      </div>
      {problem && !menuOpen && <p className="ui-inspector-notice" role="alert">{problem}</p>}
    </div>
  </UiPropertyGroup>;
}

export function UiObjectChildren({ project, component, peers, pageId, inventory, commit, disabled, onSelect }: ObjectProps & { peers: UiComponent[]; inventory: ReadonlyMap<string, UiObjectInventory> }) {
  const children = peers.filter(item => !item.objectId && item.parentId === component.id);
  const [problem, setProblem] = useState('');
  return <div className="ui-object-children">
    {children.length ? <ul className="ui-child-list" aria-label="子对象列表">{children.map(child => <li key={child.id}><button type="button" disabled={!onSelect} onClick={() => onSelect?.(child.id)}>{componentName(child)}</button><small title={inventory.get(child.id)?.detail}>{inventory.get(child.id)?.summary}</small></li>)}</ul> : <p className="ui-object-help">当前没有子对象。子对象可单独设置位置和大小，并随此对象移动。</p>}
    <button type="button" className="small-button ui-object-add" disabled={disabled} onClick={() => {
      try {
        let added = false;
        if (commit('添加界面子对象', draft => {
          if (draft.id !== project.id) return;
          insertUiObject(draft, pageId, undefined, { parentId: component.id, name: '子对象', x: 0, y: 0, width: 1, height: 1 }); added = true;
        }, { separate: true }) === false || !added) return;
        setProblem('');
      } catch (error) { setProblem(error instanceof Error ? error.message : String(error)); }
    }}><Plus size={14} aria-hidden="true" />添加子对象</button>
    {problem && <p className="ui-inspector-notice" role="alert">{problem}</p>}
  </div>;
}

function UiLegacyButtonSplitAction({ project, component, pageId, disabled, onSplit }: Pick<ObjectProps, 'project' | 'component' | 'pageId' | 'disabled'> & { onSplit: () => void }) {
  const active = useUiInspectorGroupActive(), reasonId = useId();
  const reason = useMemo(() => active ? uiButtonSplitProblem(project, pageId, component.id) : undefined, [active, project, pageId, component.id]);
  return <div>
    <p className="ui-object-help">拆分：把简单文字按钮改为同一对象上的图像、文字和点击交互。原按钮的标识留给点击交互，已有点击事件仍指向它。无法确认等价时不会拆分。</p>
    <button type="button" className="small-button" disabled={disabled || !!reason} aria-describedby={reason ? reasonId : undefined} onClick={onSplit}>拆分为独立组件</button>
    {reason && <p id={reasonId} className="ui-object-help" role="note">不能拆分：{reason}</p>}
  </div>;
}

export function UiObjectConversion({ project, component, pageId, commit, disabled, onSelect }: ObjectProps) {
  const [problem, setProblem] = useState('');
  const protectedStructure = !!(component.template || component.templatePart || component.templateFontSize !== undefined);
  const apply = (label: string, transform: (draft: Project, pageId: string, sourceId: string) => UiComponent) => {
    if (disabled || protectedStructure) return;
    try {
      let rootId: string | undefined;
      if (commit(label, draft => { if (draft.id === project.id) rootId = transform(draft, pageId, component.id).id; }, { separate: true }) === false || !rootId) return;
      setProblem(''); onSelect?.(rootId);
    } catch (error) { setProblem(error instanceof Error ? error.message : String(error)); }
  };
  const split = component.kind === 'button' && !protectedStructure;
  return <UiPropertyGroup id="convert-ui-object" title="旧结构与转换" searchKeywords="转换 拆分 包装 空对象 组件 旧版控件 模板 组合" summary={protectedStructure ? '保持原模板' : split ? '包装或拆分' : '仅包装'}>
    {protectedStructure ? <p className="ui-object-help">此项使用旧模板或其部件，不能直接拆开。可保留原件，或新建对象预设，核对样式、动作及引用后自行替换。</p> : <>
      <p className="ui-object-help">仅包装：把位置、大小交给新对象，原控件作为一个整体保留，内部外观、操作和蓝图不会拆开。如果原结构不允许包装，会提示原因并保留原件。</p>
      <button type="button" className="small-button" disabled={disabled} onClick={() => apply('仅包装原控件', convertUiControlToObject)}>仅包装为对象（保留原控件）</button>
      {split && <UiLegacyButtonSplitAction project={project} component={component} pageId={pageId} disabled={disabled} onSplit={() => apply('拆分旧按钮为独立组件', splitLegacyUiButton)} />}
    </>}
    {problem && <p className="ui-inspector-notice" role="alert">{problem}</p>}
  </UiPropertyGroup>;
}

export function UiObjectButtonBehaviors({ project, component, pageId, edit }: { project: Project; component: UiComponent; pageId: string; edit: EditUiComponent }) {
  const behaviors: readonly Exclude<UiButtonBehavior, 'sound'>[] = ['tooltip', 'shortcut'];
  return <>{behaviors.map(behavior => {
    const enabled = uiButtonBehaviorInstalled(component, behavior), name = uiButtonBehaviorNames[behavior], problem = uiButtonBehaviorProblem(project, component, behavior, !enabled);
    return <UiPropertyGroup key={behavior} id={`object-button-${behavior}`} title={name} summary={enabled ? '已启用' : '未启用'} searchKeywords={[`启用${name}`, ...uiInspectorButtonBehaviorSearchLabels(project, component, behavior)]}>
      <Field label={`启用${name}`}><input type="checkbox" aria-label={`启用${name}`} checked={enabled} disabled={!!problem} onChange={event => {
        const next = event.target.checked;
        edit((target, draft) => setUiButtonBehavior(draft, target, behavior, next), { separate: true });
      }} /></Field>
      {enabled && <UiButtonBehaviorFields project={project} component={component} pageId={pageId} behavior={behavior} edit={edit} />}
      {problem && <p className="ui-object-help">{problem}</p>}
    </UiPropertyGroup>;
  })}</>;
}

export function UiObjectInteractionImages({ project, component, peers, assetUrl, edit }: { project: Project; component: UiComponent; peers: UiComponent[]; assetUrl: AssetUrl; edit: EditUiComponent }) {
  const inputs = new Map(peers.filter(item => item.objectId && uiObjectComponentHasInput(item)).map(item => [item.objectId, item]));
  const owner = peers.find(item => item.id === component.objectId);
  const input = inputs.get(component.objectId);
  const ancestorButton = !input && owner && uiAncestors(peers, owner.id).find(ancestor => ancestor.kind === 'button' || inputs.get(ancestor.id)?.kind === 'button');
  const hint = input?.kind === 'button' ? '图片自动跟随同一对象的点击交互状态。更换图标不会修改点击动作。'
    : input ? `此对象由“${input.name || uiInstalledComponentType(input)}”接收输入。若要单独切换交互图标，可将图片和点击交互放到另一个对象。`
    : ancestorButton ? `父级“${componentName(ancestorButton)}”可提供交互状态。请在图片所属对象及中间各级对象的「父级与层级」中开启「跟随父级按钮状态」，不必再添加点击组件。`
    : '可在同一对象上添加点击交互，或让所属对象跟随有点击交互的父级。未连接时仍保留这些图标。';
  return <UiPropertyGroup id="image-interaction-icons" title="交互图标" summary="悬停、按下、选中、禁用" searchKeywords={uiInteractionIconSearch}>
    <p className="ui-object-help">{hint}</p>
    {(Object.keys(uiInteractionIconLabels) as (keyof typeof uiInteractionIconLabels)[]).map(state => {
      const label = uiInteractionIconLabels[state], fallback = (state === 'pressed' || state === 'selected') && component.skin?.hover ? '沿用悬停图标' : '沿用普通图片';
      return <Field key={state} label={label}><UiAssetSelect project={project} kind="image" category="all" label={label} assetUrl={assetUrl} value={component.skin?.[state]} empty={fallback} onChange={value => edit(target => {
        if (value) (target.skin ??= {})[state] = value;
        else if (target.skin) delete target.skin[state];
      })} /></Field>;
    })}
  </UiPropertyGroup>;
}
