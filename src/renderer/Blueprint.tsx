import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ReactFlow, ReactFlowProvider, Background, Controls, MiniMap, MarkerType, SelectionMode, useNodesInitialized, useReactFlow, type Connection, type OnSelectionChangeParams, type Viewport } from '@xyflow/react';
import { ArrowLeft, ChevronRight, FolderPlus, GitBranch, LayoutGrid, Workflow, LocateFixed, PanelRightClose, PanelRightOpen, ExternalLink, FolderOpen, Ungroup, Pencil, Plus, X } from 'lucide-react';
import { newNode, makeId, targets, type Diagnostic, type NodeKind, type Project } from '../core/model';
import { parameterSuits } from '../core/game-data';
import { addGameFlowStep, createGameFlowStep, connectGameFlowNodes, flowEntry, flowNodeIds, flowSourcePhase, flowStepNodeId, gameFlow, removeGameFlowStep, gameFlowConnectionProblem } from '../core/game-flow-graph';
import type { GameFlowStep } from '../core/game-flow-schema';
import { addNodeToStoryGroup, createStoryGroup, storyGroupIndex, storyGroupNodeId, storySceneNodeId, ungroupStoryGroup } from '../core/story-groups';
import { projectStoryGraph, storyNodeLocation, storyNodeScope, storyScopeBreadcrumbs, storyScopeKey, validStoryScope, type StoryGraphScope, type StoryGraphWire } from '../core/story-graph';
import { nodeNames, removeNodes, type Commit } from './editor';
import { uiStoryPlaybackDeletionProblem } from '../core/ui-story-playback-target';
import { layoutBlueprint } from './blueprint-layout';
import { IconButton } from './components';
import { studioEdgeTypes, type StudioEdge } from './SelectableEdge';
import { useBlueprintEdgeSelection } from './useBlueprintEdgeSelection';
import { BlueprintCanvasSearch, canvasFindShortcut, type CanvasFinder } from './BlueprintCanvasSearch';
import { flowSearchItems } from './BlueprintCanvasIndex';
import { StoryGraphNode, type StoryFlowNode } from './StoryGraphNode';
import { defaultStoryPassageCardSize, type StoryPassageCardSize } from '../core/story-passage-card';
import { GameFlowGraphNode, type GameFlowNode } from './GameFlowNodes';
import { StoryContainerGraphNode, type StoryContainerNode } from './StoryContainerNode';
import { StorySceneFrame, type StorySceneFrameNode } from './StorySceneFrame';
import { bundleStoryWires } from '../core/story-wire-bundles';
import { moveStoryConnection, setStoryConnectionTarget, storyConnectionMoveProblem } from '../core/story-connection-edit';
import { GameFlowModulePicker, GameFlowInspector, type GameFlowFocus } from './GameFlowInspector';
import { StoryGroupDialog, StoryTargetDialog } from './StoryGroupDialog';
import { flowInsertPosition, gameFlowCanvasEdges, gameFlowCanvasNodes, pageFlowCanvas, pageFlowNodeId } from './game-flow-view';
import { PageFlowInspector, pageEventForNode } from './PageFlowInspector';
import { setUiFlowTarget, uiFlowTargetKey, uiFlowTargets } from '../core/ui-page-flow';
import { presentedUiPageId } from '../core/ui-pages';
import { uiAuthoringPages as uiPages } from '../core/ui-page-authoring-visibility';
import { loadStoryPassageCardSizes, readStoryFlowSession, saveStoryFlowSession, saveStoryFlowView, saveStoryPassageCardSizes } from './story-flow-session';
import { flowTransitionSummary, storyTransition, storyTransitionPorts } from '../core/flow-transitions';
import { gameFlowTransition, gameFlowTransitionSupport } from '../core/game-flow-transitions';
import { FlowTransitionInspector, GameFlowInactiveTransitions, StoryInactiveTransitions } from './FlowTransitionInspector';
import { storyWireAtPointer } from './story-wire-hit';
import { useBlueprintPinReconnect } from './useBlueprintPinReconnect';
import { blueprintWireShortcuts } from './blueprint-wire-interaction';
import { reuseStoryCanvasItems, sameStoryContainer, sameStoryNodeProject } from './story-canvas-state';
import '@xyflow/react/dist/style.css';
import './game-flow.css';
import { useViewportMenu } from './useViewportMenu';

type FlowNode = StoryFlowNode | GameFlowNode | StoryContainerNode | StorySceneFrameNode;
const initialNodes: FlowNode[] = [];
const nodeTypes = { story: StoryGraphNode, gameFlow: GameFlowGraphNode, storyContainer: StoryContainerGraphNode, storySceneFrame: StorySceneFrame };
const miniMapNodeColor = (node: FlowNode) => node.selected ? '#1b8a78' : node.type === 'storyContainer' ? '#c5a872' : node.type === 'gameFlow' ? '#9caed2' : '#bacdc8';
const handledGameFlowFocus = new WeakSet<object>();
type PendingFocus = { viewport: Viewport } | { ids?: string[]; overview?: boolean };
function FlowProperties({ external, host, children }: { external?: boolean; host?: HTMLElement | null; children: ReactNode }) {
  return external ? host ? createPortal(children, host) : null : children;
}
export interface BlueprintProps {
  project: Project; sceneId: string; selectedNodeId?: string; selectedLineId?: string; diagnostics: readonly Diagnostic[];
  commit: Commit; select: (id: string, lineId?: string) => void;
  openPassage: (id: string) => void; createSubgraph: (groupId?: string, sceneId?: string, sourceId?: string) => void;
  focus?: GameFlowFocus;
  storyFocus?: { nodeId?: string; sceneId?: string; chapterId?: string; overview?: boolean; request: number };
  storyEditing?: boolean; inspectorHost?: HTMLElement | null;
  openStory?: () => void; openGameFlow?: () => void;
  onStoryScopeChange?: (scope: StoryGraphScope) => void;
  openPage: (id: string, saveMode?: 'save' | 'load', componentId?: string) => void; openBlueprint: (id: string, nodeId?: string) => void;
  preview: (start: 'launch' | 'title') => void; busy?: boolean; storyInspector: (nodeId: string) => ReactNode;
}

export function Blueprint(props: BlueprintProps) {
  return <ReactFlowProvider key={props.project.id}><FlowBlueprint {...props} /></ReactFlowProvider>;
}

function FlowBlueprint({ project, sceneId, selectedNodeId, selectedLineId, diagnostics, commit, select, openPassage, createSubgraph, focus, storyFocus, openPage, openBlueprint, preview, busy, storyInspector, storyEditing, inspectorHost, openStory, openGameFlow, onStoryScopeChange }: BlueprintProps) {
  const [session] = useState(() => readStoryFlowSession(project, storyEditing ? 'editor' : undefined));
  const [requestedScope, setScope] = useState<StoryGraphScope>(() => storyEditing && (session.scope.kind === 'game' || session.scope.kind === 'page') ? { kind: 'content' } : session.scope);
  const scope = useMemo(() => validStoryScope(project, requestedScope), [project.chapters, project.scenes, project.storyGroups, project.ui, requestedScope]);
  const scopeKey = storyScopeKey(scope), scopeRef = useRef(scope); scopeRef.current = scope;
  const index = useMemo(() => storyGroupIndex(project), [project.storyGroups]);
  const [collapsedScenes, setCollapsedScenes] = useState<Set<string>>(() => {
    try { const value = JSON.parse(localStorage.getItem('vns:story-flow-scenes:' + project.id) ?? '[]'); return new Set(Array.isArray(value) ? value.filter(id => typeof id === 'string') : []); } catch { return new Set(); }
  });
  useEffect(() => { try { localStorage.setItem('vns:story-flow-scenes:' + project.id, JSON.stringify([...collapsedScenes])); } catch {} }, [collapsedScenes, project.id]);
  const collapseScene = useCallback((id: string) => setCollapsedScenes(previous => previous.has(id) ? previous : new Set([...previous, id])), []);
  const expandScene = useCallback((id: string) => setCollapsedScenes(previous => { if (!previous.has(id)) return previous; const next = new Set(previous); next.delete(id); return next; }), []);
  const [passageCardSizes, setPassageCardSizes] = useState(() => storyEditing ? loadStoryPassageCardSizes(project.id) : undefined);
  const resizePassageCard = useCallback((id: string, size: StoryPassageCardSize) => {
    setPassageCardSizes(previous => {
      const before = previous?.get(id) ?? defaultStoryPassageCardSize;
      if (before.width === size.width && before.height === size.height) return previous;
      const next = new Map(previous);
      if (size.width === defaultStoryPassageCardSize.width && size.height === defaultStoryPassageCardSize.height) next.delete(id);
      else next.set(id, size);
      return next;
    });
  }, []);
  useEffect(() => { if (passageCardSizes) saveStoryPassageCardSizes(project.id, passageCardSizes); }, [project.id, passageCardSizes]);
  const graph = useMemo(() => projectStoryGraph(project, scope, diagnostics, index, { collapsedSceneIds: collapsedScenes, passageCardSizes }), [project, scope, diagnostics, index, collapsedScenes, passageCardSizes]);
  const graphRef = useRef(graph); graphRef.current = graph;
  const pageCanvas = useMemo(() => scope.kind === 'page' ? pageFlowCanvas(project, scope.pageId) : undefined, [project, scope]);
  const gameNodes = useMemo(() => scope.kind === 'game' ? gameFlowCanvasNodes(project) : pageCanvas?.nodes ?? [], [project, scope.kind, pageCanvas]);
  const containers = useMemo(() => graph.containers.map(card => card.kind === 'content' ? { ...card, position: gameNodes.find(node => node.id === card.id)?.position ?? card.position } : card), [graph.containers, gameNodes]);
  const cards = useMemo(() => new Map(containers.map(card => [card.id, card])), [containers]);
  const { setNodes: setFlowNodes, getNodes, fitView, getViewport, setViewport, screenToFlowPosition } = useReactFlow<FlowNode, StudioEdge>();
  const initialized = useNodesInitialized();
  const [selection, setSelection] = useState<string | undefined>(session.views[scopeKey]?.selectedIds[0]);
  const selectionRef = useRef(selection); selectionRef.current = selection;
  const [selectedIds, setSelectedIds] = useState<string[]>(session.views[scopeKey]?.selectedIds ?? []);
  const [pendingFocus, setPendingFocus] = useState<PendingFocus | undefined>(() => session.views[scopeKey]?.viewport ? { viewport: session.views[scopeKey].viewport! } : { overview: !!storyEditing });
  const finder = useRef<CanvasFinder>(null);
  const [arranging, setArranging] = useState(false), [error, setError] = useState('');
  const [propertiesOpen, setPropertiesOpen] = useState(session.propertiesOpen);
  const [adding, setAdding] = useState<{ kind?: GameFlowStep['kind']; after?: string; x: number; y: number; position: { x: number; y: number } }>();
  const [transitionSource, setTransitionSource] = useState<string>();
  const [routeId, setRouteId] = useState<string>();
  const [additionScene, setAdditionScene] = useState<string>();
  const [groupDialog, setGroupDialog] = useState<{ id?: string; sceneId?: string; nodeIds: string[]; groupIds: string[] }>();
  const [targetDialog, setTargetDialog] = useState<{ options: { id: string; name: string; location: string }[]; choose: (id: string) => void; entryChange?: { previous: string; next: string } }>();
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; nodeId?: string }>();
  const contextMenuRef = useViewportMenu(contextMenu);
  useEffect(() => {
    if (!contextMenu) return;
    // The menu sits outside the canvas and focus can remain in an inspector
    // or return to the window body. Escape closes only this menu, preserving
    // the canvas selection, wherever keyboard focus currently resides.
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return;
      event.preventDefault(); event.stopPropagation(); setContextMenu(undefined);
    };
    document.addEventListener('keydown', close, true);
    return () => document.removeEventListener('keydown', close, true);
  }, [contextMenu]);
  const flowRef = useRef<HTMLDivElement>(null);
  const { selectedEdgeIds, setSelectedEdgeId, setSelectedEdgeIds, onEdgesChange } = useBlueprintEdgeSelection<FlowNode>(scopeKey);
  const selectedEdgeIdsRef = useRef(selectedEdgeIds); selectedEdgeIdsRef.current = selectedEdgeIds;
  // React Flow replays its selection effect when this callback changes. Keep it
  // stable so an old node selection cannot replace a newly created node's ID
  // before that node reaches the canvas store.
  const onSelectionChange = useCallback(({ nodes }: OnSelectionChangeParams<FlowNode, StudioEdge>) => {
    const ids = nodes.map(node => node.id);
    setSelectedIds(previous => previous.join('\0') === ids.join('\0') ? previous : ids);
    if (nodes.length === 1) { setSelection(nodes[0].id); selectionRef.current = nodes[0].id; }
    else if (!nodes.length && selectedEdgeIdsRef.current.size) { selectionRef.current = undefined; setSelection(undefined); }
  }, []);
  const collapseKey = 'vns:collapsed:' + project.id;
  const [collapsed, setCollapsed] = useState<Set<string>>(() => { try { return new Set(JSON.parse(localStorage.getItem(collapseKey) ?? '[]')); } catch { return new Set(); } });
  const toggleCollapse = useCallback((id: string) => setCollapsed(previous => { const next = new Set(previous); next.has(id) ? next.delete(id) : next.add(id); return next; }), []);
  useEffect(() => { try { localStorage.setItem(collapseKey, JSON.stringify([...collapsed])); } catch { /* Optional view preference. */ } }, [collapsed, collapseKey]);

  const captureView = useCallback(() => {
    session.scope = scopeRef.current;
    saveStoryFlowView(session, { viewport: getViewport(), selectedIds: getNodes().filter(node => node.selected).map(node => node.id) });
    saveStoryFlowSession(project.id, session, storyEditing ? 'editor' : undefined);
  }, [session, getViewport, getNodes, project.id, storyEditing]);
  useEffect(() => () => captureView(), [captureView]);
  useEffect(() => { onStoryScopeChange?.(scope); }, [scope, onStoryScopeChange]);
  useEffect(() => { session.propertiesOpen = propertiesOpen; session.selectedStoryId = selectedNodeId; session.selectedLineId = selectedLineId; saveStoryFlowSession(project.id, session, storyEditing ? 'editor' : undefined); }, [propertiesOpen, selectedNodeId, selectedLineId, project.id, session, storyEditing]);
  const navigate = (next: StoryGraphScope, focusId?: string) => {
    if (!storyEditing && next.kind === 'content' && openStory) { captureView(); openStory(); return; }
    if (storyEditing && next.kind === 'game' && openGameFlow) { captureView(); openGameFlow(); return; }
    captureView();
    const valid = validStoryScope(project, next), key = storyScopeKey(valid), saved = session.views[key];
    session.scope = valid; saveStoryFlowSession(project.id, session, storyEditing ? 'editor' : undefined);
    selectionRef.current = focusId ?? saved?.selectedIds[0]; setSelection(selectionRef.current);
    setSelectedIds(focusId ? [focusId] : saved?.selectedIds ?? []);
    const ids = new Set(focusId ? [focusId] : saved?.selectedIds ?? []);
    setFlowNodes(previous => previous.map(node => node.selected === ids.has(node.id) ? node : { ...node, selected: ids.has(node.id) }));
    setSelectedEdgeId(); setTransitionSource(undefined); setContextMenu(undefined); setAdding(undefined);
    setScope(previous => valid.kind !== 'page' && storyScopeKey(previous) === key ? previous : valid);
    setPendingFocus(focusId ? { ids: [focusId] } : saved?.viewport ? { viewport: saved.viewport } : { overview: !!storyEditing });
  };
  const enterPage = (pageId: string) => {
    const path = scope.kind === 'page' ? [...scope.trail ?? [], scope.pageId] : [];
    const existing = path.indexOf(pageId), trail = existing < 0 ? path : path.slice(0, existing);
    navigate({ kind: 'page', pageId, trail }, pageFlowNodeId(pageId));
  };
  const clearNodes = useCallback(() => { selectionRef.current = undefined; setSelection(undefined); setSelectedIds([]); setTransitionSource(undefined); setFlowNodes(previous => previous.map(node => node.selected ? { ...node, selected: false } : node)); }, [setFlowNodes]);
  const inspectEdge = useCallback((id: string) => { clearNodes(); setRouteId(undefined); setSelectedEdgeId(id); setContextMenu(undefined); setPropertiesOpen(true); }, [clearNodes, setSelectedEdgeId]);
  const selectCanvasNode = (id?: string, center = false) => {
    selectionRef.current = id; setSelection(id); setSelectedIds(id ? [id] : []); setSelectedEdgeId(); setTransitionSource(undefined);
    setFlowNodes(previous => previous.map(node => ({ ...node, selected: node.id === id })));
    if (id && center) setPendingFocus({ ids: [id] });
  };
  const clickedNode = useRef<string | undefined>(undefined);
  const editingScope = (id: string) => {
    const destination = storyNodeScope(project, id, index);
    if (!storyEditing || !destination || destination.kind !== 'scene' || destination.groupId) return destination;
    const chapterId = project.scenes.find(scene => scene.id === destination.sceneId)?.chapterId;
    if (chapterId) expandScene(destination.sceneId);
    return chapterId ? { kind: 'chapter', chapterId } as StoryGraphScope : destination;
  };
  const locateStory = (id: string) => {
    const destination = editingScope(id); if (!destination) return;
    clickedNode.current = id; select(id); navigate(destination, id); setPropertiesOpen(true);
  };
  const enterContainer = (id: string) => { const card = cards.get(id); if (card?.kind === 'content' && openStory) openStory(); else if (scope.kind === 'chapter' && card?.kind === 'scene' && card.scope?.kind === 'scene') { expandScene(card.scope.sceneId); setPendingFocus({ ids: [card.id] }); } else if (card?.scope) navigate(card.scope); else if (card?.targetNodeId) locateStory(card.targetNodeId); };
  const enterRef = useRef(enterContainer); enterRef.current = enterContainer;
  const enter = useCallback((id: string) => enterRef.current(id), []);
  const locateRef = useRef(locateStory); locateRef.current = locateStory;
  const followLink = useCallback((id: string) => locateRef.current(id), []);
  const passageActions = useRef({ select, openPassage }); passageActions.current = { select, openPassage };
  const selectLine = useCallback((id: string, lineId?: string) => {
    clickedNode.current = id; passageActions.current.select(id, lineId);
    selectionRef.current = id; setSelection(id); setSelectedIds([id]); setSelectedEdgeId();
    setFlowNodes(previous => previous.map(node => node.selected === (node.id === id) ? node : { ...node, selected: node.id === id }));
  }, [setSelectedEdgeId, setFlowNodes]);
  const openDetails = useCallback((id: string) => passageActions.current.openPassage(id), []);
  const sceneNavigation = useRef((id: string) => navigate({ kind: 'scene', sceneId: id }));
  sceneNavigation.current = (id: string) => navigate({ kind: 'scene', sceneId: id });
  const enterScene = useCallback((id: string) => sceneNavigation.current(id), []);
  const previousScope = useRef<string | undefined>(undefined);
  useEffect(() => {
    const changing = previousScope.current !== scopeKey;
    const restored = new Set(selectionRef.current ? [selectionRef.current] : session.views[scopeKey]?.selectedIds ?? []);
    previousScope.current = scopeKey;
    const issueCounts = new Map<string, number>();
    for (const issue of diagnostics) if (issue.nodeId) issueCounts.set(issue.nodeId, (issueCounts.get(issue.nodeId) ?? 0) + 1);
    const mounted = new Set([...(flowRef.current?.querySelectorAll('.react-flow__node') ?? [])].map(element => element.getAttribute('data-id')));
    setFlowNodes(previous => {
      const before = new Map(previous.map(node => [node.id, node]));
      const isSelected = (id: string) => changing ? id === selectionRef.current || restored.has(id) : before.get(id)?.selected ?? id === selectionRef.current;
      const story: StoryFlowNode[] = graph.stories.map(node => {
        const previous = before.get(node.id);
        const position = graph.viewPositions.get(node.id) ?? { x: node.x, y: node.y };
        const sameProject = previous?.type === 'story' && sameStoryNodeProject(previous.data.project, project, node);
        const passageSize = storyEditing && node.kind === 'passage' ? passageCardSizes?.get(node.id) ?? defaultStoryPassageCardSize : undefined;
        const keepMeasurement = previous?.type === 'story' && (!pendingFocus && mounted.has(node.id) && previous.position.x === position.x && previous.position.y === position.y
          || previous.data.story === node && previous.data.collapsed === collapsed.has(node.id) && sameProject);
        if (previous?.type === 'story' && sameProject && previous.data.story === node && previous.position.x === position.x && previous.position.y === position.y
          && previous.selected === isSelected(node.id) && previous.dragHandle === (storyEditing && node.kind === 'passage' ? '.graph-node-title' : undefined)
          && previous.data.issueCount === issueCounts.get(node.id) && previous.data.collapsed === collapsed.has(node.id)
          && previous.data.toggleCollapse === toggleCollapse && previous.data.openLinkedNode === followLink && previous.data.commit === (storyEditing ? commit : undefined)
          && previous.data.selectedLineId === (selectedNodeId === node.id ? selectedLineId : undefined) && previous.data.selectLine === selectLine && previous.data.openDetails === openDetails
          && previous.data.passageSize === passageSize && previous.data.resizePassageCard === resizePassageCard) return previous;
        return {
          ...previous, measured: keepMeasurement ? previous.measured : undefined, id: node.id, type: 'story', position, selected: isSelected(node.id),
          dragHandle: storyEditing && node.kind === 'passage' ? '.graph-node-title' : undefined,
          deletable: node.id !== project.entryId && node.kind !== 'start', ariaLabel: '剧情节点：' + node.name,
          data: { story: node, project, issueCount: issueCounts.get(node.id), collapsed: collapsed.has(node.id), toggleCollapse, openLinkedNode: followLink,
            commit: storyEditing ? commit : undefined, selectedLineId: selectedNodeId === node.id ? selectedLineId : undefined, selectLine, openDetails, passageSize, resizePassageCard },
      }; });
      const lifecycle: GameFlowNode[] = gameNodes.filter(node => node.kind !== 'storyPortal').map(node => ({
        ...before.get(node.id), id: node.id, type: 'gameFlow', position: node.position, selected: isSelected(node.id), deletable: !!node.step,
        ariaLabel: '流程节点：' + node.name,
        data: { flow: node, collapsed: collapsed.has(node.id), toggleCollapse, invalid: diagnostics.some(issue => issue.severity === 'error' && issue.gameFlow?.phase === node.phase && issue.gameFlow?.stepId === node.step?.id) },
      }));
      const groups: StoryContainerNode[] = containers.map(card => {
        const previous = before.get(card.id);
        const unchanged = previous?.type === 'storyContainer' && sameStoryContainer(previous.data.container, card);
        const keepMeasurement = previous?.type === 'storyContainer' && (unchanged || !pendingFocus && mounted.has(card.id) && previous.position.x === card.position.x && previous.position.y === card.position.y);
        if (unchanged && previous.selected === isSelected(card.id) && previous.data.enter === enter) return previous;
        return {
          ...(previous?.type === 'storyContainer' ? previous : undefined), measured: keepMeasurement ? previous.measured : undefined,
          id: card.id, type: 'storyContainer', position: card.position, selected: isSelected(card.id), deletable: false,
          draggable: true, ariaLabel: (card.kind === 'group' ? '剧情组：' : '内容节点：') + card.name,
          data: { container: card, enter },
      }; });
      const frames: StorySceneFrameNode[] = graph.sceneFrames.map(frame => {
        const previous = before.get(frame.id);
        const unchanged = previous?.type === 'storySceneFrame' && previous.width === frame.width && previous.height === frame.height
          && previous.position.x === frame.position.x && previous.position.y === frame.position.y && previous.data.sceneId === frame.sceneId
          && previous.data.name === frame.name && previous.data.collapse === collapseScene && previous.data.enter === enterScene;
        if (unchanged) return previous;
        return {
          ...(previous?.type === 'storySceneFrame' ? previous : undefined),
          measured: previous?.type === 'storySceneFrame' && previous.width === frame.width && previous.height === frame.height ? previous.measured : undefined,
          id: frame.id, type: 'storySceneFrame', position: frame.position, width: frame.width, height: frame.height,
          style: { width: frame.width, height: frame.height, pointerEvents: 'none' }, zIndex: -1,
          selectable: false, deletable: false, draggable: true, dragHandle: '.story-scene-frame-title',
          data: { sceneId: frame.sceneId, name: frame.name, collapse: collapseScene, enter: enterScene },
        };
      });
      return [...frames, ...story, ...lifecycle, ...groups];
    });
  }, [graph, gameNodes, containers, project, scopeKey, session, diagnostics, collapsed, setFlowNodes, toggleCollapse, followLink, enter, storyEditing, commit, selectedNodeId, selectedLineId, selectLine, openDetails, collapseScene, enterScene, pendingFocus, passageCardSizes, resizePassageCard]);
  const previousExternal = useRef({ nodeId: selectedNodeId, sceneId });
  useEffect(() => {
    const previous = previousExternal.current; previousExternal.current = { nodeId: selectedNodeId, sceneId };
    if (storyFocus && !handledGameFlowFocus.has(storyFocus) && (storyFocus.nodeId || storyFocus.sceneId || storyFocus.chapterId || storyFocus.overview)) { clickedNode.current = undefined; return; }
    if (clickedNode.current === selectedNodeId) { clickedNode.current = undefined; return; }
    // The app chooses a surviving node after deletion. That fallback must not
    // pull an author out of the group where they are working.
    if (previous.nodeId && !project.nodes.some(node => node.id === previous.nodeId) && previous.sceneId === sceneId) return;
    if (previous.nodeId !== selectedNodeId || previous.sceneId !== sceneId) {
      if (selectedNodeId) { const destination = editingScope(selectedNodeId); if (destination) navigate(destination, selectedNodeId); }
      else if (previous.sceneId !== sceneId) navigate({ kind: 'scene', sceneId });
    }
  }, [selectedNodeId, sceneId]);
  useEffect(() => {
    if (!focus || handledGameFlowFocus.has(focus)) return;
    handledGameFlowFocus.add(focus);
    navigate({ kind: 'game' }, focus.stepId ? flowStepNodeId(focus.stepId) : flowEntry[focus.phase]); setPropertiesOpen(true);
  }, [focus]);
  useEffect(() => {
    if (!storyFocus || handledGameFlowFocus.has(storyFocus)) return;
    handledGameFlowFocus.add(storyFocus);
    if (storyFocus.nodeId) { const destination = editingScope(storyFocus.nodeId); if (destination) navigate(destination, storyFocus.nodeId); }
    else if (storyFocus.chapterId) navigate({ kind: 'chapter', chapterId: storyFocus.chapterId });
    else if (storyFocus.overview) navigate({ kind: 'content' });
    else if (storyFocus.sceneId) {
      const scene = project.scenes.find(scene => scene.id === storyFocus.sceneId);
      if (storyEditing && scene) { expandScene(scene.id); navigate({ kind: 'chapter', chapterId: scene.chapterId }, storySceneNodeId(scene.id)); }
      else navigate({ kind: 'scene', sceneId: storyFocus.sceneId });
    }
  }, [storyFocus]);
  useEffect(() => {
    if (!initialized || !pendingFocus) return;
    const nodes = getNodes();
    if (nodes.some(node => !node.hidden && (node.measured?.width === undefined || node.measured?.height === undefined))) return;
    if ('ids' in pendingFocus && pendingFocus.ids?.some(id => !nodes.some(node => node.id === id))) return;
    const frame = requestAnimationFrame(() => {
      if ('viewport' in pendingFocus) void setViewport(pendingFocus.viewport);
      else {
        if (pendingFocus.ids?.length) {
          const ids = new Set(pendingFocus.ids);
          setFlowNodes(previous => previous.map(node => node.selected === ids.has(node.id) ? node : { ...node, selected: ids.has(node.id) }));
          selectionRef.current = pendingFocus.ids[0]; setSelection(pendingFocus.ids[0]); setSelectedIds(pendingFocus.ids);
        }
        void fitView({ nodes: pendingFocus.ids?.map(id => ({ id })), padding: pendingFocus.ids ? .65 : .15, minZoom: pendingFocus.overview ? .16 : .65, maxZoom: 1, duration: 160 });
      }
      setPendingFocus(undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [initialized, pendingFocus, fitView, setViewport, setFlowNodes, getNodes, scopeKey, graph, gameNodes]);
  const [spacePan, setSpacePan] = useState(true);
  useEffect(() => {
    const track = (event: FocusEvent) => { const target = (event.type === 'focusout' ? event.relatedTarget : event.target) as Node | null; setSpacePan(!target || !!flowRef.current?.contains(target) && !(target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable="true"]'))); };
    document.addEventListener('focusin', track); document.addEventListener('focusout', track);
    return () => { document.removeEventListener('focusin', track); document.removeEventListener('focusout', track); };
  }, []);
  const attempt = (action: () => void) => { try { action(); setError(''); } catch (error) { setError(error instanceof Error ? error.message : String(error)); } };
  const disconnectInDraft = (draft: Project, edge: StudioEdge) => {
    if (edge.data?.readonly) return;
    if (edge.data?.pageEvent) setUiFlowTarget(draft, edge.data.pageEvent.pageId, edge.data.pageEvent.eventId);
    else if (edge.data?.storySource) setStoryConnectionTarget(draft, edge.data.storySource, edge.data.storyPort!);
    else if (flowSourcePhase(draft, edge.source)) connectGameFlowNodes(draft, edge.source);
  };
  const renderedEdges = useRef<StudioEdge[]>([]);
  const edges: StudioEdge[] = useMemo(() => {
    const raw: (StoryGraphWire & { routes?: StoryGraphWire[]; gameFlowSource?: string; pageEvent?: { pageId: string; eventId: string } })[] = scope.kind === 'game' || scope.kind === 'page' ? (pageCanvas?.edges ?? gameFlowCanvasEdges(project)).map(edge => ({ ...edge, caption: edge.caption ?? '', targetHandle: edge.targetHandle ?? 'in' })) : scope.kind === 'content' ? bundleStoryWires(graph.wires) : graph.wires;
    const stories = new Map(project.nodes.map(node => [node.id, node]));
    const rendered: StudioEdge[] = raw.map((edge, edgeIndex) => {
      const selected = selectedEdgeIds.has(edge.id), color = selected ? '#bd8331' : edge.readonly ? '#899bb1' : scope.kind === 'game' ? '#859fcc' : '#65a99d';
      const source = edge.storySource ? stories.get(edge.storySource) : undefined;
      const flowSource = edge.gameFlowSource;
      const configured = flowSource ? gameFlowTransition(project, flowSource) : source && edge.storyPort ? storyTransition(source, edge.storyPort) : undefined;
      const supported = flowSource ? gameFlowTransitionSupport(project, flowSource, edge.sourceHandle).supported : source && storyTransitionPorts(source, project).some(item => item.port === edge.storyPort);
      const transition = configured && !edge.readonly && supported ? configured : undefined;
      return { ...edge, type: 'studio', selected, reconnectable: edge.readonly ? false : edge.pageEvent ? 'target' : true, deletable: !edge.readonly,
        ariaLabel: '连线：' + edge.label, markerEnd: { type: MarkerType.ArrowClosed, color, width: 16, height: 16 },
        data: { label: edge.label, caption: edge.caption, readonly: edge.readonly, storyRoutes: edge.routes,
          transitionLabel: transition ? flowTransitionSummary(transition) : undefined, inspectTransition: inspectEdge,
          routeReturns: true, returnLane: edgeIndex % 3,
          storySource: edge.storySource, storyPort: edge.storyPort, storyTarget: edge.storyTarget, gameFlowSource: flowSource, pageEvent: edge.pageEvent },
        style: { stroke: color, strokeWidth: selected ? 3 : 2, strokeDasharray: edge.readonly ? '6 4' : undefined },
      };
    });
    // Shared endpoints must reconnect the selected wire. Paint it after its
    // siblings without elevating it above node controls or transition labels.
    // Keep routing lanes based on the original order so selection never bends a wire.
    const next = reuseStoryCanvasItems(renderedEdges.current, [...rendered.filter(edge => !edge.selected), ...rendered.filter(edge => edge.selected)]);
    if (next.length === renderedEdges.current.length && next.every((edge, index) => edge === renderedEdges.current[index])) return renderedEdges.current;
    renderedEdges.current = next;
    return next;
  }, [scope.kind, project, graph.wires, pageCanvas, selectedEdgeIds, inspectEdge]);
  useEffect(() => {
    const routeOwner = routeId && selectedEdgeIds.size && !selectedIds.length ? edges.find(edge => edge.id === routeId || edge.data?.storyRoutes?.some(route => route.id === routeId)) : undefined;
    setSelectedEdgeIds(new Set(routeOwner ? [routeOwner.id] : [...selectedEdgeIds].filter(id => edges.some(edge => edge.id === id))));
  }, [edges, routeId, selectedIds.length, selectedEdgeIds, setSelectedEdgeIds]);
  const connectFlow = (source: string, target?: string) => attempt(() => commit('连接流程节点', draft => connectGameFlowNodes(draft, source, target), { separate: true }));
  const resolveConnection = (connection: Connection, oldEdge?: StudioEdge) => {
    const sourceCard = cards.get(connection.source), targetCard = cards.get(connection.target);
    const output = sourceCard?.outputs.find(port => port.id === connection.sourceHandle), input = targetCard?.inputs.find(port => port.id === connection.targetHandle);
    const previousSource = oldEdge?.source === connection.source && oldEdge.sourceHandle === connection.sourceHandle ? oldEdge.data?.storySource : undefined;
    const source = output?.nodeId ?? (project.nodes.some(node => node.id === connection.source) ? connection.source : previousSource);
    const port = output?.port ?? (source === connection.source ? connection.sourceHandle : oldEdge?.data?.storyPort);
    const target = input?.nodeId ?? targetCard?.targetNodeId ?? (project.nodes.some(node => node.id === connection.target) ? connection.target : undefined);
    return { source, port, target, targetCard, input, output };
  };
  const connectionProblem = (connection: Connection, oldEdge?: StudioEdge) => {
    const event = pageEventForNode(project, gameNodes, connection.source, connection.sourceHandle);
    if (event) {
      if (!event.editable) return event.problem;
      if (oldEdge && (oldEdge.source !== connection.source || oldEdge.sourceHandle !== connection.sourceHandle)) return '请保留原按钮出口，只改接它的目标。';
      const target = gameNodes.find(node => node.id === connection.target)?.target;
      return target && uiFlowTargets(project, event.pageId).some(item => uiFlowTargetKey(item) === uiFlowTargetKey(target)) ? undefined : '请选择页面或系统操作；页面关闭后的顺序在调用位置设置。';
    }
    if (scope.kind === 'page') return '请选择本页的可编辑按钮出口。';
    if (scope.kind === 'game') return connection.sourceHandle !== 'next' ? '此出口由对应事件触发。' : gameFlowConnectionProblem(project, connection.source, connection.target, oldEdge?.source);
    const { source, port, target, targetCard, input, output } = resolveConnection(connection, oldEdge);
    const node = project.nodes.find(node => node.id === source);
    if (output?.readonly && !(oldEdge && oldEdge.source === connection.source && oldEdge.sourceHandle === connection.sourceHandle) || input?.readonly && !targetCard?.targetNodeId || !node || !port || !targets(node).some(item => item.port === port)) return '请选择可编辑的剧情出口。';
    if (oldEdge?.data?.storySource && oldEdge.data.storyPort) {
      const problem = storyConnectionMoveProblem(project,
        { sourceId: oldEdge.data.storySource, port: oldEdge.data.storyPort, targetId: oldEdge.data.storyTarget },
        { sourceId: node.id, port, targetId: target });
      if (problem) return problem;
    }
    if (targetCard && input?.id === 'choose') return [...targetCard.nodeIds].some(id => project.nodes.some(node => node.id === id && node.kind !== 'start')) ? undefined : '剧情组内还没有可用入口。';
    if (!target || !project.nodes.some(node => node.id === target && node.kind !== 'start')) return '请选择组内的具体剧情入口。';
  };
  const connectCanvas = (connection: Connection, oldEdge?: StudioEdge) => attempt(() => {
    if (oldEdge?.data?.readonly) throw new Error('此连线由运行时决定，不能改接。');
    const problem = connectionProblem(connection, oldEdge); if (problem) throw new Error(problem);
    const event = pageEventForNode(project, gameNodes, connection.source, connection.sourceHandle);
    if (event) {
      const target = gameNodes.find(node => node.id === connection.target)?.target;
      commit('改接按钮事件', draft => setUiFlowTarget(draft, event.pageId, event.id, target), { separate: true }); return;
    }
    if (scope.kind === 'game') {
      commit(oldEdge ? '改接流程连线' : '连接流程节点', draft => connectGameFlowNodes(draft, connection.source, connection.target, oldEdge?.source), { separate: true }); return;
    }
    const resolved = resolveConnection(connection, oldEdge);
    const apply = (target: string) => {
      commit(oldEdge ? '改接剧情连线' : '连接剧情节点', draft => {
        if (!draft.nodes.some(node => node.id === target && node.kind !== 'start')) throw new Error('入口节点已不存在。');
        if (oldEdge?.data?.storySource && oldEdge.data.storyPort) moveStoryConnection(draft,
          { sourceId: oldEdge.data.storySource, port: oldEdge.data.storyPort, targetId: oldEdge.data.storyTarget },
          { sourceId: resolved.source!, port: resolved.port!, targetId: target });
        else setStoryConnectionTarget(draft, resolved.source!, resolved.port!, target);
      }, { separate: true }); setTargetDialog(undefined); setRouteId(resolved.source + ':' + resolved.port); setSelectedEdgeId(resolved.source + ':' + resolved.port);
    };
    if (resolved.input?.id === 'choose' && resolved.targetCard) setTargetDialog({ options: project.nodes.filter(node => resolved.targetCard!.nodeIds.has(node.id) && node.kind !== 'start').map(node => ({ id: node.id, name: node.name, location: storyNodeLocation(project, node.id, index) })), choose: apply });
    else apply(resolved.target!);
  });
  const pinReconnect = useBlueprintPinReconnect({
    scopeKey, canvas: flowRef, edges, notify: setError, reconnect: (edge, connection) => connectCanvas(connection, edge),
    disconnect: removed => attempt(() => {
      commit('断开流程连线', draft => { for (const edge of removed) disconnectInDraft(draft, edge); }, { separate: true });
      const ids = new Set(removed.map(edge => edge.id));
      setSelectedEdgeIds(new Set([...selectedEdgeIds].filter(id => !ids.has(id))));
    }),
  });
  const preservePositions = (draft: Project) => {
    const positions = (draft.gameFlow ??= gameFlow(draft)).positions ??= {};
    for (const node of getNodes()) if (node.type === 'gameFlow' || node.type === 'storySceneFrame' || node.type === 'storyContainer' && node.data.container.kind !== 'group') {
      const offset = graph.positionOffsets.get(node.id) ?? { x: 0, y: 0 };
      positions[node.id] = { x: node.position.x - offset.x, y: node.position.y - offset.y };
    }
  };
  const moveItems = (draft: Project, items: { id: string; position: { x: number; y: number } }[]) => {
    preservePositions(draft);
    for (const item of items) {
      const story = draft.nodes.find(node => node.id === item.id), groupId = cards.get(item.id)?.groupId;
      const group = draft.storyGroups?.find(group => group.id === groupId);
      const offset = graph.positionOffsets.get(item.id) ?? { x: 0, y: 0 };
      if (story) { story.x = item.position.x - offset.x; story.y = item.position.y - offset.y; }
      else if (group) { group.x = item.position.x - offset.x; group.y = item.position.y - offset.y; }
      else draft.gameFlow!.positions![item.id] = { x: item.position.x - offset.x, y: item.position.y - offset.y };
    }
  };
  const movingScene = useRef<{ id: string; origin: { x: number; y: number }; children: Map<string, { x: number; y: number }> } | undefined>(undefined);
  const beginMove = (node: FlowNode) => {
    if (node.type !== 'storySceneFrame') { movingScene.current = undefined; return; }
    const children = getNodes().filter(item => item.type === 'story' && item.data.story.sceneId === node.data.sceneId
      || item.type === 'storyContainer' && item.data.container.kind === 'group' && item.data.container.sceneId === node.data.sceneId);
    movingScene.current = { id: node.id, origin: { ...node.position }, children: new Map(children.map(item => [item.id, { ...item.position }])) };
  };
  const previewMove = (node: FlowNode) => {
    const moving = movingScene.current;
    if (!moving || moving.id !== node.id) return;
    const offset = { x: node.position.x - moving.origin.x, y: node.position.y - moving.origin.y };
    setFlowNodes(previous => previous.map(item => {
      const position = moving.children.get(item.id);
      return position ? { ...item, position: { x: position.x + offset.x, y: position.y + offset.y } } : item;
    }));
  };
  const arrange = async () => {
    if (arranging) return;
    setArranging(true); setError(''); const requested = scopeKey;
    try {
      const nodes = getNodes(), changes: { id: string; position: { x: number; y: number } }[] = [];
      const positionsBefore = JSON.stringify(nodes.map(node => [node.id, node.position.x, node.position.y]));
      const layout = (items: FlowNode[]) => {
        const ids = new Set(items.map(node => node.id));
        return layoutBlueprint({ id: 'root', layoutOptions: { 'elk.algorithm': 'layered', 'elk.direction': 'RIGHT', 'elk.spacing.nodeNode': '70', 'elk.layered.spacing.nodeNodeBetweenLayers': '100' },
          children: items.map(node => ({ id: node.id, width: node.measured?.width ?? 280, height: node.measured?.height ?? 210 })),
          edges: edges.filter(edge => ids.has(edge.source) && ids.has(edge.target) && (cards.get(edge.target)?.kind === 'return' || !['returnTitle', 'returnCall', 'cancel'].includes(edge.data?.storyPort ?? edge.sourceHandle ?? ''))).map(edge => ({ id: edge.id, sources: [edge.source], targets: [edge.target] })),
        });
      };
      if (scope.kind === 'chapter') {
        const batches = await Promise.all(project.scenes.filter(scene => scene.chapterId === scope.chapterId).map(async scene => ({ scene, result: await layout(nodes.filter(node => node.type === 'story' && node.data.story.sceneId === scene.id || node.type === 'storyContainer' && node.data.container.kind === 'group' && node.data.container.scope?.kind === 'scene' && node.data.container.scope.sceneId === scene.id)) })));
        const arranged: Project = { ...project, nodes: project.nodes.map(node => ({ ...node })), storyGroups: project.storyGroups?.map(group => ({ ...group })) };
        for (const { result } of batches) {
          const children = result.children ?? [], left = children.length ? Math.min(...children.map(node => node.x ?? 0)) : 0, first = children.length ? Math.min(...children.map(node => node.y ?? 0)) : 0;
          for (const node of children) {
            const offset = graph.positionOffsets.get(node.id) ?? { x: 0, y: 0 };
            const local = { x: (node.x ?? 0) - left, y: (node.y ?? 0) - first };
            const story = arranged.nodes.find(item => item.id === node.id), group = arranged.storyGroups?.find(item => storyGroupNodeId(item.id) === node.id);
            if (story) Object.assign(story, local);
            else if (group) Object.assign(group, local);
            changes.push({ id: node.id, position: { x: local.x + offset.x, y: local.y + offset.y } });
          }
        }
        const expanded = projectStoryGraph(arranged, scope, [], undefined, { passageCardSizes });
        let top = 100, width = 500;
        for (const frame of expanded.sceneFrames) {
          const previousOffset = graph.positionOffsets.get(frame.id) ?? { x: 0, y: 0 }, nextOffset = expanded.positionOffsets.get(frame.id) ?? { x: 0, y: 0 };
          changes.push({ id: frame.id, position: { x: 80 - nextOffset.x + previousOffset.x, y: top - nextOffset.y + previousOffset.y } });
          top += frame.height + 100;
          width = Math.max(width, frame.width + 80);
        }
        let inputs = 0, outputs = 0;
        for (const card of containers) if (!['chapter', 'scene', 'group', 'content'].includes(card.kind)) {
          const incoming = card.kind === 'input';
          changes.push({ id: card.id, position: { x: incoming ? -270 : width + 240, y: 100 + (incoming ? inputs++ : outputs++) * 180 } });
        }
      } else {
        const result = await layout(nodes);
        changes.push(...(result.children ?? []).map(node => ({ id: node.id, position: { x: node.x ?? 0, y: node.y ?? 0 } })));
      }
      if (storyScopeKey(scopeRef.current) !== requested) return;
      if (graphRef.current !== graph || positionsBefore !== JSON.stringify(getNodes().map(node => [node.id, node.position.x, node.position.y]))) { setError('画布已经变化，请重新整理布局。'); return; }
      commit('整理当前流程布局', draft => moveItems(draft, changes), { separate: true });
      setPendingFocus({ overview: true });
    } catch { setError('整理布局未完成，请稍后重试。'); } finally { setArranging(false); }
  };
  const groupSelection = () => {
    if (scope.kind !== 'scene' && scope.kind !== 'chapter') return;
    const selected = getNodes().filter(node => node.selected);
    if (!selected.length || selected.some(node => node.type !== 'story' && !(node.type === 'storyContainer' && node.data.container.kind === 'group'))) { setError('请框选当前层级的剧情节点或剧情组。'); return; }
    const scenes = new Set(selected.map(node => node.type === 'story' ? node.data.story.sceneId : node.type === 'storyContainer' && node.data.container.scope?.kind === 'scene' ? node.data.container.scope.sceneId : undefined));
    if (scenes.size !== 1 || scenes.has(undefined)) { setError('一个剧情组需要位于同一个小章节内。'); return; }
    setGroupDialog({ sceneId: [...scenes][0], nodeIds: selected.filter(node => node.type === 'story').map(node => node.id), groupIds: selected.flatMap(node => node.type === 'storyContainer' && node.data.container.groupId ? [node.data.container.groupId] : []) }); setContextMenu(undefined);
  };
  const ungroup = (id: string) => attempt(() => {
    const group = index.groups.get(id); if (!group) return;
    commit('解组剧情组', draft => ungroupStoryGroup(draft, id), { separate: true }); setContextMenu(undefined); selectCanvasNode();
    if (scope.kind === 'scene' && scope.groupId === id) navigate({ kind: 'scene', sceneId: group.sceneId, groupId: group.parentId });
  });
  const pendingCreated = useRef<string | undefined>(undefined);
  useEffect(() => { if (pendingCreated.current && project.nodes.some(node => node.id === pendingCreated.current)) { const id = pendingCreated.current; pendingCreated.current = undefined; clickedNode.current = id; select(id); selectCanvasNode(id, true); } }, [project.nodes]);
  const addStory = (kind: NodeKind) => attempt(() => {
    if (!targetSceneId) throw new Error('请先添加或选择要编辑的小章节。');
    const node = kind === 'chapterTitle' ? { ...newNode('passage', targetSceneId), kind: 'passage' as const, name: '独立演出', lines: [{ id: makeId('line'), text: '', silent: true, actions: [] }] } : newNode(kind, targetSceneId, project.variables.find(variable => parameterSuits(variable, kind === 'set' ? 'write' : 'read'))?.id);
    const localNodes = getNodes().filter(item => item.type === 'story' && item.data.story.sceneId === targetSceneId || item.type === 'storyContainer' && item.data.container.kind === 'group' && item.data.container.scope?.kind === 'scene' && item.data.container.scope.sceneId === targetSceneId).map(item => {
      const offset = graph.positionOffsets.get(item.id) ?? { x: 0, y: 0 }; return { ...item, position: { x: item.position.x - offset.x, y: item.position.y - offset.y } };
    });
    const at = flowInsertPosition(localNodes, selection ?? ''); node.x = at.x; node.y = at.y;
    const accepted = commit('添加剧情节点', draft => { draft.nodes.push(node); addNodeToStoryGroup(draft, node.id, scope.kind === 'scene' ? scope.groupId : undefined); }, { separate: true });
    if (accepted !== false) { expandScene(targetSceneId); pendingCreated.current = node.id; }
  });
  const openNode = (node: FlowNode) => {
    captureView();
    if (node.type === 'storySceneFrame') navigate({ kind: 'scene', sceneId: node.data.sceneId });
    else if (node.type === 'storyContainer') enterContainer(node.id);
    else if (node.type === 'story') openPassage(node.id);
    else { const flow = node.data.flow; if (flow.step?.kind === 'page') enterPage(presentedUiPageId(project, flow.step.pageId)); else if (flow.step?.kind === 'blueprint') openBlueprint(flow.step.graphId); else if (flow.kind === 'pageEvents' && flow.pageId) openPage(flow.pageId, flow.pageId === 'ui:save' ? 'load' : undefined); else if (flow.pageId) enterPage(flow.pageId); else if (flow.target?.kind === 'logic') openBlueprint(flow.target.graphId, flow.target.nodeId); else if (flow.target?.kind === 'story') locateStory(flow.target.nodeId); }
  };
  const crumbs = storyScopeBreadcrumbs(project, scope, index, !!storyEditing).filter(crumb => !storyEditing || crumb.scope.kind !== 'game'), selectedCard = cards.get(selection ?? ''), selectedGame = gameNodes.find(node => node.id === selection && node.kind !== 'storyPortal');
  const chapterScenes = scope.kind === 'chapter' ? project.scenes.filter(scene => scene.chapterId === scope.chapterId) : [];
  const targetSceneId = scope.kind === 'scene' ? scope.sceneId : chapterScenes.find(scene => scene.id === additionScene)?.id ?? chapterScenes.find(scene => scene.id === project.nodes.find(node => node.id === selection)?.sceneId)?.id ?? chapterScenes[0]?.id;
  const selectedStory = graph.stories.find(node => node.id === selection);
  const selectedEdges = selectedIds.length ? [] : edges.filter(edge => selectedEdgeIds.has(edge.id));
  const selectedCanvasEdge = selectedEdges.length === 1 ? selectedEdges[0] : undefined;
  const routeOptions = selectedCanvasEdge?.data?.storyRoutes;
  const selectedRoute = routeOptions?.find(route => route.id === routeId);
  const selectedEdge: StudioEdge | undefined = routeOptions ? selectedRoute && { ...selectedCanvasEdge!, ...selectedRoute, data: { label: selectedRoute.label, caption: selectedRoute.caption, readonly: selectedRoute.readonly, storySource: selectedRoute.storySource, storyPort: selectedRoute.storyPort, storyTarget: selectedRoute.storyTarget } } : selectedCanvasEdge;
  const editFlowTransition = (source: string) => {
    const edge = edges.find(item => item.data?.gameFlowSource === source);
    if (edge) inspectEdge(edge.id);
    else { clearNodes(); setSelectedEdgeId(); setTransitionSource(source); setPropertiesOpen(true); }
  };
  const locateGameFlow = (id: string) => { selectCanvasNode(id, true); setPropertiesOpen(true); };
  const addFlowModule = (at?: { x: number; y: number }, after?: string, kind?: GameFlowStep['kind'], placement?: { x: number; y: number }) => {
    const bounds = flowRef.current?.getBoundingClientRect();
    const center = screenToFlowPosition({ x: bounds ? bounds.left + bounds.width / 2 : innerWidth / 2, y: bounds ? bounds.top + bounds.height / 2 : innerHeight / 2 });
    const position = after ? flowInsertPosition(getNodes(), after) : placement ?? { x: center.x - 121, y: center.y - 72 };
    setAdding({ kind, after, x: at?.x ?? (bounds?.left ?? 0) + 20, y: at?.y ?? (bounds?.top ?? 0) + 20, position }); setContextMenu(undefined);
  };
  useEffect(() => { if (selectedEdgeIds.size || selectedIds.length) setTransitionSource(undefined); }, [selectedEdgeIds, selectedIds]);
  const inspectEdgeSource = () => {
    if (!selectedEdge) return;
    if (selectedEdge.data?.storySource) locateStory(selectedEdge.data.storySource);
    else { selectCanvasNode(selectedEdge.source); setPropertiesOpen(true); }
  };
  const groupable = (scope.kind === 'scene' || scope.kind === 'chapter') && selectedIds.length > 0 && selectedIds.every(id => graph.stories.some(node => node.id === id) || cards.get(id)?.kind === 'group');
  const currentGroup = scope.kind === 'scene' && scope.groupId ? index.groups.get(scope.groupId) : undefined;
  const currentGroupCard = useMemo(() => currentGroup ? projectStoryGraph(project, { kind: 'scene', sceneId: currentGroup.sceneId, groupId: currentGroup.parentId }, diagnostics, index).containers.find(card => card.groupId === currentGroup.id) : undefined, [currentGroup, project, diagnostics, index]);
  const inspectCard = selectedCard ?? currentGroupCard;
  const entryOptions = inspectCard?.kind === 'content' || inspectCard?.kind === 'chapter' || inspectCard?.kind === 'scene' || inspectCard?.kind === 'group'
    ? project.nodes.filter(node => inspectCard.nodeIds.has(node.id)).map(node => ({ id: node.id, name: node.name, location: storyNodeLocation(project, node.id, index) })) : [];
  const [requestedEntry, setRequestedEntry] = useState<string>();
  const confirmEntry = (id: string) => {
    const next = project.nodes.find(node => node.id === id); if (!next || id === project.entryId) return;
    setTargetDialog({ options: [{ id, name: next.name, location: storyNodeLocation(project, id, index) }],
      entryChange: { previous: project.nodes.find(node => node.id === project.entryId)?.name ?? '已不存在', next: next.name },
      choose: target => { commit('更改故事入口', draft => { if (!draft.nodes.some(node => node.id === target)) throw new Error('入口节点已不存在。'); draft.entryId = target; }, { separate: true }); setTargetDialog(undefined); },
    });
  };
  const searchItems = useCallback(() => flowSearchItems(project, index), [project, index]);

  return <section className="blueprint-workspace unified-flow-workspace" aria-label="流程图" data-flow-scope={scopeKey}>
    <div className="workspace-toolbar unified-flow-toolbar">
      <nav className="story-flow-breadcrumbs" aria-label="流程图位置"><IconButton title="返回上一级" disabled={crumbs.length < 2} onClick={() => navigate(crumbs[crumbs.length - 2].scope)}><ArrowLeft size={16} /></IconButton>
        {crumbs.map((crumb, i) => <span key={storyScopeKey(crumb.scope)}>{i > 0 && <ChevronRight size={13} />}<button aria-current={i === crumbs.length - 1 ? 'page' : undefined} title={crumb.name} onClick={() => navigate(crumb.scope)}>{i === 0 && <GitBranch size={15} />}{crumb.name}</button></span>)}
      </nav><div className="spacer" />
      <BlueprintCanvasSearch ref={finder} variant="flow" items={searchItems} locate={item => { if (item.story) locateStory(item.id); else { navigate(item.scope, item.id); setPropertiesOpen(true); } }} returnToCanvas={() => flowRef.current?.focus({ preventScroll: true })} />
      <IconButton title="适应全图" onClick={() => setPendingFocus({ overview: true })}><LocateFixed size={17} /></IconButton>
      <IconButton title="整理当前布局" disabled={arranging} aria-busy={arranging} onClick={() => void arrange()}><LayoutGrid size={17} className={arranging ? 'spin' : undefined} /></IconButton>
      <IconButton title={propertiesOpen ? '隐藏节点属性' : '显示节点属性'} onClick={() => setPropertiesOpen(!propertiesOpen)}>{propertiesOpen ? <PanelRightClose size={17} /> : <PanelRightOpen size={17} />}</IconButton>
    </div>
    <div className="story-flow-actions">
      {scope.kind === 'game' ? <><button type="button" className="small-button game-flow-add-module" onClick={event => { const bounds = event.currentTarget.getBoundingClientRect(); addFlowModule({ x: bounds.left, y: bounds.bottom + 6 }); }}><Plus size={16} />添加模块</button><span className="story-flow-context">页面 · 动画演出 · 视频</span></>
        : scope.kind === 'content' ? <span className="story-flow-context">双击章节进入 · 选中连线设置跳转</span> : scope.kind === 'page' ? <><span className="story-flow-context">页面按钮与目标</span><button className="small-button" onClick={() => openPage(scope.pageId, scope.pageId === 'ui:save' ? 'load' : undefined)}><ExternalLink size={14} />编辑界面</button></> : <>
          {scope.kind === 'chapter' && <select aria-label="添加到小章节" value={targetSceneId ?? ''} onChange={event => setAdditionScene(event.target.value)}>{!chapterScenes.length && <option value="">请先添加小章节</option>}{chapterScenes.map(scene => <option key={scene.id} value={scene.id}>{scene.name}</option>)}</select>}
          <select aria-label="添加剧情节点" value="" onChange={event => { if (event.target.value) addStory(event.target.value as NodeKind); }}><option value="">添加剧情节点…</option>{Object.entries(nodeNames).filter(([kind]) => kind !== 'start').map(([kind, name]) => <option key={kind} value={kind}>{name}</option>)}</select>
          <button className="small-button" disabled={!groupable} title="框选同级节点后打组 · Ctrl+G" onClick={groupSelection}><FolderPlus size={15} />打组</button>
          <IconButton title="创建可复用段落" disabled={scope.kind !== 'scene'} onClick={() => { if (scope.kind === 'scene') createSubgraph(scope.groupId, scope.sceneId, selection); }}><Workflow size={16} /></IconButton>
        </>}
      <div className="spacer" /><span className="story-flow-help" title={blueprintWireShortcuts + '端点接着多条线时，先选中要改接的那一条。'}>{scope.kind === 'scene' ? '框选打组 · 双击进入 · 中键平移' : scope.kind === 'game' ? '点击连线设置过渡 · 拖动端点改接' : '拖动端点改接 · 空白松开断线'}</span>
      {(scope.kind === 'game' || scope.kind === 'page') && <select aria-label="查看页面流程" value="" onChange={event => { if (event.target.value) enterPage(event.target.value); }}><option value="">查看页面流程…</option>{uiPages(project).filter(page => !page.disabled).map(page => <option key={page.id} value={page.id}>{page.name}</option>)}</select>}
      <select aria-label="预览流程起点" value="" disabled={busy} onChange={event => { if (event.target.value) preview(event.target.value as 'launch' | 'title'); }}><option value="">试玩…</option><option value="launch">从启动试玩</option><option value="title">从标题试玩</option></select>
    </div>
    {error && <p className="flow-edit-error" role="alert">{error}<button aria-label="关闭流程图提示" onClick={() => setError('')}><X size={13} /></button></p>}
    <div className={'unified-flow-body' + (propertiesOpen && !storyEditing ? '' : ' properties-hidden')}>
      <div className="flow-container" ref={flowRef} tabIndex={0} aria-label="流程图画布" onMouseDownCapture={pinReconnect.onMouseDownCapture} onClickCapture={pinReconnect.onClickCapture} onPointerDownCapture={event => { setSpacePan(!(event.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]')); }} onKeyDownCapture={event => {
        if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
        if (canvasFindShortcut(event)) { event.preventDefault(); event.stopPropagation(); finder.current?.open(); return; }
        if ((event.target as HTMLElement).closest('input, textarea, select, button, .story-passage-text, [contenteditable="true"]')) return;
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'g') { event.preventDefault(); event.stopPropagation(); groupSelection(); }
        else if (event.altKey && event.key === 'ArrowUp' && crumbs.length > 1) { event.preventDefault(); navigate(crumbs[crumbs.length - 2].scope); }
        else if (event.key === 'Enter') {
          const id = (event.target as HTMLElement).closest('.react-flow__node')?.getAttribute('data-id') ?? selection;
          const node = getNodes().find(node => node.id === id);
          if (node) { event.preventDefault(); event.stopPropagation(); openNode(node); }
        }
        else if (event.key === 'Escape') { clearNodes(); setSelectedEdgeId(); setContextMenu(undefined); }
      }}>
        <ReactFlow<FlowNode, StudioEdge> defaultNodes={initialNodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={studioEdgeTypes}
          onSelectionChange={onSelectionChange}
          onNodeClick={(_, node) => { setSelection(node.id); setSelectedEdgeId(); setTransitionSource(undefined); setContextMenu(undefined); if (node.type === 'story') { clickedNode.current = node.id; select(node.id, node.id === selectedNodeId ? selectedLineId : undefined); } }}
          onPaneClick={() => { clearNodes(); setSelectedEdgeId(); setContextMenu(undefined); }}
          onEdgeClick={(event, edge) => inspectEdge(storyWireAtPointer(flowRef.current, event, edge.id))}
          onNodeContextMenu={(event, node) => { event.preventDefault(); if (!getNodes().find(item => item.id === node.id)?.selected) selectCanvasNode(node.id); setContextMenu({ x: Math.min(event.clientX, innerWidth - 230), y: Math.min(event.clientY, innerHeight - 190), nodeId: node.id }); }}
          onPaneContextMenu={event => { event.preventDefault(); const at = { x: event.clientX, y: event.clientY }; if (scope.kind === 'game') addFlowModule(at, undefined, undefined, screenToFlowPosition(at)); else setContextMenu({ x: Math.min(event.clientX, innerWidth - 230), y: Math.min(event.clientY, innerHeight - 190) }); }}
          onEdgeContextMenu={(event, edge) => { event.preventDefault(); inspectEdge(storyWireAtPointer(flowRef.current, event, edge.id)); }}
          onEdgesChange={onEdgesChange} onConnectStart={pinReconnect.onConnectStart} onConnect={connection => { if (pinReconnect.acceptsConnection()) connectCanvas(connection); }} onConnectEnd={pinReconnect.onConnectEnd} onReconnect={pinReconnect.onReconnect}
          isValidConnection={connection => pinReconnect.acceptsConnection() && !connectionProblem(connection as Connection, pinReconnect.currentEdge.current)}
          onReconnectStart={pinReconnect.onReconnectStart} onReconnectEnd={pinReconnect.onReconnectEnd}
          onNodeDoubleClick={(event, node) => { if (!(event.target as HTMLElement).closest('.story-passage-text')) openNode(node); }} onMoveEnd={captureView}
          onBeforeDelete={async ({ nodes, edges: deletingEdges }) => {
            const removing = new Set(nodes.filter(node => node.type === 'story' && node.id !== project.entryId && node.data.story.kind !== 'start').map(node => node.id));
            const problem = uiStoryPlaybackDeletionProblem(project, removing);
            if (problem) { setError(problem); return false; }
            const protectedSelection = getNodes().some(node => node.selected && node.type === 'storyContainer');
            return protectedSelection ? { nodes: nodes.filter(node => node.type !== 'storyContainer'), edges: deletingEdges.filter(edge => !cards.has(edge.source) && !cards.has(edge.target)) } : true;
          }}
          onNodeDragStart={(_, node) => beginMove(node)} onNodeDrag={(_, node) => previewMove(node)}
          onNodeDragStop={(_, node, moved) => { movingScene.current = undefined; commit('移动流程节点', draft => moveItems(draft, node.type === 'storySceneFrame' ? [node] : moved.length ? moved : [node]), { separate: true }); }}
          onDelete={({ nodes, edges: removedEdges }) => {
            commit('删除流程所选内容', draft => {
              const ids = new Set(nodes.map(node => node.id));
              for (const edge of removedEdges) if (!ids.has(edge.data?.storySource ?? edge.source) && !ids.has(edge.data?.storyTarget ?? edge.target)) disconnectInDraft(draft, edge);
              for (const node of nodes) if (node.type === 'gameFlow') removeGameFlowStep(draft, node.id);
              removeNodes(draft, nodes.filter(node => node.type === 'story' && node.id !== draft.entryId && node.data.story.kind !== 'start').map(node => node.id));
            }, { separate: true }); selectCanvasNode();
          }}
          onlyRenderVisibleElements={!!storyEditing}
          minZoom={.1} maxZoom={1.6} reconnectRadius={18} connectionRadius={26} elevateEdgesOnSelect={false} panOnDrag={[1, 2]} selectionOnDrag selectionMode={SelectionMode.Partial}
          multiSelectionKeyCode={['Control', 'Meta']} deleteKeyCode={['Backspace', 'Delete']} panActivationKeyCode={spacePan ? 'Space' : null} proOptions={{ hideAttribution: true }}>
          <Background gap={24} size={1} color="#84959055" /><Controls showInteractive={false} />
          <MiniMap<FlowNode> pannable zoomable nodeColor={miniMapNodeColor} />
        </ReactFlow>
        {scope.kind === 'scene' && !graph.stories.length && !containers.some(card => card.kind === 'group') && <div className="story-flow-empty"><FolderOpen size={32} /><strong>这里还没有剧情</strong><span>从上方添加剧情节点，开始编排内容。</span></div>}
      </div>
      {propertiesOpen && <FlowProperties external={storyEditing} host={inspectorHost}><div className="flow-node-properties">{scope.kind === 'game' && <GameFlowInactiveTransitions project={project} commit={commit} onEdit={editFlowTransition} report={setError} />}
        {routeOptions && <div className="story-flow-route-list"><label>{routeOptions.length} 条路线 · 选择具体出口<select aria-label="选择章节间的具体路线" value={selectedRoute?.id ?? ''} onChange={event => setRouteId(event.target.value)}><option value="">请选择要编辑的路线…</option>{routeOptions.map(route => <option key={route.id} value={route.id}>{route.label}</option>)}</select></label></div>}
        {selectedEdges.length || transitionSource ? <FlowTransitionInspector key={selectedEdge?.id ?? transitionSource ?? 'multiple'} project={project} edge={selectedEdge} gameFlowSource={transitionSource} multiple={selectedEdges.length > 1} commit={commit} onLocateStory={locateStory} onLocateGameFlow={locateGameFlow} onInspectSource={inspectEdgeSource} report={setError} />
        : selectedGame && (selectedGame.events || selectedGame.event || ['pageEvents', 'pageReference', 'system', 'logic'].includes(selectedGame.kind)) ? <PageFlowInspector project={project} node={selectedGame} commit={commit} enterPage={enterPage} openPage={openPage} openBlueprint={openBlueprint} report={setError} />
        : selectedGame ? <GameFlowInspector key={selectedGame.id} project={project} nodeId={selectedGame.id} commit={commit} openPage={openPage} openBlueprint={openBlueprint} openStory={openStory ?? (() => navigate({ kind: 'content' }))} preview={preview} busy={busy} connect={connectFlow} locate={locateGameFlow} add={(kind, after) => addFlowModule(undefined, after, kind)} editTransition={editFlowTransition} remove={id => { commit('删除流程节点并衔接', draft => removeGameFlowStep(draft, id), { separate: true }); selectCanvasNode(); }} />
        : selectedStory ? <div className="flow-story-inspector-stack"><StoryInactiveTransitions project={project} node={selectedStory} commit={commit} report={setError} />{storyInspector(selectedStory.id)}</div>
        : <aside className="inspector story-group-inspector"><div className="panel-heading"><FolderOpen size={16} /><h2>{inspectCard?.kind === 'group' ? '剧情组' : '流程导航'}</h2></div><div className="inspector-scroll">
          {inspectCard ? <><h3>{inspectCard.name}</h3><p className="muted">{inspectCard.detail}</p>
            {inspectCard.scope && <button className="small-button" onClick={() => navigate(inspectCard.scope!)}><FolderOpen size={15} />进入{inspectCard.kind === 'group' ? '剧情组' : inspectCard.name}</button>}
            {inspectCard.targetNodeId && <button className="small-button" onClick={() => locateStory(inspectCard.targetNodeId!)}><ExternalLink size={14} />定位原节点</button>}
            {inspectCard.groupId && <div className="story-group-operations"><button className="small-button" onClick={() => setGroupDialog({ id: inspectCard.groupId, nodeIds: [], groupIds: [] })}><Pencil size={14} />重命名</button><button className="small-button" onClick={() => ungroup(inspectCard.groupId!)}><Ungroup size={14} />解组，保留内容</button></div>}
            {inspectCard.containsEntry && <button className="text-button" onClick={() => locateStory(project.entryId)}>故事入口 · {project.nodes.find(node => node.id === project.entryId)?.name}</button>}
            {entryOptions.length > 0 && <details className="story-entry-setting"><summary>设置新游戏的故事入口</summary><select aria-label="新的故事入口" value={requestedEntry && entryOptions.some(option => option.id === requestedEntry) ? requestedEntry : entryOptions.some(option => option.id === project.entryId) ? project.entryId : ''} onChange={event => setRequestedEntry(event.target.value)}><option value="" disabled>选择具体剧情节点…</option>{entryOptions.map(option => <option key={option.id} value={option.id}>{option.name} · {option.location}</option>)}</select><button className="small-button" disabled={!requestedEntry || requestedEntry === project.entryId || !entryOptions.some(option => option.id === requestedEntry)} onClick={() => confirmEntry(requestedEntry!)}>设为故事入口…</button></details>}
            {inspectCard.inputs.filter(port => port.nodeId).length > 0 && <><h4>入口</h4>{inspectCard.inputs.filter(port => port.nodeId).map(port => <button key={port.id} className="story-boundary-link" onClick={() => locateStory(port.nodeId!)}>{port.label}<ExternalLink size={12} /></button>)}</>}
            {inspectCard.outputs.length > 0 && <><h4>出口</h4>{inspectCard.outputs.map(port => { const wire = edges.find(edge => edge.source === inspectCard.id && edge.sourceHandle === port.id || port.nodeId && (edge.data?.storySource === port.nodeId && edge.data.storyPort === port.port || edge.data?.storyRoutes?.some(route => route.storySource === port.nodeId && route.storyPort === port.port))); const route = wire?.data?.storyRoutes?.find(route => route.storySource === port.nodeId && route.storyPort === port.port); return <button key={port.id} className="story-boundary-link" disabled={!port.nodeId && !wire} onClick={() => { if (wire) { inspectEdge(wire.id); if (route) setRouteId(route.id); } else if (port.nodeId) locateStory(port.nodeId); }}><span>{port.label}<small>{route?.label ?? wire?.data?.label ?? (port.readonly ? '运行时决定' : '未连接')}</small></span></button>; })}</>}
            {inspectCard.issues.length > 0 && <><h4>内部问题 · {inspectCard.issues.length}</h4>{inspectCard.issues.map((issue, i) => <button key={i} className="story-boundary-link warning" onClick={() => issue.nodeId && locateStory(issue.nodeId)}>{issue.message}</button>)}</>}
          </> : <><h3>{crumbs.at(-1)?.name}</h3><p className="muted">{scope.kind === 'game' ? '用上方“添加模块”或空白处右键，直接选择页面、动画演出或视频。放到画布后，拖动出口连接模块。' : scope.kind === 'page' ? '选中页面事件卡片可修改按钮目标。双击目标页面继续进入，用上方路径返回。' : scope.kind === 'content' ? '双击章节进入。章节卡片保留跨章节的入口和出口。' : storyEditing ? '双击段落正文直接改词，拖动标题调整位置。点击连线编辑跳转与过渡。' : '框选剧情节点，右键打组。双击剧情组进入内部，用上方路径返回。'}</p>{scope.kind === 'game' && <p className="muted">点击开场模块到标题菜单的连线可设置过渡。双击“游戏内容”进入剧情，双击页面进入按钮流程。</p>}{scope.kind === 'scene' && <p className="muted">打组只整理编辑内容，游戏按原来的分支和连接运行。</p>}</>}
        </div></aside>}</div></FlowProperties>}
    </div>
    {contextMenu && <><div className="story-context-dismiss" onPointerDown={() => setContextMenu(undefined)} /><div ref={contextMenuRef} className="story-flow-context-menu" role="menu" aria-label="剧情流程菜单" style={{ left: contextMenu.x, top: contextMenu.y }}>
      {scope.kind === 'game' ? <><button role="menuitem" onClick={() => addFlowModule(contextMenu, undefined, undefined, screenToFlowPosition(contextMenu))}><Plus size={15} />添加模块…</button>
        {contextMenu.nodeId && flowSourcePhase(project, contextMenu.nodeId) && <button role="menuitem" onClick={() => addFlowModule(contextMenu, contextMenu.nodeId)}><Plus size={15} />在此出口插入…</button>}</>
        : (scope.kind === 'scene' || scope.kind === 'chapter') && <button role="menuitem" disabled={!groupable} onClick={groupSelection}><FolderPlus size={15} />打组为剧情组<span>Ctrl+G</span></button>}
      {selectedCard?.scope && <button role="menuitem" onClick={() => enterContainer(selectedCard.id)}><FolderOpen size={15} />进入{selectedCard.kind === 'group' ? '剧情组' : selectedCard.name}</button>}
      {selectedCard?.groupId && <><button role="menuitem" onClick={() => { setGroupDialog({ id: selectedCard.groupId, nodeIds: [], groupIds: [] }); setContextMenu(undefined); }}><Pencil size={15} />重命名剧情组</button><button role="menuitem" onClick={() => ungroup(selectedCard.groupId!)}><Ungroup size={15} />解组，保留内容</button></>}
      <button role="menuitem" onClick={() => { setContextMenu(undefined); void arrange(); }}><LayoutGrid size={15} />整理当前布局</button>
    </div></>}
    {groupDialog && <StoryGroupDialog name={groupDialog.id ? index.groups.get(groupDialog.id)?.name : undefined} count={groupDialog.id ? undefined : groupDialog.nodeIds.length + groupDialog.groupIds.length} onClose={() => setGroupDialog(undefined)} onSave={name => {
      if (groupDialog.id) commit('重命名剧情组', draft => { const group = draft.storyGroups?.find(group => group.id === groupDialog.id); if (group) group.name = name; }, { separate: true });
      else if (groupDialog.sceneId) { let id = ''; const accepted = commit('打组为剧情组', draft => { const group = createStoryGroup(draft, { name, sceneId: groupDialog.sceneId!, parentId: scope.kind === 'scene' ? scope.groupId : undefined, nodeIds: groupDialog.nodeIds, groupIds: groupDialog.groupIds }); id = storyGroupNodeId(group.id); }, { separate: true }); if (accepted !== false) selectCanvasNode(id, true); }
    }} />}
    {targetDialog && <StoryTargetDialog options={targetDialog.options} entryChange={targetDialog.entryChange} onClose={() => setTargetDialog(undefined)} onChoose={id => attempt(() => targetDialog.choose(id))} />}
    {adding && <GameFlowModulePicker project={project} {...adding} onClose={() => setAdding(undefined)} onAdd={(input, after) => attempt(() => {
      let id = ''; commit(after ? '插入流程节点' : '添加流程模块', draft => {
        preservePositions(draft);
        const phase = after ? flowSourcePhase(draft, after) : undefined;
        if (after && !phase) throw new Error('插入位置已不存在，请重新选择出口。');
        const step = after && phase ? addGameFlowStep(draft, phase, input, after) : createGameFlowStep(draft, input);
        id = flowStepNodeId(step.id); draft.gameFlow!.positions![id] = adding.position;
      }, { separate: true }); selectCanvasNode(id, !!after); if (after) setPropertiesOpen(true);
    })} />}
  </section>;
}
