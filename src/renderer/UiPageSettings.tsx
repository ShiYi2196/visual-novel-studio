import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeftRight, ArrowUpRight, Boxes, Database, Ellipsis, GitBranch, Plus, Settings2, Trash2 } from 'lucide-react';
import type { Project, UiButtonState, UiComponent } from '../core/model';
import { renameUiPage, uiPage } from '../core/ui-pages';
import { builtinUiPages, isOptionalUiPanel } from '../core/ui-page-catalog';
import { uiActionInfo } from '../core/ui-action-authoring';
import { defaultConfirmationPageId } from '../core/ui-confirmation';
import { uiPageInterface, uiPageInterfaceKnown, type UiPageLifecyclePhase } from '../core/ui-page-interface';
import { resolveUiPageOpening, uiPageOpeningSummary } from '../core/ui-page-opening';
import { uiPageCapabilities } from '../core/ui-page-capabilities';
import { addUiPageFeature, uiPageFeatureAddProblem, uiPageFeatureComponentLabel, uiPageFeatureComponents, uiPageFeatureNames, type UiPageFeature } from '../core/ui-page-settings-authoring';
import type { OpenBlueprintGraph } from './blueprint-navigation';
import type { Commit } from './editor';
import type { AssetUrl } from './StageEditor';
import type { UiInspectorPreviewScene } from './UiInspectorPreview';
import { useUiEventSidebar } from './UiEventSidebar';
import { UiPageCancellationSettings } from './UiPageCancellationSettings';
import { UiPageCapabilityDetails } from './UiPageCapabilityDetails';
import { UiPageOpeningFields } from './UiPageOpeningFields';
import { UiPageDataPanel } from './UiPageDataPanel';
import { UiPageStagePlay } from './lazy-preset-editors';
import { UiPageEventList } from './UiPageEventList';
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
  onOpenPageData: (section: 'interface' | 'state', memberId?: string) => void;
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
  const kinds: UiPageFeature[] = ['dialogueIndicator', 'stageDisplay'];
  const add = (feature: UiPageFeature) => {
    setNotice('');
    try {
      let id = '';
      if (commit(`添加${uiPageFeatureNames[feature]}`, draft => { id = addUiPageFeature(draft, pageId, feature).id; }, { separate: true }) !== false && id) onOpen?.(id);
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };
  return <UiPropertyGroup id="page-feature-index" title="本页功能组件" icon={<Boxes size={15} />} defaultOpen>
    <div className="ui-page-feature-index">
      {kinds.map(feature => {
        const matches = uiPageFeatureComponents(components, feature), name = uiPageFeatureNames[feature];
        const problem = !matches.length ? uiPageFeatureAddProblem(project, pageId, feature) : undefined;
        const hint = `创建对象并添加${name}组件`;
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
  const [stageSetupPage, setStageSetupPage] = useState<string>();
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
  const definition = uiPageInterface(project, pageId);
  const inputCount = definition?.inputs.length ?? 0, outputCount = definition?.outputs.length ?? 0;
  const stateCount = project.ui.pageVariables?.[pageId]?.length ?? 0;
  const usedByMinigame = !!custom && project.minigames.some(item => item.uiPageId === custom.id);
  const stageSetup = stageSetupPage === pageId;
  const typeLabel = page.template ? '内置页面' : overlay ? '叠加页面' : '自定义页面';
  const scopeLabel = page.template ? instance?.name ?? '基础界面' : '各方案共用';
  const rename = (name: string) => commit('重命名界面蓝图', draft => renameUiPage(draft, pageId, name), { separate: true });
  return <section className="ui-page-settings compact-parameters" aria-label="当前页面设置" data-page-id={pageId}>
    <header className="ui-page-settings-heading">
      <div className="ui-inspector-title-row">
        <input key={page.id + ':' + page.name} className="ui-inspector-name-input" aria-label={custom ? '自定义页面名称' : '页面名称'} maxLength={120} defaultValue={page.name} disabled={controllerDisabled} onBlur={event => {
          const name = event.currentTarget.value.trim();
          if (!name || name === page.name || rename(name) === false) event.currentTarget.value = page.name;
        }} onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); event.currentTarget.value = page.name; event.currentTarget.blur(); }
          if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
        }} />
        <UiToolbarPopover label="页面更多设置" icon={<Ellipsis size={15} />}>
          <div className="ui-page-header-menu"><button type="button" className="small-button" data-close-ui-popover onClick={() => setCapabilitiesOpen(true)}><ArrowLeftRight size={14} aria-hidden="true" />查看页面数据与操作…</button>
            {custom && !usedByMinigame && <button type="button" className="small-button" data-close-ui-popover aria-pressed={stageSetup} onClick={() => setStageSetupPage(stageSetup ? undefined : pageId)}><GitBranch size={14} aria-hidden="true" />舞台玩法开发</button>}
            {onDelete && <button type="button" className="small-button danger-text" data-close-ui-popover disabled={controllerDisabled || usedByMinigame} title={usedByMinigame ? '请先在「舞台交互玩法」中移除本页关联的玩法定义。' : undefined} onClick={onDelete}><Trash2 size={14} aria-hidden="true" />{custom ? '删除自定义页面' : '删除页面'}</button>}
          </div>
        </UiToolbarPopover>
      </div>
      <div className="ui-inspector-meta-row"><span className="ui-meta-chip" title={typeLabel}>{typeLabel}</span><span className="ui-meta-chip" title={scopeLabel}>{scopeLabel}</span></div>
      <button type="button" className="ui-page-index-row ui-page-usage-link" aria-label="页面入口" title="查看哪些台词、按钮或启动流程会打开这个页面。只修改外观时，保存即可。" onClick={onOpenUsage}><span>页面入口</span><small>{usageCount ? usageCount + ' 处打开' : custom ? '设置何时打开' : '查看入口'}</small><ArrowUpRight size={13} aria-hidden="true" /></button>
      {!usageCount && !page.disabled && isOptionalUiPanel(page.kind) && <p className="ui-page-help">
        {page.kind === 'pause'
          ? '在「全局主题与玩家设置」的「菜单快捷键打开」中选择「暂停菜单」，即可用 Esc 或鼠标右键打开。也可给对话页按钮设置「打开暂停菜单」动作。'
          : <>可给{page.kind === 'voiceSettings' ? '设置' : '标题'}页的按钮设置「{uiActionInfo[page.kind].name}」动作。</>}
      </p>}
    </header>
    {capabilitiesOpen && <UiPageCapabilitiesDialog project={project} pageId={pageId} pageName={page.name} onClose={() => setCapabilitiesOpen(false)} />}
    {custom && (usedByMinigame || stageSetup) && <UiPageStagePlay key={custom.id} project={project} page={custom} commit={commit} assetUrl={assetUrl} openBlueprint={onOpenDefinition} disabled={controllerDisabled} onCloseSetup={() => setStageSetupPage(undefined)} />}
    {!eventSidebar && <>
      <UiPropertyGroup id="page-data" title="数据" icon={<Database size={15} />} defaultOpen summary={uiPageInterfaceKnown(definition) ? `${inputCount + outputCount + stateCount} 项` : '接口版本不受支持'} searchKeywords={['输入', '页面变量', '输出', ...(definition?.inputs.map(item => item.name) ?? []), ...(definition?.outputs.map(item => item.name) ?? []), ...(project.ui.pageVariables?.[pageId]?.map(item => item.name) ?? [])]}>
        <UiPageDataPanel project={project} pageId={pageId} commit={commit} disabled={controllerDisabled} onOpenGraph={onOpenPageData} />
      </UiPropertyGroup>
    </>}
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
    <UiPageEventList project={project} pageId={pageId} commit={commit} disabled={controllerDisabled} onOpenGraph={onOpenGraph} onPageEvent={onPageEvent} onLocateComponent={openObject} />
    {onOpenGlobal && <button type="button" className="ui-page-index-row ui-page-global-link" onClick={onOpenGlobal}><span>全局主题与玩家设置</span><ArrowUpRight size={13} aria-hidden="true" /></button>}
  </section>;
}
