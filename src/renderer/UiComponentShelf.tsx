import { useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowUpRight, Code2, Film, Gauge, Image, Keyboard, MessageSquare, MousePointer2, Plus, Search, SlidersHorizontal, Type, Variable, Waypoints, X } from 'lucide-react';
import type { BlueprintGraph, Project, UiButtonState, UiComponent } from '../core/model';
import { uiAssetBinding } from '../core/ui-asset-binding';
import { uiControlBindingName } from '../core/ui-control-authoring';
import { uiControlDefinition } from '../core/ui-control-properties';
import { uiInspectorButtonBehaviorSearchLabels, uiInspectorSearchLabels, uiInspectorTextSearchLabels } from '../core/ui-inspector-search';
import { uiInspectorSearchMatches } from '../core/ui-inspector-session';
import { uiClickHandlers } from '../core/ui-logic';
import { uiPageFlowEvents } from '../core/ui-page-flow';
import { addUiPart, removeUiPart, uiPartOptions, uiPartParameterCandidates, type UiPartKind } from '../core/ui-component-parts';
import { uiAttachedPartCatalog } from '../core/ui-component-catalog';
import { uiComponentContract } from '../core/ui-component-registry';
import { assertUnlocked, editTarget, intrinsicUiPart, templatePage } from '../core/ui-component-templates';
import { setUiButtonBehavior, uiButtonBehaviorInstalled, uiButtonBehaviorNames, uiButtonBehaviorProblem, type UiButtonBehavior } from '../core/ui-button-behaviors';
import { componentName } from './UiNames';
import { UiButtonBehaviorFields } from './UiButtonBehaviorFields';
import { behaviorImplementation } from './ui-behavior-authoring';
import { UiInspectorContent } from './UiInspectorContent';
import { UiInspectorInteraction } from './UiInspectorInteraction';
import { UiPropertyControlProvider } from './UiPropertyControl';
import { UiInspectorSearchScope, useUiInspectorContext, useUiInspectorGroupActive } from './UiInspectorContext';
import { UiTextStyleFields } from './UiTextStyleFields';
import { UiCommonAppearance } from './UiCommonAppearance';
import { UiPropertyGroup } from './UiPropertyGroup';
import { UiPageControllerLinkNotice, uiPageControllerLinks, uiPageControllerProperties, uiPageControllerTitle } from './UiPageControllerInspector';
import { resolveUiControllerPage } from '../core/ui-controller-routes';
import { hasUiBehaviorRoutes } from '../core/ui-behavior-routes';
import { UiPreferenceFields } from './PlayerPreferences';
import type { AssetUrl } from './StageEditor';
import type { Commit, EditUiComponent } from './editor';
import './ui-component-shelf.css';

type AttachedBehavior = Exclude<UiButtonBehavior, 'sound'>;
type AttachedKind = UiPartKind | AttachedBehavior;
const icons = { title: Type, icon: Image, button: MousePointer2, slider: SlidersHorizontal, progress: Gauge, video: Film, spine: Waypoints, parameterControl: Variable, tooltip: MessageSquare, shortcut: Keyboard };
const keywords = { ...Object.fromEntries(Object.entries(uiAttachedPartCatalog).map(([kind, entry]) => [kind, entry.keywords])) as Record<UiPartKind, string>, tooltip: '鼠标 按钮提示', shortcut: '键盘 按键 按钮快捷键' };
const behaviorKeys: readonly AttachedBehavior[] = ['tooltip', 'shortcut'];
const isBehavior = (kind: AttachedKind): kind is AttachedBehavior => Object.hasOwn(uiButtonBehaviorNames, kind);
interface Entry { kind: AttachedKind; name: string; target?: UiComponent; removable: boolean; problem?: string; restoring?: boolean }

const imageBorderLabels = ['九宫格边距', '四角', '切片', '源图像素', '图片左边距', '图片上边距', '图片右边距', '图片下边距'];
const controlRangeLabels = ['自定义控件范围', '控件数值范围', '控件范围下限', '控件范围上限', '用户调整步长', '最小值', '最大值', '应用整个控件范围', '恢复绑定源范围', '恢复未关联项的来源范围', '范围如何生效'];

function dedicatedPartSettings(owner: UiComponent, kind: UiPartKind, targetId?: string) {
  const template = owner.template?.kind;
  if (template && kind === 'title') return { group: 'template-title', field: template === 'imageButton' ? '按钮文字' : '本行标题' };
  if (template === 'imageButton' && kind === 'icon') return { group: 'template-instance', field: '按钮图标' };
  if (template === 'volumeRow' && kind === 'slider') return { group: 'template-instance', field: '控制哪项音量' };
  if (targetId !== owner.id) return;
  if (kind === 'button') return { group: 'interaction', field: '点击动作' };
  return { group: 'content', field: kind === 'icon' ? '图片素材' : kind === 'title' ? '文字' : undefined };
}

function inlinePartSearch(project: Project, target: UiComponent, kind: UiPartKind, pageId: string, query: string) {
  if (kind === 'title') return { labels: uiInspectorTextSearchLabels(project, target) };
  const labels = new Set(uiInspectorSearchLabels(project, target, kind === 'button' ? 'interaction' : 'content'));
  if (uiAttachedPartCatalog[kind].minimumProjectFormat === 12) {
    const contract = uiComponentContract(project, target);
    for (const property of contract.properties) labels.add(property.name);
    for (const event of contract.events) labels.add(event.label);
    for (const group of ['appearance', 'interaction'] as const) for (const label of uiInspectorSearchLabels(project, target, group)) labels.add(label);
    if (kind === 'parameterControl') labels.add(uiControlBindingName(project, target));
    return { labels: [...labels] };
  }
  if (kind === 'icon') {
    const hasBorders = target.style?.imageFit === 'nineSlice';
    for (const label of imageBorderLabels) {
      if (hasBorders) labels.add(label);
      else labels.delete(label);
    }
    const source = uiAssetBinding(project, target);
    if (source) labels.add(source.name);
    return { labels: [...labels], openNested: hasBorders && uiInspectorSearchMatches(query, imageBorderLabels) };
  }
  if (kind === 'slider') {
    const control = uiControlDefinition(project, target);
    const hasRange = target.action !== 'setPlayerPreference' && !!(control?.range || target.controlRange);
    labels.add(uiControlBindingName(project, target));
    for (const label of controlRangeLabels) {
      if (hasRange) labels.add(label);
      else labels.delete(label);
    }
    if (!hasRange) for (const key of ['minimum', 'maximum', 'step']) labels.delete(key);
    return { labels: [...labels], openNested: hasRange && uiInspectorSearchMatches(query, controlRangeLabels) };
  }
  if (target.action !== 'blueprint') labels.delete('调用蓝图');
  for (const label of uiInspectorSearchLabels(project, target, 'appearance')) labels.add(label);
  labels.add('按钮底图与边框');
  if (uiInspectorSearchMatches(query, ['点击执行顺序', '按钮执行顺序'])) {
    if (target.action || uiClickHandlers(project, pageId, target.id).length) labels.add('按钮执行顺序');
    else labels.delete('点击执行顺序');
  }
  if (uiInspectorSearchMatches(query, ['出口名称', '按钮流程图出口名称'])) {
    if (target.flowEvent?.name || uiPageFlowEvents(project, pageId).some(event => event.componentId === target.id)) labels.add('按钮流程图出口名称');
    else labels.delete('出口名称');
  }
  return { labels: [...labels] };
}

interface Props {
  project: Project; component: UiComponent; peers: UiComponent[]; pageId: string; commit: Commit; assetUrl: AssetUrl; disabled: boolean; actualKind: string;
  state?: UiButtonState; onStateChange?: (state: UiButtonState) => void;
  onSelect?: (id: string) => void; onParameter?: (id: string) => void; onOpenGraph?: (id: string, nodeId?: string) => void;
  onReveal: (groupId: string, inputLabel?: string) => void;
  interactionIconLink?: ReactNode;
  scriptOptions?: BlueprintGraph[]; onAddScript?: (id: string) => string | undefined;
}

export function UiComponentShelf({ project, component, peers, pageId, commit, assetUrl, disabled, actualKind, state, onStateChange, onSelect, onParameter, onOpenGraph, onReveal, interactionIconLink, scriptOptions = [], onAddScript }: Props) {
  const parts = useMemo(() => uiPartOptions(project, pageId, component.id), [project, pageId, component.id]);
  const projection = useMemo(() => peers.some(item => item.controller) || hasUiBehaviorRoutes(project, peers) ? resolveUiControllerPage(project, peers, pageId) : undefined, [project, peers, pageId]);
  const button = component.kind === 'button' ? component : parts.find(part => part.kind === 'button')?.component;
  const context = useUiInspectorContext();
  const active = useUiInspectorGroupActive();
  const menuId = useId();
  const menu = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false), [query, setQuery] = useState('');
  const [choosingParameter, setChoosingParameter] = useState(false), [parameterId, setParameterId] = useState('');
  const [editing, setEditing] = useState<AttachedKind>(), [problem, setProblem] = useState('');
  const entries = useMemo(() => {
    const result: Entry[] = parts.map(part => ({ ...part, target: part.component }));
    if (button) for (const kind of behaviorKeys) {
      const installed = uiButtonBehaviorInstalled(button, kind);
      result.push({ kind, name: uiButtonBehaviorNames[kind], target: installed ? button : undefined, removable: installed,
        problem: menuOpen && !installed ? uiButtonBehaviorProblem(project, button, kind, true) : undefined });
    }
    return result;
  }, [project, parts, button, menuOpen]);
  const available = entries.filter(entry => !entry.target);
  const visible = available.filter(entry => uiInspectorSearchMatches(query, [entry.name, keywords[entry.kind]]));
  const visibleScripts = scriptOptions.filter(script => uiInspectorSearchMatches(query, [script.name, '自定义组件', behaviorImplementation(script)]));
  const inspectorSearch = context?.query.trim() ?? '';
  const allMatched = !!inspectorSearch && uiInspectorSearchMatches(inspectorSearch, ['添加组件 已装组件 卸载 移除']);
  const canExpand = (entry: Entry) => !!entry.target && (isBehavior(entry.kind) || !dedicatedPartSettings(component, entry.kind, entry.target.id));
  const search = new Map<AttachedKind, ReturnType<typeof inlinePartSearch>>();
  const installed = entries.filter(entry => {
    if (!entry.target) return false;
    if (!inspectorSearch || allMatched) return true;
    if (isBehavior(entry.kind)) search.set(entry.kind, { labels: uiInspectorButtonBehaviorSearchLabels(project, entry.target, entry.kind) });
    else if (canExpand(entry)) search.set(entry.kind, inlinePartSearch(project, entry.target, entry.kind, pageId, inspectorSearch));
    return uiInspectorSearchMatches(inspectorSearch, [entry.name, keywords[entry.kind], ...(search.get(entry.kind)?.labels ?? [])]);
  });
  const expanded = installed.find(entry => entry.kind === editing && canExpand(entry)) ?? (inspectorSearch && !allMatched ? installed.find(canExpand) : undefined);

  const resolveCurrent = (draft: Project, target: UiComponent, expectedPart?: UiPartKind) => {
    const page = templatePage(draft, pageId), found = page?.components.find(item => item.id === target.id);
    if (!page || !found || (found.id !== component.id && found.parentId !== component.id) || found.kind !== target.kind) throw new Error('组件已移动或被移除，请重新选择。');
    if (expectedPart) {
      const owner = page.components.find(item => item.id === component.id);
      if (!owner || dedicatedPartSettings(owner, expectedPart, found.id) || intrinsicUiPart(owner, expectedPart) || found.templatePart !== expectedPart || page.components.some(item => item.id !== found.id && item.parentId === owner.id && item.templatePart === expectedPart)) {
        throw new Error('组件已替换或不再是唯一部件，请重新选择。');
      }
    }
    return { page, found };
  };
  const editCurrent = (draft: Project, target: UiComponent, expectedPart?: UiPartKind) => {
    const { page, found } = resolveCurrent(draft, target, expectedPart);
    return editTarget(draft, page, found);
  };
  const run = (label: string, change: (draft: Project) => void, separate = true) => {
    let changed = false;
    try { commit(label, draft => { change(draft); changed = true; }, { separate }); setProblem(''); }
    catch (error) { setProblem(error instanceof Error ? error.message : String(error)); }
    return changed;
  };
  const configure = (kind: AttachedKind, targetId?: string, open = false) => {
    setProblem('');
    const dedicated = !isBehavior(kind) && dedicatedPartSettings(component, kind, targetId);
    if (dedicated) {
      setEditing(undefined); onReveal(dedicated.group, dedicated.field); return;
    }
    setEditing(previous => !open && previous === kind ? undefined : kind);
  };
  const toggleComponent = (entry: Entry, install: boolean, sourceParameter?: string) => {
    const label = `${install ? '添加' : '移除'}${entry.name}组件`;
    let targetId = entry.target?.id;
    const succeeded = run(label, draft => {
      if (isBehavior(entry.kind)) {
        if (!button) throw new Error('请先添加交互组件。');
        const current = editCurrent(draft, button);
        setUiButtonBehavior(draft, current, entry.kind, install);
        targetId = current.id;
      } else if (install) targetId = addUiPart(draft, pageId, component.id, entry.kind, sourceParameter).id;
      else removeUiPart(draft, pageId, component.id, entry.kind);
    });
    menu.current?.hidePopover();
    if (succeeded) {
      if (install) configure(entry.kind, targetId, true);
      else { setEditing(undefined); trigger.current?.focus({ preventScroll: true }); }
    }
  };
  const fields = (entry: Entry) => {
    const target = entry.target!;
    const links = uiPageControllerLinks(project, peers, target.id, projection);
    const controlledInput = links.some(({ route }) => route.kind === 'input' || route.kind === 'preference') ? projection?.components.find(item => item.id === target.id) : undefined;
    const part = !isBehavior(entry.kind) ? entry.kind : undefined;
    const targetCommit: Commit = part ? (label, change, options) => commit(label, draft => {
      const { page, found } = resolveCurrent(draft, target, part);
      assertUnlocked(page, found);
      change(draft);
    }, options) : commit;
    const edit: EditUiComponent = (change, options) => {
      if (disabled || !active) return;
      run(`修改${entry.name}组件`, draft => {
        const current = editCurrent(draft, target, part);
        change(current, draft);
        // Clearing the final legacy field is a value edit, not removal of its component.
        if (isBehavior(entry.kind) && !uiButtonBehaviorInstalled(current, entry.kind)) setUiButtonBehavior(draft, current, entry.kind, true);
      }, !!options?.separate);
    };
    const content = isBehavior(entry.kind) ? <UiButtonBehaviorFields project={project} component={target} behavior={entry.kind} edit={edit} pageId={pageId} />
      : entry.kind === 'button' ? <>
        {interactionIconLink}
        <UiPropertyGroup id="attached-button-surface" title="按钮底图与边框" searchKeywords={inspectorSearch ? uiInspectorSearchLabels(project, target, 'appearance') : []}>
          <UiCommonAppearance project={project} component={target} edit={edit} assetUrl={assetUrl} state={state} onStateChange={onStateChange} includeVisibility={false} />
        </UiPropertyGroup>
        <UiInspectorInteraction project={project} component={target} pageId={pageId} edit={edit} commit={targetCommit} assetUrl={assetUrl} onOpenGraph={onOpenGraph} onParameter={onParameter} includeVisibility={false} controllerLinks={links} />
      </>
      : <>
        <UiInspectorContent project={project} component={target} peers={peers} pageId={pageId} edit={edit} commit={targetCommit} assetUrl={assetUrl} onOpenGraph={onOpenGraph} onParameter={onParameter} includeBindings={false} controllerLinks={links} controlledInput={controlledInput} />
        {entry.kind === 'title' && <UiTextStyleFields project={project} component={target} edit={edit} assetUrl={assetUrl} state={state} onStateChange={onStateChange} />}
        {entry.kind === 'parameterControl' && <UiPreferenceFields project={project} component={controlledInput ?? target} edit={edit} assetUrl={assetUrl} section="appearance" onParameter={onParameter} />}
        {['progress', 'video', 'spine'].includes(entry.kind) && <UiCommonAppearance project={project} component={target} edit={edit} assetUrl={assetUrl} state={state} onStateChange={onStateChange} includeVisibility={false} />}
        {['video', 'spine', 'parameterControl'].includes(entry.kind) && <UiInspectorInteraction project={project} component={target} pageId={pageId} edit={edit} commit={targetCommit} assetUrl={assetUrl} onOpenGraph={onOpenGraph} onParameter={onParameter} includeVisibility={false} controllerLinks={links} controlledInput={controlledInput} />}
      </>;
    const matchesNested = !!inspectorSearch && !allMatched && (search.get(entry.kind)?.openNested || uiInspectorSearchMatches(inspectorSearch, [entry.name]));
    return <div className="ui-installed-fields" data-ui-installed-settings={entry.kind} key={target.id + ':' + entry.kind}>
      <h4 className="ui-inspector-region-title" data-ui-installed-settings-title>{entry.name}</h4>
      {target.id !== component.id && <UiPageControllerLinkNotice links={links} title={uiPageControllerTitle(project, pageId)} onSelect={onSelect} />}
      <UiInspectorSearchScope matched={matchesNested} active={active} searchChildren="title">
        {target.id === component.id ? content : <UiPropertyControlProvider project={project} component={target} pageId={pageId} commit={targetCommit} disabled={disabled || !active} onOpenGraph={onOpenGraph} onParameter={onParameter} externallyDriven={uiPageControllerProperties(target, links)}>{content}</UiPropertyControlProvider>}
      </UiInspectorSearchScope>
      {target.id !== component.id && onSelect && <button type="button" className="text-button" onClick={() => onSelect(target.id)}><ArrowUpRight size={12} aria-hidden="true" />编辑{componentName(target)}的全部属性</button>}
    </div>;
  };
  const showShelf = !inspectorSearch || allMatched || installed.length > 0;
  return <div className="ui-component-shelf" data-ui-inspector-group="attached-components" data-search-match={inspectorSearch ? String(showShelf) : undefined} hidden={!showShelf}>
    <div className="ui-shelf-heading"><h3 className="ui-inspector-region-title"><span>控件功能</span><strong data-ui-inspector-function-title>{actualKind}</strong></h3>
      <button ref={trigger} type="button" className="small-button ui-shelf-add" aria-label="为当前控件添加组件" aria-expanded={menuOpen} popoverTarget={menuId} onClick={event => {
        if (!menu.current || menuOpen) return;
        const rect = event.currentTarget.getBoundingClientRect(), width = Math.min(270, window.innerWidth - 16);
        Object.assign(menu.current.style, { width: `${width}px`, left: `${Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))}px`, top: `${Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - Math.min(335, window.innerHeight - 16) - 8))}px` });
        setQuery(''); setChoosingParameter(false); setParameterId('');
      }}><Plus size={13} aria-hidden="true" />添加组件</button>
    </div>
    <div ref={menu} id={menuId} popover="auto" className="ui-shelf-menu" role="group" aria-label="可添加的组件" onKeyDown={event => {
      if (event.target instanceof HTMLSelectElement) return;
      if (!['ArrowUp', 'ArrowDown'].includes(event.key) || event.nativeEvent.isComposing) return;
      const inputs = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('input, select:not(:disabled), button:not(:disabled)'));
      const index = inputs.indexOf(document.activeElement as HTMLElement);
      if (index < 0 || !inputs.length) return;
      event.preventDefault(); inputs[(index + (event.key === 'ArrowDown' ? 1 : inputs.length - 1)) % inputs.length]?.focus();
    }} onToggle={event => {
      const open = event.currentTarget.matches(':popover-open'); setMenuOpen(open);
      if (open) event.currentTarget.querySelector('input')?.focus({ preventScroll: true });
    }}>
      <label className="ui-shelf-search"><Search size={14} aria-hidden="true" /><input aria-label="搜索可添加组件" placeholder="搜索组件…" value={query} onChange={event => setQuery(event.currentTarget.value)} /></label>
      {visible.map(entry => { const Icon = icons[entry.kind]; return <button type="button" key={entry.kind} aria-label={`添加${entry.name}组件`} disabled={!!entry.problem} title={entry.problem ?? (entry.restoring ? '恢复继承部件及其原有配置' : !isBehavior(entry.kind) ? uiAttachedPartCatalog[entry.kind].description : undefined)} onClick={() => entry.kind === 'parameterControl' && !entry.restoring ? setChoosingParameter(true) : toggleComponent(entry, true)}>
        <Icon size={14} aria-hidden="true" /><span>{entry.name}{entry.problem ? <small>{entry.problem}</small> : entry.restoring && <small>恢复原有配置</small>}</span>
      </button>; })}
      {visibleScripts.map(script => <button type="button" key={script.id} aria-label={`添加自定义组件：${script.name}`} disabled={disabled || !onAddScript} onClick={() => {
        const issue = onAddScript?.(script.id); setProblem(issue ?? ''); if (!issue) menu.current?.hidePopover();
      }}><Code2 size={14} aria-hidden="true" /><span>{script.name}<small>{behaviorImplementation(script)}</small></span></button>)}
      {choosingParameter && <div className="ui-shelf-parameter-picker" role="group" aria-label="选择变量输入来源">
        <label>控制哪个变量<select aria-label="变量输入来源" value={parameterId} onChange={event => setParameterId(event.currentTarget.value)}>
          <option value="">请选择变量…</option>{uiPartParameterCandidates(project).map(variable => <option key={variable.id} value={variable.id}>{variable.name} · {variable.type === 'number' ? '滑条' : variable.type === 'boolean' ? '开关' : variable.setting?.options?.length ? '选项组' : '文字输入'}</option>)}
        </select></label>
        <button type="button" disabled={!parameterId} onClick={() => { const entry = available.find(item => item.kind === 'parameterControl'); if (entry) toggleComponent(entry, true, parameterId); }}>确认添加变量输入</button>
      </div>}
      {!visible.length && !visibleScripts.length && <p>{available.length || scriptOptions.length ? '没有匹配的组件' : '可用组件已全部添加'}</p>}
    </div>
    {installed.length > 0 && <div className="ui-shelf-installed" aria-label="已安装组件">{installed.map(entry => {
      const Icon = icons[entry.kind];
      return <span className="ui-installed-chip" data-ui-installed-component={entry.kind} key={entry.kind}>
        <button type="button" className="ui-chip-configure" aria-label={`配置${entry.name}组件`} title={!entry.removable ? `${entry.name}是此控件的主体，点击编辑` : `配置${entry.name}`} aria-pressed={expanded?.kind === entry.kind} onClick={() => configure(entry.kind, entry.target?.id)}><Icon size={12} aria-hidden="true" />{entry.name}</button>
        {entry.removable && <button type="button" className="ui-chip-remove" aria-label={`移除${entry.name}组件`} title={entry.problem ?? `移除${entry.name}组件`} disabled={!!entry.problem} onClick={() => toggleComponent(entry, false)}><X size={12} aria-hidden="true" /></button>}
      </span>;
    })}</div>}
    {expanded && fields(expanded)}
    {problem && <p className="ui-inspector-notice" role="alert">{problem}</p>}
  </div>;
}
