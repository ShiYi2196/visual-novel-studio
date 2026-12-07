import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useComponentDefinitionActions } from './ComponentDefinitionMenu';
import { isUiPageMedia } from '../core/ui-page-media';
import { restoreHiddenUiObject } from '../core/ui-page-media-transfer';
import { UiPageMediaFields } from './UiPageMediaFields';
import { ArrowDown, ArrowLeft, ArrowUp, ArrowUpRight, Box, Copy, Eye, Layers, List, MousePointer2, Paintbrush, RotateCcw, Scan, Search, Trash2, Type, X } from 'lucide-react';
import { editableUiComponent, effectiveUiComponents, effectiveUiTheme, localUiComponents, uiComponentLimit, type Project, type UiButtonState, type UiComponent } from '../core/model';
import { applyUiDesignProperty } from '../core/ui-design-properties';
import { uiOffersDisplayState } from '../core/ui-author-state';
import { setGameRuntimeUiActive } from '../core/game-runtime-ui';
import { UiActiveCheckbox } from './UiActiveCheckbox';
import { uiPropertyControlDesignSnapshot } from '../core/ui-property-control-snapshot';
import { uiPropertyControlFor, uiPropertyControlSourceName } from '../core/ui-property-control';
import { uiControlKindName } from '../core/ui-control-authoring';
import { assertUnlocked, templatePage, uiTemplateNames } from '../core/ui-component-templates';
import { hideInheritedUiObject, removeUiObject, restoreInheritedUiObject } from '../core/ui-hierarchy-edit';
import { uiAncestors } from '../core/ui-hierarchy';
import { captureUiSelection, pasteUiSelection } from '../core/ui-component-clipboard';
import { removeUiObjectComponent, setUiObjectStageDisplayFit, uiObjectMembers, uiObjectRemovalProblem, uiObjectRoot } from '../core/ui-objects';
import { uiStageDisplayName } from '../core/ui-names';
import type { UiControllerRoute } from '../core/ui-controller-schema';
import { projectUiObjectComponents } from '../core/ui-object-projection';
import { buildUiObjectInventory, uiInstalledComponentType } from '../core/ui-object-inventory';
import { uiClickComponentHasOwnAppearance } from '../core/ui-click-component';
import { uiComponentPageId } from '../core/ui-page-settings';
import { hasUiArrangeSettings, hasUiScrollSettings } from '../core/ui-inspector-layout';
import { uiInspectorSearchLabels } from '../core/ui-inspector-search';
import { uiInspectorSearchMatches } from '../core/ui-inspector-session';
import { uiInspectorContentTitle, uiInspectorUsesTextSection } from '../core/ui-inspector-content';
import { hasInspectorSample } from '../core/ui-inspector-preview';
import { uiInspectorStyleSection } from '../core/ui-inspector-appearance';
import { collectionComponentAtSize, type CollectionPart } from '../core/ui-collection-layout';
import { collectionInspectorParts, collectionInspectorPartKeywords, collectionInspectorPartName, collectionInspectorPartScope } from '../core/ui-collection-inspector';
import { resolveUiLayout, uiLayoutProblem, uiLayoutValues } from '../core/ui-layout';
import { uiProperties } from '../core/ui-properties';
import { componentName, componentNames } from './UiNames';
import { Field } from './components';
import { NumberInput } from './NumberInput';
import { UiPropertyGroup } from './UiPropertyGroup';
import { UiPropertyControlProvider, UiPropertyControlRepairs } from './UiPropertyControl';
import { UiInspectorProvider, UiInspectorSearchScope, useUiInspectorGroupActive, useUiInspectorGroupPreference } from './UiInspectorContext';
import { UiInspectorContent, inspectorCollectionKinds, uiInspectorContentSummary } from './UiInspectorContent';
import { UiCommonAppearance } from './UiCommonAppearance';
import { UiComponentRegionFields } from './UiComponentRegionFields';
import { UiInspectorPreview } from './UiInspectorPreview';
import { UiPrefabInspector } from './UiPrefabInspector';
import { UiTextStyleFields } from './UiTextStyleFields';
import { UiInspectorOpacity } from './UiInspectorVisibility';
import { UiComponentTemplateInspector } from './UiComponentTemplateInspector';
import { UiComponentShelf } from './UiComponentShelf';
import { UiObjectButtonBehaviors, UiObjectInteractionImages, uiInspectorMemberLabels } from './UiObjectComponents';
import { UiCapabilitiesDialog, UiDropdownMenu, UiInlineObjectCards, type UiMenuItem } from './UiInlineObjectCards';
import { addUiScriptBehavior, UiScriptBehaviors, uiScriptBehaviorOptions } from './UiScriptBehaviors';
import { uiInspectorSourceActions } from './ui-inspector-source-actions';
import { WorkbenchDialog } from './WorkbenchDialog';
import { UiComponentMenu } from './UiComponentMenu';
import { createUiBehaviorResource, uiBehaviorCanAttach } from './ui-behavior-authoring';
import { UiPageControllerInspector, UiPageControllerLinkNotice, uiPageControllerLinks, uiPageControllerProperties, uiPageControllerTextLink, uiPageControllerTitle } from './UiPageControllerInspector';
import { resolveUiControllerPage } from '../core/ui-controller-routes';
import { hasUiBehaviorRoutes } from '../core/ui-behavior-routes';
import { UiRepeatFields } from './UiRepeatFields';
import { UiInspectorInteraction, UiInspectorVisibilityRule, uiInspectorInteractionSummary } from './UiInspectorInteraction';
import { UiCollectionInspector, UiCollectionPartInspector } from './UiCollectionInspector';
import { useCollectionEditing } from './UiCollectionEditing';
import { UiPreferenceFields } from './PlayerPreferences';
import { UiAnchorPresetGrid, UiLayoutFields, UiLayoutTransformLink } from './UiLayoutFields';
import { UiComponentActiveToggle, uiInspectorInactiveSource } from './UiActiveCheckbox';
import { UiObjectStateFields } from './UiObjectStateFields';
import { UiComponentSwitchesContext, useComponentSwitchPreference } from './UiComponentSwitches';
import { UiChildObjects } from './UiChildObjects';
import { UiFlowInspector } from './UiFlowInspector';
import { UiFlowAuthoringStatusContext, UiFlowEditContext, type FlowInspectorTarget } from './UiFlowEditing';
import { playerFlowAllEntries, playerFlowGroups, playerFlowMode, playerFlowView } from '../core/player-flow-content';
import type { UiInspectorPageContext } from './UiPageSettings';
import type { Commit, EditUiComponent as EditComponent } from './editor';
import type { AssetUrl } from './StageEditor';
import './ui-inspector.css';

type GeometryUnit = 'percent' | 'pixel';

function stepUiObjectLayer(peers: readonly UiComponent[], target: UiComponent, direction: 1 | -1): number | undefined {
  const siblings = peers
    .map((item, index) => ({ component: item, index, layer: item.layer ?? index }))
    .filter(({ component: item }) => !item.objectId && item.parentId === target.parentId && (item.childLayer ?? 'foreground') === (target.childLayer ?? 'foreground'))
    .sort((first, second) => first.layer - second.layer || first.index - second.index);
  const currentIndex = siblings.findIndex(entry => entry.component.id === target.id);
  if (currentIndex < 0) return undefined;
  if (direction > 0) {
    const ahead = siblings[currentIndex + 1];
    if (!ahead) return undefined;
    const afterAhead = siblings[currentIndex + 2];
    if (afterAhead && afterAhead.layer > ahead.layer) {
      const whole = Math.floor(ahead.layer) + 1;
      return whole < afterAhead.layer ? whole : Number(((ahead.layer + afterAhead.layer) / 2).toFixed(4));
    }
    return afterAhead ? Number((ahead.layer + 0.5).toFixed(4)) : Math.floor(ahead.layer) + 1;
  }
  const behind = siblings[currentIndex - 1];
  if (!behind) return undefined;
  const beforeBehind = siblings[currentIndex - 2];
  if (beforeBehind && beforeBehind.layer < behind.layer) {
    const whole = Math.ceil(behind.layer) - 1;
    return whole > beforeBehind.layer ? whole : Number(((beforeBehind.layer + behind.layer) / 2).toFixed(4));
  }
  return beforeBehind ? Number((behind.layer - 0.5).toFixed(4)) : Math.ceil(behind.layer) - 1;
}

function InteractionIconLink({ template, navigate }: { template: boolean; navigate: () => void }) {
  const [, openTemplate] = useUiInspectorGroupPreference('template-instance', true), [, openIcons] = useUiInspectorGroupPreference('image-interaction-icons', false);
  return <button type="button" className="text-button" onClick={() => { if (template) openTemplate(true); openIcons(true); navigate(); }}><ArrowUpRight size={13} aria-hidden="true" />设置交互图标</button>;
}
/** Common authoring shell. The group session belongs to a task, while field
 * drafts belong to the selected component. Neither changes project data. */
export function ThemeInspector({ project, id, selectionRequest, pageContext, commit, assetUrl, selectUi, onParameter }: {
  project: Project; id?: string; selectionRequest?: string; pageContext?: UiInspectorPageContext;
  commit: Commit; assetUrl: AssetUrl; selectUi?: (id?: string) => void; onParameter?: (id: string) => void;
}) {
  const all = useMemo(() => effectiveUiComponents(project.ui), [project.ui]);
  const customCandidate = project.ui.customPages.find(page => page.components.some(component => component.id === id));
  const candidate = customCandidate?.components.find(item => item.id === id) ?? all.find(item => item.id === id);
  const selectedCandidate = candidate && (!pageContext || uiComponentPageId(project, candidate) === pageContext.pageId) ? candidate : undefined;
  const custom = selectedCandidate ? customCandidate : undefined;
  const peers = useMemo(() => custom?.components ?? all.filter(item => item.page === selectedCandidate?.page), [custom?.components, all, selectedCandidate?.page]);
  const hierarchyPeers = useMemo(() => peers.filter(item => !item.objectId), [peers]);
  const controllerProjection = useMemo(() => peers.some(item => item.controller) || hasUiBehaviorRoutes(project, peers) ? resolveUiControllerPage(project, peers) : undefined, [project, peers]);
  const status = useContext(UiFlowAuthoringStatusContext), flowEditing = useContext(UiFlowEditContext);
  const collectionEditing = useCollectionEditing();
  const sceneRows = pageContext?.previewScene?.rows;
  const selectedProjected = selectedCandidate && controllerProjection?.components.find(item => item.id === selectedCandidate.id);
  const selectedLinks = useMemo(() => selectedCandidate ? uiPageControllerLinks(project, peers, selectedCandidate.id, controllerProjection) : [], [project, peers, selectedCandidate, controllerProjection]);
  const selectedSourceView = selectedLinks.some(({ route }) => route.kind === 'view') ? selectedProjected ?? selectedCandidate : selectedCandidate;
  const selectedViewComponent = useMemo(() => {
    if (!selectedSourceView || !inspectorCollectionKinds.has(selectedSourceView.kind)) return selectedSourceView;
    const size = sceneRows?.find(row => row.component.id === selectedSourceView.id)?.geometry
      ?? (selectedSourceView.parentId || selectedSourceView.objectId ? resolveUiLayout(peers, project).get(selectedSourceView.id) : undefined);
    return collectionComponentAtSize(project, selectedSourceView, size);
  }, [selectedSourceView, sceneRows, peers, project]);
  const availableParts = selectedViewComponent ? collectionInspectorParts(selectedViewComponent) : [];
  const requestedPart = collectionEditing?.selection && collectionEditing.selection.componentId === id ? collectionEditing.selection : undefined;
  const selectedPart = requestedPart && availableParts.includes(requestedPart.part) ? requestedPart : undefined;
  const part = selectedPart?.part;
  const flowTarget = selectedCandidate?.kind === 'flowchart' && flowEditing && flowEditing.componentId === id ? flowEditing.inspector : undefined;
  const flowSubview = flowTarget && flowTarget.kind !== 'map' ? flowTarget : undefined;
  const internalView = !!part || !!flowSubview;
  const owningObject = selectedCandidate?.objectId ? uiObjectRoot(peers, selectedCandidate.id) : undefined;
  const unifiedMemberFocus = !internalView && !!selectedCandidate?.objectId && !!owningObject;
  const component = unifiedMemberFocus ? owningObject : selectedCandidate;
  const focusedMemberId = unifiedMemberFocus ? selectedCandidate?.id : undefined;
  const propertyPreview = useMemo(() => component ? uiPropertyControlDesignSnapshot(project, component) : undefined, [project, component]);
  const lockedBy = useMemo(() => component ? [component, ...uiAncestors(peers, component.id)].find(item => item.editor?.locked) : undefined, [component, peers]);
  const locked = !!lockedBy;
  const inactiveSource = useMemo(() => component && uiInspectorInactiveSource(project, component, peers), [project, component, peers]);
  const controllerLinks = useMemo(() => component ? uiPageControllerLinks(project, peers, component.id, controllerProjection) : [], [project, peers, component, controllerProjection]);
  const viewDriven = controllerLinks.some(({ route }) => route.kind === 'view');
  const projected = component && controllerProjection?.components.find(item => item.id === component.id);
  const sourceView = viewDriven ? projected ?? component : component;
  const viewComponent = useMemo(() => {
    if (component && selectedCandidate && component.id === selectedCandidate.id) return selectedViewComponent;
    if (!sourceView || !inspectorCollectionKinds.has(sourceView.kind)) return sourceView;
    const size = sceneRows?.find(row => row.component.id === sourceView.id)?.geometry
      ?? (sourceView.parentId || sourceView.objectId ? resolveUiLayout(peers, project).get(sourceView.id) : undefined);
    return collectionComponentAtSize(project, sourceView, size);
  }, [component, selectedCandidate, selectedViewComponent, sourceView, sceneRows, peers, project]);
  const presentationPeers = useMemo(() => projectUiObjectComponents(peers), [peers]);
  const presentationComponent = viewDriven || viewComponent && inspectorCollectionKinds.has(viewComponent.kind) ? viewComponent : component?.objectId ? presentationPeers.find(item => item.id === component.id) ?? component : component;
  const instance = custom ? undefined : project.ui.instances?.find(item => item.id === project.ui.activeInstanceId);
  const local = custom?.components ?? localUiComponents(project.ui);
  const localComponent = component ? local.find(item => item.id === component.id) : undefined;
  const inherited = useMemo(() => instance ? effectiveUiComponents({ ...project.ui, activeInstanceId: instance.baseUiId }) : [], [project.ui, instance]);
  const baseComponent = component ? inherited.find(item => item.id === component.id) : undefined;
  const templateKind = component?.template?.kind;
  const objectRoot = !!component?.objectRoot, attached = !!component?.objectId;
  const objectMembers = useMemo(() => component && objectRoot ? uiObjectMembers(peers, component.id).filter(item => item.objectId === component.id) : [], [component, objectRoot, peers]);
  const logicOnly = !!component && objectRoot && component.kind === 'panel' && !attached && !templateKind && !component.repeat && !component.stageDisplay
    && !!(component.scriptBehaviors?.length || component.controller) && !controllerLinks.length
    && !peers.some(peer => peer.objectId === component.id || peer.parentId === component.id)
    && (component.page !== 'say' || effectiveUiTheme(project.ui).pages?.say?.stageViewport?.objectId !== component.id);
  const offersDisplayState = useMemo(() => uiOffersDisplayState(project, peers), [project, peers]);
  const legacy = !!component && !objectRoot && !attached;
  const protectedStructure = !!(component && (component.template || component.templatePart || component.templateFontSize !== undefined));
  const clickReceiver = !!component && attached && component.kind === 'button';
  const inputOnly = !!component && clickReceiver && !uiClickComponentHasOwnAppearance(component);
  const stageDisplay = component?.stageDisplay;
  const pageMedia = isUiPageMedia(component);
  const stageDisplayConnected = controllerLinks.some(({ route }) => route.kind === 'stageDisplay');
  const parentObject = component?.parentId ? peers.find(item => !item.objectId && item.id === component.parentId) : undefined;
  const owner = attached ? owningObject : parentObject;
  const plainPanel = viewComponent?.kind === 'panel' && !templateKind && !attached;
  const contentTitle = viewComponent && !objectRoot && !(attached && viewComponent.kind === 'panel') ? uiInspectorContentTitle(viewComponent) : undefined;
  const unconnectedInput = !!component?.objectId && !component.preference && !component.parameterId && (component.kind === 'preference' || component.kind === 'preferenceChoice') && projected?.kind !== component.kind;
  const actualKind = logicOnly ? '逻辑对象' : objectRoot ? '界面对象' : stageDisplay ? uiStageDisplayName : templateKind ? uiTemplateNames[templateKind] : viewComponent ? unconnectedInput ? `${componentNames[viewComponent.kind]} · 尚未关联` : uiControlKindName(project, projected?.kind === viewComponent.kind ? projected : viewComponent) || uiInstalledComponentType(viewComponent) : '页面';
  const pageId = pageContext?.pageId || (component ? uiComponentPageId(project, component) : '');
  const inventory = useMemo(() => buildUiObjectInventory(project, pageId, peers), [project, pageId, peers]);
  const installed = inventory.get(component?.id ?? '');
  const memberLabels = useMemo(() => uiInspectorMemberLabels(installed), [installed]);
  const selectedName = component ? memberLabels.get(component.id)?.name ?? componentName(component) : undefined;
  const controllerProperties = useMemo(() => component ? uiPageControllerProperties(component, controllerLinks) : [], [controllerLinks, component]);
  const controllerTitle = uiPageControllerTitle(project, pageId);
  const visibilityDriven = controllerLinks.some(({ route }) => (route.kind === 'display' || route.kind === 'pageInput') && route.property === 'visible');
  const inputDriven = controllerLinks.some(({ route }) => route.kind === 'input' || route.kind === 'preference');
  const controlledInput = inputDriven ? projected : undefined;
  const controlledTextSummary = (uiPageControllerTextLink(controllerLinks) ?? controllerLinks.find(({ route }) => route.kind !== 'action' && route.kind !== 'stage' && !((route.kind === 'display' || route.kind === 'pageInput') && route.property === 'visible')))?.label;
  const scriptOptions = useMemo(() => component ? uiScriptBehaviorOptions(project, component, peers) : [], [project, component, peers]);
  const scope = custom ? custom.id : project.ui.activeInstanceId ?? 'base';
  const taskKey = JSON.stringify([project.id, pageId, scope, logicOnly ? 'logic-object' : actualKind]);
  const pageTaskKey = JSON.stringify([project.id, pageId, scope, 'page']);
  const [section, setSection] = useState<'component' | 'page'>(component ? 'component' : 'page');
  const activeSection = component ? section : 'page';
  const [searches, setSearches] = useState<Record<string, string>>({});
  const [units, setUnits] = useState<Record<string, GeometryUnit>>({});
  const unit = units[taskKey] ?? 'percent';
  const [localState, setLocalState] = useState<UiButtonState>('idle');
  const state = pageContext?.previewState ?? localState;
  const changeState = pageContext?.onPreviewStateChange ?? setLocalState;
  const [notice, setNotice] = useState('');
  const [showPreview, setShowPreview] = useState(false);
  const [showComponentSwitches, setShowComponentSwitches] = useComponentSwitchPreference();
  const [showObjectState, setShowObjectState] = useState(false);
  const [capabilitiesTargetId, setCapabilitiesTargetId] = useState<string>();
  const [enabledPanels, setEnabledPanels] = useState<Record<string, { arrange?: boolean; scroll?: boolean; repeat?: boolean }>>({});
  const [focusSequence, setFocusSequence] = useState(0);
  const [sourceRequest, setSourceRequest] = useState<{ ownerId: string; groupId: string; pageKey: string }>();
  const [flowRequest, setFlowRequest] = useState<{ componentId: string; target: FlowInspectorTarget; pageKey: string }>();
  const [wiring, setWiring] = useState<{ objectKey: string; ownerId: string; route?: UiControllerRoute }>();
  const root = useRef<HTMLDivElement>(null), header = useRef<HTMLDivElement>(null), scrollPositions = useRef(new Map<string, number>());
  const flowKey = flowSubview ? JSON.stringify([flowSubview, flowEditing?.groupId, flowEditing?.browseTrail]) : '';
  const flowNode = useMemo(() => selectedCandidate && flowSubview && 'nodeId' in flowSubview ? playerFlowAllEntries(project, selectedCandidate).find(entry => entry.id === flowSubview.nodeId) : undefined, [project, selectedCandidate, flowKey]);
  const flowLocal = selectedCandidate && playerFlowMode(selectedCandidate) === 'custom';
  const flowTitle = flowSubview?.kind === 'node' ? flowNode?.name ?? '剧情节点'
    : flowSubview?.kind === 'call' && selectedCandidate ? playerFlowView(project, selectedCandidate, flowEditing?.groupId).entries.find(entry => entry.callId === flowSubview.callId)?.name ?? '子剧情'
    : flowSubview?.kind === 'group' && selectedCandidate ? playerFlowGroups(selectedCandidate).find(group => group.id === flowSubview.groupId)?.name ?? '显示分组'
    : flowSubview?.kind === 'edge' ? '连线来源'
    : flowSubview?.kind === 'base' ? '本图基础外观' : flowSubview?.kind === 'preset' ? project.ui.flowStyles?.find(preset => preset.id === flowSubview.presetId)?.name ?? '节点外观预设' : flowLocal ? '本图剧情' : '显示的剧情';
  const currentTaskKey = part ? JSON.stringify([taskKey, 'part', part]) : flowSubview ? JSON.stringify([taskKey, id, 'flow', flowKey]) : taskKey;
  const query = searches[currentTaskKey] ?? '', rootQuery = searches[taskKey] ?? '';
  const searchRoot = !!rootQuery.trim() && !internalView && activeSection === 'component';
  const keywords = useMemo(() => {
    const labels = (group: Parameters<typeof uiInspectorSearchLabels>[2]) => presentationComponent && searchRoot ? uiInspectorSearchLabels(project, presentationComponent, group) : [];
    return { content: labels('content'), layout: labels('layout'), appearance: labels('appearance'), interaction: labels('interaction'), visibility: labels('visibility'), children: labels('children'), collectionLayout: labels('collection-layout') };
  }, [searchRoot, presentationComponent, project]);
  const changeSearch = (value: string, target = currentTaskKey) => setSearches(previous => ({ ...previous, [target]: value }));
  const rootKey = JSON.stringify([project.id, scope, pageId, component?.id]);
  const objectKey = JSON.stringify([project.id, scope, pageId, component?.id ?? id]);
  const identity = JSON.stringify([objectKey, component?.kind, component?.objectRoot, component?.objectId, component?.kind === 'flowchart' ? playerFlowMode(component) : undefined]);
  const latest = useRef({ rootKey, identity, objectKey, part, flowKey, section: activeSection, saving: status.saving, locked });
  latest.current = { rootKey, identity, objectKey, part, flowKey, section: activeSection, saving: status.saving, locked };
  const mounted = useRef(true);
  const searching = activeSection === 'component' && !!query.trim();
  const scrollKey = activeSection === 'page' ? pageTaskKey : `${currentTaskKey}/${searching ? 'search' : 'component'}${logicOnly ? '/' + id : ''}`;

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { setSection(component ? 'component' : 'page'); setNotice(''); setCapabilitiesTargetId(undefined); setWiring(undefined); }, [id, selectionRequest, pageContext?.pageId, !!component]);
  useEffect(() => {
    if (!focusedMemberId) return;
    setFocusSequence(previous => previous + 1);
    const frame = requestAnimationFrame(() => {
      const card = root.current?.querySelector<HTMLElement>(`[data-ui-object-component="${focusedMemberId}"]`);
      card?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusedMemberId, selectionRequest]);
  useLayoutEffect(() => {
    const scroll = root.current?.closest<HTMLElement>('.inspector-scroll'), element = header.current;
    if (!scroll || !element) return;
    const measure = () => scroll.style.setProperty('--ui-inspector-sticky-height', `${element.offsetHeight + 8}px`);
    const observer = new ResizeObserver(measure); observer.observe(element); measure();
    return () => { observer.disconnect(); scroll.style.removeProperty('--ui-inspector-sticky-height'); };
  }, []);
  useLayoutEffect(() => {
    const scroll = root.current?.closest<HTMLElement>('.inspector-scroll');
    if (!scroll) return;
    scroll.scrollTop = scrollPositions.current.get(scrollKey) ?? 0;
    const remember = () => scrollPositions.current.set(scrollKey, scroll.scrollTop);
    scroll.addEventListener('scroll', remember, { passive: true });
    return () => scroll.removeEventListener('scroll', remember);
  }, [scrollKey, identity]);
  useEffect(() => {
    if (requestedPart && !selectedPart) collectionEditing?.clear();
  }, [requestedPart, selectedPart, collectionEditing?.clear]);
  useEffect(() => {
    if (part) setSection('component');
  }, [part, collectionEditing?.request]);
  useEffect(() => {
    const reveal = selectedPart?.reveal;
    if (!part || !reveal) return;
    changeSearch('', currentTaskKey);
    const frame = requestAnimationFrame(() => {
      if (latest.current.identity !== identity || latest.current.part !== part) return;
      const target = root.current?.querySelector<HTMLElement>(`.ui-inspector-view:not([hidden]) [data-ui-inspector-group="part-${reveal}"]`);
      target?.scrollIntoView({ block: 'start' });
      target?.querySelector<HTMLElement>(':scope > summary')?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [identity, part, selectedPart?.reveal, collectionEditing?.request]);
  useEffect(() => {
    if (flowEditing && flowEditing.componentId === id && flowEditing.selectionRequest !== undefined) setSection('component');
  }, [id, flowEditing?.selectionRequest]);

  const canEdit = !!component && !locked && (!!localComponent || local.length < uiComponentLimit);
  const current = (expectedPart?: CollectionPart, expectedFlow = '') => mounted.current && latest.current.identity === identity && latest.current.part === expectedPart && latest.current.flowKey === expectedFlow && latest.current.section === 'component' && !latest.current.saving && !latest.current.locked;
  const resolveTargetComponent = (draft: Project, expected: UiComponent) => {
    const target = custom
      ? draft.ui.customPages.find(page => page.id === custom.id)?.components.find(item => item.id === expected.id)
      : effectiveUiComponents(draft.ui).find(item => item.id === expected.id);
    if (!target || target.kind !== expected.kind || target.page !== expected.page || uiComponentPageId(draft, target) !== pageId) return;
    const page = templatePage(draft, pageId);
    if (!page) return;
    assertUnlocked(page, target);
    return target;
  };
  const resolveScopedComponent = (draft: Project) => component ? resolveTargetComponent(draft, component) : undefined;
  const commitInScope = (expectedFlow = ''): Commit => (label, change, options) => {
    if (!current(undefined, expectedFlow)) return false;
    return commit(label, draft => {
      if (current(undefined, expectedFlow) && draft.id === project.id && (custom || draft.ui.activeInstanceId === project.ui.activeInstanceId) && resolveScopedComponent(draft)) change(draft);
    }, options);
  };
  const scopedCommit = commitInScope(), flowCommit = commitInScope(flowKey);
  const makeTargetCommit = (target: UiComponent): Commit => (label, change, options) => {
    if (!current()) return false;
    return commit(label, draft => {
      if (current() && draft.id === project.id && (custom || draft.ui.activeInstanceId === project.ui.activeInstanceId) && resolveTargetComponent(draft, target)) change(draft);
    }, options);
  };
  const makeTargetEdit = (target: UiComponent): EditComponent => (change, options) => {
    if (!canEdit || !current() || target.editor?.locked) return false;
    try {
      const result = commit(`界面控件 ${target.id}`, draft => {
        if (draft.id !== project.id || !current()) return;
        if (!custom && draft.ui.activeInstanceId !== project.ui.activeInstanceId) return;
        const found = resolveTargetComponent(draft, target);
        if (!found) return;
        const editable = custom ? found : editableUiComponent(draft.ui, target.id);
        if (editable) change(editable, draft);
      }, options);
      if (result === false) return false;
      setNotice('');
      return result;
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); return false; }
  };
  const editInScope = (expectedPart?: CollectionPart, expectedFlow = ''): EditComponent => (change, options) => {
    if (!component || !canEdit || !current(expectedPart, expectedFlow)) return false;
    try {
      const result = commit(`界面控件 ${component.id}`, draft => {
        if (draft.id !== project.id || !current(expectedPart, expectedFlow)) return;
        if (!custom && draft.ui.activeInstanceId !== project.ui.activeInstanceId) return;
        const candidate = resolveScopedComponent(draft);
        if (!candidate) return;
        const target = custom ? candidate : editableUiComponent(draft.ui, component.id);
        if (target) change(target, draft);
      }, options);
      if (result === false) return false;
      setNotice('');
      return result;
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); return false; }
  };
  const editComponent = editInScope(), editPart = editInScope(part), editFlow = editInScope(undefined, flowKey);
  const attachDefinition = (existing: string | undefined, implementation?: 'script' | 'blueprint') => {
    if (!component) return '请选择要挂载自定义组件的对象。';
    try {
      let instanceId = '';
      if (scopedCommit(implementation ? '新建并挂载自定义组件' : '添加自定义组件', draft => {
        const graphId = existing ?? createUiBehaviorResource(draft, implementation!);
        instanceId = addUiScriptBehavior(draft, pageId, component.id, graphId);
      }, { separate: true }) === false || !instanceId) return '当前对象不可编辑。';
      focusComponentGroup(`script-behavior-${instanceId}`);
    } catch (error) { return error instanceof Error ? error.message : String(error); }
  };
  const attachScript = (graphId: string) => attachDefinition(graphId);
  const isCollection = !!viewComponent && inspectorCollectionKinds.has(viewComponent.kind);
  const isControl = component?.kind === 'preference' || component?.kind === 'preferenceChoice';
  const hasDerivedSchemes = !!(project.ui.instances?.length);
  const baseSchemeName = instance ? project.ui.instances?.find(item => item.id === instance.baseUiId)?.name ?? '基础界面' : '基础界面';
  const schemeBadge = custom ? '自定义页面' : instance ? baseComponent ? localComponent ? '本方案已单独修改' : `沿用${baseSchemeName}` : '本方案新增' : hasDerivedSchemes ? '基础界面' : undefined;
  const source = schemeBadge ?? '基础界面';
  const removalProblem = useMemo(() => component && (objectRoot || attached) ? uiObjectRemovalProblem(project, component.id) : undefined, [project, component, objectRoot, attached]);
  const hidden = instance?.hiddenComponentIds?.map(hiddenId => instance.components.find(item => item.id === hiddenId) ?? inherited.find(item => item.id === hiddenId)).filter((item): item is UiComponent => !!item && uiComponentPageId(project, item) === pageId) ?? [];
  const partName = viewComponent && part ? collectionInspectorPartName(viewComponent, part) : '';
  const previewComponent = propertyPreview?.component ?? component;
  const visibleControl = component && uiPropertyControlFor(project, component, 'visible');
  const visibleSummary = visibilityDriven ? `来自${controllerTitle}` : visibleControl ? `${visibleControl.control.mode === 'sync' ? '同步' : '跟随'}：${uiPropertyControlSourceName(project, visibleControl.control)}` : component?.visible === false ? '默认隐藏' : component?.visibleWhen ? '按条件显示' : '始终显示';
  const partKeywords = viewComponent && part ? collectionInspectorPartKeywords(viewComponent, part) : { layout: '', appearance: '' };
  const leavePart = () => {
    collectionEditing?.clear();
    requestAnimationFrame(() => header.current?.querySelector<HTMLElement>('[data-ui-inspector-breadcrumb]')?.focus({ preventScroll: true }));
  };
  const navigateFlow = (target: FlowInspectorTarget, componentId = id) => {
    if (componentId && componentId !== flowEditing?.componentId) {
      if (!selectUi || !peers.some(item => item.id === componentId && item.kind === 'flowchart')) return;
      setFlowRequest({ componentId, target, pageKey: sourcePageKey });
      selectUi(componentId);
      return;
    }
    flowEditing?.inspect?.(target);
    requestAnimationFrame(() => header.current?.querySelector<HTMLElement>('[data-ui-inspector-breadcrumb]')?.focus({ preventScroll: true }));
  };
  const locateChildren = () => {
    changeSearch('', taskKey);
    requestAnimationFrame(() => {
      if (!current()) return;
      const group = root.current?.querySelector<HTMLElement>('[data-ui-inspector-group="arrange"]') ?? root.current?.querySelector<HTMLElement>('[data-ui-inspector-group="children"]');
      group?.scrollIntoView({ block: 'start' });
      (group?.querySelector<HTMLElement>('.ui-child-list button') ?? group?.querySelector<HTMLElement>('summary'))?.focus({ preventScroll: true });
    });
  };
  const focusComponentGroup = (groupId: string, inputLabel?: string) => {
    changeSearch('', taskKey);
    // Restoring a template's click component can change its root kind without changing the selected object.
    const selected = () => mounted.current && latest.current.objectKey === objectKey && !latest.current.part && !latest.current.flowKey && latest.current.section === 'component' && !latest.current.saving;
    requestAnimationFrame(() => {
      if (!selected()) return;
      const group = root.current?.querySelector<HTMLDetailsElement>(`[data-ui-inspector-group="${CSS.escape(groupId)}"]`);
      if (!group) return;
      if (!group.open) group.querySelector('summary')?.click();
      group.scrollIntoView({ block: 'nearest' });
      requestAnimationFrame(() => {
        if (!selected() || !group.isConnected) return;
        const field = inputLabel && group.querySelector<HTMLElement>(`[aria-label="${inputLabel}"]`);
        const target = field || group.querySelector('summary');
        target?.scrollIntoView({ block: 'nearest' });
        target?.focus({ preventScroll: true });
      });
    });
  };
  const sourcePageKey = JSON.stringify([project.id, scope, pageId]);
  useLayoutEffect(() => {
    if (!flowRequest) return;
    if (flowRequest.pageKey === sourcePageKey && flowRequest.componentId === id && flowEditing?.componentId === id) {
      flowEditing.inspect?.(flowRequest.target);
    }
    setFlowRequest(undefined);
  }, [flowRequest, sourcePageKey, id, flowEditing]);
  const selectForInspector = selectUi && ((ownerId?: string, groupId?: string, route?: UiControllerRoute) => {
    if (ownerId && groupId) {
      const host = peers.find(item => item.id === ownerId);
      if (!host) return;
      if (groupId === 'page-controller') {
        if (host.controller) setWiring({ objectKey, ownerId, route });
        return;
      }
      setSourceRequest({ ownerId, groupId, pageKey: sourcePageKey });
    }
    selectUi(ownerId);
  });
  useEffect(() => {
    if (!sourceRequest) return;
    if (sourceRequest.pageKey === sourcePageKey && sourceRequest.ownerId === id) focusComponentGroup(sourceRequest.groupId);
    setSourceRequest(undefined);
  }, [id, sourcePageKey, sourceRequest]);
  const wiringOwner = wiring?.objectKey === objectKey ? peers.find(item => item.id === wiring.ownerId && item.controller) : undefined;
  const definitionActions = useComponentDefinitionActions(project);
  const sourceActions = (target: UiComponent) => uiInspectorSourceActions(project, peers, target, pageId, {
    commit: makeTargetCommit(target), disabled: status.saving || !canEdit || !!target.editor?.locked,
    onOpenEvent: pageContext?.onOpenGraph, onOpenScript: pageContext?.onOpenDefinition, onError: setNotice,
    onOpenController: () => setWiring({ objectKey, ownerId: target.id }),
  });
  const focusParentField = () => {
    changeSearch('', taskKey);
    const selected = () => mounted.current && latest.current.objectKey === objectKey && !latest.current.part && !latest.current.flowKey && latest.current.section === 'component' && !latest.current.saving;
    requestAnimationFrame(() => {
      if (!selected()) return;
      for (const groupId of ['layout', 'layout-transform']) {
        const group = root.current?.querySelector<HTMLDetailsElement>(`[data-ui-inspector-group="${groupId}"]`);
        if (group && !group.open) group.querySelector('summary')?.click();
      }
      requestAnimationFrame(() => {
        if (!selected()) return;
        const field = root.current?.querySelector<HTMLElement>('[aria-label="父对象"]');
        field?.scrollIntoView({ block: 'nearest' });
        field?.focus({ preventScroll: true });
      });
    });
  };
  const panelToggleState = component ? enabledPanels[component.id] ?? {} : {};
  const enableObjectPanel = (panel: 'arrange' | 'scroll' | 'repeat') => {
    if (!component) return;
    setEnabledPanels(previous => ({ ...previous, [component.id]: { ...previous[component.id], [panel]: true } }));
    focusComponentGroup(panel);
  };
  const hasArrange = !!component && hasUiArrangeSettings(component);
  const hasScroll = !!component && hasUiScrollSettings(component);
  const hasRepeat = !!component?.repeat;
  const showArrange = hasArrange || !!panelToggleState.arrange || (searchRoot && uiInspectorSearchMatches(rootQuery, ['排列子对象 排列方式 子对象间距 内边距 横向 纵向 自由布局 padding']));
  const showScroll = hasScroll || !!panelToggleState.scroll || (searchRoot && uiInspectorSearchMatches(rootQuery, ['裁剪与滚动 裁剪超出部分 滚动方向 横向初始位置 纵向初始位置 clip scroll']));
  const showRepeat = hasRepeat || !!panelToggleState.repeat || (searchRoot && uiInspectorSearchMatches(rootQuery, ['每条记录显示一行 按数据重复 列表 数据来源 行间距 滚动条 每页条数 最多显示条数']));

  const layout = component && <>
    <UiInspectorGeometry project={project} component={component} peers={hierarchyPeers} edit={editComponent} unit={unit} setUnit={value => setUnits(previous => ({ ...previous, [taskKey]: value }))} />
    <UiChildObjects project={project} component={component} peers={peers} commit={scopedCommit} edit={editComponent} select={selectUi} section="parent-slot" />
    <UiLayoutFields project={project} component={component} components={hierarchyPeers} edit={editComponent} select={selectUi} section="object" compact advancedExtra={<UiChildObjects project={project} component={component} peers={peers} commit={scopedCommit} edit={editComponent} select={selectUi} section="parent-advanced" />} />
  </>;
  const interaction = component && <>
    {viewComponent && isCollection && <UiCollectionInspector project={project} component={viewComponent} edit={editComponent} assetUrl={assetUrl} section="interaction" />}
    <UiInspectorInteraction project={project} component={component} pageId={pageId} edit={editComponent} commit={scopedCommit} assetUrl={assetUrl} onOpenGraph={pageContext?.onOpenGraph} onOpenDefinition={pageContext?.onOpenDefinition} onSelectComponent={selectForInspector} onParameter={onParameter} includeVisibility={false} controllerLinks={controllerLinks} controlledInput={controlledInput} />
  </>;
  const hasTextSection = component && uiInspectorUsesTextSection(component);
  const previewScene = component && !logicOnly && !inputOnly && hasInspectorSample(component) ? pageContext?.previewScene : undefined;
  const fieldStatePicker = showPreview && previewScene ? undefined : changeState;
  const authoredParent = component ? hierarchyPeers.find(item => item.id === component.parentId) : undefined;
  const resolvedParent = useMemo(() => authoredParent ? uiPropertyControlDesignSnapshot(project, authoredParent).component : undefined, [project, authoredParent]);
  const arrangedInParent = !!resolvedParent && component?.childLayer !== 'background' && uiLayoutValues(resolvedParent).flow !== 'absolute';
  const positionContextLabel = arrangedInParent ? '队列微调' : resolvedParent ? component?.childLayer === 'background' ? '相对父外框' : '相对父内容区' : '相对画面';
  const layoutDefaultOpen = objectRoot
    ? !logicOnly
    : !logicOnly && !templateKind && !plainPanel;
  const layoutSummary = previewComponent ? `${positionContextLabel} · ${Math.round(previewComponent.width * 100)}% × ${Math.round(previewComponent.height * 100)}%` : '';
  const layoutValues = component ? uiLayoutValues(component) : undefined;
  const arrangeSummary = layoutValues ? uiProperties.layoutFlow.options?.[layoutValues.flow] ?? '自由布局' : '自由布局';
  const scrollSummary = layoutValues ? layoutValues.scroll === 'none' ? layoutValues.clip ? '裁剪超出部分' : '不裁剪、不滚动' : uiProperties.scrollMode.options?.[layoutValues.scroll] ?? '不滚动' : '不滚动';

  const stepLayerAhead = useMemo(() => component && !attached ? stepUiObjectLayer(peers, component, 1) : undefined, [peers, component, attached]);
  const stepLayerBehind = useMemo(() => component && !attached ? stepUiObjectLayer(peers, component, -1) : undefined, [peers, component, attached]);
  const layerBound = !!component?.propertyControls?.layer;
  const duplicateObject = () => {
    if (!component || !canEdit) return;
    try {
      const clipboard = captureUiSelection(project, pageId, [component.id], { detach: false });
      let createdId: string | undefined;
      if (scopedCommit('复制界面对象', draft => {
        const pasted = pasteUiSelection(draft, clipboard, pageId);
        createdId = pasted[0];
      }, { separate: true }) === false || !createdId) return;
      setNotice('');
      selectUi?.(createdId);
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };
  const deleteOrHideObject = () => {
    if (!component || status.saving || locked || removalProblem) return;
    try {
      if (scopedCommit(attached ? '移除对象组件' : baseComponent ? '隐藏继承控件' : objectRoot ? '删除界面对象' : '删除界面控件', draft => {
        if (attached) removeUiObjectComponent(draft, pageId, component.id);
        else if (baseComponent) hideInheritedUiObject(draft, component.id);
        else removeUiObject(draft, component.id);
      }, { separate: true }) === false) return;
      selectUi?.(attached ? owningObject?.id : undefined);
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };
  const capabilityTargets = useMemo(() => {
    if (!component) return [];
    const list: { id: string; label: string; component: UiComponent }[] = [{ id: component.id, label: `${selectedName ?? componentName(component)}（对象）`, component }];
    if (objectRoot) {
      for (const member of objectMembers) {
        if (member.stageDisplay || isUiPageMedia(member)) continue;
        const entry = memberLabels.get(member.id);
        list.push({ id: member.id, label: entry?.name ?? componentName(member), component: member });
      }
    }
    return list;
  }, [component, selectedName, objectRoot, objectMembers, memberLabels]);
  const runtimeOwner = component?.objectRoot && project.gameRuntime?.objects.find(object => object.uiObjectId === component.id);
  const persistentRoot = !!component?.objectRoot && component.page === 'custom' && project.ui.customPages.find(page => page.id === project.gameRuntime?.pageId)?.components.some(item => item.id === component.id);
  const objectMenuItems: UiMenuItem[] = component ? [
    ...(!objectRoot ? definitionActions() : []),
    { key: 'component-switches', label: '显示组件开关', title: '显示各组件、页面控制器和脚本实例的启用开关；只影响编辑器显示。', active: showComponentSwitches, onSelect: () => setShowComponentSwitches(!showComponentSwitches) },
    ...(objectRoot ? [{ key: 'object-state', label: '对象状态与关联', title: '设置游戏中是否显示，或右键关联对象启用和显示状态。', active: showObjectState, onSelect: () => setShowObjectState(previous => !previous) }] : []),
    ...(previewScene ? [{ key: 'preview', label: '单独预览对象', title: '只查看所选对象的设计外观，不执行游戏或修改作品。', icon: <Eye size={13} aria-hidden="true" />, active: showPreview, onSelect: () => setShowPreview(previous => !previous) }] : []),
    ...(!attached ? [
      { key: 'layer-ahead', label: '前移一层', icon: <ArrowUp size={13} aria-hidden="true" />, dividerBefore: !!previewScene, disabled: status.saving || !canEdit || layerBound || stepLayerAhead === undefined, title: layerBound ? '前后层级已关联参数' : stepLayerAhead === undefined ? '已在同级最前方' : '在同级画面中前移一层', onSelect: () => { if (stepLayerAhead !== undefined) editComponent(target => { target.layer = stepLayerAhead; }, { separate: true }); } },
      { key: 'layer-behind', label: '后移一层', icon: <ArrowDown size={13} aria-hidden="true" />, disabled: status.saving || !canEdit || layerBound || stepLayerBehind === undefined, title: layerBound ? '前后层级已关联参数' : stepLayerBehind === undefined ? '已在同级最后方' : '在同级画面中后移一层', onSelect: () => { if (stepLayerBehind !== undefined) editComponent(target => { target.layer = stepLayerBehind; }, { separate: true }); } },
      { key: 'duplicate', label: '复制对象及其子对象', icon: <Copy size={13} aria-hidden="true" />, dividerBefore: true, disabled: status.saving || !canEdit, onSelect: duplicateObject },
    ] : []),
    ...(instance && baseComponent && localComponent ? [{
      key: 'restore-inherited', label: '恢复整个继承控件', icon: <RotateCcw size={13} aria-hidden="true" />, disabled: status.saving || locked,
      title: '移除当前方案对整个控件的覆盖，恢复上级控件的内容、布局、外观和交互。子对象各自的覆盖保留。',
      onSelect: () => {
        try {
          if (scopedCommit('恢复整个继承控件', draft => { if (draft.ui.activeInstanceId === instance.id) restoreInheritedUiObject(draft, component.id); }, { separate: true }) !== false) setNotice('');
        } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
      },
    }] : []),
    ...(!stageDisplay && !pageMedia ? [{
      key: 'capabilities', label: '查看蓝图可用项…', icon: <Layers size={13} aria-hidden="true" />, dividerBefore: true,
      onSelect: () => setCapabilitiesTargetId(component.id),
    }] : []),
    ...(runtimeOwner ? [{ key: 'unlink-runtime', label: '解除常驻逻辑与画布关联', title: '保留独立运行的逻辑，画布对象继续显示。', disabled: status.saving || !canEdit,
      onSelect: () => scopedCommit('解除常驻对象关联', draft => { const owner = draft.gameRuntime?.objects.find(object => object.id === runtimeOwner.id); if (owner) delete owner.uiObjectId; }, { separate: true }) }] : []),
    {
      key: 'delete', label: attached ? '移除此组件' : baseComponent ? '在本方案隐藏' : objectRoot ? '删除对象' : '删除控件',
      icon: <Trash2 size={13} aria-hidden="true" />, danger: true, dividerBefore: true,
      disabled: status.saving || locked || !!removalProblem, title: removalProblem, disabledReason: removalProblem, onSelect: deleteOrHideObject,
    },
  ] : [];

  const basicAppearance = presentationComponent && <UiCommonAppearance project={project} component={presentationComponent} edit={editComponent} assetUrl={assetUrl} state={state} onStateChange={fieldStatePicker} includeVisibility={false} />;
  const styleSection = viewComponent && !objectRoot && !stageDisplay && !pageMedia && !inputOnly ? uiInspectorStyleSection(project, controlledInput ?? viewComponent) : undefined;
  const styleKeywords = [...keywords.appearance, styleSection?.title ?? '', ...(plainPanel ? ['背景图 底图'] : [])];
  const withStyleKeywords = (owner: 'visibility' | 'content' | 'interaction', labels: readonly string[]) => styleSection?.owner === owner ? [...labels, ...styleKeywords] : labels;
  const styleFields = component && styleSection && <UiPropertyGroup id="appearance" title={styleSection.title} icon={<Paintbrush size={15} />} searchKeywords={styleKeywords} defaultOpen={isCollection}>
    {plainPanel && <UiChildObjects project={project} component={component} peers={peers} commit={scopedCommit} edit={editComponent} select={selectUi} section="background" assetUrl={assetUrl} />}
    {isCollection ? <>
      <UiCollectionInspector project={project} component={viewComponent!} edit={editComponent} assetUrl={assetUrl} section="appearance" />
      <UiPropertyGroup id="collection-common-appearance" title="条目默认外观" summary="列表共用基础值" searchKeywords="基础 字体 字号 颜色 背景 底图">
        <p className="ui-inspector-source">此列表的条目共用这些基础值；内部部件单独设置的样式优先。</p>
        {basicAppearance}
      </UiPropertyGroup>
    </> : basicAppearance}
    {isControl && <UiPreferenceFields project={project} component={controlledInput ?? component} edit={editComponent} assetUrl={assetUrl} section="appearance" onParameter={onParameter} />}
  </UiPropertyGroup>;
  const iconParts = component && peers.filter(item => item.parentId === component.id && item.templatePart === 'icon');
  const iconLink = iconParts?.length === 1 && iconParts[0].kind === 'image' && <InteractionIconLink template={templateKind === 'imageButton'} navigate={() => {
    changeSearch('', taskKey);
    requestAnimationFrame(() => {
      if (!current()) return;
      const chip = root.current?.querySelector<HTMLButtonElement>('[data-ui-installed-component="icon"] .ui-chip-configure');
      if (templateKind !== 'imageButton' && chip?.getAttribute('aria-pressed') === 'false') chip.click();
      requestAnimationFrame(() => {
        if (!current()) return;
        const heading = root.current?.querySelector<HTMLElement>('[data-ui-inspector-group="image-interaction-icons"]:not([hidden], [hidden] *) > summary');
        heading?.scrollIntoView({ block: 'nearest' }); heading?.focus({ preventScroll: true });
      });
    });
  }} />;
  const interactionGroup = component && <UiPropertyGroup id="interaction" title={component.kind === 'flowchart' ? '整图事件与反馈' : clickReceiver ? '点击与事件' : '交互'} icon={<MousePointer2 size={15} />} summary={controllerLinks.find(({ route }) => route.kind === 'action')?.label ?? uiInspectorInteractionSummary(project, controlledInput ?? component, pageId, false)} searchKeywords={withStyleKeywords('interaction', component.kind === 'button' ? [...keywords.interaction, '二次确认 确认框 提示文字'] : keywords.interaction)} searchChildren={component.kind === 'button' ? 'title' : undefined} defaultOpen={inputOnly}>
    {component.kind === 'button' && iconLink}
    {styleSection?.owner === 'interaction' && styleFields}
    {interaction}
    {attached && component.kind === 'button' && <UiObjectButtonBehaviors project={project} component={component} pageId={pageId} edit={editComponent} />}
  </UiPropertyGroup>;
  const objectLayoutAndDisplay = component && !attached && <>
      {objectRoot && <UiPropertyControlRepairs />}
      <UiLayoutTransformLink project={project} component={component} pageId={pageId} disabled={internalView || status.saving || !canEdit} groupProps={{ id: 'layout', title: '位置与大小', icon: <Box size={15} />, summary: layoutSummary, searchKeywords: objectRoot ? [...keywords.layout, '关联界面变换 变换来源 页面输入'] : keywords.layout, defaultOpen: layoutDefaultOpen }}>{layout}</UiLayoutTransformLink>
      {!objectRoot && !inputOnly && (!logicOnly && offersDisplayState(component) || controllerLinks.length > 0) && <UiPropertyGroup id="visibility" title="显示与透明度" icon={<Eye size={15} />} summary={`${visibleSummary} · ${Math.round((previewComponent?.style?.opacity ?? 1) * 100)}%`} searchKeywords={withStyleKeywords('visibility', [...keywords.visibility, '游戏中显示 运行时显示 显示状态', ...(plainPanel && !objectRoot ? keywords.interaction : [])])} searchChildren={styleSection?.owner === 'visibility' ? 'title' : undefined}>
        <UiInspectorOpacity project={project} component={component} edit={editComponent} />
        {!visibilityDriven && <UiInspectorVisibilityRule project={project} component={component} edit={editComponent} includeToggle={!objectRoot && showComponentSwitches} />}
        {plainPanel && !objectRoot && interaction}
        {styleSection?.owner === 'visibility' && styleFields}
      </UiPropertyGroup>}
      {showArrange && <UiPropertyGroup id="arrange" title="排列子对象" icon={<Layers size={15} />} summary={arrangeSummary} defaultOpen={!!panelToggleState.arrange} searchKeywords="排列子对象 子对象布局 排列方式 自由布局 横向 纵向 子对象间距 内边距 padding">
        <UiLayoutFields project={project} component={component} components={hierarchyPeers} edit={editComponent} select={selectUi} section="arrange" />
      </UiPropertyGroup>}
      {showScroll && <UiPropertyGroup id="scroll" title="裁剪与滚动" icon={<Layers size={15} />} summary={scrollSummary} defaultOpen={!!panelToggleState.scroll} searchKeywords="裁剪与滚动 裁剪超出部分 滚动方向 横向初始位置 纵向初始位置 滚动范围 clip scroll">
        <UiLayoutFields project={project} component={component} components={hierarchyPeers} edit={editComponent} select={selectUi} section="scroll" />
      </UiPropertyGroup>}
      {plainPanel && showRepeat && <UiRepeatFields project={project} component={component} peers={peers} edit={editComponent} commit={scopedCommit} assetUrl={assetUrl} defaultOpen={!!panelToggleState.repeat || hasRepeat} onFocusParent={focusParentField} />}
  </>;
  const prefab = component && <UiPrefabInspector project={project} component={component} pageId={pageId} commit={scopedCommit} onSelect={selectUi} />;
  const inlineObjectCards = component && objectRoot && <UiInlineObjectCards
    project={project}
    root={component}
    peers={peers}
    pageId={pageId}
    inventory={installed}
    memberLabels={memberLabels}
    focusedMemberId={focusedMemberId}
    focusSequence={focusSequence}
    query={rootQuery}
    commit={scopedCommit}
    makeMemberCommit={makeTargetCommit}
    makeMemberEdit={makeTargetEdit}
    disabled={status.saving || !canEdit}
    assetUrl={assetUrl}
    state={state}
    onStateChange={fieldStatePicker}
    onSelect={selectForInspector}
    sourceActions={sourceActions}
    onOpenGraph={pageContext?.onOpenGraph}
    onOpenDefinition={pageContext?.onOpenDefinition}
    onParameter={onParameter}
    onCapabilities={target => setCapabilitiesTargetId(target.id)}
    scriptOptions={scriptOptions}
    onAddScript={attachScript}
    onCreateScript={uiBehaviorCanAttach(component, peers) ? kind => attachDefinition(undefined, kind) : undefined}
    arrangeEnabled={hasArrange || !!panelToggleState.arrange}
    scrollEnabled={hasScroll || !!panelToggleState.scroll}
    repeatEnabled={hasRepeat || !!panelToggleState.repeat}
    onEnableArrange={() => enableObjectPanel('arrange')}
    onEnableScroll={() => enableObjectPanel('scroll')}
    onEnableRepeat={() => enableObjectPanel('repeat')}
    controllerProjection={controllerProjection}
    controllerTitle={controllerTitle}
    previewComponent={pageContext?.previewComponent}
    previewSceneRows={sceneRows}
    navigateFlow={navigateFlow}
    active={!internalView && activeSection === 'component'}
  />;

  return <UiComponentSwitchesContext.Provider value={showComponentSwitches}><UiInspectorProvider taskKey={activeSection === 'page' ? pageTaskKey : currentTaskKey} query={activeSection === 'component' ? query : ''}>
    <div className="ui-inspector" ref={root} data-ui-component-switches={showComponentSwitches || undefined} data-ui-inspector-kind={component?.kind} data-ui-template={templateKind} data-ui-inspector-part={part} data-ui-object-root={objectRoot || undefined} data-ui-object-attachment={component?.objectId} data-ui-focused-member={focusedMemberId} data-ui-flow-view={selectedCandidate?.kind === 'flowchart' ? flowSubview?.kind ?? 'map' : undefined}>
      <div className="ui-inspector-header" ref={header}>
      <div className="ui-inspector-tabs" role="tablist" aria-label="界面属性范围" onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault(); const next = event.key === 'Home' ? component ? 'component' : 'page' : event.key === 'End' ? 'page' : activeSection === 'component' ? 'page' : component ? 'component' : 'page';
        setSection(next); event.currentTarget.querySelector<HTMLButtonElement>(`[data-section="${next}"]`)?.focus();
      }}>
        {(['component', 'page'] as const).map(tab => <button type="button" role="tab" key={tab} data-section={tab} aria-selected={activeSection === tab} tabIndex={activeSection === tab ? 0 : -1} className={activeSection === tab ? 'active' : undefined} disabled={tab === 'component' && !component} onClick={() => setSection(tab)}>{tab === 'component' ? objectRoot ? '对象设置' : '组件设置' : '页面设置'}</button>)}
      </div>
      {activeSection === 'component' && component && internalView && <nav className="ui-inspector-breadcrumb" aria-label="当前编辑对象" data-ui-inspector-breadcrumb tabIndex={-1}>
        {part ? <><button type="button" className="text-button" aria-label="返回整个控件" title={`返回${componentName(selectedCandidate!)}的整体设置`} onClick={leavePart}><ArrowLeft size={14} aria-hidden="true" /><span>{componentName(selectedCandidate!)}</span></button><span aria-hidden="true">›</span><strong>{partName}</strong></> : flowSubview ? <><button type="button" className="text-button" aria-label="返回整张图设置" onClick={() => navigateFlow({ kind: 'map' })}><ArrowLeft size={14} aria-hidden="true" /><span>{componentName(selectedCandidate!)}</span></button><span aria-hidden="true">›</span>{flowSubview.kind !== 'node' && flowNode && <><button type="button" className="text-button" aria-label="返回当前节点内容" onClick={() => navigateFlow({ kind: 'node', nodeId: flowNode.id })}>{flowNode.name}</button><span aria-hidden="true">›</span></>}<strong>{flowTitle}</strong></> : null}
      </nav>}
      </div>
      {activeSection === 'component' ? component ? <>
        <UiPropertyControlProvider project={project} component={component} pageId={pageId} commit={scopedCommit} disabled={internalView || status.saving || !canEdit} onOpenGraph={pageContext?.onOpenGraph} onParameter={onParameter} externallyDriven={controllerProperties}>
        <div className="ui-inspector-selection">
          {internalView ? <>
            <div className="ui-inspector-object"><strong>{part ? partName : flowSubview?.kind === 'preset' ? '节点外观预设' : flowTitle}</strong><span>{flowSubview?.kind === 'preset' ? '整个工程共用' : flowSubview?.kind === 'edge' || flowSubview?.kind === 'call' ? '由真实剧情生成' : flowSubview?.kind === 'group' || flowLocal && (flowSubview?.kind === 'sources' || flowSubview?.kind === 'node') ? '只影响本图' : flowSubview?.kind === 'sources' ? '整个工程共用' : flowSubview?.kind === 'node' ? '剧情入口' : source}</span></div>
            {part && <><Field label="编辑部件"><select aria-label="当前列表部件" value={part} onChange={event => collectionEditing?.select(selectedCandidate!.id, event.target.value as CollectionPart)}>{availableParts.map(value => <option key={value} value={value}>{collectionInspectorPartName(selectedViewComponent!, value)}</option>)}</select></Field><p className="ui-inspector-part-scope" role="note">{collectionInspectorPartScope(selectedViewComponent!, part)}</p></>}
          </> : <>
            <div className="ui-inspector-title-row">
              {objectRoot && <Box className="ui-inspector-object-icon" size={17} aria-hidden="true" />}
              {persistentRoot && <UiActiveCheckbox label="启用对象" checked={(!runtimeOwner || runtimeOwner.enabled !== false) && component.active !== false} disabled={status.saving || !canEdit || !!component.propertyControls?.active}
                onChange={enabled => scopedCommit('切换对象启用', draft => { setGameRuntimeUiActive(draft, component.id, enabled); }, { separate: true })} />}
              {!objectRoot && <UiComponentActiveToggle project={project} component={component} label="启用控件" disabled={status.saving || !canEdit}
                description="启用控件：停用会停止此控件，保留各项设置" edit={editComponent} />}
              <input className="ui-inspector-name-input" aria-label="控件显示名称" maxLength={120} disabled={status.saving || !canEdit} value={component.name ?? ''} placeholder={selectedName} onChange={event => editComponent(target => { target.name = event.target.value || undefined; })} />
              <UiDropdownMenu label="更多设置" items={objectMenuItems} sourceActions={() => sourceActions(component)} propertySources />
            </div>
            {objectRoot && showObjectState && <UiObjectStateFields project={project} component={component} disabled={status.saving || !canEdit} showVisibility={offersDisplayState(component)} visibilitySource={visibilityDriven ? controllerTitle : undefined} edit={editComponent} />}
            <div className="ui-inspector-meta-row">
              {schemeBadge && <span className="ui-meta-chip" title={instance && baseComponent && !localComponent ? `${schemeBadge}。修改后在当前方案保存副本。` : schemeBadge}>{schemeBadge}</span>}
              {owner && <button type="button" className="ui-meta-chip ui-meta-link" disabled={!selectUi} aria-label={attached ? '返回所属对象' : `选择父对象${componentName(owner)}`} onClick={() => selectUi?.(owner.id)}>父级：{componentName(owner)}</button>}
              {lockedBy && <span className="ui-meta-chip ui-meta-warn">已锁定</span>}
              {inactiveSource && <span className="ui-meta-chip ui-meta-warn" title={inactiveSource}>{inactiveSource}</span>}
            </div>
          </>}
          {!internalView && <UiPageControllerLinkNotice links={controllerLinks} title={controllerTitle} onSelect={selectForInspector} omitActions={component.kind === 'button' && !objectRoot} />}
        </div>
        {!internalView && !pageMedia && showPreview && previewScene && <UiInspectorPreview project={project} component={component} scene={previewScene} assetUrl={assetUrl} state={state} onStateChange={changeState} />}
        <div className="ui-inspector-search"><Search size={14} aria-hidden="true" /><input type="search" aria-label="搜索控件属性" placeholder={part ? `搜索${partName}属性` : flowSubview ? `搜索${flowTitle}的属性` : '搜索属性…'} value={query} onChange={event => changeSearch(event.target.value)} />{query && <button type="button" className="icon-button" aria-label="清除属性搜索" onClick={() => changeSearch('')}><X size={13} /></button>}</div>
        {!canEdit && <p className="ui-inspector-source" role="status">{lockedBy ? `“${componentName(lockedBy)}”已锁定，属性仅供查看。请先在左侧对象列表解锁后再编辑。` : '当前方案的控件数量已达上限，暂时不能创建此继承控件的覆盖。'}</p>}
        {notice && <p className="ui-inspector-notice" role="alert">{notice}</p>}
        <fieldset className="ui-inspector-fields" key={identity} disabled={status.saving || !canEdit}>
          <UiInspectorProvider taskKey={taskKey} query={rootQuery}>
          <UiInspectorSearchScope matched={false} active={!internalView}>
          <div className="ui-inspector-view" data-ui-inspector-view="component" data-searching={!!rootQuery.trim()} hidden={internalView} inert={internalView}>
          {objectRoot ? (
            logicOnly ? <>
              {inlineObjectCards}
              {prefab}
              {objectLayoutAndDisplay}
            </> : <>
              {prefab}
              {objectLayoutAndDisplay}
              {inlineObjectCards}
            </>
          ) : <>
            {!pageMedia && objectLayoutAndDisplay}
            {attached && <UiComponentRegionFields project={project} component={component} edit={editComponent} />}
            <section className="ui-inspector-region" data-ui-inspector-region="function" aria-label={`${actualKind}功能`}>
              {prefab}
              {!attached && !viewDriven && <UiComponentShelf project={project} component={component} peers={peers} pageId={pageId} commit={scopedCommit} actualKind={actualKind} disabled={status.saving || !canEdit} assetUrl={assetUrl} state={state} onStateChange={fieldStatePicker} onSelect={selectForInspector} onParameter={onParameter} onOpenGraph={pageContext?.onOpenGraph} onOpenDefinition={pageContext?.onOpenDefinition} onReveal={focusComponentGroup} interactionIconLink={iconLink} scriptOptions={scriptOptions} onAddScript={attachScript} onCreateScript={implementation => attachDefinition(undefined, implementation)} />}
              {stageDisplay && <UiPropertyGroup id="stage-display" title={uiStageDisplayName} icon={<Scan size={15} />} summary={stageDisplay.fit === 'contain' ? '完整显示' : '填充裁切'} searchKeywords="演出 舞台 背景 立绘 显示方式 完整显示 适配 填充 裁切" defaultOpen>
                <p className="ui-object-help">{stageDisplay.source === 'story' ? '来源：当前剧情' : stageDisplayConnected ? '沿用原演出接线' : '原演出接线尚未连接'}</p>
                <Field label="显示方式"><select aria-label="演出显示方式" value={stageDisplay.fit} onChange={event => {
                  const fit = event.currentTarget.value === 'cover' ? 'cover' : 'contain';
                  try { if (scopedCommit('演出显示方式', draft => setUiObjectStageDisplayFit(draft, pageId, component.id, fit), { separate: true }) !== false) setNotice(''); }
                  catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
                }}><option value="contain">完整显示</option><option value="cover">填充裁切</option></select></Field>
              </UiPropertyGroup>}
              {pageMedia && <UiPageMediaFields project={project} component={component} peers={peers} pageId={pageId} edit={editComponent} assetUrl={assetUrl} />}
              {!stageDisplay && !pageMedia && (attached || viewDriven) && !rootQuery.trim() && <UiComponentMenu project={project} options={scriptOptions} disabled={status.saving || !canEdit} onAdd={attachScript} onCreate={implementation => attachDefinition(undefined, implementation)} />}
              {!!component.scriptBehaviors?.length && <UiScriptBehaviors project={project} component={component} peers={peers} pageId={pageId} commit={scopedCommit} disabled={status.saving || !canEdit} onOpenGraph={pageContext?.onOpenDefinition} />}
              {attached && !inputOnly && !stageDisplay && !pageMedia && <UiPropertyGroup id="visibility" title="组件显示" icon={<Eye size={15} />} summary={visibleSummary} searchKeywords={withStyleKeywords('visibility', keywords.visibility)} searchChildren={styleSection?.owner === 'visibility' ? 'title' : undefined}>
                <UiInspectorOpacity project={project} component={component} edit={editComponent} />
                {!visibilityDriven && <UiInspectorVisibilityRule project={project} component={component} edit={editComponent} />}
                {styleSection?.owner === 'visibility' && styleFields}
              </UiPropertyGroup>}
              {!plainPanel && !stageDisplay && !pageMedia && <>
                {component.kind === 'flowchart' ? <UiFlowInspector project={project} component={component} previewComponent={pageContext?.previewComponent} commit={scopedCommit} edit={editComponent} assetUrl={assetUrl} target={{ kind: 'map' }} active={!internalView && activeSection === 'component'} onNavigate={navigateFlow} /> : <>
                  {templateKind ? <UiComponentTemplateInspector project={project} component={component} peers={peers} pageId={pageId} commit={scopedCommit} assetUrl={assetUrl} state={state} onStateChange={fieldStatePicker} disabled={status.saving || !canEdit} onSelect={selectForInspector} onLocateChildren={locateChildren} onOpenGraph={pageContext?.onOpenGraph} onParameter={onParameter} /> : contentTitle && <UiPropertyGroup id="content" title={contentTitle} icon={hasTextSection ? <Type size={15} /> : <List size={15} />} summary={controlledTextSummary ?? uiInspectorContentSummary(project, component)} searchKeywords={withStyleKeywords('content', keywords.content)} searchChildren={hasTextSection || styleSection?.owner === 'content' ? 'title' : undefined} defaultOpen>
                    <UiInspectorContent project={project} component={component.kind === 'image' && attached ? component : presentationComponent!} peers={attached ? presentationPeers : peers} previewRows={sceneRows} state={state} edit={editComponent} commit={scopedCommit} assetUrl={assetUrl} pageId={pageId} onOpenGraph={pageContext?.onOpenGraph} onParameter={onParameter} includeBindings={false} controllerLinks={controllerLinks} controlledInput={controlledInput} />
                    {attached && component.kind === 'image' && <UiObjectInteractionImages project={project} component={component} peers={peers} assetUrl={assetUrl} edit={editComponent} />}
                    {hasTextSection && <UiTextStyleFields project={project} component={presentationComponent!} edit={editComponent} assetUrl={assetUrl} state={state} onStateChange={fieldStatePicker} />}
                    {styleSection?.owner === 'content' && styleFields}
                  </UiPropertyGroup>}
                  {isCollection && <UiPropertyGroup id="collection-layout" title="列表排列" icon={<List size={15} />} summary="行列、间距与浏览方式" searchKeywords={keywords.collectionLayout}>
                    <UiCollectionInspector project={project} component={viewComponent!} edit={editComponent} assetUrl={assetUrl} section="layout" />
                  </UiPropertyGroup>}
                  {styleSection?.owner === 'special' && styleFields}
                </>}
                {interactionGroup}
              </>}
            </section>
          </>}
          {rootQuery.trim() && <p className="ui-inspector-no-matches" role="status">没有匹配的属性，试试“字体”“位置”或“点击”。</p>}
          </div>
          </UiInspectorSearchScope>
          </UiInspectorProvider>
        </fieldset>
        </UiPropertyControlProvider>
        {internalView && <fieldset className="ui-inspector-fields" key={identity + '/part'} disabled={status.saving || !canEdit}>
          {flowSubview && <div className="ui-inspector-view" data-ui-inspector-view="flow" data-searching={searching} key={flowKey}>
            <UiFlowInspector project={project} component={component} previewComponent={pageContext?.previewComponent} commit={flowCommit} edit={editFlow} assetUrl={assetUrl} target={flowSubview} active={activeSection === 'component'} onNavigate={navigateFlow} />
            {query.trim() && <p className="ui-inspector-no-matches" role="status">当前编辑对象没有匹配的属性。返回整张图可查找布局和玩家操作。</p>}
          </div>}
          {part && <div className="ui-inspector-view" data-ui-inspector-view="part" data-searching={searching} key={part}>
            <section className="ui-inspector-region" data-ui-inspector-region="common" aria-label="部件通用属性">
              <h3 className="ui-inspector-region-title">通用属性 <span>当前部件</span></h3>
              <UiPropertyGroup id="part-layout" title="位置与大小" icon={<Box size={15} />} summary={partName} searchKeywords={partKeywords.layout} defaultOpen revealOn={selectedPart?.reveal === 'layout' ? String(collectionEditing?.request) : undefined}>
                <UiCollectionPartInspector project={project} component={viewComponent!} part={part} edit={editPart} assetUrl={assetUrl} section="layout" />
              </UiPropertyGroup>
            </section>
            <section className="ui-inspector-region" data-ui-inspector-region="function" aria-label={`${partName}功能`}>
              <h3 className="ui-inspector-region-title"><span>部件功能</span><strong data-ui-inspector-function-title>{partName}</strong></h3>
              <UiPropertyGroup id="part-appearance" title={`${partName}样式`} icon={<Paintbrush size={15} />} searchKeywords={partKeywords.appearance} defaultOpen revealOn={selectedPart?.reveal === 'appearance' ? String(collectionEditing?.request) : undefined}>
                <UiCollectionPartInspector project={project} component={viewComponent!} part={part} edit={editPart} assetUrl={assetUrl} section="appearance" />
              </UiPropertyGroup>
            </section>
            {query.trim() && <p className="ui-inspector-no-matches" role="status">当前部件没有匹配的属性。可返回整个控件继续查找。</p>}
          </div>}
        </fieldset>}
        {capabilitiesTargetId && capabilityTargets.length > 0 && <UiCapabilitiesDialog project={project} targets={capabilityTargets} initialTargetId={capabilitiesTargetId} onClose={() => setCapabilitiesTargetId(undefined)} />}
        {wiringOwner && <WorkbenchDialog label="页面接线" onCancel={() => setWiring(undefined)}>
          <section className="dialog ui-wiring-dialog">
            <header><h2>页面接线 · {componentName(wiringOwner)}</h2><button type="button" className="icon-button" aria-label="关闭页面接线" onClick={() => setWiring(undefined)}><X size={16} /></button></header>
            <UiPageControllerInspector project={project} component={wiringOwner} peers={peers} pageId={pageId} commit={makeTargetCommit(wiringOwner)}
              disabled={status.saving || !canEdit || [wiringOwner, ...uiAncestors(peers, wiringOwner.id)].some(item => item.editor?.locked)} initialRoute={wiring?.route} compact inDialog
              onRemoved={() => setWiring(undefined)} onSelect={selectUi && (targetId => { setWiring(undefined); selectUi(targetId); })} />
          </section>
        </WorkbenchDialog>}
      </> : <div className="ui-inspector-empty"><Box size={27} /><strong>选择一个对象</strong><p>点击画布或左侧层级，调整对象位置，或选中它的组件编辑内容和交互。</p><button type="button" className="text-button" onClick={() => setSection('page')}>查看页面设置</button></div> : <>
        <fieldset className="ui-inspector-fields" disabled={status.saving}>{pageContext?.settings ?? <div className="ui-inspector-empty"><strong>先选择一个页面</strong><p>在页面设置中管理打开行为、功能组件和页面事件。</p></div>}</fieldset>
        {notice && <p className="ui-inspector-notice" role="alert">{notice}</p>}
        {!!hidden.length && <UiPropertyGroup id="hidden-components" title="本方案隐藏的控件" summary={`${hidden.length} 个`}>
          <p className="ui-inspector-source">恢复显示会同时恢复随它隐藏的子对象。</p>
          {hidden.map(item => <button key={item.id} type="button" className="text-button" disabled={status.saving} onClick={() => {
            try {
              if (commit('恢复隐藏控件', draft => {
                if (draft.id === project.id && draft.ui.activeInstanceId === instance?.id) restoreHiddenUiObject(draft, item.id);
              }, { separate: true }) !== false) setNotice('');
            } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
          }}>恢复显示：{componentName(item)}</button>)}
        </UiPropertyGroup>}
      </>}
    </div>
  </UiInspectorProvider></UiComponentSwitchesContext.Provider>;
}

function UiInspectorGeometry({ project, component, peers, edit, unit, setUnit }: { project: Project; component: UiComponent; peers: UiComponent[]; edit: EditComponent; unit: GeometryUnit; setUnit: (unit: GeometryUnit) => void }) {
  const active = useUiInspectorGroupActive();
  const geometry = useMemo(() => {
    if (!active || unit !== 'pixel') return;
    const snapshots = peers.map(item => uiPropertyControlDesignSnapshot(project, item));
    const hidden = new Set(snapshots.filter(snapshot => snapshot.values.visible === false).map(snapshot => snapshot.component.id));
    return resolveUiLayout(snapshots.map(snapshot => snapshot.component), project, item => !hidden.has(item.id)).get(component.id);
  }, [active, unit, peers, project, component.id]);
  const authoredParent = peers.find(item => item.id === component.parentId);
  const parent = useMemo(() => authoredParent ? uiPropertyControlDesignSnapshot(project, authoredParent).component : undefined, [project, authoredParent]);
  const arranged = !!parent && component.childLayer !== 'background' && uiLayoutValues(parent).flow !== 'absolute';
  const problem = uiLayoutProblem(component);
  const unitLabel = unit === 'pixel' ? 'px' : '%';
  return <div className="ui-inspector-geometry">
    <div className="ui-inspector-unit"><span>{arranged ? '在队列中微调与尺寸' : parent ? component.childLayer === 'background' ? '相对父对象外框' : '相对父内容区' : '相对画面'}</span><select aria-label="位置尺寸单位" value={unit} onChange={event => setUnit(event.target.value as GeometryUnit)}><option value="percent">百分比 %</option><option value="pixel">像素 px</option></select></div>
    <div className={`ui-rect-transform-row${arranged ? ' arranged' : ''}`}>
      {!arranged && <UiAnchorPresetGrid project={project} component={component} edit={edit} />}
      <div className="ui-rect-transform-grid">{(['x', 'y', 'width', 'height'] as const).map(property => {
        const horizontal = property === 'x' || property === 'width';
        const factor = unit === 'percent' ? 100 : (horizontal ? geometry?.basis.width : geometry?.basis.height) ?? 0;
        const label = { x: arranged ? '偏移 X' : 'X', y: arranged ? '偏移 Y' : 'Y', width: 'W', height: 'H' }[property];
        const accessible = { x: arranged ? '横向附加偏移' : '横向位置', y: arranged ? '纵向附加偏移' : '纵向位置', width: '宽度', height: '高度' }[property];
        return <Field key={property} label={label} uiProperty={property} numeric={{ unit: unitLabel }}><NumberInput aria-label={`${accessible} ${unitLabel}`} disabled={!!problem || factor === 0} min={property === 'width' || property === 'height' ? 0 : undefined} step={unit === 'percent' ? .1 : 1} value={Number((component[property] * factor).toFixed(4))} onChange={event => edit(target => { applyUiDesignProperty(project, target, property, Number(event.target.value) / factor); })} /></Field>;
      })}</div>
    </div>
  </div>;
}
