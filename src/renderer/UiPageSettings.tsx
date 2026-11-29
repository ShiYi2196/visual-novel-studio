import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeftRight, ArrowUpRight, Boxes, Ellipsis, GitBranch, Plus, Settings2, Trash2 } from 'lucide-react';
import type { Project, UiButtonState, UiComponent } from '../core/model';
import { uiPage } from '../core/ui-pages';
import { builtinUiPages } from '../core/ui-page-catalog';
import { defaultConfirmationPageId } from '../core/ui-confirmation';
import { ownsUiEventGraph, uiPageGraphs, uiPageLifecycleHandlers, uiPageShowGraphIds } from '../core/ui-logic';
import { uiPageInterface, uiPageInterfaceKnown, uiPageLifecyclePhases, type UiPageLifecyclePhase } from '../core/ui-page-interface';
import { resolveUiPageOpening, uiPageOpeningSummary } from '../core/ui-page-opening';
import { uiPageCapabilities } from '../core/ui-page-capabilities';
import { addUiPageFeature, uiPageFeatureAddProblem, uiPageFeatureComponentLabel, uiPageFeatureComponents, uiPageFeatureNames, type UiPageFeature } from '../core/ui-page-settings-authoring';
import type { OpenBlueprintGraph } from './blueprint-navigation';
import type { Commit } from './editor';
import type { AssetUrl } from './StageEditor';
import type { UiInspectorPreviewScene } from './UiInspectorPreview';
import { useUiEventSidebar } from './UiEventSidebar';
import { UiLegacyPageSettings } from './UiLegacyPageSettings';
import { UiPageCancellationSettings } from './UiPageCancellationSettings';
import { UiPageCapabilityDetails } from './UiPageCapabilityDetails';
import { UiPageControllerEntry } from './UiPageControllerEntry';
import { UiPageOpeningFields } from './UiPageOpeningFields';
import { UiPageStagePlay } from './UiPageStagePlay';
import { UiPropertyGroup } from './UiPropertyGroup';
import { UiToolbarPopover } from './UiToolbarPopover';
import { WorkbenchDialog } from './WorkbenchDialog';
import './ui-page-settings.css';
import './compact-parameters.css';

export interface UiInspectorPageContext {
  pageId: string;
  settings: ReactNode;
  onOpenGraph?: (graphId: string, nodeId?: string) => void;
  onOpenDefinition?: (graphId: string) => void;
  previewState?: UiButtonState;
  previewComponent?: UiComponent;
  previewScene?: UiInspectorPreviewScene;
  onPreviewStateChange?: (state: UiButtonState) => void;
}

interface Props {
  project: Project; pageId: string; components: UiComponent[]; commit: Commit; assetUrl: AssetUrl;
  usageCount: number; onOpenUsage: () => void; onDelete?: () => void; onOpenGlobal?: () => void;
  onOpenController?: (id: string) => void; controllerDisabled?: boolean;
  stageCanvas?: { editing: boolean; toggle: () => void; locateObject?: (id: string) => void };
  onOpenDefinition?: OpenBlueprintGraph;
  onOpenGraph: (graphId: string, nodeId?: string) => void;
  onOpenPageData: (section: 'interface' | 'state') => void;
  onPageEvent: (phase: UiPageLifecyclePhase | 'show') => void;
}

function UiPageCapabilitiesDialog({ project, pageId, pageName, onClose }: { project: Project; pageId: string; pageName: string; onClose: () => void }) {
  const value = useMemo(() => uiPageCapabilities(project, pageId), [project, pageId]);
  return createPortal(<WorkbenchDialog label="页面数据与操作" onCancel={onClose}>
    <section className="dialog ui-page-capabilities-dialog" onKeyDown={event => event.stopPropagation()}>
      <header><h2>页面数据与操作</h2><span title={pageName}>{pageName}</span></header>
      <div className="ui-page-capabilities-content"><UiPageCapabilityDetails value={value} pageId={pageId} /></div>
      <footer><button type="button" className="small-button" data-dialog-initial onClick={onClose}>完成</button></footer>
    </section>
  </WorkbenchDialog>, document.body);
}

function UiPageFeatureIndex({ project, pageId, components, commit, disabled, onOpen }: {
  project: Project; pageId: string; components: UiComponent[]; commit: Commit; disabled?: boolean; onOpen?: (id: string) => void;
}) {
  const [notice, setNotice] = useState('');
  const kinds: UiPageFeature[] = pageId === 'ui:say' ? ['pageAudio', 'pageSound', 'dialogueIndicator', 'stageDisplay'] : ['pageAudio', 'pageSound'];
  const add = (feature: UiPageFeature) => {
    setNotice('');
    try {
      let id = '';
      if (commit(`添加${uiPageFeatureNames[feature]}`, draft => { id = addUiPageFeature(draft, pageId, feature).id; }, { separate: true }) !== false && id) onOpen?.(id);
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };
  return <UiPropertyGroup id="page-feature-index" title="本页功能组件" icon={<Boxes size={15} />} defaultOpen>
    <div className="ui-page-feature-index">
      <UiPageControllerEntry project={project} pageId={pageId} commit={commit} onOpen={onOpen} disabled={disabled} />
      {kinds.map(feature => {
        const matches = uiPageFeatureComponents(components, feature), name = uiPageFeatureNames[feature];
        const problem = !matches.length ? uiPageFeatureAddProblem(project, pageId, feature) : undefined;
        const hint = feature === 'stageDisplay' ? '创建演出显示组件；由本页控制器指定演出目标' : `创建对象并添加${name}组件`;
        return <div className="ui-page-feature-entry" data-page-feature={feature} key={feature}>{matches.length ? matches.map((component, index) => {
          const label = uiPageFeatureComponentLabel(components, component, feature, matches.length > 1);
          return <button type="button" className="ui-page-index-row" aria-label={'定位' + label} title={label} key={component.id + '/' + index} disabled={!onOpen} onClick={() => onOpen?.(component.id)}><span>{label}</span><ArrowUpRight size={13} aria-hidden="true" /></button>;
        }) : <button type="button" className="ui-page-index-row" aria-label={'添加' + name} title={problem ?? hint} disabled={disabled || !!problem} onClick={() => add(feature)}><span>{name}</span><Plus size={13} aria-hidden="true" /></button>}</div>;
      })}
      {notice && <p className="ui-page-help" role="alert">{notice}</p>}
    </div>
  </UiPropertyGroup>;
}

export function UiPageSettings({ project, pageId, components, commit, assetUrl, onOpenGlobal, onOpenGraph, onPageEvent, usageCount, onOpenUsage, onDelete, onOpenPageData, stageCanvas, onOpenController, onOpenDefinition, controllerDisabled }: Props) {
  const [capabilitiesOpen, setCapabilitiesOpen] = useState(false);
  const [pendingObject, setPendingObject] = useState<string>();
  const openObject = onOpenController && ((id: string) => {
    if (components.some(component => component.id === id)) onOpenController(id);
    else setPendingObject(id);
  });
  useEffect(() => {
    if (!pendingObject || !components.some(component => component.id === pendingObject)) return;
    setPendingObject(undefined);
    onOpenController?.(pendingObject);
  }, [pendingObject, components, onOpenController]);
  const eventSidebar = useUiEventSidebar();
  const page = uiPage(project, pageId);
  if (!page) return <div className="ui-inspector-empty"><strong>尚未创建页面</strong><p>从顶部页面选项新建一个页面。</p></div>;

  const custom = project.ui.customPages.find(item => item.id === pageId);
  const instance = page.template ? project.ui.instances?.find(item => item.id === project.ui.activeInstanceId) : undefined;
  const opening = resolveUiPageOpening(project, pageId);
  const overlay = page.kind === 'custom' ? opening.presentation === 'overlay' : !!builtinUiPages[page.kind].overStage;
  const cancelSettings = pageId === defaultConfirmationPageId || !!custom && overlay;
  const definition = uiPageInterface(project, pageId), graphs = uiPageGraphs(project, pageId);
  const inputCount = definition?.inputs.length ?? 0, outputCount = definition?.outputs.length ?? 0;
  const stateCount = project.ui.pageVariables?.[pageId]?.length ?? 0;
  const usedByMinigame = !!custom && project.minigames.some(item => item.uiPageId === custom.id);
  const typeLabel = page.template ? pageId === defaultConfirmationPageId ? '系统确认框' : '内置页面' : overlay ? '叠加页面' : '自定义页面';
  const scopeLabel = page.template ? instance?.name ?? '基础界面' : '各方案共用';
  const rename = (name: string) => commit('自定义页面名称', draft => {
    const target = draft.ui.customPages.find(item => item.id === pageId);
    if (target) target.name = name;
  }, { separate: true });
  const eventButton = (phase: UiPageLifecyclePhase | 'show', label: string) => {
    const count = phase === 'show' ? uiPageShowGraphIds(project, pageId).length : uiPageLifecycleHandlers(project, pageId, phase).length;
    return <button key={phase} type="button" className="ui-page-index-row" aria-label={'编辑' + label + '事件'} title={phase === 'show' ? '显示页面时执行。已有本页入口会直接打开。' : uiPageLifecyclePhases[phase].hint} disabled={controllerDisabled} onClick={() => onPageEvent(phase)}><span>{label}</span><small>{count ? count + ' 个入口' : '添加事件'}</small><ArrowUpRight size={13} aria-hidden="true" /></button>;
  };
  return <section className="ui-page-settings compact-parameters" aria-label="当前页面设置" data-page-id={pageId}>
    <header className="ui-page-settings-heading">
      <div className="ui-inspector-title-row">
        {custom ? <input key={custom.name} className="ui-inspector-name-input" aria-label="自定义页面名称" maxLength={120} defaultValue={custom.name} disabled={controllerDisabled} onBlur={event => {
          const name = event.currentTarget.value.trim();
          if (!name || name === custom.name || rename(name) === false) event.currentTarget.value = custom.name;
        }} onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); event.currentTarget.value = custom.name; event.currentTarget.blur(); }
          if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
        }} /> : <strong className="ui-page-name" title={page.name}>{page.name}</strong>}
        <UiToolbarPopover label="页面更多设置" icon={<Ellipsis size={15} />}>
          <div className="ui-page-header-menu"><button type="button" className="small-button" data-close-ui-popover onClick={() => setCapabilitiesOpen(true)}><ArrowLeftRight size={14} aria-hidden="true" />查看页面数据与操作…</button>
            {custom && onDelete && <button type="button" className="small-button danger-text" data-close-ui-popover disabled={controllerDisabled || usedByMinigame} title={usedByMinigame ? '先移除此页的小游戏引用' : undefined} onClick={onDelete}><Trash2 size={14} aria-hidden="true" />删除自定义页面</button>}
          </div>
        </UiToolbarPopover>
      </div>
      <div className="ui-inspector-meta-row"><span className="ui-meta-chip" title={typeLabel}>{typeLabel}</span><span className="ui-meta-chip" title={scopeLabel}>{scopeLabel}</span></div>
      <button type="button" className="ui-page-index-row ui-page-usage-link" aria-label="页面使用位置" title="查看本页的系统入口、按钮、剧情调用及其他引用" onClick={onOpenUsage}><span>使用位置</span><small>被 {usageCount} 处调用</small><ArrowUpRight size={13} aria-hidden="true" /></button>
    </header>
    {capabilitiesOpen && <UiPageCapabilitiesDialog project={project} pageId={pageId} pageName={page.name} onClose={() => setCapabilitiesOpen(false)} />}
    {!eventSidebar && <div className="ui-page-data-summary" aria-label="页面接口与状态摘要">
      <button type="button" className="ui-page-index-row" aria-label="在事件图编辑输入与结果" title="前往事件图目录编辑页面输入和结果" onClick={() => onOpenPageData('interface')}><span>输入与结果</span><small>{uiPageInterfaceKnown(definition) ? `${inputCount} 输入 · ${outputCount} 结果` : '版本不受支持'}</small><ArrowUpRight size={13} aria-hidden="true" /></button>
      <button type="button" className="ui-page-index-row" aria-label="在事件图编辑页面状态" title="前往事件图目录编辑页面状态" onClick={() => onOpenPageData('state')}><span>页面状态</span><small>{stateCount} 项页面状态</small><ArrowUpRight size={13} aria-hidden="true" /></button>
    </div>}
    <UiPageFeatureIndex project={project} pageId={pageId} components={components} commit={commit} disabled={controllerDisabled} onOpen={openObject} />
    {(custom || cancelSettings || page.menuScreen) && <UiPropertyGroup id="page-behavior" title="页面行为" icon={<Settings2 size={15} />} summary={custom ? uiPageOpeningSummary(opening) : page.menuScreen ? '系统菜单' : '叠加弹窗'}>
      <fieldset className="ui-page-fieldset" disabled={controllerDisabled}>
        {custom && <UiPageOpeningFields defaults project={project} pageId={pageId} showCloseOnEscape={!cancelSettings} value={custom.opening} onChange={next => commit('页面默认打开方式', draft => {
          const target = draft.ui.customPages.find(item => item.id === pageId);
          if (target) { target.opening = next; if (next?.input) target.modal = next.input === 'block'; }
        })} />}
        {cancelSettings && <UiPageCancellationSettings project={project} pageId={pageId} commit={commit} />}
        {page.menuScreen && <p className="ui-page-help">系统菜单会等待关闭，并阻止下层交互。</p>}
      </fieldset>
    </UiPropertyGroup>}
    <UiPropertyGroup id="page-events" title="页面事件" icon={<GitBranch size={15} />} summary={graphs.length ? graphs.length + ' 个关联蓝图' : '连接页面行为'}>
      <div className="ui-page-event-links">{eventButton('show', '显示时')}{eventButton('closeRequested', '请求关闭时')}{eventButton('closed', '关闭完成时')}</div>
      <details className="ui-page-secondary"><summary>创建与焦点事件</summary>{eventButton('created', '创建时')}{eventButton('focusGained', '获得焦点时')}{eventButton('focusLost', '失去焦点时')}</details>
      {!!graphs.length && <div className="ui-page-linked-graphs">{graphs.map(graph => <button type="button" className="ui-page-index-row" key={graph.id} onClick={() => onOpenGraph(graph.id)} title={graph.name}><span>{graph.name}</span><small>{ownsUiEventGraph(project, graph, pageId) ? '本页' : '继承 / 共用'}</small><ArrowUpRight size={13} aria-hidden="true" /></button>)}</div>}
      <p className="ui-page-help">新增事件只写入本页{instance ? '的当前方案' : ''}，不会修改继承或共用蓝图。</p>
    </UiPropertyGroup>
    {custom && <UiPageStagePlay project={project} page={custom} commit={commit} assetUrl={assetUrl} openBlueprint={onOpenDefinition} disabled={controllerDisabled} />}
    {onOpenGlobal && <button type="button" className="ui-page-index-row ui-page-global-link" onClick={onOpenGlobal}><span>全局主题与玩家设置</span><ArrowUpRight size={13} aria-hidden="true" /></button>}
    <UiLegacyPageSettings project={project} pageId={pageId} components={components} commit={commit} overlay={overlay} stageCanvas={stageCanvas} disabled={controllerDisabled} onOpenGraph={onOpenGraph} onOpenObject={openObject} />
  </section>;
}
